/* Passfahrt – Gelände weltweit (AWS Terrain Tiles, «Terrarium»-PNG) für Höhenprofil und 3D ausserhalb der Schweiz
 * Urheber: Alessandro Cortese
 *
 * Quelle: Mapzen/AWS Open Data «Terrain Tiles» (SRTM, EU-DEM, GMTED u. a.), frei nutzbar, CORS offen.
 * Höhe = R·256 + G + B/256 − 32768 (Meter über Meer).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PFWorld = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const URL_T = "https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png";
  const MAXZ = 13; // ~15 m pro Pixel in den Alpen – genug fürs Profil und die 3D-Fahrt
  const tiles = new Map();

  function canvas2d(w, h) {
    if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    return c.getContext("2d", { willReadFrequently: true });
  }

  function tile(z, x, y) {
    const k = `${z}/${x}/${y}`;
    if (!tiles.has(k)) {
      tiles.set(k, fetch(URL_T.replace("{z}", z).replace("{x}", x).replace("{y}", y))
        .then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.blob(); })
        .then((b) => createImageBitmap(b))
        .then((img) => {
          const g = canvas2d(256, 256);
          g.drawImage(img, 0, 0);
          const d = g.getImageData(0, 0, 256, 256).data;
          const h = new Float32Array(256 * 256);
          for (let i = 0; i < h.length; i++) h[i] = d[4 * i] * 256 + d[4 * i + 1] + d[4 * i + 2] / 256 - 32768;
          return h;
        })
        .catch((e) => { tiles.delete(k); throw e; }));
      if (tiles.size > 300) tiles.delete(tiles.keys().next().value);
    }
    return tiles.get(k);
  }

  // Web-Mercator: Pixel (global, Zoom z) aus Länge/Breite
  function pix(lon, lat, z) {
    const n = 256 * Math.pow(2, z);
    const s = Math.sin((lat * Math.PI) / 180);
    return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
  }
  function bilinear(h, fx, fy) {
    const x0 = Math.max(0, Math.min(254, Math.floor(fx))), y0 = Math.max(0, Math.min(254, Math.floor(fy)));
    const tx = Math.max(0, Math.min(1, fx - x0)), ty = Math.max(0, Math.min(1, fy - y0));
    const a = h[y0 * 256 + x0], b = h[y0 * 256 + x0 + 1], c = h[(y0 + 1) * 256 + x0], d = h[(y0 + 1) * 256 + x0 + 1];
    return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty;
  }

  /* Höhen (m ü. M.) für [[lon, lat], …] – fehlt eine Kachel (offline), mit der gröberen Stufe */
  async function sample(coords, z) {
    z = z || 12;
    try { return await sampleZ(coords, z); } catch (e) { if (z > 9) return sample(coords, z - 1); throw e; }
  }
  /* Kachel-Adressen für ein Gebiet (Offline-Speicher) */
  function tileList(bbox, z) {
    const a = pix(bbox[0], bbox[3], z), b = pix(bbox[2], bbox[1], z), out = [];
    for (let x = Math.floor(a[0] / 256); x <= Math.floor(b[0] / 256); x++) for (let y = Math.floor(a[1] / 256); y <= Math.floor(b[1] / 256); y++) out.push([z, x, y]);
    return out;
  }
  const url = (z, x, y) => URL_T.replace("{z}", z).replace("{x}", x).replace("{y}", y);
  async function sampleZ(coords, z) {
    const px = coords.map((c) => pix(c[0], c[1], z));
    const need = new Map();
    px.forEach(([x, y]) => { const k = `${Math.floor(x / 256)}/${Math.floor(y / 256)}`; if (!need.has(k)) need.set(k, null); });
    await Promise.all([...need.keys()].map(async (k) => { const [x, y] = k.split("/").map(Number); need.set(k, await tile(z, x, y)); }));
    return px.map(([x, y]) => {
      const tx = Math.floor(x / 256), ty = Math.floor(y / 256);
      return bilinear(need.get(`${tx}/${ty}`), x - tx * 256 - 0.5, y - ty * 256 - 0.5);
    });
  }

  /* Cesium-Geländeanbieter (ellipsoidische Höhe = Meereshöhe + Geoid-Abstand) */
  function provider(C, offsetFn) {
    const N = 65;
    return new C.CustomHeightmapTerrainProvider({
      width: N, height: N,
      tilingScheme: new C.WebMercatorTilingScheme(),
      credit: new C.Credit("Gelände ausserhalb CH: Terrain Tiles (Mapzen/AWS Open Data: SRTM, EU-DEM u. a.)"),
      callback: async (x, y, level) => {
        // ab Zoom 14 aus dem Vorgänger-Kachelbild ausschneiden
        // nicht erreichbar (z. B. offline nur bis Zoom 11 gespeichert) → gröbere Kachel ausschneiden
        let z = Math.min(level, MAXZ), f, tx, ty, h = null;
        for (; z >= Math.min(level, 6) && !h; z--) {
          f = Math.pow(2, level - z); tx = Math.floor(x / f); ty = Math.floor(y / f);
          try { h = await tile(z, tx, ty); } catch (e) { h = null; }
        }
        if (!h) return new Float32Array(N * N);
        const ox = ((x % f) * 256) / f, oy = ((y % f) * 256) / f, span = 256 / f;
        const out = new Float32Array(N * N);
        const off = offsetFn ? offsetFn() : 0;
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
          out[j * N + i] = bilinear(h, ox + (i / (N - 1)) * span - 0.5, oy + (j / (N - 1)) * span - 0.5) + off;
        }
        return out;
      },
    });
  }

  return { sample, provider, pix, tileList, url };
});
