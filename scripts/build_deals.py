#!/usr/bin/env python3
"""Daily Deals pipeline.

Fetches travel-deal feeds (data/sources.json), optional APIs (token-gated), and
raw item files, extracts structured deals, scores them and writes:
  data/deals.json, data/history/YYYY-MM-DD.json, data/history/index.json

Usage:
  python scripts/build_deals.py                       # normal daily run
  python scripts/build_deals.py --offline --raw tests/fixture_raw.json --table
  python scripts/build_deals.py --destinations /tmp/dest.json

Deps: feedparser, requests, python-dateutil (stdlib otherwise).
"""
from __future__ import annotations

import argparse
import concurrent.futures as cf
import datetime as dt
import hashlib
import html
import json
import os
import re
import sys
import time
import urllib.parse
from pathlib import Path
from zoneinfo import ZoneInfo

try:
    import feedparser  # type: ignore
except ImportError:  # pragma: no cover
    feedparser = None
try:
    import requests  # type: ignore
except ImportError:  # pragma: no cover
    requests = None
try:
    from dateutil import parser as dateparser  # type: ignore
except ImportError:  # pragma: no cover
    dateparser = None

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
TZ = ZoneInfo("America/Chicago")
HOME_AIRPORTS = ["ORD", "MDW", "IND"]
NEARBY_AIRPORTS = ["SBN", "MKE", "GRR"]
MAX_DEALS = 300
HISTORY_DAYS = 30
DEFAULT_MAX_AGE_DAYS = 21
UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/131.0 Safari/537.36 DailyDealsBot/1.0 (+https://github.com/)")

# Rough fixed FX rates (to USD). Converted prices are tagged "converted".
FX = {"EUR": 1.10, "GBP": 1.30, "CAD": 0.73, "AUD": 0.66}

SHORT_NIGHT_REGIONS = {"Caribbean", "Mexico & Central America", "USA", "Canada", "Hawaii"}
BEACH_REGIONS = {"Caribbean", "Mexico & Central America", "Hawaii"}

# ---------------------------------------------------------------------------
# US cities -> airports (origins + domestic destinations)
# ---------------------------------------------------------------------------
US_CITIES = {
    "chicago": ["ORD", "MDW"], "chicago o'hare": ["ORD"], "o'hare": ["ORD"], "ohare": ["ORD"],
    "chicago midway": ["MDW"], "midway": ["MDW"], "indianapolis": ["IND"], "indy": ["IND"],
    "south bend": ["SBN"], "milwaukee": ["MKE"], "grand rapids": ["GRR"],
    "new york": ["JFK", "LGA", "EWR"], "new york city": ["JFK", "LGA", "EWR"], "nyc": ["JFK", "LGA", "EWR"],
    "newark": ["EWR"], "los angeles": ["LAX"], "san francisco": ["SFO"], "oakland": ["OAK"],
    "san jose": ["SJC"], "seattle": ["SEA"], "portland": ["PDX"], "boston": ["BOS"],
    "washington": ["IAD", "DCA"], "washington dc": ["IAD", "DCA"], "washington d.c.": ["IAD", "DCA"],
    "baltimore": ["BWI"], "philadelphia": ["PHL"], "atlanta": ["ATL"], "miami": ["MIA"],
    "fort lauderdale": ["FLL"], "orlando": ["MCO"], "tampa": ["TPA"], "fort myers": ["RSW"],
    "west palm beach": ["PBI"], "jacksonville": ["JAX"], "dallas": ["DFW"], "dallas/fort worth": ["DFW"],
    "houston": ["IAH", "HOU"], "austin": ["AUS"], "san antonio": ["SAT"], "denver": ["DEN"],
    "phoenix": ["PHX"], "las vegas": ["LAS"], "salt lake city": ["SLC"], "minneapolis": ["MSP"],
    "detroit": ["DTW"], "cleveland": ["CLE"], "columbus": ["CMH"], "cincinnati": ["CVG"],
    "pittsburgh": ["PIT"], "st. louis": ["STL"], "st louis": ["STL"], "kansas city": ["MCI"],
    "nashville": ["BNA"], "charlotte": ["CLT"], "raleigh": ["RDU"], "raleigh/durham": ["RDU"],
    "new orleans": ["MSY"], "san diego": ["SAN"], "sacramento": ["SMF"], "albuquerque": ["ABQ"],
    "honolulu": ["HNL"], "maui": ["OGG"], "kona": ["KOA"], "kauai": ["LIH"], "anchorage": ["ANC"],
    "louisville": ["SDF"], "memphis": ["MEM"], "omaha": ["OMA"], "des moines": ["DSM"],
    "madison": ["MSN"], "buffalo": ["BUF"], "hartford": ["BDL"], "providence": ["PVD"],
    "richmond": ["RIC"], "norfolk": ["ORF"], "savannah": ["SAV"], "charleston": ["CHS"],
    "boise": ["BOI"], "reno": ["RNO"], "tucson": ["TUS"], "el paso": ["ELP"], "oklahoma city": ["OKC"],
    "tulsa": ["TUL"], "spokane": ["GEG"], "burlington": ["BTV"], "portland, maine": ["PWM"],
    "palm springs": ["PSP"], "san juan": ["SJU"], "aguadilla": ["BQN"], "st. thomas": ["STT"],
    "dayton": ["DAY"], "fort wayne": ["FWA"], "evansville": ["EVV"], "peoria": ["PIA"],
    "key west": ["EYW"], "myrtle beach": ["MYR"], "bozeman": ["BZN"], "jackson hole": ["JAC"],
    "sarasota": ["SRQ"], "pensacola": ["PNS"], "destin": ["VPS"], "asheville": ["AVL"],
}
AIRPORT_CITY = {}
for _c, _codes in US_CITIES.items():
    for _code in _codes:
        AIRPORT_CITY.setdefault(_code, _c.title())
AIRPORT_CITY.update({"ORD": "Chicago", "MDW": "Chicago", "IND": "Indianapolis"})
US_STATES = {"florida", "hawaii", "california", "texas", "puerto rico", "alaska", "nevada", "arizona",
             "colorado", "new york", "louisiana", "tennessee", "georgia", "utah", "washington",
             "massachusetts", "illinois", "indiana", "us virgin islands", "usvi", "montana", "wyoming",
             "south carolina", "north carolina", "oregon"}

MONTHS = {m: i for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july", "august",
     "september", "october", "november", "december"], 1)}
MON_ABBR = {k[:3]: v for k, v in MONTHS.items()}
MON_ABBR["sept"] = 9
MONTH_RE = (r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|"
            r"sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)")
SEASONS = {"spring": [3, 4, 5], "summer": [6, 7, 8], "fall": [9, 10, 11], "autumn": [9, 10, 11],
           "winter": [12, 1, 2]}
SHORT_MON = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

# Words that are also destination aliases; only match them when capitalised.
COMMON_WORD_ALIASES = {"nice", "split", "bath", "male", "mobile", "reading", "orange", "victoria",
                       "florence", "sorrento", "york", "cork", "guadalupe", "mustique", "page",
                       "chicago", "paris", "rome", "valencia", "santiago", "cordoba", "jersey",
                       "georgia", "jordan", "turkey", "chile", "panama", "china", "japan", "nevis",
                       "bali", "kona", "maui", "hilo", "aspen", "vail", "sedona", "napa", "lima"}


def mon_num(s: str) -> int | None:
    s = s.lower().rstrip(".")
    return MONTHS.get(s) or MON_ABBR.get(s[:4] if s.startswith("sept") else s[:3])


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
TAG_RE = re.compile(r"<[^>]+>")
WS_RE = re.compile(r"\s+")


def clean_text(s: str | None) -> str:
    if not s:
        return ""
    s = html.unescape(TAG_RE.sub(" ", str(s)))
    s = s.replace(" ", " ").replace("​", "")
    s = re.sub(r"The post .{0,200}? appeared first on .{0,80}?\.?$", "", WS_RE.sub(" ", s)).strip()
    s = re.sub(r"\[(?:…|\.\.\.)\]|Read More\s*»?|Continue reading.*$", "", s).strip()
    return s


def now_utc() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def parse_date(s) -> dt.datetime | None:
    if not s:
        return None
    if isinstance(s, dt.datetime):
        d = s
    else:
        try:
            d = dateparser.parse(str(s)) if dateparser else dt.datetime.fromisoformat(str(s))
        except Exception:
            return None
    if d is None:
        return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=dt.timezone.utc)
    return d


def load_json(path: Path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def write_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
        f.write("\n")
    os.replace(tmp, path)


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ---------------------------------------------------------------------------
# Fetching
# ---------------------------------------------------------------------------
def http_get(url: str, timeout: int = 35, retries: int = 2, params=None, headers=None):
    if requests is None:
        raise RuntimeError("requests not installed")
    h = {"User-Agent": UA, "Accept": "application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.8",
         "Accept-Language": "en-US,en;q=0.8"}
    if headers:
        h.update(headers)
    last = None
    for attempt in range(retries + 1):
        try:
            r = requests.get(url, params=params, headers=h, timeout=timeout)
            if r.status_code in (429, 500, 502, 503, 504) and attempt < retries:
                time.sleep(1.5 * (attempt + 1))
                continue
            r.raise_for_status()
            return r
        except Exception as e:  # noqa: BLE001
            last = e
            if attempt < retries:
                time.sleep(1.5 * (attempt + 1))
    raise last  # type: ignore[misc]


def fetch_feed(src: dict) -> list[dict]:
    if feedparser is None:
        raise RuntimeError("feedparser not installed")
    r = http_get(src["url"])
    fp = feedparser.parse(r.content)
    if fp.bozo and not fp.entries:
        raise RuntimeError(f"unparseable feed: {getattr(fp, 'bozo_exception', '')!s:.120}")
    items = []
    for e in fp.entries[:80]:
        summary = e.get("summary") or ""
        if not summary and e.get("content"):
            summary = e["content"][0].get("value", "")
        pub = None
        for key in ("published_parsed", "updated_parsed"):
            if e.get(key):
                pub = dt.datetime(*e[key][:6], tzinfo=dt.timezone.utc).isoformat()
                break
        items.append({"title": clean_text(e.get("title")), "summary": clean_text(summary)[:3000],
                      "url": e.get("link") or "", "published": pub, "source": src["name"],
                      "source_type": "rss"})
    return items


def fetch_travelpayouts(token: str, dest_index: "DestIndex") -> list[dict]:
    """Aviasales Data API v3 prices_for_dates: cheapest cached round-trips from CHI/IND.

    Docs: https://support.travelpayouts.com/hc/en-us/articles/203956163-Aviasales-Data-API
    """
    items = []
    today = dt.date.today()
    months = []
    y, m = today.year, today.month
    for _ in range(4):
        m += 1
        if m > 12:
            y, m = y + 1, 1
        months.append(f"{y}-{m:02d}")
    errors = []
    for origin in ("CHI", "IND"):
        for month in months:
            params = {"origin": origin, "departure_at": month, "one_way": "false", "direct": "false",
                      "currency": "usd", "market": "us", "sorting": "price", "unique": "true",
                      "limit": 100, "page": 1, "token": token}
            try:
                r = http_get("https://api.travelpayouts.com/aviasales/v3/prices_for_dates", params=params,
                             headers={"Accept": "application/json", "X-Access-Token": token}, retries=1)
                js = r.json()
            except Exception as e:  # noqa: BLE001
                errors.append(f"{origin} {month}: {e}")
                continue
            if not js.get("success", True):
                errors.append(f"{origin} {month}: {js.get('error')}")
                continue
            for row in js.get("data") or []:
                dest_code = (row.get("destination") or "").upper()
                dst_air = (row.get("destination_airport") or dest_code).upper()
                slug = dest_index.by_iata.get(dst_air) or dest_index.by_iata.get(dest_code)
                price = row.get("price")
                if not slug or not price:
                    continue
                rec = dest_index.dests[slug]
                typical = rec.get("typical_rt_from_chicago_usd") or 0
                if typical and price > typical * 0.85 and price > 250:
                    continue  # not a deal
                o_air = (row.get("origin_airport") or ("ORD" if origin == "CHI" else origin)).upper()
                dep = (row.get("departure_at") or "")[:10]
                ret = (row.get("return_at") or "")[:10]
                stops = row.get("transfers")
                stop_txt = "nonstop" if stops == 0 else (f"{stops} stop{'s' if stops and stops > 1 else ''}" if stops is not None else "")
                window = f"{dep} to {ret}" if dep and ret else None
                link = row.get("link") or ""
                url = ("https://www.aviasales.com" + link) if link.startswith("/") else (
                    f"https://www.google.com/travel/flights?q=Flights%20from%20{o_air}%20to%20{dst_air}")
                items.append({
                    "title": f"{AIRPORT_CITY.get(o_air, o_air)} ({o_air}) to {rec['city']} ({dst_air}) ${round(price)} roundtrip",
                    "summary": f"Cheapest cached fare on {row.get('airline', '')} {stop_txt}, departing {dep}, returning {ret}. Prices are cached from recent searches and may change.",
                    "url": url, "published": now_utc().isoformat(), "source": "Travelpayouts (Aviasales)",
                    "source_type": "api",
                    "hint": {"price_usd": round(price), "origin_iata": [o_air], "dest_iata": dst_air,
                             "dest_city": rec["city"], "dest_country": rec.get("country"), "type": "flight",
                             "travel_window": window, "roundtrip": True},
                })
    if errors and not items:
        raise RuntimeError("; ".join(errors[:3]))
    # keep only the cheapest per destination
    best = {}
    for it in items:
        k = it["hint"]["dest_iata"]
        if k not in best or it["hint"]["price_usd"] < best[k]["hint"]["price_usd"]:
            best[k] = it
    return list(best.values())


# ---------------------------------------------------------------------------
# Destination index
# ---------------------------------------------------------------------------
class DestIndex:
    def __init__(self, dests: dict):
        self.dests = dests if isinstance(dests, dict) else {}
        self.by_iata: dict[str, str] = {}
        pats: list[tuple[str, str]] = []
        for slug, d in self.dests.items():
            if not isinstance(d, dict) or not d.get("city"):
                continue
            for code in d.get("iata") or []:
                self.by_iata.setdefault(str(code).upper(), slug)
            names = {str(d["city"]).lower()} | {str(a).lower() for a in (d.get("aliases") or [])}
            names |= {re.sub(r"\s*\(.*?\)", "", n).strip() for n in names}  # "kona (big island)" -> "kona"
            for n in names:
                n = n.strip()
                if len(n) >= 3:
                    pats.append((n, slug))
        pats.sort(key=lambda p: -len(p[0]))
        self.aliases = pats
        self._compiled = [(re.compile(r"(?<![\w])" + re.escape(a) + r"(?![\w])", re.I), a, s) for a, s in pats]

    def __len__(self):
        return len(self.dests)

    def match(self, text: str) -> tuple[str | None, int]:
        """Return (slug, position) of the earliest, longest alias match in text."""
        if not text or not self._compiled:
            return None, -1
        best = (None, 10 ** 9, 0)
        for rx, alias, slug in self._compiled:
            for m in rx.finditer(text):
                if alias in COMMON_WORD_ALIASES and not m.group(0)[0].isupper():
                    continue
                pos = m.start()
                if pos < best[1] or (pos == best[1] and len(alias) > best[2]):
                    best = (slug, pos, len(alias))
                break
        return (best[0], best[1]) if best[0] else (None, -1)

    def match_iata(self, text: str) -> str | None:
        for m in re.finditer(r"\(([A-Z]{3})\)|\b([A-Z]{3})\s*(?:-|–|→|to)\s*([A-Z]{3})\b", text or ""):
            for code in [c for c in m.groups() if c][::-1]:
                if code in self.by_iata and code not in HOME_AIRPORTS:
                    return self.by_iata[code]
        return None


# ---------------------------------------------------------------------------
# Extraction
# ---------------------------------------------------------------------------
PRICE_RE = re.compile(
    r"(?P<cur1>US\$|C\$|CA\$|CAD\s?\$|A\$|AU\$|\$|€|£)\s?(?P<n1>\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?(?!\d)"
    r"|(?<![\w.])(?P<n2>\d{1,3}(?:[,.]\d{3})+|\d+)(?:\.\d{2})?\s?(?P<cur2>USD|EUR|GBP|CAD|€|£|dollars|euros?)\b",
    re.I)
PRE_BAD = re.compile(r"(save|saving|spend|earn|up to|worth|credit|fee|bonus|over|win|prizes?|cash|reward|"
                     r"value|than|get|receive|fine|bill|settle|lawsuit|million|billion|tax|refund|deposit|"
                     r"compensation|budget of|salary)\W*$", re.I)
POST_BAD = re.compile(r"^\W{0,3}(?:\w+\W+){0,2}?(off\b|back\b|credit|statement|bonus|mqd|in mqd|annual|"
                      r"gift|value|worth|million|billion|fine|fee\b|cash ?back|reward|referral|"
                      r"settlement|in savings|discount)", re.I)
PER_NIGHT_RE = re.compile(r"^\W{0,3}(?:/\s?(?:night|nt|double)|per night|a night|nightly|pn\b)", re.I)
PER_PERSON_RE = re.compile(r"^\W{0,3}(?:pp\b|p\.p\.|per person|/person|per traveler)", re.I)


def find_prices(text: str) -> list[dict]:
    out = []
    for m in PRICE_RE.finditer(text or ""):
        num = m.group("n1") or m.group("n2")
        cur = (m.group("cur1") or m.group("cur2") or "$").upper()
        val = float(re.sub(r"[,.](?=\d{3}\b)", "", num).replace(",", ""))
        pre = text[max(0, m.start() - 28):m.start()]
        post = text[m.end():m.end() + 30]
        if PRE_BAD.search(pre) or POST_BAD.search(post):
            continue
        if re.match(r"^\s?%|^\s?(?:k\b|points|miles|avios|pts)", post, re.I):
            continue
        if re.search(r"\d\s*$", pre):
            continue
        if cur in ("€", "EUR", "EURO", "EUROS"):
            code = "EUR"
        elif cur in ("£", "GBP"):
            code = "GBP"
        elif cur in ("C$", "CA$", "CAD", "CAD $", "CAD$"):
            code = "CAD"
        elif cur in ("A$", "AU$"):
            code = "AUD"
        else:
            code = "USD"
        usd = val * FX.get(code, 1.0)
        if usd < 15 or usd > 25000:
            continue
        out.append({"usd": round(usd), "orig": val, "cur": code, "start": m.start(),
                    "per_night": bool(PER_NIGHT_RE.search(post)), "per_person": bool(PER_PERSON_RE.search(post)),
                    "from": bool(re.search(r"(from|starting at|as low as|just|only)\W*$", pre, re.I))})
    return out


def extract_price(title: str, summary: str) -> dict | None:
    for text in (title, summary[:1200]):
        ps = find_prices(text)
        if not ps:
            continue
        # prefer "from $X" phrasing in summary; title: first price (TFD/Travelzoo lead with lowest)
        if text is summary:
            pref = [p for p in ps if p["from"]]
            if pref:
                return pref[0]
        return ps[0]
    return None


ROUTE_PATTERNS = [
    # The Flight Deal / Fare Deal Alert: "American: Chicago – San Juan, Puerto Rico. $177 ..."
    re.compile(r"^[^:]{2,45}:\s*(?P<o>[^–—]+?)\s+[–—-]\s+(?P<d>[^.$]+?)(?:\s*\(and vice versa\))?\.\s"),
    # "Chicago to Lisbon, Portugal for only $387" / "Non-stop from Chicago to Tokyo for $..."
    re.compile(r"(?:^(?:[^:]{2,30}:\s*)?|\b(?P<kw>from) )(?P<o>[A-Z][\w.'’ /&,-]{1,60}?)\s+(?:to|→|->)\s+"
               r"(?P<d>[A-Z][\w.'’ ,()-]{1,60}?)(?=\s+(?:for|from|only|in|on|with|starting|nonstop|non-stop|round|\$|€|£)\b|\s*[$€£!:;|(]|\s+[–—-]\s|\.\s|\.?$)"),
    re.compile(r"(?P<o>[A-Z][\w.' ]{1,30}?)\s*\(?(?:[A-Z]{3})?\)?\s*(?:→|->|–|—)\s*(?P<d>[A-Z][\w.' ,]{1,40}?)(?=\s*[:$€£(]|\s+for\b|\s+from\b|$)"),
]
TO_DEST_RE = re.compile(r"\b(?i:flights?|fly|fares?|getaway|trip|vacation|escape|deals?|nonstop|non-stop|service|cruise)\s+to\s+"
                        r"(?P<d>[A-Z][\w.'’ ]{1,40}?)(?=\s*[^\w\s'’]|\s+(?:for|from|in|on|with|this|and|during|over)\b|\s*$)")


def split_origins(otext: str) -> tuple[list[str], str | None]:
    """'Chicago / Indianapolis' -> (['ORD','MDW','IND'], 'Chicago, Indianapolis')."""
    codes: list[str] = []
    names: list[str] = []
    t = re.sub(r"\b(?:many|multiple|several|various|most)\s+(?:us|u\.s\.)?\s*cities\b", "", otext, flags=re.I)
    for part in re.split(r"\s*(?:/|,|&|\band\b|\bor\b|\+)\s*", t):
        p = part.strip(" .()").lower()
        p = re.sub(r"\s*\(?[a-z]{3}\)?$", lambda m: "" if m.group(0).strip(" ()").upper() in AIRPORT_CITY else m.group(0), p)
        p = re.sub(r"^(?:(?:the|non-?stop|direct|cheap|flights?|from)\s+)+", "", p)
        if not p:
            continue
        if p in US_CITIES:
            for c in US_CITIES[p]:
                if c not in codes:
                    codes.append(c)
            names.append(p.title() if p not in ("nyc",) else "New York")
        elif p.upper() in AIRPORT_CITY:
            codes.append(p.upper())
            names.append(AIRPORT_CITY[p.upper()])
    return codes, (", ".join(dict.fromkeys(names)) if names else None)


def find_origin_anywhere(text: str) -> tuple[list[str], str | None]:
    m = re.search(r"\bfrom\s+((?:[A-Z][\w.']+(?:\s+[A-Z][\w.']+){0,2})(?:\s*(?:/|,|&|and|or)\s*(?:[A-Z][\w.']+(?:\s+[A-Z][\w.']+){0,2}))*)", text)
    if m:
        codes, name = split_origins(m.group(1))
        if codes:
            return codes, name
    m = re.search(r"\b(ORD|MDW|IND|O'Hare|Midway)\b", text)
    if m:
        return split_origins(m.group(1))
    return [], None


def parse_place(dtext: str) -> tuple[str | None, str | None]:
    dtext = re.sub(r"\s*\((?:and vice versa|& vice versa|[A-Z]{3})\)", "", dtext).strip(" .,-")
    dtext = re.sub(r"\b(?:roundtrip|round-trip|one-?way|nonstop|non-stop)\b.*$", "", dtext, flags=re.I).strip(" .,-")
    parts = [p.strip() for p in dtext.split(",") if p.strip()]
    if not parts:
        return None, None
    city = parts[0]
    country = parts[-1] if len(parts) > 1 else None
    if country and country.lower() == city.lower():
        country = None
    if len(city) > 40:
        return None, None
    return city, country


def extract_travel_window(text: str) -> tuple[str | None, list[int]]:
    t = text
    m = re.search(MONTH_RE + r"\.?(?:\s+(\d{4}))?\s*(?:-|–|—|to|through|thru|until|till)\s*" + MONTH_RE + r"\.?(?:\s+(\d{4}))?", t, re.I)
    if m:
        a, ya, b, yb = mon_num(m.group(1)), m.group(2), mon_num(m.group(3)), m.group(4)
        if a and b:
            months = []
            i = a
            for _ in range(12):
                months.append(i)
                if i == b:
                    break
                i = i % 12 + 1
            s = f"{SHORT_MON[a]}{' ' + ya if ya and ya != yb else ''}–{SHORT_MON[b]}{' ' + yb if yb else (' ' + ya if ya else '')}"
            return s, months
    m = re.search(r"\b(spring|summer|fall|autumn|winter)(?:\s+(\d{4}))?\b", t, re.I)
    if m and not re.search(r"winter (?:storm|weather|carnival)", t, re.I):
        return f"{m.group(1).title()}{' ' + m.group(2) if m.group(2) else ''}", SEASONS[m.group(1).lower()]
    m = re.search(r"\b(?:in|during|for|travel|dates in|departing|through|until|over)\s+" + MONTH_RE + r"\b\.?(?:\s+(\d{4}))?", t, re.I)
    if m:
        a = mon_num(m.group(1))
        if a and not (m.group(1).lower() == "may" and not m.group(2)):
            return f"{SHORT_MON[a]}{' ' + m.group(2) if m.group(2) else ''}", [a]
    if re.search(r"new year'?s|nye\b", t, re.I):
        return "New Year's", [12, 1]
    if re.search(r"spring break", t, re.I):
        return "Spring break", [3, 4]
    if re.search(r"mardi gras", t, re.I):
        return "Mardi Gras", [2]
    return None, []


def extract_expires(text: str) -> str | None:
    m = re.search(r"\b(?:book by|ends?|expires?|valid (?:until|through)|sale ends|through|until)\s+((?:" + MONTH_RE + r")\.?\s+\d{1,2}(?:,?\s+\d{4})?)", text, re.I)
    if m:
        return m.group(1)
    if re.search(r"\b(?:today only|ends tonight|ends today)\b", text, re.I):
        return "today"
    return None


def extract_cabin(text: str) -> str | None:
    t = text.lower()
    if re.search(r"\bpremium economy\b|\bpremium select\b|\bcomfort\+", t):
        return "premium"
    if re.search(r"\bfirst class\b|\bin first\b", t):
        return "first"
    if re.search(r"\bbusiness class\b|\bbusiness-class\b|\bpolaris\b|\bflagship business\b|\bin business\b|\bbusiness fare|\blie-flat|\bfully-flat|\bflat-bed\b", t):
        return "business"
    if re.search(r"\beconomy\b|\bcoach\b", t):
        return "economy"
    return None


def extract_nights(text: str) -> int | None:
    m = re.search(r"\b(\d{1,2})[- ]nights?\b", text, re.I) or re.search(r"\b(\d{1,2})\s+nights\b", text, re.I)
    if m:
        n = int(m.group(1))
        return n if 1 <= n <= 30 else None
    if re.search(r"\bweek-?long\b|\bweek in\b|\ba week\b|\bweek with\b", text, re.I):
        return 7
    if re.search(r"\bweekend\b", text, re.I):
        return 2
    return None


def extract_explicit_nights(text: str) -> int | None:
    """Only an explicit '4 nights' / '4-night' count (no 'weekend' guesses). Used for Deal.nights."""
    m = re.search(r"\b(\d{1,2})[- ]?(?:nights?|nts?)\b", text, re.I)
    if m:
        n = int(m.group(1))
        return n if 1 <= n <= 30 else None
    return None


HOTEL_BRANDS = (
    r"hotel|hotels|resort|resorts|inn|suites|lodge|hostel|palace|villas?|spa|club med|"
    r"dreams|secrets|breathless|zoetry|sunscape|alua|impression|hyatt|ziva|zilara|vivid|hilton|conrad|"
    r"waldorf|doubletree|hampton|marriott|westin|sheraton|four points|ritz-carlton|st\. regis|jw|"
    r"autograph collection|kimpton|intercontinental|holiday inn|crowne plaza|fairmont|sofitel|novotel|"
    r"pullman|mercure|ibis|accor|four seasons|mandarin oriental|rosewood|aman|omni|loews|wyndham|"
    r"radisson|scandic|melia|meliá|paradisus|iberostar|riu|barcel[oó]|occidental|allegro|royalton|"
    r"hideaway|majestic|grand palladium|trs|moon palace|le blanc|excellence|sandals|beaches resort|"
    r"bahia principe|grand oasis|oasis|decameron|catalonia|ocean (?:by h10|riviera|maya|el faro)|"
    r"h10|eurostars|hard rock|planet hollywood|karisma|el dorado|"
    r"hacienda|posada|parador|pousada|ryokan|b&b|bed and breakfast|motel|marina|"
    r"atlantis|baha mar|caesars|bellagio|mgm grand|venetian|wynn|cosmopolitan|"
    r"mandalay bay|disney'?s|universal'?s")
HOTEL_KW_RE = re.compile(r"(?<![\w'])(?:" + HOTEL_BRANDS + r")(?![\w'])", re.I)
HOTEL_GENERIC_RE = re.compile(
    r"^(?:the\s+)?(?:(?:\d[\s-]?(?:star|\*)|\d\*|well-rated|highly[- ]rated|top[- ]rated|luxury|luxe|upscale|"
    r"upgraded|beachfront|oceanfront|boutique|adults[- ]only|family|all[- ]inclusive|cheap|budget|stylish|"
    r"new|historic|modern|private|island|city|beach|lake|mountain|ski|vegas|caribbean|mexico|cozy)\s+)*"
    r"(?:hotels?|resorts?|inn|suites?|lodge|villas?|spa|stay|hostel)s?\b", re.I)
HOTEL_BAD_RE = re.compile(r"[$€£%]|\d{3,}|\b(?:sale|deals?|off|save|up to|nights?|flights?|w/|package|"
                          r"vacation|getaway|escape|trip|cruise|tour|for \d|\d+k?\s*(?:points|miles)|points program|news|week|"
                          r"program|adds|opens?|review|best|top \d|guide|this|that|these|with|has|have|your|our|"
                          r"my|massive|huge|amazing|perfect|dreamy|stunning|gorgeous|incredible|epic|iconic|"
                          r"hidden|secret|ultimate|unique|one-of-a-kind)\b", re.I)
HOTEL_SMALL = {"de", "del", "la", "las", "los", "el", "by", "at", "on", "the", "&", "and", "of", "an", "a",
               "y", "du", "des", "le", "di", "da", "do", "dos", "das", "on-the", "in"}


def _clean_hotel_candidate(s: str) -> str | None:
    s = re.sub(r"[\U0001F000-\U0001FAFF☀-➿️]", " ", s)
    s = WS_RE.sub(" ", s).strip(" -–—:|,.!")
    s = re.sub(r"^(?:\$\d[\d,]*(?:\s*&\s*up)?\s*-+\s*)", "", s)
    s = re.sub(r"^(?:(?:stay|stays|nights?|book|at|in|the|well-rated|highly[- ]rated|top[- ]rated|"
               r"luxury|upscale|cheap|stylish)\s+)+", "", s, flags=re.I).strip()
    s = re.sub(r"\s*[-–—,]?\s*(?:all[- ]inclusive|adults[- ]only)$", "", s, flags=re.I).strip(" ,-–—")
    s = re.sub(r"\s+(?:in|near|on)\s+[A-Z][\w'’ .-]*$", "", s) if len(s.split()) > 4 else s
    if not s or len(s) > 70 or len(s) < 4:
        return None
    words = re.sub(r"\([^)]*\)", "", s).split()
    if not 2 <= len(words) <= 9:
        return None
    if HOTEL_BAD_RE.search(s) or HOTEL_GENERIC_RE.fullmatch(s.strip()):
        return None
    if not HOTEL_KW_RE.search(s):
        return None
    # proper-noun check: every significant word capitalised (or a digit like "Hotel 1898")
    for w in words:
        w2 = w.strip("(),.'’")
        if not w2 or w2.lower() in HOTEL_SMALL:
            continue
        if not (w2[0].isupper() or w2[0].isdigit()):
            return None
    # a hotel name must contain at least one word that is not generic
    sig = [w for w in words if w.lower().strip("(),") not in HOTEL_SMALL and
           not re.fullmatch(r"(?:hotels?|resorts?|inn|suites|lodge|spa|villas?|all-inclusive)", w.lower().strip("(),"))]
    if not sig:
        return None
    return s


def extract_hotel_name(title: str, summary: str = "") -> str | None:
    """Best-effort hotel/resort name from a deal title (then summary). Conservative: None when unsure."""
    t = re.sub(r"\s+", " ", title or "")
    cands: list[str] = []
    # "... stay at the Four Points Flex by Sheraton for €63" / "at Dreams Tulum"
    for m in re.finditer(r"\b(?:at|stay at|staying at)\s+(?:the\s+)?(?:well-rated\s+|highly[- ]rated\s+)?"
                         r"((?:[A-Z0-9][\w'’&.-]*|by|de|del|la|el|of|&|and|on)(?:\s+(?:[A-Z0-9][\w'’&.-]*|by|de|del|la|el|of|&|and|on)){0,7})",
                         t):
        cands.append(m.group(1))
    # leading segment: "Riu Palace Bavaro – All Inclusive ..." / "Name | ..." / "Name: ..."
    for seg in re.split(r"\s+[–—|]\s+|\s+-{1,2}\s+|:\s+|,\s+(?=\d)|\s+from\s+[$€£]|\s+for\s+[$€£]", t):
        cands.append(seg)
    # explicit brand words inside a segment: "Highly rated 4🌟 Scandic Hotel Wroclaw for €51"
    for m in re.finditer(r"((?:[A-Z][\w'’&.-]*\s+){0,3}(?:Hotel|Resort|Inn|Suites|Lodge)(?:\s+[A-Z][\w'’&.-]*){0,3})", t):
        cands.append(m.group(1))
    for c in cands:
        name = _clean_hotel_candidate(c)
        if name:
            return name
    s = (summary or "")[:400]
    for m in re.finditer(r"\b(?:at|stay at|staying at)\s+(?:the\s+)?((?:[A-Z][\w'’&.-]*)(?:\s+(?:[A-Z][\w'’&.-]*|by|de|del|la|el|of|&)){1,7})", s):
        name = _clean_hotel_candidate(m.group(1))
        if name:
            return name
    return None


AIRLINE_RE = re.compile(r"\b(american|united|delta|southwest|jetblue|alaska|spirit|frontier|allegiant|"
                        r"air canada|icelandair|lufthansa|british airways|air france|klm|tap|iberia|"
                        r"aer lingus|turkish|qatar|emirates|etihad|korean air|japan airlines|ana|cathay|"
                        r"singapore air|eva air|copa|avianca|latam|aeromexico|volaris|condor|norse|"
                        r"virgin atlantic|finnair|sas|swiss|austrian|ita|aer lingus|porter|westjet|sun country|breeze|avelo)\b", re.I)

NEWS_NOISE = re.compile(
    r"\b(credit card|card review|annual fee|statement credit|amex offers?|sign-?up bonus|welcome (?:offer|bonus)|"
    r"referral|checking account|savings account|bank of america|chase sapphire|capital one|citi |bilt|rakuten|"
    r"promo code|discount code|coupon|trash bags|amazon|walmart|playground|insoles|keyboard|apple watch|"
    r"lawsuit|arrest|passenger (?:tries|found|removed)|crew member|advisory|outage|podcast|\bep\.? ?\d+|"
    r"episode|lounge review|review:|guide to|how to|what to know|vape ban|stocks?|settles?|supreme court|"
    r"underwear|tsa won't|storm|weather|downgrade|layoffs?|strike|ceo|earnings|status match|"
    r"trump account|passport|starlink|cybercab|toy sale|xfinity|best credit|elite status|"
    r"opinion|i've visited|why i|reasons why|things to know|newsletter|recap|weekly news)\b", re.I)
DEAL_WORDS = re.compile(r"\b(deal|sale|cheap|fares?|from \$|roundtrip|round-trip|one-way|r/t|award space|"
                        r"flash|discount|save|% off|bargain|glitch|mistake|error|low price|price drop|"
                        r"nonstop|vacation|getaway|package|all-inclusive|cruise|resort|w/air|w/flights|"
                        r"incl\.? (?:air|flights)|per night|/night)\b", re.I)


def classify(title: str, summary: str, src_cat: str, price: dict | None, hint_type: str | None,
             url: str = "") -> str:
    t = f"{title} {summary[:500]}".lower()
    tl = title.lower()
    if hint_type in ("flight", "package", "hotel", "cruise", "error_fare", "points", "other"):
        if hint_type != "flight" or not re.search(r"error fare|mistake fare|pricing error|price glitch", t):
            return hint_type
    if re.search(r"\b(error fare|mistake fare|pricing error|price glitch|fare glitch|fat[- ]finger)\b", t):
        return "error_fare"
    for seg, typ in (("/cruises/", "cruise"), ("/hotels/", "hotel"), ("/hotel-deals/", "hotel"),
                     ("/packages/", "package"), ("/vacations/", "package"), ("/flights/", "flight")):
        if seg in url:
            return typ
    if re.search(r"\bcruise|\bsailing|\bships?\b.*\bnights?\b|\bnight .*cruise", tl) or (src_cat == "cruise" and "cruise" in t):
        return "cruise"
    if re.search(r"\b(vacation package|w/ ?air|w/ ?flights|incl\.? (?:air|flights)|"
                 r"(?:with|\+|including|includes) (?:direct |nonstop |round-trip )?(?:air|flights)|flights? included|"
                 r"air ?\+ ?hotel|flight ?\+ ?hotel|packages?/)\b", t) or "/packages/" in t or "/vacations/" in t:
        return "package"
    if re.search(r"\b(award space|award sale|award availability|transfer bonus|buy points|miles sale|"
                 r"\d+k? (?:points|miles|avios)|redeem|mqd|status run|mileage run)\b", t):
        return "points"
    if re.search(r"\b(flights?|fares?|roundtrip|round-trip|one-way|nonstop|non-stop|basic economy|r/t|"
                 r"business class|first class|premium economy)\b", tl) or AIRLINE_RE.search(tl):
        return "flight"
    if price and price.get("per_night"):
        return "hotel"
    if re.search(r"\b(all-inclusive|all inclusive|hotel|resort|stay|suites?|villa|inn|glamping|lodge|night stay|/night|per night|"
                 r"airbnb|cabin)\b", t) or "/hotels/" in t:
        return "hotel"
    if src_cat in ("flight",):
        return "flight"
    return "other"


def is_noise(it: dict, typ: str, price: dict | None, dest_known: bool, origins: list[str], src_cat: str) -> str | None:
    """Return a reason string if this item is not a usable deal."""
    title = it["title"]
    url = it.get("url") or ""
    if it.get("source_type") in ("seed", "api"):
        return None
    if not title:
        return "empty"
    if re.search(r"/entertainment/|/local-deals/(?!International/Getaway)|/restaurants?/", url, re.I):
        return "local/entertainment"
    if typ == "error_fare":
        return None
    if NEWS_NOISE.search(title) and not (price and (dest_known or origins) and typ in ("flight", "package", "cruise")):
        return "news/cc noise"
    if typ == "points":
        if re.search(r"\b(award space|award sale|award availability|transfer bonus|% bonus|flash sale|"
                     r"mileage run|status run|sweet spot|unicorn|saver)\b", title, re.I):
            return None
        return "points chatter"
    if not price:
        # packages/hotels without a price can still be interesting only if from a deal-first source
        if src_cat in ("flight", "package") and dest_known and DEAL_WORDS.search(title):
            return None
        return "no price"
    if typ == "other" and not dest_known:
        return "unclassified"
    if src_cat in ("news", "points") and not (dest_known or origins):
        return "news without route"
    if not DEAL_WORDS.search(title + " " + it.get("summary", "")[:300]) and not dest_known:
        return "no deal words"
    return None


# ---------------------------------------------------------------------------
# Deal building
# ---------------------------------------------------------------------------
def default_nights(region: str | None) -> int:
    return 4 if region in SHORT_NIGHT_REGIONS or region is None else 7


def compute_breakdown(typ: str, price: int | None, price_rt: bool | None, dest: dict | None, nights: int | None,
                      hotel_ppn: int | None) -> dict | None:
    if not dest or price is None or typ in ("cruise", "points", "other"):
        return None
    tier = "mid"
    n = nights or default_nights(dest.get("region"))
    hotel = (dest.get("hotel_per_night_usd") or {}).get(tier)
    food = (dest.get("food_per_day_usd") or {}).get(tier)
    trans = dest.get("local_transport_per_day_usd")
    act = dest.get("activities_per_day_usd")
    if hotel is None or food is None or trans is None or act is None:
        return None
    flight_estimated = False
    package_includes_hotel = False
    if typ in ("flight", "error_fare"):
        flight_pp = price if price_rt is not False else price * 2
    elif typ == "package":
        flight_pp = price  # package price covers flight + hotel
        hotel = 0
        package_includes_hotel = True
    elif typ == "hotel":
        typical = dest.get("typical_rt_from_chicago_usd")
        if typical is None:
            return None
        flight_pp = int(typical)
        flight_estimated = True
        hotel = hotel_ppn or hotel
    else:
        return None
    hotel_total = int(round(hotel * n))
    food_total = int(round(food * n))
    trans_total = int(round(trans * n))
    act_total = int(round(act * n))
    per_person_variable = flight_pp + food_total + trans_total + act_total
    bd = {"nights": n, "travelers": 1, "tier": tier, "flight_pp": int(flight_pp),
          "hotel_per_night": int(hotel), "hotel_total": hotel_total, "food_total": food_total,
          "transport_total": trans_total, "activities_total": act_total,
          "total_pp": int(per_person_variable + hotel_total),
          "total_for_two": int(2 * per_person_variable + hotel_total)}
    if package_includes_hotel:
        # package price is per person incl. hotel share; two people pay it twice
        bd["package_includes_hotel"] = True
        bd["total_for_two"] = int(2 * per_person_variable)
    if flight_estimated:
        bd["flight_estimated"] = True
    return bd


def q(s: str) -> str:
    return urllib.parse.quote(s, safe="")


def trip_dates(months: list[int], nights: int, today: dt.date) -> tuple[dt.date, dt.date]:
    start = today + dt.timedelta(days=30)
    if months:
        for add in range(0, 13):
            cand_m = (today.month - 1 + add) % 12 + 1
            cand_y = today.year + (today.month - 1 + add) // 12
            if cand_m in months:
                c = dt.date(cand_y, cand_m, 15)
                if c >= today + dt.timedelta(days=10):
                    start = c
                    break
    return start, start + dt.timedelta(days=nights)


def build_links(origin: str | None, dest_iata: str | None, city: str | None, country: str | None,
                dest: dict | None, months: list[int], nights: int, today: dt.date,
                hotel_name: str | None = None) -> dict:
    o = origin or "ORD"
    place = ", ".join([p for p in (city, country) if p]) if city else None
    d1, d2 = trip_dates(months, nights, today)
    links: dict = {k: None for k in ("google_flights", "kayak", "skyscanner", "booking", "airbnb", "hotels",
                                     "tripadvisor", "maps")}
    if dest_iata:
        links["google_flights"] = ("https://www.google.com/travel/flights?q=" +
                                   q(f"Flights from {o} to {dest_iata} on {d1.isoformat()} through {d2.isoformat()}"))
        links["kayak"] = f"https://www.kayak.com/flights/{o}-{dest_iata}/{d1.isoformat()}/{d2.isoformat()}?sort=price_a"
        links["skyscanner"] = (f"https://www.skyscanner.com/transport/flights/{o.lower()}/{dest_iata.lower()}/"
                               f"{d1.strftime('%y%m%d')}/{d2.strftime('%y%m%d')}/")
    elif place:
        links["google_flights"] = "https://www.google.com/travel/flights?q=" + q(f"Flights from {o} to {place}")
    else:
        links["google_flights"] = "https://www.google.com/travel/explore?q=" + q(f"from {o}")
    if place:
        links["booking"] = (f"https://www.booking.com/searchresults.html?ss={q(place)}&checkin={d1.isoformat()}"
                            f"&checkout={d2.isoformat()}&group_adults=2&no_rooms=1")
        links["airbnb"] = (f"https://www.airbnb.com/s/{q(place.replace(', ', '--'))}/homes?checkin={d1.isoformat()}"
                           f"&checkout={d2.isoformat()}&adults=2")
        links["hotels"] = (f"https://www.hotels.com/Hotel-Search?destination={q(place)}&startDate={d1.isoformat()}"
                           f"&endDate={d2.isoformat()}&adults=2")
        links["tripadvisor"] = f"https://www.tripadvisor.com/Search?q={q(place)}"
        if dest and dest.get("lat") is not None and dest.get("lon") is not None:
            links["maps"] = f"https://www.google.com/maps/search/?api=1&query={q(place)}"
        else:
            links["maps"] = f"https://www.google.com/maps/search/?api=1&query={q(place)}"
    if hotel_name:
        hq = " ".join(p for p in (re.sub(r"\s*\((?:adults only|adults-only)\)", "", hotel_name), city) if p)
        if city and city.lower() in hotel_name.lower():
            hq = re.sub(r"\s*\((?:adults only|adults-only)\)", "", hotel_name)
        links["hotel_booking"] = (f"https://www.booking.com/searchresults.html?ss={q(hq)}&checkin={d1.isoformat()}"
                                  f"&checkout={d2.isoformat()}&group_adults=2&no_rooms=1")
        links["hotel_reviews"] = f"https://www.tripadvisor.com/Search?q={q(hq)}"
    return links


def score_deal(d: dict, dest: dict | None, src_weight: float, months: list[int], age_h: float | None,
               today: dt.date) -> int:
    s = 20.0
    origins = d["origin_iata"]
    if d["from_home"]:
        s += 25
    elif any(o in NEARBY_AIRPORTS for o in origins):
        s += 12
    elif not origins:
        s += 5 if d["type"] in ("package", "hotel", "cruise") else 2
    else:
        s -= 6  # explicitly from somewhere else
    if d["savings_pct"] is not None:
        s += min(max(d["savings_pct"], 0), 70) * 0.4
    p = d["price_usd"]
    if p is not None:
        s += 5
        if d["type"] in ("flight", "error_fare") and d["savings_pct"] is None:
            rt = p if d["price_is_roundtrip"] is not False else p * 2
            s += 10 if rt < 200 else 7 if rt < 400 else 4 if rt < 700 else 0
        elif d["type"] == "hotel":
            s += 6 if p < 120 else 3 if p < 200 else 0
        elif d["type"] in ("package", "cruise"):
            s += 6 if p < 700 else 3 if p < 1500 else 0
    if age_h is not None:
        s += 10 if age_h < 24 else 6 if age_h < 72 else 2 if age_h < 168 else -6
    s += (src_weight - 1.0) * 10
    if d["type"] == "error_fare":
        s += 12
    if d["dest_slug"]:
        s += 5
    if dest:
        want = months or [(today.month - 1 + k) % 12 + 1 for k in (1, 2, 3)]
        best = set(dest.get("best_months") or [])
        avoid = set(dest.get("avoid_months") or [])
        if best & set(want):
            s += 5
        if avoid and set(want) <= avoid:
            s -= 6
    if d["cabin"] in ("business", "first") and p is not None:
        s += 4
    if d["type"] in ("points", "other"):
        s -= 8
    return int(max(0, min(100, round(s))))


def make_tags(d: dict, text: str, dest: dict | None, today_str: str) -> list[str]:
    tags = []
    t = text.lower()
    if d["type"] == "error_fare":
        tags.append("error fare")
    if d["from_home"]:
        tags.append("from home")
    elif any(o in NEARBY_AIRPORTS for o in d["origin_iata"]):
        tags.append("nearby airport")
    if d["is_new"]:
        tags.append("new today")
    if re.search(r"\b(nonstop|non-stop|direct flights?)\b", t):
        tags.append("nonstop")
    if d["cabin"] in ("business", "first", "premium"):
        tags.append({"business": "business class", "first": "first class", "premium": "premium economy"}[d["cabin"]])
    if re.search(r"all[- ]inclusive", t):
        tags.append("all-inclusive")
    if d["type"] in ("package", "hotel", "cruise", "points"):
        tags.append(d["type"])
    if d["price_is_roundtrip"] is False and d["type"] in ("flight", "error_fare"):
        tags.append("one-way")
    if "basic economy" in t:
        tags.append("basic economy")
    region = d.get("region")
    if region in BEACH_REGIONS or re.search(r"\bbeach|island|caribbean\b", t):
        tags.append("beach")
    if re.search(r"\bski\b|skiing|snow", t):
        tags.append("ski")
    if region:
        tags.append(region.lower())
    if d["savings_pct"] is not None and d["savings_pct"] >= 40:
        tags.append("big savings")
    if d["price_usd"] is not None and d["type"] in ("flight", "error_fare") and d["price_usd"] < 300:
        tags.append("under $300")
    if d.get("_converted"):
        tags.append("converted price")
    if d.get("source_type") == "api":
        tags.append("live fare")
    return list(dict.fromkeys(tags))


def build_deal(it: dict, src: dict, idx: DestIndex, prev_first_seen: dict, today: dt.date, today_str: str,
               max_age_days: int) -> tuple[dict | None, str | None]:
    title = clean_text(it.get("title"))
    summary = clean_text(it.get("summary"))
    it = dict(it, title=title, summary=summary)
    hint = it.get("hint") or {}
    url = it.get("url") or ""
    text = f"{title}. {summary}"
    src_cat = src.get("category", "mixed")

    # --- price
    price = None
    if hint.get("type") == "hotel" and hint.get("hotel_price_per_night"):
        # hotel deals are shown and costed per night
        price = {"usd": int(round(float(hint["hotel_price_per_night"]))), "cur": "USD", "per_night": True, "per_person": False}
    elif hint.get("price_usd") is not None:
        price = {"usd": int(round(float(hint["price_usd"]))), "cur": "USD", "per_night": False, "per_person": False}
    else:
        price = extract_price(title, summary)

    # --- route
    origins: list[str] = list(hint.get("origin_iata") or [])
    origin_text = None
    dtext = None
    for m in (mm for rx in ROUTE_PATTERNS for mm in rx.finditer(title)):
        rx = m.re
        if m:
            o_codes, o_name = split_origins(m.group("o"))
            foreign_ok = (m.groupdict().get("kw") or idx.match(m.group("o"))[0]) and len(m.group("o")) <= 30
            if o_codes or rx is ROUTE_PATTERNS[0] or foreign_ok:
                if not origins:
                    origins = o_codes
                origin_text = o_name or m.group("o").strip()
                dtext = m.group("d")
                break
    if not dtext:
        m = TO_DEST_RE.search(title)
        if m:
            dtext = m.group("d")
    if not origins:
        o_codes, o_name = find_origin_anywhere(title)
        if not o_codes:
            o_codes, o_name = find_origin_anywhere(summary[:600])
            # only trust summary-origins for flight-ish items
        if o_codes:
            origins, origin_text = o_codes, origin_text or o_name
    if origins and not origin_text:
        origin_text = ", ".join(dict.fromkeys(AIRPORT_CITY.get(o, o) for o in origins))

    # --- destination
    slug = None
    if hint.get("dest_iata") and str(hint["dest_iata"]).upper() in idx.by_iata:
        slug = idx.by_iata[str(hint["dest_iata"]).upper()]
    if not slug and hint.get("dest_city"):
        slug, _ = idx.match(str(hint["dest_city"]))
    if not slug and dtext:
        pc, _pco = parse_place(dtext)
        if pc:
            slug, _ = idx.match(pc)  # city part first ("Kona, Hawaii" -> Kona, not Hawaii)
        if not slug:
            slug, _ = idx.match(dtext)
    if not slug:
        slug = idx.match_iata(title)
    if not slug:
        # search title with the origin part removed
        t2 = title
        if origin_text:
            for nm in origin_text.split(", "):
                t2 = re.sub(re.escape(nm), " ", t2, flags=re.I)
        slug, _ = idx.match(t2)
    if not slug and not dtext:
        s2 = summary[:500]
        if origin_text:
            for nm in origin_text.split(", "):
                s2 = re.sub(re.escape(nm), " ", s2, flags=re.I)
        slug, _ = idx.match(s2)
    dest = idx.dests.get(slug) if slug else None
    if dest and origins and any(c in origins for c in (dest.get("iata") or [])):
        slug, dest = None, None  # matched the origin city
    p_city, p_country = parse_place(dtext) if dtext else (None, None)
    dest_city = hint.get("dest_city") or (dest or {}).get("city") or p_city
    dest_country = hint.get("dest_country") or (dest or {}).get("country") or p_country
    dest_iata = (str(hint.get("dest_iata")).upper() if hint.get("dest_iata") else None) or \
        ((dest.get("iata") or [None])[0] if dest else None)
    if not dest_iata and dest_city and dest_city.lower() in US_CITIES:
        dest_iata = US_CITIES[dest_city.lower()][0]
        if not dest_country or dest_country.lower() in US_STATES:
            dest_country = dest_country or "USA"
    region = (dest or {}).get("region")

    # --- type
    typ = classify(title, summary, src_cat, price, hint.get("type"), url.lower())
    if typ == "flight" and price and price.get("per_night") and not AIRLINE_RE.search(title):
        typ = "hotel"

    reason = is_noise(it, typ, price, bool(dest or dest_city and dtext), origins, src_cat)
    if reason:
        return None, reason

    # --- dates / freshness
    pub = parse_date(it.get("published"))
    iid = hashlib.sha1((url + title).encode("utf-8")).hexdigest()[:12]
    first_seen = prev_first_seen.get(iid) or today_str
    ref_time = pub or dt.datetime.combine(dt.date.fromisoformat(first_seen), dt.time(6), tzinfo=TZ)
    age_h = (now_utc() - ref_time).total_seconds() / 3600
    if age_h > max_age_days * 24:
        return None, "too old"

    window, months = extract_travel_window(text)
    if hint.get("travel_window"):
        window = hint["travel_window"]
        _, hm = extract_travel_window(str(window))
        months = hm or months
        if not hm:
            mm = re.findall(r"\d{4}-(\d{2})-\d{2}", str(window))
            months = sorted({int(x) for x in mm}) or months
    cabin = extract_cabin(text) if typ in ("flight", "error_fare", "points", "package") else None
    nights = hint.get("nights") or extract_nights(text)

    # --- round trip
    rt = None
    if typ in ("flight", "error_fare") or (typ == "points" and price):
        if hint.get("roundtrip") is not None:
            rt = bool(hint["roundtrip"])
        elif re.search(r"\bone[- ]?ways?\b|\boneway\b", title, re.I) and not re.search(r"round[- ]?trip|\breturn\b", title, re.I):
            rt = False
        else:
            rt = True
    price_usd = price["usd"] if price else None

    from_home = any(o in HOME_AIRPORTS for o in origins)
    savings = None
    if from_home and typ in ("flight", "error_fare") and price_usd and dest and dest.get("typical_rt_from_chicago_usd"):
        typical = float(dest["typical_rt_from_chicago_usd"])
        rt_price = price_usd if rt is not False else price_usd * 2
        pct = round((typical - rt_price) / typical * 100)
        savings = pct if pct > 0 else None

    # --- hotel name / nights (optional Deal fields)
    hotelish = typ in ("hotel", "package") or bool(re.search(r"all[- ]inclusive", text, re.I))
    hotel_name = hint.get("hotel_name") or None
    if isinstance(hotel_name, str):
        hotel_name = clean_text(hotel_name)[:100] or None
    else:
        hotel_name = None
    if not hotel_name and hotelish:
        hotel_name = extract_hotel_name(title, summary)
    deal_nights = None
    if isinstance(hint.get("nights"), (int, float)) and not isinstance(hint.get("nights"), bool) and 1 <= hint["nights"] <= 60:
        deal_nights = int(hint["nights"])
    elif hotelish:
        deal_nights = extract_explicit_nights(title) or extract_explicit_nights(summary[:600])

    hotel_ppn = None
    if hint.get("hotel_price_per_night"):
        hotel_ppn = int(hint["hotel_price_per_night"])
    elif typ == "hotel" and price and (price.get("per_night") or (
            price_usd < 700 and not re.search(r"\b(total|for \d+ nights|\d+-night|package)\b", text, re.I))):
        hotel_ppn = price_usd

    summ = summary
    if price and price.get("cur") not in (None, "USD"):
        summ = f"[Price converted from {price['orig']:.0f} {price['cur']} at a rough fixed rate] " + summ
    d = {
        "id": iid, "title": title, "type": typ, "source": it.get("source") or src.get("name"), "url": url,
        "published": pub.isoformat() if pub else None, "first_seen": first_seen, "is_new": first_seen == today_str,
        "summary": summ[:400], "price_usd": price_usd, "price_is_roundtrip": rt, "cabin": cabin,
        "origin_iata": origins, "origin_text": origin_text, "from_home": from_home,
        "dest_slug": slug, "dest_city": dest_city, "dest_country": dest_country, "dest_iata": dest_iata,
        "region": region, "travel_window": window, "expires": extract_expires(text),
        "savings_pct": savings, "score": 0, "tags": [], "breakdown": None, "links": {},
        "hotel_name": hotel_name, "nights": deal_nights,
        "_converted": bool(price and price.get("cur") not in (None, "USD")),
        "source_type": it.get("source_type", "rss"),
    }
    d["breakdown"] = compute_breakdown(typ, price_usd, rt, dest, nights, hotel_ppn)
    home_origin = next((o for o in origins if o in HOME_AIRPORTS), None)
    n_for_links = (d["breakdown"] or {}).get("nights") or nights or default_nights(region)
    d["links"] = build_links(home_origin or "ORD", dest_iata, dest_city, dest_country, dest, months,
                             n_for_links, today, hotel_name)
    d["score"] = score_deal(d, dest, float(src.get("weight", 1.0)), months, age_h, today)
    d["tags"] = make_tags(d, text, dest, today_str)
    return d, None


def dedupe(deals: list[dict]) -> list[dict]:
    deals = sorted(deals, key=lambda d: -d["score"])
    kept: list[dict] = []
    seen_titles = set()
    groups: dict[tuple, list[dict]] = {}
    for d in deals:
        nt = re.sub(r"[^a-z0-9$]+", " ", d["title"].lower()).strip()
        if nt in seen_titles or (d["url"] and any(k["url"] == d["url"] for k in kept[-50:])):
            continue
        dest_key = d["dest_slug"] or (d["dest_city"] or "").lower() or None
        if dest_key and d["price_usd"] is not None:
            tg = "flight" if d["type"] in ("flight", "error_fare") else d["type"]
            key = (dest_key, tuple(sorted(d["origin_iata"])) or ("?",), tg)
            dup = False
            for other in groups.get(key, []):
                if abs(other["price_usd"] - d["price_usd"]) <= max(25, 0.12 * other["price_usd"]):
                    dup = True
                    other.setdefault("also_seen_at", [])
                    if d["source"] not in other["also_seen_at"] and d["source"] != other["source"]:
                        other["also_seen_at"].append(d["source"])
                    break
            if dup:
                continue
            groups.setdefault(key, []).append(d)
        seen_titles.add(nt)
        kept.append(d)
    return kept


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------
def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--raw", action="append", default=[], help="RawItem JSON list to ingest (repeatable)")
    ap.add_argument("--offline", action="store_true", help="skip all network fetching")
    ap.add_argument("--destinations", default=str(DATA / "destinations.json"))
    ap.add_argument("--sources", default=str(DATA / "sources.json"))
    ap.add_argument("--out-dir", default=str(DATA), help="where deals.json/history go (default data/)")
    ap.add_argument("--no-seed", action="store_true", help="don't auto-ingest data/raw_seed.json")
    ap.add_argument("--max-age-days", type=int, default=DEFAULT_MAX_AGE_DAYS)
    ap.add_argument("--workers", type=int, default=12)
    ap.add_argument("--table", action="store_true", help="print an extraction table to stderr")
    ap.add_argument("--debug", action="store_true", help="print dropped items with reasons")
    args = ap.parse_args(argv)

    out_dir = Path(args.out_dir)
    now_local = dt.datetime.now(TZ)
    today = now_local.date()
    today_str = today.isoformat()

    dests = load_json(Path(args.destinations), {})
    if not isinstance(dests, dict):
        dests = {}
    idx = DestIndex(dests)
    if len(idx) < 10:
        log(f"warning: destinations file has {len(idx)} entries; destination matching degraded")

    sources = [s for s in load_json(Path(args.sources), []) if s.get("enabled", True)]
    src_by_name = {s["name"]: s for s in sources}

    # previous state for first_seen
    prev_first_seen: dict[str, str] = {}
    hist_dir = out_dir / "history"
    for p in sorted(hist_dir.glob("????-??-??.json"))[-14:] + [out_dir / "deals.json"]:
        for d in (load_json(p, {}) or {}).get("deals", []) or []:
            if d.get("id") and d.get("first_seen"):
                fs = d["first_seen"]
                if d["id"] not in prev_first_seen or fs < prev_first_seen[d["id"]]:
                    prev_first_seen[d["id"]] = fs

    batches: list[tuple[dict, list[dict], str | None]] = []  # (source cfg, items, error)

    if not args.offline:
        with cf.ThreadPoolExecutor(max_workers=args.workers) as ex:
            futs = {ex.submit(fetch_feed, s): s for s in sources if s.get("kind", "rss") == "rss"}
            for fut in cf.as_completed(futs):
                s = futs[fut]
                try:
                    batches.append((s, fut.result(), None))
                except Exception as e:  # noqa: BLE001
                    batches.append((s, [], f"{type(e).__name__}: {str(e)[:160]}"))
        tp_token = os.environ.get("TRAVELPAYOUTS_TOKEN", "").strip()
        if tp_token:
            s = {"name": "Travelpayouts (Aviasales)", "weight": 1.2, "category": "flight"}
            try:
                batches.append((s, fetch_travelpayouts(tp_token, idx), None))
            except Exception as e:  # noqa: BLE001
                batches.append((s, [], f"{type(e).__name__}: {str(e)[:160]}"))

    raw_paths = list(args.raw)
    seed = DATA / "raw_seed.json"
    if not args.no_seed and seed.exists() and str(seed) not in [str(Path(p).resolve()) for p in raw_paths]:
        raw_paths.append(str(seed))
    for rp in raw_paths:
        items = load_json(Path(rp), None)
        if not isinstance(items, list):
            batches.append(({"name": f"raw:{Path(rp).name}", "weight": 1.0, "category": "mixed"}, [],
                            "could not read JSON list"))
            continue
        by_src: dict[str, list[dict]] = {}
        for it in items:
            if isinstance(it, dict):
                by_src.setdefault(it.get("source") or f"raw:{Path(rp).name}", []).append(it)
        for name, its in by_src.items():
            cfg = dict(src_by_name.get(name) or {"name": name, "weight": 1.0, "category": "mixed"})
            batches.append((cfg, its, None))

    deals: list[dict] = []
    stats: dict[str, dict] = {}
    dropped: list[tuple[str, str]] = []
    for s, items, err in batches:
        st = stats.setdefault(s["name"], {"source": s["name"], "items": 0, "deals": 0, "ok": True, "error": None})
        st["items"] += len(items)
        if err:
            st["ok"], st["error"] = False, err
        for it in items:
            try:
                d, why = build_deal(it, s, idx, prev_first_seen, today, today_str, args.max_age_days)
            except Exception as e:  # noqa: BLE001
                d, why = None, f"error {type(e).__name__}: {e}"
            if d:
                deals.append(d)
            else:
                dropped.append((why or "?", f"[{s['name']}] {it.get('title', '')[:110]}"))

    # carry over yesterday's deals from sources that failed today (transient outages)
    prev_out = load_json(out_dir / "deals.json", {}) or {}
    failed = {n for n, st in stats.items() if not st["ok"]}
    if failed and not args.offline:
        cutoff = now_utc() - dt.timedelta(days=args.max_age_days)
        have = {d["id"] for d in deals}
        for d in prev_out.get("deals", []) or []:
            if d.get("source") in failed and d.get("id") not in have:
                pub = parse_date(d.get("published")) or parse_date(d.get("first_seen"))
                if pub and pub >= cutoff:
                    d = dict(d, is_new=False, tags=[t for t in d.get("tags", []) if t != "new today"])
                    d.setdefault("hotel_name", None)
                    d.setdefault("nights", None)
                    deals.append(d)
                    stats[d["source"]]["carried_over"] = stats[d["source"]].get("carried_over", 0) + 1
    if not deals and prev_out.get("deals") and not args.offline:
        log("no deals at all (network down?) - keeping previous deals.json untouched")
        return 0

    deals = dedupe(deals)[:MAX_DEALS]
    for d in deals:
        d.pop("_converted", None)
        d.pop("source_type", None)
        st = stats.get(d["source"])
        if st:
            st["deals"] += 1

    out = {"generated_at": now_utc().replace(microsecond=0).isoformat(), "date": today_str,
           "home_airports": HOME_AIRPORTS,
           "source_stats": sorted(stats.values(), key=lambda x: (-x["deals"], x["source"])),
           "deals": deals}

    write_json(out_dir / "deals.json", out)
    write_json(hist_dir / f"{today_str}.json", out)
    days = sorted({p.stem for p in hist_dir.glob("????-??-??.json")}, reverse=True)
    keep, drop = days[:HISTORY_DAYS], days[HISTORY_DAYS:]
    for stem in drop:
        try:
            (hist_dir / f"{stem}.json").unlink()
        except OSError:
            pass
    write_json(hist_dir / "index.json", keep)

    ok = sum(1 for s in stats.values() if s["ok"])
    log(f"{today_str}: {len(deals)} deals from {ok}/{len(stats)} sources ok; {len(dropped)} items dropped")
    for s in stats.values():
        if not s["ok"]:
            log(f"  FAIL {s['source']}: {s['error']}")
    if args.debug:
        for why, t in dropped:
            log(f"  drop ({why}): {t}")
    if args.table:
        log(f"{'score':>5} {'type':<9} {'price':>6} {'RT':<2} {'origin':<12} {'dest':<26} {'sav':>4}  title")
        for d in deals:
            dest = f"{d['dest_city'] or '-'}{'*' if d['dest_slug'] else ''} {d['dest_iata'] or ''}"
            log(f"{d['score']:>5} {d['type']:<9} {str(d['price_usd'] or '-'):>6} "
                f"{'Y' if d['price_is_roundtrip'] else ('N' if d['price_is_roundtrip'] is False else '-'):<2} "
                f"{','.join(d['origin_iata'])[:12]:<12} {dest[:26]:<26} {str(d['savings_pct'] if d['savings_pct'] is not None else '-'):>4}  "
                f"{d['title'][:70]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
