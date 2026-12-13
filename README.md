# Daily Deals

A phone-friendly travel companion: a daily feed of travel deals plus a trip planner and destination guides, focused on trips out of Chicago (ORD/MDW) and Indianapolis (IND).

- Live site: https://sumbreezy.github.io/daily-deals/
- `index.html`, `app.js` and `style.css` make up the page. `data/deals.json` holds today's deals and `data/history/` keeps the last 30 days.
- `data/destinations.json` covers 211 destinations: hotel, food and transport costs, entry rules for US citizens, where to stay and tips.
- `.github/workflows/daily.yml` runs `scripts/build_deals.py` every morning around 4:17am Central. It scans about 40 deal feeds and commits the results.
- Run it by hand: Actions tab → "Daily deals refresh" → Run workflow.
- Optional: add a `TRAVELPAYOUTS_TOKEN` repo secret (free at travelpayouts.com) to add live cheapest fares from CHI/IND. See PIPELINE.md.
- **Plan tab:** pick dates, a destination (or Anywhere) and a budget to get an all-in estimate with flight, hotel and car options. Prices there are typical estimates unless marked as a real deal; every option links to live prices with your dates filled in.
- `data/guides/` holds one guide per destination (hotels, flights, car rental, month-by-month weather, things to do). `data/planner.json` is a compact index built from them by `scripts/build_planner_index.py`.
