#!/usr/bin/env python3
"""Build data/fares.json: cheapest cached round-trip fare per destination per month (CONTRACT2.md).

Optional and token-gated: does nothing (exit 0, existing file untouched) unless the environment
variable TRAVELPAYOUTS_TOKEN is set.

Data source: Travelpayouts / Aviasales Data API (prices come from a cache of real user searches,
so they are "recently seen" fares, not live quotes). Docs:
  https://support.travelpayouts.com/hc/en-us/articles/203956163-Aviasales-Data-API
  https://support.travelpayouts.com/hc/en-us/articles/4402565416594  (rate limits)

Two passes:
 1. Broad: GET /aviasales/v3/prices_for_dates  origin=CHI|IND, departure_at=YYYY-MM, one_way=false,
    unique=true (one cheapest result per route when only origin is given), sorting=price, limit=1000,
    currency=usd, market=us  -> 2 origins x 10 months = 20 requests.
 2. Fill gaps: GET /aviasales/v3/grouped_prices  group_by=month, origin=CHI, destination=<dest IATA>,
    currency=usd, market=us, min_trip_duration=3, max_trip_duration=14 -> one request per destination
    that still has missing months (cheapest round trip per departure month).
Both endpoints are documented at 600 requests/minute; we stay under ~4 requests/second, back off on 429
(honouring X-Rate-Limit-Reset), retry 5xx once, and stop starting new requests after --max-seconds
(default 480 = 8 minutes). Partial results are written.

Usage:
  TRAVELPAYOUTS_TOKEN=xxx python scripts/build_fares.py [--months 10] [--out data/fares.json]
                                                     [--max-seconds 480] [--no-fill]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
API = "https://api.travelpayouts.com/aviasales/v3/"
ORIGINS = ("CHI", "IND")                     # CHI = all Chicago airports (ORD + MDW)
HOME = {"CHI", "ORD", "MDW", "IND"}
MIN_INTERVAL = 0.25                          # seconds between requests (<= 4/s, limit is 600/min)
KEEP_OLD_DAYS = 14                           # reuse un-refreshed entries from an older file this long

# Aviasales returns metro "city" codes for multi-airport cities; map them to an airport we may list.
CITY_CODES = {
    "TYO": ["HND", "NRT"], "PAR": ["CDG", "ORY"], "LON": ["LHR", "LGW", "STN", "LTN", "LCY"],
    "NYC": ["JFK", "LGA", "EWR"], "ROM": ["FCO", "CIA"], "MIL": ["MXP", "LIN", "BGY"],
    "BUE": ["EZE", "AEP"], "SAO": ["GRU", "CGH", "VCP"], "RIO": ["GIG", "SDU"], "OSA": ["KIX", "ITM"],
    "SEL": ["ICN", "GMP"], "BJS": ["PEK", "PKX"], "SHA": ["PVG", "SHA"], "WAS": ["IAD", "DCA"],
    "YTO": ["YYZ", "YTZ"], "YMQ": ["YUL"], "STO": ["ARN"], "OSL": ["OSL"], "BER": ["BER"],
    "BKK": ["BKK", "DMK"], "IST": ["IST", "SAW"], "DXB": ["DXB", "DWC"], "HOU": ["IAH", "HOU"],
    "DFW": ["DFW", "DAL"], "LAX": ["LAX", "BUR", "LGB", "ONT", "SNA"], "SFO": ["SFO", "OAK", "SJC"],
    "ORL": ["MCO", "SFB"], "SJU": ["SJU"], "VCE": ["VCE", "TSF"], "BRU": ["BRU", "CRL"],
    "JKT": ["CGK"], "MOW": ["SVO"], "REK": ["KEF"], "TCI": ["TFS", "TFN"], "MNL": ["MNL", "CRK"],
    "FMY": ["RSW"], "TPA": ["TPA", "PIE"],
}


def log(*a):
    print(*a, file=sys.stderr, flush=True)


class Budget:
    def __init__(self, max_seconds: float):
        self.t0 = time.monotonic()
        self.max = max_seconds

    def left(self) -> float:
        return self.max - (time.monotonic() - self.t0)


class Client:
    """Throttled GET-JSON client. `transport(url, params, headers, timeout)` -> (status, headers, json)."""

    def __init__(self, token: str, budget: Budget, transport=None, sleep=time.sleep):
        self.token = token
        self.budget = budget
        self.transport = transport or self._requests_transport
        self.sleep = sleep
        self.last = 0.0
        self.calls = 0
        self.errors: list[str] = []

    @staticmethod
    def _requests_transport(url, params, headers, timeout):
        import requests  # imported lazily so the script can be tested without it
        r = requests.get(url, params=params, headers=headers, timeout=timeout)
        try:
            js = r.json()
        except ValueError:
            js = None
        return r.status_code, r.headers, js

    def get(self, endpoint: str, params: dict):
        headers = {"X-Access-Token": self.token, "Accept": "application/json",
                   "Accept-Encoding": "gzip, deflate", "User-Agent": "DailyDeals-fares/1.0"}
        for attempt in range(3):
            if self.budget.left() <= 5:
                raise TimeoutError("runtime budget used up")
            wait = MIN_INTERVAL - (time.monotonic() - self.last)
            if wait > 0:
                self.sleep(wait)
            self.last = time.monotonic()
            self.calls += 1
            try:
                status, hdrs, js = self.transport(API + endpoint, params, headers, 25)
            except Exception as e:  # noqa: BLE001 network error
                if attempt < 1:
                    self.sleep(2)
                    continue
                raise RuntimeError(f"network: {type(e).__name__}: {str(e)[:100]}")
            if status == 429:
                try:
                    reset = float((hdrs or {}).get("X-Rate-Limit-Reset") or 30)
                except (TypeError, ValueError):
                    reset = 30
                reset = min(max(reset, 1), 60)
                if attempt < 2 and self.budget.left() > reset + 10:
                    log(f"  429 rate limited; sleeping {reset:.0f}s")
                    self.sleep(reset)
                    continue
                raise RuntimeError("HTTP 429 rate limited")
            if status >= 500 and attempt < 1:
                self.sleep(3)
                continue
            if status in (401, 403):
                raise PermissionError(f"HTTP {status}: token rejected")
            if status != 200 or not isinstance(js, dict):
                raise RuntimeError(f"HTTP {status}: {str(js)[:120]}")
            if js.get("success") is False:
                raise RuntimeError(f"API error: {str(js.get('error'))[:120]}")
            return js
        raise RuntimeError("retries exhausted")


def month_list(n: int, today: dt.date) -> list[str]:
    out = []
    y, m = today.year, today.month
    for _ in range(n):
        out.append(f"{y}-{m:02d}")
        m += 1
        if m > 12:
            y, m = y + 1, 1
    return out


def build_iata_index(dests: dict) -> dict[str, str]:
    idx: dict[str, str] = {}
    for slug, d in dests.items():
        if not isinstance(d, dict):
            continue
        codes = [str(c).upper() for c in (d.get("iata") or [])]
        if any(c in HOME for c in codes):
            continue  # don't price flights home -> home
        for c in codes:
            idx.setdefault(c, slug)
    for city, airports in CITY_CODES.items():
        for a in airports:
            if a in idx:
                idx.setdefault(city, idx[a])
                break
    return idx


def to_record(row: dict, origin_req: str) -> dict | None:
    price = row.get("price", row.get("value"))
    dep = str(row.get("departure_at") or row.get("depart_date") or "")[:10]
    ret = str(row.get("return_at") or row.get("return_date") or "")[:10]
    if not isinstance(price, (int, float)) or price <= 0 or len(dep) != 10 or len(ret) != 10:
        return None  # one-way or malformed rows are not usable as round-trip fares
    origin = str(row.get("origin_airport") or row.get("origin") or origin_req).upper()
    if origin == "CHI":
        origin = "ORD"
    dest = str(row.get("destination_airport") or row.get("destination") or "").upper()
    tr = row.get("transfers", row.get("number_of_changes"))
    return {"price": int(round(price)), "origin": origin, "dest": dest,
            "airline": row.get("airline") or None,
            "transfers": tr if isinstance(tr, int) else None, "depart": dep, "return": ret}


def slug_for(row: dict, idx: dict) -> str | None:
    for k in ("destination_airport", "destination"):
        c = str(row.get(k) or "").upper()
        if c in idx:
            return idx[c]
    return None


def add(fares: dict, slug: str, rec: dict, months: set) -> bool:
    mk = rec["depart"][:7]
    if mk not in months:
        return False
    cur = fares.setdefault(slug, {}).get(mk)
    if cur is None or rec["price"] < cur["price"]:
        fares[slug][mk] = rec
        return True
    return False


def run(token: str, dests: dict, months_n: int = 10, max_seconds: float = 480, fill: bool = True,
        transport=None, sleep=time.sleep, today: dt.date | None = None) -> tuple[dict, dict]:
    today = today or dt.date.today()
    budget = Budget(max_seconds)
    cl = Client(token, budget, transport, sleep)
    idx = build_iata_index(dests)
    months = month_list(months_n, today)
    mset = set(months)
    fares: dict[str, dict] = {}
    stats = {"calls": 0, "broad_rows": 0, "fill_dests": 0, "errors": [], "stopped_early": False}

    # pass 1: broad, cheapest per route per month from each home origin
    try:
        for origin in ORIGINS:
            for mk in months:
                params = {"origin": origin, "departure_at": mk, "one_way": "false", "direct": "false",
                          "unique": "true", "sorting": "price", "limit": 1000, "page": 1,
                          "currency": "usd", "market": "us"}
                try:
                    js = cl.get("prices_for_dates", params)
                except (TimeoutError, PermissionError):
                    raise
                except Exception as e:  # noqa: BLE001
                    stats["errors"].append(f"prices_for_dates {origin} {mk}: {e}")
                    continue
                for row in js.get("data") or []:
                    if not isinstance(row, dict):
                        continue
                    slug = slug_for(row, idx)
                    rec = to_record(row, origin) if slug else None
                    if rec:
                        stats["broad_rows"] += 1
                        add(fares, slug, rec, mset)
    except PermissionError as e:
        stats["errors"].append(str(e))
        stats["calls"] = cl.calls
        return fares, stats
    except TimeoutError:
        stats["stopped_early"] = True

    # pass 2: per-destination monthly grid for destinations with gaps (most gaps first)
    if fill and not stats["stopped_early"]:
        todo = []
        for slug, d in dests.items():
            codes = [str(c).upper() for c in (d.get("iata") or [])] if isinstance(d, dict) else []
            if not codes or any(c in HOME for c in codes):
                continue
            missing = len(mset - set(fares.get(slug, {})))
            if missing:
                todo.append((-missing, slug, codes[0]))
        todo.sort()
        for _neg, slug, code in todo:
            params = {"origin": "CHI", "destination": code, "group_by": "month", "currency": "usd",
                      "market": "us", "direct": "false", "min_trip_duration": 3, "max_trip_duration": 14}
            try:
                js = cl.get("grouped_prices", params)
            except TimeoutError:
                stats["stopped_early"] = True
                break
            except PermissionError as e:
                stats["errors"].append(str(e))
                break
            except Exception as e:  # noqa: BLE001
                stats["errors"].append(f"grouped_prices CHI-{code}: {e}")
                if len(stats["errors"]) > 40:
                    stats["errors"].append("too many errors; stopping fill pass")
                    break
                continue
            stats["fill_dests"] += 1
            data = js.get("data") or {}
            rows = data.values() if isinstance(data, dict) else data
            for row in rows:
                if isinstance(row, dict):
                    rec = to_record(row, "CHI")
                    if rec:
                        rec["dest"] = rec["dest"] or code
                        add(fares, slug, rec, mset)
    stats["calls"] = cl.calls
    return fares, stats


def merge_old(new: dict, old: dict | None, months: set, today: dt.date) -> int:
    """Keep entries from a recent previous file for months the new run didn't cover. Returns count kept."""
    if not isinstance(old, dict) or not isinstance(old.get("fares"), dict):
        return 0
    try:
        gen = dt.date.fromisoformat(str(old.get("generated_at", ""))[:10])
    except ValueError:
        return 0
    if (today - gen).days > KEEP_OLD_DAYS:
        return 0
    kept = 0
    for slug, by_m in old["fares"].items():
        if not isinstance(by_m, dict):
            continue
        for mk, rec in by_m.items():
            if mk in months and mk not in new.get(slug, {}) and isinstance(rec, dict) and \
                    str(rec.get("depart", "")) >= today.isoformat():
                new.setdefault(slug, {})[mk] = rec
                kept += 1
    return kept


def main(argv=None, transport=None, sleep=time.sleep) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--destinations", default=str(DATA / "destinations.json"))
    ap.add_argument("--out", default=str(DATA / "fares.json"))
    ap.add_argument("--months", type=int, default=10)
    ap.add_argument("--max-seconds", type=float, default=480)
    ap.add_argument("--no-fill", action="store_true", help="skip the per-destination grouped_prices pass")
    a = ap.parse_args(argv)

    token = os.environ.get("TRAVELPAYOUTS_TOKEN", "").strip()
    if not token:
        log("TRAVELPAYOUTS_TOKEN not set; skipping fares (existing fares.json left as is)")
        return 0
    try:
        dests = json.load(open(a.destinations, encoding="utf-8"))
        assert isinstance(dests, dict)
    except Exception as e:  # noqa: BLE001
        log(f"cannot read destinations ({e}); skipping fares")
        return 0

    today = dt.date.today()
    try:
        fares, stats = run(token, dests, a.months, a.max_seconds, not a.no_fill, transport, sleep, today)
    except Exception as e:  # noqa: BLE001  never fail the workflow over optional data
        log(f"fares run failed: {type(e).__name__}: {e}; existing file left as is")
        return 0
    for e in stats["errors"][:10]:
        log(f"  error: {e}")
    n = sum(len(v) for v in fares.values())
    out = Path(a.out)
    try:
        old = json.load(open(out, encoding="utf-8"))
    except Exception:  # noqa: BLE001
        old = None
    if n == 0:
        log(f"no fares returned ({stats['calls']} calls, {len(stats['errors'])} errors); existing file left as is")
        return 0
    kept = merge_old(fares, old, set(month_list(a.months, today)), today)
    obj = {"generated_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
           "source": "Travelpayouts cached fares",
           "fares": {s: dict(sorted(m.items())) for s, m in sorted(fares.items())}}
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(out.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, separators=(",", ":"))
        fh.write("\n")
    os.replace(tmp, out)
    log(f"wrote {out}: {n} fares for {len(fares)} destinations ({stats['calls']} API calls, "
        f"{stats['fill_dests']} gap-fill destinations, {kept} kept from previous file"
        f"{', stopped at time limit' if stats['stopped_early'] else ''})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
