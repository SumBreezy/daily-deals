#!/usr/bin/env python3
"""Validate a deals.json against CONTRACT.md (+ optional hotel_name/nights/hotel links from v2). Usage: python tests/validate_deals.py [path]"""
import json, re, sys
p = sys.argv[1] if len(sys.argv) > 1 else "data/deals.json"
D = json.load(open(p, encoding="utf-8"))
errs = []
def chk(c, m):
    if not c: errs.append(m)
for k in ("generated_at", "date", "home_airports", "source_stats", "deals"):
    chk(k in D, f"top-level missing {k}")
chk(re.fullmatch(r"\d{4}-\d{2}-\d{2}", D.get("date", "")), "bad date")
for s in D.get("source_stats", []):
    chk(set(s) >= {"source", "items", "deals", "ok", "error"}, f"source_stats keys {s}")
TYPES = {"flight", "package", "hotel", "cruise", "error_fare", "points", "other"}
KEYS = ["id", "title", "type", "source", "url", "published", "first_seen", "is_new", "summary", "price_usd",
        "price_is_roundtrip", "cabin", "origin_iata", "origin_text", "from_home", "dest_slug", "dest_city",
        "dest_country", "dest_iata", "region", "travel_window", "expires", "savings_pct", "score", "tags",
        "breakdown", "links"]
BD = ["nights", "travelers", "tier", "flight_pp", "hotel_per_night", "hotel_total", "food_total",
      "transport_total", "activities_total", "total_pp", "total_for_two"]
LINKS = ["google_flights", "kayak", "skyscanner", "booking", "airbnb", "hotels", "tripadvisor", "maps"]
HOTEL_LINKS = ["hotel_booking", "hotel_reviews"]  # optional, only when hotel_name is known
ids = set()
prev = 101
for d in D.get("deals", []):
    t = d.get("title", "")[:50]
    for k in KEYS:
        chk(k in d, f"{t}: missing {k}")
    chk(d["id"] not in ids and re.fullmatch(r"[0-9a-f]{12}", d["id"]), f"{t}: bad/dup id"); ids.add(d["id"])
    chk(d["type"] in TYPES, f"{t}: type {d['type']}")
    chk(isinstance(d["score"], int) and 0 <= d["score"] <= 100, f"{t}: score")
    chk(d["score"] <= prev, "not sorted by score"); prev = d["score"]
    chk(len(d["summary"]) <= 400, f"{t}: summary too long")
    chk(d["cabin"] in (None, "economy", "premium", "business", "first"), f"{t}: cabin")
    chk(isinstance(d["origin_iata"], list), f"{t}: origin_iata")
    chk(d["price_usd"] is None or isinstance(d["price_usd"], int), f"{t}: price type")
    chk(isinstance(d["tags"], list), f"{t}: tags")
    lk = set(d["links"])
    chk(lk >= set(LINKS) and lk - set(LINKS) <= set(HOTEL_LINKS), f"{t}: links keys {sorted(lk ^ set(LINKS))}")
    # optional v2 fields
    hn = d.get("hotel_name")
    chk(hn is None or (isinstance(hn, str) and 0 < len(hn) <= 100), f"{t}: hotel_name")
    n = d.get("nights")
    chk(n is None or (isinstance(n, int) and not isinstance(n, bool) and 1 <= n <= 60), f"{t}: nights {n!r}")
    if hn:
        for k in HOTEL_LINKS:
            chk(isinstance(d["links"].get(k), str) and d["links"][k].startswith("https://"), f"{t}: links.{k} missing for hotel_name")
    else:
        chk(not (lk & set(HOTEL_LINKS)), f"{t}: hotel links without hotel_name")
    if d["breakdown"] is not None:
        b = d["breakdown"]
        for k in BD: chk(k in b, f"{t}: breakdown missing {k}")
        chk(b["total_pp"] == b["flight_pp"] + b["hotel_total"] + b["food_total"] + b["transport_total"] + b["activities_total"], f"{t}: total_pp math")
chk(len(D.get("deals", [])) <= 300, "too many deals")
print(f"{p}: {len(D.get('deals', []))} deals, {len(errs)} errors")
for e in errs[:40]: print("  -", e)
sys.exit(1 if errs else 0)
