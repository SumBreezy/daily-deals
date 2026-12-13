#!/usr/bin/env python3
"""Compile data/planner.json from data/guides/*.json + data/destinations.json (see CONTRACT2.md).

Usage:
  python scripts/build_planner_index.py
  python scripts/build_planner_index.py --guides-dir DIR --destinations PATH --out /tmp/out/planner.json

Never crashes on bad input: unreadable guides, guides whose slug is unknown, or guides without
12 usable months are skipped with a warning; other missing pieces become null (with a warning).
If nothing changed except the timestamp, the file is left untouched (no noisy daily commits).
Stdlib only.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
HOME = ("ORD", "MDW", "IND")
TIERS = ("budget", "mid", "upscale")


def warn(msg: str) -> None:
    print(f"warning: {msg}", file=sys.stderr, flush=True)


def _num(x):
    return x if isinstance(x, (int, float)) and not isinstance(x, bool) else None


def _months_list(v):
    if not isinstance(v, list):
        return None
    out = sorted({int(x) for x in v if isinstance(x, (int, float)) and not isinstance(x, bool) and 1 <= x <= 12})
    return out


def compile_guide(slug: str, g: dict) -> tuple[dict | None, list[str]]:
    """Return (planner entry or None if unusable, list of warnings)."""
    w: list[str] = []
    months = g.get("months")
    by_m: dict[int, dict] = {}
    if isinstance(months, list):
        for m in months:
            if isinstance(m, dict) and isinstance(m.get("m"), int) and 1 <= m["m"] <= 12:
                by_m.setdefault(m["m"], m)
    if len(by_m) != 12:
        return None, [f"{slug}: months has {len(by_m)} usable entries (need 12); skipped"]

    def series(key, allowed=None):
        out = []
        for i in range(1, 13):
            v = _num(by_m[i].get(key))
            if v is not None and allowed is not None and v not in allowed:
                v = None
            if v is None:
                w.append(f"{slug}: month {i} {key} missing/invalid")
            out.append(int(v) if isinstance(v, float) and v.is_integer() else v)
        return out

    e: dict = {
        "mp": series("price", (1, 2, 3)),
        "mc": series("crowds", (1, 2, 3)),
        "hi": series("hi_f"),
        "rain": series("rain_days"),
    }
    fl = g.get("flights") if isinstance(g.get("flights"), dict) else {}
    if not fl:
        w.append(f"{slug}: flights missing")
    e["fc"] = _months_list(fl.get("cheapest_months")) or []
    e["fp"] = _months_list(fl.get("priciest_months")) or []

    car = g.get("car") if isinstance(g.get("car"), dict) else {}
    needed = car.get("needed")
    if needed not in ("no", "optional", "recommended", "essential"):
        w.append(f"{slug}: car.needed missing/invalid")
        needed = None
    e["car"] = needed
    pd = car.get("per_day_usd") if isinstance(car.get("per_day_usd"), dict) else {}
    e["car_day"] = _num(pd.get("economy"))

    e["xfer"] = _num(g.get("airport_transfer_usd"))
    if e["xfer"] is None:
        w.append(f"{slug}: airport_transfer_usd missing")

    hmin: dict = {t: None for t in TIERS}
    for h in g.get("hotels") if isinstance(g.get("hotels"), list) else []:
        if not isinstance(h, dict) or h.get("tier") not in TIERS:
            continue
        tu = h.get("typical_usd")
        if isinstance(tu, list) and tu and _num(tu[0]) is not None and tu[0] > 0:
            cur = hmin[h["tier"]]
            hmin[h["tier"]] = tu[0] if cur is None else min(cur, tu[0])
    if any(v is None for v in hmin.values()):
        w.append(f"{slug}: no hotel price for tier(s) {[t for t, v in hmin.items() if v is None]}")
    e["hmin"] = hmin

    ns = fl.get("nonstop_from") if isinstance(fl.get("nonstop_from"), dict) else {}
    e["nonstop"] = [a for a in HOME if isinstance(ns.get(a), list) and any(str(x).strip() for x in ns[a])]
    return e, w


def build(guides_dir: Path, destinations: Path) -> tuple[dict, list[str], int]:
    warnings: list[str] = []
    try:
        dests = json.load(open(destinations, encoding="utf-8"))
        if not isinstance(dests, dict):
            raise ValueError("not an object")
    except Exception as ex:  # noqa: BLE001
        warnings.append(f"cannot read {destinations} ({ex}); slug check disabled")
        dests = None
    out: dict = {}
    files = sorted(guides_dir.glob("*.json")) if guides_dir.is_dir() else []
    if not files:
        warnings.append(f"no guides found in {guides_dir}")
    for f in files:
        slug = f.stem
        try:
            g = json.load(open(f, encoding="utf-8"))
        except Exception as ex:  # noqa: BLE001  (file may be mid-write)
            warnings.append(f"{f.name}: unreadable JSON ({str(ex)[:80]}); skipped")
            continue
        if not isinstance(g, dict):
            warnings.append(f"{f.name}: not a JSON object; skipped")
            continue
        if g.get("slug") not in (None, slug):
            warnings.append(f"{f.name}: slug {g.get('slug')!r} != filename; skipped")
            continue
        if dests is not None and slug not in dests:
            warnings.append(f"{f.name}: slug not in destinations.json; skipped")
            continue
        try:
            entry, w = compile_guide(slug, g)
        except Exception as ex:  # noqa: BLE001  never crash on odd shapes
            entry, w = None, [f"{slug}: {type(ex).__name__}: {ex}; skipped"]
        warnings.extend(w)
        if entry is not None:
            out[slug] = entry
    return out, warnings, len(files)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--guides-dir", default=str(DATA / "guides"))
    ap.add_argument("--destinations", default=str(DATA / "destinations.json"))
    ap.add_argument("--out", default=str(DATA / "planner.json"))
    ap.add_argument("--verbose", action="store_true", help="print every warning (default: first 30)")
    a = ap.parse_args(argv)

    dests, warnings, n_files = build(Path(a.guides_dir), Path(a.destinations))
    out_path = Path(a.out)
    try:
        old = json.load(open(out_path, encoding="utf-8"))
    except Exception:  # noqa: BLE001
        old = None
    for w in warnings if a.verbose else warnings[:30]:
        warn(w)
    if len(warnings) > 30 and not a.verbose:
        warn(f"... {len(warnings) - 30} more (use --verbose)")
    if isinstance(old, dict) and old.get("dests") == dests:
        print(f"planner index unchanged: {len(dests)} destinations from {n_files} guide files", file=sys.stderr)
        return 0
    obj = {"generated_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(), "dests": dests}
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = out_path.with_suffix(out_path.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(obj, fh, ensure_ascii=False, separators=(",", ":"))
        fh.write("\n")
    os.replace(tmp, out_path)
    print(f"wrote {out_path}: {len(dests)} destinations from {n_files} guide files, {len(warnings)} warnings",
          file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
