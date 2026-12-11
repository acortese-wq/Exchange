const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../js/router.js");
const net = new P.Network(require("../data/network.json"));

const CHUR = [9.532, 46.849], ST_MORITZ = [9.838, 46.498], DAVOS = [9.836, 46.797], SCUOL = [10.3, 46.797];

test("Strassennetz: ganz Graubünden geladen und zusammenhängend", () => {
  assert.ok(net.nodeCount > 10000 && net.edgeCount > 10000);
  const [w, s, e, n] = net.bounds;
  assert.ok(w < 8.7 && e > 10.45 && s < 46.2 && n > 47.0, `Ausdehnung ${net.bounds}`);
  const routable = net.routable.reduce((a, b) => a + b, 0) / net.edgeCount;
  assert.ok(routable > 0.95, `nur ${(routable * 100).toFixed(1)} % routbar`);
});

test("Routing Chur → St. Moritz: plausible Länge in allen Fahrstilen", () => {
  for (const prof of ["fast", "curvy", "extra"]) {
    const r = net.route([CHUR, ST_MORITZ], prof);
    assert.ok(r, `${prof}: keine Route`);
    assert.ok(r.lengthKm > 70 && r.lengthKm < 110, `${prof}: ${r.lengthKm.toFixed(1)} km`);
    assert.ok(P.dist(...r.coords[0], ...CHUR) < 300 && P.dist(...r.coords.at(-1), ...ST_MORITZ) < 300);
  }
});

test("Kurvig-Stufen: Extra kurvig ist kurviger als Schnellste", () => {
  for (const [a, b] of [[DAVOS, SCUOL], [CHUR, ST_MORITZ]]) {
    const fast = net.route([a, b], "fast"), extra = net.route([a, b], "extra");
    assert.ok(extra.curvPerKm > fast.curvPerKm, `${extra.curvPerKm} ≤ ${fast.curvPerKm}`);
  }
});

test("Zwischenziel wird angefahren (Chur → Albulapass → St. Moritz)", () => {
  const ALBULA = [9.838, 46.583];
  const r = net.route([CHUR, ALBULA, ST_MORITZ], "curvy");
  const near = Math.min(...r.coords.map((c) => P.dist(c[0], c[1], ...ALBULA)));
  assert.ok(near < 300, `Albulapass verfehlt um ${near.toFixed(0)} m`);
});

test("Rundtour ab Davos: Start = Ziel, Länge ±25 %, wenig Wiederholung", () => {
  const v = net.roundTrip(...DAVOS, 120, "curvy", { seed: 5 });
  assert.ok(v.length >= 3, "zu wenige Varianten");
  const best = v[0];
  assert.ok(Math.abs(best.lengthKm - 120) / 120 < 0.25, `${best.lengthKm.toFixed(0)} km`);
  assert.ok(P.dist(...best.coords[0], ...best.coords.at(-1)) < 300);
  assert.ok(best.repeat < 0.35, `doppelt befahren ${(best.repeat * 100).toFixed(0)} %`);
});

test("GPX-Export ist gültiges GPX 1.1 mit Track, Route und Höhen", () => {
  const xml = P.toGPX("Test <Tour> & mehr", [[9.5, 46.8, 600], [9.51, 46.81, 650.5]], [{ name: "Chur", lon: 9.5, lat: 46.8 }]);
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<gpx version="1.1"[^>]*xmlns="http:\/\/www.topografix.com\/GPX\/1\/1"/);
  assert.equal((xml.match(/<trkpt /g) || []).length, 2);
  assert.match(xml, /<ele>650.5<\/ele>/);
  assert.match(xml, /<rtept lat="46.800000" lon="9.500000"><name>Chur<\/name>/);
  assert.match(xml, /Test &lt;Tour&gt; &amp; mehr/);
});

test("Link-Kodierung: Planung hin und zurück identisch", () => {
  const plan = { profile: "extra", mode: "round", km: 180, points: [{ lon: 9.53212, lat: 46.84901, pass: "julier" }] };
  const back = P.decodePlan(P.encodePlan(plan));
  assert.equal(back.profile, "extra");
  assert.equal(back.mode, "round");
  assert.equal(back.km, 180);
  assert.deepEqual(back.points, [{ lon: 9.53212, lat: 46.84901, pass: "julier" }]);
  const ab = P.decodePlan(P.encodePlan({ profile: "curvy", mode: "ab", points: [{ lon: 9.5, lat: 46.8 }, { lon: 9.8, lat: 46.5 }] }));
  assert.equal(ab.mode, "ab");
  assert.equal(ab.points.length, 2);
});

test("Tunnel im Höhenprofil wird im Browser-Modul gleich geglättet wie im Build-Skript", () => {
  const line = [];
  for (let i = 0; i <= 200; i++) {
    let h = 1000 + i * 10 * 0.05;
    if (i >= 90 && i <= 110) h += 150 * (1 - Math.abs(i - 100) / 10);
    line.push([9.8, 46.5 + (i * 10) / 111195, h]);
  }
  const { coords, structures } = P.fixStructures(line);
  assert.equal(structures.length, 1);
  assert.equal(structures[0].type, "tunnel");
  for (let i = 1; i < coords.length; i++) assert.ok(Math.abs(coords[i][2] - coords[i - 1][2]) / 10 < 0.17);
});

test("Pässe sammeln: Rundtour ab Chur (≈190 km) fährt mindestens 2 Passhöhen an, kaum Wiederholung", () => {
  const routes = require("../data/routes.json").routes.filter((r) => !r.tour);
  const passes = routes.map((r) => {
    let b = 0;
    r.coords.forEach((c, i) => { if (c[2] > r.coords[b][2]) b = i; });
    return { id: r.id, lon: r.coords[b][0], lat: r.coords[b][1] };
  });
  const res = net.passTour(9.532, 46.85, 190, "curvy", passes, { maxEval: 20 });
  assert.ok(res.length > 0);
  const best = res[0];
  assert.ok(best.passes.length >= 2, `nur ${best.passes.length} Pässe`);
  assert.ok(best.lengthKm > 120 && best.lengthKm < 230, `${best.lengthKm} km`);
  assert.ok(best.repeat < 0.15, `Wiederholung ${best.repeat}`);
});

test("Pässe über die Grenze verbinden: Maloja → Splügen via Chiavenna (IT), Stelvio → Gavia", () => {
  const routes = require("../data/routes.json").routes;
  const top = (id) => { const r = routes.find((x) => x.id === id); let b = 0; r.coords.forEach((c, i) => { if (c[2] > r.coords[b][2]) b = i; }); return [r.coords[b][0], r.coords[b][1]]; };
  const ms = net.route([top("maloja"), top("spluegen")], "curvy");
  assert.ok(ms.lengthKm > 50 && ms.lengthKm < 75, `Maloja–Splügen ${ms.lengthKm} km`);
  // führt durch Chiavenna
  assert.ok(ms.coords.some((c) => Math.abs(c[0] - 9.40) < 0.02 && Math.abs(c[1] - 46.32) < 0.015), "nicht über Chiavenna");
  const sg = net.route([[10.4527, 46.5286], [10.4875, 46.3436]], "fast");
  assert.ok(sg.lengthKm > 35 && sg.lengthKm < 60, `Stelvio–Gavia ${sg.lengthKm} km`);
});

test("Pässe verbinden: beste Reihenfolge und Rundtour ohne doppelte Strassen", () => {
  global.window = global.window || {};
  require("../js/passinfo.js");
  const S = Object.fromEntries(window.PFInfo.summits.map((x) => [x.id, x]));
  const start = { lon: 9.838, lat: 46.498 }; // St. Moritz
  const passes = [S.gavia, S.stelvio, S.forcola, S.foscagno];
  const ord = P.orderPasses(start, passes, true).map((x) => x.id);
  assert.strictEqual(ord.length, 4);
  // Forcola liegt am nächsten bei St. Moritz → zuerst oder zuletzt
  assert.ok(ord[0] === "forcola" || ord[3] === "forcola", ord.join(","));
  const pts = [start].concat(P.orderPasses(start, passes, true), [start]).map((p) => [p.lon, p.lat]);
  const r = net.route(pts, "curvy", { avoidRepeat: true, repeatFactor: 4 });
  assert.ok(r && r.lengthKm > 150 && r.lengthKm < 330, `${r && r.lengthKm} km`);
  assert.ok(P.repeatShare(r.coords) < 0.25, `Wiederholung ${P.repeatShare(r.coords)}`);
});
