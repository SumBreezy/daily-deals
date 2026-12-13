/* Daily Deals — trip planner (Plan tab), "Anywhere" ranking and the trip builder. Needs app.js + guide.js. */
(() => {
  'use strict';
  const DD = window.DD;
  const { $, $$, esc, safeUrl, num, money, clamp, arr, MONTHS, MONTHS_LONG, REGIONS, state, store, settings, isObj } = DD;
  const L = DD.links;
  const TIERS = ['budget', 'mid', 'upscale'];
  const DAY = 864e5;

  // ======================================================================
  // Price model (CONTRACT2)
  // ======================================================================
  const PF = { 1: 0.85, 2: 1.0, 3: 1.25 };
  const gNow = (slug) => DD._guideResolved[slug] || null;
  const P = (slug) => state.planner[slug] || null;
  function hotelFactor(slug, m) {
    const g = gNow(slug);
    const lvl = g && g.months.length === 12 ? g.months[m - 1].price : num(arr(P(slug)?.mp)[m - 1]);
    return PF[lvl] ?? 1;
  }
  function fareMonths(slug) {
    const g = gNow(slug);
    if (g && (g.flights.cheapest_months.length || g.flights.priciest_months.length)) return { fc: g.flights.cheapest_months, fp: g.flights.priciest_months };
    const p = P(slug);
    return { fc: arr(p?.fc), fp: arr(p?.fp) };
  }
  function thanksgiving(y) { const d = new Date(y, 10, 1, 12); const off = (4 - d.getDay() + 7) % 7; return new Date(y, 10, 1 + off + 21, 12); }
  function holidayHit(dep, ret) {
    const a = DD.parseYmd(dep), b = DD.parseYmd(ret);
    if (!a || !b) return null;
    for (let y = a.getFullYear() - 1; y <= b.getFullYear(); y++) {
      const tg = thanksgiving(y);
      const wins = [
        ['Thanksgiving week', new Date(tg.getTime() - 4 * DAY), new Date(tg.getTime() + 3 * DAY)],
        ['the holidays', new Date(y, 11, 20, 0), new Date(y + 1, 0, 3, 23)],
        ['spring break', new Date(y, 2, 10, 0), new Date(y, 3, 5, 23)],
      ];
      for (const [name, s, e] of wins) if (a <= e && b >= s) return name;
    }
    return null;
  }
  function typicalFlight(slug, dep, ret) {
    const base = num(state.dests[slug]?.typical_rt_from_chicago_usd);
    if (base == null) return null;
    const m = DD.parseYmd(dep).getMonth() + 1;
    const { fc, fp } = fareMonths(slug);
    const mf = fc.includes(m) ? 0.8 : fp.includes(m) ? 1.3 : 1;
    const hol = holidayHit(dep, ret);
    const why = [mf === 0.8 ? 'a cheap month to fly' : mf === 1.3 ? 'a pricey month to fly' : null, hol ? `touches ${hol}` : null].filter(Boolean);
    return { pp: base * mf * (hol ? 1.15 : 1), base, why };
  }
  const dealFlightTypes = /^(flight|error_fare)$/;
  function originOk(d, from) {
    if (!d.origin_iata.length) return d.type === 'package' && !!d.from_home;
    return d.origin_iata.some((o) => from.includes(String(o).toUpperCase()));
  }
  function dealsFor(slug, from, depM, withPackages) {
    return state.data.deals.filter((d) => d.dest_slug === slug && num(d.price_usd) != null
      && (dealFlightTypes.test(d.type) || (withPackages && d.type === 'package')) && originOk(d, from))
      .map((d) => ({ d, covers: DD.parseWindow(d.travel_window).includes(depM), pp: d.price_usd * (d.price_is_roundtrip === false ? 2 : 1) }));
  }
  function fareFor(slug, dep) {
    const f = state.fares[slug];
    const ym = dep.slice(0, 7);
    const x = isObj(f) && isObj(f[ym]) ? f[ym] : null;
    return x && num(x.price) != null ? x : null;
  }
  function comfort(hi) {
    if (hi == null) return 0;
    if (hi >= 72 && hi <= 86) return 1;
    if ((hi >= 65 && hi < 72) || (hi > 86 && hi <= 90)) return 0.5;
    if (hi >= 55 && hi < 65) return 0;
    return hi < 55 ? -0.7 : -0.5;
  }
  function season(slug, m) {
    const dest = state.dests[slug] || {};
    const g = gNow(slug), p = P(slug);
    const gm = g && g.months.length === 12 ? g.months[m - 1] : null;
    const hi = gm ? gm.hi : num(arr(p?.hi)[m - 1]);
    const rain = gm ? gm.rain : num(arr(p?.rain)[m - 1]);
    const crowds = gm ? gm.crowds : num(arr(p?.mc)[m - 1]);
    const best = arr(dest.best_months).includes(m), avoid = arr(dest.avoid_months).includes(m);
    const score = (best ? 2 : 0) - (avoid ? 2.5 : 0) + comfort(hi) - (rain != null ? rain / 12 : 0) - (crowds ? (crowds - 1) * 0.25 : 0);
    const verdict = best ? 'great' : avoid ? 'off' : 'fine';
    const label = { great: 'Great time', fine: 'Fine', off: 'Off-season' }[verdict];
    const bits = [hi != null ? `highs ${Math.round(hi)}°F` : null, rain != null ? `${rain} rain day${rain === 1 ? '' : 's'}` : null, crowds === 3 ? 'busy' : crowds === 1 ? 'quiet' : null].filter(Boolean);
    const why = bits.length ? bits.join(', ') : best ? `one of the best months` : avoid ? 'usually skipped' : 'shoulder month';
    return { verdict, label, why, score, hi, rain };
  }
  function nightsBetween(a, b) { const x = DD.parseYmd(a), y = DD.parseYmd(b); return x && y ? Math.round((y - x) / DAY) : 0; }
  const addDays = (s, n) => DD.ymd(new Date(DD.parseYmd(s).getTime() + n * DAY));
  // Resolve a search to concrete dates (flexible month → a representative week in that month).
  function tripDates(s) {
    if (s.flex) {
      const [y, mo] = (s.month || '').split('-').map(Number);
      let dep = new Date(y, mo - 1, 10, 12);
      const soon = new Date(Date.now() + 14 * DAY);
      if (!(dep > soon)) dep = new Date(Math.max(dep.getTime(), soon.getTime()));
      if (dep.getMonth() !== mo - 1) dep = new Date(y, mo - 1, 10, 12);
      const n = clamp(s.nights || 5, 1, 21);
      const d = DD.ymd(dep);
      return { dep: d, ret: addDays(d, n), nights: n };
    }
    const n = Math.max(1, nightsBetween(s.depart, s.ret));
    return { dep: s.depart, ret: s.ret, nights: n };
  }
  function estimate(slug, s) {
    const dest = state.dests[slug];
    if (!dest) return null;
    const { dep, ret, nights } = tripDates(s);
    const m = DD.parseYmd(dep).getMonth() + 1;
    const t = s.travelers, rooms = Math.ceil(t / 2), tier = s.tier;
    const p = P(slug);
    // Flight: (a) current deal covering the month, (b) cached fare, (c) typical estimate.
    const ds = dealsFor(slug, s.from, m, false);
    const cov = ds.filter((x) => x.covers).sort((a, b) => a.pp - b.pp)[0];
    let flight;
    if (cov) flight = { pp: cov.pp, kind: 'deal', deal: cov.d };
    else {
      const fare = fareFor(slug, dep);
      if (fare) flight = { pp: fare.price, kind: 'fare' };
      else { const tf = typicalFlight(slug, dep, ret); flight = tf ? { pp: tf.pp, kind: 'est' } : null; }
    }
    if (!flight) return null;
    const hRate = num(dest.hotel_per_night_usd?.[tier]);
    const hotelNightly = hRate != null ? hRate * hotelFactor(slug, m) : null;
    const hotel = hotelNightly != null ? hotelNightly * nights * rooms : 0;
    const food = (num(dest.food_per_day_usd?.[tier]) || 0) * nights * t;
    const local = (num(dest.local_transport_per_day_usd) || 0) * nights * t;
    const act = (num(dest.activities_per_day_usd) || 0) * nights * t;
    const carNeeded = p && (p.car === 'recommended' || p.car === 'essential') && num(p.car_day) != null;
    const car = carNeeded ? p.car_day * nights : 0;
    const xfer = !carNeeded && p && num(p.xfer) != null ? p.xfer * 2 : 0;
    const flights = flight.pp * t;
    const total = flights + hotel + food + local + act + car + xfer;
    return {
      slug, total, pp: total / t, flight, flights, hotelNightly, hotel, food, local, act, car, xfer, nights, dep, ret,
      season: season(slug, m), nonstop: arr(p?.nonstop).filter((a) => s.from.includes(a)), anyDeal: ds.sort((a, b) => a.pp - b.pp)[0] || null,
    };
  }
  function defaultSearch(over = {}) {
    const dep = DD.ymd(new Date(Date.now() + 42 * DAY));
    const nights = over.nights || settings.nights || 5;
    const nm = new Date(Date.now() + 42 * DAY);
    return Object.assign({
      airports: settings.airports.slice(), from: settings.airports.slice(),
      where: { k: 'any', v: '' }, depart: dep, ret: addDays(dep, nights), flex: false,
      month: `${nm.getFullYear()}-${String(nm.getMonth() + 1).padStart(2, '0')}`, nights,
      travelers: settings.travelers, bmin: null, bmax: null, tier: settings.tier, sort: 'value',
    }, over, over.nights ? { ret: addDays(dep, over.nights) } : {});
  }
  DD.model = { hotelFactor, season, estimate, defaultSearch, tripDates, typicalFlight, holidayHit, dealsFor };

  // ======================================================================
  // Plan tab
  // ======================================================================
  const plan = DD.plan = { search: null, results: [], shown: 0 };
  function loadSearch() {
    const s = store.get('plan', null);
    const d = defaultSearch();
    if (!isObj(s)) return d;
    const out = Object.assign({}, d, s);
    out.airports = arr(out.airports).filter((a) => /^[A-Z]{3}$/.test(a));
    if (!out.airports.length) out.airports = d.airports;
    out.from = arr(out.from).filter((a) => out.airports.includes(a));
    if (!out.from.length) out.from = out.airports.slice();
    if (!isObj(out.where) || !['any', 'region', 'dest'].includes(out.where.k)) out.where = { k: 'any', v: '' };
    if (out.where.k === 'dest' && !state.dests[out.where.v]) out.where = { k: 'any', v: '' };
    const today = DD.ymd(new Date());
    // Stale dates roll forward to the defaults.
    if (!DD.parseYmd(out.depart) || out.depart < today) { out.depart = d.depart; out.ret = d.ret; }
    if (!DD.parseYmd(out.ret) || out.ret <= out.depart) out.ret = addDays(out.depart, out.nights || 5);
    if (!/^\d{4}-\d{2}$/.test(out.month || '') || out.month < today.slice(0, 7)) out.month = d.month;
    out.travelers = clamp(+out.travelers || 2, 1, 6);
    out.nights = clamp(+out.nights || 5, 1, 21);
    if (!TIERS.includes(out.tier)) out.tier = 'mid';
    out.bmin = num(out.bmin); out.bmax = num(out.bmax);
    return out;
  }
  const saveSearch = () => store.set('plan', plan.search);

  const BUDGETS = [['any', 'Any', null, null], ['u15', 'Under $1,500', null, 1500], ['15-30', '$1,500–3,000', 1500, 3000], ['30-50', '$3,000–5,000', 3000, 5000], ['50', '$5,000+', 5000, null]];
  function whereLabel(w) {
    if (w.k === 'any') return 'Anywhere';
    if (w.k === 'region') return `Anywhere in ${w.v === 'USA' ? 'the USA' : w.v === 'Caribbean' ? 'the Caribbean' : w.v}`;
    const d = state.dests[w.v];
    return d ? `${d.city}, ${d.country}` : 'Anywhere';
  }
  function monthOptions(sel) {
    const now = new Date();
    let html = '';
    for (let i = 0; i < 13; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
      const v = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      html += `<option value="${v}"${v === sel ? ' selected' : ''}>${MONTHS_LONG[d.getMonth()]} ${d.getFullYear()}</option>`;
    }
    return html;
  }
  function renderPlan() {
    if (!state.ready) return;
    if (!plan.search) plan.search = loadSearch();
    if ($('#planForm')) { syncForm(); return; }
    const s = plan.search;
    const today = DD.ymd(new Date());
    $('#planRoot').innerHTML = `
    <form class="plan-form" id="planForm" novalidate>
      <div class="pf-block">
        <span class="pf-label" id="fromLbl">From</span>
        <div class="airports-pick" role="group" aria-labelledby="fromLbl" id="fromChips"></div>
      </div>
      <div class="pf-block pf-where">
        <label class="pf-label" for="whereInput">Where</label>
        <div class="combo">
          <input id="whereInput" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="whereList" autocomplete="off" enterkeyhint="search" placeholder="Anywhere, a region, or a city">
          <button type="button" class="combo-clear" id="whereClear" aria-label="Clear, search anywhere">×</button>
          <ul class="combo-list" id="whereList" role="listbox" hidden></ul>
        </div>
      </div>
      <div class="pf-block">
        <div class="pf-dates" id="fixedDates">
          <label class="pf-field"><span>Depart</span><input type="date" id="depIn" min="${today}"></label>
          <label class="pf-field"><span>Return</span><input type="date" id="retIn" min="${today}"></label>
        </div>
        <div class="pf-dates" id="flexDates" hidden>
          <label class="pf-field"><span>Month</span><select id="monthIn"></select></label>
          <div class="pf-field"><span id="nightsLbl">Nights</span><div id="nightsStep"></div></div>
        </div>
        <div class="pf-sub">
          <label class="check"><input type="checkbox" id="flexIn"><span>Flexible: whole month</span></label>
          <span class="pf-nights" id="nightsNote" aria-live="polite"></span>
        </div>
      </div>
      <div class="pf-row2">
        <div class="pf-field"><span>Travelers</span><div id="travStep"></div></div>
        <div class="pf-field"><span id="tierLbl">Trip style</span><div class="seg" role="radiogroup" aria-labelledby="tierLbl" id="planTier"></div></div>
      </div>
      <div class="pf-block">
        <span class="pf-label" id="budgetLbl">Total budget for everyone</span>
        <div class="chips chips-wrap" role="group" aria-labelledby="budgetLbl" id="budgetChips"></div>
        <div class="pf-dates">
          <label class="pf-field"><span>Min $</span><input type="number" inputmode="numeric" id="bminIn" min="0" step="100" placeholder="No minimum"></label>
          <label class="pf-field"><span>Max $</span><input type="number" inputmode="numeric" id="bmaxIn" min="0" step="100" placeholder="No limit"></label>
        </div>
      </div>
      <button class="primary-cta" type="submit" id="planGo">Find trips</button>
    </form>`;
    syncForm();
    bindForm();
    if (plan.results.length) renderResults();
  }
  DD.renderPlan = renderPlan;
  function syncForm() {
    const s = plan.search;
    $('#fromChips').innerHTML = s.airports.map((a) => `<button type="button" class="ap-chip" data-ap="${esc(a)}" aria-pressed="${s.from.includes(a)}">${esc(a)}</button>`).join('')
      + `<span class="ap-add"><label class="sr" for="apAdd">Add airport</label><input id="apAdd" maxlength="3" placeholder="+ add" autocapitalize="characters" autocomplete="off"></span>`;
    $('#whereInput').value = s.where.k === 'any' ? '' : whereLabel(s.where);
    $('#whereClear').hidden = s.where.k === 'any';
    $('#depIn').value = s.depart;
    $('#retIn').value = s.ret;
    $('#retIn').min = addDays(s.depart, 1);
    $('#flexIn').checked = !!s.flex;
    $('#fixedDates').hidden = !!s.flex;
    $('#flexDates').hidden = !s.flex;
    $('#monthIn').innerHTML = monthOptions(s.month);
    $('#nightsStep').innerHTML = DD.stepperHTML('pnights', s.nights, 1, 21, 'Nights');
    $('#travStep').innerHTML = DD.stepperHTML('ptrav', s.travelers, 1, 6, 'Travelers');
    $('#planTier').innerHTML = DD.segHTML('ptier', s.tier, [['budget', 'Budget'], ['mid', 'Mid'], ['upscale', 'Upscale']]);
    const bk = BUDGETS.find(([, , a, b]) => a === s.bmin && b === s.bmax);
    $('#budgetChips').innerHTML = BUDGETS.map(([k, l]) => `<button type="button" class="chip" data-budget="${k}" aria-pressed="${bk ? bk[0] === k : false}">${esc(l)}</button>`).join('');
    $('#bminIn').value = s.bmin ?? '';
    $('#bmaxIn').value = s.bmax ?? '';
    const n = tripDates(s).nights;
    $('#nightsNote').textContent = s.flex ? '' : `${n} night${n === 1 ? '' : 's'}`;
    $('#planGo').textContent = s.where.k === 'dest' ? `Build my ${state.dests[s.where.v]?.city || ''} trip` : 'Find trips';
  }
  function bindForm() {
    const f = $('#planForm');
    const s = () => plan.search;
    f.addEventListener('submit', (e) => { e.preventDefault(); runSearch(); });
    f.addEventListener('click', (e) => {
      const ap = e.target.closest('[data-ap]');
      if (ap) {
        const a = ap.dataset.ap, from = s().from;
        if (from.includes(a)) { if (from.length > 1) s().from = from.filter((x) => x !== a); else DD.toast('Keep at least one airport'); }
        else s().from = s().airports.filter((x) => x === a || from.includes(x));
        saveSearch(); syncForm(); return;
      }
      const st = e.target.closest('[data-step]');
      if (st) {
        const k = st.dataset.step, dlt = +st.dataset.d;
        if (k === 'ptrav') s().travelers = clamp(s().travelers + dlt, 1, 6);
        if (k === 'pnights') s().nights = clamp(s().nights + dlt, 1, 21);
        saveSearch(); syncForm(); return;
      }
      const sg = e.target.closest('[data-seg="ptier"]');
      if (sg) { s().tier = sg.dataset.v; saveSearch(); syncForm(); return; }
      const b = e.target.closest('[data-budget]');
      if (b) {
        const row = BUDGETS.find(([k]) => k === b.dataset.budget);
        s().bmin = row[2]; s().bmax = row[3];
        saveSearch(); syncForm(); return;
      }
      if (e.target.closest('#whereClear')) { s().where = { k: 'any', v: '' }; saveSearch(); syncForm(); $('#whereInput').focus(); }
    });
    $('#apAdd').addEventListener('keydown', onApAdd);
    f.addEventListener('change', (e) => {
      const t = e.target;
      if (t.id === 'depIn' && DD.parseYmd(t.value)) {
        const n = Math.max(1, nightsBetween(s().depart, s().ret));
        s().depart = t.value;
        s().ret = addDays(t.value, n);
      }
      if (t.id === 'retIn' && DD.parseYmd(t.value)) {
        s().ret = t.value > s().depart ? t.value : addDays(s().depart, 1);
      }
      if (t.id === 'flexIn') s().flex = t.checked;
      if (t.id === 'monthIn') s().month = t.value;
      if (t.id === 'bminIn' || t.id === 'bmaxIn') {
        const v = t.value.trim() === '' ? null : Math.max(0, Math.round(+t.value));
        s()[t.id === 'bminIn' ? 'bmin' : 'bmax'] = Number.isFinite(v) ? v : null;
      }
      if (t.id === 'apAdd') return;
      saveSearch(); syncForm();
    });
    // Type-ahead
    const inp = $('#whereInput');
    inp.addEventListener('input', () => openCombo(inp.value));
    inp.addEventListener('focus', () => { inp.select(); openCombo(''); });
    inp.addEventListener('keydown', comboKey);
    inp.addEventListener('blur', () => setTimeout(closeCombo, 150));
    $('#whereList').addEventListener('mousedown', (e) => e.preventDefault());
    $('#whereList').addEventListener('click', (e) => {
      const o = e.target.closest('[data-w]');
      if (o) pickWhere(o.dataset.w);
    });
  }
  function onApAdd(e) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const v = e.target.value.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(v)) { DD.toast('Use a 3-letter airport code'); return; }
    const s = plan.search;
    if (!s.airports.includes(v)) s.airports.push(v);
    if (!s.from.includes(v)) s.from.push(v);
    saveSearch(); syncForm();
    $('#apAdd').focus();
  }
  let comboItems = [];
  let comboIdx = -1;
  function openCombo(q) {
    q = q.trim().toLowerCase();
    const items = [];
    const regLabel = (r) => `Anywhere in ${r === 'USA' ? 'the USA' : r === 'Caribbean' ? 'the Caribbean' : r}`;
    if (!q || 'anywhere'.startsWith(q)) items.push({ w: 'any:', label: 'Anywhere', sub: `All ${Object.keys(state.dests).length} destinations, ranked by all-in cost` });
    REGIONS.forEach((r) => {
      if (!q || r.toLowerCase().includes(q) || regLabel(r).toLowerCase().includes(q)) {
        const n = Object.values(state.dests).filter((d) => d.region === r).length;
        if (n) items.push({ w: 'region:' + r, label: regLabel(r), sub: `${n} destinations` });
      }
    });
    if (q) {
      const hits = Object.keys(state.dests).map((slug) => {
        const d = state.dests[slug];
        const city = String(d.city || '').toLowerCase();
        const score = city.startsWith(q) ? 0 : city.includes(q) ? 1 : String(d.country || '').toLowerCase().startsWith(q) ? 2 : DD.destSearchHay(slug).includes(q) ? 3 : 9;
        return { slug, d, score };
      }).filter((x) => x.score < 9).sort((a, b) => a.score - b.score || String(a.d.city).localeCompare(String(b.d.city))).slice(0, 12);
      hits.forEach(({ slug, d }) => items.push({ w: 'dest:' + slug, label: `${d.city}`, sub: `${d.country}, ${d.region}`, flag: d.emoji }));
    }
    comboItems = items;
    comboIdx = -1;
    const list = $('#whereList');
    list.innerHTML = items.length ? items.map((it, i) => `<li role="option" id="wopt${i}" data-w="${esc(it.w)}" aria-selected="false"><span class="co-flag" aria-hidden="true">${esc(it.flag || (it.w.startsWith('dest') ? '📍' : '🧭'))}</span><span>${esc(it.label)}<small>${esc(it.sub)}</small></span></li>`).join('')
      : '<li class="co-none" role="option" aria-disabled="true">No match. Try a city, country or region.</li>';
    list.hidden = false;
    $('#whereInput').setAttribute('aria-expanded', 'true');
  }
  function closeCombo() {
    const list = $('#whereList');
    if (!list) return;
    list.hidden = true;
    $('#whereInput').setAttribute('aria-expanded', 'false');
    $('#whereInput').removeAttribute('aria-activedescendant');
    // Typed text that wasn't picked: restore the current choice.
    if (document.activeElement !== $('#whereInput')) $('#whereInput').value = plan.search.where.k === 'any' ? '' : whereLabel(plan.search.where);
  }
  function comboKey(e) {
    const list = $('#whereList');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (list.hidden) openCombo(e.target.value);
      if (!comboItems.length) return;
      comboIdx = (comboIdx + (e.key === 'ArrowDown' ? 1 : -1) + comboItems.length) % comboItems.length;
      $$('[role="option"]', list).forEach((o, i) => o.setAttribute('aria-selected', i === comboIdx));
      e.target.setAttribute('aria-activedescendant', 'wopt' + comboIdx);
      $('#wopt' + comboIdx)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      if (!list.hidden && comboItems.length) {
        e.preventDefault();
        pickWhere(comboItems[comboIdx >= 0 ? comboIdx : 0].w);
      }
    } else if (e.key === 'Escape') {
      if (!list.hidden) { e.stopPropagation(); closeCombo(); }
    }
  }
  function pickWhere(w) {
    const [k, ...rest] = w.split(':');
    plan.search.where = { k, v: rest.join(':') };
    saveSearch();
    $('#whereList').hidden = true;
    $('#whereInput').setAttribute('aria-expanded', 'false');
    $('#whereInput').blur();
    syncForm();
  }

  // ---------- Results ----------
  function runSearch() {
    const s = plan.search;
    if (!s.flex && !(s.ret > s.depart)) { DD.toast('Return has to be after departure'); return; }
    if (s.bmin != null && s.bmax != null && s.bmin > s.bmax) { const t = s.bmin; s.bmin = s.bmax; s.bmax = t; syncForm(); }
    saveSearch();
    if (s.where.k === 'dest') { DD.push('trip', s.where.v); return; }
    const slugs = Object.keys(state.dests).filter((slug) => s.where.k === 'any' || state.dests[slug].region === s.where.v);
    const all = slugs.map((slug) => estimate(slug, s)).filter(Boolean);
    const fits = all.filter((r) => (s.bmin == null || r.total >= s.bmin) && (s.bmax == null || r.total <= s.bmax));
    plan.all = all;
    plan.results = fits;
    plan.near = fits.length < 5 && s.bmax != null ? all.filter((r) => r.total > s.bmax).sort((a, b) => a.total - b.total).slice(0, 5) : [];
    sortResults();
    renderResults();
    $('#planResults').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
  function valueScore(r) {
    const sm = { great: 0.85, fine: 1, off: 1.25 }[r.season.verdict];
    return r.total * sm * (r.flight.kind === 'deal' ? 0.9 : 1);
  }
  function sortResults() {
    const by = {
      value: (a, b) => valueScore(a) - valueScore(b),
      cheap: (a, b) => a.total - b.total,
      weather: (a, b) => b.season.score - a.season.score || a.total - b.total,
    }[plan.search.sort] || ((a, b) => valueScore(a) - valueScore(b));
    plan.results.sort(by);
  }
  const KIND = {
    deal: ['k-deal', 'Real deal'],
    fare: ['k-fare', 'Cached fare'],
    est: ['k-est', 'Typical'],
  };
  function resultCardHTML(r) {
    const d = state.dests[r.slug];
    const s = plan.search;
    const [kc, kl] = KIND[r.flight.kind];
    return `<button class="rcard" data-trip="${esc(r.slug)}">
      <span class="rc-head">
        <span class="rc-place"><span class="rc-city"><span class="flag" aria-hidden="true">${esc(d.emoji || '')}</span>${esc(d.city)}</span><span class="rc-country">${esc(d.country)}</span></span>
        <span class="rc-total"><b>${esc(money(r.total))}</b><small>${esc(money(r.pp))} each</small></span>
      </span>
      <span class="rc-badges">
        <span class="season s-${r.season.verdict}">${esc(r.season.label)}</span>
        ${r.nonstop.length ? `<span class="nonstop">Nonstop ${esc(r.nonstop.join('/'))}</span>` : ''}
        ${r.anyDeal ? `<span class="badge-save">Deal today ${esc(money(r.anyDeal.pp))}</span>` : ''}
      </span>
      <span class="rc-split">
        <span>Flights <b>${esc(money(r.flight.pp))}</b> pp <i class="kind ${kc}">${kl}</i></span>
        <span>Hotel <b>${esc(money(r.hotelNightly))}</b>/night <i class="kind k-est">${esc(s.tier)}</i></span>
        ${r.car ? `<span>Car <b>${esc(money(r.car))}</b></span>` : ''}
      </span>
      <span class="rc-why">${esc(r.season.why)}</span>
    </button>`;
  }
  function renderResults() {
    const s = plan.search;
    const { dep, ret, nights } = tripDates(s);
    const el = $('#planResults');
    const range = s.bmin != null && s.bmax != null ? `${money(s.bmin)}–${money(s.bmax).slice(1)}` : s.bmax != null ? `under ${money(s.bmax)}` : s.bmin != null ? `over ${money(s.bmin)}` : null;
    const where = whereLabel(s.where);
    const head = `<div class="res-head">
      <h3>${esc(where)}</h3>
      <p>${esc(DD.shortDate(dep))}–${esc(DD.shortDate(ret))}${s.flex ? ' (sample week)' : ''}, ${nights} night${nights > 1 ? 's' : ''}, ${s.travelers} traveler${s.travelers > 1 ? 's' : ''}, ${esc(s.tier)} style, from ${esc(s.from.join('/'))}.</p>
      <p class="honest">Prices are typical estimates; tap any button to see today's live price for your dates.</p>
      <div class="seg seg-wide" role="radiogroup" aria-label="Sort results">${DD.segHTML('rsort', s.sort, [['value', 'Best value'], ['cheap', 'Cheapest'], ['weather', 'Best weather']])}</div>
      <p class="result-line"><span>${plan.results.length} of ${plan.all.length} place${plan.all.length === 1 ? '' : 's'}${range ? ` fit ${esc(range)}` : ''}</span></p>
    </div>`;
    if (!plan.results.length) {
      el.innerHTML = head + `<div class="empty"><h3>Nothing fits that budget</h3><p>${plan.near.length ? 'These come closest. Raise the max, cut a night or switch to the budget style.' : 'Try a wider budget, fewer nights or a different region.'}</p></div>`
        + (plan.near.length ? `<div class="rlist">${plan.near.map(resultCardHTML).join('')}</div>` : '');
      return;
    }
    el.innerHTML = head + '<div class="rlist" id="rlist"></div><div id="rmore"></div>'
      + (plan.near.length ? `<h3 class="sub-head">Just over your budget</h3><div class="rlist">${plan.near.map(resultCardHTML).join('')}</div>` : '');
    plan.shown = 0;
    moreResults();
  }
  function moreResults() {
    const list = $('#rlist');
    if (!list) return;
    const slice = plan.results.slice(plan.shown, plan.shown + 15);
    list.insertAdjacentHTML('beforeend', slice.map(resultCardHTML).join(''));
    plan.shown += slice.length;
    $('#rmore').innerHTML = plan.shown < plan.results.length ? `<button class="more-btn" id="rmoreBtn">Show ${Math.min(15, plan.results.length - plan.shown)} more of ${plan.results.length - plan.shown}</button>` : '';
  }
  $('#planResults').addEventListener('click', (e) => {
    const sg = e.target.closest('[data-seg="rsort"]');
    if (sg) { plan.search.sort = sg.dataset.v; saveSearch(); sortResults(); renderResults(); return; }
    if (e.target.closest('#rmoreBtn')) { moreResults(); return; }
    const c = e.target.closest('[data-trip]');
    if (c) DD.push('trip', c.dataset.trip);
  });
  const rio = new IntersectionObserver((en) => { if (en.some((x) => x.isIntersecting) && state.tab === 'plan' && $('#rmoreBtn')) moreResults(); }, { rootMargin: '600px 0px' });
  rio.observe($('#rmoreSentinel') || (() => { const d = document.createElement('div'); d.id = 'rmoreSentinel'; $('#view-plan').appendChild(d); return d; })());

  // ======================================================================
  // Trip builder
  // ======================================================================
  let T = null;
  const CAR_ORDER = ['economy', 'compact', 'midsize', 'fullsize', 'suv', 'minivan', 'jeep', '4x4'];
  const CAR_NAME = (k) => ({ suv: 'SUV', '4x4': '4x4' }[k] || k[0].toUpperCase() + k.slice(1));

  function parseTripId(id) {
    const [slug, extra] = String(id).split('|');
    const o = { slug };
    if (extra && extra.startsWith('d=')) o.deal = extra.slice(2);
    if (extra && extra.startsWith('s=')) o.saved = extra.slice(2);
    return o;
  }
  function searchForDeal(deal) {
    const base = loadSearchSafe();
    const nights = num(deal.nights) || num(deal.breakdown?.nights) || settings.nights;
    const wd = DD.windowDates(deal.travel_window, nights);
    let dep, ret;
    if (wd) { dep = wd.dep; ret = wd.ret; } else {
      const ms = DD.parseWindow(deal.travel_window);
      const now = new Date();
      const soon = new Date(Date.now() + 21 * DAY);
      if (ms.length) {
        // First window month that's still ahead; the 10th of it (or 3 weeks out if that's sooner than allowed).
        let best = null;
        for (let i = 0; i < 13 && !best; i++) {
          const d = new Date(now.getFullYear(), now.getMonth() + i, 10, 12);
          if (ms.includes(d.getMonth() + 1)) best = d < soon ? (soon.getMonth() === d.getMonth() ? soon : null) : d;
        }
        dep = DD.ymd(best || new Date(Date.now() + 42 * DAY));
      } else dep = base.depart;
      ret = addDays(dep, nights);
    }
    const from = deal.origin_iata.map((o) => String(o).toUpperCase()).filter((o) => /^[A-Z]{3}$/.test(o));
    const airports = [...new Set([...from, ...base.airports])];
    return Object.assign({}, base, { depart: dep, ret, flex: false, from: from.length ? from : base.from, airports });
  }
  function loadSearchSafe() { if (!plan.search) plan.search = loadSearch(); return plan.search; }

  function renderTrip(id) {
    const o = parseTripId(id);
    const dest = state.dests[o.slug];
    const body = $('#tripBody');
    $('#totalbar').innerHTML = '';
    if (!dest) { T = null; body.innerHTML = '<div class="empty" style="margin-top:40px"><h3>Destination not found</h3><p>Pick another place in Plan.</p></div>'; return; }
    let search, sel = null, savedId = null, dealId = null;
    const savedTrip = o.saved ? DD.savedTrips()[o.saved] : null;
    if (savedTrip && isObj(savedTrip.search)) {
      search = Object.assign(loadSearchSafe() && {}, plan.search, savedTrip.search);
      sel = isObj(savedTrip.sel) ? Object.assign({}, savedTrip.sel) : null;
      savedId = savedTrip.id;
    } else if (o.deal) {
      const deal = DD.findDeal(o.deal);
      search = deal ? searchForDeal(deal) : Object.assign({}, loadSearchSafe());
      dealId = deal ? deal.id : null;
    } else search = Object.assign({}, loadSearchSafe());
    const { dep, ret, nights } = tripDates(search);
    T = {
      slug: o.slug, dest, guide: undefined, savedId, dealId,
      s: { from: arr(search.from).slice(), airports: arr(search.airports).slice(), depart: dep, ret, nights, travelers: search.travelers, tier: search.tier, bmin: search.bmin, bmax: search.bmax },
      sel, hotelTier: '',
    };
    $('#tripSave').textContent = savedId ? 'Update trip' : 'Save trip';
    $('#tripSave').setAttribute('aria-pressed', 'false');
    body.innerHTML = tripHeadHTML() + '<div class="skeleton" style="margin-top:16px"></div><div class="skeleton" style="margin-top:12px"></div>';
    const token = T;
    DD.loadGuideTracked(o.slug).then((g) => {
      if (T !== token) return;
      T.guide = g;
      buildAll(!T.sel);
    });
  }
  let tripKey = null;

  function buildAll(applyDefault) {
    T.opts = buildOptions();
    if (applyDefault) applyPreset('balanced', true);
    else fixSel();
    renderTripBody();
  }
  // ---------- Options ----------
  function buildOptions() {
    const { slug, dest, guide: g, s } = T;
    const t = s.travelers, rooms = Math.ceil(t / 2), nights = s.nights;
    const m = DD.parseYmd(s.depart).getMonth() + 1;
    const to = arr(dest.iata)[0] || '';
    const fl = (o) => ({ g: L.gflights(o, to || dest.city, s.depart, s.ret), k: to ? L.kayak(o, to, s.depart, s.ret, t) : null, sk: to ? L.skyscanner(o, to, s.depart, s.ret, t) : null });
    const flights = [];
    // (a) current deals
    const ds = dealsFor(slug, s.from, m, true).sort((a, b) => (b.covers - a.covers) || a.pp - b.pp);
    if (T.dealId && !ds.some((x) => x.d.id === T.dealId)) {
      const d = DD.findDeal(T.dealId);
      if (d && num(d.price_usd) != null && d.dest_slug === slug && /^(flight|error_fare|package)$/.test(d.type)) ds.unshift({ d, covers: DD.parseWindow(d.travel_window).includes(m), pp: d.price_usd * (d.price_is_roundtrip === false ? 2 : 1) });
    }
    ds.slice(0, 5).forEach(({ d, covers, pp }) => {
      const o = d.origin_iata[0] ? String(d.origin_iata[0]).toUpperCase() : (s.from[0] || 'ORD');
      const pkg = d.type === 'package';
      flights.push({
        id: 'deal:' + d.id, kind: 'deal', pp, pkg, nonstop: d.tags.some((x) => /nonstop/i.test(x)), dealId: d.id, url: safeUrl(d.url),
        title: pkg ? `Package from ${d.origin_iata.join('/') || 'home'}, flight + hotel` : `${d.origin_iata.join('/') || o} to ${d.dest_iata || to}${d.price_is_roundtrip === false ? ', one-way fare × 2' : ''}`,
        sub: [d.source, d.travel_window ? `travel ${d.travel_window}` : null].filter(Boolean).join(', '),
        warn: covers ? null : d.travel_window ? `This deal is for ${d.travel_window}; it may not work for your dates.` : 'The deal lists no travel dates; check yours.',
        links: fl(o),
      });
    });
    // (b) cached fare
    const fare = fareFor(slug, s.depart);
    if (fare) {
      const o = /^[A-Z]{3}$/.test(fare.origin || '') ? fare.origin : (s.from[0] || 'ORD');
      flights.push({ id: 'fare', kind: 'fare', pp: fare.price, title: `${o} to ${fare.dest || to}${fare.airline ? `, ${fare.airline}` : ''}`, sub: `${fare.transfers === 0 ? 'Nonstop' : fare.transfers ? fare.transfers + ' stop' + (fare.transfers > 1 ? 's' : '') : ''}${fare.depart ? `, seen for ${DD.shortDate(fare.depart)}${fare.return ? '–' + DD.shortDate(fare.return) : ''}` : ''}. Cached fare, not live.`, nonstop: fare.transfers === 0, links: fl(o) });
    }
    // (c) estimates
    const tf = typicalFlight(slug, s.depart, s.ret);
    if (tf) {
      const nonstopMap = g ? g.flights.nonstop_from : {};
      const nsHours = num(dest.flight_hours_from_chicago);
      const cxHours = g?.flights.typical_duration_h ?? (nsHours != null ? nsHours + 2 : null);
      const why = tf.why.length ? ` (${tf.why.join(', ')})` : '';
      s.from.forEach((a) => {
        const carriers = arr(nonstopMap[a]);
        if (carriers.length) flights.push({ id: 'ns:' + a, kind: 'est', nonstop: true, pp: tf.pp * 1.1, title: `Nonstop from ${a}`, sub: `${carriers.join(', ')}${nsHours ? `, about ${nsHours} h` : ''}`, note: `Typical fare${why}; nonstops usually run a little higher.`, links: fl(a) });
      });
      const chi = s.from.filter((a) => a === 'ORD' || a === 'MDW');
      const cxFrom = [];
      if (chi.length) cxFrom.push(chi.length === 2 ? 'CHI' : chi[0]);
      s.from.filter((a) => a !== 'ORD' && a !== 'MDW' && !arr(nonstopMap[a]).length).forEach((a) => cxFrom.push(a));
      const conns = g ? g.flights.common_connections.slice(0, 3).join(', ') : '';
      cxFrom.forEach((a) => flights.push({
        id: 'cx:' + a, kind: 'est', nonstop: false, pp: tf.pp,
        title: g ? `1 stop from ${a === 'CHI' ? 'Chicago (ORD/MDW)' : a}` : `Typical fare from ${a === 'CHI' ? 'Chicago' : a}`,
        sub: [conns, cxHours ? `about ${cxHours} h total` : null].filter(Boolean).join(', '), note: `Typical fare${why}.`, links: fl(a),
      }));
    }
    // Hotels
    const hf = hotelFactor(slug, m);
    let hotels;
    if (g && g.hotels.length) {
      hotels = g.hotels.map((h, i) => ({ id: 'h:' + i, h, tier: h.tier, nightly: DD.hotelRate(h, hf) }));
    } else {
      hotels = TIERS.filter((tr) => num(dest.hotel_per_night_usd?.[tr]) != null).map((tr) => ({
        id: 'tier:' + tr, tier: tr, nightly: dest.hotel_per_night_usd[tr] * hf,
        h: { name: `Typical ${DD.TIER_LABEL[tr].toLowerCase()} hotel`, area: arr(dest.where_to_stay)[0]?.area || '', tier: tr, style: '', known_for: 'A typical nightly rate for this tier. Use the search buttons below to pick a real hotel.', good_for: [], lo: dest.hotel_per_night_usd[tr], hi: dest.hotel_per_night_usd[tr], generic: true },
      }));
    }
    hotels.sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier) || a.nightly - b.nightly);
    // Planning from a hotel deal: its hotel at the deal price leads the list.
    const hd = T.dealId ? DD.findDeal(T.dealId) : null;
    if (hd && hd.type === 'hotel' && num(hd.price_usd) != null && hd.dest_slug === slug) {
      hotels.unshift({ id: 'dealhotel', tier: 'mid', nightly: hd.price_usd, deal: hd,
        h: { name: hd.hotel_name || 'Hotel from this deal', area: '', tier: 'mid', style: '', known_for: hd.title, good_for: [], lo: hd.price_usd, hi: hd.price_usd, isDeal: true } });
    }
    hotels.forEach((x) => { x.total = x.nightly * nights * rooms; });
    // Cars
    const cars = [{ id: 'none', name: 'No car', perDay: 0, total: 0 }];
    const cp = g ? g.car.per_day_usd : null;
    if (cp && Object.keys(cp).length) Object.keys(cp).sort((a, b) => (CAR_ORDER.indexOf(a) + 99) % 99 - (CAR_ORDER.indexOf(b) + 99) % 99 || cp[a] - cp[b]).forEach((k) => cars.push({ id: k, name: CAR_NAME(k), perDay: cp[k], total: cp[k] * nights }));
    else if (num(P(slug)?.car_day) != null) cars.push({ id: 'economy', name: 'Economy', perDay: P(slug).car_day, total: P(slug).car_day * nights });
    const xfer = g?.airport_transfer_usd ?? num(P(slug)?.xfer);
    return { flights, hotels, cars, hf, xfer, carNeeded: g?.car.needed || P(slug)?.car || null };
  }
  function fixSel() {
    const o = T.opts, sel = T.sel;
    if (!o.flights.some((x) => x.id === sel.flight)) sel.flight = cheapest(o.flights)?.id || null;
    if (!o.hotels.some((x) => x.id === sel.hotel)) sel.hotel = pickHotel(T.s.tier)?.id || null;
    if (!o.cars.some((x) => x.id === sel.car)) sel.car = 'none';
    if (!TIERS.includes(sel.food)) sel.food = T.s.tier;
    ['act', 'local', 'xfers'].forEach((k) => { if (num(sel[k]) == null) sel[k] = 0; });
  }
  const cheapest = (list) => list.slice().sort((a, b) => a.pp - b.pp)[0];
  function pickHotel(tier, mode) {
    const hs = T.opts.hotels.filter((h) => h.id !== 'dealhotel');
    const target = num(T.dest.hotel_per_night_usd?.[tier]);
    let pool = hs.filter((h) => h.tier === tier);
    if (!pool.length) pool = hs;
    if (mode === 'cheapest') return hs.slice().sort((a, b) => a.nightly - b.nightly)[0];
    if (target == null) return pool[0];
    const f = T.opts.hf;
    return pool.slice().sort((a, b) => Math.abs(a.nightly - target * f) - Math.abs(b.nightly - target * f))[0];
  }
  function applyPreset(kind, initial) {
    const o = T.opts, d = T.dest, t = T.s.travelers;
    const sel = T.sel = Object.assign({ bags: false, ins: false, park: false }, initial ? {} : T.sel);
    const fl = o.flights;
    const covering = fl.filter((x) => !(x.kind === 'deal' && x.warn));
    const need = o.carNeeded;
    const carBy = (ids) => ids.map((i) => o.cars.find((c) => c.id === i)).find(Boolean) || o.cars[1] || o.cars[0];
    const actBase = num(d.activities_per_day_usd) || 0;
    const locBase = num(d.local_transport_per_day_usd) || 0;
    const r5 = (v) => Math.round(v / 5) * 5;
    if (kind === 'cheapest') {
      sel.flight = cheapest(covering.length ? covering : fl)?.id || null;
      sel.hotel = pickHotel('budget', 'cheapest')?.id || null;
      sel.car = need === 'essential' && o.cars.length > 1 ? o.cars.slice(1).sort((a, b) => a.perDay - b.perDay)[0].id : 'none';
      sel.food = 'budget'; sel.act = r5(actBase * 0.5); sel.local = locBase;
      sel.bags = false; sel.ins = false; sel.park = false;
    } else if (kind === 'splurge') {
      const ns = fl.filter((x) => x.nonstop && !(x.kind === 'deal' && x.warn) && !x.pkg);
      sel.flight = (cheapest(ns) || cheapest(covering.filter((x) => !x.pkg)) || cheapest(fl))?.id || null;
      sel.hotel = pickHotel('upscale')?.id || null;
      sel.car = need && need !== 'no' && o.cars.length > 1 ? carBy(t >= 4 ? ['suv', 'minivan', 'midsize'] : ['midsize', 'fullsize', 'suv', 'economy']).id : 'none';
      sel.food = 'upscale'; sel.act = r5(actBase * 1.5); sel.local = locBase;
      sel.bags = true; sel.ins = true;
    } else {
      // Balanced: a deal for the deal's own trip; else the cheapest covering option, preferring a nonstop within 15%.
      const pre = T.dealId && initial ? fl.find((x) => x.dealId === T.dealId) : null;
      const cheap = cheapest(covering.length ? covering : fl);
      const ns = cheapest(fl.filter((x) => x.nonstop && !(x.kind === 'deal' && x.warn)));
      sel.flight = (pre || (ns && cheap && ns.pp <= cheap.pp * 1.15 ? ns : cheap))?.id || null;
      sel.hotel = (initial && o.hotels.find((h) => h.id === 'dealhotel')) ? 'dealhotel' : pickHotel(initial ? T.s.tier : 'mid')?.id || null;
      sel.car = (need === 'essential' || need === 'recommended') && o.cars.length > 1 ? carBy(t >= 4 ? ['suv', 'minivan', 'midsize'] : ['economy', 'compact', 'midsize']).id : 'none';
      sel.food = initial ? T.s.tier : 'mid'; sel.act = actBase; sel.local = locBase;
      if (!initial) { sel.bags = false; sel.ins = false; }
    }
    sel.xfers = sel.car !== 'none' || o.xfer == null ? 0 : 2;
    sel.park = !!sel.park;
  }

  // ---------- Totals ----------
  function compute() {
    const { s, opts: o, sel, dest } = T;
    const t = s.travelers, n = s.nights, rooms = Math.ceil(t / 2);
    const f = o.flights.find((x) => x.id === sel.flight);
    const h = o.hotels.find((x) => x.id === sel.hotel);
    const c = o.cars.find((x) => x.id === sel.car) || o.cars[0];
    const lines = [];
    const kindLbl = f ? { deal: 'real deal', fare: 'cached fare', est: 'typical estimate' }[f.kind] : '';
    if (f) lines.push({ key: 'flight', label: f.pkg ? 'Package (flight + hotel)' : 'Flights', how: `${money(f.pp)} × ${t} traveler${t > 1 ? 's' : ''}, ${kindLbl}`, amt: f.pp * t, est: f.kind === 'est' });
    if (f && f.pkg) lines.push({ key: 'hotel', label: 'Hotel', how: 'Included in the package', amt: 0 });
    else if (h) lines.push({ key: 'hotel', label: `Hotel: ${h.h.name}`, how: `${money(h.nightly)}/night × ${n} night${n > 1 ? 's' : ''} × ${rooms} room${rooms > 1 ? 's' : ''}, ${h.h.isDeal ? 'deal price' : 'typical'}`, amt: h.nightly * n * rooms, est: !h.h.isDeal });
    if (c && c.id !== 'none') lines.push({ key: 'car', label: `Car: ${c.name}`, how: `${money(c.perDay)}/day × ${n} days, typical; fuel and parking extra`, amt: c.perDay * n, est: true });
    const food = num(dest.food_per_day_usd?.[sel.food]);
    if (food != null) lines.push({ key: 'food', label: `Food (${sel.food})`, how: `${money(food)}/day × ${n} days × ${t}`, amt: food * n * t, est: true });
    if (sel.act) lines.push({ key: 'activities', label: 'Activities', how: `${money(sel.act)}/day × ${n} days × ${t}`, amt: sel.act * n * t, est: true });
    if (sel.local) lines.push({ key: 'transport', label: 'Local transport', how: `${money(sel.local)}/day × ${n} days × ${t}`, amt: sel.local * n * t, est: true });
    if (o.xfer != null && sel.xfers) lines.push({ key: 'transport', label: 'Airport transfers', how: `${money(o.xfer)} × ${sel.xfers} one-way ride${sel.xfers > 1 ? 's' : ''}`, amt: o.xfer * sel.xfers, est: true });
    if (sel.bags) lines.push({ key: 'extras', label: 'Checked bags', how: `$70 round-trip × ${t}`, amt: 70 * t });
    if (sel.park) lines.push({ key: 'extras', label: 'Airport parking', how: `$15/day × ${n + 1} days`, amt: 15 * (n + 1) });
    const sub = lines.reduce((a, l) => a + l.amt, 0);
    if (sel.ins) lines.push({ key: 'extras', label: 'Travel insurance', how: `About 6% of ${money(sub)}`, amt: sub * 0.06 });
    const total = lines.reduce((a, l) => a + l.amt, 0);
    return { lines, total, pp: total / t, f, h, c };
  }
  function budgetStatus(total) {
    const { bmin, bmax } = T.s;
    if (bmax != null && total > bmax) return { cls: 'over', label: `${money(total - bmax)} over budget` };
    if (bmin != null && total < bmin) return { cls: 'under', label: 'Under your minimum' };
    if (bmax != null || bmin != null) return { cls: 'in', label: bmax != null ? `In budget, ${money(bmax - total)} to spare` : 'In budget' };
    return { cls: 'none', label: 'No budget set' };
  }
  const COLORS = { flight: 'var(--c-flight)', hotel: 'var(--c-hotel)', car: 'var(--c-car)', food: 'var(--c-food)', activities: 'var(--c-activities)', transport: 'var(--c-transport)', extras: 'var(--c-extras)' };
  const GROUP = { flight: 'Flights', hotel: 'Hotel', car: 'Car', food: 'Food', activities: 'Activities', transport: 'Getting around', extras: 'Extras' };
  function splitHTML(c, cls = '') {
    const groups = {};
    c.lines.forEach((l) => { groups[l.key] = (groups[l.key] || 0) + l.amt; });
    const parts = Object.entries(groups).filter(([, v]) => v > 0);
    return `<div class="split ${cls}" role="img" aria-label="Cost split: ${parts.map(([k, v]) => `${GROUP[k]} ${Math.round((v / c.total) * 100)}%`).join(', ')}">${parts.map(([k, v]) => `<span style="flex:${(v / c.total).toFixed(4)};background:${COLORS[k]}"></span>`).join('')}</div>`;
  }
  function updateTotals() {
    const c = compute();
    const b = budgetStatus(c.total);
    const t = T.s.travelers, n = T.s.nights;
    $('#totalbar').innerHTML = `<div class="tb-inner">
      <button class="tb-main" id="tbJump" aria-label="All-in ${esc(money(c.total))}. Jump to summary">
        <span class="tb-lbl">All-in, ${t} traveler${t > 1 ? 's' : ''}, ${n} night${n > 1 ? 's' : ''}</span>
        <span class="tb-num"><b>${esc(money(c.total))}</b><small>${esc(money(c.pp))} each</small></span>
      </button>
      <span class="budget b-${b.cls}">${esc(b.label)}</span>
      ${splitHTML(c, 'split-tb')}
    </div>`;
    const sum = $('#tSummary');
    if (sum) sum.innerHTML = summaryHTML(c, b);
    const bk = $('#tBook');
    if (bk) bk.innerHTML = bookTripHTML();
  }
  // The picked flight, hotel and car, each with its Book button, in booking order.
  function bookTripHTML() {
    const o = T.opts;
    const f = o.flights.find((x) => x.id === T.sel.flight);
    const hx = o.hotels.find((x) => x.id === T.sel.hotel);
    const c = o.cars.find((x) => x.id === T.sel.car);
    const steps = [];
    if (f) steps.push([f.pkg ? 'Flight + hotel' : 'Flight', f.title, `${money(f.pp)} per person`, flightBook(f)]);
    if (hx && !(f && f.pkg)) steps.push(['Hotel', hx.h.name, `${money(hx.nightly)}/night, ${money(hx.total)} stay`, hotelBook(hx)]);
    if (c && c.id !== 'none') steps.push(['Car', `${c.name} car`, `${money(c.total)} for ${T.s.nights} days`, carBook(c, 'Book this car')]);
    steps.push(['Tours and tickets', `Things to do in ${T.dest.city}`, 'Optional', DD.bookBtn(L.gyg(T.dest.city), 'Book tours and tickets', 'Opens GetYourGuide')]);
    return `<ol class="booksteps">${steps.map(([k, name, price, btn], i) => `<li><div class="bs-head"><span class="bs-n">${i + 1}</span><span class="bs-txt"><small>${esc(k)}</small><b>${esc(name)}</b><span>${esc(price)}</span></span></div>${btn}</li>`).join('')}</ol>
      <p class="fine-note">Each button opens that site with your dates filled in. You check the live price and pay there; flights first, since fares move fastest.</p>`;
  }
  function summaryHTML(c, b) {
    const t = T.s.travelers;
    const groups = {};
    c.lines.forEach((l) => { groups[l.key] = (groups[l.key] || 0) + l.amt; });
    return `<div class="cost-total"><div class="big">${esc(money(c.total))}</div><div class="pp"><b>${esc(money(c.pp))}</b> per person<br>${t} traveler${t > 1 ? 's' : ''}, ${T.s.nights} nights</div></div>
      <p class="budget-line b-${b.cls}">${esc(b.label)}${T.s.bmax != null ? ` (budget ${T.s.bmin != null ? money(T.s.bmin) + '–' : 'up to '}${money(T.s.bmax)})` : ''}</p>
      ${splitHTML(c)}
      <div class="legend split-legend">${Object.entries(groups).filter(([, v]) => v > 0).map(([k, v]) => `<span style="--k:${COLORS[k]}">${GROUP[k]} ${Math.round((v / c.total) * 100)}%</span>`).join('')}</div>
      <table class="cost-table"><tbody>
        ${c.lines.map((l) => `<tr><td><span class="swatch" style="background:${COLORS[l.key]}"></span>${esc(l.label)} <span class="how">${esc(l.how)}</span></td><td>${esc(money(l.amt))}</td></tr>`).join('')}
        <tr class="total"><td>All-in total</td><td>${esc(money(c.total))}</td></tr>
        <tr class="pp-row"><td>Per person</td><td>${esc(money(c.pp))}</td></tr>
      </tbody></table>
      <p class="cost-note">${c.f?.kind === 'deal' ? 'The flight price is a real deal from this morning. ' : c.f?.kind === 'fare' ? 'The flight price is a cached fare, not live. ' : 'The flight price is a typical estimate. '}Everything else is a typical estimate. Two travelers share a room.</p>`;
  }

  // ---------- Builder rendering ----------
  function tripHeadHTML() {
    const { dest, s } = T;
    const to = arr(dest.iata)[0] || '';
    const today = DD.ymd(new Date());
    return `<div class="t-head">
      <div class="d-route">${esc(s.from.join(' / '))}${to ? ' &nbsp;✈&nbsp; ' + esc(to) : ''}</div>
      <h2 class="d-city" id="tripTitle">${esc(dest.city)}</h2>
      <p class="d-country">${esc(dest.emoji || '')} ${esc(dest.country)}, ${esc(dest.region)} <button class="text-btn" data-guide="${esc(T.slug)}">Open the guide</button></p>
      <div class="t-ctrls">
        <label class="pf-field"><span>Depart</span><input type="date" id="tDep" value="${esc(s.depart)}" min="${today}"></label>
        <label class="pf-field"><span>Return</span><input type="date" id="tRet" value="${esc(s.ret)}" min="${esc(addDays(s.depart, 1))}"></label>
        <div class="pf-field"><span>Travelers</span>${DD.stepperHTML('ttrav', s.travelers, 1, 6, 'Travelers')}</div>
      </div>
      <p class="honest">Prices are typical estimates; tap any button to see today's live price for your dates.</p>
    </div>`;
  }
  const radio = '<span class="radio" aria-hidden="true"></span>';
  const kindTag = (k) => { const [c, l] = { deal: ['k-deal', 'Real deal'], fare: ['k-fare', 'Cached fare'], est: ['k-est', 'Typical estimate'] }[k]; return `<span class="kind ${c}">${l}</span>`; };
  const dateCtx = () => ({ dep: T.s.depart, ret: T.s.ret });
  // Real deals book at the deal's own page; estimates book through Google Flights, which hands off to the airline.
  function flightBook(f) {
    if (f.url) return DD.bookBtn(f.url, f.pkg ? 'Book this package' : 'Book this deal', 'Opens the deal page');
    return DD.bookBtn(f.links.g, 'Book this flight', DD.bookSub('Google Flights', dateCtx()));
  }
  function hotelBook(x) {
    const h = x.h, ctx = hotelCtx();
    if (h.isDeal && x.deal && x.deal.url) return DD.bookBtn(x.deal.url, 'Book this deal', 'Opens the deal page');
    const q = h.generic ? `${ctx.city}, ${ctx.country}` : `${h.name} ${ctx.city}`;
    return DD.bookBtn(L.booking(q, ctx.dep, ctx.ret, ctx.travelers, ctx.rooms), h.generic ? 'Book a hotel' : 'Book this hotel', DD.bookSub('Booking.com', ctx));
  }
  function carBook(c, label) {
    if (!c || c.id === 'none') return '';
    const iata = arr(T.dest.iata)[0];
    const u = iata ? L.kayakCars(iata, T.s.depart, T.s.ret) : L.expediaCars(T.dest.city, T.s.depart, T.s.ret);
    return DD.bookBtn(u, label || `Book ${c.name.toLowerCase()} car`, DD.bookSub(iata ? 'Kayak' : 'Expedia', dateCtx()));
  }
  function flightOptHTML(f) {
    const on = T.sel.flight === f.id;
    return `<div class="opt${on ? ' on' : ''}">
      <button class="opt-main" role="radio" aria-checked="${on}" data-pick="flight" data-id="${esc(f.id)}">
        ${radio}
        <span class="opt-body"><span class="opt-title">${esc(f.title)}</span><span class="opt-sub">${esc(f.sub || '')}</span>
          <span class="opt-tags">${kindTag(f.kind)}${f.nonstop ? '<span class="nonstop">Nonstop</span>' : ''}${f.pkg ? '<span class="nonstop">Hotel included</span>' : ''}</span>
          ${f.warn ? `<span class="opt-warn">${esc(f.warn)}</span>` : ''}${f.note ? `<span class="opt-note">${esc(f.note)}</span>` : ''}</span>
        <span class="opt-price"><b>${esc(money(f.pp))}</b><small>per person</small></span>
      </button>
      <div class="minibtns">
        ${flightBook(f)}
        <span class="mb-lbl">Or compare</span>
        ${f.dealId ? `<button type="button" class="minibtn mb-strong" data-open-deal="${esc(f.dealId)}">Deal details</button>` : ''}
        ${f.url ? DD.chipLink(f.links.g, 'Google Flights') : ''}${f.links.k ? DD.chipLink(f.links.k, 'Kayak') : ''}${f.links.sk ? DD.chipLink(f.links.sk, 'Skyscanner') : ''}</div>
    </div>`;
  }
  function hotelCtx() {
    const s = T.s;
    return { city: T.dest.city, country: T.dest.country, dep: s.depart, ret: s.ret, travelers: s.travelers, rooms: Math.ceil(s.travelers / 2), nights: s.nights, factor: T.opts.hf };
  }
  function hotelOptHTML(x) {
    const on = T.sel.hotel === x.id;
    const h = x.h;
    const ctx = hotelCtx();
    const hidden = T.hotelTier && x.tier !== T.hotelTier && !h.isDeal;
    return `<div class="opt opt-hotel${on ? ' on' : ''}" data-tier="${h.isDeal ? 'deal' : esc(x.tier)}"${hidden ? ' hidden' : ''}>
      <button class="opt-main" role="radio" aria-checked="${on}" data-pick="hotel" data-id="${esc(x.id)}">
        ${radio}
        <span class="opt-body"><span class="opt-title">${esc(h.name)}</span>
          <span class="opt-sub">${esc([h.area, h.style].filter(Boolean).join(', '))}</span>
          <span class="opt-tags">${h.isDeal ? '<span class="kind k-deal">Real deal</span>' : `<span class="tier t-${esc(x.tier)}">${esc(DD.TIER_LABEL[x.tier])}</span>`}${h.good_for.map((g) => `<span class="gf">${esc(g)}</span>`).join('')}</span>
          ${h.known_for ? `<span class="opt-note">${esc(h.known_for)}</span>` : ''}</span>
        <span class="opt-price"><b>${esc(money(x.nightly))}</b><small>/night, ${h.isDeal ? 'deal price' : 'typical'}</small><small class="opt-tot">${esc(money(x.total))} stay</small></span>
      </button>
      <div class="minibtns">${h.isDeal ? `${hotelBook(x)}<button type="button" class="minibtn mb-strong" data-open-deal="${esc(x.deal.id)}">Deal details</button>` : ''}${h.isDeal && !x.deal.hotel_name ? '' : h.generic ? hotelBook(x) + DD.chipLink(L.ghotels(`${DD.TIER_LABEL[x.tier]} hotels in ${ctx.city}`, ctx.dep, ctx.ret), 'Compare on Google Hotels') : (h.isDeal ? DD.hotelLinks(h.name, ctx).replace('Book this hotel', 'Book the hotel on its own') : DD.hotelLinks(h.name, ctx))}</div>
    </div>`;
  }
  function carOptHTML(c) {
    const on = T.sel.car === c.id;
    return `<div class="opt opt-sm${on ? ' on' : ''}">
      <button class="opt-main" role="radio" aria-checked="${on}" data-pick="car" data-id="${esc(c.id)}">
        ${radio}<span class="opt-body"><span class="opt-title">${esc(c.name)}</span>${c.id !== 'none' ? `<span class="opt-sub">${esc(money(c.perDay))}/day, typical</span>` : `<span class="opt-sub">${T.opts.xfer != null ? `Transfers about ${esc(money(T.opts.xfer))} each way` : 'Taxis, transit, rideshare'}</span>`}</span>
        <span class="opt-price"><b>${c.id === 'none' ? '$0' : esc(money(c.total))}</b><small>${c.id === 'none' ? '' : `${T.s.nights} days`}</small></span>
      </button>${c.id !== 'none' ? `<div class="minibtns">${carBook(c, 'Book')}</div>` : ''}</div>`;
  }
  const CAR_LABEL = { no: 'No car needed', optional: 'Car optional', recommended: 'Car recommended', essential: 'Car essential' };
  function renderTripBody() {
    const { dest, guide: g, opts: o, s } = T;
    const iata = arr(dest.iata)[0];
    const tiers = TIERS.filter((t) => o.hotels.some((h) => h.tier === t));
    const f = o.flights.find((x) => x.id === T.sel.flight);
    const steps = (key, val, label, step, max) => `<div class="cost-step"><span><b>${esc(label)}</b><small>${esc(money(val))} per person per day</small></span>${DD.stepperHTML(key, val, 0, max, label, (v) => money(v)).replace(/data-d="(-?1)"/g, (m0, d) => `data-d="${+d * step}"`)}</div>`;
    const fallback = !g ? `<p class="sec-note">The full guide for ${esc(dest.city)} isn't ready yet, so these use the destination's typical costs.</p>` : '';
    $('#tripBody').innerHTML = tripHeadHTML() + `
      <div class="presets" role="group" aria-label="Quick picks">
        <button class="preset" data-preset="cheapest"><b>Cheapest</b><small>Lowest fare, budget hotel</small></button>
        <button class="preset" data-preset="balanced"><b>Balanced</b><small>Good flight, mid hotel</small></button>
        <button class="preset" data-preset="splurge"><b>Splurge</b><small>Nonstop, upscale</small></button>
      </div>
      ${fallback}
      <section class="d-section" aria-labelledby="tfH"><h3 id="tfH">Flights</h3>
        ${o.flights.length ? `<div class="opts" role="radiogroup" aria-labelledby="tfH">${o.flights.map(flightOptHTML).join('')}</div>` : '<p class="sec-note">No fare data for this place. Use the buttons to search.</p>'}
        ${g?.flights.booking_tip ? `<p class="tip-box"><b>Booking tip.</b> ${esc(g.flights.booking_tip)}</p>` : ''}
      </section>
      <section class="d-section" aria-labelledby="thH"><h3 id="thH">Hotels</h3>
        <div id="pkgNote">${f?.pkg ? '<p class="tip-box">Your package includes the hotel, so hotel cost is $0 below. Pick a different flight option to price a hotel separately.</p>' : ''}</div>
        ${tiers.length > 1 ? `<div class="chips chips-inline" role="group" aria-label="Filter hotels by tier"><button class="chip" data-htier="" aria-pressed="${!T.hotelTier}">All ${o.hotels.length}</button>${tiers.map((t) => `<button class="chip" data-htier="${t}" aria-pressed="${T.hotelTier === t}">${esc(DD.TIER_LABEL[t])}</button>`).join('')}</div>` : ''}
        <p class="sec-note">Typical rates for ${esc(MONTHS_LONG[DD.parseYmd(s.depart).getMonth()])}, ${Math.ceil(s.travelers / 2)} room${s.travelers > 2 ? 's' : ''}. Buttons open each site with your dates filled in.</p>${g && g.hotels.length && num(dest.hotel_per_night_usd?.[s.tier]) != null ? `<p class="sec-note">Plan's list priced a typical ${esc(DD.TIER_LABEL[s.tier].toLowerCase())} room at ${esc(money(dest.hotel_per_night_usd[s.tier] * o.hf))}/night; the hotels below are specific picks, so your total can differ.</p>` : ''}${g && g.hotels.length ? `<p class="fine-note">${esc(DD.HOTEL_NOTE)}</p>` : ''}
        <div class="opts${f?.pkg ? ' dim' : ''}" role="radiogroup" aria-labelledby="thH">${o.hotels.map(hotelOptHTML).join('')}</div>
        <h4 class="mini-head">Search all hotels in ${esc(dest.city)}</h4>
        ${DD.searchAllHotelsHTML(hotelCtx())}
      </section>
      <section class="d-section" aria-labelledby="tcH"><h3 id="tcH">Car</h3>
        ${o.carNeeded ? `<div class="car-verdict v-${esc(o.carNeeded)}">${esc(CAR_LABEL[o.carNeeded] || '')}</div>` : ''}
        ${g?.car.why ? `<p>${esc(g.car.why)}</p>` : ''}
        <div class="opts opts-grid" role="radiogroup" aria-labelledby="tcH">${o.cars.map(carOptHTML).join('')}</div>
        ${g?.car.notes ? `<p class="sec-note"><b>Driving:</b> ${esc(g.car.notes)}</p>` : ''}
        ${g?.car.alternatives ? `<p class="sec-note"><b>Without a car:</b> ${esc(g.car.alternatives)}</p>` : ''}
        <h4 class="mini-head">Compare car sites</h4>
        <div class="lbtn-list lbtn-3">${iata ? DD.linkBtn(L.kayakCars(iata, s.depart, s.ret), 'Kayak', 'Cars') : ''}${DD.linkBtn(L.expediaCars(dest.city, s.depart, s.ret), 'Expedia', 'Cars')}${DD.linkBtn(L.turo(dest.city, s.depart, s.ret), 'Turo', 'Car sharing')}</div>
      </section>
      <section class="d-section" aria-labelledby="tdH"><h3 id="tdH">Daily costs</h3>
        <div class="daily">
          <div class="cost-step"><span><b>Food</b><small id="foodHow"></small></span><div class="seg" role="radiogroup" aria-label="Food style">${DD.segHTML('tfood', T.sel.food, [['budget', 'Budget'], ['mid', 'Mid'], ['upscale', 'Upscale']])}</div></div>
          ${steps('tact', T.sel.act, 'Activities', 5, 500)}
          ${steps('tlocal', T.sel.local, 'Local transport', 5, 200)}
          ${o.xfer != null ? `<div class="cost-step"><span><b>Airport transfers</b><small>${esc(money(o.xfer))} per one-way ride</small></span>${DD.stepperHTML('txfer', T.sel.xfers, 0, 4, 'Airport transfers')}</div>` : ''}
        </div>
      </section>
      <section class="d-section" aria-labelledby="taH"><h3 id="taH">Add-ons</h3>
        <div class="toggles">
          <label class="toggle"><input type="checkbox" data-addon="bags"${T.sel.bags ? ' checked' : ''}><span><b>Checked bags</b><small>$70 round-trip per person</small></span></label>
          <label class="toggle"><input type="checkbox" data-addon="ins"${T.sel.ins ? ' checked' : ''}><span><b>Travel insurance</b><small>About 6% of the trip</small></span></label>
          <label class="toggle"><input type="checkbox" data-addon="park"${T.sel.park ? ' checked' : ''}><span><b>Airport parking</b><small>$15/day at ${esc(s.from.filter((a) => ['ORD', 'MDW', 'IND'].includes(a)).join('/') || 'ORD/MDW/IND')}</small></span></label>
        </div>
      </section>
      <section class="d-section" aria-labelledby="tsH" id="tSumSec"><h3 id="tsH">Summary</h3>
        <div class="planner" id="tSummary"></div>
        <div class="presets presets-sm" role="group" aria-label="Quick picks"><button class="preset" data-preset="cheapest"><b>Cheapest</b></button><button class="preset" data-preset="balanced"><b>Balanced</b></button><button class="preset" data-preset="splurge"><b>Splurge</b></button></div>
        <h3 class="book-h" id="tbkH">Book this trip</h3>
        <div id="tBook"></div>
        <div class="twin-cta">
          <button class="cta-2 cta-sun" data-trip-save>${T.savedId ? 'Update saved trip' : 'Save trip'}<small>Keeps every choice in Saved</small></button>
          <button class="cta-2" data-trip-share>Share<small>Send the summary</small></button>
        </div>
      </section>
      <p class="fine">Hotel, car and daily costs are typical estimates for 2026–27. Flights marked “Real deal” come from this morning's deal list; “Typical estimate” is a usual fare for that month. Always check the live price before booking.</p>`;
    updateFoodHow();
    updateTotals();
  }
  function updateFoodHow() {
    const v = num(T.dest.food_per_day_usd?.[T.sel.food]);
    const el = $('#foodHow');
    if (el) el.textContent = v != null ? `${money(v)} per person per day` : 'No data';
  }
  function setPicked(group) {
    $$(`[data-pick="${group}"]`, $('#trip')).forEach((b) => {
      const on = b.dataset.id === T.sel[group];
      b.setAttribute('aria-checked', on);
      b.closest('.opt').classList.toggle('on', on);
    });
  }

  $('#trip').addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) return DD.closeTop();
    if (!T || !T.opts) return;
    const pk = e.target.closest('[data-pick]');
    if (pk) {
      const g = pk.dataset.pick;
      T.sel[g] = pk.dataset.id;
      setPicked(g);
      if (g === 'flight') {
        const f = T.opts.flights.find((x) => x.id === T.sel.flight);
        $('#pkgNote').innerHTML = f?.pkg ? '<p class="tip-box">Your package includes the hotel, so hotel cost is $0 below. Pick a different flight option to price a hotel separately.</p>' : '';
        $$('#trip .opt-hotel').forEach((x) => x.parentElement.classList.toggle('dim', !!f?.pkg));
      }
      if (g === 'car') {
        // A car replaces airport rides; no car brings them back.
        const want = T.sel.car !== 'none' || T.opts.xfer == null ? 0 : 2;
        if ((T.sel.car !== 'none' && T.sel.xfers === 2) || (T.sel.car === 'none' && T.sel.xfers === 0)) { T.sel.xfers = want; refreshStepper('txfer', want, 0, 4); }
      }
      updateTotals();
      return;
    }
    const pr = e.target.closest('[data-preset]');
    if (pr) {
      applyPreset(pr.dataset.preset, false);
      const y = $('#trip').scrollTop;
      renderTripBody();
      $('#trip').scrollTop = y;
      DD.toast(`${pr.dataset.preset[0].toUpperCase() + pr.dataset.preset.slice(1)} picks applied`);
      return;
    }
    const ht = e.target.closest('[data-htier]');
    if (ht) {
      T.hotelTier = ht.dataset.htier;
      $$('[data-htier]', $('#trip')).forEach((b) => b.setAttribute('aria-pressed', b === ht));
      $$('#trip .opt-hotel').forEach((x) => { x.hidden = !!T.hotelTier && x.dataset.tier !== T.hotelTier && x.dataset.tier !== 'deal'; });
      return;
    }
    const st = e.target.closest('[data-step]');
    if (st) {
      const k = st.dataset.step, d = +st.dataset.d;
      if (k === 'ttrav') { T.s.travelers = clamp(T.s.travelers + d, 1, 6); rebuild(); return; }
      if (k === 'tact') { T.sel.act = clamp(T.sel.act + d, 0, 500); refreshStepper(k, T.sel.act, 0, 500, money); }
      if (k === 'tlocal') { T.sel.local = clamp(T.sel.local + d, 0, 200); refreshStepper(k, T.sel.local, 0, 200, money); }
      if (k === 'txfer') { T.sel.xfers = clamp(T.sel.xfers + d, 0, 4); refreshStepper(k, T.sel.xfers, 0, 4); }
      updateTotals();
      return;
    }
    const sg = e.target.closest('[data-seg="tfood"]');
    if (sg) {
      T.sel.food = sg.dataset.v;
      $$('[data-seg="tfood"]', $('#trip')).forEach((b) => b.setAttribute('aria-checked', b.dataset.v === T.sel.food));
      updateFoodHow(); updateTotals(); return;
    }
    if (e.target.closest('#tbJump')) { const sec = $('#tSumSec'); if (sec) $('#trip').scrollTo({ top: sec.offsetTop - 60, behavior: 'smooth' }); return; }
    const od = e.target.closest('[data-open-deal]');
    if (od) { DD.push('deal', od.dataset.openDeal); return; }
    if (e.target.closest('[data-trip-save], #tripSave')) { saveTrip(); return; }
    if (e.target.closest('[data-trip-share], #tripShare')) { shareTrip(); }
  });
  function refreshStepper(key, val, min, max, fmt) {
    const btn = $(`#trip [data-step="${key}"]`);
    if (!btn) return;
    const grp = btn.parentElement;
    grp.querySelector('output').textContent = fmt ? fmt(val) : val;
    grp.querySelector('button:first-child').disabled = val <= min;
    grp.querySelector('button:last-of-type').disabled = val >= max;
  }
  $('#trip').addEventListener('change', (e) => {
    if (!T || !T.opts) return;
    const t = e.target;
    if (t.dataset.addon) { T.sel[t.dataset.addon] = t.checked; updateTotals(); return; }
    if (t.id === 'tDep' && DD.parseYmd(t.value)) {
      T.s.depart = t.value;
      T.s.ret = addDays(t.value, T.s.nights);
      rebuild();
    } else if (t.id === 'tRet' && DD.parseYmd(t.value)) {
      T.s.ret = t.value > T.s.depart ? t.value : addDays(T.s.depart, 1);
      rebuild();
    }
  });
  function rebuild() {
    T.s.nights = Math.max(1, nightsBetween(T.s.depart, T.s.ret));
    const y = $('#trip').scrollTop;
    const keep = Object.assign({}, T.sel);
    T.opts = buildOptions();
    T.sel = keep;
    fixSel();
    if (T.sel.car === 'none' && T.opts.xfer != null && keep.xfers == null) T.sel.xfers = 2;
    renderTripBody();
    $('#trip').scrollTop = y;
  }

  // ---------- Save / share ----------
  function tripRecord() {
    const c = compute();
    const id = T.savedId || ('t' + Date.now().toString(36));
    return {
      id, slug: T.slug, city: T.dest.city, country: T.dest.country, emoji: T.dest.emoji || '',
      search: { from: T.s.from, airports: T.s.airports, depart: T.s.depart, ret: T.s.ret, nights: T.s.nights, travelers: T.s.travelers, tier: T.s.tier, bmin: T.s.bmin, bmax: T.s.bmax, flex: false },
      sel: Object.assign({}, T.sel), total: Math.round(c.total), pp: Math.round(c.pp),
      flightLabel: c.f ? `${c.f.title} (${{ deal: 'real deal', fare: 'cached fare', est: 'typical' }[c.f.kind]}) ${money(c.f.pp)} pp` : '',
      hotelName: c.f?.pkg ? 'Hotel included in package' : c.h ? c.h.h.name : '', carName: c.c && c.c.id !== 'none' ? c.c.name : '',
      savedAt: Date.now(),
    };
  }
  function saveTrip() {
    const rec = tripRecord();
    const all = DD.savedTrips();
    const isUpdate = !!T.savedId && all[T.savedId];
    all[rec.id] = rec;
    store.set('trips', all);
    T.savedId = rec.id;
    // Keep the URL pointing at the saved copy so a refresh reopens it.
    const st = history.state;
    if (st && Array.isArray(st.stack) && st.stack.length && st.stack[st.stack.length - 1].k === 'trip') {
      const stack = st.stack.slice();
      stack[stack.length - 1] = { k: 'trip', id: T.slug + '|s=' + rec.id };
      history.replaceState(Object.assign({}, st, { stack }), '', '#trip=' + encodeURIComponent(T.slug + '|s=' + rec.id));
      DD.setOverlayKey('trip', T.slug + '|s=' + rec.id);
      tripKey = T.slug + '|s=' + rec.id;
    }
    $('#tripSave').textContent = 'Update trip';
    $$('[data-trip-save]', $('#trip')).forEach((b) => { b.firstChild.textContent = 'Update saved trip'; });
    DD.updateSavedBadge();
    DD.toast(isUpdate ? 'Trip updated' : 'Trip saved');
  }
  function shareText() {
    const c = compute();
    const s = T.s;
    const lines = [`${T.dest.city}, ${T.dest.country}: ${DD.shortDate(s.depart)}–${DD.shortDate(s.ret)}, ${s.travelers} traveler${s.travelers > 1 ? 's' : ''}`];
    c.lines.forEach((l) => lines.push(`${l.label}: ${money(l.amt)}`));
    lines.push(`All-in: ${money(c.total)} (${money(c.pp)} per person). Typical estimates; check live prices.`);
    return lines.join('\n');
  }
  function shareTrip() { DD.shareText(`Trip to ${T.dest.city}`, shareText(), location.origin + location.pathname); }

  DD.tripCardHTML = (t) => {
    const s = t.search || {};
    return `<div class="tcard">
      <button class="tcard-main" data-open-trip="${esc(t.id)}" data-slug="${esc(t.slug)}">
        <span class="tc-head"><span class="rc-city"><span class="flag" aria-hidden="true">${esc(t.emoji || '')}</span>${esc(t.city)}</span><span class="rc-total"><b>${esc(money(t.total))}</b><small>${esc(money(t.pp))} each</small></span></span>
        <span class="tc-sub">${esc(DD.shortDate(s.depart))}–${esc(DD.shortDate(s.ret))}, ${esc(s.travelers)} traveler${s.travelers > 1 ? 's' : ''}, from ${esc(arr(s.from).join('/'))}</span>
        <span class="tc-picks">${t.flightLabel ? `<span>✈ ${esc(t.flightLabel)}</span>` : ''}${t.hotelName ? `<span>🛏 ${esc(t.hotelName)}</span>` : ''}${t.carName ? `<span>🚗 ${esc(t.carName)}</span>` : ''}</span>
      </button>
      <button class="tcard-rm" data-rm-trip="${esc(t.id)}" aria-label="Delete trip to ${esc(t.city)}">×</button>
    </div>`;
  };
  document.addEventListener('click', (e) => {
    const ot = e.target.closest('[data-open-trip]');
    if (ot) { DD.push('trip', ot.dataset.slug + '|s=' + ot.dataset.openTrip); return; }
    const rm = e.target.closest('[data-rm-trip]');
    if (rm) {
      const all = DD.savedTrips();
      delete all[rm.dataset.rmTrip];
      store.set('trips', all);
      DD.renderSaved();
      DD.toast('Trip deleted');
    }
    if (e.target.closest('#moreSettings')) DD.openSettings();
  });

  DD.registerOverlay('trip', {
    el: $('#trip'),
    show: (id) => { tripKey = id; renderTrip(id); },
    onHide: () => { T = null; tripKey = null; $('#totalbar').innerHTML = ''; },
  });
  DD.onSettings = () => { if (plan.search && $('#planForm')) { plan.search.airports = [...new Set([...settings.airports, ...plan.search.airports.filter((a) => settings.airports.includes(a))])]; plan.search.from = plan.search.from.filter((a) => plan.search.airports.includes(a)); if (!plan.search.from.length) plan.search.from = plan.search.airports.slice(); saveSearch(); syncForm(); } };
  DD.onReady.push(() => { plan.search = loadSearch(); });
})();
