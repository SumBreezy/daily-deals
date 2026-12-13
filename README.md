# Daily Deals

A phone-friendly daily feed of travel deals, focused on trips out of Chicago (ORD/MDW) and Indianapolis (IND).

- Live site: https://sumbreezy.github.io/daily-deals/
- `index.html`, `app.js` and `style.css` make up the page. `data/deals.json` holds today's deals and `data/history/` keeps the last 30 days.
- `data/destinations.json` covers 211 destinations: hotel, food and transport costs, entry rules for US citizens, where to stay and tips.
- `.github/workflows/daily.yml` runs `scripts/build_deals.py` every morning around 4:17am Central. It scans about 40 deal feeds and commits the results.
- Run it by hand: Actions tab → "Daily deals refresh" → Run workflow.
- Optional: add a `TRAVELPAYOUTS_TOKEN` repo secret (free at travelpayouts.com) to add live cheapest fares from CHI/IND. See PIPELINE.md.
