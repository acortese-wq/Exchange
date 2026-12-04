/* EXChange – Übungsdepot: Simulation mit echten Kursen und Gebühren nach Swissquote-Vorbild */
(function () {
  'use strict';

  const S = Store.state;
  const D = SimData;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const INSTR = Object.fromEntries(D.INSTRUMENTS.map(i => [i.id, i]));

  /* ---------- Formatierung ---------- */
  const nf = d => new Intl.NumberFormat('de-CH', { minimumFractionDigits: d, maximumFractionDigits: d });
  const chf = (v, d = 2) => (v == null || !isFinite(v) ? '–' : `CHF ${nf(d).format(v)}`);
  const sChf = (v, d = 2) => (v == null || !isFinite(v) ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : ''}CHF ${nf(d).format(Math.abs(v))}`);
  const pct = (v, d = 2) => (v == null || !isFinite(v) ? '–' : `${v > 0 ? '+' : ''}${nf(d).format(v)} %`);
  const px = v => (v == null || !isFinite(v) ? '–' : nf(Math.abs(v) >= 1000 ? 2 : Math.abs(v) >= 1 ? 2 : 4).format(v));
  const qf = (v, crypto) => new Intl.NumberFormat('de-CH', { maximumFractionDigits: crypto ? 6 : 0 }).format(v);
  const cls = v => (v == null || !isFinite(v) || Math.abs(v) < 0.005 ? '' : v > 0 ? 'up' : 'down');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const term = (t, label) => `<span class="term" data-term="${esc(t)}">${esc(label || t)}</span>`;
  const today = () => new Date().toISOString().slice(0, 10);
  const nowStr = ts => new Date(ts).toLocaleString('de-CH', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
  const r2 = v => Math.round(v * 100) / 100;
  const isCrypto = inst => inst.cat === 'CRYPTO';

  function toast(msg, type = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), type === 'alert' ? 10000 : 5000);
  }

  /* ---------- Zustand ---------- */
  const quotes = {};          // Titel-ID → { price (Handelswährung), changePct, approx, src, ts } | { error }
  let fx = Api.cachedFx() || null;
  let sixBlocked = false;     // SIX im Gratis-Plan nicht verfügbar → direkt US-Ersatzkurs
  let cat = 'ETF';
  let search = '';
  let selected = null;
  const ticket = { side: 'buy', type: 'market', mode: 'amount', amount: 1000, qty: 1, limit: '', days: 30 };
  let busy = false;

  const sim = () => S.sim;
  const tariff = () => (S.sim && S.sim.tariff) || D.DEFAULT_TARIFF;

  /* ---------- Wechselkurs: 1 Einheit ccy = x CHF ---------- */
  function chfPer(ccy) {
    if (ccy === 'CHF') return 1;
    if (!fx) return null;
    const a = Api.rateToBase(ccy, fx), b = Api.rateToBase('CHF', fx);
    return a != null && b != null ? a / b : null;
  }

  /* ---------- Börsenzeiten (Schweizer Zeit, ohne Feiertage) ---------- */
  function zurichNow() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(new Date()).map(p => [p.type, p.value]));
    return { wd: parts.weekday, t: (+parts.hour % 24) * 60 + +parts.minute };
  }
  function marketOpen(inst) {
    if (isCrypto(inst)) return true;
    const { wd, t } = zurichNow();
    if (wd === 'Sat' || wd === 'Sun') return false;
    return inst.cat === 'CH' ? t >= 540 && t < 1050 : t >= 930 && t < 1320;
  }
  const hoursText = inst => (isCrypto(inst) ? 'rund um die Uhr' : inst.cat === 'CH' ? 'Mo–Fr 09:00–17:30' : 'Mo–Fr 15:30–22:00 (CH-Zeit)');

  /* ---------- Kurse ---------- */
  async function fetchQuote(inst) {
    if (isCrypto(inst)) {
      const q = await Api.getQuote({ assetClass: 'crypto', symbol: inst.id, exchange: '', currency: 'CHF' });
      return { price: q.price, changePct: q.changePct, src: 'CoinGecko', stale: q.source === 'cache', ts: q.ts };
    }
    if (inst.cat === 'CH') {
      if (!sixBlocked) {
        try {
          const q = await Api.getQuote({ assetClass: 'stock', symbol: inst.td, exchange: 'SIX', currency: 'CHF' });
          if (!q.warn && q.source !== 'cache') return { price: q.price, changePct: q.changePct, src: 'SIX', ts: q.ts };
        } catch (e) {
          if (/Abfragelimit|Zeitüberschreitung|API-Key/i.test(e.message)) throw e;
          sixBlocked = true;
        }
      }
      if (!inst.adr) throw new Error('Kein Kurs verfügbar');
      const q = await Api.getQuote({ assetClass: 'stock', symbol: inst.adr[0], exchange: '', currency: 'USD' });
      const rate = chfPer('USD');
      if (rate == null) throw new Error('Wechselkurs USD fehlt');
      return { price: (q.price / inst.adr[1]) * rate, changePct: q.changePct, src: `≈ ${inst.adr[0]} (New York)`, approx: true, stale: q.source === 'cache', ts: q.ts };
    }
    const q = await Api.getQuote({ assetClass: inst.cat === 'ETF' ? 'etf' : 'stock', symbol: inst.td, exchange: '', currency: 'USD' });
    return { price: q.price, changePct: q.changePct, src: 'Twelve Data', stale: q.source === 'cache', ts: q.ts };
  }

  async function loadQuote(inst) {
    try { quotes[inst.id] = await fetchQuote(inst); }
    catch (e) { quotes[inst.id] = { error: e.message }; }
    return quotes[inst.id];
  }
  const priceOf = id => (quotes[id] && !quotes[id].error ? quotes[id].price : null);

  /* ---------- Gebühren ---------- */
  function tierFee(value, tiers) {
    for (const [lim, fee] of tiers) if (lim == null || value <= lim) return fee;
    return tiers[tiers.length - 1][1];
  }

  /** Alle Kosten eines Auftrags in CHF. */
  function costs(inst, side, qty, price, rateIn) {
    const rate = rateIn ?? chfPer(inst.ccy);
    if (rate == null || !(qty > 0) || !(price > 0)) return null;
    const T = tariff();
    const value = qty * price * rate;
    const f = { value, courtage: 0, stamp: 0, exch: 0, fx: 0, crypto: 0 };
    if (isCrypto(inst)) {
      f.crypto = value * T.cryptoPct / 100;
    } else {
      f.courtage = tierFee(value, T.tiers);
      f.stamp = value * (inst.dom === 'CH' ? T.stampCH : T.stampForeign) / 100;
      if (inst.cat === 'CH') f.exch = value * T.exchCH / 100;
      else if (side === 'sell' && inst.ccy === 'USD') f.exch = value * T.secSell / 100;
      if (inst.ccy !== 'CHF') f.fx = value * T.fxPct / 100;
    }
    for (const k of ['courtage', 'stamp', 'exch', 'fx', 'crypto']) f[k] = r2(f[k]);
    f.total = r2(f.courtage + f.stamp + f.exch + f.fx + f.crypto);
    f.cash = side === 'buy' ? r2(value + f.total) : r2(value - f.total);
    f.rate = rate;
    return f;
  }

  /** Um wie viel % muss der Kurs steigen, damit Kauf + Verkauf ohne Verlust ausgehen? */
  function breakEven(inst, qty, price) {
    const buy = costs(inst, 'buy', qty, price);
    if (!buy) return null;
    let lo = 0, hi = 1;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      const sell = costs(inst, 'sell', qty, price * (1 + mid));
      if (sell.cash >= buy.cash) hi = mid; else lo = mid;
    }
    return hi * 100;
  }

  /** Kleinster Auftragswert (CHF), bei dem Kauf + Verkauf unter 1 % kosten */
  function minSensibleAmount(inst, price) {
    const rate = chfPer(inst.ccy);
    for (const amt of [250, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000, 7500, 10000, 15000, 20000]) {
      const qty = isCrypto(inst) ? amt / (price * rate) : Math.max(1, Math.floor(amt / (price * rate)));
      const b = costs(inst, 'buy', qty, price), s = costs(inst, 'sell', qty, price);
      if (b && s && (b.total + s.total) / b.value * 100 < 1.5) return amt;
    }
    return null;
  }

  /* ---------- Depot ---------- */
  function positions() {
    const map = {};
    for (const t of sim().trades) {
      const p = map[t.inst] ||= { id: t.inst, qty: 0, cost: 0, realized: 0 };
      if (t.side === 'buy') { p.qty += t.qty; p.cost += t.cash; }
      else {
        const avg = p.qty > 0 ? p.cost / p.qty : 0;
        p.realized += t.cash - avg * t.qty;
        p.cost -= avg * t.qty;
        p.qty -= t.qty;
        if (p.qty < 1e-9) { p.qty = 0; p.cost = 0; }
      }
    }
    return Object.values(map);
  }
  const openOrders = () => sim().orders.filter(o => o.status === 'open');

  function reservedCash(exceptId) {
    return openOrders().filter(o => o.side === 'buy' && o.id !== exceptId).reduce((s, o) => {
      const inst = INSTR[o.inst];
      const p = o.type === 'limit' ? o.limit : priceOf(o.inst);
      const c = p ? costs(inst, 'buy', o.qty, p) : null;
      return s + (c ? c.cash : 0);
    }, 0);
  }
  function reservedQty(id, exceptId) {
    return openOrders().filter(o => o.side === 'sell' && o.inst === id && o.id !== exceptId).reduce((s, o) => s + o.qty, 0);
  }

  function depotValue() {
    let value = 0, net = 0, missing = 0;
    for (const p of positions().filter(p => p.qty > 0)) {
      const inst = INSTR[p.id], price = priceOf(p.id), rate = chfPer(inst.ccy);
      if (price == null || rate == null) { missing++; value += p.cost; net += p.cost; continue; }
      value += p.qty * price * rate;
      net += costs(inst, 'sell', p.qty, price).cash;
    }
    return { securities: value, net, missing, total: sim().cash + value };
  }

  /* ---------- Aufträge ---------- */
  function execute(order, price) {
    const inst = INSTR[order.inst];
    const c = costs(inst, order.side, order.qty, price);
    if (!c) return false;
    const s = sim();
    if (order.side === 'buy' && c.cash > s.cash - reservedCash(order.id) + 0.001) {
      order.status = 'cancelled';
      order.note = 'Zu wenig Geld bei Ausführung';
      toast(`❌ Kauf ${inst.name} gestrichen: zu wenig Geld (${chf(c.cash)} nötig).`, 'err');
      return false;
    }
    if (order.side === 'sell') {
      const pos = positions().find(p => p.id === order.inst);
      if (!pos || pos.qty + 1e-9 < order.qty) { order.status = 'cancelled'; order.note = 'Bestand ungenügend'; return false; }
    }
    s.cash = r2(s.cash + (order.side === 'buy' ? -c.cash : c.cash));
    s.trades.push({
      id: Store.uid(), ts: Date.now(), inst: inst.id, side: order.side, type: order.type, qty: order.qty,
      price, ccy: inst.ccy, rate: c.rate, value: r2(c.value),
      fees: { courtage: c.courtage, stamp: c.stamp, exch: c.exch, fx: c.fx, crypto: c.crypto, total: c.total }, cash: c.cash,
      approx: !!(quotes[inst.id] && quotes[inst.id].approx)
    });
    order.status = 'filled';
    order.filledAt = Date.now();
    const what = order.side === 'buy' ? 'Gekauft' : 'Verkauft';
    toast(`✅ ${what}: ${qf(order.qty, isCrypto(inst))} × ${inst.name} zu ${px(price)} ${inst.ccy}. Kosten ${chf(c.total)}.`, 'ok');
    if (order.side === 'buy' && order.type !== 'stop' && !openOrders().some(o => o.inst === inst.id && o.type === 'stop')) {
      setTimeout(() => toast(`💡 Tipp: Setze für ${inst.name} einen Stop-Loss. Wähle beim Titel «Verkaufen» → «Stop-Loss», z.B. 10 % unter dem Kaufkurs.`, 'alert'), 600);
    }
    return true;
  }

  function checkOrders() {
    let changed = false;
    for (const o of openOrders()) {
      const inst = INSTR[o.inst];
      if (o.validUntil && o.validUntil < today()) { o.status = 'expired'; changed = true; toast(`⌛ Auftrag ${inst.name} abgelaufen.`); continue; }
      const p = priceOf(o.inst);
      if (p == null || !marketOpen(inst)) continue;
      let go = false;
      if (o.type === 'market') go = true;
      else if (o.type === 'limit') go = o.side === 'buy' ? p <= o.limit : p >= o.limit;
      else if (o.type === 'stop') go = p <= o.limit;
      if (go) { if (o.type === 'stop') toast(`🛑 Stop-Loss ausgelöst: ${inst.name} bei ${px(p)} ${inst.ccy}`, 'alert'); execute(o, p); changed = true; }
    }
    if (changed) Store.save();
  }

  /* ---------- Verlauf & Benchmark ---------- */
  function snapshot() {
    const s = sim();
    const dv = depotValue();
    if (dv.missing) return;
    const ewl = priceOf('EWL'), rate = chfPer('USD');
    const benchNow = ewl != null && rate != null ? ewl * rate : null;
    if (benchNow != null && !s.benchStart) s.benchStart = { price: benchNow, date: today() };
    const bench = benchNow != null && s.benchStart ? s.startCapital * benchNow / s.benchStart.price : null;
    const d = today();
    const last = s.snapshots[s.snapshots.length - 1];
    const snap = { d, value: r2(dv.total), bench: bench != null ? r2(bench) : null };
    if (last && last.d === d) s.snapshots[s.snapshots.length - 1] = { ...snap, bench: snap.bench ?? last.bench };
    else s.snapshots.push(snap);
    Store.save();
  }

  /* ---------- Aktualisieren ---------- */
  async function refresh() {
    if (!sim() || busy) return;
    busy = true;
    const btn = $('#btnSimRefresh');
    btn.disabled = true; btn.textContent = '⟳ Lade …';
    try {
      fx = await Api.getFx();
      const ids = new Set(['EWL', ...positions().filter(p => p.qty > 0).map(p => p.id), ...openOrders().map(o => o.inst)]);
      if (selected) ids.add(selected.id);
      for (const id of ids) { await loadQuote(INSTR[id]); render(); }
      checkOrders();
      snapshot();
      sim().lastRefresh = Date.now();
      Store.save();
    } finally {
      busy = false;
      btn.disabled = false; btn.textContent = '⟳ Kurse & Aufträge prüfen'; delete btn.dataset.lbl;
      render();
    }
  }

  /* ================= Darstellung ================= */
  function render() {
    const has = !!sim();
    $('#simStart').classList.toggle('hidden', has);
    $('#simMain').classList.toggle('hidden', !has);
    if (!has) return;
    renderHint();
    renderKpis();
    renderCats();
    renderList();
    renderTicket(true);
    renderDepot();
    renderCosts();
    renderTx();
    drawChart();
  }

  function renderHint() {
    const el = $('#simHint');
    let msg = '';
    if (!S.settings.twelveKey) msg = 'Ohne Twelve-Data-API-Key funktionieren im Übungsdepot nur <b>Krypto</b>-Kurse. Für Schweizer und US-Aktien sowie ETFs den kostenlosen Key unter <a href="#" data-goto="daten">Einstellungen &amp; Daten</a> eintragen.';
    else if (sixBlocked) msg = `SIX-Kurse sind mit deinem Twelve-Data-Plan nicht verfügbar. Schweizer Aktien werden darum über ihren New Yorker Kurs in CHF umgerechnet (${term('Näherungskurs', '≈ Näherungskurs')}).`;
    el.innerHTML = msg;
    el.classList.toggle('hidden', !msg);
    const s = sim();
    $('#simInfo').textContent = `Eröffnet am ${new Date(s.started).toLocaleDateString('de-CH')} mit ${chf(s.startCapital, 0)}` + (s.lastRefresh ? ` · Kurse von ${new Date(s.lastRefresh).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })}` : '');
  }

  function renderKpis() {
    const s = sim();
    const dv = depotValue();
    const res = dv.total - s.startCapital;
    const feesTotal = s.trades.reduce((a, t) => a + t.fees.total, 0);
    const reserved = reservedCash();
    const last = s.snapshots[s.snapshots.length - 1];
    const benchPct = last && last.bench != null ? (last.bench / s.startCapital - 1) * 100 : null;
    const myPct = (dv.total / s.startCapital - 1) * 100;
    const k = (label, value, sub = '') => `<div class="kpi"><span class="kpi-label">${label}</span><span class="kpi-value">${value}</span>${sub ? `<span class="kpi-sub">${sub}</span>` : ''}</div>`;
    $('#simKpis').innerHTML = [
      k(`${term('Depot', 'Gesamtvermögen')}`, chf(dv.total), dv.missing ? `${dv.missing} Titel ohne aktuellen Kurs (zum Einstand)` : `nach Verkaufskosten: ${chf(s.cash + dv.net)}`),
      k(`${term('Cash', 'Freies Geld')}`, chf(s.cash - reserved), reserved > 0 ? `${chf(reserved)} reserviert für Kaufaufträge` : ''),
      k('Wertschriften', chf(dv.securities), `${positions().filter(p => p.qty > 0).length} Titel`),
      k(`Gewinn / Verlust seit Start`, `<span class="${cls(res)}">${sChf(res)}</span>`, `<span class="${cls(myPct)}">${pct(myPct)}</span>`),
      k(`Vergleich ${term('Benchmark', 'Schweizer Markt')}`, benchPct == null ? '–' : `<span class="${cls(benchPct)}">${pct(benchPct)}</span>`,
        benchPct == null ? 'noch keine Daten' : myPct >= benchPct ? '🏆 Du bist besser als der Markt' : 'Der Markt ist (noch) besser'),
      k('Bezahlte Kosten', `<span class="down">${chf(feesTotal)}</span>`, `${nf(2).format(feesTotal / s.startCapital * 100)} % des Startkapitals`)
    ].join('');
  }

  function renderCats() {
    $('#simCats').innerHTML = Object.entries(D.CATEGORIES).map(([k, v]) => `<button type="button" class="chip ${k === cat ? 'active' : ''}" data-cat="${k}">${v}</button>`).join('');
  }

  function renderList() {
    const q = search.trim().toLowerCase();
    const items = D.INSTRUMENTS.filter(i => (q ? (i.name + ' ' + i.id).toLowerCase().includes(q) : i.cat === cat));
    const held = new Set(positions().filter(p => p.qty > 0).map(p => p.id));
    $('#simList').innerHTML = items.map(i => {
      const qt = quotes[i.id];
      const price = qt && !qt.error ? `${qt.approx ? '<span class="approx" title="Näherungskurs über New York">≈</span> ' : ''}${px(qt.price)} ${i.ccy}` : qt && qt.error ? '<span class="muted small">kein Kurs</span>' : '<span class="muted small">antippen</span>';
      return `<button type="button" class="instr ${selected && selected.id === i.id ? 'active' : ''}" data-inst="${i.id}">
        <span class="i-name">${esc(i.name)} ${held.has(i.id) ? '<span class="badge">im Depot</span>' : ''}</span>
        <span class="i-price">${price}</span>
        <span class="i-sub">${esc(i.id)} · ${esc(i.desc)}</span>
        <span class="i-chg ${cls(qt && qt.changePct)}">${qt && qt.changePct != null && isFinite(qt.changePct) ? pct(qt.changePct) : ''}</span>
      </button>`;
    }).join('') || '<p class="muted">Nichts gefunden.</p>';
  }

  /* ---------- Auftragsmaske ---------- */
  function renderTicket(keepInputs) {
    const body = $('#simTicketBody');
    if (!selected) { body.innerHTML = '<p class="muted">Wähle links einen Titel aus.</p>'; return; }
    if (keepInputs && body.dataset.inst === selected.id && body.querySelector('#tkQty')) { updatePreview(); updateTicketHead(); return; }
    const inst = selected;
    const crypto = isCrypto(inst);
    body.dataset.inst = inst.id;
    body.innerHTML = `
      <div class="ticket-head" id="tkHead"></div>
      <div class="ticket-row">
        <div class="seg" id="tkSide">
          <button type="button" data-side="buy">Kaufen</button><button type="button" data-side="sell">Verkaufen</button>
        </div>
        <div class="seg" id="tkType">
          <button type="button" data-type="market">Sofort (Market)</button><button type="button" data-type="limit">Limit</button><button type="button" data-type="stop">Stop-Loss</button>
        </div>
      </div>
      <div class="explain" id="tkExplain"></div>
      <div class="ticket-row">
        <label id="tkModeWrap">Eingabe
          <select id="tkMode"><option value="amount">Betrag in CHF</option><option value="qty">Anzahl ${crypto ? 'Einheiten' : 'Stück'}</option></select>
        </label>
        <label id="tkAmountWrap">Betrag (CHF) <input type="number" id="tkAmount" min="0" step="100"></label>
        <label id="tkQtyWrap">Anzahl <input type="number" id="tkQty" min="0" step="${crypto ? 'any' : '1'}"></label>
        <label id="tkLimitWrap"><span id="tkLimitLabel">Limite</span> (${inst.ccy}) <input type="number" id="tkLimit" step="any" min="0"></label>
        <label id="tkDaysWrap">Gültig für
          <select id="tkDays"><option value="1">1 Tag</option><option value="7">1 Woche</option><option value="30">30 Tage</option><option value="90">90 Tage</option></select>
        </label>
      </div>
      <div class="preview" id="tkPreview"></div>
      <div class="ticket-row">
        <button type="button" class="btn" id="tkSignal">📈 Chart &amp; Signale ansehen</button>
      </div>`;
    $('#tkAmount').value = ticket.amount;
    $('#tkQty').value = ticket.qty;
    $('#tkMode').value = ticket.mode;
    $('#tkDays').value = ticket.days;
    const p = priceOf(inst.id);
    $('#tkLimit').value = ticket.limit || (p ? +(p * (ticket.type === 'stop' ? 0.9 : ticket.side === 'buy' ? 0.98 : 1.05)).toPrecision(5) : '');
    updateTicketHead();
    updatePreview();
  }

  function updateTicketHead() {
    const inst = selected, qt = quotes[inst.id];
    const pos = positions().find(p => p.id === inst.id);
    const open = marketOpen(inst);
    $('#tkHead').innerHTML = `
      <div>
        <h3 style="margin:0">${esc(inst.name)} <span class="muted small">${esc(inst.id)} · ${D.CATEGORIES[inst.cat]}</span></h3>
        <span class="muted small">${esc(inst.desc)}</span><br>
        <span class="small ${open ? 'up' : 'muted'}">● Börse ${open ? 'offen' : 'geschlossen'}</span> <span class="muted small">(${term('Börsenzeiten', hoursText(inst))})</span>
        ${pos && pos.qty > 0 ? `<br><span class="small">Im Depot: <b>${qf(pos.qty, isCrypto(inst))}</b></span>` : ''}
      </div>
      <div style="text-align:right">
        <div class="t-price">${qt && !qt.error ? `${qt.approx ? `<span class="approx" title="${esc(qt.src)}">≈</span>` : ''}${px(qt.price)} <span class="muted small">${inst.ccy}</span>` : '…'}</div>
        <div class="${cls(qt && qt.changePct)} small">${qt && qt.changePct != null && isFinite(qt.changePct) ? pct(qt.changePct) + ' heute' : ''}</div>
        <div class="muted small">${qt && qt.error ? esc(qt.error) : qt ? esc(qt.src) + (qt.stale ? ' (älterer Kurs)' : '') : 'Kurs wird geladen …'}</div>
      </div>`;
  }

  function readTicket() {
    ticket.mode = $('#tkMode').value;
    ticket.amount = parseFloat($('#tkAmount').value) || 0;
    ticket.qty = parseFloat($('#tkQty').value) || 0;
    ticket.limit = $('#tkLimit').value;
    ticket.days = $('#tkDays').value;
  }

  function updatePreview() {
    if (!selected || !$('#tkPreview')) return;
    readTicket();
    const inst = selected, crypto = isCrypto(inst);
    const s = sim();
    const t = ticket;
    if (t.side === 'buy' && t.type === 'stop') t.type = 'market';
    $$('#tkSide button').forEach(b => { b.className = b.dataset.side === t.side ? 'on-' + t.side : ''; });
    $$('#tkType button').forEach(b => { b.className = b.dataset.type === t.type ? 'on' : ''; b.disabled = b.dataset.type === 'stop' && t.side === 'buy'; });
    $('#tkLimitWrap').classList.toggle('hidden', t.type === 'market');
    $('#tkDaysWrap').classList.toggle('hidden', t.type === 'market');
    $('#tkLimitLabel').textContent = t.type === 'stop' ? 'Stop-Kurs' : t.side === 'buy' ? 'Höchstpreis' : 'Mindestpreis';
    $('#tkAmountWrap').classList.toggle('hidden', t.mode !== 'amount');
    $('#tkQtyWrap').classList.toggle('hidden', t.mode !== 'qty');

    const ex = {
      market: t.side === 'buy'
        ? `${term('Market-Auftrag', 'Sofort kaufen')}: Du kaufst zum aktuellen Kurs. ${marketOpen(inst) ? 'Die Börse ist offen, der Kauf erfolgt sofort.' : 'Die Börse ist geschlossen, der Auftrag wird bei Börsenöffnung ausgeführt.'}`
        : `${term('Market-Auftrag', 'Sofort verkaufen')}: Du verkaufst zum aktuellen Kurs. ${marketOpen(inst) ? 'Die Börse ist offen, der Verkauf erfolgt sofort.' : 'Die Börse ist geschlossen, der Auftrag wird bei Börsenöffnung ausgeführt.'}`,
      limit: t.side === 'buy'
        ? `${term('Limit-Auftrag', 'Limit-Kauf')}: Gekauft wird nur, wenn der Kurs auf deinen Höchstpreis oder darunter fällt. Gut, wenn du auf einen günstigeren Einstieg warten willst.`
        : `${term('Limit-Auftrag', 'Limit-Verkauf')}: Verkauft wird erst, wenn der Kurs deinen Mindestpreis erreicht. Gut, um Gewinne bei einem Zielkurs mitzunehmen.`,
      stop: `${term('Stop-Loss')}: Fällt der Kurs auf oder unter den Stop-Kurs, wird automatisch verkauft. Dein Sicherheitsnetz gegen grosse Verluste.`
    };
    $('#tkExplain').innerHTML = ex[t.type];

    const out = $('#tkPreview');
    const market = priceOf(inst.id);
    const limit = parseFloat(t.limit);
    if (market == null) { out.innerHTML = `<p class="muted">${quotes[inst.id] && quotes[inst.id].error ? 'Für diesen Titel ist gerade kein Kurs verfügbar: ' + esc(quotes[inst.id].error) : 'Kurs wird geladen …'}</p>`; return; }
    const rate = chfPer(inst.ccy);
    if (rate == null) { out.innerHTML = '<p class="muted">Wechselkurs fehlt. Bitte «Kurse prüfen».</p>'; return; }
    const price = t.type === 'market' ? market : (limit > 0 ? limit : null);
    if (price == null) { out.innerHTML = `<p class="muted">Bitte ${t.type === 'stop' ? 'Stop-Kurs' : 'Limite'} eingeben.</p>`; return; }

    let qty;
    if (t.mode === 'amount') {
      const T = tariff();
      const approxFeePct = crypto ? T.cryptoPct : (inst.ccy !== 'CHF' ? T.fxPct : 0) + (inst.dom === 'CH' ? T.stampCH : T.stampForeign);
      const budget = t.amount - (crypto ? 0 : tierFee(t.amount, T.tiers));
      qty = budget / (price * rate * (1 + approxFeePct / 100));
      qty = crypto ? Math.floor(qty * 1e6) / 1e6 : Math.floor(qty);
    } else qty = crypto ? t.qty : Math.floor(t.qty);

    const pos = positions().find(p => p.id === inst.id);
    const held = pos ? pos.qty : 0;
    const freeQty = held - reservedQty(inst.id);
    const freeCash = s.cash - reservedCash();
    const msgs = [];
    let blocked = false;
    const block = m => { msgs.push(['block', m]); blocked = true; };

    if (!(qty > 0)) block(t.mode === 'amount' ? `Der Betrag reicht nicht für 1 ${crypto ? 'Einheit' : 'Stück'} inkl. Gebühren (1 Stück ≈ ${chf(price * rate)}).` : 'Bitte Anzahl eingeben.');
    const c = qty > 0 ? costs(inst, t.side, qty, price) : null;

    if (c && t.side === 'buy' && c.cash > freeCash + 0.001) block(`Zu wenig freies Geld: nötig ${chf(c.cash)}, verfügbar ${chf(freeCash)}.`);
    if (t.side === 'sell' && qty > freeQty + 1e-9) block(freeQty > 0 ? `Du kannst höchstens ${qf(freeQty, crypto)} verkaufen${held > freeQty ? ' (Rest ist in offenen Aufträgen reserviert)' : ''}.` : 'Du besitzt diesen Titel nicht.');
    if (t.type === 'limit' && t.side === 'buy' && price >= market) msgs.push(['tip', `Dein Höchstpreis liegt über dem aktuellen Kurs: Der Auftrag würde sofort ausgeführt.`]);
    if (t.type === 'stop' && price >= market) block('Der Stop-Kurs muss unter dem aktuellen Kurs liegen.');
    if (t.type === 'limit' && t.side === 'sell' && price <= market) msgs.push(['tip', 'Dein Mindestpreis liegt unter dem aktuellen Kurs: Der Auftrag würde sofort ausgeführt.']);

    let html = '';
    if (c) {
      const be = t.side === 'buy' ? breakEven(inst, qty, price) : null;
      const sellLater = t.side === 'buy' ? costs(inst, 'sell', qty, price) : null;
      const roundTrip = t.side === 'buy' ? (c.total + sellLater.total) / c.value * 100 : c.total / c.value * 100;
      const rows = [
        [`Kurswert: ${qf(qty, crypto)} × ${px(price)} ${inst.ccy}${inst.ccy !== 'CHF' ? ` × ${nf(4).format(rate)}` : ''}`, chf(c.value)],
        c.courtage ? [term('Courtage'), chf(c.courtage)] : null,
        c.stamp ? [`${term('Stempelabgabe')} ${inst.dom === 'CH' ? '0.075' : '0.15'} %`, chf(c.stamp)] : null,
        c.exch ? [term('Börsengebühr'), chf(c.exch)] : null,
        c.fx ? [`${term('Währungswechsel')} CHF ↔ ${inst.ccy}`, chf(c.fx)] : null,
        c.crypto ? ['Krypto-Gebühr', chf(c.crypto)] : null
      ].filter(Boolean);
      html += `<h3>${t.side === 'buy' ? 'Was kostet mich dieser Kauf?' : 'Was bekomme ich für diesen Verkauf?'}</h3>
        <table class="cost-table">
          ${rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('')}
          <tr class="minor"><td>Kosten total</td><td>${chf(c.total)} (${nf(2).format(c.total / c.value * 100)} %)</td></tr>
          <tr class="total"><td>${t.side === 'buy' ? 'Belastung deines Kontos' : 'Gutschrift auf dein Konto'}</td><td>${chf(c.cash)}</td></tr>
        </table>`;

      if (t.side === 'buy') {
        let color, title, text;
        if (roundTrip < 1.5) { color = 'green'; title = 'Kosten im grünen Bereich'; text = `Kauf und späterer Verkauf kosten zusammen etwa ${nf(2).format(roundTrip)} %. Das ist für einen Privatanleger ein guter Wert.`; }
        else if (roundTrip < 3.5) { color = 'yellow'; title = 'Kosten spürbar'; text = `Kauf und Verkauf zusammen kosten etwa ${nf(2).format(roundTrip)} %. Lohnt sich eher, wenn du den Titel länger hältst (Monate bis Jahre), nicht für schnelles Hin und Her.`; }
        else { color = 'red'; title = 'Lohnt sich kaum'; text = `Kauf und Verkauf zusammen fressen ${nf(2).format(roundTrip)} % auf. Der Auftrag ist zu klein für die Fixgebühren.`; }
        const minAmt = roundTrip >= 1.5 ? minSensibleAmount(inst, market) : null;
        if (minAmt) text += ` In den grünen Bereich (unter 1.5 %) kommst du ab einem Auftrag von etwa ${chf(minAmt, 0)}.`;
        if (c.fx && roundTrip >= 1.5) text += ` Grösster Kostenblock ist der Währungswechsel (${chf(c.fx + sellLater.fx)} für hin und zurück). Den zahlst du bei jedem Titel in Fremdwährung, egal wie gross der Auftrag ist.`;
        html += `<div class="ampel ${color}"><span class="dot"></span><div><b>${title}</b><p>${text}</p>
          <p>${term('Break-even', 'Gewinnschwelle')}: Der Kurs muss um <b>${pct(be)}</b> auf <b>${px(price * (1 + be / 100))} ${inst.ccy}</b> steigen, bis du nach allen Kosten bei null bist.</p></div></div>`;

        const dv = depotValue();
        const share = c.cash / dv.total * 100;
        if (share > 25 && inst.cat !== 'ETF') msgs.push(['warn', `Dieser Kauf macht ${nf(0).format(share)} % deines Vermögens aus: ${term('Klumpenrisiko')}! Faustregel: max. 20–25 % pro Einzeltitel.`]);
        if (crypto) msgs.push(['warn', `Krypto schwankt extrem (${term('Volatilität')}). Investiere nur, was du auch ganz verlieren könntest. Faustregel: höchstens 5–10 % des Vermögens.`]);
        if (inst.cat === 'US' && !positions().some(p => p.qty > 0 && INSTR[p.id].cat === 'ETF')) msgs.push(['tip', `Tipp: Einsteiger starten oft mit einem breiten ${term('ETF')} (z.B. Vanguard Total World) als Basis und kaufen Einzelaktien nur als Ergänzung.`]);
        if (inst.ccy !== 'CHF') msgs.push(['tip', `Dein Gewinn hängt auch vom Dollarkurs ab: Fällt der USD gegenüber dem CHF, verlierst du in Franken, selbst wenn die Aktie steigt.`]);
        if (inst.cat === 'ETF' && inst.ccy !== 'CHF') msgs.push(['tip', `Spartipp für echtes Anlegen: Viele Welt- und US-ETFs gibt es auch an der SIX in CHF. Dort entfällt der Währungswechsel (rund 1.9 % für hin und zurück).`]);
      } else {
        const p = pos;
        if (p && p.qty > 0) {
          const part = qty / p.qty;
          const gain = c.cash - p.cost * part;
          html += `<div class="ampel ${gain >= 0 ? 'green' : 'red'}"><span class="dot"></span><div><b>${gain >= 0 ? 'Gewinn' : 'Verlust'} aus diesem Verkauf: ${sChf(gain)}</b>
            <p>Verglichen mit deinem ${term('Einstandspreis')} (${chf(p.cost * part)} inkl. Kaufgebühren) für diese ${qf(qty, crypto)} ${crypto ? 'Einheiten' : 'Stück'}. Das ist ein ${term('Unrealisiert / Realisiert', 'realisierter')} Gewinn/Verlust.</p></div></div>`;
          if (t.type === 'stop') msgs.push(['tip', `Bei ${px(price)} ${inst.ccy} würdest du gegenüber heute ${pct((price / market - 1) * 100)} verlieren. Übliche Stop-Abstände: 5–10 % bei ruhigen Titeln, 15–25 % bei Krypto.`]);
        }
      }
    }
    if (!marketOpen(inst) && t.type === 'market') msgs.push(['tip', `Die Börse ist geschlossen (${hoursText(inst)}). Der Auftrag wird bei der nächsten Kursprüfung nach Börsenöffnung ausgeführt, zum dann gültigen Kurs.`]);

    html += msgs.length ? `<ul class="warnlist">${msgs.map(([k, m]) => `<li class="${k}">${k === 'block' ? '⛔ ' : k === 'warn' ? '⚠ ' : '💡 '}${m}</li>`).join('')}</ul>` : '';
    const label = t.side === 'buy'
      ? (t.type === 'market' ? (marketOpen(inst) ? 'Jetzt kaufen' : 'Kaufauftrag für Börsenöffnung erteilen') : 'Limit-Kaufauftrag erteilen')
      : (t.type === 'market' ? (marketOpen(inst) ? 'Jetzt verkaufen' : 'Verkaufsauftrag für Börsenöffnung erteilen') : t.type === 'stop' ? 'Stop-Loss setzen' : 'Limit-Verkaufsauftrag erteilen');
    html += `<button type="button" class="btn btn-big ${t.side === 'buy' ? 'btn-buy' : 'btn-sell'}" id="tkSubmit" ${blocked ? 'disabled' : ''} data-qty="${qty}">${label}${qty > 0 ? ` (${qf(qty, crypto)} ${crypto ? 'Einh.' : 'Stk.'})` : ''}</button>`;
    out.innerHTML = html;
  }

  function submitOrder(qty) {
    const inst = selected, t = ticket, s = sim();
    const price = parseFloat(t.limit);
    const order = {
      id: Store.uid(), ts: Date.now(), inst: inst.id, side: t.side, type: t.type, qty,
      limit: t.type === 'market' ? null : price, status: 'open',
      validUntil: t.type === 'market' ? null : new Date(Date.now() + t.days * 86400000).toISOString().slice(0, 10)
    };
    s.orders.push(order);
    if (t.type === 'market' && marketOpen(inst)) execute(order, priceOf(inst.id));
    else if (t.type !== 'market' || !marketOpen(inst)) {
      checkOrders();
      if (order.status === 'open') toast(`📝 Auftrag erfasst: ${t.side === 'buy' ? 'Kauf' : 'Verkauf'} ${qf(qty, isCrypto(inst))} × ${inst.name}${order.limit ? ` (${t.type === 'stop' ? 'Stop' : 'Limit'} ${px(order.limit)} ${inst.ccy})` : ' bei Börsenöffnung'}.`, 'ok');
    }
    ticket.limit = '';
    Store.save();
    snapshot();
    render();
    $('#simTicketBody').dataset.inst = '';
    renderTicket(false);
  }

  /* ---------- Depot-Tabellen ---------- */
  function renderDepot() {
    const ps = positions().filter(p => p.qty > 0);
    $('#simEmpty').classList.toggle('hidden', ps.length > 0);
    $('#tblSimPos tbody').innerHTML = ps.map(p => {
      const inst = INSTR[p.id], qt = quotes[p.id], price = priceOf(p.id), rate = chfPer(inst.ccy);
      const value = price != null && rate != null ? p.qty * price * rate : null;
      const net = value != null ? costs(inst, 'sell', p.qty, price).cash : null;
      const gain = net != null ? net - p.cost : null;
      const hasStop = openOrders().some(o => o.inst === p.id && o.type === 'stop');
      return `<tr>
        <td><span class="sym">${esc(inst.name)}</span> ${hasStop ? '<span class="badge" title="Stop-Loss aktiv">🛡 Stop</span>' : ''}<span class="sub">${esc(inst.id)} · ${inst.ccy}</span></td>
        <td class="num">${qf(p.qty, isCrypto(inst))}</td>
        <td class="num">${chf(p.cost)}</td>
        <td class="num">${qt && qt.approx ? '<span class="approx">≈</span>' : ''}${px(price)} ${inst.ccy}</td>
        <td class="num">${chf(value)}</td>
        <td class="num">${chf(net)}</td>
        <td class="num ${cls(gain)}">${sChf(gain)}<span class="sub">${gain != null ? pct(gain / p.cost * 100) : ''}</span></td>
        <td><div class="row-actions">
          <button class="icon-btn" type="button" data-trade="${p.id}" data-side="buy">＋ Kaufen</button>
          <button class="icon-btn" type="button" data-trade="${p.id}" data-side="sell">− Verkaufen</button>
        </div></td></tr>`;
    }).join('');

    const os = openOrders();
    $('#simNoOrders').classList.toggle('hidden', os.length > 0);
    const typeLabel = o => o.type === 'market' ? (o.side === 'buy' ? 'Kauf bei Öffnung' : 'Verkauf bei Öffnung') : o.type === 'stop' ? '🛡 Stop-Loss' : o.side === 'buy' ? 'Limit-Kauf' : 'Limit-Verkauf';
    $('#tblSimOrders tbody').innerHTML = os.map(o => {
      const inst = INSTR[o.inst];
      const p = priceOf(o.inst);
      const dist = p && o.limit ? ` <span class="muted small">(${pct((o.limit / p - 1) * 100, 1)})</span>` : '';
      return `<tr><td>${nowStr(o.ts)}</td><td><span class="badge ${o.side === 'buy' ? 'buy' : 'sell'}">${typeLabel(o)}</span></td>
        <td>${esc(inst.name)}</td><td class="num">${qf(o.qty, isCrypto(inst))}</td>
        <td class="num">${o.limit ? (o.type === 'stop' ? '≤ ' : o.side === 'buy' ? '≤ ' : '≥ ') + px(o.limit) + ' ' + inst.ccy + dist : 'Börsenöffnung'}</td>
        <td class="num">${px(p)} ${inst.ccy}</td><td>${o.validUntil ? new Date(o.validUntil).toLocaleDateString('de-CH') : '–'}</td>
        <td><button class="icon-btn" type="button" data-cancel="${o.id}" title="Auftrag löschen">✕ Löschen</button></td></tr>`;
    }).join('');
  }

  function renderCosts() {
    const s = sim();
    const sum = { courtage: 0, stamp: 0, fx: 0, exch: 0, crypto: 0 };
    for (const t of s.trades) for (const k in sum) sum[k] += t.fees[k] || 0;
    const total = Object.values(sum).reduce((a, b) => a + b, 0);
    const labels = { courtage: 'Courtage', stamp: 'Stempelabgabe', fx: 'Währungswechsel', exch: 'Börsengebühren', crypto: 'Krypto-Gebühren' };
    const realized = positions().reduce((a, p) => a + p.realized, 0);
    const nTrades = s.trades.length;
    $('#simCosts').innerHTML = total === 0 ? '<p class="muted">Noch keine Käufe oder Verkäufe.</p>' : `
      <div class="bars cost-bars">${Object.entries(sum).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([k, v]) =>
        `<div class="bar-row"><span>${term(k === 'courtage' ? 'Courtage' : k === 'stamp' ? 'Stempelabgabe' : k === 'fx' ? 'Währungswechsel' : k === 'exch' ? 'Börsengebühr' : 'Krypto', labels[k])}</span><div class="bar-track"><div class="bar-fill" style="width:${(v / total * 100).toFixed(1)}%;background:var(--down)"></div></div><span class="bar-val">${chf(v)}</span></div>`).join('')}</div>
      <table class="cost-table mt">
        <tr class="total"><td>Total Kosten (${nTrades} Aufträge)</td><td class="down">${chf(total)}</td></tr>
        <tr class="minor"><td>Ø pro Auftrag</td><td>${chf(total / nTrades)}</td></tr>
        <tr class="minor"><td>Realisierter Gewinn/Verlust aus Verkäufen (nach Kosten)</td><td class="${cls(realized)}">${sChf(realized)}</td></tr>
      </table>
      <p class="muted small">${total / s.startCapital * 100 > 2 ? '⚠ Du hast schon über 2 % deines Startkapitals für Gebühren ausgegeben. Weniger und dafür grössere Aufträge sparen Kosten.' : '💡 Jeder Auftrag kostet. Wer selten handelt und länger hält, spart am meisten.'}</p>`;
  }

  function renderTx() {
    const tx = [...sim().trades].reverse();
    $('#simTxCount').textContent = `(${tx.length})`;
    $('#tblSimTx tbody').innerHTML = tx.map(t => {
      const inst = INSTR[t.inst];
      return `<tr><td>${nowStr(t.ts)}</td><td><span class="badge ${t.side}">${t.side === 'buy' ? 'Kauf' : 'Verkauf'}${t.type === 'stop' ? ' (Stop)' : t.type === 'limit' ? ' (Limit)' : ''}</span></td>
        <td>${esc(inst.name)}</td><td class="num">${qf(t.qty, isCrypto(inst))}</td><td class="num">${t.approx ? '≈' : ''}${px(t.price)} ${t.ccy}</td>
        <td class="num">${chf(t.value)}</td><td class="num down">${chf(t.fees.total)}</td>
        <td class="num ${t.side === 'buy' ? 'down' : 'up'}">${t.side === 'buy' ? '−' : '+'}${chf(t.cash)}</td></tr>`;
    }).join('');
  }

  function drawChart() {
    if (!$('#tab-sim').classList.contains('active') || !sim()) return;
    const s = sim();
    const snaps = s.snapshots;
    const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    Charts.multiLine($('#chartSim'), snaps.map(x => new Date(x.d).toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' })), [
      { data: snaps.map(x => x.bench), color: css('--c-sma200'), width: 1.5 },
      { data: snaps.map(x => x.value), color: css('--accent'), width: 2.2 }
    ]);
    const last = snaps[snaps.length - 1];
    $('#simBenchText').innerHTML = last && last.bench != null
      ? `Hättest du am ${new Date(s.benchStart ? s.benchStart.date : s.started).toLocaleDateString('de-CH')} alles in den Schweizer Aktienmarkt gesteckt (${term('ETF')} MSCI Switzerland), hättest du heute ${chf(last.bench)}. Dein Depot: ${chf(last.value)}.`
      : 'Vergleichswert erscheint nach der ersten Kursabfrage (benötigt Twelve-Data-Key).';
  }

  /* ================= Lexikon, Einführung, Tarif ================= */
  function showTerm(name) {
    const g = D.GLOSSARY[name];
    if (!g) return;
    $('#termTitle').textContent = name;
    $('#termText').textContent = g[0];
    $('#termExample').textContent = g[1] ? 'Beispiel: ' + g[1] : '';
    $('#dlgTerm').showModal();
  }
  function renderLexikon() {
    const q = $('#lexSearch').value.trim().toLowerCase();
    $('#lexList').innerHTML = Object.entries(D.GLOSSARY).sort((a, b) => a[0].localeCompare(b[0], 'de'))
      .filter(([k, v]) => !q || (k + v[0]).toLowerCase().includes(q))
      .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v[0])}${v[1] ? `<br><i>Beispiel: ${esc(v[1])}</i>` : ''}</dd>`).join('');
  }

  let tourIdx = 0;
  function tour(start) {
    if (start) tourIdx = 0;
    $$('.tour-hl').forEach(e => e.classList.remove('tour-hl'));
    const step = D.TOUR[tourIdx];
    if (!step) { $('#tourBox').classList.add('hidden'); sim().tourDone = true; Store.save(); return; }
    $('#tourBox').classList.remove('hidden');
    $('#tourStep').textContent = `Schritt ${tourIdx + 1} von ${D.TOUR.length}`;
    $('#tourTitle').textContent = step.title;
    $('#tourText').textContent = step.text;
    $('#tourPrev').disabled = tourIdx === 0;
    $('#tourNext').textContent = tourIdx === D.TOUR.length - 1 ? 'Los geht’s!' : 'Weiter';
    if (step.sel) {
      const el = $(step.sel);
      if (el) { el.classList.add('tour-hl'); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    }
  }

  function openTariff() {
    const T = tariff();
    $('#tblTiers tbody').innerHTML = T.tiers.map(([lim, fee], i) => `<tr>
      <td>${lim == null ? 'darüber' : `<input type="number" step="any" data-tier-lim="${i}" value="${lim}">`}</td>
      <td><input type="number" step="any" data-tier-fee="${i}" value="${fee}"></td></tr>`).join('');
    const f = $('#formTariff');
    for (const k of ['stampCH', 'stampForeign', 'exchCH', 'secSell', 'fxPct', 'cryptoPct']) f[k].value = T[k];
    $('#dlgTariff').showModal();
  }

  /* ================= Ereignisse ================= */
  $('#formSimStart').addEventListener('submit', e => {
    e.preventDefault();
    const cap = parseFloat(e.target.capital.value);
    if (!(cap >= 1000)) return;
    S.sim = { started: Date.now(), startCapital: cap, cash: cap, trades: [], orders: [], snapshots: [{ d: today(), value: cap, bench: cap }], benchStart: null, tariff: JSON.parse(JSON.stringify(D.DEFAULT_TARIFF)), tourDone: false };
    Store.save();
    render();
    refresh();
    setTimeout(() => tour(true), 300);
  });

  document.addEventListener('click', e => {
    const tEl = e.target.closest('.term');
    if (tEl) { e.preventDefault(); showTerm(tEl.dataset.term); return; }
    const b = e.target.closest('button');
    if (!b || !$('#tab-sim').contains(b)) return;
    if (b.dataset.cat) { cat = b.dataset.cat; search = ''; $('#simSearch').value = ''; renderCats(); renderList(); return; }
    if (b.dataset.inst) { selectInst(INSTR[b.dataset.inst]); return; }
    if (b.dataset.side && b.closest('#tkSide')) { ticket.side = b.dataset.side; ticket.limit = ''; resetLimit(); updatePreview(); return; }
    if (b.dataset.type && b.closest('#tkType')) { ticket.type = b.dataset.type; ticket.limit = ''; resetLimit(); updatePreview(); return; }
    if (b.id === 'tkSubmit') { submitOrder(parseFloat(b.dataset.qty)); return; }
    if (b.id === 'btnBackApply') { applyBack(); return; }
    if (b.id === 'tkSignal') {
      const i = selected;
      const item = i.cat === 'CRYPTO' ? { assetClass: 'crypto', symbol: i.id, exchange: '', currency: 'CHF' }
        : i.cat === 'CH' ? (sixBlocked && i.adr ? { assetClass: 'stock', symbol: i.adr[0], exchange: '', currency: 'USD' } : { assetClass: 'stock', symbol: i.td, exchange: 'SIX', currency: 'CHF' })
          : { assetClass: i.cat === 'ETF' ? 'etf' : 'stock', symbol: i.td, exchange: '', currency: 'USD' };
      if (window.App) App.analyze(item);
      return;
    }
    if (b.dataset.trade) {
      selectInst(INSTR[b.dataset.trade]);
      ticket.side = b.dataset.side; ticket.limit = ''; resetLimit(); updatePreview();
      $('#simTicket').scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (b.dataset.cancel) {
      const o = sim().orders.find(x => x.id === b.dataset.cancel);
      if (o) { o.status = 'cancelled'; Store.save(); render(); toast('Auftrag gelöscht.'); }
    }
  });

  function resetLimit() {
    const p = selected && priceOf(selected.id);
    const el = $('#tkLimit');
    if (el && p) el.value = +(p * (ticket.type === 'stop' ? 0.9 : ticket.side === 'buy' ? 0.98 : 1.05)).toPrecision(5);
  }

  async function selectInst(inst) {
    selected = inst;
    ticket.limit = '';
    if (ticket.side === 'sell' && !positions().some(p => p.id === inst.id && p.qty > 0)) { ticket.side = 'buy'; if (ticket.type === 'stop') ticket.type = 'market'; }
    renderList();
    $('#simTicketBody').dataset.inst = '';
    renderTicket(false);
    if (!fx) fx = await Api.getFx();
    if (!quotes[inst.id] || quotes[inst.id].error || Date.now() - (quotes[inst.id].ts || 0) > 4 * 60000) {
      await loadQuote(inst);
      if (selected === inst) { renderList(); $('#simTicketBody').dataset.inst = ''; renderTicket(false); renderHint(); }
    }
  }

  $('#simTicketBody').addEventListener('input', e => {
    if (e.target.id === 'tkMode') {
      const p = priceOf(selected.id), r = chfPer(selected.ccy);
      if (p && r) {
        if (e.target.value === 'qty') $('#tkQty').value = isCrypto(selected) ? +(ticket.amount / (p * r)).toFixed(6) : Math.max(1, Math.floor(ticket.amount / (p * r)));
        else $('#tkAmount').value = Math.round(ticket.qty * p * r / 100) * 100 || 1000;
      }
    }
    updatePreview();
  });
  $('#simSearch').addEventListener('input', e => { search = e.target.value; renderList(); });
  $('#btnSimRefresh').addEventListener('click', () => refresh());
  $('#btnLexikon').addEventListener('click', () => { $('#lexSearch').value = ''; renderLexikon(); $('#dlgLexikon').showModal(); });
  $('#lexSearch').addEventListener('input', renderLexikon);
  $('#btnTour').addEventListener('click', () => tour(true));
  $('#tourNext').addEventListener('click', () => { tourIdx++; tour(); });
  $('#tourPrev').addEventListener('click', () => { tourIdx = Math.max(0, tourIdx - 1); tour(); });
  $('#tourSkip').addEventListener('click', () => { tourIdx = D.TOUR.length; tour(); });
  $('#btnTariff').addEventListener('click', openTariff);
  $('#btnTariffDefault').addEventListener('click', () => { sim().tariff = JSON.parse(JSON.stringify(D.DEFAULT_TARIFF)); Store.save(); $('#dlgTariff').close(); openTariff(); });
  $('#formTariff').addEventListener('submit', e => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    const T = sim().tariff = sim().tariff || JSON.parse(JSON.stringify(D.DEFAULT_TARIFF));
    T.tiers = T.tiers.map(([lim, fee], i) => {
      const l = $(`[data-tier-lim="${i}"]`), f = $(`[data-tier-fee="${i}"]`);
      return [l ? parseFloat(l.value) || lim : null, parseFloat(f.value) >= 0 ? parseFloat(f.value) : fee];
    });
    for (const k of ['stampCH', 'stampForeign', 'exchCH', 'secSell', 'fxPct', 'cryptoPct']) { const v = parseFloat(e.target[k].value); if (v >= 0) T[k] = v; }
    Store.save();
    toast('Gebührentarif gespeichert', 'ok');
    render();
  });
  $('#btnSimReset').addEventListener('click', () => {
    if (!confirm('Übungsdepot wirklich zurücksetzen? Alle Käufe, Verkäufe und Aufträge der Simulation werden gelöscht.')) return;
    S.sim = null;
    selected = null;
    Store.save();
    render();
  });
  window.addEventListener('resize', () => { clearTimeout(drawChart.t); drawChart.t = setTimeout(drawChart, 150); });

  /* Tab-Wechsel: beim Öffnen rendern und einmalig Kurse laden */
  let loadedOnce = false;
  $$('.tab').forEach(t => t.addEventListener('click', () => {
    if (t.dataset.tab !== 'sim') return;
    render();
    if (sim() && !loadedOnce) { loadedOnce = true; refresh(); }
    if (sim() && !sim().tourDone) setTimeout(() => tour(true), 300);
  }));


  /* ================= ZEITREISE: rückwirkend gekauft ================= */
  let backResult = null;
  const isoDate = d => d.toISOString().slice(0, 10);
  const fmtD = d => new Date(d + 'T12:00:00').toLocaleDateString('de-CH');

  /** Portfolio-Position → Titel aus dem Katalog oder generischer Titel */
  function instFromPortfolio(p) {
    const sym = p.symbol.toUpperCase();
    const hit = D.INSTRUMENTS.find(i => (i.id === sym || i.td === sym) && i.ccy === p.currency &&
      (p.assetClass === 'crypto') === (i.cat === 'CRYPTO'));
    if (hit) return hit;
    const ch = p.exchange === 'SIX' || p.currency === 'CHF';
    return {
      id: sym, name: p.name || sym, generic: true, ccy: p.currency, dom: ch ? 'CH' : 'X',
      cat: p.assetClass === 'crypto' ? 'CRYPTO' : ch ? 'CH' : p.assetClass === 'etf' ? 'ETF' : 'US',
      hist: { assetClass: p.assetClass, symbol: sym, exchange: p.exchange, currency: p.currency }
    };
  }

  function rateAt(pts, d) {
    let r = pts[0][1];
    for (const [pd, v] of pts) { if (pd <= d) r = v; else break; }
    return r;
  }

  /** Kursreihe ab `start`: [{ d, price (Handelswährung), rate (CHF je Einheit) }] */
  async function seriesFor(inst, start, fxStart, fxMemo) {
    let ser, ccy = inst.ccy, factor = 1, approx = false;
    if (inst.generic) ser = await Api.getSeries(inst.hist);
    else if (isCrypto(inst)) ser = await Api.getSeries({ assetClass: 'crypto', symbol: inst.id, exchange: '', currency: 'CHF' });
    else if (inst.cat === 'CH') {
      try {
        if (sixBlocked) throw new Error('SIX gesperrt');
        ser = await Api.getSeries({ assetClass: 'stock', symbol: inst.td, exchange: 'SIX', currency: 'CHF' });
      } catch (e) {
        if (/Abfragelimit|API-Key/i.test(e.message) || !inst.adr) throw e;
        sixBlocked = true;
        ser = await Api.getSeries({ assetClass: 'stock', symbol: inst.adr[0], exchange: '', currency: 'USD' });
        ccy = 'USD'; factor = 1 / inst.adr[1]; approx = true;
      }
    } else ser = await Api.getSeries({ assetClass: inst.cat === 'ETF' ? 'etf' : 'stock', symbol: inst.td, exchange: '', currency: 'USD' });

    let fxPts = null, fxApprox = false;
    if (ccy !== 'CHF') {
      if (!fxMemo[ccy]) {
        try { fxMemo[ccy] = await Api.getFxSeries(ccy, fxStart); }
        catch { const r = chfPer(ccy); if (r == null) throw new Error(`Wechselkurs ${ccy} fehlt`); fxMemo[ccy] = [[fxStart, r]]; fxApprox = true; }
      }
      fxPts = fxMemo[ccy];
    }
    const pts = [];
    ser.dates.forEach((d, i) => {
      if (d < start) return;
      const fxr = fxPts ? rateAt(fxPts, d) : 1;
      if (approx) pts.push({ d, price: ser.closes[i] * factor * fxr, rate: 1 });
      else pts.push({ d, price: ser.closes[i], rate: inst.ccy === 'CHF' ? 1 : fxr });
    });
    return { pts, approx, fxApprox };
  }

  function valueAt(row, d) {
    let p = row.pts[0];
    for (const x of row.pts) { if (x.d <= d) p = x; else break; }
    return row.qty * p.price * p.rate;
  }

  async function runBack(form, preNote = '') {
    const days = +form.days.value, source = form.source.value, basis = form.basis.value;
    const out = $('#backOut');
    const btn = $('#btnBack');
    if (!fx) fx = await Api.getFx();
    let items = [], skipped = [];
    let note = '';
    if (source === 'sim') {
      const held = sim() ? positions().filter(p => p.qty > 0) : [];
      const pending = sim() ? openOrders().filter(o => o.side === 'buy' && !held.some(p => p.id === o.inst)) : [];
      items = held.map(p => ({ inst: INSTR[p.id], qty: p.qty, cost: p.cost }));
      for (const o of pending) {
        const pr = o.limit || priceOf(o.inst);
        const c = pr ? costs(INSTR[o.inst], 'buy', o.qty, pr) : null;
        if (!items.some(i => i.inst.id === o.inst)) items.push({ inst: INSTR[o.inst], qty: o.qty, cost: c ? c.cash : 0 });
      }
      if (pending.length) note = `Offene Kaufaufträge mitgerechnet: ${pending.map(o => INSTR[o.inst].name).join(', ')} (noch nicht ausgeführt, z.B. weil die Börse geschlossen war).`;
      if (!items.length) {
        if (Store.computePositions(S.transactions).some(p => p.qty > 0)) {
          form.source.value = 'portfolio';
          note = 'Dein Übungsdepot ist leer, darum wurden die Titel aus deinem Portfolio verwendet.';
          return runBack(form, note);
        }
        out.innerHTML = '<p class="warn">Weder im Übungsdepot noch im Portfolio sind Titel eingetragen. Kaufe im Übungsdepot zuerst einen Titel (z.B. Nvidia unter «USA») oder erfasse ihn im Tab «Portfolio».</p>';
        return;
      }
    } else {
      const ps = Store.computePositions(S.transactions).filter(p => p.qty > 0);
      skipped = ps.filter(p => p.assetClass === 'derivative').map(p => [p.symbol, 'Derivate haben keine Kurshistorie']);
      items = ps.filter(p => p.assetClass !== 'derivative').map(p => ({ inst: instFromPortfolio(p), qty: p.qty, cost: p.cost * (chfPer(p.currency) ?? 1) }));
      if (!items.length && !skipped.length && sim() && (positions().some(p => p.qty > 0) || openOrders().some(o => o.side === 'buy'))) {
        form.source.value = 'sim';
        return runBack(form, 'Dein Portfolio ist leer, darum wurden die Titel aus deinem Übungsdepot verwendet.');
      }
      if (!items.length) { out.innerHTML = '<p class="warn">In deinem Portfolio sind keine Titel eingetragen (Tab «Portfolio»).</p>'; return; }
    }

    const startD = new Date(); startD.setDate(startD.getDate() - days);
    const start = isoDate(startD);
    const fxStartD = new Date(startD); fxStartD.setDate(fxStartD.getDate() - 7);
    const fxStart = isoDate(fxStartD);
    const fxMemo = {};
    btn.disabled = true;
    const rows = [];
    try {
      for (const [n, it] of items.entries()) {
        btn.textContent = `Lade Kursverlauf ${n + 1}/${items.length} …`;
        try {
          const { pts, approx, fxApprox } = await seriesFor(it.inst, start, fxStart, fxMemo);
          if (!pts.length) { skipped.push([it.inst.name, 'keine Kurse im Zeitraum']); continue; }
          const buy = pts[0], last = pts[pts.length - 1];
          let qty = it.qty;
          if (basis === 'amount') {
            const unit = buy.price * buy.rate;
            qty = isCrypto(it.inst) ? Math.floor(it.cost / unit / 1.01 * 1e6) / 1e6 : Math.floor((it.cost - tierFee(it.cost, tariff().tiers)) / (unit * 1.012));
          }
          if (!(qty > 0)) { skipped.push([it.inst.name, 'Betrag reicht nicht für 1 Stück']); continue; }
          const buyC = costs(it.inst, 'buy', qty, buy.price, buy.rate);
          const sellC = costs(it.inst, 'sell', qty, last.price, last.rate);
          rows.push({ inst: it.inst, qty, pts, buy, last, buyC, sellC, approx, fxApprox, valueNow: qty * last.price * last.rate });
        } catch (e) { skipped.push([it.inst.name, e.message]); }
      }
      let bench = null;
      try {
        btn.textContent = 'Lade Vergleich Schweizer Markt …';
        const b = await seriesFor(INSTR.EWL, start, fxStart, fxMemo);
        if (b.pts.length) bench = b.pts.map(p => ({ d: p.d, v: p.price * p.rate }));
      } catch { /* ohne Vergleich */ }
      if (!rows.length) {
        out.innerHTML = `<p class="warn">Für keinen Titel waren historische Kurse verfügbar.</p>${skippedHtml(skipped)}${S.settings.twelveKey ? '' : '<p class="muted">Hinweis: Für Aktien und ETFs ist ein Twelve-Data-API-Key nötig (Einstellungen &amp; Daten).</p>'}`;
        return;
      }
      const dates = [...new Set(rows.flatMap(r => r.pts.map(p => p.d)))].sort();
      const invested = rows.reduce((a, r) => a + r.buyC.cash, 0);
      const values = dates.map(d => rows.reduce((a, r) => a + valueAt(r, d), 0));
      const benchVals = bench ? dates.map(d => { let v = bench[0].v; for (const x of bench) { if (x.d <= d) v = x.v; else break; } return invested * v / bench[0].v; }) : null;
      let peak = -Infinity, maxDD = 0, ddDate = null;
      values.forEach((v, i) => { peak = Math.max(peak, v); const dd = v / peak - 1; if (dd < maxDD) { maxDD = dd; ddDate = dates[i]; } });
      backResult = { note: [preNote, note].filter(Boolean).join(' '), days, source, basis, start, rows, skipped, dates, values, benchVals, bench, invested, maxDD, ddDate };
      renderBack();
    } finally {
      btn.disabled = false; btn.textContent = 'Zeitreise berechnen'; delete btn.dataset.lbl;
    }
  }

  function skippedHtml(sk) {
    return sk.length ? `<p class="notice">⚠ Nicht berücksichtigt: ${sk.map(([n, w]) => `<b>${esc(n)}</b> (${esc(w)})`).join(' · ')}</p>` : '';
  }

  function renderBack() {
    const r = backResult;
    const valueNow = r.rows.reduce((a, x) => a + x.valueNow, 0);
    const netNow = r.rows.reduce((a, x) => a + x.sellC.cash, 0);
    const gain = netNow - r.invested, gainPct = gain / r.invested * 100;
    const fees = r.rows.reduce((a, x) => a + x.buyC.total + x.sellC.total, 0);
    const benchNow = r.benchVals ? r.benchVals[r.benchVals.length - 1] : null;
    const benchPct = benchNow != null ? (benchNow / r.invested - 1) * 100 : null;
    const minV = Math.min(...r.values), minIdx = r.values.indexOf(minV);
    const k = (l, v, sub = '') => `<div class="kpi"><span class="kpi-label">${l}</span><span class="kpi-value">${v}</span>${sub ? `<span class="kpi-sub">${sub}</span>` : ''}</div>`;
    const firstBuy = r.rows.map(x => x.buy.d).sort()[0];
    const generic = r.rows.filter(x => x.inst.generic).length;

    let compare = '';
    if (benchPct != null) compare = gainPct >= benchPct
      ? `Damit warst du <b>besser als der Schweizer Aktienmarkt</b> (${pct(benchPct)} im gleichen Zeitraum, ohne Gebühren).`
      : `Der Schweizer Aktienmarkt hätte im gleichen Zeitraum ${pct(benchPct)} gebracht (ohne Gebühren). Ein einfacher Index-ETF wäre also besser gewesen.`;

    $('#backOut').innerHTML = `${r.note ? `<p class="notice">ℹ ${esc(r.note)}</p>` : ''}
      <div class="back-verdict ${gain >= 0 ? 'up' : 'down'}">
        <b>${gain >= 0 ? '📈' : '📉'} Hättest du am ${fmtD(firstBuy)} gekauft, hättest du heute nach allen Kosten ${gain >= 0 ? 'einen Gewinn' : 'einen Verlust'} von ${sChf(gain)} (${pct(gainPct)}).</b>
        <p>${compare}</p>
        <p>Zwischendurch lag dein Depot bis zu <b>${pct(r.maxDD * 100)}</b> unter seinem bisherigen Höchststand${r.ddDate ? ` (am ${fmtD(r.ddDate)})` : ''}. Solche Rückschläge muss man aushalten können, ohne in Panik zu verkaufen.</p>
        <p>Gebühren für Kauf und Verkauf zusammen: <b>${chf(fees)}</b> (${nf(2).format(fees / r.invested * 100)} % des Einsatzes).</p>
      </div>
      <div class="back-summary">
        ${k('Investiert damals', chf(r.invested), 'inkl. Kaufgebühren')}
        ${k('Wert heute', chf(valueNow), 'letzter Schlusskurs')}
        ${k(term('Netto-Erlös', 'Netto bei Verkauf'), chf(netNow), 'nach Verkaufsgebühren')}
        ${k('Ergebnis nach Kosten', `<span class="${cls(gain)}">${sChf(gain)}</span>`, `<span class="${cls(gainPct)}">${pct(gainPct)}</span>`)}
        ${k(term('Benchmark', 'Schweizer Markt'), benchPct == null ? '–' : `<span class="${cls(benchPct)}">${pct(benchPct)}</span>`, 'gleicher Betrag, ohne Gebühren')}
        ${k('Tiefster Stand', chf(minV), `am ${fmtD(r.dates[minIdx])}`)}
      </div>
      <div class="card-head">
        <h3>Verlauf Tag für Tag (Wert deiner Titel in CHF)</h3>
        <div class="legend"><span><i style="background:var(--accent)"></i>Deine Titel</span><span><i style="background:var(--c-sma200)"></i>Schweizer Markt</span><span><i style="background:var(--ink-soft)"></i>Einsatz inkl. Kaufgebühren</span></div>
      </div>
      <canvas id="chartBack" height="260"></canvas>
      <div class="table-wrap mt">
        <table class="table">
          <thead><tr><th>Titel</th><th>Gekauft am</th><th class="num">Stück</th><th class="num">Kurs damals</th><th class="num">Kurs heute</th><th class="num">Kurs-Veränderung</th><th class="num">${term('Währungswechsel', 'Währungseffekt')}</th><th class="num">${term('Einstandspreis', 'Einstand')}</th><th class="num">Netto heute</th><th class="num">G/V nach Kosten</th></tr></thead>
          <tbody>${r.rows.sort((a, b) => (b.sellC.cash - b.buyC.cash) - (a.sellC.cash - a.buyC.cash)).map(x => {
            const g = x.sellC.cash - x.buyC.cash;
            const chg = (x.last.price / x.buy.price - 1) * 100;
            const fxEff = x.inst.ccy !== 'CHF' ? (x.last.rate / x.buy.rate - 1) * 100 : null;
            return `<tr>
              <td><span class="sym">${esc(x.inst.name)}</span><span class="sub">${esc(x.inst.id)} · ${x.inst.ccy}${x.approx ? ' · ≈ über New York' : ''}${x.inst.generic ? ' · nur Rückblick' : ''}</span></td>
              <td>${fmtD(x.buy.d)}</td>
              <td class="num">${qf(x.qty, isCrypto(x.inst))}</td>
              <td class="num">${px(x.buy.price)} ${x.inst.ccy}</td>
              <td class="num">${px(x.last.price)} ${x.inst.ccy}</td>
              <td class="num ${cls(chg)}">${pct(chg)}</td>
              <td class="num ${cls(fxEff)}">${fxEff == null ? '–' : pct(fxEff)}</td>
              <td class="num">${chf(x.buyC.cash)}</td>
              <td class="num">${chf(x.sellC.cash)}</td>
              <td class="num ${cls(g)}">${sChf(g)}<span class="sub">${pct(g / x.buyC.cash * 100)}</span></td></tr>`;
          }).join('')}</tbody>
        </table>
      </div>
      ${skippedHtml(r.skipped)}
      <p class="muted small">Gerechnet mit Tagesschlusskursen und EZB-Wechselkursen. Dividenden sind nicht enthalten. ${r.rows.some(x => x.fxApprox) ? 'Für einzelne Währungen fehlten historische Wechselkurse, dort wurde der heutige Kurs verwendet.' : ''}</p>
      ${r.rows.length - generic > 0 ? `<button type="button" class="btn btn-primary mt" id="btnBackApply">Übungsdepot auf diesen Stand setzen (Start am ${fmtD(r.start)})</button>
      <p class="muted small">Dein Übungsdepot wird so neu aufgebaut, als hättest du diese Käufe damals gemacht. Ab dann übst du mit echten Kursen weiter. ${generic ? `${generic} Titel aus deinem Portfolio sind nicht im Übungskatalog und werden dabei weggelassen.` : ''}</p>` : ''}`;
    drawBack();
  }

  function drawBack() {
    const c = $('#chartBack');
    if (!c || !backResult || !$('#simBack').open || !$('#tab-sim').classList.contains('active')) return;
    const r = backResult;
    const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const series = [{ data: r.dates.map(() => r.invested), color: css('--ink-soft'), width: 1 }];
    if (r.benchVals) series.push({ data: r.benchVals, color: css('--c-sma200'), width: 1.5 });
    series.push({ data: r.values, color: css('--accent'), width: 2.2 });
    Charts.multiLine(c, r.dates.map(d => fmtD(d).slice(0, 5)), series);
  }

  function applyBack() {
    const r = backResult;
    const rows = r.rows.filter(x => !x.inst.generic);
    if (!rows.length) return;
    const totalCost = rows.reduce((a, x) => a + x.buyC.cash, 0);
    let cap = sim() ? sim().startCapital : 10000;
    if (totalCost > cap) cap = Math.ceil(totalCost / 1000) * 1000;
    if (!confirm(`Übungsdepot neu aufbauen, als hättest du am ${fmtD(r.start)} mit ${chf(cap, 0)} gestartet und diese ${rows.length} Titel gekauft?\n\nDein bisheriges Übungsdepot (Käufe, Verkäufe, Aufträge) wird dabei ersetzt.`)) return;
    const cash = r2(cap - totalCost);
    const trades = rows.map(x => ({
      id: Store.uid(), ts: new Date(x.buy.d + 'T16:00:00').getTime(), inst: x.inst.id, side: 'buy', type: 'market', qty: x.qty,
      price: x.buy.price, ccy: x.inst.ccy, rate: x.buy.rate, value: r2(x.buyC.value),
      fees: { courtage: x.buyC.courtage, stamp: x.buyC.stamp, exch: x.buyC.exch, fx: x.buyC.fx, crypto: x.buyC.crypto, total: x.buyC.total },
      cash: x.buyC.cash, approx: x.approx
    }));
    const b0 = r.bench ? r.bench[0].v : null;
    const snapshots = r.dates.map(d => {
      const v = cash + rows.reduce((a, x) => a + valueAt(x, d), 0);
      let bv = null;
      if (r.bench) { let e = b0; for (const p of r.bench) { if (p.d <= d) e = p.v; else break; } bv = r2(cap * e / b0); }
      return { d, value: r2(v), bench: bv };
    });
    snapshots.unshift({ d: r.start, value: cap, bench: r.bench ? cap : null });
    S.sim = {
      started: new Date(r.start + 'T09:00:00').getTime(), startCapital: cap, cash, trades, orders: [], snapshots,
      benchStart: r.bench ? { price: b0, date: r.start } : null,
      tariff: (sim() && sim().tariff) || JSON.parse(JSON.stringify(D.DEFAULT_TARIFF)), tourDone: true, backdated: r.days
    };
    Store.save();
    $('#simBack').open = false;
    toast(`⏪ Übungsdepot zurückdatiert auf den ${fmtD(r.start)}. Viel Spass beim Weiterüben!`, 'ok');
    render();
    refresh();
  }

  $('#formBack').addEventListener('submit', e => { e.preventDefault(); runBack(e.target); });
  /* Countdown anzeigen, wenn auf das Twelve-Data-Limit gewartet wird */
  let backLabel = '';
  window.addEventListener('td-wait', e => {
    const b = $('#btnBack'), r = $('#btnSimRefresh');
    for (const btn of [b, r]) {
      if (!btn.disabled) continue;
      if (e.detail > 0) { if (!btn.dataset.lbl) btn.dataset.lbl = btn.textContent; btn.textContent = `⏳ Abfragelimit (8/Min.): weiter in ${e.detail} s …`; }
      else if (btn.dataset.lbl) { btn.textContent = btn.dataset.lbl; delete btn.dataset.lbl; }
    }
  });
  $('#simBack').addEventListener('toggle', () => {
    if (!$('#simBack').open) return;
    const f = $('#formBack');
    const hasSim = sim() && (positions().some(p => p.qty > 0) || openOrders().some(o => o.side === 'buy'));
    if (!backResult) f.source.value = hasSim ? 'sim' : 'portfolio';
    drawBack();
  });
  window.addEventListener('resize', () => { clearTimeout(drawBack.t); drawBack.t = setTimeout(drawBack, 150); });

  if (!selected) selected = INSTR.VT;
  render();
  window.Sim = { refresh, render, isActive: () => $('#tab-sim').classList.contains('active') };
})();
