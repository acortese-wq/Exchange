/* Passfahrt – Innerorts-Erkennung und Höchstgeschwindigkeiten
 * Daten: data/zones.json (Bauzonen ARE, zu Siedlungsflächen zusammengefasst)
 * Regel (SSV Art. 4a): innerorts 50 km/h, ausserorts 80 km/h.
 * Urheber: Alessandro Cortese
 */
(function (root) {
  "use strict";
  const CELL = 0.01;

  function decodeRing(arr) {
    const pts = [];
    let x = arr[0], y = arr[1];
    pts.push([x / 1e5, y / 1e5]);
    for (let i = 2; i < arr.length; i += 2) {
      x += arr[i]; y += arr[i + 1];
      pts.push([x / 1e5, y / 1e5]);
    }
    return pts;
  }

  function inRing(ring, lon, lat) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  function Zones(data) {
    this.inside = data.limitInside || 50;
    this.outside = data.limitOutside || 80;
    this.zones = data.zones.map((z) => {
      const rings = z.r.map(decodeRing);
      let w = 180, e = -180, s = 90, n = -90;
      rings[0].forEach(([x, y]) => { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; });
      return { name: z.n, rings, bbox: [w, s, e, n] };
    });
    this.grid = new Map();
    this.zones.forEach((z, zi) => {
      const [w, s, e, n] = z.bbox;
      for (let gx = Math.floor(w / CELL); gx <= Math.floor(e / CELL); gx++)
        for (let gy = Math.floor(s / CELL); gy <= Math.floor(n / CELL); gy++) {
          const k = gx + ":" + gy;
          if (!this.grid.has(k)) this.grid.set(k, []);
          this.grid.get(k).push(zi);
        }
    });
  }

  /** Index der Innerortsfläche an (lon, lat) oder -1 */
  Zones.prototype.at = function (lon, lat) {
    const cand = this.grid.get(Math.floor(lon / CELL) + ":" + Math.floor(lat / CELL));
    if (!cand) return -1;
    for (const zi of cand) {
      const z = this.zones[zi];
      const b = z.bbox;
      if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
      if (!inRing(z.rings[0], lon, lat)) continue;
      let hole = false;
      for (let r = 1; r < z.rings.length; r++) if (inRing(z.rings[r], lon, lat)) { hole = true; break; }
      if (!hole) return zi;
    }
    return -1;
  };

  /**
   * Tempolimit je Punkt einer Route.
   * Kurze Unterbrüche (< minGap m) innerhalb einer Ortschaft werden geschlossen,
   * kurze Innerorts-Stücke (< minIn m, z.B. Streifen am Rand) ignoriert.
   * Liefert { limit: Float64Array km/h, zone: Int32Array, towns: [{name, s0, s1}] }
   */
  Zones.prototype.limits = function (coords, s, opt) {
    opt = Object.assign({ minGap: 120, minIn: 60 }, opt || {});
    const n = coords.length;
    const zone = new Int32Array(n);
    for (let i = 0; i < n; i++) zone[i] = this.at(coords[i][0], coords[i][1]);
    // Läufe bilden
    let runs = [];
    for (let i = 0; i < n;) {
      let j = i;
      while (j + 1 < n && (zone[j + 1] >= 0) === (zone[i] >= 0)) j++;
      runs.push({ i0: i, i1: j, inside: zone[i] >= 0 });
      i = j + 1;
    }
    const len = (r) => s[r.i1] - s[r.i0] + (r.i1 + 1 < n ? s[r.i1 + 1] - s[r.i1] : 0);
    // kurze Ausserorts-Lücken zwischen zwei Innerorts-Läufen schliessen
    for (let k = 1; k + 1 < runs.length; k++) {
      const r = runs[k];
      if (!r.inside && runs[k - 1].inside && runs[k + 1].inside && len(r) < opt.minGap) {
        const zi = zone[runs[k - 1].i1];
        for (let i = r.i0; i <= r.i1; i++) zone[i] = zi;
      }
    }
    // kurze Innerorts-Stücke verwerfen
    runs = [];
    for (let i = 0; i < n;) {
      let j = i;
      while (j + 1 < n && (zone[j + 1] >= 0) === (zone[i] >= 0)) j++;
      runs.push({ i0: i, i1: j, inside: zone[i] >= 0 });
      i = j + 1;
    }
    const towns = [];
    runs.forEach((r) => {
      if (!r.inside) return;
      if (len(r) < opt.minIn) { for (let i = r.i0; i <= r.i1; i++) zone[i] = -1; return; }
      // Name: häufigste Zone im Lauf
      const cnt = {};
      for (let i = r.i0; i <= r.i1; i++) cnt[zone[i]] = (cnt[zone[i]] || 0) + 1;
      const zi = +Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
      const name = this.zones[zi].name;
      const last = towns[towns.length - 1];
      if (last && last.name === name && s[r.i0] - last.s1 < 400) last.s1 = s[r.i1];
      else towns.push({ name, s0: s[r.i0], s1: s[r.i1] });
    });
    const limit = new Float64Array(n);
    for (let i = 0; i < n; i++) limit[i] = zone[i] >= 0 ? this.inside : this.outside;
    return { limit, zone, towns };
  };

  /** Ortschaft und Limit an Distanz sd (m) */
  Zones.townAt = function (lim, sd) {
    for (const t of lim.towns) if (sd >= t.s0 && sd <= t.s1) return t;
    return null;
  };

  const api = { Zones, decodeRing, inRing };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PFZones = api;
})(typeof window !== "undefined" ? window : globalThis);
