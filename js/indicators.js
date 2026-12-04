/* EXChange – technische Indikatoren und Signalbewertung */
(function () {
  'use strict';

  function sma(values, n) {
    const out = new Array(values.length).fill(null);
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= n) sum -= values[i - n];
      if (i >= n - 1) out[i] = sum / n;
    }
    return out;
  }

  /** EMA, gestartet mit dem SMA der ersten n Werte (null-Werte am Anfang werden übersprungen). */
  function ema(values, n) {
    const out = new Array(values.length).fill(null);
    const k = 2 / (n + 1);
    let start = values.findIndex(v => v != null);
    if (start < 0 || values.length - start < n) return out;
    let seed = 0;
    for (let i = start; i < start + n; i++) seed += values[i];
    let prev = seed / n;
    out[start + n - 1] = prev;
    for (let i = start + n; i < values.length; i++) {
      prev = values[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  /** RSI nach Wilder */
  function rsi(values, n = 14) {
    const out = new Array(values.length).fill(null);
    if (values.length <= n) return out;
    let gain = 0, loss = 0;
    for (let i = 1; i <= n; i++) {
      const d = values[i] - values[i - 1];
      if (d >= 0) gain += d; else loss -= d;
    }
    gain /= n; loss /= n;
    out[n] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    for (let i = n + 1; i < values.length; i++) {
      const d = values[i] - values[i - 1];
      gain = (gain * (n - 1) + Math.max(d, 0)) / n;
      loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
    return out;
  }

  function macd(values, fast = 12, slow = 26, sig = 9) {
    const ef = ema(values, fast), es = ema(values, slow);
    const line = values.map((_, i) => (ef[i] != null && es[i] != null ? ef[i] - es[i] : null));
    const signal = ema(line, sig);
    const hist = line.map((v, i) => (v != null && signal[i] != null ? v - signal[i] : null));
    return { line, signal, hist };
  }

  function bollinger(values, n = 20, mult = 2) {
    const mid = sma(values, n);
    const upper = new Array(values.length).fill(null), lower = new Array(values.length).fill(null);
    for (let i = n - 1; i < values.length; i++) {
      let s = 0;
      for (let j = i - n + 1; j <= i; j++) s += (values[j] - mid[i]) ** 2;
      const sd = Math.sqrt(s / n);
      upper[i] = mid[i] + mult * sd;
      lower[i] = mid[i] - mult * sd;
    }
    return { mid, upper, lower };
  }

  /** Annualisierte Volatilität aus Log-Renditen der letzten `win` Tage */
  function volatility(values, win = 30, periods = 252) {
    const r = [];
    for (let i = Math.max(1, values.length - win); i < values.length; i++) r.push(Math.log(values[i] / values[i - 1]));
    if (r.length < 2) return null;
    const m = r.reduce((a, b) => a + b, 0) / r.length;
    const v = r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1);
    return { daily: Math.sqrt(v), annual: Math.sqrt(v) * Math.sqrt(periods) };
  }

  const last = arr => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return arr[i]; return null; };
  const at = (arr, back) => arr[arr.length - 1 - back];

  /**
   * Gesamtanalyse: liefert Indikatoren, Einzelsignale (+1 / 0 / -1) und ein Gesamturteil.
   * @param {number[]} closes Tagesschlusskurse, älteste zuerst
   * @param {boolean} isCrypto 365 statt 252 Handelstage für Volatilität
   */
  function analyze(closes, isCrypto) {
    const n = closes.length;
    const price = closes[n - 1];
    const s20 = sma(closes, 20), s50 = sma(closes, 50), s200 = sma(closes, 200);
    const r = rsi(closes, 14);
    const m = macd(closes);
    const bb = bollinger(closes, 20, 2);
    const vol = volatility(closes, 30, isCrypto ? 365 : 252);
    const signals = [];

    const add = (name, value, score, text) => signals.push({ name, value, score, text });

    const v200 = last(s200), v50 = last(s50);
    if (s200[n - 1] != null) {
      add('Langfristtrend (Kurs vs. SMA 200)', `${pct(price / v200 - 1)} ${price > v200 ? 'über' : 'unter'} SMA 200`,
        price > v200 ? 1 : -1,
        price > v200 ? 'Kurs über dem 200-Tage-Schnitt: intakter Aufwärtstrend.' : 'Kurs unter dem 200-Tage-Schnitt: Abwärtstrend, Vorsicht bei Käufen.');
    } else {
      add('Langfristtrend (Kurs vs. SMA 200)', 'zu wenig Daten', 0, 'Für den SMA 200 werden mind. 200 Handelstage benötigt.');
    }

    if (s50[n - 1] != null && s200[n - 1] != null) {
      let crossInfo = '';
      for (let b = 0; b < 20 && n - 2 - b >= 0; b++) {
        const a1 = at(s50, b), a0 = at(s50, b + 1), c1 = at(s200, b), c0 = at(s200, b + 1);
        if (a0 == null || c0 == null) break;
        if (a0 <= c0 && a1 > c1) { crossInfo = ` · Golden Cross vor ${b} T.`; break; }
        if (a0 >= c0 && a1 < c1) { crossInfo = ` · Death Cross vor ${b} T.`; break; }
      }
      add('SMA 50 vs. SMA 200', (v50 > v200 ? 'SMA 50 > SMA 200' : 'SMA 50 < SMA 200') + crossInfo,
        v50 > v200 ? 1 : -1,
        v50 > v200 ? 'Mittelfristiger Trend über dem langfristigen (Golden-Cross-Konstellation).' : 'Mittelfristiger Trend unter dem langfristigen (Death-Cross-Konstellation).');
    }

    const ml = last(m.line), ms = last(m.signal);
    if (ml != null && ms != null) {
      let fresh = '';
      for (let b = 0; b < 5; b++) {
        const l1 = at(m.line, b), l0 = at(m.line, b + 1), g1 = at(m.signal, b), g0 = at(m.signal, b + 1);
        if (l0 == null || g0 == null) break;
        if ((l0 <= g0 && l1 > g1) || (l0 >= g0 && l1 < g1)) { fresh = ` · Kreuzung vor ${b} T.`; break; }
      }
      add('MACD (12/26/9)', `${fmt(ml)} / Signal ${fmt(ms)}${fresh}`,
        ml > ms ? 1 : -1,
        ml > ms ? 'MACD über Signallinie: Momentum steigt.' : 'MACD unter Signallinie: Momentum schwächt sich ab.');
    }

    const rv = last(r);
    if (rv != null) {
      let sc = 0, txt = 'Neutraler Bereich (30–70).';
      if (rv < 30) { sc = 1; txt = 'Überverkauft (< 30): Gegenbewegung nach oben wahrscheinlicher.'; }
      else if (rv > 70) { sc = -1; txt = 'Überkauft (> 70): Rücksetzer wahrscheinlicher.'; }
      add('RSI (14)', rv.toFixed(1), sc, txt);
    }

    const bu = last(bb.upper), bl = last(bb.lower);
    if (bu != null) {
      const pos = (price - bl) / (bu - bl);
      let sc = 0, txt = 'Kurs innerhalb der Bänder.';
      if (price < bl) { sc = 1; txt = 'Kurs unter dem unteren Band: statistisch günstig.'; }
      else if (price > bu) { sc = -1; txt = 'Kurs über dem oberen Band: statistisch überdehnt.'; }
      add('Bollinger-Bänder (20/2)', `%B = ${(pos * 100).toFixed(0)} %`, sc, txt);
    }

    if (n > 21) {
      const mom = price / closes[n - 21] - 1;
      add('Momentum 20 Tage', pct(mom), mom > 0.02 ? 1 : mom < -0.02 ? -1 : 0,
        mom > 0.02 ? 'Positive Kursdynamik im letzten Monat.' : mom < -0.02 ? 'Negative Kursdynamik im letzten Monat.' : 'Seitwärts im letzten Monat.');
    }

    const score = signals.reduce((a, s) => a + s.score, 0);
    const maxScore = signals.length;
    let verdict, cls;
    if (score >= 3) { verdict = 'Kaufsignal'; cls = 'up'; }
    else if (score >= 1) { verdict = 'Leicht positiv'; cls = 'up'; }
    else if (score <= -3) { verdict = 'Verkaufsignal'; cls = 'down'; }
    else if (score <= -1) { verdict = 'Leicht negativ'; cls = 'down'; }
    else { verdict = 'Neutral / Halten'; cls = ''; }

    const lookback = closes.slice(-Math.min(n, isCrypto ? 365 : 252));
    const hi = Math.max(...lookback), lo = Math.min(...lookback);
    // Stop-Vorschlag: 2× tägliche Volatilität × √5 (≈ 1 Woche Schwankung) unter dem Kurs
    // und mindestens unter dem tiefsten Schlusskurs der letzten 10 Tage (Swing-Tief), max. 25 % entfernt
    const volStop = vol ? price * (1 - 2 * vol.daily * Math.sqrt(5)) : price;
    const swingLow = Math.min(...closes.slice(-10)) * 0.99;
    const stop = Math.max(Math.min(volStop, swingLow), price * 0.75);
    const ret1y = closes.length > lookback.length - 1 ? price / lookback[0] - 1 : null;

    return {
      price, score, maxScore, verdict, cls, signals,
      series: { closes, s50, s200, bbU: bb.upper, bbL: bb.lower, rsi: r },
      stats: { hi, lo, vol, stop, ret1y, fromHi: price / hi - 1, sma20: last(s20) }
    };
  }

  function pct(x) { return (x >= 0 ? '+' : '') + (x * 100).toFixed(1) + ' %'; }
  function fmt(x) { return Math.abs(x) >= 100 ? x.toFixed(1) : Math.abs(x) >= 1 ? x.toFixed(2) : x.toPrecision(3); }

  window.Indicators = { sma, ema, rsi, macd, bollinger, volatility, analyze };
})();
