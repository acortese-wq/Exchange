/* Passfahrt – Rundtour-Vorschläge im Hintergrund (Web Worker), damit die Oberfläche flüssig bleibt
 * Urheber: Alessandro Cortese
 */
/* global importScripts, PFRouter, PFMetrics, PFZones */
importScripts("router.js", "metrics.js", "zones.js");

let net = null, zones = null;
const ready = Promise.all([
  fetch("../data/network.json").then((r) => r.json()).then((d) => (net = new PFRouter.Network(d))),
  fetch("../data/zones.json").then((r) => r.json()).then((d) => (zones = new PFZones.Zones(d))).catch(() => null),
]);

function estimate(coords, veh) {
  const c = PFRouter.resample(coords, 12).map((p) => [p[0], p[1], 0]);
  const m = PFMetrics.analyze(c);
  const o = Object.assign({}, veh);
  if (zones) o.limit = zones.limits(c, m.s).limit;
  return { time: PFMetrics.speedProfile(c, m, o).total, curves: m.curvesPerKm };
}

let latest = 0;
self.onmessage = async (e) => {
  const { id, start, profile, items, summits, veh } = e.data;
  latest = Math.max(latest, id);
  await ready;
  for (const it of items) {
    await new Promise((r) => setTimeout(r, 0)); // neue Aufträge annehmen
    if (id !== latest) return; // Start wurde geändert → alten Auftrag abbrechen
    let out = { id, key: it.key, state: "none" };
    try {
      const gen = (km) => (it.passes
        ? net.passTour(start.lon, start.lat, km, profile, summits, { maxEval: 18 })
        : net.roundTrip(start.lon, start.lat, km, profile, { seed: Math.round(start.lon * 1e4 + start.lat * 1e3) + it.h * 7 }));
      let km = it.h * 48;
      let v = gen(km);
      if (v.length) { km *= (it.h * 3600) / estimate(v[0].coords, veh).time; v = gen(km); }
      if (v.length) {
        const est = estimate(v[0].coords, veh);
        out = { id, key: it.key, state: "ok", variants: v, km: v[0].lengthKm, time: est.time, curves: est.curves };
      }
    } catch (err) { out.error = String(err); }
    self.postMessage(out);
  }
};
