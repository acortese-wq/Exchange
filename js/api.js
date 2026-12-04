/* EXChange – Kursdaten- und Wechselkurs-Schnittstellen
 *  Aktien/ETF: Twelve Data (API-Key nötig, kostenlos)
 *  Krypto:     CoinGecko (ohne Key)
 *  Devisen:    Frankfurter / EZB (ohne Key)
 */
(function () {
  'use strict';

  const CACHE_KEY = 'exchange.cache.v1';
  const QUOTE_TTL = 4 * 60 * 1000;
  const HIST_TTL = 60 * 60 * 1000;
  const FX_TTL = 6 * 60 * 60 * 1000;

  const COINS = {
    BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', XRP: 'ripple', ADA: 'cardano', DOGE: 'dogecoin',
    DOT: 'polkadot', BNB: 'binancecoin', AVAX: 'avalanche-2', LINK: 'chainlink', LTC: 'litecoin',
    MATIC: 'matic-network', POL: 'polygon-ecosystem-token', TRX: 'tron', XLM: 'stellar', ATOM: 'cosmos',
    USDT: 'tether', USDC: 'usd-coin', SHIB: 'shiba-inu', UNI: 'uniswap', BCH: 'bitcoin-cash', XMR: 'monero',
    ETC: 'ethereum-classic', NEAR: 'near', ALGO: 'algorand', XTZ: 'tezos', TON: 'the-open-network', SUI: 'sui'
  };

  let cache;
  try { cache = JSON.parse(localStorage.getItem(CACHE_KEY)) || {}; } catch { cache = {}; }
  cache.quotes ||= {}; cache.hist ||= {}; cache.coinIds ||= {}; cache.fx ||= null;
  const persist = () => { try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { /* Speicher voll */ } };

  async function getJSON(url, timeout = 15000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    try {
      const res = await fetch(url, { signal: ctl.signal });
      if (res.status === 429) throw new Error('Abfragelimit erreicht – bitte kurz warten');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('Zeitüberschreitung');
      throw e;
    } finally { clearTimeout(t); }
  }

  /* ---------- Krypto ---------- */
  async function coinId(symbol) {
    const s = symbol.toUpperCase();
    if (COINS[s]) return COINS[s];
    if (cache.coinIds[s]) return cache.coinIds[s];
    const r = await getJSON(`https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(symbol)}`);
    const hit = (r.coins || []).find(c => c.symbol.toUpperCase() === s) || (r.coins || [])[0];
    if (!hit) throw new Error(`Krypto «${symbol}» nicht gefunden`);
    cache.coinIds[s] = hit.id; persist();
    return hit.id;
  }

  /* ---------- Twelve Data ---------- */
  function tdParams(item) {
    const key = Store.state.settings.twelveKey;
    if (!key) throw new Error('Kein Twelve-Data-API-Key (Einstellungen)');
    let q = `symbol=${encodeURIComponent(item.symbol)}&apikey=${encodeURIComponent(key)}`;
    if (item.exchange) q += `&exchange=${encodeURIComponent(item.exchange)}`;
    return q;
  }
  function tdCheck(r) {
    if (r && r.status === 'error') {
      const msg = r.message || 'Fehler';
      if (/api ?key/i.test(msg)) throw new Error('API-Key ungültig');
      if (/run out of API credits|limit/i.test(msg)) throw new Error('Abfragelimit erreicht (8/Min.) – später erneut');
      if (/grow|pro|plan|upgrade/i.test(msg)) throw new Error('Börse im Gratis-Plan nicht verfügbar – Kurs manuell setzen');
      throw new Error(msg.length > 90 ? msg.slice(0, 90) + '…' : msg);
    }
    return r;
  }

  /*
   * Drosselung Twelve Data: Gratis-Plan erlaubt 8 Abfragen pro Minute.
   * Statt Fehler zu liefern, wird gewartet (Ereignis «td-wait» mit Restsekunden für die Anzeige).
   */
  const TD_LIMIT = 8, TD_WINDOW = 61000;
  const tdLog = [];
  async function tdWait() {
    for (;;) {
      const now = Date.now();
      while (tdLog.length && now - tdLog[0] > TD_WINDOW) tdLog.shift();
      if (tdLog.length < TD_LIMIT) { tdLog.push(now); window.dispatchEvent(new CustomEvent('td-wait', { detail: 0 })); return; }
      const ms = TD_WINDOW - (now - tdLog[0]) + 300;
      window.dispatchEvent(new CustomEvent('td-wait', { detail: Math.ceil(ms / 1000) }));
      await new Promise(r => setTimeout(r, Math.min(ms, 1000)));
    }
  }
  async function tdGet(path) {
    for (let attempt = 0; ; attempt++) {
      await tdWait();
      try {
        return tdCheck(await getJSON(`https://api.twelvedata.com/${path}`));
      } catch (e) {
        // Limit trotzdem erreicht (z.B. andere Geräte/Tabs mit demselben Key): Minute voll markieren, einmal neu versuchen
        if (attempt < 2 && /Abfragelimit/.test(e.message)) {
          tdLog.length = 0;
          for (let i = 0; i < TD_LIMIT; i++) tdLog.push(Date.now());
          continue;
        }
        throw e;
      }
    }
  }

  const qKey = item => Store.posKey(item);

  /**
   * Aktuellen Kurs holen. Rückgabe: { price, changePct, currency, source, ts }
   * Reihenfolge: frischer Cache → Live-API → manueller Kurs → alter Cache
   */
  async function getQuote(item, force = false) {
    const k = qKey(item);
    const c = cache.quotes[k];
    const manual = Store.state.manualPrices[k];
    if (item.assetClass === 'derivative') {
      if (manual) return { price: manual.price, changePct: null, source: 'manuell', ts: manual.ts };
      throw new Error('Derivate: Kurs bitte manuell setzen');
    }
    if (!force && c && Date.now() - c.ts < QUOTE_TTL) return { ...c, source: 'live' };
    try {
      let q;
      if (item.assetClass === 'crypto') {
        const id = await coinId(item.symbol);
        const vs = item.currency.toLowerCase();
        const r = await getJSON(`https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=${vs}&include_24hr_change=true`);
        if (!r[id] || r[id][vs] == null) throw new Error(`Kein Kurs in ${item.currency}`);
        q = { price: r[id][vs], changePct: r[id][`${vs}_24h_change`] ?? null, currency: item.currency };
      } else {
        const r = await tdGet(`quote?${tdParams(item)}`);
        const close = parseFloat(r.close);
        if (!isFinite(close)) throw new Error('Kein Kurs erhalten');
        if (r.currency && r.currency.toUpperCase() !== item.currency && !(r.currency === 'GBp' && item.currency === 'GBP')) {
          q = { price: close, changePct: parseFloat(r.percent_change), currency: r.currency, warn: `Börse liefert ${r.currency}` };
        } else {
          q = { price: r.currency === 'GBp' && item.currency === 'GBP' ? close / 100 : close, changePct: parseFloat(r.percent_change), currency: item.currency };
        }
        if (r.name && !item.name) q.name = r.name;
      }
      q.ts = Date.now();
      cache.quotes[k] = q; persist();
      return { ...q, source: 'live' };
    } catch (e) {
      if (manual) return { price: manual.price, changePct: null, source: 'manuell', ts: manual.ts, error: e.message };
      if (c) return { ...c, source: 'cache', error: e.message };
      throw e;
    }
  }

  /** Tageskurse mit Datum (älteste zuerst), ca. 1 Jahr: { dates:['YYYY-MM-DD'], closes:[…] } */
  async function getSeries(item) {
    const k = qKey(item);
    const c = cache.hist[k];
    if (c && c.dates && Date.now() - c.ts < HIST_TTL) return { dates: c.dates, closes: c.closes };
    let pts;
    if (item.assetClass === 'crypto') {
      const id = await coinId(item.symbol);
      const r = await getJSON(`https://api.coingecko.com/api/v3/coins/${id}/market_chart?vs_currency=${item.currency.toLowerCase()}&days=365&interval=daily`);
      const byDay = new Map();
      for (const [ts, v] of r.prices || []) byDay.set(new Date(ts).toISOString().slice(0, 10), v);
      pts = [...byDay.entries()];
    } else {
      const r = await tdGet(`time_series?${tdParams(item)}&interval=1day&outputsize=320`);
      pts = (r.values || []).map(v => [String(v.datetime).slice(0, 10), parseFloat(v.close)]).reverse();
    }
    pts = pts.filter(([, v]) => isFinite(v) && v > 0).sort((a, b) => a[0].localeCompare(b[0]));
    if (pts.length < 30) throw new Error('Zu wenig Kursdaten');
    const out = { dates: pts.map(p => p[0]), closes: pts.map(p => p[1]) };
    cache.hist[k] = { ts: Date.now(), ...out }; persist();
    return out;
  }

  /** Tagesschlusskurse (älteste zuerst) – für die technische Analyse */
  async function getHistory(item) { return (await getSeries(item)).closes; }

  /** Historische Wechselkurse: [[Datum, CHF je 1 Einheit ccy]] ab `start` (EZB, nur Werktage) */
  async function getFxSeries(ccy, start) {
    if (ccy === 'CHF') return [[start, 1]];
    const k = `${ccy}|${start}`;
    cache.fxSeries ||= {};
    const c = cache.fxSeries[k];
    if (c && Date.now() - c.ts < FX_TTL) return c.pts;
    const urls = [
      `https://api.frankfurter.app/${start}..?from=${ccy}&to=CHF`,
      `https://api.frankfurter.dev/v1/${start}..?base=${ccy}&symbols=CHF`
    ];
    for (const u of urls) {
      try {
        const r = await getJSON(u);
        if (r && r.rates) {
          const pts = Object.entries(r.rates).map(([d, v]) => [d, v.CHF]).filter(p => p[1] > 0).sort((a, b) => a[0].localeCompare(b[0]));
          if (pts.length) { cache.fxSeries[k] = { ts: Date.now(), pts }; persist(); return pts; }
        }
      } catch { /* nächste Quelle */ }
    }
    throw new Error(`Historische Wechselkurse ${ccy} nicht verfügbar`);
  }

  /* ---------- Wechselkurse ---------- */
  /** Liefert { base, rates: {CCY: Einheiten pro 1 Basis}, ts, source } */
  async function getFx(force = false) {
    const base = Store.state.settings.baseCcy;
    if (!force && cache.fx && cache.fx.base === base && Date.now() - cache.fx.ts < FX_TTL) return cache.fx;
    const urls = [
      `https://api.frankfurter.app/latest?from=${base}`,
      `https://api.frankfurter.dev/v1/latest?base=${base}`
    ];
    for (const u of urls) {
      try {
        const r = await getJSON(u);
        if (r && r.rates) {
          cache.fx = { base, rates: { ...r.rates, [base]: 1 }, ts: Date.now(), date: r.date, source: 'EZB' };
          persist();
          return cache.fx;
        }
      } catch { /* nächste Quelle */ }
    }
    if (cache.fx && cache.fx.base === base) return { ...cache.fx, source: 'Cache' };
    return { base, rates: { [base]: 1 }, ts: 0, source: 'keine' };
  }

  /** Betrag von `ccy` in Basiswährung umrechnen. null, wenn kein Kurs bekannt. */
  function toBase(amount, ccy, fx) {
    const base = Store.state.settings.baseCcy;
    if (amount == null || !isFinite(amount)) return null;
    if (ccy === base) return amount;
    const man = parseFloat(Store.state.settings.fxManual?.[ccy]);
    if (fx && fx.rates && fx.rates[ccy]) return amount / fx.rates[ccy];
    if (isFinite(man) && man > 0) return amount * man;
    return null;
  }

  /** 1 Einheit `ccy` = x Basiswährung */
  function rateToBase(ccy, fx) { return toBase(1, ccy, fx); }

  function clearCache() { cache = { quotes: {}, hist: {}, coinIds: {}, fx: null }; persist(); }

  window.Api = { getQuote, getHistory, getSeries, getFxSeries, getFx, toBase, rateToBase, clearCache, cachedFx: () => cache.fx };
})();
