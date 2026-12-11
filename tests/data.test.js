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
// Klassiker & Auslandpässe (data/tours.json, delta-kodiert) mitprüfen
const tours = JSON.parse(fs.readFileSync(path.join(__dirname, "../data/tours.json"), "utf8")).routes;
for (const r of tours) {
  let x = 0, y = 0, h = 0;
  r.coords = [];
  for (let i = 0; i < r.c.length; i += 3) { x += r.c[i]; y += r.c[i + 1]; h += r.c[i + 2]; r.coords.push([x / 1e5, y / 1e5, h / 10]); }
}
data.routes.push(...tours);
const SUMMIT = Object.fromEntries(INFO.summits.map((x) => [x.id, x]));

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
    const info = INFO.passes[r.id] || SUMMIT[r.id];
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
  const stelvio = M.analyze(data.routes.find((r) => r.id === "stelvio").coords);
  assert.ok(stelvio.hairpins >= 60, `Stelvio nur ${stelvio.hairpins} Kehren`); // real 48 + ~40
});

test("Klassiker: alle Rundtouren schliessen sich, kaum doppelte Strassen, Auslandpässe vorhanden", () => {
  const P = require("../js/router.js");
  const loops = tours.filter((r) => r.tour);
  assert.ok(loops.length >= 12, `nur ${loops.length} Klassiker`);
  for (const r of loops) {
    const a = r.coords[0], b = r.coords[r.coords.length - 1];
    assert.ok(M.segDist(a, b) < 300, `${r.id}: Start ≠ Ziel`);
    // Stich-Touren fahren Sackgassen bewusst hoch und wieder runter
    assert.ok(P.repeatShare(r.coords) < (r.stich ? 0.45 : 0.1), `${r.id}: ${Math.round(P.repeatShare(r.coords) * 100)} % doppelt`);
  }
  // Bündner Kurvenrunden inkl. Stichstrassen (Arosa, Safiental, Avers …) sind dabei und kurvig
  for (const id of ["runde_davos_thusis", "runde_arosa", "runde_safiental", "runde_avers", "runde_surselva"]) {
    const r = tours.find((x) => x.id === id);
    assert.ok(r, `${id} fehlt`);
    const m = M.analyze(r.coords);
    assert.ok(m.curvesPerKm > 0.8, `${id}: nur ${m.curvesPerKm.toFixed(2)} Kurven/km`);
  }
  const arosa = tours.find((x) => x.id === "runde_arosa");
  assert.ok(arosa.waypoints.some((w) => w.name === "Arosa"), "Arosa nicht angefahren");
  for (const id of ["stelvio", "gavia", "mortirolo", "silvretta", "reschen"]) assert.ok(tours.find((r) => r.id === id), `${id} fehlt`);
});
