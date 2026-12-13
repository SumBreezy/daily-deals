#!/usr/bin/env python3
"""Strict schema check of data/guides/*.json against CONTRACT2.md.

Usage:
  python tests/validate_guides.py                        # all guides in data/guides
  python tests/validate_guides.py data/guides/lisbon-portugal.json ...
  python tests/validate_guides.py --guides-dir DIR --destinations PATH [--strict-warnings]

Prints one block per file with errors (and warnings), then summary counts.
Exit code 1 when any file has errors (or warnings with --strict-warnings).
Warnings (not errors): empty `threads` (the research brief allows [] when nothing real was found),
destinations that have no guide yet.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

TIERS = ("budget", "mid", "upscale")
STYLES = {"boutique", "resort", "all-inclusive", "hostel", "chain", "apartment", "historic", "design", "luxury"}
GOOD_FOR = {"couples", "families", "nightlife", "beach", "walkable", "quiet", "luxury", "value", "pool",
            "views", "foodies", "business"}
TODO_TYPES = {"sight", "museum", "food", "outdoors", "tour", "nightlife", "daytrip", "beach", "family", "show"}
CAR_NEEDED = {"no", "optional", "recommended", "essential"}
CAR_CLASSES = ("economy", "midsize", "suv", "minivan")
HOME = ("ORD", "MDW", "IND")
TOP_KEYS = ["slug", "updated", "wiki_title", "months", "when_to_go", "events", "hotels", "flights", "car",
            "things_to_do", "eat", "getting_around", "airport_transfer_usd", "safety", "traveler_digest",
            "threads", "sample_itinerary"]
DIGEST_KEYS = ("loved", "complaints", "tips", "skip")


def is_num(x) -> bool:
    return isinstance(x, (int, float)) and not isinstance(x, bool)


def is_int(x) -> bool:
    return isinstance(x, int) and not isinstance(x, bool)


def nonempty_str(x) -> bool:
    return isinstance(x, str) and x.strip() != ""


def check_guide(g, fname_slug: str, dest_slugs: set | None) -> tuple[list[str], list[str]]:
    E: list[str] = []
    W: list[str] = []

    def err(c, m):
        if not c:
            E.append(m)

    if not isinstance(g, dict):
        return ["top level is not a JSON object"], W
    for k in TOP_KEYS:
        err(k in g, f"missing field `{k}`")
    extra = set(g) - set(TOP_KEYS)
    if extra:
        W.append(f"unknown top-level fields: {sorted(extra)}")

    err(g.get("slug") == fname_slug, f"slug {g.get('slug')!r} does not match filename {fname_slug!r}")
    if dest_slugs is not None:
        err(fname_slug in dest_slugs, f"slug {fname_slug!r} not in destinations.json")
    if "updated" in g:
        err(isinstance(g["updated"], str) and re.fullmatch(r"\d{4}-\d{2}(-\d{2})?", g["updated"] or ""),
            f"updated {g.get('updated')!r} not YYYY-MM")
    if "wiki_title" in g:
        err(nonempty_str(g["wiki_title"]), "wiki_title empty")

    # months
    ms = g.get("months")
    if "months" in g:
        if not isinstance(ms, list):
            E.append("months not a list")
        else:
            err(len(ms) == 12, f"months has {len(ms)} entries, need 12")
            nums = [m.get("m") if isinstance(m, dict) else None for m in ms]
            err(sorted(n for n in nums if is_int(n)) == list(range(1, 13)) and len(nums) == 12,
                f"months m values {nums} are not exactly 1..12")
            for i, m in enumerate(ms):
                tag = f"months[{i}]"
                if not isinstance(m, dict):
                    E.append(f"{tag} not an object")
                    continue
                for k in ("m", "hi_f", "lo_f", "rain_days", "crowds", "price", "note"):
                    err(k in m, f"{tag} missing {k}")
                if is_num(m.get("hi_f")) and is_num(m.get("lo_f")):
                    err(m["hi_f"] >= m["lo_f"], f"{tag} hi_f < lo_f")
                    err(-60 <= m["lo_f"] <= 130 and -40 <= m["hi_f"] <= 130, f"{tag} temperature out of range")
                elif "hi_f" in m or "lo_f" in m:
                    E.append(f"{tag} hi_f/lo_f not numbers")
                if "rain_days" in m:
                    err(is_num(m["rain_days"]) and 0 <= m["rain_days"] <= 31, f"{tag} rain_days {m.get('rain_days')!r}")
                for k in ("crowds", "price"):
                    if k in m:
                        err(m[k] in (1, 2, 3) and is_int(m[k]), f"{tag} {k}={m[k]!r} not 1|2|3")
                if "note" in m:
                    err(isinstance(m["note"], str) and len(m["note"]) <= 60,
                        f"{tag} note missing or > 60 chars ({len(str(m.get('note')))})")

    if "when_to_go" in g:
        err(nonempty_str(g["when_to_go"]), "when_to_go empty")

    ev = g.get("events")
    if "events" in g:
        if not isinstance(ev, list):
            E.append("events not a list")
        else:
            err(2 <= len(ev) <= 4, f"events has {len(ev)}, need 2-4")
            for i, e in enumerate(ev):
                if not isinstance(e, dict):
                    E.append(f"events[{i}] not an object")
                    continue
                err(nonempty_str(e.get("name")), f"events[{i}] name")
                err(is_int(e.get("month")) and 1 <= e["month"] <= 12, f"events[{i}] month {e.get('month')!r}")
                err("note" in e and isinstance(e["note"], str), f"events[{i}] note")

    # hotels
    hs = g.get("hotels")
    if "hotels" in g:
        if not isinstance(hs, list):
            E.append("hotels not a list")
        else:
            err(6 <= len(hs) <= 9, f"hotels has {len(hs)}, need 6-9")
            per = {t: 0 for t in TIERS}
            names = set()
            for i, h in enumerate(hs):
                tag = f"hotels[{i}]"
                if not isinstance(h, dict):
                    E.append(f"{tag} not an object")
                    continue
                tag = f"hotels[{i}] {str(h.get('name'))[:30]!r}"
                for k in ("name", "area", "tier", "style", "typical_usd", "known_for", "good_for"):
                    err(k in h, f"{tag} missing {k}")
                err(nonempty_str(h.get("name")), f"{tag} name empty")
                n = str(h.get("name", "")).strip().lower()
                err(n not in names, f"{tag} duplicate hotel name")
                names.add(n)
                if h.get("tier") in per:
                    per[h["tier"]] += 1
                else:
                    E.append(f"{tag} tier {h.get('tier')!r} not in {TIERS}")
                if "style" in h:
                    err(h["style"] in STYLES, f"{tag} style {h.get('style')!r} not allowed")
                tu = h.get("typical_usd")
                if "typical_usd" in h:
                    err(isinstance(tu, list) and len(tu) == 2 and all(is_num(x) for x in tu) and 0 < tu[0] < tu[1],
                        f"{tag} typical_usd {tu!r} must be [low, high] with 0 < low < high")
                gf = h.get("good_for")
                if "good_for" in h:
                    err(isinstance(gf, list) and 1 <= len(gf) <= 3 and all(x in GOOD_FOR for x in gf),
                        f"{tag} good_for {gf!r} (1-3 of the allowed values)")
                if "known_for" in h:
                    err(nonempty_str(h["known_for"]), f"{tag} known_for empty")
            for t in TIERS:
                err(per[t] >= 2, f"hotels: only {per[t]} {t} (need >= 2 per tier)")

    # flights
    fl = g.get("flights")
    if "flights" in g:
        if not isinstance(fl, dict):
            E.append("flights not an object")
        else:
            for k in ("nonstop_from", "common_connections", "typical_duration_h", "cheapest_months",
                      "priciest_months", "booking_tip"):
                err(k in fl, f"flights missing {k}")
            ns = fl.get("nonstop_from")
            if "nonstop_from" in fl:
                ok = isinstance(ns, dict) and all(a in ns for a in HOME) and \
                    all(isinstance(v, list) and all(isinstance(x, str) for x in v) for v in ns.values())
                err(ok, f"flights.nonstop_from must have ORD/MDW/IND lists, got {ns!r:.80}")
            cc = fl.get("common_connections")
            if "common_connections" in fl:
                err(isinstance(cc, list) and len(cc) <= 4 and all(isinstance(x, str) for x in cc),
                    f"flights.common_connections must be a list of up to 4 strings")
                if isinstance(cc, list) and len(cc) < 2:
                    W.append(f"flights.common_connections has {len(cc)} (contract says 2-4)")
            if "typical_duration_h" in fl:
                err(is_num(fl["typical_duration_h"]) and 0 < fl["typical_duration_h"] < 48, "flights.typical_duration_h")
            for k in ("cheapest_months", "priciest_months"):
                if k in fl:
                    v = fl[k]
                    err(isinstance(v, list) and all(is_int(x) and 1 <= x <= 12 for x in v), f"flights.{k} {v!r}")
            if "booking_tip" in fl:
                err(isinstance(fl["booking_tip"], str), "flights.booking_tip")

    car = g.get("car")
    if "car" in g:
        if not isinstance(car, dict):
            E.append("car not an object")
        else:
            for k in ("needed", "why", "per_day_usd", "notes", "alternatives"):
                err(k in car, f"car missing {k}")
            if "needed" in car:
                err(car["needed"] in CAR_NEEDED, f"car.needed {car.get('needed')!r}")
            pd = car.get("per_day_usd")
            if "per_day_usd" in car:
                err(isinstance(pd, dict) and all(is_num(pd.get(c)) and pd[c] >= 0 for c in CAR_CLASSES),
                    f"car.per_day_usd needs numeric {CAR_CLASSES}")

    td = g.get("things_to_do")
    if "things_to_do" in g:
        if not isinstance(td, list):
            E.append("things_to_do not a list")
        else:
            err(8 <= len(td) <= 12, f"things_to_do has {len(td)}, need 8-12")
            for i, t in enumerate(td):
                if not isinstance(t, dict):
                    E.append(f"things_to_do[{i}] not an object")
                    continue
                tag = f"things_to_do[{i}] {str(t.get('name'))[:30]!r}"
                for k in ("name", "type", "cost_usd", "time_h", "tip"):
                    err(k in t, f"{tag} missing {k}")
                if "type" in t:
                    err(t["type"] in TODO_TYPES, f"{tag} type {t.get('type')!r}")
                if "cost_usd" in t:
                    err(is_num(t["cost_usd"]) and t["cost_usd"] >= 0, f"{tag} cost_usd")
                if "time_h" in t:
                    err(is_num(t["time_h"]) and t["time_h"] > 0, f"{tag} time_h")

    eat = g.get("eat")
    if "eat" in g:
        if not isinstance(eat, list):
            E.append("eat not a list")
        else:
            err(4 <= len(eat) <= 6, f"eat has {len(eat)}, need 4-6")
            for i, e in enumerate(eat):
                ok = isinstance(e, dict) and nonempty_str(e.get("name")) and "where" in e and \
                    is_num(e.get("cost_usd")) and e["cost_usd"] >= 0
                err(ok, f"eat[{i}] needs name, where, numeric cost_usd")

    for k in ("getting_around", "safety"):
        if k in g:
            err(nonempty_str(g[k]), f"{k} empty")
    if "airport_transfer_usd" in g:
        err(is_num(g["airport_transfer_usd"]) and g["airport_transfer_usd"] >= 0, "airport_transfer_usd not a number")

    dg = g.get("traveler_digest")
    if "traveler_digest" in g:
        if not isinstance(dg, dict):
            E.append("traveler_digest not an object")
        else:
            for k in DIGEST_KEYS:
                v = dg.get(k)
                err(isinstance(v, list) and 2 <= len(v) <= 5 and all(nonempty_str(x) for x in v),
                    f"traveler_digest.{k} needs 2-5 strings (got {len(v) if isinstance(v, list) else v!r})")

    th = g.get("threads")
    if "threads" in g:
        if not isinstance(th, list):
            E.append("threads not a list")
        else:
            if len(th) == 0:
                W.append("threads is empty (allowed when nothing real was found)")
            err(len(th) <= 5, f"threads has {len(th)}, max 5")
            urls = set()
            for i, t in enumerate(th):
                if not isinstance(t, dict):
                    E.append(f"threads[{i}] not an object")
                    continue
                u = t.get("url")
                err(isinstance(u, str) and re.match(r"^https://[^\s/]+\.[^\s]+$", u or ""),
                    f"threads[{i}] url {u!r} not https")
                err(u not in urls, f"threads[{i}] duplicate url")
                urls.add(u)
                err(nonempty_str(t.get("title")), f"threads[{i}] title empty")
                err(nonempty_str(t.get("source")), f"threads[{i}] source empty")

    it = g.get("sample_itinerary")
    if "sample_itinerary" in g:
        err(isinstance(it, list) and 3 <= len(it) <= 5 and all(nonempty_str(x) for x in it),
            f"sample_itinerary needs 3-5 strings")
    return E, W


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="*")
    ap.add_argument("--guides-dir", default=str(ROOT / "data" / "guides"))
    ap.add_argument("--destinations", default=str(ROOT / "data" / "destinations.json"))
    ap.add_argument("--strict-warnings", action="store_true")
    ap.add_argument("--quiet", action="store_true", help="only print files with errors + summary")
    a = ap.parse_args(argv)

    try:
        dests = json.load(open(a.destinations, encoding="utf-8"))
        dest_slugs = set(dests) if isinstance(dests, dict) else None
    except Exception as e:  # noqa: BLE001
        print(f"warning: cannot read destinations ({e}); skipping slug-exists check")
        dest_slugs = None

    files = [Path(f) for f in a.files] or sorted(Path(a.guides_dir).glob("*.json"))
    n_ok = n_bad = n_warn = n_err = 0
    for f in files:
        slug = f.stem
        try:
            g = json.load(open(f, encoding="utf-8"))
        except Exception as e:  # noqa: BLE001
            E, W = [f"invalid JSON: {e}"], []
        else:
            E, W = check_guide(g, slug, dest_slugs)
        if E:
            n_bad += 1
            n_err += len(E)
        else:
            n_ok += 1
        if W:
            n_warn += 1
        if E or (W and not a.quiet):
            print(f"{f.name}: {len(E)} error(s), {len(W)} warning(s)")
            for e in E:
                print(f"  ERROR {e}")
            for w in W:
                print(f"  warn  {w}")
    missing = sorted(dest_slugs - {f.stem for f in files}) if (dest_slugs is not None and not a.files) else []
    print(f"\nSummary: {len(files)} guide file(s): {n_ok} valid, {n_bad} with errors ({n_err} errors), "
          f"{n_warn} with warnings" + (f"; {len(missing)} of {len(dest_slugs)} destinations have no guide yet"
                                      if dest_slugs is not None and not a.files else ""))
    if n_bad or (a.strict_warnings and n_warn):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
