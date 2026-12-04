/* EXChange – Oberfläche und Ablauf */
(function () {
  'use strict';

  const S = Store.state;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  const CLASS_LABEL = { stock: 'Aktie', etf: 'ETF / Fonds', crypto: 'Krypto', derivative: 'Derivat' };
  const quotes = {};          // posKey → Kursobjekt oder { error }
  let fx = Api.cachedFx() || { base: S.settings.baseCcy, rates: { [S.settings.baseCcy]: 1 } };
  let lastAnalysis = null;
  let refreshTimer = null;
  let refreshing = false;

  /* ---------- Formatierung ---------- */
  const nf = (dec) => new Intl.NumberFormat('de-CH', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  function num(v, dec) {
    if (v == null || !isFinite(v)) return '–';
    if (dec == null) {
      const a = Math.abs(v);
      dec = a >= 1000 ? 2 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6;
    }
    return nf(dec).format(v);
  }
  const qtyFmt = v => (v == null ? '–' : new Intl.NumberFormat('de-CH', { maximumFractionDigits: 8 }).format(v));
  const money = (v, ccy, dec = 2) => (v == null || !isFinite(v) ? '–' : `${num(v, dec)} ${ccy}`);
  const signed = (v, ccy, dec = 2) => (v == null || !isFinite(v) ? '–' : `${v > 0 ? '+' : ''}${num(v, dec)}${ccy ? ' ' + ccy : ''}`);
  const pct = v => (v == null || !isFinite(v) ? '–' : `${v > 0 ? '+' : ''}${nf(2).format(v)} %`);
  const cls = v => (v == null || !isFinite(v) || v === 0 ? '' : v > 0 ? 'up' : 'down');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const base = () => S.settings.baseCcy;
  const today = () => new Date().toISOString().slice(0, 10);

  function toast(msg, type = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), type === 'alert' ? 12000 : 4500);
  }

  /* ---------- Grundaufbau ---------- */
  function fillCcySelects() {
    const opts = Store.CURRENCIES.map(c => `<option>${c}</option>`).join('');
    $$('.ccySelect, #sigCcy, #calcCcy').forEach(s => { const v = s.value; s.innerHTML = opts; if (v) s.value = v; });
    $('#sigCcy').value = 'USD';
    $$('.baseCcy').forEach(e => { e.textContent = base(); });
  }

  function initTabs() {
    $$('.tab').forEach(t => t.addEventListener('click', () => showTab(t.dataset.tab)));
  }
  function showTab(name) {
    $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    $$('.panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + name));
    if (name === 'signale' && lastAnalysis) drawCharts();
    if (name === 'daten') renderFxTable();
  }

  /* ================= PORTFOLIO ================= */
  function positions() { return Store.computePositions(S.transactions); }

  function renderPortfolio() {
    const all = positions();
    const open = all.filter(p => p.qty > 0);
    const tbody = $('#tblPositions tbody');
    let totVal = 0, totCost = 0, totUnreal = 0, totDay = 0, totReal = 0, missing = 0;
    const byClass = {}, byCcy = {};

    tbody.innerHTML = open.map(p => {
      const q = quotes[p.key];
      const price = q && !q.error ? q.price : (q && q.price) || null;
      const value = price != null ? price * p.qty : null;
      const valueBase = Api.toBase(value, p.currency, fx);
      const unreal = value != null ? value - p.cost : null;
      const unrealPct = unreal != null && p.cost > 0 ? (unreal / p.cost) * 100 : null;
      const chg = q && q.changePct != null && isFinite(q.changePct) ? q.changePct : null;
      if (valueBase != null) {
        totVal += valueBase;
        totCost += Api.toBase(p.cost, p.currency, fx);
        totUnreal += Api.toBase(unreal, p.currency, fx);
        if (chg != null) totDay += valueBase - valueBase / (1 + chg / 100);
        byClass[p.assetClass] = (byClass[p.assetClass] || 0) + valueBase;
        byCcy[p.currency] = (byCcy[p.currency] || 0) + valueBase;
      } else missing++;

      let badge = '';
      if (!q) badge = '<span class="badge">…</span>';
      else if (q.source === 'manuell') badge = `<span class="badge manual" title="${esc(q.error || '')}">manuell</span>`;
      else if (q.source === 'cache') badge = `<span class="badge manual" title="${esc(q.error)}">Cache</span>`;
      else if (q.error) badge = `<span class="badge err" title="${esc(q.error)}">kein Kurs</span>`;
      if (q && q.warn) badge += ` <span class="badge err" title="${esc(q.warn)}">Whg?</span>`;

      return `<tr>
        <td><span class="sym">${esc(p.symbol)}</span> ${badge}<span class="sub">${esc(p.name || '')}${p.exchange ? ' · ' + esc(p.exchange) : ''}${q && q.error && q.source !== 'manuell' ? ' · ' + esc(q.error) : ''}</span></td>
        <td>${CLASS_LABEL[p.assetClass]}</td>
        <td class="num">${qtyFmt(p.qty)}</td>
        <td class="num">${num(p.avg)}</td>
        <td class="num">${num(price)}</td>
        <td class="num ${cls(chg)}">${pct(chg)}</td>
        <td class="num">${money(value, p.currency)}</td>
        <td class="num">${num(valueBase, 2)}</td>
        <td class="num ${cls(unreal)}">${signed(unreal, p.currency)}</td>
        <td class="num ${cls(unrealPct)}">${pct(unrealPct)}</td>
        <td><div class="row-actions">
          <button class="icon-btn" data-act="buy" data-key="${esc(p.key)}" title="Nachkaufen">＋</button>
          <button class="icon-btn" data-act="sell" data-key="${esc(p.key)}" title="Verkaufen">−</button>
          <button class="icon-btn" data-act="price" data-key="${esc(p.key)}" title="Kurs manuell setzen">✎</button>
          ${p.assetClass !== 'derivative' ? `<button class="icon-btn" data-act="analyze" data-key="${esc(p.key)}" title="Signale anzeigen">📈</button>` : ''}
        </div></td>
      </tr>`;
    }).join('');

    for (const p of all) {
      const r = Api.toBase(p.realized, p.currency, fx);
      if (r != null) totReal += r;
    }

    $('#emptyPositions').classList.toggle('hidden', open.length > 0);
    const B = base();
    $('#kpiValue').innerHTML = money(totVal, B) + (missing ? `<span class="kpi-sub">${missing} Position(en) ohne Kurs/Wechselkurs</span>` : '');
    $('#kpiCost').textContent = money(totCost, B);
    $('#kpiUnreal').innerHTML = `<span class="${cls(totUnreal)}">${signed(totUnreal, B)}</span><span class="kpi-sub">${totCost > 0 ? pct((totUnreal / totCost) * 100) : ''}</span>`;
    $('#kpiReal').innerHTML = `<span class="${cls(totReal)}">${signed(totReal, B)}</span>`;
    $('#kpiDay').innerHTML = `<span class="${cls(totDay)}">${signed(totDay, B)}</span><span class="kpi-sub">${totVal > 0 ? pct((totDay / (totVal - totDay)) * 100) : ''}</span>`;

    renderBars('#allocClass', byClass, totVal, k => CLASS_LABEL[k]);
    renderBars('#allocCcy', byCcy, totVal, k => k);
    renderTx();
    renderWatch();
    renderApiHint(open);
    fillSignalPick();
  }

  function renderBars(sel, obj, total, label) {
    const entries = Object.entries(obj).sort((a, b) => b[1] - a[1]);
    $(sel).innerHTML = entries.length ? entries.map(([k, v]) => {
      const p = total > 0 ? (v / total) * 100 : 0;
      return `<div class="bar-row"><span>${esc(label(k))}</span><div class="bar-track"><div class="bar-fill" style="width:${p.toFixed(1)}%"></div></div><span class="bar-val">${nf(1).format(p)} % · ${num(v, 0)}</span></div>`;
    }).join('') : '<p class="muted small">Keine Daten.</p>';
  }

  function renderApiHint(open) {
    const needsKey = !S.settings.twelveKey && (open.some(p => p.assetClass === 'stock' || p.assetClass === 'etf') || S.watchlist.some(w => w.assetClass === 'stock' || w.assetClass === 'etf'));
    const el = $('#apiHint');
    el.classList.toggle('hidden', !needsKey);
    el.innerHTML = needsKey ? 'Für Live-Kurse von Aktien und ETFs bitte unter <a href="#" data-goto="daten">Einstellungen</a> einen kostenlosen Twelve-Data-API-Key hinterlegen. Bis dahin kannst du Kurse manuell setzen (✎).' : '';
  }

  function renderTx() {
    const rows = [...S.transactions].sort((a, b) => b.date.localeCompare(a.date));
    $('#txCount').textContent = `(${rows.length})`;
    $('#tblTx tbody').innerHTML = rows.map(t => {
      const total = t.type === 'buy' ? t.qty * t.price + (+t.fees || 0) : t.qty * t.price - (+t.fees || 0);
      return `<tr>
        <td>${esc(t.date)}</td>
        <td><span class="badge ${t.type}">${t.type === 'buy' ? 'Kauf' : 'Verkauf'}</span></td>
        <td><span class="sym">${esc(t.symbol)}</span> <span class="muted small">${CLASS_LABEL[t.assetClass]}${t.exchange ? ' · ' + esc(t.exchange) : ''}</span></td>
        <td class="num">${qtyFmt(t.qty)}</td>
        <td class="num">${money(+t.price, t.currency, null)}</td>
        <td class="num">${num(+t.fees || 0, 2)}</td>
        <td class="num">${money(total, t.currency)}</td>
        <td class="wrap muted small">${esc(t.note || '')}</td>
        <td><button class="icon-btn" data-del-tx="${t.id}" title="Löschen">🗑</button></td>
      </tr>`;
    }).join('');
  }

  function renderWatch() {
    $('#emptyWatch').classList.toggle('hidden', S.watchlist.length > 0);
    $('#tblWatch tbody').innerHTML = S.watchlist.map(w => {
      const q = quotes[Store.posKey(w)];
      const price = q ? q.price : null;
      const near = (lvl) => price != null && lvl != null && lvl !== '' ? Math.abs(price / lvl - 1) < 0.02 : false;
      return `<tr>
        <td><span class="sym">${esc(w.symbol)}</span> <span class="muted small">${CLASS_LABEL[w.assetClass]} · ${w.currency}</span>${q && q.error && price == null ? `<span class="sub">${esc(q.error)}</span>` : ''}</td>
        <td class="num">${num(price)}</td>
        <td class="num ${cls(q && q.changePct)}">${pct(q && q.changePct)}</td>
        <td class="num ${near(w.alertBelow) ? 'up' : ''}">${w.alertBelow !== '' && w.alertBelow != null ? num(+w.alertBelow) : '–'}</td>
        <td class="num ${near(w.alertAbove) ? 'down' : ''}">${w.alertAbove !== '' && w.alertAbove != null ? num(+w.alertAbove) : '–'}</td>
        <td><div class="row-actions">
          ${w.assetClass !== 'derivative' ? `<button class="icon-btn" data-watch-analyze="${w.id}" title="Signale">📈</button>` : ''}
          <button class="icon-btn" data-watch-edit="${w.id}" title="Bearbeiten">✎</button>
          <button class="icon-btn" data-watch-del="${w.id}" title="Entfernen">🗑</button>
        </div></td>
      </tr>`;
    }).join('');
  }

  /* ---------- Kurse aktualisieren ---------- */
  async function refreshAll(force = true) {
    if (refreshing) return;
    refreshing = true;
    const btn = $('#btnRefresh');
    btn.disabled = true; btn.textContent = '⟳ Lade …';
    try {
      fx = await Api.getFx(force);
      const items = [...positions().filter(p => p.qty > 0), ...S.watchlist];
      const seen = new Set();
      for (const it of items) {
        const k = Store.posKey(it);
        if (seen.has(k)) continue;
        seen.add(k);
        try { quotes[k] = await Api.getQuote(it, force); }
        catch (e) { quotes[k] = { error: e.message }; }
        renderPortfolio();
      }
      checkAlerts();
      const t = new Date().toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
      $('#lastUpdate').textContent = `Stand ${t}` + (fx.source !== 'EZB' ? ` · Wechselkurse: ${fx.source}` : '');
    } finally {
      refreshing = false;
      btn.disabled = false; btn.textContent = '⟳ Kurse aktualisieren';
      renderPortfolio();
    }
  }

  function checkAlerts() {
    for (const w of S.watchlist) {
      const q = quotes[Store.posKey(w)];
      if (!q || q.price == null) continue;
      const st = S.alertState[w.id] || {};
      const fire = (kind, msg) => {
        if (st[kind]) return;
        st[kind] = true;
        toast(msg, 'alert');
        if ('Notification' in window && Notification.permission === 'granted') new Notification('EXChange Kursalarm', { body: msg });
      };
      const below = parseFloat(w.alertBelow), above = parseFloat(w.alertAbove);
      if (isFinite(below)) { if (q.price <= below) fire('below', `🔔 ${w.symbol} bei ${num(q.price)} ${w.currency}: Kauflimite ${num(below)} erreicht`); else st.below = false; }
      if (isFinite(above)) { if (q.price >= above) fire('above', `🔔 ${w.symbol} bei ${num(q.price)} ${w.currency}: Zielkurs ${num(above)} erreicht`); else st.above = false; }
      S.alertState[w.id] = st;
    }
    Store.save();
  }

  function setupAutoRefresh() {
    clearInterval(refreshTimer);
    const min = parseInt(S.settings.autoRefresh, 10);
    if (min > 0) refreshTimer = setInterval(() => { refreshAll(true); if (window.Sim) Sim.refresh(); }, min * 60000);
  }

  /* ---------- Transaktionen ---------- */
  function openTx(prefill = {}) {
    const f = $('#formTx');
    f.reset();
    $('#txError').textContent = '';
    f.date.value = today();
    f.currency.value = 'CHF';
    for (const [k, v] of Object.entries(prefill)) if (f[k] && v != null) f[k].value = v;
    $('#dlgTx').showModal();
  }

  $('#formTx').addEventListener('submit', e => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    const f = e.target;
    const t = {
      id: Store.uid(), type: f.type.value, date: f.date.value, assetClass: f.assetClass.value,
      symbol: f.symbol.value.trim().toUpperCase(), name: f.name.value.trim(), exchange: f.exchange.value.trim().toUpperCase(),
      currency: f.currency.value, qty: parseFloat(f.qty.value), price: parseFloat(f.price.value),
      fees: parseFloat(f.fees.value) || 0, note: f.note.value.trim()
    };
    if (!(t.qty > 0) || !(t.price >= 0)) { e.preventDefault(); $('#txError').textContent = 'Menge und Kurs müssen positiv sein.'; return; }
    if (t.type === 'sell') {
      const pos = Store.computePositions(S.transactions.filter(x => x.date <= t.date)).find(p => p.key === Store.posKey(t));
      const have = pos ? pos.qty : 0;
      if (t.qty > have + 1e-9) {
        e.preventDefault();
        $('#txError').textContent = `Verkauf nicht möglich: Bestand per ${t.date} nur ${qtyFmt(have)} ${t.symbol}. Symbol, Börse, Währung und Klasse müssen mit dem Kauf übereinstimmen.`;
        return;
      }
    }
    S.transactions.push(t);
    Store.save();
    toast(`${t.type === 'buy' ? 'Kauf' : 'Verkauf'} ${qtyFmt(t.qty)} ${t.symbol} gespeichert`, 'ok');
    const k = Store.posKey(t);
    renderPortfolio();
    if (!quotes[k] || quotes[k].error) {
      Api.getQuote(t).then(q => { quotes[k] = q; }).catch(err => { quotes[k] = { error: err.message }; }).finally(renderPortfolio);
    }
  });

  function deleteTx(id) {
    const t = S.transactions.find(x => x.id === id);
    if (!t || !confirm(`Transaktion ${t.type === 'buy' ? 'Kauf' : 'Verkauf'} ${t.symbol} vom ${t.date} löschen?`)) return;
    S.transactions = S.transactions.filter(x => x.id !== id);
    Store.state.transactions = S.transactions;
    Store.save();
    renderPortfolio();
  }

  /* ---------- Manueller Kurs ---------- */
  let priceKey = null;
  function openPrice(key) {
    priceKey = key;
    const [cl, sym, ex, ccy] = key.split('|');
    $('#priceFor').textContent = `${sym}${ex ? ' · ' + ex : ''} · ${CLASS_LABEL[cl]} · ${ccy}`;
    const f = $('#formPrice');
    f.price.value = S.manualPrices[key]?.price ?? quotes[key]?.price ?? '';
    $('#dlgPrice').showModal();
  }
  $('#formPrice').addEventListener('submit', e => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    const p = parseFloat(e.target.price.value);
    if (!(p >= 0)) { e.preventDefault(); return; }
    S.manualPrices[priceKey] = { price: p, ts: Date.now() };
    Store.save();
    const q = quotes[priceKey];
    if (!q || q.error || q.source !== 'live') quotes[priceKey] = { price: p, changePct: null, source: 'manuell', ts: Date.now() };
    renderPortfolio();
  });

  /* ---------- Watchlist ---------- */
  let editWatchId = null;
  function openWatch(w) {
    const f = $('#formWatch');
    f.reset();
    editWatchId = w ? w.id : null;
    f.currency.value = 'USD';
    if (w) for (const k of ['assetClass', 'symbol', 'exchange', 'currency', 'alertBelow', 'alertAbove']) f[k].value = w[k] ?? '';
    $('#dlgWatch').showModal();
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  }
  $('#formWatch').addEventListener('submit', e => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    const f = e.target;
    const w = {
      id: editWatchId || Store.uid(), assetClass: f.assetClass.value, symbol: f.symbol.value.trim().toUpperCase(),
      exchange: f.exchange.value.trim().toUpperCase(), currency: f.currency.value,
      alertBelow: f.alertBelow.value, alertAbove: f.alertAbove.value
    };
    const i = S.watchlist.findIndex(x => x.id === w.id);
    if (i >= 0) S.watchlist[i] = w; else S.watchlist.push(w);
    delete S.alertState[w.id];
    Store.save();
    const k = Store.posKey(w);
    renderPortfolio();
    Api.getQuote(w).then(q => { quotes[k] = q; checkAlerts(); }).catch(err => { quotes[k] = { error: err.message }; }).finally(renderPortfolio);
  });

  /* ---------- Delegierte Klicks ---------- */
  document.addEventListener('click', e => {
    const b = e.target.closest('button, a');
    if (!b) return;
    if (b.dataset.goto) { e.preventDefault(); showTab(b.dataset.goto); return; }
    if (b.dataset.delTx) return deleteTx(b.dataset.delTx);
    if (b.dataset.act) {
      const p = positions().find(x => x.key === b.dataset.key);
      if (!p) return;
      const pre = { assetClass: p.assetClass, symbol: p.symbol, name: p.name, exchange: p.exchange, currency: p.currency, price: quotes[p.key]?.price ?? '' };
      if (b.dataset.act === 'buy') openTx({ ...pre, type: 'buy' });
      if (b.dataset.act === 'sell') openTx({ ...pre, type: 'sell', qty: p.qty });
      if (b.dataset.act === 'price') openPrice(p.key);
      if (b.dataset.act === 'analyze') { showTab('signale'); runAnalysis(p); }
      return;
    }
    if (b.dataset.watchDel) {
      S.watchlist = S.watchlist.filter(w => w.id !== b.dataset.watchDel);
      Store.state.watchlist = S.watchlist;
      Store.save(); renderPortfolio(); return;
    }
    if (b.dataset.watchEdit) return openWatch(S.watchlist.find(w => w.id === b.dataset.watchEdit));
    if (b.dataset.watchAnalyze) { showTab('signale'); runAnalysis(S.watchlist.find(w => w.id === b.dataset.watchAnalyze)); return; }
    if (b.dataset.jEdit) return openTrade(S.journal.find(j => j.id === b.dataset.jEdit));
    if (b.dataset.jDel) {
      if (!confirm('Trade aus dem Journal löschen?')) return;
      S.journal = S.journal.filter(j => j.id !== b.dataset.jDel);
      Store.state.journal = S.journal;
      Store.save(); renderJournal();
    }
  });

  /* ================= SIGNALE ================= */
  function fillSignalPick() {
    const sel = $('#sigPick');
    const cur = sel.value;
    const items = [...positions().filter(p => p.qty > 0), ...S.watchlist].filter(i => i.assetClass !== 'derivative');
    const seen = new Set();
    sel.innerHTML = '<option value="">– manuell eingeben –</option>' + items.filter(i => {
      const k = Store.posKey(i); if (seen.has(k)) return false; seen.add(k); return true;
    }).map(i => `<option value="${esc(Store.posKey(i))}">${esc(i.symbol)} · ${CLASS_LABEL[i.assetClass]} · ${i.currency}${i.exchange ? ' · ' + esc(i.exchange) : ''}</option>`).join('');
    sel.value = cur;
  }

  $('#sigPick').addEventListener('change', e => {
    if (!e.target.value) return;
    const [cl, sym, ex, ccy] = e.target.value.split('|');
    $('#sigClass').value = cl; $('#sigSymbol').value = sym; $('#sigExchange').value = ex; $('#sigCcy').value = ccy;
  });

  $('#formSignal').addEventListener('submit', e => {
    e.preventDefault();
    runAnalysis({
      assetClass: $('#sigClass').value, symbol: $('#sigSymbol').value.trim().toUpperCase(),
      exchange: $('#sigExchange').value.trim().toUpperCase(), currency: $('#sigCcy').value
    });
  });

  async function runAnalysis(item) {
    if (!item) return;
    $('#sigClass').value = item.assetClass; $('#sigSymbol').value = item.symbol;
    $('#sigExchange').value = item.exchange || ''; $('#sigCcy').value = item.currency;
    const btn = $('#formSignal button[type=submit]');
    btn.disabled = true; btn.textContent = 'Lade …';
    try {
      const closes = await Api.getHistory(item);
      const a = Indicators.analyze(closes, item.assetClass === 'crypto');
      lastAnalysis = { item, a };
      renderAnalysis();
    } catch (e) {
      toast(`Analyse ${item.symbol}: ${e.message}`, 'err');
    } finally {
      btn.disabled = false; btn.textContent = 'Analysieren';
    }
  }

  function renderAnalysis() {
    const { item, a } = lastAnalysis;
    $('#sigResult').classList.remove('hidden');
    const meter = a.signals.map(s => `<span class="${s.score > 0 ? 'on-up' : s.score < 0 ? 'on-down' : ''}" title="${esc(s.name)}"></span>`).join('');
    $('#sigVerdict').innerHTML = `
      <span class="v-title">${esc(item.symbol)} · ${CLASS_LABEL[item.assetClass]} · ${num(a.price)} ${item.currency}</span>
      <span class="v-main ${a.cls}">${a.verdict}</span>
      <div class="score-meter">${meter}</div>
      <span class="v-score">Score <b class="${a.cls}">${a.score > 0 ? '+' : ''}${a.score}</b> von ±${a.maxScore} · ${a.signals.filter(s => s.score > 0).length} positiv, ${a.signals.filter(s => s.score < 0).length} negativ, ${a.signals.filter(s => s.score === 0).length} neutral</span>
      <p class="muted small">${verdictText(a)}</p>`;
    const st = a.stats;
    const rows = [
      ['Letzter Kurs', `${num(a.price)} ${item.currency}`],
      ['Hoch / Tief (Periode)', `${num(st.hi)} / ${num(st.lo)}`],
      ['Abstand zum Hoch', pct(st.fromHi * 100)],
      ['Rendite (Periode)', pct(st.ret1y * 100)],
      ['Volatilität p.a. (30 T.)', st.vol ? nf(1).format(st.vol.annual * 100) + ' %' : '–'],
      ['Typische Tagesschwankung', st.vol ? '± ' + nf(2).format(st.vol.daily * 100) + ' %' : '–'],
      ['Stop-Vorschlag (volatilitätsbasiert)', st.stop ? `${num(st.stop)} (${pct((st.stop / a.price - 1) * 100)})` : '–']
    ];
    $('#sigStats tbody').innerHTML = rows.map(r => `<tr><td class="muted">${r[0]}</td><td class="num">${r[1]}</td></tr>`).join('');
    $('#sigIndicators tbody').innerHTML = a.signals.map(s => `<tr>
      <td>${esc(s.name)}</td><td>${esc(s.value)}</td>
      <td><span class="badge ${s.score > 0 ? 'buy' : s.score < 0 ? 'sell' : ''}">${s.score > 0 ? 'Kauf' : s.score < 0 ? 'Verkauf' : 'Neutral'}</span></td>
      <td class="wrap muted small">${esc(s.text)}</td></tr>`).join('');
    drawCharts();
  }

  function verdictText(a) {
    const trendUp = a.signals[0] && a.signals[0].score > 0;
    if (a.score >= 3) return 'Mehrere Indikatoren bestätigen sich gegenseitig. Einstieg nur mit festem Stop-Loss und passender Positionsgrösse.';
    if (a.score <= -3) return 'Die Mehrheit der Indikatoren ist negativ. Bestehende Positionen prüfen (Stop nachziehen oder Teilverkauf). Neue Käufe eher abwarten.';
    if (trendUp) return 'Gemischtes Bild in einem übergeordneten Aufwärtstrend. Rücksetzer an Unterstützungen können Einstiegschancen bieten.';
    return 'Gemischtes Bild ohne klare Richtung. Abwarten, bis sich Trend und Momentum bestätigen.';
  }

  function drawCharts() {
    if (!lastAnalysis || !$('#tab-signale').classList.contains('active')) return;
    Charts.priceChart($('#chartPrice'), lastAnalysis.a.series);
    Charts.rsiChart($('#chartRsi'), lastAnalysis.a.series.rsi);
  }
  window.addEventListener('resize', () => { clearTimeout(drawCharts.t); drawCharts.t = setTimeout(drawCharts, 150); });

  $('#btnSigToCalc').addEventListener('click', () => {
    if (!lastAnalysis) return;
    const { item, a } = lastAnalysis;
    const f = $('#formCalc');
    f.ccy.value = item.currency;
    f.fx.value = round(Api.rateToBase(item.currency, fx) ?? 1, 6);
    f.entry.value = round(a.price, 6);
    if (a.stats.stop) f.stop.value = round(a.stats.stop, 6);
    if (a.stats.stop) f.target.value = round(a.price + 2 * (a.price - a.stats.stop), 6);
    f.fraction.checked = item.assetClass === 'crypto';
    f.direction.value = 'long';
    showTab('rechner');
    calc();
  });
  const round = (v, d) => +(+v).toPrecision(d);

  /* ================= POSITIONSRECHNER ================= */
  function calc() {
    const f = $('#formCalc');
    const v = n => parseFloat(f[n].value);
    const acc = v('account'), riskPct = v('riskPct'), fxr = v('fx') || 1, entry = v('entry'), stop = v('stop'),
      target = v('target'), fees = v('fees') || 0, mult = v('mult') || 1, maxPct = v('maxPct');
    const long = f.direction.value === 'long';
    const ccy = f.ccy.value, B = base();
    const out = $('#calcOut');
    if (!(entry > 0) || !(stop > 0) || !(acc > 0)) { out.innerHTML = '<p class="muted">Gib Kontogrösse, Einstiegskurs und Stop-Loss ein.</p>'; return; }
    if (long ? stop >= entry : stop <= entry) {
      out.innerHTML = `<p class="warn">Der Stop-Loss muss bei ${long ? 'Long' : 'Short'} ${long ? 'unter' : 'über'} dem Einstiegskurs liegen.</p>`; return;
    }
    const riskBudget = acc * (riskPct / 100);
    const riskPerUnit = Math.abs(entry - stop) * mult * fxr;
    const roundQ = q => (f.fraction.checked ? Math.floor(q * 1e6) / 1e6 : Math.floor(q));
    let qty = roundQ(Math.max(0, riskBudget - 2 * fees) / riskPerUnit);
    let limited = false;
    if (maxPct > 0) {
      const maxQty = roundQ((acc * maxPct / 100) / (entry * mult * fxr));
      if (maxQty < qty) { qty = maxQty; limited = true; }
    }
    const invest = qty * entry * mult * fxr;
    const riskEff = qty * riskPerUnit + 2 * fees;
    const warns = [];
    let reward = null, crv = null;
    if (target > 0) {
      if (long ? target <= entry : target >= entry) warns.push('Das Kursziel liegt auf der falschen Seite des Einstiegs.');
      else { reward = qty * Math.abs(target - entry) * mult * fxr - 2 * fees; crv = riskEff > 0 ? reward / riskEff : null; }
    }
    const be = qty > 0 ? entry + (long ? 1 : -1) * (2 * fees) / (qty * mult * fxr) : null;
    if (qty <= 0) warns.push('Mit diesem Risiko-Budget ist keine Position möglich: Stop zu weit, Gebühren zu hoch oder Konto zu klein.');
    if (limited) warns.push(`Menge durch den max. Positionsanteil von ${maxPct} % begrenzt.`);
    if (crv != null && crv < 2) warns.push(`CRV ${nf(2).format(crv)} liegt unter 2:1. Lohnt sich der Trade?`);
    if (invest > acc && mult === 1) warns.push('Investition übersteigt die Kontogrösse (Hebel/Marge nötig).');
    if (riskPct > 2) warns.push('Risiko über 2 % pro Trade ist aggressiv.');
    const minWin = crv != null && crv > 0 ? 1 / (1 + crv) * 100 : null;

    out.innerHTML = `<dl>
      <dt>Positionsgrösse</dt><dd class="big">${qtyFmt(qty)} ${mult !== 1 ? 'Kontrakte' : 'Stück'}</dd>
      <dt>Investition</dt><dd>${money(invest, B)} <span class="muted small">(${nf(1).format(invest / acc * 100)} % vom Konto)</span></dd>
      <dt>Investition in Titelwährung</dt><dd>${money(qty * entry * mult, ccy)}</dd>
      <dt>Risiko-Budget (${nf(2).format(riskPct)} %)</dt><dd>${money(riskBudget, B)}</dd>
      <dt>Effektives Risiko inkl. Gebühren</dt><dd class="down">${money(riskEff, B)}</dd>
      <dt>Abstand Stop</dt><dd>${pct((stop / entry - 1) * 100)}</dd>
      ${reward != null ? `<dt>Potenzieller Gewinn netto</dt><dd class="up">${money(reward, B)}</dd>
      <dt>Chance-Risiko-Verhältnis</dt><dd>${nf(2).format(crv)} : 1</dd>
      <dt>Nötige Trefferquote (Break-even)</dt><dd>${nf(0).format(minWin)} %</dd>` : ''}
      <dt>Break-even-Kurs inkl. Gebühren</dt><dd>${num(be)} ${ccy}</dd>
    </dl>${warns.map(w => `<p class="warn">⚠ ${esc(w)}</p>`).join('')}`;
  }
  $('#formCalc').addEventListener('input', calc);
  $('#calcCcy').addEventListener('change', e => {
    const r = Api.rateToBase(e.target.value, fx);
    if (r != null) $('#formCalc').fx.value = round(r, 6);
    calc();
  });

  /* ================= JOURNAL ================= */
  let editTradeId = null;
  function openTrade(t) {
    const f = $('#formTrade');
    f.reset();
    editTradeId = t ? t.id : null;
    f.date.value = today();
    f.currency.value = 'CHF';
    if (t) for (const k of ['date', 'exitDate', 'symbol', 'direction', 'currency', 'qty', 'entry', 'exit', 'stop', 'fees', 'setup', 'emotion', 'reason']) if (t[k] != null) f[k].value = t[k];
    $('#dlgTrade').showModal();
  }
  $('#formTrade').addEventListener('submit', e => {
    if (e.submitter && e.submitter.value === 'cancel') return;
    const f = e.target;
    const t = { id: editTradeId || Store.uid() };
    for (const k of ['date', 'exitDate', 'direction', 'currency', 'setup', 'emotion', 'reason']) t[k] = f[k].value;
    t.symbol = f.symbol.value.trim().toUpperCase();
    for (const k of ['qty', 'entry', 'exit', 'stop', 'fees']) t[k] = f[k].value === '' ? null : parseFloat(f[k].value);
    const i = S.journal.findIndex(x => x.id === t.id);
    if (i >= 0) S.journal[i] = t; else S.journal.push(t);
    Store.save();
    renderJournal();
  });

  function tradePL(t) {
    if (t.exit == null) return null;
    return (t.exit - t.entry) * t.qty * (t.direction === 'short' ? -1 : 1) - (t.fees || 0);
  }
  function tradeR(t, pl) {
    if (pl == null || t.stop == null) return null;
    const risk = Math.abs(t.entry - t.stop) * t.qty;
    return risk > 0 ? pl / risk : null;
  }

  function renderJournal() {
    const rows = [...S.journal].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    $('#emptyJournal').classList.toggle('hidden', rows.length > 0);
    $('#tblJournal tbody').innerHTML = rows.map(t => {
      const pl = tradePL(t), r = tradeR(t, pl);
      return `<tr>
        <td>${esc(t.date)}${t.exitDate ? `<span class="sub">bis ${esc(t.exitDate)}</span>` : ''}</td>
        <td class="sym">${esc(t.symbol)}</td>
        <td><span class="badge ${t.direction === 'long' ? 'buy' : 'sell'}">${t.direction === 'long' ? 'Long' : 'Short'}</span></td>
        <td class="num">${num(t.entry)}</td>
        <td class="num">${t.exit == null ? '<span class="badge">offen</span>' : num(t.exit)}</td>
        <td class="num">${qtyFmt(t.qty)}</td>
        <td class="num ${cls(pl)}">${signed(pl, t.currency)}</td>
        <td class="num ${cls(r)}">${r == null ? '–' : (r > 0 ? '+' : '') + nf(2).format(r) + ' R'}</td>
        <td class="wrap small">${esc(t.setup)} · <span class="muted">${esc(t.emotion)}</span>${t.reason ? `<span class="sub">${esc(t.reason)}</span>` : ''}</td>
        <td><div class="row-actions"><button class="icon-btn" data-j-edit="${t.id}" title="Bearbeiten / Ausstieg erfassen">✎</button><button class="icon-btn" data-j-del="${t.id}" title="Löschen">🗑</button></div></td>
      </tr>`;
    }).join('');

    const closed = S.journal.map(t => ({ t, pl: tradePL(t) })).filter(x => x.pl != null)
      .map(x => ({ ...x, plB: Api.toBase(x.pl, x.t.currency, fx), r: tradeR(x.t, x.pl) }));
    const wins = closed.filter(x => x.pl > 0), losses = closed.filter(x => x.pl <= 0);
    const sum = a => a.reduce((s, x) => s + (x.plB ?? 0), 0);
    const gw = sum(wins), gl = Math.abs(sum(losses));
    const rs = closed.filter(x => x.r != null);
    const B = base();
    const kpi = (l, v, sub = '') => `<div class="kpi"><span class="kpi-label">${l}</span><span class="kpi-value">${v}</span>${sub ? `<span class="kpi-sub">${sub}</span>` : ''}</div>`;
    const total = gw - gl;
    $('#jKpis').innerHTML = [
      kpi('Abgeschlossene Trades', closed.length, `${S.journal.length - closed.length} offen`),
      kpi('Trefferquote', closed.length ? nf(0).format(wins.length / closed.length * 100) + ' %' : '–', `${wins.length} Gewinner / ${losses.length} Verlierer`),
      kpi('Profit-Faktor', gl > 0 ? nf(2).format(gw / gl) : (gw > 0 ? '∞' : '–'), 'Bruttogewinn ÷ Bruttoverlust'),
      kpi('Ø Gewinn / Ø Verlust', `${wins.length ? num(gw / wins.length, 0) : '–'} / ${losses.length ? num(gl / losses.length, 0) : '–'}`, B),
      kpi('Erwartungswert / Trade', closed.length ? `<span class="${cls(total)}">${signed(total / closed.length, B, 0)}</span>` : '–', rs.length ? `Ø ${nf(2).format(rs.reduce((s, x) => s + x.r, 0) / rs.length)} R` : ''),
      kpi('Total G/V', `<span class="${cls(total)}">${signed(total, B, 0)}</span>`)
    ].join('');
  }

  /* ================= EINSTELLUNGEN & DATEN ================= */
  function renderSettings() {
    const f = $('#formSettings');
    f.baseCcy.value = S.settings.baseCcy;
    f.twelveKey.value = S.settings.twelveKey;
    f.autoRefresh.value = S.settings.autoRefresh;
    $('#fxManual').innerHTML = Store.CURRENCIES.filter(c => c !== base()).slice(0, 4)
      .map(c => `<label>1 ${c} = x ${base()} <input type="number" step="any" name="fx_${c}" value="${esc(S.settings.fxManual[c] ?? '')}"></label>`).join('');
  }

  $('#formSettings').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    const baseChanged = f.baseCcy.value !== S.settings.baseCcy;
    S.settings.baseCcy = f.baseCcy.value;
    S.settings.twelveKey = f.twelveKey.value.trim();
    S.settings.autoRefresh = f.autoRefresh.value;
    $$('#fxManual input').forEach(i => { S.settings.fxManual[i.name.slice(3)] = i.value; });
    if (baseChanged) S.settings.fxManual = {};
    Store.save();
    fillCcySelects(); renderSettings(); setupAutoRefresh();
    toast('Einstellungen gespeichert', 'ok');
    await refreshAll(true);
    renderFxTable(); renderJournal();
  });

  function renderFxTable() {
    const shown = Store.CURRENCIES.filter(c => c !== base());
    $('#tblFx tbody').innerHTML = shown.map(c => {
      const r = Api.rateToBase(c, fx);
      return `<tr><td>1 ${c}</td><td class="num">${r == null ? '–' : num(r, 4) + ' ' + base()}</td></tr>`;
    }).join('') + `<tr><td class="muted small" colspan="2">Quelle: ${esc(fx.source || '–')}${fx.date ? ' · ' + esc(fx.date) : ''}</td></tr>`;
  }

  function download(name, content, type) {
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const csvCell = v => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const toCsv = (head, rows) => '﻿' + [head, ...rows].map(r => r.map(csvCell).join(';')).join('\r\n');

  $('#btnExportJson').addEventListener('click', () => {
    const data = { ...S, settings: { ...S.settings, twelveKey: '' }, exportedAt: new Date().toISOString() };
    download(`exchange-sicherung-${today()}.json`, JSON.stringify(data, null, 2), 'application/json');
  });
  $('#btnExportCsv').addEventListener('click', () => {
    const rows = [...S.transactions].sort((a, b) => a.date.localeCompare(b.date))
      .map(t => [t.date, t.type === 'buy' ? 'Kauf' : 'Verkauf', CLASS_LABEL[t.assetClass], t.symbol, t.name, t.exchange, t.currency, t.qty, t.price, t.fees, t.note]);
    download(`exchange-transaktionen-${today()}.csv`, toCsv(['Datum', 'Typ', 'Klasse', 'Symbol', 'Name', 'Börse', 'Währung', 'Menge', 'Kurs', 'Gebühren', 'Notiz'], rows), 'text/csv');
  });
  $('#btnExportJournalCsv').addEventListener('click', () => {
    const rows = S.journal.map(t => { const pl = tradePL(t); return [t.date, t.exitDate, t.symbol, t.direction, t.currency, t.qty, t.entry, t.exit, t.stop, t.fees, pl == null ? '' : pl.toFixed(2), t.setup, t.emotion, t.reason]; });
    download(`exchange-journal-${today()}.csv`, toCsv(['Einstieg', 'Ausstieg', 'Symbol', 'Richtung', 'Währung', 'Menge', 'Einstiegskurs', 'Ausstiegskurs', 'Stop', 'Gebühren', 'G/V', 'Setup', 'Emotion', 'Begründung'], rows), 'text/csv');
  });
  $('#fileImport').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.transactions)) throw new Error('Keine gültige EXChange-Sicherung');
      if (!confirm(`Sicherung mit ${data.transactions.length} Transaktionen und ${(data.journal || []).length} Journal-Einträgen laden? Aktuelle Daten werden ersetzt.`)) return;
      const key = S.settings.twelveKey;
      const d = Store.defaults();
      for (const k of Object.keys(d)) S[k] = data[k] ?? d[k];
      S.settings = { ...d.settings, ...(data.settings || {}) };
      if (!S.settings.twelveKey) S.settings.twelveKey = key;
      Store.save();
      location.reload();
    } catch (err) {
      toast('Import fehlgeschlagen: ' + err.message, 'err');
    } finally { e.target.value = ''; }
  });
  $('#btnReset').addEventListener('click', () => {
    if (!confirm('Wirklich ALLE Daten (Transaktionen, Watchlist, Journal, Einstellungen) löschen? Vorher eine Sicherung exportieren!')) return;
    localStorage.removeItem(Store.KEY);
    Api.clearCache();
    location.reload();
  });

  /* ---------- Start ---------- */
  $('#btnAddTx').addEventListener('click', () => openTx());
  $('#btnAddWatch').addEventListener('click', () => openWatch());
  $('#btnAddTrade').addEventListener('click', () => openTrade());
  $('#btnRefresh').addEventListener('click', () => {
    if (window.Sim && Sim.isActive()) Sim.refresh(); else refreshAll(true);
  });
  window.addEventListener('td-wait', e => {
    const el = $('#lastUpdate');
    if (e.detail > 0) { if (!el.dataset.lbl) el.dataset.lbl = el.textContent; el.textContent = `⏳ Twelve-Data-Limit: weiter in ${e.detail} s`; }
    else if (el.dataset.lbl) { el.textContent = el.dataset.lbl; delete el.dataset.lbl; }
  });
  window.App = { analyze: item => { showTab('signale'); runAnalysis(item); }, showTab };

  initTabs();
  fillCcySelects();
  renderSettings();
  renderPortfolio();
  renderJournal();
  calc();
  setupAutoRefresh();
  refreshAll(false);
})();
