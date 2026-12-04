/* EXChange – lokale Datenhaltung (localStorage) */
(function () {
  'use strict';

  const KEY = 'exchange.v1';
  const CURRENCIES = ['CHF', 'EUR', 'USD', 'GBP', 'JPY', 'CAD', 'AUD', 'SEK', 'NOK', 'DKK'];

  const defaults = () => ({
    version: 1,
    settings: { baseCcy: 'CHF', twelveKey: '', autoRefresh: '0', fxManual: {} },
    transactions: [],
    watchlist: [],
    journal: [],
    manualPrices: {},
    alertState: {},
    sim: null
  });

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return defaults();
      const data = JSON.parse(raw);
      const d = defaults();
      return {
        ...d, ...data,
        settings: { ...d.settings, ...(data.settings || {}) }
      };
    } catch (e) {
      console.error('Daten konnten nicht geladen werden', e);
      return defaults();
    }
  }

  const state = load();

  function save() {
    localStorage.setItem(KEY, JSON.stringify(state));
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  /** Eindeutiger Schlüssel einer Position */
  function posKey(o) {
    return [o.assetClass, (o.symbol || '').toUpperCase().trim(), (o.exchange || '').toUpperCase().trim(), o.currency].join('|');
  }

  /**
   * Bestände aus Transaktionen berechnen (Durchschnittskostenmethode).
   * Gebühren beim Kauf erhöhen den Einstand, beim Verkauf mindern sie den Erlös.
   */
  function computePositions(transactions) {
    const map = new Map();
    const sorted = [...transactions].sort((a, b) => (a.date || '').localeCompare(b.date || '') || 0);
    for (const t of sorted) {
      const k = posKey(t);
      let p = map.get(k);
      if (!p) {
        p = {
          key: k, assetClass: t.assetClass, symbol: t.symbol.toUpperCase().trim(), name: t.name || '',
          exchange: (t.exchange || '').toUpperCase().trim(), currency: t.currency,
          qty: 0, cost: 0, realized: 0, fees: 0
        };
        map.set(k, p);
      }
      if (t.name) p.name = t.name;
      const qty = +t.qty, price = +t.price, fees = +t.fees || 0;
      p.fees += fees;
      if (t.type === 'buy') {
        p.qty += qty;
        p.cost += qty * price + fees;
      } else {
        const avg = p.qty > 0 ? p.cost / p.qty : 0;
        const sellQty = Math.min(qty, p.qty);
        p.realized += sellQty * price - fees - avg * sellQty;
        p.cost -= avg * sellQty;
        p.qty -= sellQty;
      }
      if (Math.abs(p.qty) < 1e-12) { p.qty = 0; p.cost = 0; }
    }
    return [...map.values()].map(p => ({ ...p, avg: p.qty > 0 ? p.cost / p.qty : 0 }));
  }

  window.Store = { state, save, uid, posKey, computePositions, defaults, CURRENCIES, KEY };
})();
