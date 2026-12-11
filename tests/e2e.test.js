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

test("App im Browser: Übersicht, Detail, Fahrt und Tourplaner ohne Fehler", { timeout: 240000 }, async () => {
  const { chromium } = require("playwright");
  const srv = await serve();
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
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
    const nRoutes = JSON.parse(fs.readFileSync(path.join(ROOT, "data/routes.json"))).routes.length;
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

    // Tourplaner: zwei Pässe, Fahrzeit wird berechnet
    await page.click('.tab[data-tab="planner"]');
    await page.click('#planAdd [data-add="flueela"]');
    await page.click('#planAdd [data-add="albula"]');
    assert.equal(await page.locator("#planList li:not(.gap)").count(), 2);
    assert.match(await page.textContent("#planStats"), /Fahrzeit/);
    await page.click("#planDrive");
    await page.waitForTimeout(1500);
    assert.equal(await page.evaluate(() => window.__pf.active.parts.length), 2);

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    srv.close();
  }
});
