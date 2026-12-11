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
