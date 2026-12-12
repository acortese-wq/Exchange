const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../js/router.js");
const O = require("../js/osmnet.js");
const fixture = require("./osm-fixture.js");

test("Weltweit: OpenStreetMap-Antwort → Netz → kurvige Rundtour", () => {
  const reg = O.regionFor([{ lon: 9.836, lat: 46.802 }]);
  assert.ok(reg.km >= 100 && reg.km <= 130, `Gebiet ${reg.km} km`);
  const data = O.toNetwork(fixture(reg.bbox));
  assert.ok(data.edges.length > 2000, `${data.edges.length} Kanten`);
  assert.equal(data.passes.length, 1);
  assert.equal(data.passes[0].height, 2383);
  const net = new P.Network(data);
  const v = net.roundTrip(9.836, 46.802, 140, "curvy", { seed: 7 });
  assert.ok(v.length >= 3, "Varianten");
  const best = v[0];
  assert.ok(Math.abs(best.lengthKm - 140) < 140 * 0.25, `Länge ${best.lengthKm}`);
  assert.ok(best.curvPerKm >= Math.max(...v.map((x) => x.curvPerKm)) - 60, "die kurvigste steht (fast) vorne");
  assert.ok(best.steps.length > 3, "Wegbeschreibung");
  // Pässe-Jagd mit den OSM-Pässen
  const fl = data.passes[0];
  const r = net.route([[9.836, 46.802], [fl.lon, fl.lat], [9.836, 46.802]], "curvy", {});
  assert.ok(r && r.lengthKm > 20 && r.lengthKm < 40, `Davos–Flüela–Davos ${r && r.lengthKm}`);
});

test("Weltweit: Klassen und Fahrverbote wie ein Töfffahrer", () => {
  assert.equal(O.klass({ highway: "motorway_link" }), 0);
  assert.equal(O.klass({ highway: "trunk" }), 1);
  assert.equal(O.klass({ highway: "trunk", motorroad: "yes" }), 0);
  assert.equal(O.klass({ highway: "unclassified" }), 3);
  const q = O.query([9, 46, 10, 47]);
  assert.match(q, /motorcycle"!~"\^\(no\|private\)\$"/);
  assert.match(q, /46\.0000,9\.0000,47\.0000,10\.0000/);
  assert.doesNotMatch(q, /residential|track/);
  // Kurvigkeit: Zickzack zählt, gerade Linie nicht
  assert.equal(O.curviness([[9, 46], [9, 46.01], [9, 46.02]]), 0);
  assert.ok(O.curviness([[9, 46], [9.001, 46.001], [9, 46.002], [9.001, 46.003]]) > 100);
});

test("Weltweit: Laden mit Ausweich-Server", async () => {
  const reg = O.regionFor([{ lon: 9.836, lat: 46.802 }]);
  const calls = [];
  const fx = fixture(reg.bbox);
  const data = await O.fetchRegion(reg, { endpoints: ["https://a/x", "https://b/x"], fetch: async (url) => {
    calls.push(url);
    if (url.startsWith("https://a")) return { ok: false, status: 429 };
    return { ok: true, json: async () => fx };
  } });
  assert.deepEqual(calls, ["https://a/x", "https://b/x"]);
  assert.ok(data.edges.length > 2000);
});

test("Weltweit: Tempolimits, Pausenorte, Schotter-Schalter", () => {
  assert.equal(O.maxspeed({ maxspeed: "60" }), 60);
  assert.equal(O.maxspeed({ maxspeed: "40 mph" }), 64);
  assert.equal(O.maxspeed({ maxspeed: "DE:rural" }), 100);
  assert.equal(O.maxspeed({ maxspeed: "IT:urban" }), 50);
  assert.equal(O.maxspeed({}), 0);
  const json = { elements: [
    { type: "way", id: 1, nodes: [1, 2, 3], geometry: [{ lon: 9, lat: 46 }, { lon: 9.005, lat: 46.002 }, { lon: 9.01, lat: 46 }], tags: { highway: "secondary", maxspeed: "70" } },
    { type: "way", id: 2, nodes: [3, 4], geometry: [{ lon: 9.01, lat: 46 }, { lon: 9.02, lat: 46 }], tags: { highway: "unclassified", surface: "gravel" } },
    { type: "way", id: 3, nodes: [1, 5, 4], geometry: [{ lon: 9, lat: 46 }, { lon: 9.01, lat: 45.99 }, { lon: 9.02, lat: 46 }], tags: { highway: "tertiary" } },
    { type: "way", id: 4, nodes: [4, 6], geometry: [{ lon: 9.02, lat: 46 }, { lon: 9.03, lat: 46 }], tags: { highway: "secondary" } },
    { type: "way", id: 5, nodes: [7, 1], geometry: [{ lon: 8.99, lat: 46 }, { lon: 9, lat: 46 }], tags: { highway: "secondary" } },
  ] };
  const d = O.toNetwork(json);
  const net = new P.Network(d);
  assert.equal(net.elimit[0], 70);
  assert.equal(net.egravel[1], 1);
  // Schotter erlaubt → kurzer Weg über den Schotter; nie → Umweg über Asphalt
  net.gravelCost = 1;
  const a = net.route([[8.99, 46], [9.03, 46]], "fast", {});
  net.gravelCost = 1e4;
  const b = net.route([[8.99, 46], [9.03, 46]], "fast", {});
  assert.ok(a.gravelM > 0 && b.gravelM === 0, `${a.gravelM} / ${b.gravelM}`);
  const lim = O.limits(net, [[9.005, 46.002], [9.006, 46.0019]]);
  assert.equal(lim.limit[0], 70);
  const p = O.toPois({ elements: [
    { type: "node", lon: 9.1, lat: 46.1, tags: { amenity: "cafe", name: "Café Alpina" } },
    { type: "node", lon: 9.2, lat: 46.2, tags: { tourism: "alpine_hut", name: "Hütte" } },
    { type: "node", lon: 9.3, lat: 46.3, tags: { amenity: "cafe" } },
  ] });
  assert.deepEqual(p.p, [[910000, 4610000, 1, "Café Alpina"], [920000, 4620000, 2, "Hütte"]]);
  assert.match(O.poiQuery([9, 46, 10, 47]), /alpine_hut/);
});
