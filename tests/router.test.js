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

test("Ohne Grenzübertritt: Maloja → Splügen bleibt in der Schweiz, Rundtour ab Scuol ebenso", () => {
  const n2 = new P.Network(require("../data/network.json"));
  n2.setBorder(require("../data/border.json").rings);
  assert.ok(n2.inCH(...CHUR) && !n2.inCH(9.4, 46.32), "Chur in CH, Chiavenna nicht");
  const outside = (r) => P.resample(r.coords, 200).filter((p) => !n2.inCH(p[0], p[1])).length;
  const MALOJA = [9.695, 46.401], SPLUEGEN = [9.33, 46.506];
  const free = n2.route([MALOJA, SPLUEGEN], "curvy");
  const ch = n2.route([MALOJA, SPLUEGEN], "curvy", { onlyCH: true });
  assert.ok(outside(free) > 5, "ohne Option über Italien");
  assert.equal(outside(ch), 0, "mit Option nur Schweiz");
  assert.ok(ch.lengthKm > free.lengthKm, `${ch.lengthKm} km > ${free.lengthKm} km`);
  const rt = n2.roundTrip(...SCUOL, 150, "curvy", { onlyCH: true, seed: 5 });
  assert.ok(rt.length, "Rundtour gefunden");
  assert.ok(outside(rt[0]) <= 1, `Ausland-Punkte: ${outside(rt[0])}`);
});

test("Richtung vorgeben: Rundtour ab Chur Richtung Süden liegt südlich", () => {
  for (const [deg, sign] of [[180, -1], [0, 1]]) {
    const v = net.roundTrip(...CHUR, 120, "curvy", { bearing: (deg * Math.PI) / 180, seed: 3, variants: 4 });
    assert.ok(v.length);
    const c = P.resample(v[0].coords, 500);
    const meanLat = c.reduce((a, p) => a + p[1], 0) / c.length;
    assert.ok(sign * (meanLat - CHUR[1]) > 0.05, `${deg}°: mittlere Breite ${meanLat.toFixed(3)}`);
  }
});

test("Alle Strecken verbunden: Netz ist eine einzige Komponente, jede Strecke/Tour und jeder Pass von Chur erreichbar", () => {
  // Zusammenhang (Union-Find über alle Kanten)
  const par = new Int32Array(net.nodeCount).map((_, i) => i);
  const find = (a) => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
  for (let e = 0; e < net.edgeCount; e++) par[find(net.ea[e])] = find(net.eb[e]);
  const roots = new Set();
  for (let i = 0; i < net.nodeCount; i++) roots.add(find(i));
  assert.equal(roots.size, 1, `${roots.size} Teilnetze`);
  // Naturbelag nur als kurze Verbindungsstücke
  let gravel = 0;
  for (let e = 0; e < net.edgeCount; e++) if (net.egravel[e]) { gravel += net.elen[e]; assert.ok(net.elen[e] <= 800); }
  assert.ok(gravel / 1000 < 150, `${(gravel / 1000).toFixed(0)} km Naturbelag`);
  // jede Strecke (Start, Passhöhe, Ende) und jede Tour liegt am Netz und ist ab Chur erreichbar
  const routes = require("../data/routes.json").routes;
  const tours = require("../data/tours.json").routes || [];
  for (const r of routes) {
    for (const i of [0, Math.floor(r.coords.length / 2), r.coords.length - 1]) {
      const p = r.coords[i];
      const s = net.snap(p[0], p[1]);
      assert.ok(s && s.d < 300, `${r.id} Punkt ${i}: ${s && s.d.toFixed(0)} m neben dem Netz`);
    }
    const res = net.route([CHUR, [r.coords[0][0], r.coords[0][1]]], "fast");
    assert.ok(res, `${r.id} nicht erreichbar`);
  }
  assert.ok(routes.length >= 20 && tours.length >= 20 || routes.length >= 20);
  // alle Pässe aus dem Steckbrief (inkl. Nachbarkantone, Tirol, Lombardei) liegen am Netz und sind ab Chur erreichbar
  global.window = global.window || {};
  require("../js/passinfo.js");
  const SM = window.PFInfo.summits;
  for (const id of ["wolfgang", "kunkels", "luzisteig", "wildhaus", "schwaegalp", "pragel", "ceneri", "neggia", "piller", "hahntennjoch", "kaunertal", "sanmarco", "ibergeregg", "sattelegg", "etzel", "raten", "hulftegg", "presolana"]) {
    assert.ok(SM.some((x) => x.id === id), `Pass ${id} fehlt`);
  }
  const own = new Set(routes.concat(tours).map((r) => r.id)); // Pässe mit eigener 3D-Strecke: Passhöhe kommt aus der Strecke
  for (const x of SM) {
    const s = net.snap(x.lon, x.lat);
    if (!own.has(x.id)) assert.ok(s && s.d < 60, `${x.id}: ${s && s.d.toFixed(0)} m neben dem Netz`);
    assert.ok(net.route([CHUR, [x.lon, x.lat]], "fast"), `${x.id} nicht erreichbar`);
  }
  // abgelegene Talenden (früher abgeschnitten): hinteres Safiental, Göschenen
  for (const p of [[9.2785, 46.6395], [8.5875, 46.667]]) {
    const s = net.snap(p[0], p[1]);
    assert.ok(s.d < 150, `Punkt ${p} ${s.d.toFixed(0)} m vom Netz`);
    assert.ok(net.route([CHUR, p], "curvy"));
  }
});

test("Wintersperren: Sperrzeiten aus dem Steckbrief, gesperrter Pass wird umfahren", () => {
  global.window = global.window || {};
  require("../js/passinfo.js");
  const I = window.PFInfo;
  assert.ok(I.closedOn("Wintersperre ca. Nov – Mai", new Date("2026-12-11")));
  assert.ok(!I.closedOn("Wintersperre ca. Nov – Mai", new Date("2026-07-01")));
  assert.ok(I.closedOn("fahrbar ca. Juni – Oktober (Albula)", new Date("2026-11-02")));
  assert.ok(!I.closedOn("ganzjährig offen", new Date("2026-01-10")));
  const n2 = new P.Network(require("../data/network.json"));
  const SPL = [9.3304, 46.5054], A = [9.43, 46.66], B = [9.36, 46.32];
  const free = n2.route([A, B], "curvy");
  assert.ok(n2.setClosed([SPL]) > 0);
  const winter = n2.route([A, B], "curvy");
  const near = (r) => Math.min(...r.coords.map((c) => P.dist(c[0], c[1], SPL[0], SPL[1])));
  assert.ok(near(free) < 300 && near(winter) > 3000, `${near(free)} / ${near(winter)}`);
  n2.setClosed([]);
  assert.ok(near(n2.route([A, B], "curvy")) < 300);
});

test("Fahrverbote: Waldstrasse Felsberg–Tamins (Pradamalerstrasse) ist nicht im Netz", () => {
  const WALD = [9.45145, 46.84037]; // Punkt auf der gesperrten Waldstrasse am Rhein
  const s = net.snap(WALD[0], WALD[1]);
  assert.ok(!s || s.d > 300, `nächste Strasse ${s && Math.round(s.d)} m`);
  for (const prof of ["fast", "curvy", "extra"]) {
    const r = net.route([[9.4745, 46.8455], [9.4035, 46.8285]], prof);
    const near = Math.min(...r.coords.map((c) => P.dist(c[0], c[1], WALD[0], WALD[1])));
    assert.ok(near > 300, `${prof}: ${Math.round(near)} m an der Waldstrasse`);
  }
});
