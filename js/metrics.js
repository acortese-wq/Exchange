/* Passfahrt – Streckenanalyse: Kurven, Kehren, Höhenmeter, Steigung, Tempoprofil.
   Funktioniert im Browser (window.PFMetrics) und in Node (module.exports). */
(function (root) {
  "use strict";
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;

  function segDist(a, b) {
    const lat = toRad((a[1] + b[1]) / 2);
    const dx = toRad(b[0] - a[0]) * Math.cos(lat) * R;
    const dy = toRad(b[1] - a[1]) * R;
    return Math.hypot(dx, dy);
  }

  function bearing(a, b) {
    const lat = toRad((a[1] + b[1]) / 2);
    const dx = toRad(b[0] - a[0]) * Math.cos(lat);
    const dy = toRad(b[1] - a[1]);
    return Math.atan2(dx, dy); // 0 = Nord, im Uhrzeigersinn
  }

  const wrap = (a) => {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  };

  /* Kumulierte Distanz in Metern */
  function cumulative(coords) {
    const s = new Float64Array(coords.length);
    for (let i = 1; i < coords.length; i++) s[i] = s[i - 1] + segDist(coords[i - 1], coords[i]);
    return s;
  }

  /* Gleitender Median – entfernt Ausreisser des Geländemodells (Brücken, Galerien) */
  function medianFilter(arr, half) {
    const out = new Float64Array(arr.length);
    const buf = [];
    for (let i = 0; i < arr.length; i++) {
      buf.length = 0;
      for (let k = Math.max(0, i - half); k <= Math.min(arr.length - 1, i + half); k++) buf.push(arr[k]);
      buf.sort((x, y) => x - y);
      out[i] = buf[buf.length >> 1];
    }
    return out;
  }

  /* Richtungswechsel pro Punkt (Radiant, + = rechts), über ±span Punkte geglättet */
  function turns(coords, span) {
    const n = coords.length;
    const hd = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = coords[Math.max(0, i - span)];
      const b = coords[Math.min(n - 1, i + span)];
      hd[i] = bearing(a, b);
    }
    const dt = new Float64Array(n);
    for (let i = 1; i < n; i++) dt[i] = wrap(hd[i] - hd[i - 1]);
    return { hd, dt };
  }

  /* Hauptanalyse */
  function analyze(coords, opts) {
    opts = opts || {};
    const n = coords.length;
    const s = cumulative(coords);
    const len = s[n - 1];
    const { hd, dt } = turns(coords, 1);

    // --- Kurven: zusammenhängende Abschnitte mit Krümmung, gleiche Richtung, Gesamtwinkel ≥ 35°
    const W = 4; // ±4 Punkte ≈ ±40 m
    const curv = new Float64Array(n); // Winkeländerung pro Meter (geglättet)
    for (let i = 0; i < n; i++) {
      const a = Math.max(1, i - W), b = Math.min(n - 1, i + W);
      let sum = 0;
      for (let k = a; k <= b; k++) sum += dt[k];
      const d = s[b] - s[a - 1] || 1;
      curv[i] = sum / d;
    }
    const curves = [];
    const thr = toRad(12) / 100; // > 12° pro 100 m gilt als Kurve (Radius < ~480 m)
    let i = 0;
    while (i < n) {
      if (Math.abs(curv[i]) < thr) { i++; continue; }
      const sign = Math.sign(curv[i]);
      let j = i, total = 0, peak = 0;
      while (j < n && Math.sign(curv[j]) === sign && Math.abs(curv[j]) >= thr * 0.6) {
        total += dt[j];
        peak = Math.max(peak, Math.abs(curv[j]));
        j++;
      }
      if (Math.abs(total) >= toRad(35)) {
        curves.push({ i0: i, i1: j - 1, km0: s[i] / 1000, km1: s[j - 1] / 1000, angle: Math.abs(total) * 180 / Math.PI,
          dir: sign > 0 ? "rechts" : "links", radius: peak > 0 ? 1 / peak : 9999, hairpin: false });
      }
      i = j;
    }

    // --- Kehren: Richtungsänderung ≥ 150° auf höchstens 160 m Strecke
    const hairpins = [];
    const minAng = toRad(155), maxLen = 150;
    i = 1;
    while (i < n) {
      let sum = 0, found = -1;
      for (let j = i; j < n && s[j] - s[i] <= maxLen; j++) {
        sum += dt[j];
        if (Math.abs(sum) >= minAng) { found = j; break; }
      }
      if (found > 0) {
        // Scheitel = Punkt mit stärkster Drehung im Bereich
        let apex = i, best = 0, acc = 0;
        for (let k = i; k <= found; k++) {
          acc += dt[k];
          if (Math.abs(dt[k]) > best) { best = Math.abs(dt[k]); apex = k; }
        }
        // Kehre auswerten, bis die Drehung ausläuft
        let end = found;
        const sg = Math.sign(sum);
        while (end + 1 < n && Math.sign(dt[end + 1]) === sg && Math.abs(dt[end + 1]) > toRad(2)) { end++; acc += dt[end]; }
        const prev = hairpins[hairpins.length - 1];
        const dir = sum > 0 ? "rechts" : "links";
        if (prev && s[apex] - s[prev.apex] < 70 && prev.dir === dir) {
          prev.i1 = end; // gleiche Kehre, nur zweimal erkannt
        } else {
          hairpins.push({ i0: i, i1: end, apex, km: s[apex] / 1000, dir, angle: Math.abs(acc) * 180 / Math.PI });
        }
        i = end + 3;
      } else i++;
    }
    hairpins.forEach((h) => {
      curves.forEach((c) => { if (h.apex >= c.i0 && h.apex <= c.i1) c.hairpin = true; });
    });

    // --- Höhen
    const hRaw = Float64Array.from(coords, (c) => c[2] || 0);
    const h = medianFilter(hRaw, 4);
    // Höhenmeter mit Hysterese (3 m): Rauschen des Geländemodells wird nicht mitgezählt
    let up = 0, down = 0, ref = h[0];
    for (let k = 1; k < n; k++) {
      const d = h[k] - ref;
      if (d > 3) { up += d; ref = h[k]; } else if (d < -3) { down -= d; ref = h[k]; }
    }
    // max. Steigung über 200 m (geglättet; Brücken & Tunnel des Geländemodells werden so gedämpft)
    let maxGrade = 0;
    let j = 0;
    for (let k = 0; k < n; k++) {
      while (j < n - 1 && s[j] - s[k] < 200) j++;
      if (s[j] - s[k] < 150) break;
      const g = Math.abs(h[j] - h[k]) / (s[j] - s[k]);
      if (g > maxGrade) maxGrade = g;
    }
    let maxH = -1e9, maxI = 0, minH = 1e9;
    for (let k = 0; k < n; k++) {
      if (h[k] > maxH) { maxH = h[k]; maxI = k; }
      if (h[k] < minH) minH = h[k];
    }

    const km = len / 1000;
    const res = {
      lengthKm: km,
      curves: curves.length,
      curvesPerKm: curves.length / Math.max(km, 0.1),
      hairpins: hairpins.length,
      climb: up,
      descent: down,
      maxGrade: Math.min(maxGrade * 100, 25),
      maxH, minH, summitIndex: maxI,
      curveList: curves,
      hairpinList: hairpins,
      s, h, hd, curv,
    };
    res.badges = badges(res);
    res.verdict = verdict(res);
    return res;
  }

  /* Einschätzung – Schwellenwerte an den Bündner Pässen kalibriert */
  function badges(m) {
    const b = [];
    if (m.curvesPerKm >= 2.2 || m.hairpins >= 10) b.push("moto");
    if (m.maxGrade <= 12.5 && m.curvesPerKm < 3.4 && m.hairpins <= 20 && m.maxH >= 1400) b.push("cabrio");
    if (m.maxH >= 2000 || (m.climb >= 900 && m.maxH >= 1700)) b.push("panorama");
    if (!b.length) b.push("transit"); // ehrlich: eher Verbindungsstrasse als Erlebnis
    return b;
  }

  function verdict(m) {
    const p = [];
    if (m.hairpins >= 20) p.push(`Kehrenfestival mit ${m.hairpins} Spitzkehren`);
    else if (m.hairpins >= 8) p.push(`${m.hairpins} Kehren sorgen für Rhythmus`);
    else if (m.hairpins > 0) p.push(`nur ${m.hairpins} Kehre${m.hairpins > 1 ? "n" : ""}`);
    else p.push("keine Spitzkehren");
    if (m.curvesPerKm >= 3) p.push("Kurve an Kurve");
    else if (m.curvesPerKm >= 2) p.push("viele flüssige Kurven");
    else if (m.curvesPerKm >= 1.2) p.push("gut ausgebaut mit langen Bögen");
    else p.push("eher gestreckt");
    if (m.maxGrade >= 11) p.push(`steil bis ca. ${Math.round(m.maxGrade)} %`);
    if (m.maxH >= 2300) p.push("hochalpin");
    let s = p.join(", ");
    s = s.charAt(0).toUpperCase() + s.slice(1) + ".";
    const tips = [];
    if (m.badges.includes("moto")) tips.push("Ein Leckerbissen für Töfffahrer");
    if (m.badges.includes("cabrio")) tips.push(m.badges.includes("moto") ? "auch im Cabrio entspannt" : "Ideal fürs offene Cabrio");
    if (m.badges.includes("panorama")) tips.push("mit grossem Panorama");
    if (tips.length) s += " " + tips.join(", ") + ".";
    return s;
  }

  /* Tempoprofil (m/s) aus Kurvenradien: v = √(a_quer · r), mit Brems- und Beschleunigungsphase */
  function speedProfile(coords, m, o) {
    o = Object.assign({ cruise: 80 / 3.6, aLat: 2.6, brake: 2.2, accel: 1.3, vMin: 4.5 }, o || {});
    const n = coords.length;
    const v = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.abs(m.curv[i]);
      const r = k > 1e-6 ? 1 / k : 1e6;
      v[i] = Math.max(o.vMin, Math.min(o.cruise, Math.sqrt(o.aLat * r)));
      // gesetzliche Höchstgeschwindigkeit (km/h) – wird nie überschritten
      if (o.limit) v[i] = Math.min(v[i], o.limit[i] / 3.6);
    }
    const s = m.s;
    for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * o.brake * (s[i + 1] - s[i])));
    for (let i = 1; i < n; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * o.accel * (s[i] - s[i - 1])));
    v[0] = Math.max(v[0], o.vMin);
    // Fahrzeit
    let t = 0;
    const time = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      const vm = (v[i] + v[i - 1]) / 2;
      t += (s[i] - s[i - 1]) / Math.max(vm, 0.5);
      time[i] = t;
    }
    return { v, time, total: t };
  }

  const api = { analyze, speedProfile, cumulative, segDist, bearing, wrap };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PFMetrics = api;
})(typeof window !== "undefined" ? window : globalThis);
