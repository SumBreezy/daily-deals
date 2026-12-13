# Daily Deals pipeline

`scripts/build_deals.py` runs every morning via `.github/workflows/daily.yml`
(10:17 UTC ≈ 4:17am Central, plus a manual "Run workflow" button) and commits
`data/deals.json`, `data/history/YYYY-MM-DD.json` and `data/history/index.json` (last 30 days).

## Commands
```bash
pip install feedparser requests python-dateutil
python scripts/build_deals.py                                   # normal run (feeds + data/raw_seed.json)
python scripts/build_deals.py --offline --raw tests/fixture_raw.json --table   # no network, print table
python scripts/build_deals.py --raw extra.json --raw more.json  # ingest RawItem lists (repeatable)
python tests/validate_deals.py data/deals.json                  # check output against CONTRACT.md
```
Other flags: `--destinations PATH`, `--sources PATH`, `--out-dir DIR`, `--no-seed`,
`--max-age-days N` (default 21), `--debug` (shows dropped items and why).

## Sources (`data/sources.json`)
Each entry: `name, url, kind:"rss", weight (0.5–1.5), category, enabled, verified, note`.
`verified: true` = fetched and parsed successfully on 2026-12-12/13.
Main deal feeds: The Flight Deal (all + Chicago), Fare Deal Alert, Travelzoo, TravelPirates US,
Secret Flying (+USA), Thrifty Traveler, TPG, Travel Off Path, View from the Wing, Doctor of Credit,
Frequent Miler, Miles to Memories, 10xTravel, AwardWallet, DansDeals, Travel Update, Eye of the Flyer,
Frugal Flyer, Fly4free, Cruise Hive, Cruise Fever, TravelPulse, OMAAT, Loyalty Lobby, Smarter Travel,
Reddit (r/TravelHacks, r/Flights, r/awardtravel, r/shoestring) and 9 Google News searches.
To add one, append an entry; to silence a broken one set `"enabled": false`.
A failing source never stops the run: it shows up in `source_stats` with `ok:false`, and
yesterday's deals from it are carried over.

## Optional API tokens
Everything works without tokens. To add live fares:
1. **Travelpayouts / Aviasales Data API** (free): sign up at travelpayouts.com → Profile → API token.
2. In GitHub: repo → Settings → Secrets and variables → Actions → New repository secret
   `TRAVELPAYOUTS_TOKEN`. The workflow passes it to the script, which then queries
   `aviasales/v3/prices_for_dates` for the cheapest cached round-trips from CHI (ORD+MDW) and IND
   for the next 4 months, keeping only destinations in `destinations.json` that are ≥15% under typical.
Locally: `TRAVELPAYOUTS_TOKEN=xxx python scripts/build_deals.py`.

Amadeus Self-Service was shut down in 2026, so it is not used. Kiwi Tequila is closed to new users.

## Breakdown math
`total_pp = flight_pp + hotel_total + food_total + transport_total + activities_total`
`total_for_two = 2 × (flight_pp + food + transport + activities) + hotel_total` (the hotel room is shared).
Packages: `flight_pp` = package price, hotel 0, `package_includes_hotel: true`, and `total_for_two` doubles
everything. Hotel deals: flight is the destination's typical fare (`flight_estimated: true`).
Default nights: 4 for Caribbean/Mexico/USA/Canada/Hawaii, 7 for everything else.
