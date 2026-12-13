# Daily Deals v2 — "all-in-one travel companion" contract (shared by all agents)

Read CONTRACT.md first (v1: deals.json, destinations.json). This file adds the trip planner and
per-destination guides. The site is static (GitHub Pages, no backend, no build step, plain JS).
Owner lives in Indiana near Chicago; home airports ORD, MDW, IND; usually travels as 2.

HONESTY RULES (binding for every agent):
- Never invent review scores, star ratings, review counts, quotes, or prices presented as live.
- Hotels, restaurants, sights must be REAL places you are confident exist and are open. If unsure, leave it out.
- Prices in guides are "typical" ranges in USD for 2026–27; the UI labels them as typical/estimated.
- `threads` URLs must be real URLs that came back from a WebSearch/WebFetch you ran. Never construct or guess a URL.
- `traveler_digest` is your own paraphrased summary of what travelers commonly report. No quotes, no usernames.

## New files
```
data/guides/<slug>.json        one per destination in data/destinations.json (same slug). Lazy-loaded by the site.
data/planner.json              compact index compiled from guides by scripts/build_planner_index.py
data/fares.json                OPTIONAL cached real fares by month (only when TRAVELPAYOUTS_TOKEN is set)
scripts/build_planner_index.py
tests/validate_guides.py
```

## data/guides/<slug>.json
```json
{
 "slug": "lisbon-portugal",
 "updated": "2026-12",
 "wiki_title": "Lisbon",                      // exact English Wikipedia article title (used to fetch a photo)
 "months": [                                    // exactly 12, m = 1..12
   {"m": 1, "hi_f": 59, "lo_f": 47, "rain_days": 10, "crowds": 1, "price": 1, "note": "Mild, wet, cheapest month"}
 ],                                             // crowds and price: 1 low, 2 medium, 3 high. note <= 60 chars
 "when_to_go": "2-3 sentences: best time and why, what to avoid.",
 "events": [{"name": "Festas de Lisboa", "month": 6, "note": "Street parties; book early"}],   // 2-4
 "hotels": [                                    // 6-9 real hotels; at least 2 per tier
   {"name": "Hotel Avenida Palace", "area": "Baixa", "tier": "budget|mid|upscale",
    "style": "boutique|resort|all-inclusive|hostel|chain|apartment|historic|design",
    "typical_usd": [180, 260],                  // typical nightly range for a standard double, mid-season
    "known_for": "One sentence, what it is and why pick it.",
    "good_for": ["couples", "walkable"]}       // 1-3 of: couples, families, nightlife, beach, walkable, quiet, luxury, value, pool, views, foodies, business
 ],
 "flights": {
   "nonstop_from": {"ORD": ["TAP Air Portugal"], "MDW": [], "IND": []},   // airlines flying nonstop (seasonal ok, say so in tip)
   "common_connections": ["United via Newark", "Delta via JFK"],          // 2-4
   "typical_duration_h": 9.5,                   // typical total travel time from Chicago incl. connection
   "cheapest_months": [1, 2, 11], "priciest_months": [6, 7, 8],
   "booking_tip": "One or two sentences."
 },
 "car": {
   "needed": "no|optional|recommended|essential",
   "why": "One sentence.",
   "per_day_usd": {"economy": 35, "midsize": 45, "suv": 70, "minivan": 95},   // typical all-in base rates
   "notes": "Driving side, license/IDP, tolls, insurance gotchas, parking.",
   "alternatives": "Metro, trams, rideshare, day trips by train..."
 },
 "things_to_do": [                              // 8-12
   {"name": "Belém Tower", "type": "sight|museum|food|outdoors|tour|nightlife|daytrip|beach|family|show",
    "cost_usd": 10, "time_h": 1.5, "tip": "Short practical tip."}
 ],
 "eat": [{"name": "Pastel de nata", "where": "Manteigaria or Pastéis de Belém", "cost_usd": 2}],   // 4-6
 "getting_around": "2-3 sentences incl. how to get from the airport and what it costs.",
 "airport_transfer_usd": 15,                    // typical one-way airport to center, per vehicle/trip
 "safety": "2 sentences incl. the common scams or hazards.",
 "traveler_digest": {                           // 3-5 short items each
   "loved": ["..."], "complaints": ["..."], "tips": ["..."], "skip": ["..."]
 },
 "threads": [                                   // 2-5 REAL forum threads or trip reports found by search
   {"title": "...", "url": "https://...", "source": "Reddit r/travel | Tripadvisor forum | Rick Steves forum | FlyerTalk | blog"}
 ],
 "sample_itinerary": ["Day 1: ...", "Day 2: ...", "Day 3: ..."]   // 3-5 days, one line each
}
```

## data/planner.json (compiled; frontend loads once for "Anywhere" search)
```json
{"generated_at": "ISO", "dests": {"lisbon-portugal": {
   "mp": [1,1,2,2,2,3,3,3,2,2,1,1],            // months[].price by month
   "mc": [1,1,1,2,2,3,3,3,2,2,1,1],            // months[].crowds
   "hi": [59,61,...], "rain": [10,9,...],       // hi_f and rain_days by month
   "fc": [1,2,11], "fp": [6,7,8],              // flights cheapest / priciest months
   "car": "no", "car_day": 35,                 // car.needed and economy per day
   "xfer": 15,
   "hmin": {"budget": 70, "mid": 150, "upscale": 320},   // lowest typical_usd[0] among hotels in each tier (null if none)
   "nonstop": ["ORD"]                          // home airports with any nonstop
}}}
```

## data/fares.json (optional)
```json
{"generated_at": "ISO", "source": "Travelpayouts cached fares",
 "fares": {"lisbon-portugal": {"2027-03": {"price": 412, "origin": "ORD", "dest": "LIS", "airline": "TP",
            "transfers": 0, "depart": "2027-03-04", "return": "2027-03-11"}}}}
```

## Price model the planner uses (frontend, live in the browser)
- Hotel nightly = hotel.typical_usd midpoint × month price factor {1: 0.85, 2: 1.0, 3: 1.25} (month of check-in).
- Flight pp, in priority order: (a) a current deal in deals.json to that destination from a home airport whose
  travel_window covers the dates; (b) fares.json entry for that month; (c) destinations.typical_rt_from_chicago_usd ×
  {cheapest month: 0.8, priciest month: 1.3, otherwise 1.0} × 1.15 if the trip touches Thanksgiving week, Dec 20–Jan 3, or Mar 10–Apr 5 (spring break).
  Always label which of (a)/(b)/(c) a number is.
- Car = car.per_day_usd[class] × days (+ note on fuel/parking); rooms = ceil(travelers / 2).
- Food/activities/local transport from destinations.json tiers × days × travelers; airport transfer × 2.
- Add-ons the user can toggle: checked bags ($70 rt pp), travel insurance (~6% of trip), airport parking at ORD/MDW/IND ($15/day).

## Deep links (pre-fill dates, travelers, airports; all open in a new tab)
- Google Flights: https://www.google.com/travel/flights?q=Flights%20from%20ORD%20to%20LIS%20on%202027-03-05%20through%202027-03-12
- Kayak flights: https://www.kayak.com/flights/ORD-LIS/2027-03-05/2027-03-12/2adults
- Skyscanner: https://www.skyscanner.com/transport/flights/ord/lis/270305/270312/?adults=2
- Booking.com (specific hotel or city): https://www.booking.com/searchresults.html?ss=<hotel+name+city>&checkin=2027-03-05&checkout=2027-03-12&group_adults=2&no_rooms=1
- Google Hotels: https://www.google.com/travel/search?q=<hotel name city>%20March%205%20to%20March%2012
- Hotels.com: https://www.hotels.com/Hotel-Search?destination=<city>&startDate=2027-03-05&endDate=2027-03-12&adults=2
- Kayak hotels: https://www.kayak.com/hotels/<City>,<Country>/2027-03-05/2027-03-12/2adults
- Airbnb: https://www.airbnb.com/s/<City>--<Country>/homes?checkin=2027-03-05&checkout=2027-03-12&adults=2
- Vrbo: https://www.vrbo.com/search?destination=<city>&startDate=2027-03-05&endDate=2027-03-12&adults=2
- Tripadvisor reviews (hotel, sight, or city): https://www.tripadvisor.com/Search?q=<name city>
- Google reviews / map: https://www.google.com/maps/search/?api=1&query=<name city>
- Kayak cars: https://www.kayak.com/cars/<IATA>-a/2027-03-05/2027-03-12
- Expedia cars: https://www.expedia.com/carsearch?locn=<city>&date1=03/05/2027&date2=03/12/2027
- Turo: https://turo.com/us/en/search?location=<city>&startDate=03/05/2027&endDate=03/12/2027
- Tours: https://www.getyourguide.com/s/?q=<city>  and  https://www.viator.com/searchResults/all?text=<city>
- Forums: https://www.reddit.com/search/?q=<city>%20travel%20tips , https://www.tripadvisor.com/Search?q=<city>%20forum ,
  https://www.youtube.com/results?search_query=<city>%20travel%20guide , https://en.wikivoyage.org/wiki/<City>
