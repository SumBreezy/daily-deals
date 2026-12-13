/* Daily Deals — plain JS, no build step. */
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
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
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
    historyIndex: [],
    tab: 'today',
    filters: { home: true, new: false, error: false, cap: 0, types: new Set(), region: '' },
    q: '',
    sort: 'score',
    list: [],
    rendered: 0,
    detail: null, // {deal, nights, travelers, tier}
  };
  const CHUNK = 24;

  // ---------- Data loading ----------
  async function getJSON(path) {
    try {
      const r = await fetch(path + bust, { cache: 'no-cache' });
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
      x.origin_iata = Array.isArray(x.origin_iata) ? x.origin_iata : [];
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
  async function load() {
    renderSkeleton();
    const base = isFixture ? 'tests/fixture_' : 'data/';
    const [deals, dests, hist] = await Promise.all([
      getJSON(base + 'deals.json'),
      getJSON(base + 'destinations.json'),
      isFixture ? Promise.resolve(null) : getJSON('data/history/index.json'),
    ]);
    state.data = normalizeDeals(deals);
    state.loadFailed = !deals;
    state.dests = dests && typeof dests === 'object' && !Array.isArray(dests) ? dests : {};
    state.historyIndex = Array.isArray(hist) ? hist.filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s)) : [];
    if (isFixture && state.data.date) state.historyIndex = [state.data.date];
    // Refresh saved snapshots with today's version when the deal is still live.
    const byId = new Map(state.data.deals.map((d) => [d.id, d]));
    Object.keys(saved).forEach((id) => { if (byId.has(id)) saved[id].deal = byId.get(id); });
    store.set('saved', saved);
    renderAll();
    openFromHash();
  }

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
    if (!found.length) return [];
    if (found.length === 1) return found;
    const a = found[0], b = found[found.length - 1];
    const out = [];
    for (let i = 0, k = a; i < 12; i++, k = (k % 12) + 1) { out.push(k); if (k === b) break; }
    return out;
  }

  // ---------- Filtering ----------
  function filtered() {
    const f = state.filters;
    const q = state.q.trim().toLowerCase();
    let list = state.data.deals.filter((d) => {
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
        <div class="card-foot">${est}<span class="src">${saved[d.id] ? '❤️ ' : ''}${esc(d.source || '')}</span></div>
      </button>`;
  }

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
  function renderMore() {
    if (state.rendered >= state.list.length) return;
    const slice = state.list.slice(state.rendered, state.rendered + CHUNK);
    $('#list').insertAdjacentHTML('beforeend', slice.map((d) => cardHTML(d)).join(''));
    state.rendered += slice.length;
  }
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting) && state.tab === 'today') renderMore();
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

  // ---------- Explore ----------
  function renderExplore() {
    const groups = new Map();
    state.data.deals.forEach((d) => {
      if (state.filters.home && !isHome(d)) return;
      if (num(d.price_usd) == null) return;
      const region = d.region || destOf(d)?.region || 'Elsewhere';
      const key = d.dest_slug || (d.dest_city || '') + '|' + (d.dest_country || '');
      if (!key.replace('|', '')) return;
      if (!groups.has(region)) groups.set(region, new Map());
      const g = groups.get(region);
      const cur = g.get(key);
      const rank = (x) => (/^(flight|error_fare|package)$/.test(x.type) ? 0 : 1);
      if (!cur || rank(d) < rank(cur.best) || (rank(d) === rank(cur.best) && d.price_usd < cur.best.price_usd)) g.set(key, { best: d, count: (cur?.count || 0) + 1 });
      else cur.count++;
    });
    const order = [...REGIONS, 'Elsewhere'];
    const regions = [...groups.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    if (!regions.length) {
      $('#explore').innerHTML = '<div class="empty"><h3>Nowhere to show</h3><p>No priced deals today. Check back tomorrow.</p></div>';
      return;
    }
    const unitLabel = (d) => (d.type === 'hotel' ? 'Hotel, per night' : d.type === 'cruise' ? 'Cruise, per person' : d.type === 'package' ? 'Package, per person' : 'Round-trip');
    $('#explore').innerHTML = `<p class="src-summary">${state.filters.home ? 'Leaving from ' + esc(settings.airports.join(', ')) + '. Change this with the “From my airports” filter on Today.' : 'All origins.'}</p>` + regions.map((r) => {
      const rk = (x) => (/^(flight|error_fare|package)$/.test(x.type) ? 0 : 1);
      const rows = [...groups.get(r).values()].sort((a, b) => rk(a.best) - rk(b.best) || a.best.price_usd - b.best.price_usd);
      return `<section class="region"><div class="region-head"><h3>${esc(r)}</h3><span>${rows.length} place${rows.length === 1 ? '' : 's'}</span></div>
        ${rows.map(({ best: d, count }) => `
          <button class="dest-row" data-id="${esc(d.id)}">
            <span class="flag" aria-hidden="true">${esc(flagOf(d))}</span>
            <span class="nm">${esc(placeName(d))}<small>${esc(d.dest_country || '')}${count > 1 ? `, ${count} deals` : ''}</small></span>
            <span class="pr">${esc(money(d.price_usd))}<small class="${num(d.savings_pct) ? 'good' : ''}">${num(d.savings_pct) ? esc(d.savings_pct + '% below typical') : esc(unitLabel(d))}</small></span>
          </button>`).join('')}</section>`;
    }).join('');
  }

  // ---------- Saved ----------
  function renderSaved() {
    const ids = Object.keys(saved).sort((a, b) => (saved[b].savedAt || 0) - (saved[a].savedAt || 0));
    const live = new Set(state.data.deals.map((d) => d.id));
    $('#savedCount').hidden = !ids.length;
    $('#savedCount').textContent = ids.length;
    $('#savedList').innerHTML = ids.length
      ? ids.map((id) => { const d = normalizeDeals({ deals: [saved[id].deal] }).deals[0]; return d ? cardHTML(d, { gone: !live.has(id), snap: true }) : ''; }).join('')
      : '<div class="empty"><h3>Nothing saved yet</h3><p>Open any deal and tap Save ❤️ to keep it here.</p></div>';
  }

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

  // ---------- Detail sheet ----------
  function findDeal(id, preferSnap) {
    if (preferSnap && saved[id]) return normalizeDeals({ deals: [saved[id].deal] }).deals[0];
    return state.data.deals.find((d) => d.id === id) || state.historyDeals?.get(id) || (saved[id] && normalizeDeals({ deals: [saved[id].deal] }).deals[0]) || null;
  }
  let lastFocus = null;
  function openDetail(deal, push = true) {
    lastFocus = document.activeElement;
    state.detail = { deal, nights: settings.nights, travelers: settings.travelers, tier: settings.tier };
    renderDetail();
    const sheet = $('#detail');
    sheet.hidden = false;
    sheet.scrollTop = 0;
    document.body.classList.add('locked');
    if (push) history.pushState({ deal: deal.id }, '', '#deal=' + encodeURIComponent(deal.id));
    $('[data-close]', sheet).focus({ preventScroll: true });
  }
  function closeDetail(fromPop) {
    const sheet = $('#detail');
    if (sheet.hidden) return;
    sheet.hidden = true;
    state.detail = null;
    if ($('#settings').hidden) document.body.classList.remove('locked');
    if (!fromPop && location.hash.startsWith('#deal=')) history.back();
    lastFocus?.focus?.({ preventScroll: true });
    if (state.tab === 'saved') renderSaved();
  }
  function openFromHash() {
    const m = location.hash.match(/^#deal=(.+)$/);
    if (!m) { closeDetail(true); return; }
    const d = findDeal(decodeURIComponent(m[1]));
    if (d) openDetail(d, false);
  }
  window.addEventListener('popstate', openFromHash);

  function stepperHTML(key, val, min, max, label) {
    return `<div class="stepper" role="group" aria-label="${esc(label)}">
      <button type="button" data-step="${key}" data-d="-1" aria-label="Fewer ${esc(label.toLowerCase())}" ${val <= min ? 'disabled' : ''}>−</button>
      <output aria-live="polite">${val}</output>
      <button type="button" data-step="${key}" data-d="1" aria-label="More ${esc(label.toLowerCase())}" ${val >= max ? 'disabled' : ''}>+</button></div>`;
  }
  const segHTML = (name, val, opts) => opts.map(([v, l]) => `<button type="button" role="radio" data-seg="${name}" data-v="${v}" aria-checked="${v === val}">${esc(l)}</button>`).join('');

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

  function renderDetail() {
    const { deal: d, nights, travelers, tier } = state.detail;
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

    const linkDefs = [['google_flights', 'Google Flights'], ['kayak', 'Kayak'], ['skyscanner', 'Skyscanner'], ['booking', 'Booking'], ['airbnb', 'Airbnb'], ['hotels', 'Hotels.com'], ['tripadvisor', 'Tripadvisor'], ['maps', 'Maps']]
      .map(([k, l]) => [safeUrl(L[k]), l]).filter(([u]) => u);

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

      ${linkDefs.length ? `<section class="d-section" aria-labelledby="lnkH"><h3 id="lnkH">Compare and book</h3><div class="link-grid">${linkDefs.map(([u, l]) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(l)}</a>`).join('')}</div></section>` : ''}

      ${dest ? `
      <section class="d-section" aria-labelledby="whyH">
        <h3 id="whyH">Why go</h3>
        <p class="blurb">${esc(dest.blurb)}</p>
      </section>
      <section class="d-section" aria-labelledby="whenH">
        <h3 id="whenH">When to go</h3>
        <div class="months">${MONTHS.map((m, i) => {
          const k = i + 1;
          const cls = [(dest.best_months || []).includes(k) && 'best', (dest.avoid_months || []).includes(k) && 'avoid', win.includes(k) && 'window', k === nowM && 'now'].filter(Boolean).join(' ');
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
      ${Array.isArray(dest.top_things) && dest.top_things.length ? `<section class="d-section" aria-labelledby="doH"><h3 id="doH">Don't miss</h3><ul class="things">${dest.top_things.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>` : ''}
      ${Array.isArray(dest.where_to_stay) && dest.where_to_stay.length ? `<section class="d-section" aria-labelledby="stayH"><h3 id="stayH">Where to stay</h3><div class="stay">${dest.where_to_stay.map((w) => `<div><b>${esc(w && w.area)}</b><span>${esc(w && w.why)}</span></div>`).join('')}</div></section>` : ''}
      ${Array.isArray(dest.tips) && dest.tips.length ? `<section class="d-section" aria-labelledby="tipH"><h3 id="tipH">Tips</h3><ul class="tips">${dest.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>` : ''}
      ` : ''}
      <p class="fine">Prices are what ${esc(d.source || 'the source')} listed when we found it and may have changed. Trip totals are estimates.</p>`;
  }

  $('#detail').addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) return closeDetail();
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
    $('#savedCount').hidden = !Object.keys(saved).length;
    $('#savedCount').textContent = Object.keys(saved).length;
  });

  $('#shareBtn').addEventListener('click', async () => {
    const d = state.detail?.deal;
    if (!d) return;
    const link = safeUrl(d.url) || location.href;
    const text = `${placeName(d)}${num(d.price_usd) != null ? ' for ' + money(d.price_usd) : ''}${d.travel_window ? ' (' + d.travel_window + ')' : ''}: ${d.title}`;
    if (navigator.share) {
      try { await navigator.share({ title: 'Daily Deals: ' + placeName(d), text, url: link }); return; }
      catch (err) { if (err && err.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text + '\n' + link); toast('Link copied'); }
    catch { prompt('Copy this link', link); }
  });

  let toastT;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => (t.hidden = true), 1800);
  }

  // Open a deal from any list.
  document.addEventListener('click', (e) => {
    const c = e.target.closest('.card[data-id], .ticket[data-id], .dest-row[data-id]');
    if (!c) return;
    const d = findDeal(c.dataset.id, !!c.dataset.snap);
    if (d) openDetail(d);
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
  function openSettings() {
    lastFocus = document.activeElement;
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
    if ($('#detail').hidden) document.body.classList.remove('locked');
    lastFocus?.focus?.({ preventScroll: true });
  }
  function settingsChanged() {
    saveSettings();
    renderSettings();
    refreshList();
    if (state.tab === 'explore') renderExplore();
  }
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
    else if (!$('#detail').hidden) closeDetail();
  });
  // Simple focus trap for open dialogs.
  document.addEventListener('focusin', (e) => {
    const open = !$('#settings').hidden ? $('#settings') : !$('#detail').hidden ? $('#detail') : null;
    if (open && !open.contains(e.target)) $('button, a', open)?.focus();
  });

  // ---------- Tabs ----------
  function setTab(tab) {
    state.tab = tab;
    $$('.tabbar button').forEach((b) => (b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
    $$('.view').forEach((v) => (v.hidden = v.id !== 'view-' + tab));
    if (tab === 'explore') renderExplore();
    if (tab === 'saved') renderSaved();
    if (tab === 'history') { renderHistoryPicker(); loadHistory(); }
    if (tab === 'sources') renderSources();
    window.scrollTo({ top: 0 });
  }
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
    renderSaved();
  }
  // Keep "updated X hours ago" fresh if the tab stays open.
  setInterval(() => state.data && renderHeader(), 60000);
  window.__dd = { state, settings, computeCost, parseWindow, setTab, openSettings };
  load();
})();
