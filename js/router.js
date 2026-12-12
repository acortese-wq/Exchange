/* Passfahrt – Routenplaner auf dem swissTLM3D-Strassennetz Graubünden
   Urheber: Alessandro Cortese
   Läuft im Browser (window.PFRouter) und in Node (module.exports). */
(function (root) {
  "use strict";
  const R = 6371000;
  const rad = Math.PI / 180;

  function dist(ax, ay, bx, by) {
    const k = Math.cos(((ay + by) / 2) * rad);
    return Math.hypot((bx - ax) * k, by - ay) * rad * R;
  }

  /* Klassen: 0 Autobahn, 1 Hauptstrasse, 2 Verbindungsstrasse, 3 Nebenstrasse */
  const SPEED = [100, 72, 58, 38]; // km/h, Richtwerte ausserorts
  const PROFILES = {
    fast: { label: "Schnellste", cls: [1, 1, 1, 1.15], curvy: 0, min: 1 },
    curvy: { label: "Kurvig", cls: [3, 1.25, 1, 1.05], curvy: 0.55, min: 0.4 },
    extra: { label: "Extra kurvig", cls: [8, 1.7, 1.05, 1], curvy: 0.85, min: 0.18 },
  };

  /* Binärer Heap (Kosten, Knoten) */
  class Heap {
    constructor() { this.k = []; this.v = []; }
    get size() { return this.k.length; }
    push(key, val) {
      const k = this.k, v = this.v;
      let i = k.length;
      k.push(key); v.push(val);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (k[p] <= key) break;
        k[i] = k[p]; v[i] = v[p]; i = p;
      }
      k[i] = key; v[i] = val;
    }
    pop() {
      const k = this.k, v = this.v;
      const top = v[0], topK = k[0];
      const lk = k.pop(), lv = v.pop();
      if (k.length) {
        let i = 0;
        const n = k.length;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= n) break;
          if (c + 1 < n && k[c + 1] < k[c]) c++;
          if (k[c] >= lk) break;
          k[i] = k[c]; v[i] = v[c]; i = c;
        }
        k[i] = lk; v[i] = lv;
      }
      this.lastKey = topK;
      return top;
    }
  }

  class Network {
    constructor(data) {
      const nn = data.nodes.length / 2;
      this.nx = new Float64Array(nn);
      this.ny = new Float64Array(nn);
      for (let i = 0; i < nn; i++) { this.nx[i] = data.nodes[2 * i] / 1e5; this.ny[i] = data.nodes[2 * i + 1] / 1e5; }
      const E = data.edges.length;
      this.ea = new Int32Array(E); this.eb = new Int32Array(E);
      this.ecls = new Uint8Array(E); this.elen = new Float32Array(E); this.ecurv = new Float32Array(E);
      this.ename = new Int32Array(E);
      this.egravel = new Uint8Array(E); // kurze Naturbelag-Verbindung (tools/connect_network.py)
      this.elimit = new Uint8Array(E); // Tempolimit km/h (OpenStreetMap maxspeed, 0 = unbekannt)
      this.gravelCost = 3; // Schotter: 3 = meiden, 1 = erlaubt, 1e4 = nie
      this.emid = data.edges.map((e) => e[6]);
      this.names = data.names;
      const deg = new Int32Array(nn + 1);
      data.edges.forEach((e, i) => {
        this.ea[i] = e[0]; this.eb[i] = e[1]; this.ecls[i] = e[2]; this.elen[i] = e[3]; this.ecurv[i] = e[4]; this.ename[i] = e[5]; this.egravel[i] = e[7] ? 1 : 0; this.elimit[i] = e[8] || 0;
        deg[e[0]]++; deg[e[1]]++;
      });
      this.off = new Int32Array(nn + 1);
      for (let i = 0; i < nn; i++) this.off[i + 1] = this.off[i] + deg[i];
      this.adj = new Int32Array(this.off[nn]);
      const fill = this.off.slice(0, nn);
      for (let i = 0; i < E; i++) { this.adj[fill[this.ea[i]]++] = i; this.adj[fill[this.eb[i]]++] = i; }
      this.nodeCount = nn; this.edgeCount = E;
      // Zusammenhangskomponenten: nur das grösste Netz ist routbar (keine Inseln wie Fussgängerzonen)
      const comp = new Int32Array(nn).fill(-1);
      let nc = 0, bigC = 0, bigN = 0;
      for (let i = 0; i < nn; i++) {
        if (comp[i] >= 0) continue;
        const st = [i];
        comp[i] = nc;
        let cnt = 0;
        while (st.length) {
          const u = st.pop();
          cnt++;
          for (let k = this.off[u]; k < this.off[u + 1]; k++) {
            const e = this.adj[k];
            const v = this.ea[e] === u ? this.eb[e] : this.ea[e];
            if (comp[v] < 0) { comp[v] = nc; st.push(v); }
          }
        }
        if (cnt > bigN) { bigN = cnt; bigC = nc; }
        nc++;
      }
      this.routable = new Uint8Array(E);
      for (let i = 0; i < E; i++) this.routable[i] = comp[this.ea[i]] === bigC ? 1 : 0;
      // grobes Raster für schnelles Einrasten
      this.grid = new Map();
      this.cell = 0.01;
      for (let i = 0; i < E; i++) {
        const pts = this.edgeCoords(i);
        const seen = new Set();
        for (const p of pts) {
          const k = this._cellKey(p[0], p[1]);
          if (seen.has(k)) continue;
          seen.add(k);
          if (!this.grid.has(k)) this.grid.set(k, []);
          this.grid.get(k).push(i);
        }
      }
      let w = 180, s = 90, e = -180, n = -90;
      for (let i = 0; i < nn; i++) { w = Math.min(w, this.nx[i]); e = Math.max(e, this.nx[i]); s = Math.min(s, this.ny[i]); n = Math.max(n, this.ny[i]); }
      this.bounds = [w, s, e, n];
    }
    _cellKey(x, y) { return Math.floor(x / this.cell) + ":" + Math.floor(y / this.cell); }

    /* Koordinaten einer Kante von a nach b */
    edgeCoords(i) {
      const a = this.ea[i], b = this.eb[i];
      const out = [[this.nx[a], this.ny[a]]];
      const mid = this.emid[i];
      let x = Math.round(this.nx[a] * 1e5), y = Math.round(this.ny[a] * 1e5);
      for (let k = 0; k < mid.length; k += 2) {
        x += mid[k]; y += mid[k + 1];
        out.push([x / 1e5, y / 1e5]);
      }
      out.push([this.nx[b], this.ny[b]]);
      return out;
    }

    edgeCost(i, prof, penalty) {
      const P = PROFILES[prof] || PROFILES.curvy;
      const L = this.elen[i];
      const c = this.ecls[i];
      const curvPerKm = this.ecurv[i] / Math.max(L / 1000, 0.05);
      // Fahrzeit: kurvige Strassen sind langsamer
      const v = (this.elimit[i] ? Math.min(SPEED[c] * 1.1, this.elimit[i]) : SPEED[c]) / (1 + Math.min(curvPerKm, 900) / 450);
      let cost = (L / 1000 / v) * 3600;
      cost *= P.cls[c];
      if (P.curvy) cost *= Math.max(P.min, 1 - P.curvy * Math.min(1, curvPerKm / 350));
      if (penalty && penalty.has(i)) cost *= penalty.factor || 20; // möglichst nie zweimal dieselbe Strasse
      if (this.egravel[i]) cost *= this.gravelCost; // Naturbelag: meiden (Standard), nie oder erlaubt (Adventure-Töff)
      if (this._noAbroad && (this.abroad[this.ea[i]] | this.abroad[this.eb[i]])) cost *= 400; // «ohne Zoll»: Ausland meiden
      if (this.eclosed && this.eclosed[i]) cost *= 300; // Pass mit (typischer) Wintersperre: nur wenn es nicht anders geht
      return cost;
    }

    /* Nächster Punkt auf einer Strasse; minCls = nur Strassen bis zu dieser Klasse */
    snap(lon, lat, opts) {
      opts = opts || {};
      const maxCls = opts.maxCls == null ? 3 : opts.maxCls;
      let best = null;
      for (let ring = 0; ring <= 6 && !best; ring++) {
        const cx = Math.floor(lon / this.cell), cy = Math.floor(lat / this.cell);
        for (let dx = -ring; dx <= ring; dx++) for (let dy = -ring; dy <= ring; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const list = this.grid.get(cx + dx + ":" + (cy + dy));
          if (!list) continue;
          for (const e of list) {
            if (!this.routable[e] || this.ecls[e] > maxCls || (opts.noHighway && this.ecls[e] === 0)) continue;
            const pts = this.edgeCoords(e);
            let along = 0;
            for (let k = 0; k < pts.length - 1; k++) {
              const [ax, ay] = pts[k], [bx, by] = pts[k + 1];
              const kx = Math.cos(lat * rad);
              const vx = (bx - ax) * kx, vy = by - ay;
              const wx = (lon - ax) * kx, wy = lat - ay;
              const l2 = vx * vx + vy * vy;
              const t = l2 > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / l2)) : 0;
              const px = ax + (bx - ax) * t, py = ay + (by - ay) * t;
              const d = dist(lon, lat, px, py);
              const segL = dist(ax, ay, bx, by);
              if (!best || d < best.d) best = { edge: e, seg: k, t, d, lon: px, lat: py, along: along + segL * t };
              along += segL;
            }
          }
        }
        if (best && ring > 0) break; // ein Ring weiter genügt
      }
      if (best) {
        const total = this.edgeCoords(best.edge).reduce((s, p, i, a) => (i ? s + dist(a[i - 1][0], a[i - 1][1], p[0], p[1]) : 0), 0);
        best.frac = total > 0 ? best.along / total : 0;
        best.name = this.names[this.ename[best.edge]] || "";
      }
      return best;
    }

    /* Teilstück einer Kante zwischen zwei Anteilen (0..1), als Koordinaten */
    partial(e, f0, f1) {
      const pts = this.edgeCoords(e);
      const cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]));
      const L = cum[cum.length - 1];
      const at = (f) => {
        const s = f * L;
        let i = 1;
        while (i < cum.length - 1 && cum[i] < s) i++;
        const t = cum[i] - cum[i - 1] > 0 ? (s - cum[i - 1]) / (cum[i] - cum[i - 1]) : 0;
        return { i, p: [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t] };
      };
      const lo = Math.min(f0, f1), hi = Math.max(f0, f1);
      const A = at(lo), B = at(hi);
      const out = [A.p];
      for (let i = A.i; i < B.i; i++) out.push(pts[i]);
      out.push(B.p);
      return f0 <= f1 ? out : out.reverse();
    }

    /* Route zwischen zwei Einrastpunkten */
    leg(s, t, prof, penalty) {
      const L = (e) => this.elen[e];
      if (s.edge === t.edge) {
        return { coords: this.partial(s.edge, s.frac, t.frac), edges: [s.edge], cost: 0 };
      }
      const n = this.nodeCount;
      const dist_ = new Float64Array(n).fill(Infinity);
      const prevE = new Int32Array(n).fill(-1);
      const done = new Uint8Array(n);
      const heap = new Heap();
      const sc = this.edgeCost(s.edge, prof, penalty);
      const seeds = [[this.ea[s.edge], sc * s.frac], [this.eb[s.edge], sc * (1 - s.frac)]];
      for (const [node, c] of seeds) if (c < dist_[node]) { dist_[node] = c; heap.push(c, node); }
      const tc = this.edgeCost(t.edge, prof, penalty);
      const ta = this.ea[t.edge], tb = this.eb[t.edge];
      let best = Infinity, bestEnd = -1;
      while (heap.size) {
        const u = heap.pop();
        const du = heap.lastKey;
        if (done[u]) continue;
        done[u] = 1;
        if (du >= best) break;
        if (u === ta && du + tc * t.frac < best) { best = du + tc * t.frac; bestEnd = ta; }
        if (u === tb && du + tc * (1 - t.frac) < best) { best = du + tc * (1 - t.frac); bestEnd = tb; }
        for (let k = this.off[u]; k < this.off[u + 1]; k++) {
          const e = this.adj[k];
          const v = this.ea[e] === u ? this.eb[e] : this.ea[e];
          if (done[v]) continue;
          const nd = du + this.edgeCost(e, prof, penalty);
          if (nd < dist_[v]) { dist_[v] = nd; prevE[v] = e; heap.push(nd, v); }
        }
      }
      if (bestEnd < 0) return null;
      // Rückverfolgen
      const chain = [];
      let u = bestEnd;
      const startNodes = new Set([this.ea[s.edge], this.eb[s.edge]]);
      while (prevE[u] >= 0) {
        const e = prevE[u];
        chain.push([e, u]);
        u = this.ea[e] === u ? this.eb[e] : this.ea[e];
        if (startNodes.has(u) && prevE[u] < 0) break;
      }
      chain.reverse();
      const coords = [];
      const push = (pts) => { for (const p of pts) { const q = coords[coords.length - 1]; if (!q || q[0] !== p[0] || q[1] !== p[1]) coords.push(p); } };
      // Anfangsstück auf der Startkante bis zum ersten Knoten
      push(this.partial(s.edge, s.frac, u === this.ea[s.edge] ? 0 : 1));
      const edges = [s.edge];
      for (const [e, to] of chain) {
        const pts = this.edgeCoords(e);
        push(to === this.eb[e] ? pts : pts.reverse());
        edges.push(e);
      }
      push(this.partial(t.edge, bestEnd === ta ? 0 : 1, t.frac));
      edges.push(t.edge);
      return { coords, edges, cost: best };
    }

    /* Route über mehrere Punkte [[lon,lat],…] */
    route(points, prof, opts) {
      opts = opts || {};
      this._noAbroad = !!(opts.onlyCH && this.abroad);
      try { return this._route(points, prof, opts); } finally { this._noAbroad = false; }
    }

    /* Gesperrte Passhöhen [[lon,lat],…]: Strassen im Umkreis (m) werden gemieden; leere Liste = keine Sperren */
    setClosed(points, radius) {
      radius = radius || 300;
      const key = JSON.stringify(points || []);
      if (key === this._closedKey) return this.eclosed ? this.eclosed.reduce((a, b) => a + b, 0) : 0;
      this._closedKey = key;
      if (!points || !points.length) { this.eclosed = null; return 0; }
      const m = new Uint8Array(this.edgeCount);
      let n = 0;
      for (const [x, y] of points) {
        const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
          for (const e of this.grid.get(cx + i + ":" + (cy + j)) || []) {
            if (m[e]) continue;
            if (this.edgeCoords(e).some((p) => dist(p[0], p[1], x, y) < radius)) { m[e] = 1; n++; }
          }
        }
      }
      this.eclosed = m;
      return n;
    }

    /* Landesgrenze setzen (Ringe [[x,y]·1e5]): markiert Knoten ausserhalb CH/FL */
    setBorder(rings) {
      const R_ = rings.map((r) => r.map((p) => [p[0] / 1e5, p[1] / 1e5]));
      this.border = R_;
      this.abroad = new Uint8Array(this.nodeCount);
      for (let i = 0; i < this.nodeCount; i++) this.abroad[i] = this.inCH(this.nx[i], this.ny[i]) ? 0 : 1;
    }
    inCH(x, y) {
      if (!this.border) return true;
      let inside = false;
      for (const r of this.border) {
        for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
          const a = r[i], b = r[j];
          if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
        }
      }
      return inside;
    }

    _route(points, prof, opts) {
      const snaps = points.map((p) => this.snap(p[0], p[1], { noHighway: prof !== "fast" }) || this.snap(p[0], p[1]));
      if (snaps.some((x) => !x)) return null;
      const coords = [];
      const penalty = opts.avoidRepeat ? new Set() : null;
      if (penalty) penalty.factor = opts.repeatFactor || 20;
      const legs = [];
      const allEdges = [];
      let cost = 0, gravelM = 0;
      for (let i = 0; i < snaps.length - 1; i++) {
        const l = this.leg(snaps[i], snaps[i + 1], prof, penalty);
        if (!l) return null;
        cost += l.cost;
        legs.push({ from: i, to: i + 1, startIndex: coords.length ? coords.length - 1 : 0 });
        for (const p of l.coords) {
          const q = coords[coords.length - 1];
          if (!q || q[0] !== p[0] || q[1] !== p[1]) coords.push(p);
        }
        if (penalty) l.edges.forEach((e) => penalty.add(e));
        l.edges.forEach((e) => { if (this.egravel[e]) gravelM += this.elen[e]; });
        for (const e of l.edges) if (allEdges[allEdges.length - 1] !== e) allEdges.push(e);
      }
      const out = this.describe(coords, snaps, cost);
      out.gravelM = gravelM;
      out.steps = this.steps(allEdges, out.lengthKm * 1000);
      return out;
    }

    /* Wegbeschreibung: Kantenfolge zu Strassenabschnitten zusammenfassen
       → [{ name, cls, at (m ab Start), m (Länge) }] – Längen auf die Routenlänge skaliert */
    steps(edges, total) {
      let g = [];
      for (const e of edges) {
        const name = this.names[this.ename[e]] || (this.ecls[e] === 0 ? "Autobahn / Autostrasse" : "");
        const last = g[g.length - 1];
        if (last && (!name || name === last.name)) { last.m += this.elen[e]; last.cls = Math.min(last.cls, this.ecls[e]); continue; }
        if (last && !last.name && name) { last.name = name; last.m += this.elen[e]; continue; }
        g.push({ name, cls: this.ecls[e], m: this.elen[e] });
      }
      // kurze Zwischenstücke (Kreisel, Verzweigungen) dem Vorgänger zuschlagen
      const out = [];
      for (const x of g) {
        const last = out[out.length - 1];
        if (last && (x.name === last.name || x.m < 150)) last.m += x.m;
        else out.push(x);
      }
      const sum = out.reduce((a, x) => a + x.m, 0) || 1;
      let at = 0;
      for (const x of out) { x.m = (x.m * total) / sum; x.at = at; at += x.m; }
      return out;
    }

    describe(coords, snaps, cost) {
      let L = 0, curv = 0;
      for (let i = 1; i < coords.length; i++) L += dist(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
      for (let i = 2; i < coords.length; i++) {
        const h1 = Math.atan2((coords[i - 1][0] - coords[i - 2][0]) * Math.cos(coords[i][1] * rad), coords[i - 1][1] - coords[i - 2][1]);
        const h2 = Math.atan2((coords[i][0] - coords[i - 1][0]) * Math.cos(coords[i][1] * rad), coords[i][1] - coords[i - 1][1]);
        const d = Math.abs(((h2 - h1 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
        if (d > 3 * rad) curv += d / rad;
      }
      return { coords, lengthKm: L / 1000, curvPerKm: curv / Math.max(L / 1000, 0.1), snaps, cost };
    }

    /* Rundtour: Start + Ziel-Länge (km). Mehrere Varianten, die beste zuerst. */
    roundTrip(lon, lat, km, prof, opts) {
      opts = opts || {};
      const variants = opts.variants || 8;
      const seed = opts.seed || 1;
      const rnd = mulberry(seed);
      const out = [];
      for (let v = 0; v < variants; v++) {
        // Richtung vorgeben (0 = Norden, im Uhrzeigersinn, Bogenmass) – sonst zufällig
        const bearing0 = opts.bearing != null ? opts.bearing + (rnd() - 0.5) * 1.1 : rnd() * 2 * Math.PI;
        let scale = 1;
        let best = null;
        for (let iter = 0; iter < 3; iter++) {
          const r = ((km * 1000) / (2 * Math.PI * 1.35)) * scale; // Strassen sind ~35 % länger als die Luftlinie
          const pts = [[lon, lat]];
          const n = 3;
          for (let k = 0; k < n; k++) {
            const b = bearing0 + (k * 2 * Math.PI) / (n + 1) + (rnd() - 0.5) * 0.5;
            // Kreismittelpunkt liegt in Richtung bearing0, Punkte auf dem Kreis
            const cxm = r * Math.sin(bearing0), cym = r * Math.cos(bearing0);
            const ang = bearing0 + Math.PI + ((k + 1) * 2 * Math.PI) / (n + 1);
            const px = cxm + r * Math.sin(ang), py = cym + r * Math.cos(ang);
            pts.push([lon + px / (R * rad * Math.cos(lat * rad)), lat + py / (R * rad)]);
            void b;
          }
          pts.push([lon, lat]);
          // Zwischenpunkte auf Haupt-/Verbindungsstrassen legen (keine Sackgassen)
          const via = pts.map((p, i) => {
            if (i === 0 || i === pts.length - 1) return p;
            // ausserhalb des Netzes (z. B. jenseits der Grenze) → Richtung Start zurückziehen
            for (const f of [1, 0.85, 0.7, 0.55, 0.4, 0.25]) {
              const x = lon + (p[0] - lon) * f, y = lat + (p[1] - lat) * f;
              if (opts.onlyCH && !this.inCH(x, y)) continue;
              const s = this.snap(x, y, { maxCls: 2, noHighway: true });
              if (s && s.d < 2500 && (!opts.onlyCH || this.inCH(s.lon, s.lat))) return [s.lon, s.lat];
            }
            return null;
          }).filter(Boolean);
          const r_ = this.route(via, prof, { avoidRepeat: true, onlyCH: opts.onlyCH });
          if (!r_) break;
          r_.via = via;
          if (!best || Math.abs(r_.lengthKm - km) < Math.abs(best.lengthKm - km)) best = r_;
          const ratio = km / r_.lengthKm;
          if (Math.abs(1 - ratio) < 0.12) break;
          scale *= Math.max(0.5, Math.min(1.8, ratio));
        }
        if (best) {
          best.variant = v;
          best.repeat = repeatShare(best.coords);
          best.score = best.curvPerKm - (Math.abs(best.lengthKm - km) / km) * 300 - best.repeat * 1500;
          if (opts.bearing != null) {
            // Schwerpunkt der Runde soll in der gewünschten Richtung liegen
            let mx = 0, my = 0;
            const st = Math.max(1, Math.floor(best.coords.length / 200));
            let k = 0;
            for (let i = 0; i < best.coords.length; i += st, k++) { mx += best.coords[i][0]; my += best.coords[i][1]; }
            const b = Math.atan2((mx / k - lon) * Math.cos(lat * rad), my / k - lat);
            const dev = Math.abs(((b - opts.bearing + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
            best.score -= (dev / Math.PI) * 500;
          }
          out.push(best);
        }
      }
      return out.sort((a, b) => b.score - a.score);
    }
  }

  /* «Pässe sammeln»: Rundtour über eine Kombination von Pässen, die ins Budget passt.
     passes = [{id, name, lon, lat}], km = Ziel-Länge; Bewertung aus Sicht des Töfffahrers:
     viele Kurven pro km, möglichst keine Strasse doppelt, viele Pässe, Länge nahe am Budget. */
  Network.prototype.passTour = function (lon, lat, km, prof, passes, opts) {
    opts = opts || {};
    const maxEval = opts.maxEval || 45;
    const est = (pts) => { let L = 0; for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1].lon, pts[i - 1].lat, pts[i].lon, pts[i].lat); return (L * 1.45) / 1000; };
    const S = { lon, lat };
    let near = passes.filter((p) => dist(lon, lat, p.lon, p.lat) / 1000 * 2.6 < km * 1.1 && (!opts.onlyCH || this.inCH(p.lon, p.lat)));
    if (opts.bearing != null) {
      // nur Pässe in der gewünschten Himmelsrichtung (±75°); ganz nahe Pässe zählen immer
      const dir = near.filter((p) => {
        if (dist(lon, lat, p.lon, p.lat) < 8000) return true;
        const b = Math.atan2((p.lon - lon) * Math.cos(lat * rad), p.lat - lat);
        return Math.abs(((b - opts.bearing + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) < 75 * rad;
      });
      if (dir.length) near = dir;
    }
    const cands = [];
    for (let a = 0; a < near.length; a++) {
      cands.push([near[a]]);
      for (let b = 0; b < near.length; b++) {
        if (b === a) continue;
        cands.push([near[a], near[b]]);
        for (let c = 0; c < near.length; c++) if (c !== a && c !== b) cands.push([near[a], near[b], near[c]]);
      }
    }
    const scored = cands.map((ps) => ({ ps, e: est([S].concat(ps, [S])) }))
      .filter((x) => x.e > km * 0.55 && x.e < km * 1.15)
      .sort((x, y) => y.ps.length - x.ps.length || Math.abs(x.e - km) - Math.abs(y.e - km));
    const out = [];
    const seen = new Set();
    for (const x of scored) {
      if (out.length >= maxEval) break;
      const key = x.ps.map((p) => p.id).slice().sort().join("+");
      if (seen.has(key + x.ps.length) && x.ps.length > 1 && seen.size > maxEval) continue;
      seen.add(key + x.ps.length);
      const r = this.route([[lon, lat]].concat(x.ps.map((p) => [p.lon, p.lat]), [[lon, lat]]), prof, { avoidRepeat: true, onlyCH: opts.onlyCH });
      if (!r || r.lengthKm > km * 1.2) continue;
      r.repeat = repeatShare(r.coords);
      r.passes = x.ps.map((p) => p.id);
      r.via = [[lon, lat]].concat(x.ps.map((p) => [p.lon, p.lat]), [[lon, lat]]);
      // Stichstrassen (hoch und wieder runter) dürfen doppelt gefahren werden → geringere Strafe
      r.score = r.curvPerKm + x.ps.length * 30 - r.repeat * (opts.repeatW || 1500) - (Math.abs(r.lengthKm - km) / km) * 250;
      out.push(r);
    }
    return out.sort((a, b) => b.score - a.score);
  };

  /* «Ziel-Runde»: Start → Ziel → Start, hin und zurück auf verschiedenen Wegen.
     opts.hin / opts.back: feste Zwischenziele (z. B. hin über Julier, zurück über Splügen);
     leer = automatisch aus opts.passes wählen. opts.stich: Stichstrassen auf dem Hinweg. */
  Network.prototype.targetLoop = function (S, Z, prof, opts) {
    opts = opts || {};
    const D = dist(S.lon, S.lat, Z.lon, Z.lat);
    const stich = opts.stich || [];
    const make = (hin, back) => {
      const seq = [S].concat(orderPasses(S, hin.concat(stich), false), [Z], orderPasses(Z, back, false), [S]);
      const r = this.route(seq.map((p) => [p.lon, p.lat]), prof, { avoidRepeat: true, repeatFactor: stich.length ? 6 : 20, onlyCH: opts.onlyCH });
      if (!r) return null;
      r.repeat = repeatShare(r.coords);
      r.chainPts = seq;
      r.hin = hin.map((p) => p.id); r.back = back.map((p) => p.id);
      return r;
    };
    const hinFix = opts.hin && opts.hin.length ? opts.hin : null;
    const backFix = opts.back && opts.back.length ? opts.back : null;
    // Kandidaten: Pässe, die keinen grossen Umweg bedeuten
    const det = (p) => (dist(S.lon, S.lat, p.lon, p.lat) + dist(p.lon, p.lat, Z.lon, Z.lat)) / Math.max(D, 1);
    const cands = (opts.passes || [])
      .filter((p) => det(p) < 1.6 + 20000 / Math.max(D, 1) && dist(p.lon, p.lat, Z.lon, Z.lat) > 3000 && dist(p.lon, p.lat, S.lon, S.lat) > 3000)
      .filter((p) => !opts.onlyCH || this.inCH(p.lon, p.lat))
      .sort((a, b) => det(a) - det(b)).slice(0, 8);
    const hinOpts = hinFix ? [hinFix] : [[]].concat(cands.map((p) => [p]));
    const backOpts = backFix ? [backFix] : [[]].concat(cands.map((p) => [p]));
    const combos = [];
    for (const h of hinOpts) for (const b of backOpts) {
      if (h.length && b.length && h[0].id === b[0].id) continue;
      const est = (h.length ? det(h[0]) : 1) + (b.length ? det(b[0]) : 1);
      combos.push({ h, b, est, k: h.length + b.length });
    }
    // zuerst Kombinationen mit verschiedenen Pässen hin und zurück, kurze Umwege bevorzugt
    combos.sort((x, y) => y.k - x.k || x.est - y.est);
    const pick = [];
    const want = opts.maxEval || 10;
    const fixedBoth = hinFix && backFix;
    if (fixedBoth) pick.push(combos[0]);
    else {
      pick.push(...combos.filter((c) => c.k === 2).slice(0, want - 2));
      pick.push(...combos.filter((c) => c.k < 2).slice(0, 2));
    }
    const out = [];
    let minL = Infinity;
    for (const c of pick) {
      const r = make(c.h, c.b);
      if (!r) continue;
      minL = Math.min(minL, r.lengthKm);
      out.push(r);
    }
    for (const r of out) r.score = r.curvPerKm - r.repeat * 1500 - Math.max(0, r.lengthKm / minL - 1.35) * 250 + (r.hin.length + r.back.length) * 15;
    return out.sort((a, b) => b.score - a.score);
  };

  /* Aus vielen Varianten n deutlich verschiedene wählen (wie «Round-Trip Routing» bei Garmin):
     die beste zuerst, dann jeweils die beste, die sich mit den gewählten wenig überschneidet. */
  function pickDistinct(variants, n) {
    n = n || 3;
    const cells = variants.map((v) => {
      const set = new Set();
      for (const p of resample(v.coords, 250)) set.add(Math.round(p[0] / 0.004) + ":" + Math.round(p[1] / 0.003));
      return set;
    });
    const overlap = (a, b) => { let k = 0; for (const x of a) if (b.has(x)) k++; return k / Math.max(1, Math.min(a.size, b.size)); };
    const chosen = [];
    for (const lim of [0.55, 0.75, 0.9, 1.01]) {
      for (let i = 0; i < variants.length && chosen.length < n; i++) {
        if (chosen.includes(i)) continue;
        if (chosen.every((j) => overlap(cells[i], cells[j]) < lim)) chosen.push(i);
      }
      if (chosen.length >= n) break;
    }
    return chosen.map((i) => variants[i]);
  }

  /* Anteil doppelt befahrener Strecke (Hin- und Rückweg auf derselben Strasse) */
  function repeatShare(coords) {
    // in 20-m-Schritten; doppelt = dieselbe Stelle nach mindestens 300 m Fahrt erneut befahren
    const pts = resample(coords, 20);
    const last = new Map();
    let rep = 0;
    for (let i = 0; i < pts.length; i++) {
      const k = Math.round(pts[i][0] * 3000) + ":" + Math.round(pts[i][1] * 4500);
      const j = last.get(k);
      if (j != null && i - j > 15) rep++;
      last.set(k, i);
    }
    return rep / Math.max(1, pts.length);
  }

  function mulberry(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- Hilfen für Höhen, GPX und Links ---------- */

  /* gleichmässig neu abtasten (≈ step m) */
  function resample(coords, step) {
    step = step || 10;
    const out = [coords[0].slice()];
    let carry = 0;
    for (let i = 1; i < coords.length; i++) {
      const a = coords[i - 1], b = coords[i];
      const L = dist(a[0], a[1], b[0], b[1]);
      let s = step - carry;
      while (s <= L) {
        const t = s / L;
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t].concat(a.length > 2 ? [a[2] + (b[2] - a[2]) * t] : []));
        s += step;
      }
      carry = L - (s - step);
    }
    const last = coords[coords.length - 1];
    if (dist(out[out.length - 1][0], out[out.length - 1][1], last[0], last[1]) > 1) out.push(last.slice());
    return out;
  }

  /* Tunnel/Brücken: unfahrbare Steigungen linear überbrücken (wie tools/build_routes.py) */
  function fixStructures(coords, gmax) {
    gmax = gmax || 0.16;
    const n = coords.length;
    const h = coords.map((c) => c[2]);
    const s = new Float64Array(n);
    for (let i = 1; i < n; i++) s[i] = s[i - 1] + dist(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
    const bad = new Uint8Array(n);
    for (let i = 1; i < n; i++) if (s[i] > s[i - 1] && Math.abs(h[i] - h[i - 1]) / (s[i] - s[i - 1]) > gmax * 1.4) bad[i] = 1;
    const structures = [];
    let i = 1;
    while (i < n) {
      if (!bad[i]) { i++; continue; }
      let a = i - 1, b = i;
      for (;;) {
        let j = b + 1;
        while (j < n && !bad[j] && s[j] - s[b] < 250) j++;
        if (j < n && bad[j]) b = j; else break;
      }
      for (let k = 0; k < 400 && Math.abs(h[b] - h[a]) / Math.max(1, s[b] - s[a]) > gmax; k++) { a = Math.max(0, a - 1); b = Math.min(n - 1, b + 1); }
      let diff = 0;
      for (let k = a; k <= b; k++) {
        const nh = h[a] + ((h[b] - h[a]) * (s[k] - s[a])) / Math.max(1, s[b] - s[a]);
        diff += h[k] - nh;
        h[k] = nh;
      }
      structures.push({ km0: s[a] / 1000, km1: s[b] / 1000, type: diff > 0 ? "tunnel" : "bruecke" });
      i = b + 1;
    }
    return { coords: coords.map((c, k) => [c[0], c[1], Math.round(h[k] * 10) / 10]), structures };
  }

  function esc(x) { return String(x).replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[c])); }

  /* GPX 1.1 mit Track (genaue Linie) und Route (Wegpunkte fürs Navi) */
  function toGPX(name, coords, waypoints) {
    const trk = coords.map((c) => `<trkpt lat="${c[1].toFixed(6)}" lon="${c[0].toFixed(6)}">${c.length > 2 && isFinite(c[2]) ? `<ele>${c[2].toFixed(1)}</ele>` : ""}</trkpt>`).join("\n      ");
    const rte = (waypoints || []).map((w) => `<rtept lat="${w.lat.toFixed(6)}" lon="${w.lon.toFixed(6)}"><name>${esc(w.name)}</name></rtept>`).join("\n    ");
    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Passfahrt – Motorradmekka Graubünden" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(name)}</name><author><name>Passfahrt</name></author></metadata>
  ${rte ? `<rte><name>${esc(name)}</name>\n    ${rte}\n  </rte>` : ""}
  <trk><name>${esc(name)}</name><trkseg>
      ${trk}
  </trkseg></trk>
</gpx>
`;
  }

  /* Planung in einen kurzen Link packen: ?p=curvy~9.53,46.85~9.83,46.80 */
  function encodePlan(plan) {
    const pts = plan.points.map((p) => `${p.lon.toFixed(5)},${p.lat.toFixed(5)}${p.pass ? "," + p.pass : ""}`);
    return [plan.profile, plan.mode === "round" ? `r${plan.km}` : ""].concat(pts).filter((x, i) => i !== 1 || x).join("~");
  }
  function decodePlan(str) {
    const parts = String(str).split("~");
    const plan = { profile: PROFILES[parts[0]] ? parts[0] : "curvy", mode: "ab", km: 0, points: [] };
    for (const p of parts.slice(1)) {
      if (/^r\d+$/.test(p)) { plan.mode = "round"; plan.km = +p.slice(1); continue; }
      const [lon, lat, pass] = p.split(",");
      if (isFinite(+lon) && isFinite(+lat)) plan.points.push({ lon: +lon, lat: +lat, pass: pass || undefined });
    }
    return plan;
  }

  /**
   * Beste Reihenfolge, um mehrere Pässe zu verbinden (Luftlinie als Schätzung).
   * start: {lon, lat} oder null (dann beginnt die Kette beim ersten Pass, Reihenfolge frei)
   * round: zurück zum Start. Bis 8 Pässe exakt (alle Reihenfolgen), sonst Nächster-Nachbar + 2-opt.
   */
  function orderPasses(start, passes, round) {
    const n = passes.length;
    if (n <= 1) return passes.slice();
    const d = (a, b) => dist(a.lon, a.lat, b.lon, b.lat);
    const cost = (ord) => {
      let c = 0;
      let prev = start;
      for (const i of ord) { if (prev) c += d(prev, passes[i]); prev = passes[i]; }
      if (round && start) c += d(prev, start);
      return c;
    };
    let best = null, bestC = Infinity;
    if (n <= 8) {
      const perm = (arr, k) => {
        if (k === arr.length) { const c = cost(arr); if (c < bestC) { bestC = c; best = arr.slice(); } return; }
        for (let i = k; i < arr.length; i++) {
          [arr[k], arr[i]] = [arr[i], arr[k]];
          perm(arr, k + 1);
          [arr[k], arr[i]] = [arr[i], arr[k]];
        }
      };
      perm([...Array(n).keys()], 0);
    } else {
      const left = new Set(passes.keys());
      let cur = start || passes[0];
      best = [];
      if (!start) { best.push(0); left.delete(0); }
      while (left.size) {
        let bi = -1, bd = Infinity;
        for (const i of left) { const x = d(cur, passes[i]); if (x < bd) { bd = x; bi = i; } }
        best.push(bi); left.delete(bi); cur = passes[bi];
      }
      let improved = true;
      bestC = cost(best);
      while (improved) {
        improved = false;
        for (let i = 0; i < n - 1; i++) for (let j = i + 1; j < n; j++) {
          const t = best.slice(0, i).concat(best.slice(i, j + 1).reverse(), best.slice(j + 1));
          const c = cost(t);
          if (c < bestC - 1) { best = t; bestC = c; improved = true; }
        }
      }
    }
    return best.map((i) => passes[i]);
  }

  const api = { Network, PROFILES, SPEED, dist, resample, fixStructures, toGPX, encodePlan, decodePlan, repeatShare, orderPasses, pickDistinct };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PFRouter = api;
})(typeof window !== "undefined" ? window : globalThis);
