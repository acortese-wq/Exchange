const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const M = require("../js/metrics.js");

const data = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/routes.json"), "utf8"));
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../js/passinfo.js"), "utf8"), sandbox);
const INFO = sandbox.window.PFInfo;

test("Streckendaten: jede Route hat Geometrie mit Höhen und lückenlose Punkte", () => {
  assert.ok(data.routes.length >= 12, `nur ${data.routes.length} Routen`);
  for (const r of data.routes) {
    assert.ok(r.coords.length > 500, `${r.id}: zu wenige Punkte`);
    for (let i = 0; i < r.coords.length; i++) {
      const c = r.coords[i];
      assert.equal(c.length, 3, `${r.id}: Punkt ${i} ohne Höhe`);
      assert.ok(c[0] > 5.5 && c[0] < 11 && c[1] > 45.7 && c[1] < 47.9, `${r.id}: Punkt ${i} ausserhalb Alpenraum`);
      assert.ok(c[2] > 190 && c[2] < 2800, `${r.id}: Höhe ${c[2]} unplausibel`);
      if (i) assert.ok(M.segDist(r.coords[i - 1], c) < 60, `${r.id}: Lücke bei Punkt ${i}`);
    }
  }
});

test("Streckendaten: keine unfahrbaren Steigungen (Tunnel/Brücken geglättet)", () => {
  for (const r of data.routes) {
    const m = M.analyze(r.coords);
    assert.ok(m.maxGrade < 20, `${r.id}: max. Steigung ${m.maxGrade.toFixed(1)} %`);
  }
});

test("Streckendaten: Wegpunkte aufsteigend, Passhöhe stimmt mit Steckbrief überein", () => {
  for (const r of data.routes) {
    const km = r.waypoints.map((w) => w.km);
    for (let i = 1; i < km.length; i++) assert.ok(km[i] >= km[i - 1], `${r.id}: Wegpunkte nicht aufsteigend`);
    assert.ok(Math.abs(km[km.length - 1] - r.lengthKm) < 0.5, `${r.id}: letzter Wegpunkt ≠ Länge`);
    const info = INFO.passes[r.id];
    assert.ok(info, `${r.id}: kein Pass-Steckbrief`);
    assert.ok(Math.abs(r.maxH - info.height) < 90, `${r.id}: Höchster Punkt ${r.maxH} m vs. Passhöhe ${info.height} m`);
  }
});

test("Einschätzung: jede Route hat mindestens ein Badge und einen Beschreibungstext", () => {
  for (const r of data.routes) {
    const m = M.analyze(r.coords);
    assert.ok(m.badges.length >= 1, `${r.id}: kein Badge`);
    assert.match(m.verdict, /\.$/);
  }
  const umbrail = M.analyze(data.routes.find((r) => r.id === "umbrail").coords);
  assert.ok(umbrail.hairpins >= 25, `Umbrail nur ${umbrail.hairpins} Kehren`); // real ~34
});
