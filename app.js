/* Daily Deals — core: data, routing, deals feed, explore, saved, more. Plain JS, no build step.
   guide.js (destination guides + deep links) and trip.js (planner + trip builder) plug into window.DD. */
(() => {
  'use strict';

  // ---------- Utilities ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => (v == null ? '' : String(v)).replace(/[&<>"']/g, (c) => ESC[c]);
  const safeUrl = (u) => {
    if (typeof u !== 'string' || !u) return null;
    try {
      const p = new URL(u, location.href);
      return p.protocol === 'http:' || p.protocol === 'https:' ? p.href : null;
    } catch { return null; }
  };
  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
  const money = (v) => (num(v) == null ? '—' : '$' + Math.round(v).toLocaleString('en-US'));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const arr = (v) => (Array.isArray(v) ? v : []);
  const str = (v) => (typeof v === 'string' ? v : '');
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const TYPE_LABEL = { flight: 'Flight', package: 'Package', hotel: 'Hotel', cruise: 'Cruise', error_fare: 'Error fare', points: 'Points', other: 'Deal' };
  const REGIONS = ['USA', 'Hawaii', 'Canada', 'Mexico & Central America', 'Caribbean', 'South America', 'Europe', 'Asia', 'Middle East & Africa', 'Oceania'];
  const isFixture = new URLSearchParams(location.search).get('fixture') === '1';
  const bust = '?v=' + Math.floor(Date.now() / 600000);

  // ---------- Settings & storage ----------
  const DEFAULTS = { airports: ['ORD', 'MDW', 'IND'], travelers: 2, nights: 5, tier: 'mid', theme: 'auto' };
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem('dd.' + k)); return v ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('dd.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  const settings = Object.assign({}, DEFAULTS, store.get('settings', {}));
  if (!Array.isArray(settings.airports)) settings.airports = DEFAULTS.airports.slice();
  settings.airports = settings.airports.filter((a) => /^[A-Z]{3}$/.test(a));
  settings.travelers = clamp(+settings.travelers || 2, 1, 6);
  settings.nights = clamp(+settings.nights || 5, 1, 21);
  if (!['budget', 'mid', 'upscale'].includes(settings.tier)) settings.tier = 'mid';
  const saveSettings = () => store.set('settings', settings);
  let saved = store.get('saved', {});
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) saved = {};

  // ---------- Theme ----------
  const mq = matchMedia('(prefers-color-scheme: dark)');
  function applyTheme() {
    const dark = settings.theme === 'dark' || (settings.theme === 'auto' && mq.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    $$('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', dark ? '#0b1621' : '#f3f5f7'));
  }
  mq.addEventListener?.('change', applyTheme);
  applyTheme();

  // ---------- State ----------
  const state = {
    data: null, // deals.json
    dests: {},
    planner: {}, // planner.json dests (may be empty)
    fares: {}, // fares.json fares (may be empty)
    historyIndex: [],
    tab: 'deals',
    filters: { home: true, new: false, error: false, cap: 0, types: new Set(), region: '' },
    q: '',
    sort: 'score',
    list: [],
    rendered: 0,
    detail: null, // {deal, nights, travelers, tier}
    explore: { q: '', sort: 'region' },
  };
  const CHUNK = 24;

  // Shared namespace for guide.js and trip.js.
  const DD = window.DD = {
    $, $$, esc, safeUrl, num, money, clamp, arr, str, MONTHS, MONTHS_LONG, REGIONS, TYPE_LABEL, isFixture, bust,
    store, settings, saveSettings, state, toast, getJSON, parseWindow,
  };

  // ---------- Data loading ----------
  async function getJSON(path, opts = {}) {
    try {
      const r = await fetch(path + (opts.noBust ? '' : bust), { cache: opts.noBust ? 'default' : 'no-cache' });
      if (!r.ok) return null;
      const text = await r.text();
      if (!text.trim()) return null;
      return JSON.parse(text);
    } catch { return null; }
  }
  function normalizeDeals(raw) {
    const d = raw && typeof raw === 'object' ? raw : {};
    const deals = Array.isArray(d.deals) ? d.deals.filter((x) => x && typeof x === 'object' && x.id) : [];
    deals.forEach((x) => {
      x.origin_iata = Array.isArray(x.origin_iata) ? x.origin_iata.filter((o) => typeof o === 'string') : [];
      x.tags = Array.isArray(x.tags) ? x.tags.filter((t) => typeof t === 'string') : [];
      x.links = x.links && typeof x.links === 'object' ? x.links : {};
    });
    return {
      generated_at: d.generated_at || null,
      date: d.date || null,
      home_airports: Array.isArray(d.home_airports) ? d.home_airports : [],
      source_stats: Array.isArray(d.source_stats) ? d.source_stats : [],
      deals,
    };
  }
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  async function load() {
    renderSkeleton();
    const base = isFixture ? 'tests/fixture_' : 'data/';
    const [deals, dests, hist, planner, fares] = await Promise.all([
      getJSON(base + 'deals.json'),
      getJSON(base + 'destinations.json'),
      isFixture ? Promise.resolve(null) : getJSON('data/history/index.json'),
      getJSON(base + 'planner.json'),
      isFixture ? Promise.resolve(null) : getJSON('data/fares.json'),
    ]);
    state.data = normalizeDeals(deals);
    state.loadFailed = !deals;
    state.dests = isObj(dests) ? dests : {};
    state.planner = isObj(planner) && isObj(planner.dests) ? planner.dests : {};
    state.plannerLoaded = isObj(planner) && isObj(planner.dests);
    state.fares = isObj(fares) && isObj(fares.fares) ? fares.fares : {};
    state.historyIndex = Array.isArray(hist) ? hist.filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s)) : [];
    if (isFixture && state.data.date) state.historyIndex = [state.data.date];
    // Refresh saved snapshots with today's version when the deal is still live.
    const byId = new Map(state.data.deals.map((d) => [d.id, d]));
    Object.keys(saved).forEach((id) => { if (byId.has(id)) saved[id].deal = byId.get(id); });
    store.set('saved', saved);
    state.ready = true;
    renderAll();
    DD.onReady?.forEach((f) => f());
    setTab(state.tab, false);
    sync();
  }
  DD.onReady = [];

  // ---------- Domain helpers ----------
  const destOf = (deal) => (deal && deal.dest_slug && state.dests[deal.dest_slug]) || null;
  const isHome = (deal) => {
    if (!deal.origin_iata.length) return deal.type === 'hotel' || deal.type === 'points' || (deal.type === 'package' && deal.from_home);
    const set = new Set(settings.airports);
    return deal.origin_iata.some((o) => set.has(String(o).toUpperCase()));
  };
  const flagOf = (deal) => (destOf(deal)?.emoji) || (deal.type === 'cruise' ? '🚢' : deal.type === 'points' ? '💳' : '✈️');
  const placeName = (deal) => deal.dest_city || destOf(deal)?.city || TYPE_LABEL[deal.type] || 'Deal';
  const isErr = (deal) => deal.type === 'error_fare' || deal.tags.some((t) => /error fare/i.test(t));
  const priceUnit = (deal) => {
    if (deal.type === 'hotel') return 'per night';
    if (deal.type === 'package' || deal.type === 'cruise') return 'per person';
    if (deal.price_is_roundtrip === false) return 'one-way';
    return 'round-trip';
  };
  function ageLabel(iso) {
    const t = Date.parse(iso);
    if (!t) return null;
    const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (mins < 60) return mins <= 1 ? 'just now' : mins + ' minutes ago';
    const h = Math.round(mins / 60);
    if (h < 48) return h + (h === 1 ? ' hour ago' : ' hours ago');
    return Math.round(h / 24) + ' days ago';
  }
  // Lowest typical nightly rate we know for a destination (planner.json, else destinations.json budget tier).
  function hotelFrom(slug) {
    const p = state.planner[slug];
    const vals = p && isObj(p.hmin) ? Object.values(p.hmin).map(num).filter((v) => v != null) : [];
    if (vals.length) return Math.min(...vals);
    return num(state.dests[slug]?.hotel_per_night_usd?.budget);
  }
  Object.assign(DD, { destOf, isHome, flagOf, placeName, isErr, priceUnit, hotelFrom, normalizeDeals, isObj });

  // Cost model. Per-person costs scale with travelers; hotel rooms = ceil(travelers / 2).
  function computeCost(deal, nights, travelers, tier) {
    const dest = destOf(deal);
    const price = num(deal.price_usd);
    const rooms = Math.ceil(travelers / 2);
    const bd = deal.breakdown && typeof deal.breakdown === 'object' ? deal.breakdown : null;
    const lines = [];
    const hotelRate = num(dest?.hotel_per_night_usd?.[tier]) ?? (bd && bd.tier === tier ? num(bd.hotel_per_night) : null);
    const foodRate = num(dest?.food_per_day_usd?.[tier]);
    const transportRate = num(dest?.local_transport_per_day_usd);
    const actRate = num(dest?.activities_per_day_usd);
    const days = nights;
    const allInclusive = deal.tags.some((t) => /all[- ]inclusive/i.test(t)) || /all[- ]inclusive/i.test(deal.title || '');

    if (deal.type === 'hotel') {
      const typical = num(dest?.typical_rt_from_chicago_usd);
      if (typical != null) lines.push({ key: 'flight', label: 'Flights (typical fare)', how: `${money(typical)} × ${travelers}`, amt: typical * travelers, est: true });
      if (price != null) lines.push({ key: 'hotel', label: 'Hotel (this deal)', how: `${money(price)} × ${nights} nights × ${rooms} room${rooms > 1 ? 's' : ''}`, amt: price * nights * rooms });
    } else if (deal.type === 'package') {
      if (price != null) lines.push({ key: 'flight', label: 'Package (air + hotel)', how: `${money(price)} × ${travelers}`, amt: price * travelers });
    } else if (deal.type === 'cruise') {
      if (price != null) lines.push({ key: 'flight', label: 'Cruise fare', how: `${money(price)} × ${travelers}`, amt: price * travelers });
    } else {
      const fpp = price ?? (bd ? num(bd.flight_pp) : null);
      const oneWay = deal.price_is_roundtrip === false;
      if (fpp != null) lines.push({ key: 'flight', label: oneWay ? 'Flights (one-way fare × 2 for the return)' : 'Flights', how: `${money(fpp)}${oneWay ? ' × 2' : ''} × ${travelers} traveler${travelers > 1 ? 's' : ''}`, amt: fpp * (oneWay ? 2 : 1) * travelers, est: oneWay });
      if (hotelRate != null) lines.push({ key: 'hotel', label: `Hotel (${tier})`, how: `${money(hotelRate)} × ${nights} nights × ${rooms} room${rooms > 1 ? 's' : ''}`, amt: hotelRate * nights * rooms });
    }
    if (deal.type !== 'cruise') {
      if (foodRate != null && !allInclusive) lines.push({ key: 'food', label: 'Food', how: `${money(foodRate)}/day × ${days} days × ${travelers}`, amt: foodRate * days * travelers });
      if (transportRate != null) lines.push({ key: 'transport', label: 'Getting around', how: `${money(transportRate)}/day × ${days} days × ${travelers}`, amt: transportRate * days * travelers });
      if (actRate != null) lines.push({ key: 'activities', label: 'Activities', how: `${money(actRate)}/day × ${days} days × ${travelers}`, amt: actRate * days * travelers });
    }
    const total = lines.reduce((s, l) => s + l.amt, 0);
    const complete = !!dest && price != null && (deal.type !== 'cruise' ? lines.length >= 3 : true);
    return { lines, total, perPerson: travelers ? total / travelers : total, complete, rooms, allInclusive };
  }

  function parseWindow(s) {
    if (typeof s !== 'string') return [];
    const found = [];
    const re = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi;
    let m;
    while ((m = re.exec(s))) found.push(MONTHS.findIndex((x) => x.toLowerCase() === m[1].toLowerCase()) + 1);
    if (!found.length) {
      if (/winter/i.test(s)) return [12, 1, 2];
      if (/spring/i.test(s)) return [3, 4, 5];
      if (/summer/i.test(s)) return [6, 7, 8];
      if (/autumn|fall\b/i.test(s)) return [9, 10, 11];
      return [];
    }
    if (found.length === 1) return found;
    // "Jan–Mar" is a range; "Jan 11 or Feb 23" / "Jan, Oct–Dec" are lists with ranges.
    const out = new Set();
    const parts = s.split(/,|;|\bor\b|\band\b/i);
    parts.forEach((p) => {
      const ms = [];
      let mm;
      const r2 = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/gi;
      while ((mm = r2.exec(p))) ms.push(MONTHS.findIndex((x) => x.toLowerCase() === mm[1].toLowerCase()) + 1);
      if (!ms.length) return;
      if (ms.length === 1) { out.add(ms[0]); return; }
      const a = ms[0], b = ms[ms.length - 1];
      for (let i = 0, k = a; i < 12; i++, k = (k % 12) + 1) { out.add(k); if (k === b) break; }
    });
    return [...out];
  }
  // Exact dates from a travel window like "Feb 15, 2027" or "May 2–6, 2027". Returns {dep, ret} or null.
  function windowDates(s, nights) {
    if (typeof s !== 'string') return null;
    const m = s.match(/^\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:\s*[–-]\s*(\d{1,2}))?,?\s*(20\d\d)?\s*$/i);
    if (!m) return null;
    const mo = MONTHS.findIndex((x) => x.toLowerCase() === m[1].toLowerCase());
    const now = new Date();
    let yr = m[4] ? +m[4] : now.getFullYear();
    let dep = new Date(yr, mo, +m[2], 12);
    if (!m[4] && dep < now) dep = new Date(yr + 1, mo, +m[2], 12);
    if (dep < new Date(now.getFullYear(), now.getMonth(), now.getDate())) return null;
    let ret;
    if (m[3] && +m[3] > +m[2]) ret = new Date(dep.getFullYear(), mo, +m[3], 12);
    else ret = new Date(dep.getTime() + (nights || settings.nights) * 864e5);
    return { dep: ymd(dep), ret: ymd(ret) };
  }
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const parseYmd = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3], 12) : null; };
  const shortDate = (s) => { const d = parseYmd(s); return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''; };
  Object.assign(DD, { windowDates, ymd, parseYmd, shortDate, computeCost });

  // ---------- Router ----------
  // history.state = {stack: [{k, id}], tab, depth}. Overlays: deal, guide, trip.
  const overlays = {};
  DD.registerOverlay = (kind, def) => { overlays[kind] = Object.assign({ key: null }, def); };
  DD.setOverlayKey = (kind, key) => { if (overlays[kind]) overlays[kind].key = key; };
  const TABS = ['deals', 'plan', 'explore', 'saved', 'more', 'history', 'sources'];
  function stackFromHash() {
    const m = location.hash.match(/^#(deal|guide|trip)=(.+)$/);
    if (!m) return [];
    try { return [{ k: m[1], id: decodeURIComponent(m[2]) }]; } catch { return []; }
  }
  function tabFromHash() {
    const m = location.hash.match(/^#([a-z]+)$/);
    return m && TABS.includes(m[1]) ? m[1] : null;
  }
  const curStack = () => (history.state && Array.isArray(history.state.stack) ? history.state.stack : stackFromHash());
  function hashFor(stack, tab) {
    const t = stack[stack.length - 1];
    if (t) return '#' + t.k + '=' + encodeURIComponent(t.id);
    return tab && tab !== 'deals' ? '#' + tab : location.pathname + location.search;
  }
  DD.push = (k, id) => {
    const s = curStack().concat({ k, id: String(id) });
    const depth = (history.state?.depth || 0) + 1;
    history.pushState({ stack: s, tab: state.tab, depth }, '', hashFor(s, state.tab));
    sync();
  };
  DD.closeTop = () => {
    const st = history.state;
    if (st && st.depth > 0) { history.back(); return; }
    const s = curStack().slice(0, -1);
    history.replaceState({ stack: s, tab: state.tab, depth: 0 }, '', hashFor(s, state.tab));
    sync();
  };
  // The entry directly below the top, used to avoid stacking guide→trip→guide forever.
  DD.below = () => { const s = curStack(); return s[s.length - 2] || null; };
  DD.topEntry = () => { const s = curStack(); return s[s.length - 1] || null; };
  let lastTop = null;
  let lastFocus = null;
  function sync() {
    if (!state.ready) return;
    const stack = curStack();
    let topOv = null;
    Object.entries(overlays).forEach(([kind, ov]) => {
      let idx = -1;
      stack.forEach((e, i) => { if (e.k === kind) idx = i; });
      if (idx < 0) {
        if (!ov.el.hidden) { ov.el.hidden = true; ov.onHide?.(); }
        ov.key = null;
        return;
      }
      const e = stack[idx];
      ov.el.style.zIndex = String(40 + idx);
      if (ov.key !== e.id) {
        ov.key = e.id;
        ov.show(e.id);
        ov.el.scrollTop = 0;
      }
      ov.el.hidden = false;
      if (idx === stack.length - 1) topOv = ov;
    });
    document.body.classList.toggle('locked', !!stack.length || !$('#settings').hidden);
    if (topOv !== lastTop) {
      if (topOv) {
        if (!lastTop) lastFocus = document.activeElement;
        $('[data-close]', topOv.el)?.focus({ preventScroll: true });
      } else lastFocus?.focus?.({ preventScroll: true });
      lastTop = topOv;
    }
    if (!stack.length) {
      if (state.tab === 'saved') renderSaved();
    }
  }
  DD.sync = sync;
  window.addEventListener('popstate', () => {
    const t = history.state?.tab || tabFromHash();
    if (t && t !== state.tab && !curStack().length) setTab(t, false);
    sync();
  });

  // ---------- Rendering: header + hero ----------
  function renderHeader() {
    const now = new Date();
    $('#mastDate').textContent = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    const d = state.data;
    if (state.loadFailed) {
      $('#mastMeta').textContent = "Today's deals haven't been published yet. Check back after the morning run.";
      return;
    }
    const n = d.deals.length;
    const nNew = d.deals.filter((x) => x.is_new).length;
    const age = ageLabel(d.generated_at);
    $('#mastMeta').innerHTML = `${age ? 'Updated ' + esc(age) + '. ' : ''}<strong>${n}</strong> deal${n === 1 ? '' : 's'}, <strong class="new-count">${nNew} new</strong> today.`;
  }

  function topPick() {
    const homeDeals = state.data.deals.filter((d) => isHome(d) && d.origin_iata.length && num(d.price_usd) != null);
    homeDeals.sort((a, b) => (num(b.score) ?? 0) - (num(a.score) ?? 0));
    return homeDeals[0] || null;
  }

  const filtersActive = () => !!(state.filters.new || state.filters.error || state.filters.cap || state.filters.types.size || state.filters.region || state.q.trim());
  function renderHero() {
    const el = $('#hero');
    const d = filtersActive() ? null : topPick();
    state.heroId = d ? d.id : null;
    if (!d) { el.innerHTML = ''; return; }
    const dest = destOf(d);
    const cost = computeCost(d, settings.nights, settings.travelers, settings.tier);
    const origin = d.origin_iata.slice(0, 2).join('/') || 'CHI';
    const to = d.dest_iata || dest?.iata?.[0] || '';
    const save = num(d.savings_pct);
    el.innerHTML = `
      <button class="ticket" data-id="${esc(d.id)}" aria-label="Top pick: ${esc(placeName(d))}, ${esc(money(d.price_usd))}. Open details">
        <div class="ticket-main">
          <div class="ticket-top"><span class="stamp">Top pick</span><span>${esc(TYPE_LABEL[d.type] || 'Deal')}${d.cabin && d.cabin !== 'economy' ? ', ' + esc(d.cabin) : ''}</span></div>
          <div class="route" aria-hidden="true"><span>${esc(origin)}</span><span class="line"></span><svg class="plane" viewBox="0 0 24 24"><path fill="currentColor" d="M21 15.5v-2l-8-5V3.5a1.5 1.5 0 00-3 0V8.5l-8 5v2l8-2.5V18l-2 1.5V21l3.5-1 3.5 1v-1.5L13 18v-5z" transform="rotate(90 12 12)"/></svg><span class="line"></span><span>${esc(to)}</span></div>
          <div class="ticket-city">${esc(placeName(d))}</div>
          <div class="ticket-sub">${esc(d.dest_country || dest?.country || '')}${d.travel_window ? ', ' + esc(d.travel_window) : ''}</div>
        </div>
        <div class="ticket-stub">
          <div class="ticket-price">${esc(money(d.price_usd))}<small>${esc(priceUnit(d))}</small></div>
          ${save ? `<div class="ticket-save"><b>${save}%</b><span>below typical</span></div>` : '<div></div>'}
          <div class="ticket-foot">${cost.complete ? `About ${esc(money(cost.total))} all-in for ${settings.travelers}, ${settings.nights} nights` : esc(d.source || '')}${d.origin_text ? ' from ' + esc(d.origin_text) : ''}</div>
        </div>
      </button>`;
    const t = $('.ticket', el);
    const setCut = () => t.style.setProperty('--cut', $('.ticket-main', t).offsetHeight + 'px');
    setCut();
    document.fonts?.ready.then(setCut);
  }

  // ---------- Chips ----------
  function chipDefs() {
    const regions = REGIONS.filter((r) => state.data.deals.some((d) => d.region === r));
    return [
      { id: 'home', label: 'From my airports', on: () => state.filters.home, toggle: () => (state.filters.home = !state.filters.home) },
      { id: 'new', label: 'New today', on: () => state.filters.new, toggle: () => (state.filters.new = !state.filters.new) },
      { id: 'error', label: 'Error fares', cls: 'chip-error', on: () => state.filters.error, toggle: () => (state.filters.error = !state.filters.error) },
      'sep',
      ...[300, 500, 1000].map((c) => ({ id: 'cap' + c, label: 'Under $' + c.toLocaleString(), on: () => state.filters.cap === c, toggle: () => (state.filters.cap = state.filters.cap === c ? 0 : c) })),
      'sep',
      ...[['flight', 'Flights'], ['package', 'Packages'], ['hotel', 'Hotels'], ['cruise', 'Cruises']].map(([t, l]) => ({
        id: 't-' + t, label: l, on: () => state.filters.types.has(t),
        toggle: () => (state.filters.types.has(t) ? state.filters.types.delete(t) : state.filters.types.add(t)),
      })),
      ...(regions.length ? ['sep'] : []),
      ...regions.map((r) => ({ id: 'r-' + r, label: r, on: () => state.filters.region === r, toggle: () => (state.filters.region = state.filters.region === r ? '' : r) })),
    ];
  }
  let chipList = [];
  function renderChips() {
    chipList = chipDefs();
    $('#chips').innerHTML = chipList.map((c, i) => (c === 'sep' ? '<span class="chip-sep" aria-hidden="true"></span>'
      : `<button class="chip ${c.cls || ''}" data-chip="${i}" aria-pressed="${c.on()}">${esc(c.label)}</button>`)).join('');
  }
  $('#chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-chip]');
    if (!b) return;
    chipList[+b.dataset.chip].toggle();
    $$('#chips [data-chip]').forEach((x) => x.setAttribute('aria-pressed', chipList[+x.dataset.chip].on()));
    refreshList();
  });

  // ---------- Cards ----------
  function cardHTML(d, opts = {}) {
    const dest = destOf(d);
    const save = num(d.savings_pct);
    const cost = computeCost(d, settings.nights, settings.travelers, settings.tier);
    const origin = d.origin_iata.slice(0, 3).join('/');
    const to = d.dest_iata || dest?.iata?.[0] || '';
    const subBits = [];
    if (d.dest_country || dest?.country) subBits.push(esc(d.dest_country || dest.country));
    if (origin && to) subBits.push(`<b>${esc(origin)}</b> to <b>${esc(to)}</b>`);
    else if (origin) subBits.push(`from <b>${esc(origin)}</b>`);
    const tags = d.tags.filter((t) => !/^(new today|from home|error fare)$/i.test(t)).slice(0, 3);
    const priceHTML = num(d.price_usd) != null
      ? `<div><div class="card-price">${esc(money(d.price_usd))}</div><div class="card-unit">${esc(priceUnit(d))}</div></div>`
      : `<div class="card-price unknown">${esc(TYPE_LABEL[d.type] || 'Deal')}</div>`;
    const est = cost.complete
      ? `<span class="est">≈ <b>${esc(money(cost.total))}</b> for ${settings.travelers}, ${settings.nights} nights</span>`
      : `<span class="est">${d.travel_window ? esc(d.travel_window) : esc(TYPE_LABEL[d.type] || '')}</span>`;
    let hotelLine = '';
    if (d.type === 'hotel' && d.hotel_name) hotelLine = `<p class="card-hotel">🛏 ${esc(d.hotel_name)}</p>`;
    else if (d.dest_slug && d.type !== 'cruise' && d.type !== 'hotel') {
      const hf = hotelFrom(d.dest_slug);
      if (hf != null) hotelLine = `<p class="card-hotel">🛏 Hotels from <b>${esc(money(hf))}</b>/night, typical</p>`;
    }
    return `
      <button class="card${isErr(d) ? ' is-error' : ''}${opts.gone ? ' saved-gone' : ''}" data-id="${esc(d.id)}"${opts.snap ? ' data-snap="1"' : ''}>
        <div class="card-head">
          <div>
            <h3 class="card-city"><span class="flag" aria-hidden="true">${esc(flagOf(d))}</span>${esc(placeName(d))}</h3>
            <div class="card-sub">${subBits.join(', ')}</div>
          </div>
          ${priceHTML}
        </div>
        ${!dest || num(d.price_usd) == null ? `<p class="card-title">${esc(d.title)}</p>` : ''}
        <div class="badges">
          ${isErr(d) ? '<span class="badge-err">Error fare</span>' : ''}
          ${save ? `<span class="badge-save">${save}% below typical</span>` : ''}
          ${d.is_new && !opts.gone ? '<span class="badge-new">New</span>' : ''}
          ${tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}
          ${opts.gone ? '<span class="gone-note">No longer on today\'s list</span>' : ''}
        </div>
        ${hotelLine}
        <div class="card-foot">${est}<span class="src">${saved[d.id] ? '❤️ ' : ''}${esc(d.source || '')}</span></div>
      </button>`;
  }
  DD.cardHTML = cardHTML;

  function refreshList() {
    renderHero();
    state.list = filtered().filter((d) => d.id !== state.heroId);
    state.rendered = 0;
    $('#list').innerHTML = '';
    const total = state.data.deals.length;
    const activeFilters = filtersActive();
    $('#resultLine').innerHTML = total
      ? `<span>${state.heroId ? 'Top pick plus ' + state.list.length + ' more' : 'Showing ' + state.list.length} of ${total}</span>${activeFilters ? '<button type="button" id="clearFilters">Clear filters</button>' : ''}`
      : '';
    if (!state.list.length) {
      $('#list').innerHTML = total
        ? `<div class="empty"><h3>Nothing matches</h3><p>${state.filters.home ? 'Try turning off “From my airports” or ' : 'Try '}clearing a filter.</p><button class="pill-btn" id="clearFilters2">Show all deals</button></div>`
        : `<div class="empty"><h3>No deals yet</h3><p>${state.loadFailed ? "Today's list hasn't been published. It usually lands early in the morning." : 'The morning run found nothing today. Check History for recent days.'}</p></div>`;
      return;
    }
    renderMore();
  }
  function filtered() {
    const f = state.filters;
    const q = state.q.trim().toLowerCase();
    const list = state.data.deals.filter((d) => {
      if (f.home && !isHome(d)) return false;
      if (f.new && !d.is_new) return false;
      if (f.error && !isErr(d)) return false;
      if (f.cap && !(num(d.price_usd) != null && d.price_usd < f.cap)) return false;
      if (f.types.size) {
        const t = d.type === 'error_fare' ? 'flight' : d.type;
        if (!f.types.has(t)) return false;
      }
      if (f.region && d.region !== f.region) return false;
      if (q) {
        const dest = destOf(d);
        const hay = [d.dest_city, d.dest_country, d.dest_iata, d.title, d.region, dest?.city, dest?.country, ...(dest?.aliases || [])].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const by = {
      score: (a, b) => (num(b.score) ?? 0) - (num(a.score) ?? 0),
      price: (a, b) => (num(a.price_usd) ?? 1e9) - (num(b.price_usd) ?? 1e9),
      savings: (a, b) => (num(b.savings_pct) ?? -1) - (num(a.savings_pct) ?? -1) || (num(b.score) ?? 0) - (num(a.score) ?? 0),
      newest: (a, b) => (Date.parse(b.published || b.first_seen) || 0) - (Date.parse(a.published || a.first_seen) || 0),
    }[state.sort];
    return list.sort(by);
  }
  function renderMore() {
    if (state.rendered >= state.list.length) return;
    const slice = state.list.slice(state.rendered, state.rendered + CHUNK);
    $('#list').insertAdjacentHTML('beforeend', slice.map((d) => cardHTML(d)).join(''));
    state.rendered += slice.length;
  }
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting) && state.tab === 'deals') renderMore();
  }, { rootMargin: '900px 0px' });
  io.observe($('#sentinel'));

  function clearFilters() {
    Object.assign(state.filters, { home: false, new: false, error: false, cap: 0, region: '' });
    state.filters.types.clear();
    state.q = '';
    $('#search').value = '';
    renderChips();
    refreshList();
  }
  document.addEventListener('click', (e) => {
    if (e.target.closest('#clearFilters, #clearFilters2')) clearFilters();
  });

  let searchT;
  $('#search').addEventListener('input', (e) => {
    clearTimeout(searchT);
    searchT = setTimeout(() => { state.q = e.target.value; refreshList(); }, 140);
  });
  $('#sort').addEventListener('change', (e) => { state.sort = e.target.value; refreshList(); });

  // ---------- Explore (all destinations; opens guides) ----------
  function destSearchHay(slug) {
    const d = state.dests[slug] || {};
    return [d.city, d.country, d.region, ...(arr(d.aliases)), ...(arr(d.iata))].join(' ').toLowerCase();
  }
  DD.destSearchHay = destSearchHay;
  function dealsTo(slug) {
    return state.data.deals.filter((d) => d.dest_slug === slug && num(d.price_usd) != null && isHome(d));
  }
  DD.dealsTo = dealsTo;
  let exploreRows = [];
  let exploreShown = 0;
  function renderExplore() {
    const ex = state.explore;
    const q = ex.q.trim().toLowerCase();
    const model = DD.model;
    const nowM = new Date().getMonth() + 1;
    let slugs = Object.keys(state.dests).filter((s) => !q || destSearchHay(s).includes(q));
    $$('#exploreSort [data-v]').forEach((b) => b.setAttribute('aria-checked', b.dataset.v === ex.sort));
    $('#exploreSort [data-v="month"]').textContent = 'Best in ' + MONTHS[nowM - 1];
    const search = model ? model.defaultSearch({ travelers: 2, nights: 5 }) : null;
    let rows = slugs.map((slug) => {
      const d = state.dests[slug];
      const deals = dealsTo(slug);
      const cheapestDeal = deals.filter((x) => /^(flight|error_fare)$/.test(x.type)).sort((a, b) => a.price_usd - b.price_usd)[0];
      const row = { slug, d, cheapestDeal };
      if (ex.sort === 'month' && model) row.season = model.season(slug, nowM);
      if (ex.sort === 'cheap' && model) row.est = model.estimate(slug, search);
      return row;
    });
    let html = '';
    exploreRows = [];
    if (ex.sort === 'region') {
      const order = [...REGIONS];
      const groups = new Map();
      rows.forEach((r) => {
        const reg = order.includes(r.d.region) ? r.d.region : 'Elsewhere';
        if (!groups.has(reg)) groups.set(reg, []);
        groups.get(reg).push(r);
      });
      const regs = [...groups.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b));
      html = regs.map((reg) => {
        const rs = groups.get(reg).sort((a, b) => str(a.d.city).localeCompare(str(b.d.city)));
        return `<section class="region"><div class="region-head"><h3>${esc(reg)}</h3><span>${rs.length} place${rs.length === 1 ? '' : 's'}</span></div>${rs.map(exploreRowHTML).join('')}</section>`;
      }).join('');
      $('#explore').innerHTML = rows.length ? html : emptyExplore();
      $('#exploreLine').textContent = q ? `${rows.length} place${rows.length === 1 ? '' : 's'} match “${ex.q.trim()}”.` : `${rows.length} destinations. Tap one for the full guide.`;
      return;
    }
    if (ex.sort === 'month') {
      rows = rows.filter((r) => r.season && r.season.verdict === 'great').sort((a, b) => b.season.score - a.season.score);
      $('#exploreLine').textContent = `${rows.length} places at their best in ${MONTHS_LONG[nowM - 1]}, best weather first.`;
    } else {
      rows = rows.filter((r) => r.est && num(r.est.total) != null).sort((a, b) => a.est.total - b.est.total);
      $('#exploreLine').textContent = search ? `All-in for 2, 5 nights, ${settings.tier} tier, leaving ${shortDate(search.depart)}. Typical estimates.` : '';
    }
    exploreRows = rows;
    exploreShown = 0;
    $('#explore').innerHTML = rows.length ? '<div class="dest-list" id="exploreList"></div><div id="exploreMore"></div>' : emptyExplore();
    moreExplore();
  }
  function moreExplore() {
    const list = $('#exploreList');
    if (!list || exploreShown >= exploreRows.length) return;
    const slice = exploreRows.slice(exploreShown, exploreShown + 40);
    list.insertAdjacentHTML('beforeend', slice.map(exploreRowHTML).join(''));
    exploreShown += slice.length;
    $('#exploreMore').innerHTML = exploreShown < exploreRows.length ? `<button class="more-btn" id="exploreMoreBtn">Show ${Math.min(40, exploreRows.length - exploreShown)} more</button>` : '';
  }
  const emptyExplore = () => '<div class="empty"><h3>No places match</h3><p>Try a city, country or region, like “Italy” or “beach”.</p></div>';
  function exploreRowHTML(r) {
    const d = r.d;
    let right = '';
    if (r.est) right = `<span class="pr">${esc(money(r.est.total))}<small>for 2, typical</small></span>`;
    else if (r.season) right = `<span class="pr"><span class="season s-${esc(r.season.verdict)}">${esc(r.season.label)}</span><small>${esc(r.season.why)}</small></span>`;
    else if (r.cheapestDeal) right = `<span class="pr">${esc(money(r.cheapestDeal.price_usd))}<small class="good">deal today</small></span>`;
    else right = `<span class="pr pr-quiet">${num(d.typical_rt_from_chicago_usd) ? esc(money(d.typical_rt_from_chicago_usd)) : ''}<small>typical fare</small></span>`;
    return `<button class="dest-row" data-guide="${esc(r.slug)}">
      <span class="flag" aria-hidden="true">${esc(d.emoji || '📍')}</span>
      <span class="nm">${esc(d.city)}<small>${esc(d.country || '')}${r.cheapestDeal && (r.est || r.season) ? ', deal from ' + esc(money(r.cheapestDeal.price_usd)) : ''}</small></span>
      ${right}
    </button>`;
  }
  let exT;
  $('#exploreSearch').addEventListener('input', (e) => {
    clearTimeout(exT);
    exT = setTimeout(() => { state.explore.q = e.target.value; renderExplore(); }, 140);
  });
  $('#exploreSort').addEventListener('click', (e) => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    state.explore.sort = b.dataset.v;
    renderExplore();
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('#exploreMoreBtn')) moreExplore();
  });

  // ---------- Saved (trips + deals) ----------
  DD.savedTrips = () => { const t = store.get('trips', {}); return isObj(t) ? t : {}; };
  function updateSavedBadge() {
    const n = Object.keys(saved).length + Object.keys(DD.savedTrips()).length;
    $('#savedCount').hidden = !n;
    $('#savedCount').textContent = n;
  }
  DD.updateSavedBadge = updateSavedBadge;
  function renderSaved() {
    const ids = Object.keys(saved).sort((a, b) => (saved[b].savedAt || 0) - (saved[a].savedAt || 0));
    const live = new Set(state.data.deals.map((d) => d.id));
    const trips = Object.values(DD.savedTrips()).filter(isObj).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    updateSavedBadge();
    $('#savedTrips').innerHTML = trips.length
      ? trips.map((t) => DD.tripCardHTML ? DD.tripCardHTML(t) : '').join('')
      : '<div class="empty empty-sm"><h3>No trips yet</h3><p>Build a trip in Plan and tap Save trip. It lands here with every choice you made.</p><button class="pill-btn" data-goto="plan">Plan a trip</button></div>';
    $('#savedList').innerHTML = ids.length
      ? ids.map((id) => { const d = normalizeDeals({ deals: [saved[id].deal] }).deals[0]; return d ? cardHTML(d, { gone: !live.has(id), snap: true }) : ''; }).join('')
      : '<div class="empty empty-sm"><h3>No deals saved</h3><p>Open any deal and tap Save ❤️ to keep it here.</p></div>';
  }
  DD.renderSaved = renderSaved;

  // ---------- History ----------
  const historyCache = {};
  function renderHistoryPicker() {
    const sel = $('#historyDate');
    if (!state.historyIndex.length) {
      sel.innerHTML = '<option>No past days yet</option>';
      sel.disabled = true;
      $('#historyLine').textContent = '';
      $('#historyList').innerHTML = '<div class="empty"><h3>No history yet</h3><p>Each morning\'s list is archived here for 30 days.</p></div>';
      return;
    }
    sel.disabled = false;
    const prev = sel.value;
    sel.innerHTML = state.historyIndex.map((s) => {
      const dt = new Date(s + 'T12:00:00');
      return `<option value="${esc(s)}">${esc(dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }))}</option>`;
    }).join('');
    if (state.historyIndex.includes(prev)) sel.value = prev;
  }
  async function loadHistory() {
    const day = $('#historyDate').value;
    if (!state.historyIndex.includes(day)) return;
    $('#historyList').innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';
    if (!historyCache[day]) {
      const raw = await getJSON(isFixture ? 'tests/fixture_deals.json' : `data/history/${day}.json`);
      historyCache[day] = raw ? normalizeDeals(raw) : null;
    }
    const h = historyCache[day];
    if (!h || !h.deals.length) {
      $('#historyLine').textContent = '';
      $('#historyList').innerHTML = '<div class="empty"><h3>Nothing archived</h3><p>That day\'s file is missing or empty.</p></div>';
      return;
    }
    state.historyDeals = new Map(h.deals.map((d) => [d.id, d]));
    const list = h.deals.slice().sort((a, b) => (num(b.score) ?? 0) - (num(a.score) ?? 0)).slice(0, 150);
    $('#historyLine').textContent = `${h.deals.length} deals that morning${h.deals.length > 150 ? ', top 150 shown' : ''}.`;
    $('#historyList').innerHTML = list.map((d) => cardHTML(d)).join('');
  }
  $('#historyDate').addEventListener('change', loadHistory);

  // ---------- Sources ----------
  function renderSources() {
    const s = state.data.source_stats;
    if (!s.length) {
      $('#sources').innerHTML = '<div class="empty"><h3>No source report</h3><p>The morning run didn\'t include feed stats.</p></div>';
      return;
    }
    const ok = s.filter((x) => x.ok).length;
    $('#sources').innerHTML = `<p class="src-summary">${ok} of ${s.length} sources worked${state.data.generated_at ? ', run ' + esc(ageLabel(state.data.generated_at) || '') : ''}.</p>
      <table class="src-table"><thead><tr><th scope="col">Source</th><th scope="col" class="num">Items</th><th scope="col" class="num">Deals</th><th scope="col">Status</th></tr></thead><tbody>
      ${s.map((x) => `<tr><td>${esc(x.source)}${x.error ? `<span class="src-err">${esc(x.error)}</span>` : ''}</td><td class="num">${esc(num(x.items) ?? '—')}</td><td class="num">${esc(num(x.deals) ?? '—')}</td><td>${x.ok ? '<span class="src-ok">Worked</span>' : '<span class="src-bad">Failed</span>'}</td></tr>`).join('')}
      </tbody></table>`;
  }

  // ---------- More ----------
  function renderMoreTab() {
    const nGuides = Object.keys(state.planner).length;
    const nD = Object.keys(state.dests).length;
    $('#moreInfo').innerHTML = `
      <p><b>How prices work.</b> Deal prices are what the source listed this morning. Trip totals in Plan and the guides are typical estimates built from each destination's usual hotel, food and fare costs for the month you pick. Every estimate has a button that opens the live price for your dates.</p>
      <p>${nD} destinations${state.plannerLoaded ? `, ${nGuides} with full guides` : ''}. Deals refresh every morning around 4am Central.</p>`;
  }

  // ---------- Deal detail ----------
  function findDeal(id) {
    return state.data.deals.find((d) => d.id === id) || state.historyDeals?.get(id) || (saved[id] && normalizeDeals({ deals: [saved[id].deal] }).deals[0]) || null;
  }
  DD.findDeal = findDeal;

  function stepperHTML(key, val, min, max, label, fmt) {
    return `<div class="stepper" role="group" aria-label="${esc(label)}">
      <button type="button" data-step="${key}" data-d="-1" aria-label="Less ${esc(label.toLowerCase())}" ${val <= min ? 'disabled' : ''}>−</button>
      <output aria-live="polite">${esc(fmt ? fmt(val) : val)}</output>
      <button type="button" data-step="${key}" data-d="1" aria-label="More ${esc(label.toLowerCase())}" ${val >= max ? 'disabled' : ''}>+</button></div>`;
  }
  const segHTML = (name, val, opts) => opts.map(([v, l]) => `<button type="button" role="radio" data-seg="${name}" data-v="${v}" aria-checked="${v === val}">${esc(l)}</button>`).join('');
  DD.stepperHTML = stepperHTML;
  DD.segHTML = segHTML;

  function plannerHTML() {
    const { deal, nights, travelers, tier } = state.detail;
    const c = computeCost(deal, nights, travelers, tier);
    const COLORS = { flight: 'var(--c-flight)', hotel: 'var(--c-hotel)', food: 'var(--c-food)', transport: 'var(--c-transport)', activities: 'var(--c-activities)' };
    if (!c.lines.length) return '<p class="cost-note">No price was listed for this deal, so there\'s nothing to estimate. Open it at the source for details.</p>';
    return `
      <div class="cost-total"><div class="big">${esc(money(c.total))}</div><div class="pp"><b>${esc(money(c.perPerson))}</b> per person<br>${travelers} traveler${travelers > 1 ? 's' : ''}, ${nights} night${nights > 1 ? 's' : ''}</div></div>
      <div class="split" role="img" aria-label="Cost split: ${c.lines.map((l) => esc(l.label) + ' ' + Math.round((l.amt / c.total) * 100) + '%').join(', ')}">
        ${c.lines.filter((l) => l.amt > 0).map((l) => `<span style="flex:${(l.amt / c.total).toFixed(4)};background:${COLORS[l.key]}"></span>`).join('')}
      </div>
      <table class="cost-table"><tbody>
        ${c.lines.map((l) => `<tr><td><span class="swatch" style="background:${COLORS[l.key]}"></span>${esc(l.label)} <span class="how">${esc(l.how)}${l.est ? ', estimate' : ''}</span></td><td>${esc(money(l.amt))} <span class="how">${Math.round((l.amt / c.total) * 100)}%</span></td></tr>`).join('')}
        <tr class="total"><td>Estimated total</td><td>${esc(money(c.total))}</td></tr>
      </tbody></table>
      <p class="cost-note">${c.allInclusive ? 'All-inclusive: food left out. ' : ''}${deal.type === 'cruise' ? 'Cruise fare only; port taxes, gratuities and getting to the port are extra. ' : ''}Two travelers share a room${c.rooms > 1 ? `, so ${c.rooms} rooms here` : ''}. Daily costs are typical for the ${esc(tier)} tier${destOf(deal) ? '' : '; this destination isn\'t in the guide yet, so only the fare is counted'}.</p>`;
  }

  const linkBtn = (u, label, sub) => `<a class="lbtn" href="${esc(u)}" target="_blank" rel="noopener noreferrer"><span>${esc(label)}</span>${sub ? `<small>${esc(sub)}</small>` : ''}</a>`;
  DD.linkBtn = linkBtn;

  function renderDetail(id) {
    const d = findDeal(id);
    if (!d) {
      state.detail = null;
      $('#detailBody').innerHTML = '<div class="empty" style="margin-top:30px"><h3>Deal not found</h3><p>It may have dropped off the list. Check Saved or History.</p></div>';
      return;
    }
    state.detail = { deal: d, nights: num(d.nights) || settings.nights, travelers: settings.travelers, tier: settings.tier };
    const { nights, travelers, tier } = state.detail;
    const dest = destOf(d);
    const L = d.links || {};
    const src = safeUrl(d.url);
    const origin = d.origin_iata.join(' / ');
    const to = d.dest_iata || dest?.iata?.[0] || '';
    const save = num(d.savings_pct);
    const win = parseWindow(d.travel_window);
    const nowM = new Date().getMonth() + 1;
    const facts = [
      ['Leaving from', d.origin_text ? `${d.origin_text}${origin ? ' (' + origin + ')' : ''}` : origin],
      ['Travel window', d.travel_window],
      ['Cabin', d.cabin && d.cabin !== 'null' ? d.cabin[0].toUpperCase() + d.cabin.slice(1) : null],
      ['Book by', d.expires],
      ['Found by', d.source],
      ['First seen', d.first_seen ? new Date(d.first_seen + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : null],
    ].filter(([, v]) => v);

    const flightLinks = [['google_flights', 'Google Flights'], ['kayak', 'Kayak'], ['skyscanner', 'Skyscanner']].map(([k, l]) => [safeUrl(L[k]), l]).filter(([u]) => u);
    const stayLinks = [['booking', 'Booking.com'], ['hotels', 'Hotels.com'], ['airbnb', 'Airbnb'], ['tripadvisor', 'Tripadvisor'], ['maps', 'Google Maps']].map(([k, l]) => [safeUrl(L[k]), l]).filter(([u]) => u);
    const canPlan = !!(d.dest_slug && dest && d.type !== 'cruise' && d.type !== 'points');

    $('#saveBtn').setAttribute('aria-pressed', !!saved[d.id]);
    $('#saveBtn').textContent = saved[d.id] ? 'Saved ❤️' : 'Save ❤️';

    $('#detailBody').innerHTML = `
      <div class="d-hero">
        ${origin || to ? `<div class="d-route">${esc(origin || '')}${origin && to ? ' &nbsp;✈&nbsp; ' : ''}${esc(to)}</div>` : ''}
        <h2 class="d-city" id="detailTitle">${esc(placeName(d))}</h2>
        <p class="d-country">${esc(flagOf(d))} ${esc(d.dest_country || dest?.country || TYPE_LABEL[d.type] || '')}${dest?.region && dest.region !== (d.dest_country || dest?.country) ? ', ' + esc(dest.region) : ''}</p>
        <div class="d-price-row">
          <div class="d-price">${esc(money(d.price_usd))}${num(d.price_usd) != null ? `<small>${esc(priceUnit(d))}</small>` : ''}</div>
          <div class="badges">
            ${isErr(d) ? '<span class="badge-err">Error fare</span>' : ''}
            ${save ? `<span class="badge-save">${save}% below typical</span>` : ''}
            ${d.is_new ? '<span class="badge-new">New today</span>' : ''}
          </div>
        </div>
        <p class="d-title">${esc(d.title)}</p>
        ${d.summary && d.summary !== d.title && !(dest && d.summary.startsWith(dest.blurb)) ? `<p class="d-title">${esc(d.summary)}</p>` : ''}
      </div>
      ${facts.length ? `<dl class="d-facts">${facts.map(([k, v], i) => `<div class="${facts.length % 2 && i === facts.length - 1 ? 'wide' : ''}"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
      ${src ? `<a class="primary-cta" href="${esc(src)}" target="_blank" rel="noopener noreferrer">See deal at ${esc(d.source || 'source')}</a>
        <p class="cta-note">Fares like this can vanish within hours. Check dates on Google Flights before booking.</p>`
        : '<p class="cta-note">The source link for this deal wasn\'t a safe web address, so it\'s hidden.</p>'}
      ${canPlan || dest ? `<div class="twin-cta">
        ${canPlan ? `<button class="cta-2 cta-sun" data-plan-deal="${esc(d.id)}">Plan this trip<small>Flights, hotels, car, all-in total</small></button>` : ''}
        ${dest ? `<button class="cta-2" data-guide="${esc(d.dest_slug)}">Full guide<small>When to go, things to do, reviews</small></button>` : ''}
      </div>` : ''}

      <section class="d-section" aria-labelledby="planH">
        <h3 id="planH">What the trip costs</h3>
        <div class="planner">
          <div class="planner-ctrls">
            <div><span class="ctrl-label">Travelers</span>${stepperHTML('travelers', travelers, 1, 6, 'Travelers')}</div>
            <div><span class="ctrl-label">Nights</span>${stepperHTML('nights', nights, 1, 21, 'Nights')}</div>
            <div class="seg" role="radiogroup" aria-label="Hotel tier">${segHTML('tier', tier, [['budget', 'Budget'], ['mid', 'Mid'], ['upscale', 'Upscale']])}</div>
          </div>
          <div id="plannerOut">${plannerHTML()}</div>
        </div>
      </section>

      ${flightLinks.length ? `<section class="d-section" aria-labelledby="lnkH"><h3 id="lnkH">Book the flight</h3>${src ? `<a class="bookbtn" href="${esc(src)}" target="_blank" rel="noopener noreferrer"><span>${d.type === 'package' ? 'Book this package' : d.type === 'hotel' ? 'Book this hotel deal' : d.type === 'cruise' ? 'Book this cruise' : 'Book this deal'}</span><small>Opens ${esc(d.source || 'the deal page')}</small></a>` : ''}<a class="bookbtn bookbtn-alt" href="${esc(flightLinks[0][0])}" target="_blank" rel="noopener noreferrer"><span>Book on ${esc(flightLinks[0][1])}</span><small>Live prices for these dates</small></a>${flightLinks.length > 1 ? `<p class="mb-lbl" style="margin:12px 0 6px">Or compare</p><div class="lbtn-list lbtn-2">${flightLinks.slice(1).map(([u, l]) => linkBtn(u, l)).join('')}</div>` : ''}</section>` : ''}

      ${d.dest_slug && dest && d.type !== 'cruise' ? `<section class="d-section" aria-labelledby="stayH2"><h3 id="stayH2">Where to stay</h3><div id="dealStay"><div class="skeleton short"></div></div></section>`
        : stayLinks.length ? `<section class="d-section" aria-labelledby="stayH2"><h3 id="stayH2">Where to stay</h3><div class="lbtn-list">${stayLinks.map(([u, l]) => linkBtn(u, l)).join('')}</div></section>` : ''}

      ${dest ? `
      <section class="d-section" aria-labelledby="whyH">
        <h3 id="whyH">Why go</h3>
        <p class="blurb">${esc(dest.blurb)}</p>
      </section>
      <section class="d-section" aria-labelledby="whenH">
        <h3 id="whenH">When to go</h3>
        <div class="months">${MONTHS.map((m, i) => {
          const k = i + 1;
          const cls = [arr(dest.best_months).includes(k) && 'best', arr(dest.avoid_months).includes(k) && 'avoid', win.includes(k) && 'window', k === nowM && 'now'].filter(Boolean).join(' ');
          return `<div class="${cls}" title="${m}"><i></i>${m[0]}</div>`;
        }).join('')}</div>
        <div class="legend"><span style="--k:var(--sea)">Best months</span><span style="--k:var(--flare-soft)">Skip</span>${win.length ? '<span style="--k:var(--sun)">This deal\'s window</span>' : ''}<span style="--k:var(--ink)">This month (dot)</span></div>
      </section>
      <section class="d-section" aria-labelledby="needH">
        <h3 id="needH">Good to know</h3>
        <dl class="d-facts">
          ${[['Entry for US citizens', dest.us_entry, 'wide'], ['Currency', dest.currency], ['Language', dest.language], ['Flight from Chicago', num(dest.flight_hours_from_chicago) ? '≈ ' + dest.flight_hours_from_chicago + ' hours' : null], ['Typical fare', num(dest.typical_rt_from_chicago_usd) ? money(dest.typical_rt_from_chicago_usd) + ' round-trip' : null]]
            .filter(([, v]) => v).map(([k, v, w]) => `<div class="${w || ''}"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}
        </dl>
      </section>
      ${arr(dest.top_things).length ? `<section class="d-section" aria-labelledby="doH"><h3 id="doH">Don't miss</h3><ul class="things">${dest.top_things.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>` : ''}
      ${arr(dest.tips).length ? `<section class="d-section" aria-labelledby="tipH"><h3 id="tipH">Tips</h3><ul class="tips">${dest.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>` : ''}
      ` : ''}
      <p class="fine">Prices are what ${esc(d.source || 'the source')} listed when we found it and may have changed. Trip totals and hotel prices are typical estimates.</p>`;
    if ($('#dealStay')) DD.renderDealStay?.(d, $('#dealStay'));
  }

  DD.registerOverlay('deal', { el: $('#detail'), show: renderDetail, onHide: () => { state.detail = null; if (state.tab === 'saved') renderSaved(); } });

  $('#detail').addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) return DD.closeTop();
    const st = e.target.closest('[data-step]');
    if (st && state.detail) {
      const key = st.dataset.step;
      const max = key === 'travelers' ? 6 : 21;
      state.detail[key] = clamp(state.detail[key] + +st.dataset.d, 1, max);
      const grp = st.parentElement;
      grp.querySelector('output').textContent = state.detail[key];
      grp.querySelector('[data-d="-1"]').disabled = state.detail[key] <= 1;
      grp.querySelector('[data-d="1"]').disabled = state.detail[key] >= max;
      $('#plannerOut').innerHTML = plannerHTML();
      return;
    }
    const sg = e.target.closest('[data-seg="tier"]');
    if (sg && state.detail) {
      state.detail.tier = sg.dataset.v;
      $$('[data-seg="tier"]', $('#detail')).forEach((b) => b.setAttribute('aria-checked', b.dataset.v === state.detail.tier));
      $('#plannerOut').innerHTML = plannerHTML();
    }
  });

  $('#saveBtn').addEventListener('click', () => {
    const d = state.detail?.deal;
    if (!d) return;
    if (saved[d.id]) { delete saved[d.id]; toast('Removed from Saved'); }
    else { saved[d.id] = { deal: d, savedAt: Date.now() }; toast('Saved ❤️'); }
    store.set('saved', saved);
    $('#saveBtn').setAttribute('aria-pressed', !!saved[d.id]);
    $('#saveBtn').textContent = saved[d.id] ? 'Saved ❤️' : 'Save ❤️';
    updateSavedBadge();
  });

  async function shareText(title, text, url) {
    if (navigator.share) {
      try { await navigator.share({ title, text, url }); return; }
      catch (err) { if (err && err.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text + (url ? '\n' + url : '')); toast('Copied to clipboard'); }
    catch { prompt('Copy this', text + (url ? '\n' + url : '')); }
  }
  DD.shareText = shareText;
  $('#shareBtn').addEventListener('click', () => {
    const d = state.detail?.deal;
    if (!d) return;
    const link = safeUrl(d.url) || location.href;
    const text = `${placeName(d)}${num(d.price_usd) != null ? ' for ' + money(d.price_usd) : ''}${d.travel_window ? ' (' + d.travel_window + ')' : ''}: ${d.title}`;
    shareText('Daily Deals: ' + placeName(d), text, link);
  });

  let toastT;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => (t.hidden = true), 1800);
  }

  // Global openers: deals, guides, tab jumps.
  document.addEventListener('click', (e) => {
    const c = e.target.closest('.card[data-id], .ticket[data-id]');
    if (c) { DD.push('deal', c.dataset.id); return; }
    const g = e.target.closest('[data-guide]');
    if (g) {
      const below = DD.below();
      const top = DD.topEntry();
      if (top && top.k === 'trip' && below && below.k === 'guide' && below.id === g.dataset.guide) { DD.closeTop(); return; }
      DD.push('guide', g.dataset.guide);
      return;
    }
    const go = e.target.closest('[data-goto]');
    if (go) { setTab(go.dataset.goto); return; }
    const pd = e.target.closest('[data-plan-deal]');
    if (pd) {
      const d = findDeal(pd.dataset.planDeal);
      if (d && d.dest_slug) DD.push('trip', d.dest_slug + '|d=' + d.id);
    }
  });

  // ---------- Settings sheet ----------
  function renderSettings() {
    $('#airportChips').innerHTML = settings.airports.length
      ? settings.airports.map((a) => `<span class="airport">${esc(a)}<button type="button" data-rm="${esc(a)}" aria-label="Remove ${esc(a)}">×</button></span>`).join('')
      : '<small class="setting-label"><small>No airports set, so “From my airports” shows nothing.</small></small>';
    $$('#settings .stepper').forEach((el) => {
      const k = el.dataset.key;
      el.outerHTML = stepperHTML(k, settings[k], +el.dataset.min, +el.dataset.max, k === 'nights' ? 'Nights' : 'Travelers').replace('class="stepper"', `class="stepper" data-key="${k}" data-min="${el.dataset.min}" data-max="${el.dataset.max}"`);
    });
    $('#tierSeg').innerHTML = segHTML('stier', settings.tier, [['budget', 'Budget'], ['mid', 'Mid'], ['upscale', 'Upscale']]);
    $('#themeSeg').innerHTML = segHTML('theme', settings.theme, [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]);
  }
  let settingsFocus = null;
  function openSettings() {
    settingsFocus = document.activeElement;
    renderSettings();
    $('#scrim').hidden = false;
    $('#settings').hidden = false;
    document.body.classList.add('locked');
    $('#settings [data-close]').focus({ preventScroll: true });
  }
  function closeSettings() {
    if ($('#settings').hidden) return;
    $('#scrim').hidden = true;
    $('#settings').hidden = true;
    if (!curStack().length) document.body.classList.remove('locked');
    settingsFocus?.focus?.({ preventScroll: true });
  }
  function settingsChanged() {
    saveSettings();
    renderSettings();
    refreshList();
    if (state.tab === 'explore') renderExplore();
    DD.onSettings?.();
  }
  DD.openSettings = openSettings;
  $('#openSettings').addEventListener('click', openSettings);
  $('#scrim').addEventListener('click', closeSettings);
  $('#settings').addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) return closeSettings();
    const rm = e.target.closest('[data-rm]');
    if (rm) { settings.airports = settings.airports.filter((a) => a !== rm.dataset.rm); return settingsChanged(); }
    const st = e.target.closest('[data-step]');
    if (st) {
      const k = st.dataset.step;
      settings[k] = clamp(settings[k] + +st.dataset.d, 1, k === 'travelers' ? 6 : 21);
      return settingsChanged();
    }
    const sg = e.target.closest('[data-seg]');
    if (sg && sg.dataset.seg === 'stier') { settings.tier = sg.dataset.v; return settingsChanged(); }
    if (sg && sg.dataset.seg === 'theme') { settings.theme = sg.dataset.v; applyTheme(); return settingsChanged(); }
    if (e.target.closest('#resetSettings')) { Object.assign(settings, DEFAULTS, { airports: DEFAULTS.airports.slice() }); applyTheme(); settingsChanged(); }
  });
  $('#airportForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#airportInput').value.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(v)) { toast('Use a 3-letter airport code'); return; }
    if (!settings.airports.includes(v)) settings.airports.push(v);
    $('#airportInput').value = '';
    settingsChanged();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#settings').hidden) closeSettings();
    else if (curStack().length) DD.closeTop();
  });
  // Simple focus trap for the topmost open dialog.
  document.addEventListener('focusin', (e) => {
    const open = !$('#settings').hidden ? $('#settings') : lastTop ? lastTop.el : null;
    if (open && !open.contains(e.target)) $('button, a', open)?.focus();
  });

  // ---------- Tabs ----------
  const NAV_OF = { history: 'more', sources: 'more' };
  function setTab(tab, write = true) {
    if (!TABS.includes(tab)) tab = 'deals';
    state.tab = tab;
    const navTab = NAV_OF[tab] || tab;
    $$('.tabbar button').forEach((b) => (b.dataset.tab === navTab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    $$('.view').forEach((v) => (v.hidden = v.id !== 'view-' + tab));
    $('#mastMeta').hidden = tab !== 'deals';
    document.body.dataset.tab = tab;
    if (write && !curStack().length) history.replaceState({ stack: [], tab, depth: history.state?.depth || 0 }, '', hashFor([], tab));
    if (!state.ready) return;
    if (tab === 'explore') renderExplore();
    if (tab === 'saved') renderSaved();
    if (tab === 'history') { renderHistoryPicker(); loadHistory(); }
    if (tab === 'sources') renderSources();
    if (tab === 'more') renderMoreTab();
    if (tab === 'plan') DD.renderPlan?.();
    window.scrollTo({ top: 0 });
  }
  DD.setTab = setTab;
  $('.tabbar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) setTab(b.dataset.tab);
  });

  // ---------- Boot ----------
  function renderSkeleton() {
    $('#hero').innerHTML = '<div class="skeleton tall"></div>';
    $('#list').innerHTML = '<div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div>';
  }
  function renderAll() {
    renderHeader();
    const none = !state.data.deals.length;
    $('.tools').hidden = none;
    $('#chips').hidden = none;
    renderChips();
    refreshList();
    updateSavedBadge();
  }
  // Keep "updated X hours ago" fresh if the tab stays open.
  setInterval(() => state.data && renderHeader(), 60000);
  state.tab = history.state?.tab || tabFromHash() || 'deals';
  setTab(state.tab, false);
  DD.debug = { computeCost, parseWindow, windowDates };
  // guide.js and trip.js load right after this file; start once they have registered.
  window.addEventListener('DOMContentLoaded', load);
})();
