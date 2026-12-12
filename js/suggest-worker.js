/* Passfahrt – Rundtour-Vorschläge im Hintergrund (Web Worker), damit die Oberfläche flüssig bleibt
 * Urheber: Alessandro Cortese
 */
/* global importScripts, PFRouter, PFMetrics, PFZones */
importScripts("router.js", "metrics.js", "zones.js", "osmnet.js");

const regions = new Map(); // Strassennetze aus OpenStreetMap (weltweit), vom Hauptprogramm geschickt

let base = null, zones = null;
const ready = Promise.all([
  Promise.all([
    fetch("../data/network.json").then((r) => r.json()),
    fetch("../data/border.json").then((r) => r.json()).catch(() => null),
  ]).then(([d, b]) => { base = new PFRouter.Network(d); if (b) base.setBorder(b.rings); }),
  fetch("../data/zones.json").then((r) => r.json()).then((d) => (zones = new PFZones.Zones(d))).catch(() => null),
]);

function estimate(coords, veh, wnet) {
  const c = PFRouter.resample(coords, 12).map((p) => [p[0], p[1], 0]);
  const m = PFMetrics.analyze(c);
  const o = Object.assign({}, veh);
  if (wnet) o.limit = PFOsm.limits(wnet, c).limit; // weltweit: maxspeed aus OpenStreetMap
  else if (zones) o.limit = zones.limits(c, m.s).limit;
  return { time: PFMetrics.speedProfile(c, m, o).total, curves: m.curvesPerKm };
}

let latest = 0;
self.onmessage = async (e) => {
  const { id, start, profile, items, summits, ends, veh, dir, onlyCH, closed, netKey, gravel } = e.data;
  if (e.data.net) { regions.set(e.data.net.key, new PFRouter.Network(e.data.net.data)); if (regions.size > 3) regions.delete(regions.keys().next().value); }
  const bearing = dir == null ? null : (dir * Math.PI) / 180;
  latest = Math.max(latest, id);
  await ready;
  const net = (netKey && regions.get(netKey)) || base;
  net.gravelCost = gravel || 3;
  if (net.setClosed) net.setClosed(closed || []); // typische Wintersperren meiden
  for (const it of items) {
    await new Promise((r) => setTimeout(r, 0)); // neue Aufträge annehmen
    if (id !== latest) return; // Start wurde geändert → alten Auftrag abbrechen
    let out = { id, key: it.key, state: "none" };
    try {
      const gen = (km) => {
        let v = [];
        if (it.stich) v = net.passTour(start.lon, start.lat, km, profile, ends || [], { maxEval: 18, repeatW: 250, bearing, onlyCH });
        else if (it.passes) v = net.passTour(start.lon, start.lat, km, profile, summits, { maxEval: 18, bearing, onlyCH });
        if (v.length) return v;
        return net.roundTrip(start.lon, start.lat, km, profile, { seed: Math.round(start.lon * 1e4 + start.lat * 1e3 + it.h * 7), bearing, onlyCH });
      };
      // Länge so lange nachjustieren, bis die Fahrzeit (inkl. 50 innerorts) auf ±12 % passt
      const T = it.h * 3600;
      let km = it.h * 48, best = null;
      for (let k = 0; k < 4; k++) {
        const v = gen(km);
        if (!v.length) break;
        // wie ein Töfffahrer: unter den Varianten, die zeitlich passen (±15 %), die kurvigste nach vorne
        const ev = v.slice(0, 6).map((r) => ({ r, e: estimate(r.coords, veh, net !== base ? net : null) }));
        const fit = (x) => Math.abs(x.e.time - T) / T < 0.15;
        ev.sort((x, y) => (fit(y) - fit(x)) || (fit(x) ? y.e.curves - x.e.curves : Math.abs(x.e.time - T) - Math.abs(y.e.time - T)));
        const top = ev[0];
        const cand = { v: [top.r].concat(v.filter((r) => r !== top.r)), e: top.e };
        if (!best || Math.abs(cand.e.time - T) < Math.abs(best.e.time - T)) best = cand;
        const ratio = T / top.e.time;
        if (Math.abs(1 - ratio) < 0.12) break;
        km *= Math.max(0.6, Math.min(1.6, ratio));
      }
      if (best) best.v = PFRouter.pickDistinct(best.v, 3); // drei verschiedene Strecken zur Auswahl
      if (best) out = { id, key: it.key, state: "ok", variants: best.v, km: best.v[0].lengthKm, time: best.e.time, curves: best.e.curves };
    } catch (err) { out.error = String(err); }
    self.postMessage(out);
  }
};
