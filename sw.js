/* Passfahrt – Offline-Zwischenspeicher (Urheber: Alessandro Cortese)
   App, Strassennetz und Strecken werden gespeichert: im Funkloch am Pass bleibt die Planung möglich.
   Strategie: sofort aus dem Speicher, im Hintergrund aktualisieren (beim nächsten Start neu). */
const CACHE = "passfahrt-v4";
const OFFLINE = "passfahrt-offline"; // vom Benutzer gespeicherte Gebiete: Gelände- und Satellitenkacheln
const CORE = ["./", "index.html", "css/app.css", "js/app.js", "js/router.js", "js/metrics.js", "js/passinfo.js", "js/partners.js", "js/zones.js", "js/osmnet.js", "js/world-terrain.js",
  "js/suggest-worker.js", "manifest.webmanifest", "icons/icon-192.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => /^passfahrt-v\d+$/.test(k) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  const own = u.origin === self.location.origin;
  const cesium = /cdn\.jsdelivr\.net\/npm\/cesium@/.test(u.href);
  if (/elevation-tiles-prod|tiles\.maps\.eox\.at/.test(u.href)) {
    // offline gespeicherte Gebiete zuerst aus dem Speicher
    e.respondWith(caches.open(OFFLINE).then((c) => c.match(e.request, { ignoreVary: true })).then((r) => r || fetch(e.request)));
    return;
  }
  if (!own && !cesium) return; // übrige Kartenkacheln: nicht speichern (zu gross)
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(e.request, { ignoreSearch: own });
    const net = fetch(e.request).then((r) => { if (r && (r.ok || r.type === "opaque")) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
