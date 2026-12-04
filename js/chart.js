/* EXChange – schlanke Canvas-Diagramme (ohne externe Bibliothek) */
(function () {
  'use strict';

  const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  function setup(canvas) {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = parseInt(canvas.getAttribute('height'), 10);
    canvas.style.height = h + 'px';
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  function fmtAxis(v) {
    const a = Math.abs(v);
    if (Number.isInteger(v) && a < 10000) return String(v);
    if (a >= 10000) return v.toLocaleString('de-CH', { maximumFractionDigits: 0 });
    if (a >= 100) return v.toFixed(0);
    if (a >= 1) return v.toFixed(2);
    return v.toPrecision(3);
  }

  function line(ctx, data, x, y, color, width = 1.5) {
    ctx.beginPath(); ctx.strokeStyle = color; ctx.lineWidth = width;
    let started = false;
    data.forEach((v, i) => {
      if (v == null) { started = false; return; }
      if (!started) { ctx.moveTo(x(i), y(v)); started = true; } else ctx.lineTo(x(i), y(v));
    });
    ctx.stroke();
  }

  function grid(ctx, pad, w, h, min, max, ticks, y) {
    ctx.strokeStyle = css('--line'); ctx.fillStyle = css('--ink-soft');
    ctx.lineWidth = 1; ctx.font = '11px sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (const t of ticks) {
      const yy = Math.round(y(t)) + .5;
      ctx.beginPath(); ctx.moveTo(pad.l, yy); ctx.lineTo(w - pad.r, yy); ctx.stroke();
      ctx.fillText(fmtAxis(t), pad.l - 6, yy);
    }
  }

  function niceTicks(min, max, count = 5) {
    const span = max - min || 1;
    const step0 = span / count;
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0) || step0;
    const out = [];
    for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(v);
    return out;
  }

  function priceChart(canvas, s) {
    const { ctx, w, h } = setup(canvas);
    const pad = { l: 64, r: 12, t: 10, b: 10 };
    const n = s.closes.length;
    const all = [...s.closes, ...s.bbU, ...s.bbL, ...s.s50, ...s.s200].filter(v => v != null);
    let min = Math.min(...all), max = Math.max(...all);
    const m = (max - min) * 0.05; min -= m; max += m;
    const x = i => pad.l + (i / (n - 1)) * (w - pad.l - pad.r);
    const y = v => pad.t + (1 - (v - min) / (max - min)) * (h - pad.t - pad.b);
    grid(ctx, pad, w, h, min, max, niceTicks(min, max), y);

    // Bollinger-Band als Fläche
    ctx.beginPath(); ctx.fillStyle = css('--c-band');
    let first = s.bbU.findIndex(v => v != null);
    if (first >= 0) {
      for (let i = first; i < n; i++) ctx.lineTo(x(i), y(s.bbU[i]));
      for (let i = n - 1; i >= first; i--) ctx.lineTo(x(i), y(s.bbL[i]));
      ctx.closePath(); ctx.fill();
    }
    line(ctx, s.s200, x, y, css('--c-sma200'), 1.5);
    line(ctx, s.s50, x, y, css('--c-sma50'), 1.5);
    line(ctx, s.closes, x, y, css('--c-price'), 1.8);

    // letzter Kurs markieren
    const lx = x(n - 1), ly = y(s.closes[n - 1]);
    ctx.fillStyle = css('--accent'); ctx.beginPath(); ctx.arc(lx, ly, 3.5, 0, Math.PI * 2); ctx.fill();
  }

  function rsiChart(canvas, data) {
    const { ctx, w, h } = setup(canvas);
    const pad = { l: 64, r: 12, t: 8, b: 8 };
    const n = data.length;
    const x = i => pad.l + (i / (n - 1)) * (w - pad.l - pad.r);
    const y = v => pad.t + (1 - v / 100) * (h - pad.t - pad.b);
    ctx.fillStyle = 'rgba(248,81,73,.08)'; ctx.fillRect(pad.l, y(100), w - pad.l - pad.r, y(70) - y(100));
    ctx.fillStyle = 'rgba(46,160,67,.08)'; ctx.fillRect(pad.l, y(30), w - pad.l - pad.r, y(0) - y(30));
    grid(ctx, pad, w, h, 0, 100, [30, 50, 70], y);
    line(ctx, data, x, y, css('--accent'), 1.5);
  }

  /** Mehrere Linien mit Datumsachse. series: [{ data:[…], color, width }] */
  function multiLine(canvas, labels, series) {
    const { ctx, w, h } = setup(canvas);
    const pad = { l: 72, r: 12, t: 10, b: 22 };
    const n = labels.length;
    const all = series.flatMap(s => s.data).filter(v => v != null && isFinite(v));
    if (n < 2 || !all.length) {
      ctx.fillStyle = css('--ink-soft'); ctx.font = '13px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('Der Verlauf erscheint, sobald Daten von mindestens zwei Tagen vorliegen.', w / 2, h / 2);
      return;
    }
    let min = Math.min(...all), max = Math.max(...all);
    const m = (max - min) * 0.1 || max * 0.02 || 1; min -= m; max += m;
    const x = i => pad.l + (i / (n - 1)) * (w - pad.l - pad.r);
    const y = v => pad.t + (1 - (v - min) / (max - min)) * (h - pad.t - pad.b);
    grid(ctx, pad, w, h, min, max, niceTicks(min, max, 4), y);
    ctx.fillStyle = css('--ink-soft'); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    const step = Math.max(1, Math.ceil(n / 6));
    for (let i = 0; i < n; i += step) ctx.fillText(labels[i], x(i), h - pad.b + 6);
    for (const s of series) {
      line(ctx, s.data, x, y, s.color, s.width || 2);
      if (n <= 40) s.data.forEach((v, i) => { if (v != null) { ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(x(i), y(v), 2.5, 0, Math.PI * 2); ctx.fill(); } });
    }
  }

  window.Charts = { priceChart, rsiChart, multiLine };
})();
