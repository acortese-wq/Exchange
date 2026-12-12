/* End-to-End-Test im echten Browser (Chromium via Playwright).
   CESIUM_DIR=…/node_modules/cesium/Build/Cesium setzen, falls das CDN nicht erreichbar ist. */
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname));
      const f = fs.existsSync(p) && fs.statSync(p).isDirectory() ? path.join(p, "index.html") : p;
      if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" });
      fs.createReadStream(f).pipe(res);
    });
    srv.listen(0, () => resolve(srv));
  });
}

test("App im Browser: Übersicht, Detail, Fahrt, Planen, GPX, Navigation ohne Fehler", { timeout: 480000 }, async () => {
  const { chromium } = require("playwright");
  const srv = await serve();
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
    await page.addInitScript(() => { window.PF_TODAY = "2026-07-15"; }); // Sommer: keine Wintersperren
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|tile|Tile|imagery/i.test(m.text())) errors.push(m.text()); });
    if (process.env.CESIUM_DIR) {
      await page.route(/cdn\.jsdelivr\.net\/npm\/cesium@[^/]+\/Build\/Cesium\/(.*)/, (route) => {
        const rel = route.request().url().replace(/.*\/Build\/Cesium\//, "").split("?")[0];
        const f = path.join(process.env.CESIUM_DIR, rel);
        return fs.existsSync(f) ? route.fulfill({ path: f }) : route.fulfill({ status: 404 });
      });
    }
    await page.goto(`http://localhost:${srv.address().port}/`);
    await page.waitForFunction(() => window.__pf && document.querySelectorAll(".card").length > 0, null, { timeout: 120000 });

    // Übersicht: alle Strecken als Karten, Filter wirkt
    const total = await page.locator(".card").count();
    const nRoutes = JSON.parse(fs.readFileSync(path.join(ROOT, "data/routes.json"))).routes.length
      + JSON.parse(fs.readFileSync(path.join(ROOT, "data/tours.json"))).routes.length; // + Klassiker & Auslandpässe
    assert.equal(total, nRoutes);
    await page.click('#badgeFilter [data-badge="moto"]');
    const moto = await page.locator(".card").count();
    assert.ok(moto > 0 && moto <= total);
    await page.click('#badgeFilter [data-badge=""]');

    // Detail
    await page.click('.card[data-id="albula"]');
    await page.waitForSelector(".detail h2");
    assert.equal(await page.textContent(".detail h2"), "Albulapass");
    assert.match(await page.textContent(".verdict"), /Kehre|Kurve/);

    // Fahrt: Fahrzeug bewegt sich, HUD zählt
    await page.click('[data-go="auto"]');
    await page.waitForTimeout(4000);
    const s1 = await page.evaluate(() => window.__pf.active.s);
    await page.waitForTimeout(3000);
    const s2 = await page.evaluate(() => window.__pf.active.s);
    assert.ok(s2 > s1 + 5, `Fahrzeug steht (${s1} → ${s2})`);
    assert.match(await page.textContent("#hKm"), /km/);
    for (const cam of ["cockpit", "drone", "free", "chase"]) await page.click(`[data-cam="${cam}"]`);
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => window.__pf.active), null);

    // Planen: A → B, kurvig, mit Höhen; GPX-Download
    await page.click('.tab[data-tab="planner"]');
    await page.evaluate(() => {
      const a = window.__pf.actions;
      a.setMode("ab");
      a.addPoint({ lon: 9.532, lat: 46.849, name: "Chur" });
      a.addPoint({ lon: 9.838, lat: 46.498, name: "St. Moritz" });
    });
    await page.waitForFunction(() => window.__pf.planner.result && window.__pf.planner.result.heights, null, { timeout: 60000 });
    const res = await page.evaluate(() => { const r = window.__pf.planner.result; return { km: r.m.lengthKm, maxH: r.m.maxH }; });
    assert.ok(res.km > 70 && res.km < 110, `Länge ${res.km}`);
    assert.ok(res.maxH > 1700 && res.maxH < 2600, `höchster Punkt ${res.maxH}`);
    assert.match(new URL(page.url()).searchParams.get("p"), /^curvy~/);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click('#planResult [data-act="gpx"]')]);
    const gpx = fs.readFileSync(await dl.path(), "utf8");
    assert.match(gpx, /<gpx version="1.1"/);
    assert.ok((gpx.match(/<trkpt /g) || []).length > 1000);

    // Speichern (Name per Dialog) und im Tab «Gespeichert» wiederfinden
    page.once("dialog", (d) => d.accept("Meine Julier-Runde"));
    await page.click('#planResult [data-act="save"]');
    await page.click('.tab[data-tab="saved"]');
    assert.match(await page.textContent("#savedList"), /Meine Julier-Runde/);

    // Live-Navigation mit simuliertem GPS (Position in Tiefencastel)
    await page.click('.tab[data-tab="planner"]');
    await page.context().grantPermissions(["geolocation"]);
    await page.context().setGeolocation({ longitude: 9.5735, latitude: 46.6635 });
    await page.click('#planResult [data-act="nav"]');
    await page.waitForFunction(() => window.__pf.active && window.__pf.active.gpsS > 20000, null, { timeout: 20000 });
    assert.equal(await page.evaluate(() => window.__pf.drive), "nav");
    await page.keyboard.press("Escape");

    // Rundtour ab Davos
    await page.evaluate(() => { const a = window.__pf.actions; a.clear(); a.setMode("round"); a.addPoint({ lon: 9.836, lat: 46.797, name: "Davos" }); });
    await page.waitForFunction(() => window.__pf.planner.result && window.__pf.planner.variants.length > 1, null, { timeout: 60000 });
    const round = await page.evaluate(() => window.__pf.planner.result.m.lengthKm);
    assert.ok(round > 100 && round < 200, `Rundtour ${round} km`);
    // drei deutlich verschiedene Strecken zur Auswahl (A/B/C)
    assert.equal(await page.locator("#planResult [data-var]").count(), 3);
    await page.evaluate(() => document.querySelector('#planResult [data-var="1"]').click()); // Ergebnis wird beim Höhenladen neu gezeichnet
    assert.equal(await page.evaluate(() => window.__pf.planner.variantIdx), 1);

    // Start gesetzt → Vorschläge (1½ h, Halbtag, Tagestour, Pässe-Jagd) und Klassiker in der Nähe
    await page.waitForFunction(() => document.querySelectorAll('#roundSuggest [data-sug]:not([disabled])').length >= 3, null, { timeout: 90000 });
    assert.ok(await page.locator("#roundSuggest [data-classic]").count() >= 1, "kein Klassiker in der Nähe von Davos");
    await page.click('#roundSuggest [data-sug="halb"]');
    const pick = await page.evaluate(() => ({ val: window.__pf.planner.val, unit: window.__pf.planner.unit, km: window.__pf.planner.result.m.lengthKm, t: window.__pf.planner.result.time.moto }));
    assert.equal(pick.unit, "h"); assert.equal(pick.val, 3);
    assert.ok(pick.t > 2 * 3600 && pick.t < 4 * 3600, `Halbtag dauert ${(pick.t / 3600).toFixed(1)} h`);

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    srv.close();
  }
});

test("Handy-Layout: Bottom-Sheet und Tab-Leiste bedienbar, Pässe verbinden", { timeout: 300000 }, async () => {
  const { chromium, devices } = require("playwright");
  const srv = await serve();
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  try {
    const ctx = await browser.newContext({ ...devices["iPhone 13"] });
    const page = await ctx.newPage();
    await page.addInitScript(() => { window.PF_TODAY = "2026-07-15"; }); // Sommer: keine Wintersperren
    page.on("pageerror", (e) => errors.push(e.message));
    if (process.env.CESIUM_DIR) {
      await page.route(/cdn\.jsdelivr\.net\/npm\/cesium@[^/]+\/Build\/Cesium\/(.*)/, (route) => {
        const rel = route.request().url().replace(/.*\/Build\/Cesium\//, "").split("?")[0];
        const f = path.join(process.env.CESIUM_DIR, rel);
        return fs.existsSync(f) ? route.fulfill({ path: f }) : route.fulfill({ status: 404 });
      });
    }
    await page.goto(`http://localhost:${srv.address().port}/`);
    await page.waitForFunction(() => window.__pf && document.querySelectorAll(".card").length > 0, null, { timeout: 120000 });
    // Sheet startet klein, Griff vergrössert
    assert.ok(await page.evaluate(() => document.body.classList.contains("sheet-peek")));
    const tabbar = await page.locator(".tabbar").boundingBox();
    const vp = page.viewportSize();
    assert.ok(tabbar.y + tabbar.height <= vp.height + 1 && tabbar.y > vp.height * 0.5, "Tab-Leiste nicht unten sichtbar");
    await page.click("#grabber");
    assert.ok(!(await page.evaluate(() => document.body.classList.contains("sheet-peek"))));
    await page.click('.tab[data-tab="planner"]');
    assert.ok(await page.isVisible("#planMode"));
    // Tippen auf die Karte setzt den Start
    await page.click("#grabber"); await page.click("#grabber"); // → klein
    await page.mouse.click(vp.width / 2, vp.height * 0.5);
    await page.waitForFunction(() => window.__pf.planner.points.length === 1, null, { timeout: 30000 });
    // Pässe verbinden: Start St. Moritz, Maloja + Splügen (über Italien) – Reihenfolge automatisch
    await page.evaluate(() => {
      const a = window.__pf.actions;
      a.setMode("chain");
      a.setPoint(0, { lon: 9.838, lat: 46.498, name: "St. Moritz" });
      a.toggleChain("spluegen"); a.toggleChain("maloja");
    });
    await page.waitForFunction(() => { const r = window.__pf.planner.result; return r && /^Pässe:/.test(r.name); }, null, { timeout: 60000 });
    const res = await page.evaluate(() => ({ name: window.__pf.planner.result.name, km: window.__pf.planner.result.m.lengthKm, chips: document.querySelectorAll("#chainList .chip.on").length }));
    assert.strictEqual(res.chips, 2);
    assert.match(res.name, /Malojapass · Splügenpass|Splügenpass · Malojapass/);
    assert.ok(res.km > 120 && res.km < 260, `${res.km} km`);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    srv.close();
  }
});

test("Standort freigegeben: Runden in «Entdecken», Pause, Richtung, ohne Grenzübertritt, eigene Dauer", { timeout: 420000 }, async () => {
  const { chromium, devices } = require("playwright");
  const srv = await serve();
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  try {
    const ctx = await browser.newContext({ ...devices["iPhone 13"], permissions: ["geolocation"], geolocation: { longitude: 9.532, latitude: 46.849 } });
    const page = await ctx.newPage();
    await page.addInitScript(() => { window.PF_TODAY = "2026-07-15"; }); // Sommer: keine Wintersperren
    page.on("pageerror", (e) => errors.push(e.message));
    if (process.env.CESIUM_DIR) {
      await page.route(/cdn\.jsdelivr\.net\/npm\/cesium@[^/]+\/Build\/Cesium\/(.*)/, (route) => {
        const rel = route.request().url().replace(/.*\/Build\/Cesium\//, "").split("?")[0];
        const f = path.join(process.env.CESIUM_DIR, rel);
        return fs.existsSync(f) ? route.fulfill({ path: f }) : route.fulfill({ status: 404 });
      });
    }
    await page.goto(`http://localhost:${srv.address().port}/`);
    // ohne Klick: Runden ab dem Standort erscheinen direkt in «Entdecken»
    await page.waitForFunction(() => document.querySelectorAll('#nearSuggest [data-near]:not([disabled])').length >= 3, null, { timeout: 150000 });
    assert.match(await page.textContent("#nearSuggest"), /Runden ab deinem Standort \(Chur\)/);
    await page.click("#grabber");
    await page.click('#nearSuggest [data-near="halb"]');
    assert.ok(await page.isVisible("#tab-planner"));
    assert.equal(await page.evaluate(() => window.__pf.planner.val), 3);

    // Pausenstopp: Restaurant/Hospiz etwa zur Halbzeit, Fahrzeit + Pause ≈ 3 h
    await page.evaluate(() => document.getElementById("pauseOn").click());
    await page.waitForFunction(() => { const r = window.__pf.planner.result; return r && r.pause && r.heights; }, null, { timeout: 90000 });
    const pz = await page.evaluate(() => { const r = window.__pf.planner.result; return { name: r.pause.name, frac: r.pause.frac, t: r.time.moto, min: r.pause.min, box: !!document.querySelector("#planResult .pause-box") }; });
    assert.ok(pz.box && pz.name, "Pausenort angezeigt");
    assert.ok(pz.frac > 0.25 && pz.frac < 0.8, `Pause bei ${pz.frac}`);
    assert.equal(pz.min, 30);
    assert.ok(pz.t + pz.min * 60 > 2.2 * 3600 && pz.t + pz.min * 60 < 3.8 * 3600, `Gesamtzeit ${((pz.t + pz.min * 60) / 3600).toFixed(1)} h`);

    // Richtung Süden + ohne Grenzübertritt
    await page.evaluate(() => { window.__old = window.__pf.planner.result; document.querySelector('#dirSeg [data-dir="180"]').click(); document.getElementById("onlyCH").click(); });
    await page.waitForFunction(() => { const p = window.__pf.planner; return p.result && p.result !== window.__old && p.dir === 180 && p.onlyCH && p.result.heights && window.__pf.net; }, null, { timeout: 90000 });
    const dirRes = await page.evaluate(() => {
      const r = window.__pf.planner.result, net = window.__pf.net;
      const c = r.coords.filter((_, i) => i % 40 === 0);
      return { lat: c.reduce((a, p) => a + p[1], 0) / c.length, out: c.filter((p) => !net.inCH(p[0], p[1])).length };
    });
    assert.ok(dirRes.lat < 46.849, `mittlere Breite ${dirRes.lat}`);
    assert.ok(dirRes.out <= 1, `${dirRes.out} Punkte im Ausland`);

    // Kurvige Stichstrassen (Sackgassen hoch und runter): Kurventour mit Arosa/Safiental … und 3 Varianten
    await page.evaluate(() => { window.__old = window.__pf.planner.result; document.querySelector('#dirSeg [data-dir=""]').click(); document.getElementById("onlyCH").click(); document.getElementById("pauseOn").click(); document.getElementById("stichOn").click(); });
    await page.waitForFunction(() => { const p = window.__pf.planner; return p.result && p.result !== window.__old && p.stich && p.variants.length === 3; }, null, { timeout: 120000 });
    const st = await page.evaluate(() => { const p = window.__pf.planner; return { name: p.result.name, ids: p.variants.map((v) => (v.passes || []).join("+")), cpk: p.variants.map((v) => v.curvPerKm) }; });
    assert.match(st.name, /^Kurventour ab /);
    assert.equal(new Set(st.ids).size, 3, `Varianten: ${st.ids}`);
    assert.ok(Math.min(...st.cpk) > 250, `Kurvigkeit ${st.cpk}`);

    // Eigene Dauer: 2 h → 2 h 30
    await page.evaluate(() => { const b = document.querySelector('#roundSuggest [data-step="0.25"]'); b.click(); document.querySelector('#roundSuggest [data-step="0.25"]').click(); });
    assert.equal(await page.evaluate(() => window.__pf.planner.sugH), 2.5);
    await page.waitForFunction(() => { const b = document.querySelector('#roundSuggest [data-sug="eigen"]'); return b && !b.disabled; }, null, { timeout: 120000 });
    assert.match(await page.textContent('#roundSuggest [data-sug="eigen"]'), /2 h 30/);
    await page.click('#roundSuggest [data-sug="eigen"]');
    assert.equal(await page.evaluate(() => window.__pf.planner.val), 2.5);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    srv.close();
  }
});

test("Ziel-Runde (Tamins ⇄ Poschiavo, hin Julier, zurück Splügen) und gewählte Stichstrassen ab Chur", { timeout: 360000 }, async () => {
  const { chromium, devices } = require("playwright");
  const srv = await serve();
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  try {
    const ctx = await browser.newContext({ ...devices["iPhone SE"] });
    const page = await ctx.newPage();
    await page.addInitScript(() => { window.PF_TODAY = "2026-07-15"; }); // Sommer: keine Wintersperren
    page.on("pageerror", (e) => errors.push(e.message));
    if (process.env.CESIUM_DIR) {
      await page.route(/cdn\.jsdelivr\.net\/npm\/cesium@[^/]+\/Build\/Cesium\/(.*)/, (route) => {
        const rel = route.request().url().replace(/.*\/Build\/Cesium\//, "").split("?")[0];
        const f = path.join(process.env.CESIUM_DIR, rel);
        return fs.existsSync(f) ? route.fulfill({ path: f }) : route.fulfill({ status: 404 });
      });
    }
    await page.goto(`http://localhost:${srv.address().port}/`);
    await page.waitForFunction(() => window.__pf && document.querySelectorAll(".card").length > 0, null, { timeout: 120000 });
    // Handy: Eingabefelder ≥ 16 px (kein Auto-Zoom), Ebenen-Leiste eingeklappt
    await page.click('.tab[data-tab="planner"]');
    const fs16 = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector("#planPoints input")).fontSize));
    assert.ok(fs16 >= 16, `Schrift ${fs16}px`);
    assert.ok(!(await page.isVisible('label:has(#lyrTrees)')), "Ebenen-Leiste sollte eingeklappt sein");
    // Ziel-Runde
    await page.click('#planMode [data-mode="ziel"]');
    await page.evaluate(() => {
      const a = window.__pf.actions;
      a.setPoint(0, { lon: 9.3995, lat: 46.8236, name: "Tamins" });
      a.setPoint(1, { lon: 10.0597, lat: 46.3247, name: "Poschiavo" });
    });
    await page.waitForFunction(() => document.querySelector('#hinList [data-hin="julier"]') && document.querySelector('#backList [data-back="spluegen"]'), null, { timeout: 60000 });
    await page.click('#hinList [data-hin="julier"]');
    await page.click('#backList [data-back="spluegen"]');
    await page.waitForFunction(() => { const p = window.__pf.planner; return p.result && p.hin[0] === "julier" && p.back[0] === "spluegen" && /Ziel-Runde/.test(p.result.name) && p.result.viaText && /Splügen/.test(p.result.viaText); }, null, { timeout: 90000 });
    const z = await page.evaluate(() => { const r = window.__pf.planner.result; return { km: r.m.lengthKm, via: r.viaText, rep: r.repeat }; });
    assert.match(z.via, /➡️[^⬅]*Julier/);
    assert.match(z.via, /⬅️.*Splügen/);
    assert.ok(z.km > 250 && z.km < 360, `${z.km} km`);
    assert.ok(z.rep < 0.08, `Wiederholung ${z.rep}`);
    // Stichstrassen ab Chur: Arosa, Tschiertschen, Brambrüesch
    await page.click('#planMode [data-mode="round"]');
    await page.evaluate(() => window.__pf.actions.setPoint(0, { lon: 9.532, lat: 46.849, name: "Chur" }));
    await page.waitForFunction(() => document.querySelector('#stichList [data-stich="brambrueesch"]'), null, { timeout: 30000 });
    for (const id of ["arosa", "tschiertschen", "brambrueesch"]) await page.click(`#stichList [data-stich="${id}"]`);
    await page.waitForFunction(() => { const r = window.__pf.planner.result; return r && /^Stich-Tour ab Chur/.test(r.name) && r.raw.passes.length === 3; }, null, { timeout: 90000 });
    const st = await page.evaluate(() => { const r = window.__pf.planner.result; return { name: r.name, km: r.m.lengthKm, cpk: r.raw.curvPerKm }; });
    assert.match(st.name, /Arosa/); assert.match(st.name, /Tschiertschen/); assert.match(st.name, /Brambrüesch/);
    assert.ok(st.km > 60 && st.km < 140, `${st.km} km`);
    assert.ok(st.cpk > 350, `Kurvigkeit ${st.cpk}`);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    srv.close();
  }
});

test("Wintersperren (11. Dezember): gesperrte Pässe gemieden, Hinweis bei gewähltem Pass, Mindesthöhe", { timeout: 360000 }, async () => {
  const { chromium, devices } = require("playwright");
  const srv = await serve();
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  try {
    const ctx = await browser.newContext({ ...devices["iPhone SE"] });
    const page = await ctx.newPage();
    await page.addInitScript(() => { window.PF_TODAY = "2026-12-11"; });
    page.on("pageerror", (e) => errors.push(e.message));
    if (process.env.CESIUM_DIR) {
      await page.route(/cdn\.jsdelivr\.net\/npm\/cesium@[^/]+\/Build\/Cesium\/(.*)/, (route) => {
        const rel = route.request().url().replace(/.*\/Build\/Cesium\//, "").split("?")[0];
        const f = path.join(process.env.CESIUM_DIR, rel);
        return fs.existsSync(f) ? route.fulfill({ path: f }) : route.fulfill({ status: 404 });
      });
    }
    await page.goto(`http://localhost:${srv.address().port}/`);
    await page.waitForFunction(() => window.__pf && document.querySelectorAll(".card").length > 0, null, { timeout: 120000 });
    // Strecken-Liste: Albula mit Schneeflocke, Julier (ganzjährig) ohne
    const snow = await page.evaluate(() => ({ albula: /❄/.test(document.querySelector('.card[data-id="albula"]').textContent), julier: /❄/.test(document.querySelector('.card[data-id="julier"]').textContent) }));
    assert.ok(snow.albula && !snow.julier, JSON.stringify(snow));
    await page.click('.tab[data-tab="planner"]');
    assert.match(await page.textContent("#winterInfo"), /gesperrt: \d+ Pässe/);
    // Ziel-Runde automatisch: keine gesperrten Pässe
    await page.click('#planMode [data-mode="ziel"]');
    await page.evaluate(() => {
      const a = window.__pf.actions;
      a.setPoint(0, { lon: 9.3995, lat: 46.8236, name: "Tamins" });
      a.setPoint(1, { lon: 10.0597, lat: 46.3247, name: "Poschiavo" });
    });
    await page.waitForFunction(() => { const p = window.__pf.planner; return p.result && /Ziel-Runde/.test(p.result.name); }, null, { timeout: 120000 });
    let note = await page.evaluate(() => (document.querySelector("#planResult .note.winter") || {}).textContent || "");
    assert.equal(note, "", `automatische Runde über gesperrten Pass: ${note}`);
    // ausdrücklich über den Splügen: wird gefahren, aber mit Hinweis
    await page.waitForFunction(() => document.querySelector('#backList [data-back="spluegen"]'), null, { timeout: 30000 });
    assert.match(await page.textContent('#backList [data-back="spluegen"]'), /❄/);
    await page.click('#backList [data-back="spluegen"]');
    await page.waitForFunction(() => { const p = window.__pf.planner; return p.result && p.back[0] === "spluegen" && document.querySelector("#planResult .note.winter"); }, null, { timeout: 120000 });
    note = await page.textContent("#planResult .note.winter");
    assert.match(note, /Splügen/);
    // Mindesthöhe
    await page.evaluate(() => document.querySelector('#minHSeg [data-h="2000"]').click());
    assert.equal(await page.evaluate(() => window.__pf.planner.minH), 2000);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    srv.close();
  }
});

test("Routenplaner A → B: Schnellste/Kurvig, Wegbeschreibung, Tauschen, Lärmfilter, Zurück-Taste", { timeout: 360000 }, async () => {
  const { chromium, devices } = require("playwright");
  const srv = await serve();
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  try {
    const ctx = await browser.newContext({ ...devices["iPhone SE"] });
    const page = await ctx.newPage();
    await page.addInitScript(() => { window.PF_TODAY = "2026-07-15"; });
    page.on("pageerror", (e) => errors.push(e.message));
    if (process.env.CESIUM_DIR) {
      await page.route(/cdn\.jsdelivr\.net\/npm\/cesium@[^/]+\/Build\/Cesium\/(.*)/, (route) => {
        const rel = route.request().url().replace(/.*\/Build\/Cesium\//, "").split("?")[0];
        const f = path.join(process.env.CESIUM_DIR, rel);
        return fs.existsSync(f) ? route.fulfill({ path: f }) : route.fulfill({ status: 404 });
      });
    }
    await page.goto(`http://localhost:${srv.address().port}/`);
    await page.waitForFunction(() => window.__pf && document.querySelectorAll(".card").length > 0, null, { timeout: 120000 });
    // neue Runde vorhanden
    assert.ok(await page.evaluate(() => !!document.querySelector('.card[data-id="runde_bernardino"]')));
    // Detail öffnen → Zurück-Taste schliesst es wieder
    await page.evaluate(() => document.querySelector('.card[data-id="julier"]').click());
    await page.waitForFunction(() => !document.getElementById("tab-detail").classList.contains("hidden"));
    await page.goBack();
    await page.waitForFunction(() => document.getElementById("tab-detail").classList.contains("hidden"), null, { timeout: 10000 });
    await page.click('.tab[data-tab="planner"]');
    await page.click('#planMode [data-mode="ab"]');
    assert.ok(await page.isVisible("#abProf"));
    await page.evaluate(() => document.querySelector('#abProf [data-prof="fast"]').click());
    await page.evaluate(() => {
      const a = window.__pf.actions;
      a.setPoint(0, { lon: 9.532, lat: 46.85, name: "Chur" });
      a.setPoint(1, { lon: 9.0227, lat: 46.1946, name: "Bellinzona" });
    });
    await page.waitForFunction(() => { const p = window.__pf.planner; return p.result && p.result.name === "Chur → Bellinzona" && document.querySelector("#planResult details.steps"); }, null, { timeout: 120000 });
    const txt = await page.evaluate(() => document.querySelector("#planResult details.steps").textContent);
    assert.match(txt, /Autobahn/);
    assert.match(txt, /Ziel: Bellinzona/);
    await page.click("#swapAB");
    await page.waitForFunction(() => { const p = window.__pf.planner; return p.result && p.result.name === "Bellinzona → Chur"; }, null, { timeout: 120000 });
    // Lärm-Fahrverbote
    await page.evaluate(() => { document.getElementById("moreOpts").open = true; document.getElementById("loudOn").click(); });
    assert.equal(await page.evaluate(() => window.__pf.planner.loud), true);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    srv.close();
  }
});

test("Weltweit: Rundtour von überall – Strassen aus OpenStreetMap, Höhen aus Terrain Tiles", { timeout: 420000 }, async () => {
  const { chromium, devices } = require("playwright");
  const fixture = require("./osm-fixture.js");
  const O = require("../js/osmnet.js");
  const srv = await serve();
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  let overpass = 0, poiQ = 0;
  try {
    const ctx = await browser.newContext({ ...devices["iPhone SE"] });
    const page = await ctx.newPage();
    await page.addInitScript(() => { window.PF_TODAY = "2026-07-15"; window.PF_NOW = "2026-07-15T10:00:00"; window.PF_FORCE_OSM = true; });
    page.on("pageerror", (e) => errors.push(e.message));
    if (process.env.CESIUM_DIR) {
      await page.route(/cdn\.jsdelivr\.net\/npm\/cesium@[^/]+\/Build\/Cesium\/(.*)/, (route) => {
        const rel = route.request().url().replace(/.*\/Build\/Cesium\//, "").split("?")[0];
        const f = path.join(process.env.CESIUM_DIR, rel);
        return fs.existsSync(f) ? route.fulfill({ path: f }) : route.fulfill({ status: 404 });
      });
    }
    // Overpass: Antwort aus dem eingebauten Netz (Davos ± 60 km), erster Server «überlastet»
    await page.route(/overpass/, (route) => {
      overpass++;
      if (/overpass-api\.de/.test(route.request().url())) return route.fulfill({ status: 429, body: "busy" });
      const q = decodeURIComponent(route.request().postData().replace(/^data=/, ""));
      const m = q.match(/\(([\d.]+),([\d.]+),([\d.]+),([\d.]+)\)/);
      const bb = [+m[2], +m[1], +m[4], +m[3]];
      if (/amenity/.test(q)) {
        // Pausenorte: aus data/pois.json im Gebiet, als OSM-Knoten
        poiQ++;
        const CAT = ["restaurant", "cafe", "restaurant", "biergarten", "ice_cream"];
        const els = require("../data/pois.json").p.filter(([x, y]) => x / 1e5 > bb[0] && x / 1e5 < bb[2] && y / 1e5 > bb[1] && y / 1e5 < bb[3])
          .map(([x, y, c, n], i) => ({ type: "node", id: i + 1, lon: x / 1e5, lat: y / 1e5, tags: { amenity: CAT[c], name: "OSM " + n } }));
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ elements: els }) });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fixture(bb)) });
    });
    await page.route(/photon\.komoot\.io/, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ features: [] }) }));
    await page.goto(`http://localhost:${srv.address().port}/`);
    await page.waitForFunction(() => window.__pf && document.querySelectorAll(".card").length > 0, null, { timeout: 120000 });
    await page.click('.tab[data-tab="planner"]');
    await page.evaluate(() => window.__pf.actions.setPoint(0, { lon: 9.836, lat: 46.802, name: "Davos" }));
    // Vorschläge (Web Worker) mit dem OSM-Netz
    await page.waitForFunction(() => { const s = window.__pf.planner.suggest; return s && s.items.some((x) => x.state === "ok"); }, null, { timeout: 180000 });
    // eigene Runde: 3 Std. (Standard für Töfffahrer), kurvigste vorne, Höhen aus Terrain Tiles
    await page.waitForFunction(() => { const r = window.__pf.planner.result; return r && r.world && r.heights; }, null, { timeout: 180000 });
    const info = await page.evaluate(() => {
      const p = window.__pf.planner, r = p.result;
      return { unit: p.unit, val: p.val, km: r.m.lengthKm, t: r.time.moto, maxH: r.m.maxH, note: (document.querySelector("#planResult .note.world") || {}).textContent || "",
        curv: p.variants.map((v) => v.curvPerKm) };
    });
    assert.equal(info.unit, "h");
    assert.ok(info.t > 2 * 3600 && info.t < 4 * 3600, `Fahrzeit ${(info.t / 3600).toFixed(1)} h, ${info.km} km`);
    assert.ok(info.maxH > 1500 && info.maxH < 3200, `Höhe ${info.maxH}`);
    assert.match(info.note, /OpenStreetMap/);
    assert.ok(overpass >= 2 && overpass <= 3, `Overpass-Abfragen: ${overpass}`); // einmal laden, dann wiederverwenden
    // «Zurück um 13:30» (jetzt 10:00) → 3,5 Std.; Pausenstopp mit Pausenorten aus OpenStreetMap
    await page.evaluate(() => { const el = document.getElementById("backAt"); el.value = "13:30"; el.dispatchEvent(new Event("change")); });
    assert.equal(await page.evaluate(() => window.__pf.planner.val), 3.5);
    assert.match(await page.textContent("#backAtInfo"), /3 h 30/);
    await page.evaluate(() => { document.getElementById("moreOpts").open = true; document.getElementById("pauseOn").click(); });
    await page.waitForFunction(() => { const r = window.__pf.planner.result; return r && r.heights && r.pause; }, null, { timeout: 180000 });
    assert.ok(await page.evaluate(() => window.__pf.planner.result.pause.name.length > 2));
    assert.ok(poiQ >= 1);
    // Schotter: nur Asphalt
    await page.evaluate(() => document.querySelector('#gravelSeg [data-g="never"]').click());
    assert.equal(await page.evaluate(() => window.__pf.planner.gravel), "never");
    await page.waitForFunction(() => { const r = window.__pf.planner.result; return r && r.heights; }, null, { timeout: 180000 });
    assert.ok(await page.evaluate(() => !(window.__pf.planner.result.raw.gravelM > 0)));
    // Offline anbieten → speichern → in «Gespeichert» sichtbar → löschen
    await page.route(/tiles\.maps\.eox\.at/, (route) => route.fulfill({ status: 200, contentType: "image/jpeg", body: Buffer.from("ffd8ffd9", "hex") }));
    await page.waitForFunction(() => document.querySelector('#planResult [data-act="offline"]'), null, { timeout: 30000 });
    assert.match(await page.textContent("#planResult .offline-box"), /ca\. \d+ MB/);
    await page.evaluate(() => document.querySelector('#planResult [data-act="offline"]').click());
    await page.waitForFunction(() => document.querySelector("#planResult .offline-box.ok"), null, { timeout: 240000 });
    const off = await page.evaluate(async () => ({ list: JSON.parse(localStorage.getItem("passfahrt.offline.v1")), n: (await (await caches.open("passfahrt-offline")).keys()).length }));
    assert.equal(off.list.length, 1);
    assert.ok(off.n > 300, `Kacheln: ${off.n}`);
    await page.click('.tab[data-tab="saved"]');
    assert.match(await page.textContent("#savedList"), /Offline-Gebiete/);
    page.once("dialog", (d) => d.accept());
    await page.evaluate(() => document.querySelector("[data-off-rm]").click());
    await page.waitForFunction(async () => !localStorage.getItem("passfahrt.offline.v1").includes("bbox") && (await (await caches.open("passfahrt-offline")).keys()).length === 0, null, { timeout: 30000 });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    srv.close();
  }
});
