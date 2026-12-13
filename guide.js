/* Daily Deals — destination guides, hotel cards and pre-filled booking links. Needs app.js (window.DD). */
(() => {
  'use strict';
  const DD = window.DD;
  const { $, $$, esc, safeUrl, num, money, arr, str, MONTHS, MONTHS_LONG, state, isObj } = DD;
  const enc = encodeURIComponent;

  // ---------- Deep links (CONTRACT2) ----------
  const mdY = (s) => { const d = DD.parseYmd(s); return d ? `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}` : ''; };
  const yymmdd = (s) => (s ? s.slice(2).replace(/-/g, '') : '');
  const longDate = (s) => { const d = DD.parseYmd(s); return d ? `${MONTHS_LONG[d.getMonth()]} ${d.getDate()}` : ''; };
  // A metro code where a search site supports one (CHI = ORD + MDW).
  const sky = (code) => (code === 'CHI' ? 'chia' : code.toLowerCase());
  const gfPlace = (code) => (code === 'CHI' ? 'Chicago' : code);
  const L = {
    gflights: (o, d, dep, ret) => `https://www.google.com/travel/flights?q=${enc(`Flights from ${gfPlace(o)} to ${d}${dep ? ` on ${dep}` : ''}${ret ? ` through ${ret}` : ''}`)}`,
    kayak: (o, d, dep, ret, n) => (dep && ret ? `https://www.kayak.com/flights/${o}-${d}/${dep}/${ret}/${n || 1}adults` : `https://www.kayak.com/flights/${o}-${d}`),
    skyscanner: (o, d, dep, ret, n) => (dep && ret ? `https://www.skyscanner.com/transport/flights/${sky(o)}/${d.toLowerCase()}/${yymmdd(dep)}/${yymmdd(ret)}/?adults=${n || 1}` : `https://www.skyscanner.com/transport/flights/${sky(o)}/${d.toLowerCase()}/`),
    booking: (q, dep, ret, n, rooms) => `https://www.booking.com/searchresults.html?ss=${enc(q)}${dep && ret ? `&checkin=${dep}&checkout=${ret}` : ''}&group_adults=${n || 2}&no_rooms=${rooms || 1}`,
    ghotels: (q, dep, ret) => `https://www.google.com/travel/search?q=${enc(q + (dep && ret ? ` ${longDate(dep)} to ${longDate(ret)}` : ''))}`,
    hotelscom: (city, dep, ret, n) => `https://www.hotels.com/Hotel-Search?destination=${enc(city)}${dep && ret ? `&startDate=${dep}&endDate=${ret}` : ''}&adults=${n || 2}`,
    kayakHotels: (city, country, dep, ret, n) => `https://www.kayak.com/hotels/${enc(city)},${enc(country)}${dep && ret ? `/${dep}/${ret}/${n || 2}adults` : ''}`,
    airbnb: (city, country, dep, ret, n) => `https://www.airbnb.com/s/${enc(city)}--${enc(country)}/homes?${dep && ret ? `checkin=${dep}&checkout=${ret}&` : ''}adults=${n || 2}`,
    vrbo: (city, dep, ret, n) => `https://www.vrbo.com/search?destination=${enc(city)}${dep && ret ? `&startDate=${dep}&endDate=${ret}` : ''}&adults=${n || 2}`,
    tripadvisor: (q) => `https://www.tripadvisor.com/Search?q=${enc(q)}`,
    maps: (q) => `https://www.google.com/maps/search/?api=1&query=${enc(q)}`,
    kayakCars: (iata, dep, ret) => `https://www.kayak.com/cars/${iata}-a${dep && ret ? `/${dep}/${ret}` : ''}`,
    expediaCars: (city, dep, ret) => `https://www.expedia.com/carsearch?locn=${enc(city)}${dep && ret ? `&date1=${enc(mdY(dep))}&date2=${enc(mdY(ret))}` : ''}`,
    turo: (city, dep, ret) => `https://turo.com/us/en/search?location=${enc(city)}${dep && ret ? `&startDate=${enc(mdY(dep))}&endDate=${enc(mdY(ret))}` : ''}`,
    gyg: (q) => `https://www.getyourguide.com/s/?q=${enc(q)}`,
    viator: (q) => `https://www.viator.com/searchResults/all?text=${enc(q)}`,
    reddit: (city) => `https://www.reddit.com/search/?q=${enc(city + ' travel tips')}`,
    taForum: (city) => `https://www.tripadvisor.com/Search?q=${enc(city + ' forum')}`,
    youtube: (city) => `https://www.youtube.com/results?search_query=${enc(city + ' travel guide')}`,
    wikivoyage: (city) => `https://en.wikivoyage.org/wiki/${enc(city.replace(/ /g, '_'))}`,
  };
  DD.links = L;
  const lbtn = DD.linkBtn;
  const chipLink = (u, label) => { const s = safeUrl(u); return s ? `<a class="minibtn" href="${esc(s)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` : ''; };
  DD.chipLink = chipLink;
  // Primary "Book" button: opens the booking site with this option and the dates filled in.
  const bookBtn = (u, label, sub) => { const s = safeUrl(u); return s ? `<a class="bookbtn" href="${esc(s)}" target="_blank" rel="noopener noreferrer"><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</a>` : ''; };
  DD.bookBtn = bookBtn;
  const bookSub = (site, ctx) => (ctx && ctx.dep && ctx.ret ? `${site}, ${DD.shortDate(ctx.dep)}–${DD.shortDate(ctx.ret)} filled in` : `Opens ${site}`);
  DD.bookSub = bookSub;

  // ---------- Guide loading ----------
  const cache = new Map();
  const TIERS = ['budget', 'mid', 'upscale'];
  function normGuide(g, slug) {
    if (!isObj(g)) return null;
    const months = arr(g.months).filter(isObj).map((m) => ({
      m: num(m.m), hi: num(m.hi_f), lo: num(m.lo_f), rain: num(m.rain_days), crowds: num(m.crowds), price: num(m.price), note: str(m.note),
    })).filter((m) => m.m >= 1 && m.m <= 12).sort((a, b) => a.m - b.m);
    const hotels = arr(g.hotels).filter((h) => isObj(h) && str(h.name)).map((h) => {
      const t = arr(h.typical_usd).map(num);
      return {
        name: h.name, area: str(h.area), tier: TIERS.includes(h.tier) ? h.tier : 'mid', style: str(h.style),
        lo: t[0] ?? null, hi: t[1] ?? t[0] ?? null, known_for: str(h.known_for), good_for: arr(h.good_for).filter((x) => typeof x === 'string').slice(0, 3),
      };
    }).filter((h) => h.lo != null);
    const f = isObj(g.flights) ? g.flights : {};
    const car = isObj(g.car) ? g.car : {};
    const dig = isObj(g.traveler_digest) ? g.traveler_digest : {};
    const strs = (v) => arr(v).filter((x) => typeof x === 'string' && x.trim());
    return {
      slug, updated: str(g.updated), wiki_title: str(g.wiki_title),
      months: months.length === 12 ? months : [],
      when_to_go: str(g.when_to_go),
      events: arr(g.events).filter((e) => isObj(e) && str(e.name)).map((e) => ({ name: e.name, month: num(e.month), note: str(e.note) })),
      hotels,
      flights: {
        nonstop_from: isObj(f.nonstop_from) ? Object.fromEntries(Object.entries(f.nonstop_from).map(([k, v]) => [k, strs(v)])) : {},
        common_connections: strs(f.common_connections), typical_duration_h: num(f.typical_duration_h),
        cheapest_months: arr(f.cheapest_months).map(num).filter(Boolean), priciest_months: arr(f.priciest_months).map(num).filter(Boolean),
        booking_tip: str(f.booking_tip),
      },
      car: {
        needed: ['no', 'optional', 'recommended', 'essential'].includes(car.needed) ? car.needed : null, why: str(car.why),
        per_day_usd: isObj(car.per_day_usd) ? Object.fromEntries(Object.entries(car.per_day_usd).filter(([, v]) => num(v) != null)) : {},
        notes: str(car.notes), alternatives: str(car.alternatives),
      },
      things_to_do: arr(g.things_to_do).filter((t) => isObj(t) && str(t.name)).map((t) => ({ name: t.name, type: str(t.type) || 'sight', cost: num(t.cost_usd), time: num(t.time_h), tip: str(t.tip) })),
      eat: arr(g.eat).filter((t) => isObj(t) && str(t.name)).map((t) => ({ name: t.name, where: str(t.where), cost: num(t.cost_usd) })),
      getting_around: str(g.getting_around), airport_transfer_usd: num(g.airport_transfer_usd), safety: str(g.safety),
      digest: { loved: strs(dig.loved), complaints: strs(dig.complaints), tips: strs(dig.tips), skip: strs(dig.skip) },
      threads: arr(g.threads).filter((t) => isObj(t) && safeUrl(t.url) && /^https?:/i.test(t.url)).map((t) => ({ title: str(t.title) || t.url, url: safeUrl(t.url), source: str(t.source) })),
      sample_itinerary: strs(g.sample_itinerary),
    };
  }
  function loadGuide(slug) {
    if (!slug || !/^[a-z0-9-]+$/.test(slug)) return Promise.resolve(null);
    if (cache.has(slug)) return cache.get(slug);
    // When planner.json is present it lists every guide that exists, so skip fetches that would 404.
    if (state.plannerLoaded && !state.planner[slug] && !DD.isFixture) { cache.set(slug, Promise.resolve(null)); return cache.get(slug); }
    const p = DD.getJSON((DD.isFixture ? 'tests/fixture_guides/' : 'data/guides/') + slug + '.json').then((g) => normGuide(g, slug));
    cache.set(slug, p);
    return p;
  }
  DD.loadGuide = loadGuide;
  DD.guideNow = (slug) => DD._guideResolved?.[slug] ?? undefined;
  DD._guideResolved = {};
  const loadGuideTracked = (slug) => loadGuide(slug).then((g) => { DD._guideResolved[slug] = g; return g; });
  DD.loadGuideTracked = loadGuideTracked;

  // ---------- Hotel cards ----------
  const HOTEL_NOTE = "Hotel list is a starting point; confirm it's open and see today's price and reviews with the buttons.";
  DD.HOTEL_NOTE = HOTEL_NOTE;
  const TIER_LABEL = { budget: 'Budget', mid: 'Mid-range', upscale: 'Upscale' };
  DD.TIER_LABEL = TIER_LABEL;
  // ctx: {city, country, dep, ret, travelers, rooms, nights, factor}
  function hotelRate(h, factor) { return ((h.lo + h.hi) / 2) * (factor || 1); }
  DD.hotelRate = hotelRate;
  function hotelLinks(name, ctx) {
    const q = `${name} ${ctx.city}`;
    return [
      bookBtn(L.booking(q, ctx.dep, ctx.ret, ctx.travelers, ctx.rooms), 'Book this hotel', bookSub('Booking.com', ctx)),
      chipLink(L.ghotels(q, ctx.dep, ctx.ret), 'Compare on Google Hotels'),
      chipLink(L.tripadvisor(q), 'Tripadvisor reviews'),
      chipLink(L.maps(q), 'Map'),
    ].join('');
  }
  DD.hotelLinks = hotelLinks;
  function hotelBody(h, ctx) {
    const dated = ctx.dep && ctx.ret && ctx.nights;
    const rate = hotelRate(h, ctx.factor);
    const price = dated
      ? `<div class="hc-price"><b>${esc(money(rate))}</b><span>/night, typical</span><small>${esc(money(rate * ctx.nights * (ctx.rooms || 1)))} for ${ctx.nights} night${ctx.nights > 1 ? 's' : ''}${(ctx.rooms || 1) > 1 ? `, ${ctx.rooms} rooms` : ''}</small></div>`
      : `<div class="hc-price"><b>${esc(money(h.lo))}–${esc(money(h.hi).slice(1))}</b><span>/night, typical</span></div>`;
    return `<div class="hc-top"><h4>${esc(h.name)}</h4><span class="tier t-${esc(h.tier)}">${esc(TIER_LABEL[h.tier])}</span></div>
      <p class="hc-area">${esc([h.area, h.style].filter(Boolean).join(', '))}</p>
      ${h.known_for ? `<p class="hc-known">${esc(h.known_for)}</p>` : ''}
      ${h.good_for.length ? `<div class="hc-chips">${h.good_for.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : ''}
      ${price}`;
  }
  DD.hotelBody = hotelBody;
  const hotelCardHTML = (h, ctx) => `<article class="hcard" data-tier="${esc(h.tier)}">${hotelBody(h, ctx)}<div class="minibtns">${hotelLinks(h.name, ctx)}</div></article>`;
  function searchAllHotelsHTML(ctx) {
    const { city, country, dep, ret, travelers } = ctx;
    return `<div class="lbtn-list lbtn-2">
      ${lbtn(L.booking(`${city}, ${country}`, dep, ret, travelers, ctx.rooms), 'Booking.com')}
      ${lbtn(L.hotelscom(`${city}, ${country}`, dep, ret, travelers), 'Hotels.com')}
      ${lbtn(L.kayakHotels(city, country, dep, ret, travelers), 'Kayak hotels')}
      ${lbtn(L.airbnb(city, country, dep, ret, travelers), 'Airbnb')}
      ${lbtn(L.vrbo(city, dep, ret, travelers), 'Vrbo')}
      ${lbtn(L.ghotels(`hotels in ${city}`, dep, ret), 'Google Hotels')}
    </div>`;
  }
  DD.searchAllHotelsHTML = searchAllHotelsHTML;
  const datesNote = (ctx) => (ctx.dep && ctx.ret ? `Links open with ${DD.shortDate(ctx.dep)}–${DD.shortDate(ctx.ret)}, ${ctx.travelers} guest${ctx.travelers > 1 ? 's' : ''} filled in.` : 'Pick dates on the booking site to see live prices.');

  // ---------- Deal sheet: "Where to stay" ----------
  DD.renderDealStay = async (deal, el) => {
    const slug = deal.dest_slug;
    const dest = state.dests[slug];
    const g = await loadGuideTracked(slug);
    if (!el.isConnected) return;
    const nights = num(deal.nights) || num(deal.breakdown?.nights) || DD.settings.nights;
    const dates = DD.windowDates(deal.travel_window, nights);
    const travelers = DD.settings.travelers;
    const ctx = {
      city: dest.city, country: dest.country, dep: dates?.dep, ret: dates?.ret, travelers, rooms: Math.ceil(travelers / 2),
      nights: dates ? Math.round((DD.parseYmd(dates.ret) - DD.parseYmd(dates.dep)) / 864e5) : nights,
      factor: dates ? DD.model?.hotelFactor(slug, DD.parseYmd(dates.dep).getMonth() + 1) : 1,
    };
    let html = '';
    if (deal.hotel_name) {
      const per = num(deal.hotel_price_per_night) ?? (deal.type === 'hotel' ? num(deal.price_usd) : null);
      html += `<article class="hcard hcard-deal"><div class="hc-top"><h4>${esc(deal.hotel_name)}</h4><span class="tier t-deal">This deal</span></div>
        <p class="hc-area">${esc(dest.city)}${deal.type === 'package' ? ', included in the package' : ''}</p>
        ${per != null && deal.type === 'hotel' ? `<div class="hc-price"><b>${esc(money(per))}</b><span>/night, deal price</span></div>` : ''}
        <div class="minibtns">${safeUrl(deal.url) ? bookBtn(deal.url, 'Book this deal', `Opens ${deal.source || 'the deal page'}`) : ''}${hotelLinks(deal.hotel_name, ctx).replace('Book this hotel', 'Book the hotel on its own')}</div></article>`;
    }
    if (g && g.hotels.length) {
      const sorted = g.hotels.slice().sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier) || a.lo - b.lo);
      html += `<p class="sec-note">Prices are typical${dates ? ' for that month' : ''}, not live. ${esc(datesNote(ctx))}</p><p class="fine-note">${esc(HOTEL_NOTE)}</p>`;
      html += `<div class="hcards">${sorted.slice(0, 4).map((h) => hotelCardHTML(h, ctx)).join('')}</div>`;
      if (sorted.length > 4) html += `<details class="more-hotels"><summary>Show ${sorted.length - 4} more hotels</summary><div class="hcards">${sorted.slice(4).map((h) => hotelCardHTML(h, ctx)).join('')}</div></details>`;
    } else {
      const t = dest.hotel_per_night_usd || {};
      html += `<p class="sec-note">Typical nightly rates: budget ${esc(money(t.budget))}, mid ${esc(money(t.mid))}, upscale ${esc(money(t.upscale))}. ${esc(datesNote(ctx))}</p>`;
      if (arr(dest.where_to_stay).length) html += `<div class="stay">${dest.where_to_stay.map((w) => `<div><b>${esc(w && w.area)}</b><span>${esc(w && w.why)}</span></div>`).join('')}</div>`;
    }
    html += `<h4 class="mini-head">Search all hotels in ${esc(dest.city)}</h4>${searchAllHotelsHTML(ctx)}`;
    el.innerHTML = html;
  };

  // ---------- Remote extras (photo, currency, forecast); all optional ----------
  async function fetchJSONTimeout(url, ms = 7000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(url, { signal: ctl.signal, cache: 'default' });
      if (!r.ok) return null;
      return await r.json();
    } catch { return null; } finally { clearTimeout(t); }
  }
  const remoteCache = new Map();
  const remote = (url) => { if (!remoteCache.has(url)) remoteCache.set(url, fetchJSONTimeout(url)); return remoteCache.get(url); };

  async function loadPhoto(title, slug) {
    const box = $('#gPhoto');
    if (!box || !title) return;
    const j = await remote(`https://en.wikipedia.org/api/rest_v1/page/summary/${enc(title.replace(/ /g, '_'))}`);
    if (!j || guideKey !== slug) return;
    const orig = j.originalimage && num(j.originalimage.width) && j.originalimage.width <= 2400 ? j.originalimage.source : null;
    const src = safeUrl(orig || j.thumbnail?.source);
    if (!src) return;
    const img = new Image();
    img.alt = '';
    img.decoding = 'async';
    img.onload = () => {
      if (guideKey !== slug || !box.isConnected) return;
      box.innerHTML = '';
      box.appendChild(img);
      box.closest('.g-hero')?.classList.add('has-photo');
      const page = safeUrl(j.content_urls?.desktop?.page);
      if (page) $('#gCredit').innerHTML = `<a href="${esc(page)}" target="_blank" rel="noopener noreferrer">Photo via Wikipedia</a>`;
    };
    img.src = src;
  }
  async function loadRate(cur, slug) {
    if (!cur || cur === 'USD' || !/^[A-Z]{3}$/.test(cur)) return;
    const j = await remote(`https://api.frankfurter.app/latest?from=USD&to=${cur}`);
    const r = num(j?.rates?.[cur]);
    const el = $('#gRate');
    if (r == null || !el || guideKey !== slug) return;
    el.textContent = `$1 = ${r >= 100 ? Math.round(r).toLocaleString('en-US') : r.toFixed(r >= 10 ? 1 : 2)} ${cur} today`;
    el.hidden = false;
  }
  async function loadForecast(dest, slug) {
    const sec = $('#gForecast');
    if (!sec || num(dest.lat) == null || num(dest.lon) == null) return;
    const j = await remote(`https://api.open-meteo.com/v1/forecast?latitude=${dest.lat}&longitude=${dest.lon}&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&temperature_unit=fahrenheit&timezone=auto`);
    const d = j?.daily;
    if (!d || !Array.isArray(d.time) || guideKey !== slug || !sec.isConnected) return;
    const days = d.time.slice(0, 7).map((t, i) => ({ t, hi: num(d.temperature_2m_max?.[i]), lo: num(d.temperature_2m_min?.[i]), p: num(d.precipitation_probability_max?.[i]) })).filter((x) => x.hi != null);
    if (!days.length) return;
    $('#gForecastBody').innerHTML = `<div class="fc-row">${days.map((x) => {
      const dt = DD.parseYmd(x.t);
      const icon = x.p == null ? '·' : x.p >= 60 ? '🌧' : x.p >= 30 ? '⛅' : '☀️';
      return `<div class="fc-day"><span class="fc-dn">${esc(dt ? dt.toLocaleDateString('en-US', { weekday: 'short' }) : '')}</span><span class="fc-ic" aria-hidden="true">${icon}</span><b>${Math.round(x.hi)}°</b><span class="fc-lo">${x.lo != null ? Math.round(x.lo) + '°' : ''}</span><span class="fc-p">${x.p != null ? x.p + '%' : ''}</span></div>`;
    }).join('')}</div><p class="sec-note">Live forecast from Open-Meteo, °F. Percent is the chance of rain.</p>`;
    sec.hidden = false;
  }

  // ---------- When-to-go chart ----------
  const LVL = ['', 'Low', 'Medium', 'High'];
  function monthModel(slug, g) {
    const dest = state.dests[slug] || {};
    const p = state.planner[slug];
    const best = arr(dest.best_months), avoid = arr(dest.avoid_months);
    let months = g && g.months.length === 12 ? g.months : null;
    if (!months && p && arr(p.hi).length === 12) {
      months = p.hi.map((hi, i) => ({ m: i + 1, hi: num(hi), lo: null, rain: num(arr(p.rain)[i]), crowds: num(arr(p.mc)[i]), price: num(arr(p.mp)[i]), note: '' }));
    }
    return { months, best, avoid };
  }
  function chartHTML(slug, g, selM) {
    const { months, best, avoid } = monthModel(slug, g);
    if (!months) return '';
    const G = 26, W = 386, colW = (W - G) / 12, top = 22, tH = 120, rainTop = top + tH + 24, rainH = 34;
    const his = months.map((m) => m.hi).filter((v) => v != null);
    const los = months.map((m) => (m.lo != null ? m.lo : m.hi)).filter((v) => v != null);
    const tMax = Math.ceil((Math.max(...his) + 4) / 10) * 10;
    const tMin = Math.floor((Math.min(...los) - 4) / 10) * 10;
    const y = (t) => top + tH - ((t - tMin) / (tMax - tMin)) * tH;
    const rMax = Math.max(10, ...months.map((m) => m.rain || 0));
    const hiIdx = his.length ? months.findIndex((m) => m.hi === Math.max(...his)) : -1;
    const loVals = months.map((m) => m.lo).filter((v) => v != null);
    const loIdx = loVals.length ? months.findIndex((m) => m.lo === Math.min(...loVals)) : -1;
    let svg = '';
    // gridlines
    for (let t = tMin; t <= tMax; t += 10) {
      if ((tMax - tMin) > 60 && t % 20) continue;
      svg += `<line class="ch-grid" x1="${G}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text class="ch-axis" x="2" y="${y(t) - 3}">${t}°</text>`;
    }
    months.forEach((m, i) => {
      const x = G + i * colW;
      const k = i + 1;
      if (best.includes(k)) svg += `<rect class="ch-best" x="${x + 1}" y="${top - 18}" width="${colW - 2}" height="${tH + 18 + 4}" rx="6"/>`;
      if (avoid.includes(k)) svg += `<rect class="ch-avoid" x="${x + 1}" y="${top - 18}" width="${colW - 2}" height="${tH + 18 + 4}" rx="6"/>`;
      if (k === selM) svg += `<rect class="ch-sel" x="${x + 1}" y="${top - 18}" width="${colW - 2}" height="${rainTop + rainH - top + 20}" rx="6"/>`;
      const cx = x + colW / 2;
      if (m.hi != null) {
        const lo = m.lo != null ? m.lo : m.hi - 1;
        const y1 = y(m.hi), y2 = y(lo);
        svg += `<rect class="ch-temp" x="${cx - 5}" y="${y1}" width="10" height="${Math.max(4, y2 - y1)}" rx="4"/>`;
        if (i === hiIdx || k === selM) svg += `<text class="ch-lbl" x="${cx}" y="${y1 - 4}" text-anchor="middle">${Math.round(m.hi)}°</text>`;
        if ((i === loIdx || k === selM) && m.lo != null) svg += `<text class="ch-lbl ch-lbl-lo" x="${cx}" y="${y2 + 12}" text-anchor="middle">${Math.round(m.lo)}°</text>`;
      }
      if (m.rain != null) {
        const h = Math.max(2, (m.rain / rMax) * rainH);
        svg += `<rect class="ch-rain" x="${cx - 5}" y="${rainTop + rainH - h}" width="10" height="${h}" rx="3"/>`;
      }
    });
    svg += `<text class="ch-axis" x="0" y="${rainTop - 8}">Rain days</text><line class="ch-grid" x1="${G}" x2="${W}" y1="${rainTop + rainH}" y2="${rainTop + rainH}"/>`;
    const levelRow = (key, sym) => `<div class="ch-levels" aria-hidden="true">${months.map((m, i) => `<span class="${i + 1 === selM ? 'sel' : ''}">${m[key] ? `<i class="lv lv-${m[key]}">${sym.repeat(m[key])}</i>` : ''}</span>`).join('')}</div>`;
    const sel = months[selM - 1];
    const tags = [best.includes(selM) && '<span class="season s-great">Best month</span>', avoid.includes(selM) && '<span class="season s-off">Usually skipped</span>'].filter(Boolean).join('');
    return `<div class="chart" data-slug="${esc(slug)}">
      <div class="chart-plot">
        <svg viewBox="0 0 ${W} ${rainTop + rainH + 2}" role="img" aria-label="Average high and low temperatures and rainy days by month">${svg}</svg>
        <div class="chart-hits">${months.map((m, i) => `<button type="button" data-cm="${i + 1}" aria-pressed="${i + 1 === selM}" aria-label="${MONTHS_LONG[i]}"></button>`).join('')}</div>
      </div>
      <div class="ch-row"><span class="ch-rl">Crowds</span>${levelRow('crowds', '●')}</div>
      <div class="ch-row"><span class="ch-rl">Prices</span>${levelRow('price', '$')}</div>
      <div class="ch-months" aria-hidden="true">${MONTHS.map((m, i) => `<span class="${i + 1 === selM ? 'sel' : ''}${best.includes(i + 1) ? ' best' : ''}">${m[0]}</span>`).join('')}</div>
      <div class="ch-read" aria-live="polite">
        <b>${MONTHS_LONG[selM - 1]}</b>${tags}
        <span>${[sel.hi != null ? `High ${Math.round(sel.hi)}°F` : '', sel.lo != null ? `low ${Math.round(sel.lo)}°F` : '', sel.rain != null ? `${sel.rain} rain day${sel.rain === 1 ? '' : 's'}` : '', sel.crowds ? `${LVL[sel.crowds].toLowerCase()} crowds` : '', sel.price ? `${LVL[sel.price].toLowerCase()} prices` : ''].filter(Boolean).join(', ')}.</span>
        ${sel.note ? `<em>${esc(sel.note)}</em>` : ''}
      </div>
      <div class="legend"><span style="--k:var(--sea-soft)">Best months</span><span style="--k:var(--flare-soft)">Usually skipped</span><span style="--k:var(--ch-temp)">High to low °F</span><span style="--k:var(--ch-rain)">Rain days</span></div>
      <details class="ch-table"><summary>Month-by-month table</summary>
        <table class="src-table"><thead><tr><th scope="col">Month</th><th scope="col" class="num">High</th><th scope="col" class="num">Low</th><th scope="col" class="num">Rain</th><th scope="col">Crowds</th><th scope="col">Prices</th></tr></thead><tbody>
        ${months.map((m, i) => `<tr><td>${MONTHS[i]}${best.includes(i + 1) ? ' ★' : ''}</td><td class="num">${m.hi != null ? Math.round(m.hi) + '°' : '—'}</td><td class="num">${m.lo != null ? Math.round(m.lo) + '°' : '—'}</td><td class="num">${m.rain ?? '—'}</td><td>${LVL[m.crowds] || '—'}</td><td>${LVL[m.price] || '—'}</td></tr>`).join('')}
        </tbody></table></details>
    </div>`;
  }
  DD.chartHTML = chartHTML;

  // ---------- Guide page ----------
  let guideKey = null;
  let guideData = null;
  const CAR_LABEL = { no: 'No car needed', optional: 'Car optional', recommended: 'Car recommended', essential: 'Car essential' };
  const TYPE_NAMES = { sight: 'Sights', museum: 'Museums', food: 'Food', outdoors: 'Outdoors', tour: 'Tours', nightlife: 'Nightlife', daytrip: 'Day trips', beach: 'Beaches', family: 'Family', show: 'Shows' };

  function guideCtx(slug) {
    const dest = state.dests[slug];
    const s = DD.plan?.search;
    const useDates = s && s.depart && s.ret && !s.flex;
    const travelers = s?.travelers || DD.settings.travelers;
    const dep = useDates ? s.depart : null, ret = useDates ? s.ret : null;
    return {
      city: dest.city, country: dest.country, dep, ret, travelers, rooms: Math.ceil(travelers / 2),
      nights: dep ? Math.round((DD.parseYmd(ret) - DD.parseYmd(dep)) / 864e5) : null,
      factor: dep ? DD.model?.hotelFactor(slug, DD.parseYmd(dep).getMonth() + 1) : 1,
    };
  }

  function renderGuide(slug) {
    guideKey = slug;
    guideData = null;
    const body = $('#guideBody');
    const dest = state.dests[slug];
    if (!dest) {
      body.innerHTML = '<div class="sheet-body"><div class="empty" style="margin-top:70px"><h3>Not in the guide</h3><p>We don\'t have this destination yet.</p></div></div>';
      return;
    }
    body.innerHTML = heroHTML(slug, dest, null) + '<div class="sheet-body"><div class="skeleton" style="margin-top:18px"></div><div class="skeleton" style="margin-top:12px"></div></div>';
    loadGuideTracked(slug).then((g) => {
      if (guideKey !== slug) return;
      guideData = g;
      body.innerHTML = heroHTML(slug, dest, g) + `<div class="sheet-body">${guideBodyHTML(slug, dest, g)}</div>`;
      loadPhoto(g?.wiki_title || dest.city, slug);
      loadRate(dest.currency, slug);
      loadForecast(dest, slug);
    });
  }
  function heroHTML(slug, dest) {
    return `<header class="g-hero">
      <div class="g-photo" id="gPhoto" aria-hidden="true"><span class="g-emoji">${esc(dest.emoji || '')}</span></div>
      <div class="g-hero-text">
        <p class="g-region">${esc(dest.region || '')}</p>
        <h2 class="g-city" id="guideTitle">${esc(dest.city)}</h2>
        <p class="g-country">${esc(dest.country || '')}</p>
      </div>
      <p class="g-credit" id="gCredit"></p>
    </header>`;
  }
  function guideBodyHTML(slug, dest, g) {
    const ctx = guideCtx(slug);
    const nowM = new Date().getMonth() + 1;
    const selM = ctx.dep ? DD.parseYmd(ctx.dep).getMonth() + 1 : nowM;
    const home = DD.settings.airports;
    const nonstop = g ? Object.entries(g.flights.nonstop_from).filter(([a, v]) => v.length && home.includes(a)) : [];
    const deals = DD.dealsTo(slug).sort((a, b) => (num(b.score) ?? 0) - (num(a.score) ?? 0));
    const season = DD.model?.season(slug, nowM);
    const facts = [
      ['Flight from Chicago', num(dest.flight_hours_from_chicago) ? `≈ ${dest.flight_hours_from_chicago} h${g && g.flights.typical_duration_h && g.flights.typical_duration_h !== dest.flight_hours_from_chicago ? `, ${g.flights.typical_duration_h} h with a connection` : ''}` : null],
      ['Nonstop from', g ? (nonstop.length ? nonstop.map(([a, v]) => `${a}: ${v.join(', ')}`).join('; ') : 'No nonstop from your airports') : null, nonstop.length ? 'wide' : ''],
      ['Typical fare', num(dest.typical_rt_from_chicago_usd) ? money(dest.typical_rt_from_chicago_usd) + ' round-trip' : null],
      ['Right now', season ? `${season.label}: ${season.why}` : null],
      ['Entry for US citizens', dest.us_entry, 'wide'],
      ['Currency', dest.currency ? `${esc(dest.currency)}<span class="g-rate" id="gRate" hidden></span>` : null, '', true],
      ['Language', dest.language],
    ].filter(([, v]) => v);
    // Two-column grid: pair up the short facts, then the wide ones.
    const short = facts.filter((f) => f[2] !== 'wide'), wide = facts.filter((f) => f[2] === 'wide');
    if (short.length % 2) short[short.length - 1] = short[short.length - 1].slice(0, 2).concat('wide', short[short.length - 1][3]);
    facts.splice(0, facts.length, ...short, ...wide);
    const sections = [];
    const jump = [];
    const sec = (id, title, html, cls = '') => { if (!html) return; jump.push([id, title]); sections.push(`<section class="d-section ${cls}" id="g-${id}" aria-labelledby="g-${id}-h"><h3 id="g-${id}-h">${esc(title)}</h3>${html}</section>`); };

    // When to go
    const chart = DD.chartHTML(slug, g, selM);
    const evs = g ? g.events : [];
    sec('when', 'When to go', `${g?.when_to_go ? `<p class="lede">${esc(g.when_to_go)}</p>` : ''}
      ${chart || `<div class="months">${MONTHS.map((m, i) => { const k = i + 1; const cls = [arr(dest.best_months).includes(k) && 'best', arr(dest.avoid_months).includes(k) && 'avoid', k === nowM && 'now'].filter(Boolean).join(' '); return `<div class="${cls}"><i></i>${m[0]}</div>`; }).join('')}</div><div class="legend"><span style="--k:var(--sea)">Best months</span><span style="--k:var(--flare-soft)">Skip</span></div>`}
      ${evs.length ? `<h4 class="mini-head">Events</h4><ul class="events">${evs.map((e) => `<li><b>${e.month ? MONTHS[e.month - 1] : ''}</b><span><strong>${esc(e.name)}</strong>${e.note ? `. ${esc(e.note)}` : ''}</span></li>`).join('')}</ul>` : ''}
      <div id="gForecast" hidden><h4 class="mini-head">Next 7 days</h4><div id="gForecastBody"></div></div>`);

    if (deals.length) sec('deals', 'Deals today', `<div class="deal-list">${deals.slice(0, 4).map((d) => DD.cardHTML(d)).join('')}</div>${deals.length > 4 ? `<p class="sec-note">${deals.length - 4} more on the Deals tab.</p>` : ''}`);

    // Things to do
    if (g && g.things_to_do.length) {
      const types = [...new Set(g.things_to_do.map((t) => t.type))];
      sec('do', 'Things to do', `
        <div class="chips chips-inline" role="group" aria-label="Filter things to do"><button class="chip" data-tt="" aria-pressed="true">All</button>${types.map((t) => `<button class="chip" data-tt="${esc(t)}" aria-pressed="false">${esc(TYPE_NAMES[t] || t)}</button>`).join('')}</div>
        <div class="todo-list">${g.things_to_do.map((t) => `<article class="todo" data-type="${esc(t.type)}">
          <div class="todo-top"><h4>${esc(t.name)}</h4><span class="todo-meta">${t.cost === 0 ? 'Free' : t.cost != null ? esc(money(t.cost)) : ''}${t.time ? `${t.cost != null ? ', ' : ''}${esc(t.time)} h` : ''}</span></div>
          <p class="todo-type">${esc(TYPE_NAMES[t.type] || t.type)}</p>
          ${t.tip ? `<p class="todo-tip">${esc(t.tip)}</p>` : ''}
          <div class="minibtns">${chipLink(L.tripadvisor(`${t.name} ${dest.city}`), 'Reviews')}${chipLink(L.maps(`${t.name} ${dest.city}`), 'Map')}${chipLink(L.gyg(`${t.name} ${dest.city}`), 'Book tickets')}</div>
        </article>`).join('')}</div>
        <div class="lbtn-list lbtn-2" style="margin-top:12px">${lbtn(L.gyg(dest.city), 'GetYourGuide', 'All tours')}${lbtn(L.viator(dest.city), 'Viator', 'All tours')}</div>`);
    } else if (arr(dest.top_things).length) {
      sec('do', 'Things to do', `<ul class="things">${dest.top_things.map((t) => `<li>${esc(t)}</li>`).join('')}</ul><div class="lbtn-list lbtn-2" style="margin-top:12px">${lbtn(L.tripadvisor(dest.city + ' things to do'), 'Tripadvisor')}${lbtn(L.gyg(dest.city), 'GetYourGuide')}</div>`);
    }
    if (g && g.eat.length) sec('eat', 'Eat', `<ul class="eat">${g.eat.map((e) => `<li><span><b>${esc(e.name)}</b>${e.where ? `<small>${esc(e.where)}</small>` : ''}</span><span class="eat-c">${e.cost != null ? '≈ ' + esc(money(e.cost)) : ''}</span></li>`).join('')}</ul>`);

    // Stay
    let stay = '';
    if (g && g.hotels.length) {
      const tiers = TIERS.filter((t) => g.hotels.some((h) => h.tier === t));
      stay += `<div class="chips chips-inline" role="group" aria-label="Filter hotels by tier"><button class="chip" data-ht="" aria-pressed="true">All ${g.hotels.length}</button>${tiers.map((t) => `<button class="chip" data-ht="${t}" aria-pressed="false">${esc(TIER_LABEL[t])}</button>`).join('')}</div>`;
      stay += `<p class="sec-note">Prices are typical${ctx.dep ? ` for ${MONTHS_LONG[selM - 1]}` : ' mid-season ranges'}, not live. ${esc(datesNote(ctx))}</p><p class="fine-note">${esc(HOTEL_NOTE)}</p>`;
      stay += `<div class="hcards" id="gHotels">${g.hotels.slice().sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier) || a.lo - b.lo).map((h) => hotelCardHTML(h, ctx)).join('')}</div>`;
    } else {
      const t = dest.hotel_per_night_usd || {};
      stay += `<p class="sec-note">Typical nightly rates: budget ${esc(money(t.budget))}, mid ${esc(money(t.mid))}, upscale ${esc(money(t.upscale))}.</p>`;
      if (arr(dest.where_to_stay).length) stay += `<div class="stay">${dest.where_to_stay.map((w) => `<div><b>${esc(w && w.area)}</b><span>${esc(w && w.why)}</span></div>`).join('')}</div>`;
    }
    stay += `<h4 class="mini-head">Search all hotels</h4>${searchAllHotelsHTML(ctx)}`;
    sec('stay', 'Where to stay', stay);

    // Getting around
    if (g && (g.getting_around || g.car.needed)) {
      const c = g.car;
      const iata = arr(dest.iata)[0];
      sec('around', 'Getting around', `${g.getting_around ? `<p>${esc(g.getting_around)}</p>` : ''}
        ${g.airport_transfer_usd != null ? `<p class="sec-note">Airport to center: about ${esc(money(g.airport_transfer_usd))} each way.</p>` : ''}
        ${c.needed ? `<div class="car-box"><div class="car-verdict v-${esc(c.needed)}">${esc(CAR_LABEL[c.needed])}</div>${c.why ? `<p>${esc(c.why)}</p>` : ''}
          ${Object.keys(c.per_day_usd).length ? `<p class="car-rates">${Object.entries(c.per_day_usd).map(([k, v]) => `<span>${esc(k)} <b>${esc(money(v))}</b>/day</span>`).join('')}</p>` : ''}
          ${c.notes ? `<p class="sec-note"><b>Driving:</b> ${esc(c.notes)}</p>` : ''}
          ${c.alternatives ? `<p class="sec-note"><b>Without a car:</b> ${esc(c.alternatives)}</p>` : ''}
          <div class="minibtns">${iata ? bookBtn(L.kayakCars(iata, ctx.dep, ctx.ret), 'Book a car', bookSub('Kayak', ctx)) : ''}${chipLink(L.expediaCars(dest.city, ctx.dep, ctx.ret), 'Expedia cars')}${chipLink(L.turo(dest.city, ctx.dep, ctx.ret), 'Turo')}</div></div>` : ''}`);
    }
    if (g && g.safety) sec('safety', 'Safety', `<p>${esc(g.safety)}</p>`);

    // Travelers say. Guides were written from general knowledge, so label it plainly and lead with live search buttons.
    const dg = g?.digest;
    const hasDigest = dg && (dg.loved.length || dg.complaints.length || dg.tips.length || dg.skip.length);
    const forum = `<div class="lbtn-list lbtn-2 forum-btns">${lbtn(L.reddit(dest.city), 'Reddit', 'Trip reports and tips')}${lbtn(L.taForum(dest.city), 'Tripadvisor', 'Forums and reviews')}${lbtn(L.youtube(dest.city), 'YouTube', 'Travel guides')}${lbtn(L.maps(dest.city + ' things to do'), 'Google reviews', 'Places and ratings')}${lbtn(L.wikivoyage(dest.city), 'Wikivoyage', 'Free travel guide')}</div>`;
    sec('say', 'What travelers commonly say', `${hasDigest ? `<p class="sec-note">General summary, not live reviews. Tap below for current reviews and forum threads.</p>
      <div class="digest">${[['loved', 'Loved', dg.loved], ['complaints', 'Complaints', dg.complaints], ['tips', 'Tips', dg.tips], ['skip', 'Skip', dg.skip]].filter(([, , l]) => l.length).map(([k, t, l]) => `<div class="dg dg-${k}"><h4>${t}</h4><ul>${l.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>`).join('')}</div>` : '<p class="sec-note">No summary for this place yet.</p>'}
      ${g && g.threads.length ? `<h4 class="mini-head">Read the threads</h4><div class="threads">${g.threads.map((t) => `<a href="${esc(t.url)}" target="_blank" rel="noopener noreferrer"><span>${esc(t.title)}</span><small>${esc(t.source || new URL(t.url).hostname)}</small></a>`).join('')}</div>` : ''}
      <h4 class="mini-head">Current reviews and forum threads</h4>
      ${forum}`);

    if (g && g.sample_itinerary.length) sec('plan', 'Sample itinerary', `<ol class="itin">${g.sample_itinerary.map((x) => { const m = /^(Day\s*\d+)\s*[:.-]\s*(.*)$/i.exec(x); return `<li>${m ? `<b>${esc(m[1])}</b><span>${esc(m[2])}</span>` : `<span>${esc(x)}</span>`}</li>`; }).join('')}</ol>`);
    if (!g && arr(dest.tips).length) sec('tips', 'Tips', `<ul class="tips">${dest.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`);

    return `<p class="blurb g-blurb">${esc(dest.blurb)}</p>
      <dl class="d-facts">${facts.map(([k, v, w, raw]) => `<div class="${w || ''}"><dt>${esc(k)}</dt><dd>${raw ? v : esc(v)}</dd></div>`).join('')}</dl>
      <button class="primary-cta cta-sun-full" data-plan-here="${esc(slug)}">Plan a trip to ${esc(dest.city)}</button>
      ${!g ? '<p class="cta-note">The full guide for this place is still being written. Here is what we have.</p>' : ''}
      <nav class="jump" aria-label="Jump to section">${jump.map(([id, t]) => `<a href="#g-${id}" data-jump="g-${id}">${esc(t)}</a>`).join('')}</nav>
      ${sections.join('')}
      <button class="primary-cta cta-sun-full" data-plan-here="${esc(slug)}" style="margin-top:30px">Plan a trip to ${esc(dest.city)}</button>
      <p class="fine">Guide${g?.updated ? ` updated ${esc(g.updated)}` : ''}. Hotel and activity prices are typical ranges, not live quotes; tap any button to check today's price.</p>`;
  }

  function planHere(slug) {
    const below = DD.below();
    if (below && below.k === 'trip' && below.id.split('|')[0] === slug) { DD.closeTop(); return; }
    DD.push('trip', slug);
  }
  $('#guide').addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) return DD.closeTop();
    if (e.target.closest('#guidePlanTop')) return guideKey && planHere(guideKey);
    const ph = e.target.closest('[data-plan-here]');
    if (ph) return planHere(ph.dataset.planHere);
    const j = e.target.closest('[data-jump]');
    if (j) {
      e.preventDefault();
      const t = document.getElementById(j.dataset.jump);
      if (t) $('#guide').scrollTo({ top: t.offsetTop - 70, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      return;
    }
    const cm = e.target.closest('[data-cm]');
    if (cm) {
      const chart = cm.closest('.chart');
      const tmp = document.createElement('div');
      tmp.innerHTML = DD.chartHTML(chart.dataset.slug, guideData, +cm.dataset.cm);
      chart.replaceWith(tmp.firstElementChild);
      $(`.chart [data-cm="${cm.dataset.cm}"]`, $('#guide'))?.focus({ preventScroll: true });
      return;
    }
    const tt = e.target.closest('[data-tt]');
    if (tt) {
      $$('[data-tt]', $('#guide')).forEach((b) => b.setAttribute('aria-pressed', b === tt));
      $$('.todo', $('#guide')).forEach((x) => { x.hidden = !!tt.dataset.tt && x.dataset.type !== tt.dataset.tt; });
      return;
    }
    const ht = e.target.closest('[data-ht]');
    if (ht) {
      $$('[data-ht]', $('#guide')).forEach((b) => b.setAttribute('aria-pressed', b === ht));
      $$('#gHotels .hcard').forEach((x) => { x.hidden = !!ht.dataset.ht && x.dataset.tier !== ht.dataset.ht; });
    }
  });
  // Show the floating bar's background once the hero scrolls away.
  $('#guide').addEventListener('scroll', () => {
    $('#guide .sheet-bar').classList.toggle('solid', $('#guide').scrollTop > 180);
  }, { passive: true });

  DD.registerOverlay('guide', { el: $('#guide'), show: renderGuide, onHide: () => { guideKey = null; } });
})();
