/* Passfahrt – Strassennetz von überall: OpenStreetMap live (Overpass) → Netz im Format von data/network.json
 * Urheber: Alessandro Cortese
 *
 * Ausserhalb des eingebauten Netzes (Graubünden und Umgebung) lädt die App die Strassen rund um den Start
 * aus OpenStreetMap nach – nur Strassen, die ein Töfffahrer fahren will und darf: Autobahn bis Nebenstrasse
 * (unclassified), ohne Quartierstrassen, Feldwege und Fahrverbote. Danach rechnet derselbe Router wie in
 * Graubünden die kurvigste Runde.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PFOsm = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const rad = Math.PI / 180;
  const R = 6371000;
  const dist = (ax, ay, bx, by) => {
    const x = (bx - ax) * rad * Math.cos(((ay + by) / 2) * rad), y = (by - ay) * rad;
    return Math.sqrt(x * x + y * y) * R;
  };

  // Overpass-Server (öffentlich, ODbL-Daten © OpenStreetMap-Mitwirkende) – der nächste, wenn einer nicht antwortet
  const ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
  ];
  const HW = "motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified";
  const UNPAVED = /^(unpaved|gravel|fine_gravel|compacted|dirt|earth|ground|grass|mud|sand|pebblestone|rock|wood|grass_paver)$/;

  /* bbox = [west, south, east, north] */
  function query(b) {
    const bb = `${b[1].toFixed(4)},${b[0].toFixed(4)},${b[3].toFixed(4)},${b[2].toFixed(4)}`;
    return `[out:json][timeout:120][maxsize:536870912];
way["highway"~"^(${HW})$"]["area"!="yes"]["access"!~"^(no|private)$"]["vehicle"!~"^(no|private)$"]["motor_vehicle"!~"^(no|private|agricultural|forestry|destination|delivery)$"]["motorcycle"!~"^(no|private)$"](${bb})->.w;
.w out body geom qt;
node(w.w)["mountain_pass"="yes"];
out body qt;`;
  }

  /* Pausenorte: Restaurant, Café, Biergarten, Glace, Berghütte (nur mit Namen) */
  function poiQuery(b) {
    const bb = `${b[1].toFixed(4)},${b[0].toFixed(4)},${b[3].toFixed(4)},${b[2].toFixed(4)}`;
    return `[out:json][timeout:90];
(node["amenity"~"^(restaurant|cafe|biergarten|ice_cream)$"]["name"](${bb});
 node["tourism"="alpine_hut"]["name"](${bb}););
out qt;`;
  }
  const POI_C = { restaurant: 0, cafe: 1, alpine_hut: 2, biergarten: 3, ice_cream: 4 };
  /* → [[x·1e5, y·1e5, Kategorie, Name]] wie data/pois.json */
  function toPois(json) {
    const out = [];
    for (const el of json.elements || []) {
      if (el.type !== "node" || !el.tags || !el.tags.name) continue;
      const c = POI_C[el.tags.amenity] != null ? POI_C[el.tags.amenity] : POI_C[el.tags.tourism];
      if (c == null) continue;
      out.push([Math.round(el.lon * 1e5), Math.round(el.lat * 1e5), c, el.tags.name]);
    }
    return { p: out };
  }

  /* Tempolimits entlang einer Strecke aus dem OSM-Netz (Format wie PFZones.limits) */
  const DEF = [120, 90, 80, 70];
  function limits(net, coords) {
    const n = coords.length, limit = new Float64Array(n);
    let cur = 80;
    for (let i = 0; i < n; i++) {
      if (i % 8 === 0) {
        const sn = net.snap(coords[i][0], coords[i][1], { maxCls: 3 });
        if (sn && sn.d < 80) cur = net.elimit[sn.edge] || DEF[net.ecls[sn.edge]];
      }
      limit[i] = cur;
    }
    return { limit, zone: new Int32Array(n).fill(-1), towns: [] };
  }

  /* Klasse wie swissTLM3D: 0 Autobahn/Autostrasse, 1 Hauptstrasse, 2 Verbindungsstrasse, 3 Nebenstrasse */
  function klass(t) {
    const h = (t.highway || "").replace(/_link$/, "");
    if (h === "motorway") return 0;
    if (h === "trunk") return t.motorroad === "yes" || (t.oneway === "yes" && /^(2|3|4)$/.test(t.lanes || "")) ? 0 : 1;
    if (h === "primary") return 1;
    if (h === "secondary") return 2;
    return 3;
  }

  /* Tempolimit aus maxspeed (km/h); «DE:rural» usw. nach Landesregel, 0 = unbekannt */
  const ZONE = { urban: 50, rural: { DE: 100, AT: 100, IT: 90, FR: 80, CH: 80, LI: 80, SI: 90, ES: 90, CZ: 90, PL: 90, NL: 80, BE: 70, GB: 97, UK: 97 }, motorway: { DE: 130, AT: 130, IT: 130, FR: 130, CH: 120, ES: 120, GB: 112, UK: 112 }, trunk: 100, living_street: 20, walk: 7, zone30: 30, zone20: 20 };
  function maxspeed(t) {
    const v = t["maxspeed:forward"] || t.maxspeed || "";
    if (!v || v === "signals" || v === "variable") return 0;
    if (v === "none") return 130;
    let m = v.match(/^(\d+(?:\.\d+)?)\s*(mph)?/);
    if (m) return Math.min(130, Math.round(+m[1] * (m[2] ? 1.609 : 1)));
    m = v.match(/^([A-Z]{2}):(\w+)/);
    if (m) {
      const z = ZONE[m[2]];
      if (typeof z === "number") return z;
      if (z) return z[m[1]] || (m[2] === "motorway" ? 120 : 90);
    }
    return 0;
  }

  function simplify(line, tol) {
    if (line.length < 3) return line;
    const k = Math.cos(line[0][1] * rad) * R * rad, m = R * rad;
    const keep = new Uint8Array(line.length);
    keep[0] = keep[line.length - 1] = 1;
    const st = [[0, line.length - 1]];
    while (st.length) {
      const [a, b] = st.pop();
      const ax = line[a][0] * k, ay = line[a][1] * m, dx = line[b][0] * k - ax, dy = line[b][1] * m - ay;
      const L = Math.hypot(dx, dy) || 1e-9;
      let best = 0, bi = -1;
      for (let i = a + 1; i < b; i++) {
        const d = Math.abs(dy * (line[i][0] * k - ax) - dx * (line[i][1] * m - ay)) / L;
        if (d > best) { best = d; bi = i; }
      }
      if (best > tol) { keep[bi] = 1; st.push([a, bi], [bi, b]); }
    }
    return line.filter((_, i) => keep[i]);
  }

  /* Summe der Richtungsänderungen in Grad (ohne Knicke < 3°) – wie tools/build_network.py */
  function curviness(line) {
    let tot = 0;
    for (let i = 2; i < line.length; i++) {
      const a = line[i - 2], b = line[i - 1], c = line[i];
      const h1 = Math.atan2((b[0] - a[0]) * Math.cos(b[1] * rad), b[1] - a[1]);
      const h2 = Math.atan2((c[0] - b[0]) * Math.cos(b[1] * rad), c[1] - b[1]);
      const d = Math.abs(((h2 - h1 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      if (d > 3 * rad) tot += d / rad;
    }
    return tot;
  }

  /* Overpass-Antwort → { names, nodes, edges, passes } (Format wie data/network.json) */
  function toNetwork(json) {
    const ways = [], passes = [];
    for (const el of json.elements || []) {
      if (el.type === "way" && el.geometry && el.nodes && el.nodes.length === el.geometry.length && el.nodes.length > 1) ways.push(el);
      else if (el.type === "node" && el.tags && el.tags.mountain_pass === "yes" && el.tags.name) {
        passes.push({ id: "osm" + el.id, name: el.tags.name, lon: el.lon, lat: el.lat, height: parseFloat(el.tags.ele) || 0, osm: true });
      }
    }
    // Knoten, an denen sich Strassen treffen (oder enden) = Netzknoten
    const use = new Map();
    for (const w of ways) w.nodes.forEach((id, i) => use.set(id, (use.get(id) || 0) + (i === 0 || i === w.nodes.length - 1 ? 2 : 1)));
    const nodeIdx = new Map(), nodes = [], names = [""], nameIdx = new Map([["", 0]]), edges = [];
    const nodeOf = (id, g) => {
      let i = nodeIdx.get(id);
      if (i == null) { i = nodes.length / 2; nodeIdx.set(id, i); nodes.push(Math.round(g.lon * 1e5), Math.round(g.lat * 1e5)); }
      return i;
    };
    let total = 0;
    for (const w of ways) {
      const t = w.tags || {};
      const cls = klass(t);
      const nm = t.name ? (t.ref && cls <= 1 ? `${t.name} (${t.ref})` : t.name) : t.ref || "";
      let ni = nameIdx.get(nm);
      if (ni == null) { ni = names.length; names.push(nm); nameIdx.set(nm, ni); }
      const gravel = UNPAVED.test(t.surface || "") || /^(grade[2-5])$/.test(t.tracktype || "") ? 1 : 0;
      const lim = maxspeed(t);
      let from = 0;
      for (let i = 1; i < w.nodes.length; i++) {
        if (i < w.nodes.length - 1 && use.get(w.nodes[i]) < 2) continue;
        const raw = w.geometry.slice(from, i + 1).map((g) => [g.lon, g.lat]);
        const a = nodeOf(w.nodes[from], w.geometry[from]), b = nodeOf(w.nodes[i], w.geometry[i]);
        from = i;
        if (a === b && raw.length < 3) continue;
        const ln = simplify(raw, 2.5);
        let L = 0;
        for (let k = 1; k < ln.length; k++) L += dist(ln[k - 1][0], ln[k - 1][1], ln[k][0], ln[k][1]);
        if (L < 1) L = 1;
        total += L;
        const mid = [];
        let px = Math.round(ln[0][0] * 1e5), py = Math.round(ln[0][1] * 1e5);
        for (let k = 1; k < ln.length - 1; k++) {
          const x = Math.round(ln[k][0] * 1e5), y = Math.round(ln[k][1] * 1e5);
          mid.push(x - px, y - py); px = x; py = y;
        }
        const e = [a, b, cls, Math.round(L), Math.round(curviness(ln)), ni, mid];
        if (gravel || lim) e.push(gravel);
        if (lim) e.push(lim);
        edges.push(e);
      }
    }
    return {
      source: "© OpenStreetMap-Mitwirkende (ODbL), live via Overpass",
      format: "wie data/network.json", names, nodes, edges, passes, km: Math.round(total / 1000),
    };
  }

  /* Gebiet für eine Planung: Rundtour → Kreis um den Start (so weit, wie die Runde reicht), sonst Rahmen um alle Punkte.
     Auf ein Raster gerundet, damit dasselbe Gebiet aus dem Zwischenspeicher kommt. */
  function regionFor(points, km) {
    const lat0 = points[0].lat;
    const kx = 1 / (111.32 * Math.cos(lat0 * rad)), ky = 1 / 110.57;
    let w, s, e, n;
    if (points.length === 1) {
      const r = Math.min(90, Math.max(20, Math.ceil((km || 150) * 0.33 / 10) * 10)); // km
      const cx = Math.round(points[0].lon * 20) / 20, cy = Math.round(points[0].lat * 20) / 20;
      w = cx - r * kx; e = cx + r * kx; s = cy - r * ky; n = cy + r * ky;
    } else {
      w = Math.min(...points.map((p) => p.lon)); e = Math.max(...points.map((p) => p.lon));
      s = Math.min(...points.map((p) => p.lat)); n = Math.max(...points.map((p) => p.lat));
      const m = 15; // km Rand für Umwege über kurvige Strassen
      w = Math.floor((w - m * kx) * 20) / 20; e = Math.ceil((e + m * kx) * 20) / 20;
      s = Math.floor((s - m * ky) * 20) / 20; n = Math.ceil((n + m * ky) * 20) / 20;
    }
    const b = [w, s, e, n].map((x) => Math.round(x * 1000) / 1000);
    return { bbox: b, key: b.join(","), km: Math.round(Math.max((b[2] - b[0]) / kx, (b[3] - b[1]) / ky)) };
  }
  const contains = (bbox, p, marginDeg) => p.lon > bbox[0] + (marginDeg || 0) && p.lon < bbox[2] - (marginDeg || 0) && p.lat > bbox[1] + (marginDeg || 0) && p.lat < bbox[3] - (marginDeg || 0);

  /* Laden mit Zwischenspeicher (Cache API, 14 Tage) und Ausweich-Servern */
  async function fetchRegion(region, opts) {
    opts = opts || {};
    const doFetch = opts.fetch || fetch;
    const pois = opts.kind === "pois";
    const cacheKey = `https://passfahrt.local/osm/${pois ? "pois" : "v2"}/` + region.key;
    let cache = null;
    try { cache = typeof caches !== "undefined" ? await caches.open("passfahrt-osm") : null; } catch (e) { cache = null; }
    let stale = null;
    if (cache) {
      const hit = await cache.match(cacheKey);
      // offline gespeicherte Gebiete (opts.maxAge = Infinity) verfallen nie; sonst 14 Tage
      if (hit && Date.now() - (+hit.headers.get("x-time") || 0) < (opts.maxAge || 14 * 864e5)) return hit.json();
      if (hit) stale = hit; // abgelaufen: neu laden, im Funkloch aber die alte Fassung nehmen
    }
    const body = "data=" + encodeURIComponent(pois ? poiQuery(region.bbox) : query(region.bbox));
    let lastErr = null;
    for (const url of opts.endpoints || ENDPOINTS) {
      try {
        const res = await doFetch(url, { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded" } });
        if (!res.ok) { lastErr = new Error(`${url}: HTTP ${res.status}`); continue; }
        const json = await res.json();
        if (!json.elements || (!pois && !json.elements.length)) { lastErr = new Error("keine Strassen im Gebiet"); continue; }
        const data = pois ? toPois(json) : toNetwork(json);
        if (cache) {
          try { await cache.put(cacheKey, new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json", "x-time": String(Date.now()) } })); } catch (e) { /* Speicher voll – egal */ }
        }
        return data;
      } catch (e) { lastErr = e; }
    }
    if (stale) return stale.json();
    throw lastErr || new Error("Strassendaten nicht erreichbar");
  }

  return { query, poiQuery, toPois, limits, maxspeed, toNetwork, regionFor, fetchRegion, contains, klass, curviness, simplify, ENDPOINTS };
});
