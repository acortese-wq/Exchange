const test = require("node:test");
const assert = require("node:assert");
const { Zones } = require("../js/zones.js");
const M = require("../js/metrics.js");
const data = require("../data/zones.json");
const routes = require("../data/routes.json").routes;

const Z = new Zones(data);

test("Ortschaften werden erkannt (Chur, Thusis innerorts; Julierpass ausserorts)", () => {
  assert.ok(Z.at(9.532, 46.85) >= 0);
  assert.ok(Z.at(9.44, 46.697) >= 0);
  assert.strictEqual(Z.at(9.729, 46.472), -1);
});

test("Tempo innerorts nie über 50, ausserorts nie über 80 km/h", () => {
  const r = routes.find((x) => x.id === "julier");
  const m = M.analyze(r.coords);
  const L = Z.limits(r.coords, m.s);
  assert.ok(L.towns.length >= 3, "mehrere Ortsdurchfahrten erwartet");
  const p = M.speedProfile(r.coords, m, { cruise: 100 / 3.6, limit: L.limit });
  let inside = 0;
  for (let i = 0; i < r.coords.length; i++) {
    const kmh = p.v[i] * 3.6;
    assert.ok(kmh <= L.limit[i] + 1e-6, `Punkt ${i}: ${kmh.toFixed(1)} > ${L.limit[i]}`);
    if (L.limit[i] === 50) inside++;
  }
  assert.ok(inside > 10);
  // mit Limits ist die Fahrt länger als ohne
  const free = M.speedProfile(r.coords, m, { cruise: 100 / 3.6 });
  assert.ok(p.total > free.total);
});
