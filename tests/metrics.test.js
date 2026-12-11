const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../js/metrics.js");
const { path } = require("./helpers.js");

test("Gerade Strecke: keine Kurven, keine Kehren, korrekte Länge", () => {
  const m = M.analyze(path([{ len: 2000 }]));
  assert.equal(m.curves, 0);
  assert.equal(m.hairpins, 0);
  assert.ok(Math.abs(m.lengthKm - 2) < 0.01, `Länge ${m.lengthKm}`);
});

test("Eine Spitzkehre (180° auf 40 m) wird genau einmal gezählt", () => {
  const m = M.analyze(path([{ len: 500 }, { len: 40, turnDeg: 180 }, { len: 500 }]));
  assert.equal(m.hairpins, 1);
  assert.equal(m.hairpinList[0].dir, "rechts");
  assert.ok(m.hairpinList[0].km > 0.45 && m.hairpinList[0].km < 0.6);
});

test("Kehrenfolge: 6 Wechselkehren ergeben 6 Kehren und das Badge Kurvenparadies", () => {
  const secs = [{ len: 300 }];
  for (let i = 0; i < 6; i++) secs.push({ len: 40, turnDeg: i % 2 ? -180 : 180, grade: 0.08 }, { len: 150, grade: 0.08 });
  const m = M.analyze(path(secs));
  assert.equal(m.hairpins, 6);
  assert.ok(m.curvesPerKm > 2.2, `Kurven/km ${m.curvesPerKm}`);
  assert.ok(m.badges.includes("moto"));
});

test("Sanfte Bögen (30° auf 300 m) sind keine Kehren", () => {
  const secs = [];
  for (let i = 0; i < 8; i++) secs.push({ len: 300, turnDeg: i % 2 ? -30 : 30 });
  const m = M.analyze(path(secs));
  assert.equal(m.hairpins, 0);
});

test("Höhenmeter und maximale Steigung einer 9-%-Rampe", () => {
  const m = M.analyze(path([{ len: 1000 }, { len: 2000, grade: 0.09 }, { len: 1000, grade: -0.05 }]));
  assert.ok(Math.abs(m.climb - 180) < 5, `Aufstieg ${m.climb}`);
  assert.ok(Math.abs(m.descent - 50) < 5, `Abstieg ${m.descent}`);
  assert.ok(Math.abs(m.maxGrade - 9) < 0.5, `max. Steigung ${m.maxGrade}`);
});

test("Tempoprofil: Tempo in der Kehre deutlich tiefer, nie über Reisetempo, Fahrzeit plausibel", () => {
  const coords = path([{ len: 1500 }, { len: 40, turnDeg: 180 }, { len: 1500 }]);
  const m = M.analyze(coords);
  const p = M.speedProfile(coords, m, { cruise: 80 / 3.6 });
  const apex = m.hairpinList[0].apex;
  assert.ok(p.v[apex] * 3.6 < 35, `Kehrentempo ${p.v[apex] * 3.6} km/h`);
  assert.ok(Math.max(...p.v) <= 80 / 3.6 + 1e-9);
  const min = p.total / 60;
  assert.ok(min > 2.2 && min < 4, `Fahrzeit ${min} Min.`); // 3 km mit Kehre bei max. 80 km/h
});
