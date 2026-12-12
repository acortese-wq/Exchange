/* Passfahrt – Motorradmekka Graubünden in 3D
   Urheber: Alessandro Cortese
   Geodaten © swisstopo (swissALTI3D, SWISSIMAGE, swissTLM3D, swissBUILDINGS3D) */
(function () {
  "use strict";
  const C = window.Cesium;
  const M = window.PFMetrics;
  const INFO = window.PFInfo;
  const $ = (id) => document.getElementById(id);
  const fmt = (x, d = 0) => Number(x).toLocaleString("de-CH", { minimumFractionDigits: d, maximumFractionDigits: d });
  const fmtTime = (sec) => {
    const m = Math.round(sec / 60);
    return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m} Min.`;
  };
  const BADGE = {
    moto: { label: "🏍 Kurvenparadies", color: "#ff6b1a" },
    cabrio: { label: "🚗 Cabrio-Genuss", color: "#4aa8ff" },
    panorama: { label: "🏞 Panorama", color: "#3fcf8e" },
    transit: { label: "🛣 Zubringer", color: "#9aa7b8" },
  };
  const VEH = {
    moto: { cruise: 80 / 3.6, aLat: 3.0, eye: 1.45, chase: [9, 3.2], label: "Töff" },
    cabrio: { cruise: 80 / 3.6, aLat: 2.4, eye: 1.15, chase: [14, 4.5], label: "Cabrio" },
  };

  const state = {
    routes: [], byId: {}, viewer: null, offset: null,
    filter: { badge: "", region: "" }, sort: "default",
    active: null, // { route(obj), m, prof, pos[], s, v, playing }
    cam: "chase", vehicle: "moto", drive: "auto", timeScale: 2,
    keys: {}, look: { yaw: 0, pitch: 0 }, camPos: null,
    overview: [], tiles: {},
  };

  // =====================================================================
  //  Daten
  // =====================================================================
  // Innerorts 50 / ausserorts 80 km/h (data/zones.json)
  function limitsFor(coords, m) {
    // weltweit: Tempolimits aus OpenStreetMap (maxspeed, sonst Richtwert je Strassenklasse)
    const w = state.world;
    if (w && coords.length && window.PFOsm.contains(w.bbox, { lon: coords[0][0], lat: coords[0][1] })) {
      if (!m._lim || m._limW !== w.key) { m._lim = window.PFOsm.limits(w.net, coords); m._limW = w.key; }
      return m._lim;
    }
    if (!state.zones) return null;
    if (!m._lim) m._lim = state.zones.limits(coords, m.s);
    return m._lim;
  }
  function speedProf(coords, m, veh) {
    const L = limitsFor(coords, m);
    return M.speedProfile(coords, m, L ? Object.assign({}, veh, { limit: L.limit }) : veh);
  }

  async function loadData() {
    try {
      const zr = await fetch("data/zones.json");
      if (zr.ok && window.PFZones) state.zones = new window.PFZones.Zones(await zr.json());
    } catch (e) { console.warn("Ortsdaten nicht geladen", e); }
    const [data, tours] = await Promise.all([
      fetch("data/routes.json").then((x) => x.json()),
      fetch("data/tours.json").then((x) => (x.ok ? x.json() : { routes: [] })).catch(() => ({ routes: [] })),
    ]);
    // Klassiker und Auslandpässe: delta-kodierte Koordinaten auspacken
    for (const r of tours.routes) {
      const c = [];
      let x = 0, y = 0, h = 0;
      for (let i = 0; i < r.c.length; i += 3) { x += r.c[i]; y += r.c[i + 1]; h += r.c[i + 2]; c.push([x / 1e5, y / 1e5, h / 10]); }
      r.coords = c;
      delete r.c;
    }
    const sm = Object.fromEntries((INFO.summits || []).map((x) => [x.id, x]));
    for (const r of data.routes.concat(tours.routes)) {
      const info = INFO.passes[r.id] || (sm[r.id] && { region: sm[r.id].region, pass: sm[r.id].pass, height: sm[r.id].height, winter: sm[r.id].winter, notes: sm[r.id].notes })
        || { region: r.tour ? "TOUR" : "GR", pass: r.name, height: r.maxH, winter: "–", notes: [] };
      r.info = info;
      r.region = info.region;
      r.m = M.analyze(r.coords);
      r.time = { moto: speedProf(r.coords, r.m, VEH.moto).total, cabrio: speedProf(r.coords, r.m, VEH.cabrio).total };
      if (!r.tour) {
        // Passhöhe = höchster Punkt der Strecke (Zwischenziel für die Pässe-Tour)
        // – bei Auslandpässen mit Steckbrief-Koordinate: Streckenpunkt dort (z. B. Forcola: Strecke beginnt am höheren Bernina)
        let b = 0;
        if (sm[r.id]) { let bd = Infinity; r.coords.forEach((c, i) => { const d = window.PFRouter.dist(c[0], c[1], sm[r.id].lon, sm[r.id].lat); if (d < bd) { bd = d; b = i; } }); }
        else r.coords.forEach((c, i) => { if (c[2] > r.coords[b][2]) b = i; });
        r.summit = { id: r.id, name: info.pass || r.name, lon: r.coords[b][0], lat: r.coords[b][1] };
      }
      state.routes.push(r);
      state.byId[r.id] = r;
    }
  }

  /* Route (oder Tour aus mehreren Teilen) zu einem fahrbaren Objekt zusammensetzen */
  function makeDrive(parts) {
    const coords = [], s = [], curv = [], h = [], hairpins = [], curves = [], wps = [], jumps = [];
    let off = 0;
    parts.forEach(({ id, rev }, pi) => {
      const r = state.byId[id];
      let c = r.coords, m = r.m;
      if (rev) {
        c = r.coords.slice().reverse();
        m = M.analyze(c);
      }
      const base = coords.length;
      const sOff = off;
      if (pi > 0) jumps.push({ s: sOff, from: coords[coords.length - 1], to: c[0] });
      for (let i = 0; i < c.length; i++) {
        coords.push(c[i]);
        s.push(sOff + m.s[i]);
        curv.push(m.curv[i]);
        h.push(m.h[i]);
      }
      m.hairpinList.forEach((x) => hairpins.push({ ...x, i0: x.i0 + base, i1: x.i1 + base, apex: x.apex + base, s: sOff + m.s[x.apex] }));
      m.curveList.forEach((x) => curves.push({ ...x, i0: x.i0 + base, i1: x.i1 + base, s0: sOff + m.s[x.i0], s1: sOff + m.s[x.i1] }));
      const L = m.s[m.s.length - 1];
      (rev ? r.waypoints.slice().reverse() : r.waypoints).forEach((w) => {
        const sk = (rev ? L - w.km * 1000 : w.km * 1000) + sOff;
        if (!wps.length || Math.abs(wps[wps.length - 1].s - sk) > 300 || wps[wps.length - 1].name !== w.name) wps.push({ name: w.name, s: sk, h: w.h });
      });
      off = sOff + L;
    });
    const mm = { s: Float64Array.from(s), curv: Float64Array.from(curv), h: Float64Array.from(h), hairpinList: hairpins, curveList: curves };
    const name = parts.length === 1 ? state.byId[parts[0].id].name : "Meine Tour";
    return { name, parts, coords, m: mm, wps, jumps, length: off };
  }

  // =====================================================================
  //  Cesium
  // =====================================================================
  function initViewer() {
    const swissimage = new C.UrlTemplateImageryProvider({
      url: "https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg",
      tilingScheme: new C.WebMercatorTilingScheme(),
      rectangle: C.Rectangle.fromDegrees(5.2, 45.4, 11.2, 48.2),
      maximumLevel: 19,
      credit: new C.Credit("SWISSIMAGE © swisstopo"),
    });
    const eox = new C.UrlTemplateImageryProvider({
      url: "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/{z}/{y}/{x}.jpg",
      tilingScheme: new C.WebMercatorTilingScheme(),
      maximumLevel: 14,
      credit: new C.Credit("Sentinel-2 cloudless – s2maps.eu by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2023)"),
    });
    state.terrainPromise = C.CesiumTerrainProvider.fromUrl("https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1", {
      requestVertexNormals: true,
      credit: new C.Credit("swissALTI3D © swisstopo"),
    });
    const viewer = new C.Viewer("viewer", {
      baseLayer: new C.ImageryLayer(eox),
      terrain: new C.Terrain(state.terrainPromise),
      animation: false, timeline: false, baseLayerPicker: false, geocoder: false, homeButton: false,
      sceneModePicker: false, navigationHelpButton: false, fullscreenButton: false, infoBox: false,
      selectionIndicator: false, shouldAnimate: false, msaaSamples: 4,
    });
    viewer.imageryLayers.addImageryProvider(swissimage);
    const scene = viewer.scene;
    scene.globe.enableLighting = true;
    scene.globe.depthTestAgainstTerrain = false;
    scene.globe.maximumScreenSpaceError = 1.6;
    scene.globe.tileCacheSize = 400;
    scene.fog.density = 0.00012;
    viewer.clock.currentTime = C.JulianDate.fromIso8601("2026-07-15T09:30:00Z");
    viewer.clock.shouldAnimate = false;
    scene.screenSpaceCameraController.minimumZoomDistance = 2;
    state.viewer = viewer;

    // 3D-Gebäude und Bäume (swisstopo)
    C.Cesium3DTileset.fromUrl("https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json", { maximumScreenSpaceError: 8 })
      .then((t) => { state.tiles.buildings = t; t.show = $("lyrBuildings").checked; scene.primitives.add(t); })
      .catch((e) => console.warn("Gebäude nicht verfügbar", e));
    $("lyrTrees").addEventListener("change", (e) => {
      if (state.tiles.trees) { state.tiles.trees.show = e.target.checked; return; }
      if (!e.target.checked) return;
      C.Cesium3DTileset.fromUrl("https://3d.geo.admin.ch/ch.swisstopo.vegetation.3d/v1/tileset.json", { maximumScreenSpaceError: 8 })
        .then((t) => { state.tiles.trees = t; t.show = $("lyrTrees").checked; scene.primitives.add(t); })
        .catch(() => toast("Baumlayer konnte nicht geladen werden."));
    });
    $("lyrBuildings").addEventListener("change", (e) => { if (state.tiles.buildings) state.tiles.buildings.show = e.target.checked; });
    $("lyrLine").addEventListener("change", (e) => {
      if (state.routeLine) state.routeLine.show = e.target.checked;
    });

    // Klick auf Route in der Übersicht
    const handler = new C.ScreenSpaceEventHandler(scene.canvas);
    handler.setInputAction((ev) => {
      if (state.active) return;
      const p = scene.pick(ev.position);
      const id = p && p.id && p.id.properties && p.id.properties.routeId && p.id.properties.routeId.getValue();
      if (id) showDetail(id, true);
    }, C.ScreenSpaceEventType.LEFT_CLICK);
    handler.setInputAction((ev) => {
      if (state.active) return;
      const p = scene.pick(ev.endPosition);
      scene.canvas.style.cursor = p && p.id && p.id.properties && p.id.properties.routeId ? "pointer" : "";
    }, C.ScreenSpaceEventType.MOUSE_MOVE);

    scene.preRender.addEventListener(tick);
    return viewer;
  }

  /* Offset Orthometrische Höhe (m ü. M.) → Ellipsoidhöhe des Geländemodells */
  async function computeOffset() {
    const pts = [];
    state.routes.forEach((r) => {
      for (let k = 1; k <= 3; k++) {
        const c = r.coords[Math.floor((r.coords.length * k) / 4)];
        pts.push({ c, carto: C.Cartographic.fromDegrees(c[0], c[1]) });
      }
    });
    try {
      const tp = await state.terrainPromise;
      const sample = pts.slice(0, 30);
      await C.sampleTerrainMostDetailed(tp, sample.map((p) => p.carto));
      const diffs = sample.map((p) => p.carto.height - p.c[2]).filter((d) => isFinite(d) && Math.abs(d) < 120).sort((a, b) => a - b);
      state.offset = diffs.length ? diffs[diffs.length >> 1] : 49.5;
    } catch (e) {
      console.warn("Höhenabgleich fehlgeschlagen, Standardwert", e);
      state.offset = 49.5;
    }
  }

  // ---------- Übersicht «Motorradmekka» ----------
  function primaryBadge(r) {
    return r.m.badges[0] || "panorama";
  }
  function drawOverview() {
    const ents = state.viewer.entities;
    state.overview.forEach((e) => ents.remove(e));
    state.overview = [];
    visibleRoutes().forEach((r) => {
      const col = C.Color.fromCssColorString(BADGE[primaryBadge(r)].color);
      const flat = [];
      const step = Math.max(1, Math.floor(r.coords.length / 400));
      for (let i = 0; i < r.coords.length; i += step) flat.push(r.coords[i][0], r.coords[i][1]);
      const last = r.coords[r.coords.length - 1];
      flat.push(last[0], last[1]);
      state.overview.push(ents.add({
        polyline: { positions: C.Cartesian3.fromDegreesArray(flat), width: 5, clampToGround: true, material: col.withAlpha(0.9) },
        properties: { routeId: r.id },
      }));
      if (r.tour) return; // Rundtouren nur als Linie – sonst überlagern sich die Beschriftungen
      const top = r.coords[r.m.summitIndex];
      const phone = window.innerWidth <= 900;
      state.overview.push(ents.add({
        position: C.Cartesian3.fromDegrees(top[0], top[1], (top[2] || 0) + state.offset + 30),
        point: { pixelSize: 11, color: col, outlineColor: C.Color.WHITE, outlineWidth: 2, disableDepthTestDistance: Number.POSITIVE_INFINITY },
        label: {
          text: phone ? r.info.pass : `${r.info.pass}\n${r.m.hairpins} Kehren · ${fmt(r.info.height)} m`,
          font: "600 13px Inter, Segoe UI, sans-serif", fillColor: C.Color.WHITE, outlineColor: C.Color.fromCssColorString("#0e1622"),
          outlineWidth: 4, style: C.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new C.Cartesian2(0, -24),
          disableDepthTestDistance: Number.POSITIVE_INFINITY, showBackground: false,
          distanceDisplayCondition: new C.DistanceDisplayCondition(0, phone ? 130000 : 260000), // erst beim Hineinzoomen
          translucencyByDistance: new C.NearFarScalar(150000, 1, 400000, 0.65),
        },
        properties: { routeId: r.id },
      }));
    });
  }
  function flyHome(instant) {
    const rs = state.routes.filter((r) => r.region !== "TOUR");
    let w = 180, s = 90, e = -180, n = -90;
    rs.forEach((r) => r.coords.forEach((c) => { w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]); }));
    const lon = (w + e) / 2 - (window.innerWidth > 900 ? 0.35 : 0), latC = (s + n) / 2;
    const h = 175000, pitch = -55;
    const back = h / Math.tan((-pitch * Math.PI) / 180) / 111000;
    const opts = { destination: C.Cartesian3.fromDegrees(lon, latC - back, h), orientation: { heading: 0, pitch: C.Math.toRadians(pitch), roll: 0 } };
    if (instant) state.viewer.camera.setView(opts);
    else state.viewer.camera.flyTo({ ...opts, duration: 2 });
  }

  // =====================================================================
  //  Seitenleiste
  // =====================================================================
  function visibleRoutes() {
    let rs = state.routes.filter((r) => (!state.filter.badge || r.m.badges.includes(state.filter.badge)) && (!state.filter.region || r.region === state.filter.region));
    const by = {
      default: (a, b) => score(b) - score(a),
      hairpins: (a, b) => b.m.hairpins - a.m.hairpins,
      curves: (a, b) => b.m.curvesPerKm - a.m.curvesPerKm,
      height: (a, b) => b.info.height - a.info.height,
      length: (a, b) => b.m.lengthKm - a.m.lengthKm,
    };
    return rs.sort(by[state.sort]);
  }
  function score(r) {
    return (r.region === "GR" ? 30 : r.region === "TOUR" ? 20 : 0) + r.m.hairpins * 1.2 + r.m.curvesPerKm * 6 + r.info.height / 200;
  }
  function badgeHtml(r) {
    return r.m.badges.map((b) => `<span class="badge ${b}">${BADGE[b].label}</span>`).join("");
  }
  function renderRegions() {
    const present = new Set(state.routes.map((r) => r.region));
    const order = ["GR", "CH", "FL", "IT", "AT", "TOUR"];
    $("regionFilter").innerHTML = `<button class="chip active" data-region="">Alle Regionen</button>` +
      order.map((k) => `<button class="chip" data-region="${k}" ${present.has(k) ? "" : "disabled title='folgt'"}>${INFO.regions[k]}${present.has(k) ? "" : " (folgt)"}</button>`).join("");
  }
  function renderList() {
    const rs = visibleRoutes();
    $("routeList").innerHTML = rs.length ? rs.map((r) => {
      const ratio = Math.min(1, r.m.curvesPerKm / 4);
      return `<article class="card" data-id="${r.id}">
        <span class="region">${INFO.regions[r.region] || r.region}</span>
        <h3>${r.name} <span class="alt">${fmt(r.info.height)} m</span></h3>
        <div class="ft">${r.from} → ${r.to}${INFO.closedOn && INFO.closedOn(r.info.winter, today()) ? ` · <span class="snow">❄ jetzt meist gesperrt</span>` : ""}</div>
        <div class="badges">${badgeHtml(r)}</div>
        <div class="stats">
          <div><b>${fmt(r.m.lengthKm, 1)}</b>km</div>
          <div><b>${r.m.hairpins}</b>Kehren</div>
          <div><b>${fmt(r.m.curvesPerKm, 1)}</b>Kurven/km</div>
          <div><b>${fmt(r.m.climb)}</b>Hm ↑</div>
        </div>
        <div class="curvebar" title="Kurvigkeit"><i style="width:${ratio * 100}%"></i></div>
      </article>`;
    }).join("") : `<p class="hint">Keine Strecke passt zu diesem Filter.</p>`;
    drawOverview();
  }

  let currentTab = "list";
  function showTab(tab) {
    currentTab = tab;
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === tab));
    ["list", "planner", "saved"].forEach((k) => $("tab-" + k).classList.toggle("hidden", tab !== k));
    $("tab-detail").classList.add("hidden");
    if (tab === "planner") {
      renderPlanner(); ensureNetwork();
      if (!planner.result && !planner.points.length) renderResult();
      if (planner.needRecompute) { planner.needRecompute = false; if (!planner.result) recompute(); }
    }
    if (tab === "saved") renderSaved();
    drawPlanEntities();
    if (tab === "planner" && planner.result) fitPlan();
  }

  // ---------- Übernachten & Partner (Einnahmequellen, js/partners.js) ----------
  function stayBox(places) {
    const PP = window.PFPartners || {};
    const uniq = [...new Set(places.filter(Boolean).map((x) => String(x).replace(/\s*\(.*\)$/, "").trim()).filter((x) => !/pass$|passhöhe|grenze|hospiz|^runde/i.test(x)))].slice(0, 4);
    if (!uniq.length) return "";
    const enc = encodeURIComponent;
    const bk = (o) => `https://www.booking.com/searchresults.de.html?ss=${enc(o + ", Schweiz")}${PP.bookingAid ? `&aid=${enc(PP.bookingAid)}` : ""}`;
    const gyg = (o) => `https://www.getyourguide.ch/s/?q=${enc(o)}${PP.gygPartnerId ? `&partner_id=${enc(PP.gygPartnerId)}` : ""}`;
    const own = (PP.hotels || []).filter((h) => uniq.some((o) => (h.ort || "").toLowerCase() === o.toLowerCase()));
    return `<h3 class="sub-h">🛏 Übernachten & Erleben an der Route</h3>
      ${own.map((h) => `<a class="partner top" href="${escapeHtml(h.url)}" target="_blank" rel="noopener sponsored"><b>⭐ ${escapeHtml(h.name)}</b><small>${escapeHtml(h.text || "Bikerhotel · " + h.ort)}</small></a>`).join("")}
      <div class="partner-row">${uniq.map((o) => `<a class="chip" href="${bk(o)}" target="_blank" rel="noopener sponsored">🏨 ${escapeHtml(o)}</a>`).join("")}</div>
      <div class="partner-row">
        <a class="chip" href="${gyg(uniq[0])}" target="_blank" rel="noopener sponsored">🎟 Erlebnisse</a>
        ${PP.rentalUrl ? `<a class="chip" href="${escapeHtml(PP.rentalUrl.replace("{ort}", enc(uniq[0])))}" target="_blank" rel="noopener sponsored">🏍 Töff mieten</a>` : ""}
        ${PP.gearUrl ? `<a class="chip" href="${escapeHtml(PP.gearUrl)}" target="_blank" rel="noopener sponsored">🧥 Ausrüstung</a>` : ""}
      </div>
      <p class="disclaimer">Partnerlinks: Bei einer Buchung erhält Passfahrt eine Provision – für dich ohne Mehrkosten.</p>`;
  }
  function routePlaces(coords, m) {
    const L = limitsFor(coords, m);
    if (!L || !L.towns.length) return [];
    // grösste Ortsdurchfahrten zuerst, dann in Fahrtrichtung sortiert
    return L.towns.slice().sort((a, b) => (b.s1 - b.s0) - (a.s1 - a.s0)).slice(0, 4).sort((a, b) => a.s0 - b.s0).map((t) => t.name);
  }

  function showDetail(id, fly) {
    const r = state.byId[id];
    if (!r) return;
    pushNav("detail");
    currentTab = "list";
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === "list"));
    ["list", "planner", "saved"].forEach((k) => $("tab-" + k).classList.add("hidden"));
    drawPlanEntities();
    const d = $("tab-detail");
    d.classList.remove("hidden");
    const tm = r.time;
    d.innerHTML = `<div class="detail">
      <button class="back" id="backBtn">← alle Pässe</button>
      <h2>${r.name}</h2>
      <div class="ft">${r.from} → ${r.to} · ${INFO.regions[r.region] || ""}</div>
      <div class="badges">${badgeHtml(r)}</div>
      <div class="verdict">${r.m.verdict}</div>
      <p class="desc">${r.desc}</p>
      <div class="btn-row">
        <button class="btn primary" data-go="auto">▶ Losfahren</button>
        <button class="btn" data-go="self">🎮 Selbst fahren</button>
        ${r.region !== "TOUR" ? `<button class="btn ghost" data-plan="${r.id}">⛰ In Route einbauen</button>` : ""}
      </div>
      <div class="kv">
        <div><small>${r.region === "TOUR" ? "Höchster Punkt" : "Passhöhe"}</small><b>${fmt(r.info.height)} m ü. M.</b></div>
        <div><small>Länge</small><b>${fmt(r.m.lengthKm, 1)} km</b></div>
        <div><small>Spitzkehren</small><b>${r.m.hairpins}</b></div>
        <div><small>Kurven</small><b>${r.m.curves} (${fmt(r.m.curvesPerKm, 1)}/km)</b></div>
        <div><small>Höhenmeter</small><b>↑ ${fmt(r.m.climb)} · ↓ ${fmt(r.m.descent)}</b></div>
        <div><small>Max. Steigung</small><b>ca. ${fmt(r.m.maxGrade)} %</b></div>
        <div><small>Fahrzeit 🏍 Töff</small><b>${fmtTime(tm.moto)}</b></div>
        <div><small>Fahrzeit 🚗 Cabrio</small><b>${fmtTime(tm.cabrio)}</b></div>
        <div class="wide"><small>Wintersperre (typisch)</small><b>${r.info.winter}</b></div>
      </div>
      <ul class="notes">${r.info.notes.map((n) => `<li>${n}</li>`).join("")}</ul>
      <h3 class="sub-h">Etappen</h3>
      <ul class="wp-list">${r.waypoints.map((w) => `<li data-km="${w.km}"><span>${w.name}</span><span class="muted">km ${fmt(w.km, 1)} · ${fmt(w.h)} m</span></li>`).join("")}</ul>
      ${stayBox([r.to, r.from].concat(routePlaces(r.coords, r.m)))}
      <p class="disclaimer">Messwerte aus swisstopo-Daten berechnet (Kurven ab 35°, Kehren ab 150° Richtungsänderung). Sperrzeiten sind Erfahrungswerte – aktuelle Passzustände vor der Fahrt prüfen: <a href="https://strassen.gr.ch/" target="_blank" rel="noopener">Strasseninfo Graubünden</a>. Fahrzeit ohne Pausen bei angepasstem Tempo, innerorts 50, ausserorts max. 80 km/h.</p>
    </div>`;
    $("backBtn").onclick = () => { popNav("detail"); showTab("list"); if (!state.active) flyHome(); };
    d.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => startDrive([{ id: r.id, rev: false }], b.dataset.go)));
    const pb = d.querySelector("[data-plan]");
    if (pb) pb.onclick = () => { showTab("planner"); actions.viaPass(r.id); };
    d.querySelectorAll(".wp-list li").forEach((li) => (li.onclick = () => {
      startDrive([{ id: r.id, rev: false }], "auto", parseFloat(li.dataset.km) * 1000, false);
    }));
    if (fly && !state.active) flyToRoute(r.coords);
    setUrl({ strecke: id });
  }

  function flyToRoute(coords) {
    const pts = [];
    const step = Math.max(1, Math.floor(coords.length / 60));
    for (let i = 0; i < coords.length; i += step) pts.push(C.Cartesian3.fromDegrees(coords[i][0], coords[i][1], coords[i][2] + state.offset));
    const bs = C.BoundingSphere.fromPoints(pts);
    state.viewer.camera.flyToBoundingSphere(bs, { offset: new C.HeadingPitchRange(C.Math.toRadians(-20), C.Math.toRadians(-38), bs.radius * 2.3), duration: 1.8 });
  }

  // =====================================================================
  //  Planen: Routenplaner auf dem ganzen Strassennetz Graubünden
  // =====================================================================
  const P = window.PFRouter;
  const planner = {
    mode: "round", profile: "curvy", unit: "h", val: 3, // Töfffahrer: «nach etwa 3 Stunden wieder zu Hause»
    points: [], // {lon, lat, name, pass?}
    result: null, variants: [], variantIdx: 0, seq: 0, ents: [],
  };
  state.planner = planner;
  planner.chain = []; planner.chainRound = true;
  planner.hin = []; planner.back = []; planner.stichSel = []; // Ziel-Runde: hin/zurück über …; gewählte Stichstrassen

  /* Alle Passhöhen: eigene 3D-Strecken + Pässe im Ausland (passinfo.js) */
  let summitCache = null;
  function allSummits() {
    if (summitCache) return summitCache;
    const own = state.routes.filter((r) => r.region !== "TOUR").map((r) => {
      const t = r.summit ? [r.summit.lon, r.summit.lat] : r.coords[r.m.summitIndex];
      return { id: r.id, name: r.info.pass, region: r.region, height: r.info.height, lon: t[0], lat: t[1], winter: r.info.winter };
    });
    const ids = new Set(own.map((x) => x.id));
    const ext = (INFO.summits || []).filter((x) => !ids.has(x.id)).map((x) => ({ id: x.id, name: x.pass, region: x.region, height: x.height, lon: x.lon, lat: x.lat, info: x, winter: x.winter }));
    return (summitCache = own.concat(ext));
  }
  /* Datum für die typischen Wintersperren (window.PF_TODAY für Tests) */
  const today = () => (window.PF_TODAY ? new Date(window.PF_TODAY) : new Date());
  const isClosed = (x) => !!(x && x.winter && INFO.closedOn && INFO.closedOn(x.winter, today()));
  /* Pässe für automatische Touren: Mindesthöhe, ohne gesperrte (falls «Wintersperren beachten») */
  const routeSummits = () => (state.world ? worldPasses() : allSummits()).filter((x) => (x.height || 0) >= (planner.minH || 0) && !(planner.winter && isClosed(x)) && !(planner.loud && noisySummits().includes(x)));
  const closedSummits = () => allSummits().filter(isClosed);
  /* Strecken mit Lärm-Fahrverbot für laute Motorräder (Tirol: Standgeräusch über 95 dB) */
  const noisySummits = () => allSummits().filter((x) => x.info ? x.info.noise : INFO.summits.some((y) => y.id === x.id && y.noise));
  /* Sperren ins Netz: gewählte Pässe (vom Fahrer ausdrücklich gewünscht) bleiben offen */
  function applyClosed(net) {
    if (!net || !net.setClosed) return;
    const keep = new Set([].concat(planner.chain || [], planner.hin || [], planner.back || []));
    const block = (planner.winter ? closedSummits() : []).concat(planner.loud ? noisySummits() : []);
    net.setClosed(block.filter((x) => !keep.has(x.id)).map((x) => [x.lon, x.lat]));
  }
  /* Gesperrte Pässe auf einer Route (für den Hinweis) */
  function closedOnRoute(coords) {
    const out = [];
    for (const x of closedSummits()) {
      for (let i = 0; i < coords.length; i += 3) if (P.dist(coords[i][0], coords[i][1], x.lon, x.lat) < 300) { out.push(x); break; }
    }
    return out;
  }
  const curvyEnds = () => INFO.curvyEnds || [];
  const passById = (id) => allSummits().find((x) => x.id === id) || curvyEnds().find((x) => x.id === id) || worldPasses().find((x) => x.id === id);
  const passLabel = (id) => (passById(id) || { name: id }).name;
  let abroad = null;
  fetch("data/places_abroad.json").then((r) => r.json()).then((d) => (abroad = d.places)).catch(() => {});

  async function ensureNetwork() {
    if (state.net) return state.net;
    if (!state.netPromise) {
      state.netPromise = Promise.all([
        fetch("data/network.json").then((r) => r.json()),
        fetch("data/border.json").then((r) => r.json()).catch(() => null),
      ]).then(([d, b]) => { const n = new P.Network(d); if (b) n.setBorder(b.rings); return (state.net = n); });
    }
    return state.netPromise;
  }

  /* Von überall aus planen: liegt die Planung ausserhalb des eingebauten Netzes (Graubünden und Umgebung),
     werden die Strassen rundherum live aus OpenStreetMap geladen (js/osmnet.js) */
  function insideBase(base, pts) {
    if (window.PF_FORCE_OSM) return false;
    const ok = (lon, lat, d) => { const s = base.snap(lon, lat, { maxCls: 3 }); return s && s.d < d; };
    if (!pts.every((p) => ok(p.lon, p.lat, 2000))) return false;
    if (pts.length > 1) return true;
    // Rundtour: reicht das eingebaute Netz rundherum weit genug (ca. 30 km)?
    const p = pts[0], kx = 1 / (111.32 * Math.cos((p.lat * Math.PI) / 180)), ky = 1 / 110.57;
    let hit = 0;
    for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4; if (ok(p.lon + Math.sin(a) * 30 * kx, p.lat + Math.cos(a) * 30 * ky, 4000)) hit++; }
    return hit >= 5;
  }
  async function netFor(pts) {
    const base = await ensureNetwork();
    if (insideBase(base, pts)) { setWorld(null); return base; }
    const cur = state.region;
    const margin = pts.length > 1 ? 0.05 : 0.35; // Rundtour: Start muss gut im Gebiet liegen
    if (cur && pts.every((p) => window.PFOsm.contains(cur.bbox, p, margin))) { setWorld(cur); return cur.net; }
    const kept = loadOffline().find((x) => pts.every((p) => window.PFOsm.contains(x.bbox, p, margin)));
    const reg = kept ? { key: kept.key, bbox: kept.bbox, km: Math.round((kept.bbox[3] - kept.bbox[1]) * 110.57) } : window.PFOsm.regionFor(pts);
    if (reg.km > 350) throw new Error("far");
    if (!state.regionLoad || state.regionLoad.key !== reg.key) {
      state.regionLoad = { key: reg.key, p: window.PFOsm.fetchRegion(reg, kept ? { maxAge: Infinity } : {}).then((data) => {
        const net = new P.Network(data);
        return { key: reg.key, bbox: reg.bbox, km: reg.km, net, data, passes: data.passes || [] };
      }) };
      state.regionLoad.p.catch(() => { state.regionLoad = null; });
    }
    const r = await state.regionLoad.p;
    state.region = r;
    setWorld(r);
    return r.net;
  }
  /* Weltweit-Modus an/aus: Gelände ausserhalb CH aus den Terrain Tiles */
  function setWorld(r) {
    const on = !!r;
    state.world = r || null;
    if (r) $("stichBox").classList.add("hidden");
    if (on === !!state.worldOn || !state.viewer) return;
    state.worldOn = on;
    if (on && !state.worldTP) state.worldTP = window.PFWorld.provider(C, () => state.offset || 0);
    try { state.viewer.scene.setTerrain(new C.Terrain(on ? Promise.resolve(state.worldTP) : state.terrainPromise)); } catch (e) { console.warn(e); }
  }
  const worldPasses = () => (state.world ? state.world.passes : []);

  /* Aktionen («Store»): jede Änderung läuft hierüber und löst die Neuberechnung aus */
  const actions = {
    setMode(m) { planner.mode = m; if (m !== "ab") planner.points = planner.points.slice(0, m === "ziel" ? 2 : 1); renderPlanner(); recompute(); },
    setProfile(p) { planner.profile = p; renderPlanner(); recompute(); },
    setUnit(u) { planner.suggestKey = null; planner.backAt = ""; planner.unit = u; planner.val = u === "km" ? 150 : 3; renderPlanner(); recompute(); },
    setVal(v) { planner.suggestKey = null; planner.backAt = ""; planner.val = v; renderPlanner(); recompute(true); },
    setPoint(i, p) { planner.points[i] = p; planner.reveal = true; renderPlanner(); recompute(); },
    addPoint(p) {
      if (planner.mode === "ziel") { if (planner.points.length < 2) planner.points.push(p); else planner.points[1] = p; }
      else if (planner.mode !== "ab") planner.points = [p];
      else if (planner.points.length < 2) planner.points.push(p);
      else planner.points.push(p); // neues Ziel, bisheriges wird Zwischenziel
      planner.reveal = true;
      renderPlanner(); recompute();
    },
    insertVia(p) {
      if (planner.points.length >= 2) planner.points.splice(planner.points.length - 1, 0, p);
      else planner.points.push(p);
      renderPlanner(); recompute();
    },
    removePoint(i) { planner.points.splice(i, 1); renderPlanner(); recompute(); },
    movePoint(i, dir) {
      const j = i + dir;
      if (j < 0 || j >= planner.points.length) return;
      [planner.points[i], planner.points[j]] = [planner.points[j], planner.points[i]];
      renderPlanner(); recompute();
    },
    toggleChain(id) {
      const i = planner.chain.indexOf(id);
      if (i >= 0) planner.chain.splice(i, 1); else planner.chain.push(id);
      renderPlanner(); recompute(true);
    },
    toggleVia(list, id) {
      const L = planner[list];
      if (!id) { L.length = 0; renderPlanner(); recompute(true); return; } // «automatisch»
      const i = L.indexOf(id);
      if (i >= 0) L.splice(i, 1); else { L.push(id); if (list !== "stichSel" && L.length > 2) L.shift(); }
      if (list === "hin") planner.back = planner.back.filter((x) => x !== id);
      if (list === "back") planner.hin = planner.hin.filter((x) => x !== id);
      planner.suggestKey = null;
      renderPlanner(); recompute(true);
    },
    setChainRound(v) { planner.chainRound = v; renderPlanner(); recompute(); },
    reverse() { planner.points.reverse(); renderPlanner(); recompute(); },
    clear() { planner.points = []; planner.result = null; planner.variants = []; renderPlanner(); drawPlanEntities(); },
    selectVariant(i) {
      if (!planner.variants[i] || i === planner.variantIdx) return;
      planner.variantIdx = i;
      planner.seq++;
      useResult(planner.variants[i]);
    },
    nextVariant() {
      if (!planner.variants.length) return;
      planner.variantIdx = (planner.variantIdx + 1) % planner.variants.length;
      useResult(planner.variants[planner.variantIdx]);
    },
    viaPass(id) {
      const sm = passById(id);
      if (!sm) return;
      const p = { lon: sm.lon, lat: sm.lat, name: sm.name, pass: id };
      if (planner.mode !== "ab") actions.setMode("ab");
      if (!planner.points.length) toast(`${sm.name} gesetzt – jetzt noch einen Start wählen`);
      actions.insertVia(p);
    },
  };
  state.actions = actions;

  const pointRole = (i, n) => (planner.mode === "ziel" ? (i === 0 ? "start" : "end") : planner.mode !== "ab" ? "start" : i === 0 ? "start" : i === n - 1 && n > 1 ? "end" : "via");
  const placeholder = (role) => ({ start: "Start: Ort suchen oder auf Karte tippen", end: "Ziel suchen …", via: "Zwischenziel …" }[role]);

  function renderPlanner() {
    setSeg("planMode", "mode", planner.mode);
    setSeg("profSeg", "prof", planner.profile);
    setSeg("abProf", "prof", planner.profile);
    setSeg("roundUnit", "unit", planner.unit);
    $("roundOpts").classList.toggle("hidden", planner.mode !== "round");
    const loop = planner.mode === "round" || planner.mode === "ziel";
    $("zielOpts").classList.toggle("hidden", planner.mode !== "ziel");
    $("stichBox").classList.toggle("hidden", !loop || !planner.points.length || !!state.world);
    document.querySelectorAll("#moreOpts .round-only").forEach((x) => x.classList.toggle("hidden", planner.mode !== "round"));
    document.querySelectorAll("#moreOpts .loop-only").forEach((x) => x.classList.toggle("hidden", !loop));
    $("modeHint").textContent = {
      round: "Start setzen – von überall, auch im Ausland – und Fahrzeit wählen: Die App sucht die kurvigsten Runden, die nach dieser Zeit wieder am Start enden. 3 Strecken zur Auswahl.",
      ziel: "Start und Ziel setzen: hin und zurück auf verschiedenen Strassen. Optional Pässe für Hin- und Rückweg wählen.",
      ab: "Normaler Routenplaner: Start und Ziel eingeben (Ort, Adresse oder auf die Karte tippen), beliebig viele Zwischenziele – mit Wegbeschreibung, Navi und GPX.",
      chain: "Pässe antippen – die App verbindet sie in der besten Reihenfolge.",
    }[planner.mode];
    $("optSum").textContent = [P.PROFILES[planner.profile].label, loop && planner.onlyCH ? "🇨🇭" : "", loop && planner.pause ? "☕" : "",
      planner.mode === "round" && planner.dir != null ? "🧭 " + DIRS[planner.dir] : "", planner.mode === "round" && planner.passCollect ? "⛰" : "", planner.mode === "round" && planner.stich ? "🌀" : "",
      loop && planner.minH ? `⛰ ab ${fmt(planner.minH)} m` : "", planner.gravel === "never" ? "nur Asphalt" : planner.gravel === "ok" ? "🪨 Schotter ok" : "", planner.winter ? "❄" : ""].filter(Boolean).join(" · ");
    if (loop) renderViaLists();
    setSeg("dirSeg", "dir", planner.dir == null ? "" : String(planner.dir));
    $("onlyCH").checked = !!planner.onlyCH;
    $("pauseOn").checked = !!planner.pause;
    $("winterOn").checked = !!planner.winter;
    $("loudOn").checked = !!planner.loud;
    setSeg("minHSeg", "h", String(planner.minH || 0));
    setSeg("gravelSeg", "g", planner.gravel || "avoid");
    $("backAt").value = planner.backAt || "";
    $("backAtInfo").textContent = planner.backAt ? (hoursUntil(planner.backAt) ? `noch ${fmtH(hoursUntil(planner.backAt))} – Fahrzeit wird laufend angepasst` : "Zeit ist schon vorbei oder zu knapp (mind. 30 min)") : "";
    const cs = closedSummits();
    $("winterInfo").textContent = cs.length ? `Heute typischerweise gesperrt: ${cs.length} Pässe (${cs.slice(0, 6).map((x) => x.name.replace(/-?pass$/i, "")).join(", ")}${cs.length > 6 ? " …" : ""}) – ohne Gewähr, aktuelle Lage vor der Fahrt prüfen` : "Heute sind typischerweise alle Pässe offen – aktuelle Lage vor der Fahrt prüfen";
    $("stichOn").checked = !!planner.stich;
    $("abActions").classList.toggle("hidden", planner.mode !== "ab");
    $("chainOpts").classList.toggle("hidden", planner.mode !== "chain");
    if (planner.mode === "chain") {
      const groups = {};
      allSummits().forEach((x) => (groups[x.region] = groups[x.region] || []).push(x));
      $("chainList").innerHTML = Object.keys(groups).map((g) => `<div class="chain-group"><small>${INFO.regions[g] || g}</small><div class="pass-picker">${groups[g]
        .map((x) => { const k = planner.chain.indexOf(x.id); return `<button class="chip${k >= 0 ? " on" : ""}" data-chain="${x.id}" title="${fmt(x.height)} m">${k >= 0 ? `<b>${k + 1}</b> ` : isClosed(x) ? "❄ " : "⛰ "}${escapeHtml(x.name)}</button>`; }).join("")}</div></div>`).join("");
      $("chainRound").checked = planner.chainRound;
      const n = planner.chain.length;
      $("chainInfo").textContent = n === 0 ? "Tippe die Pässe an, die du fahren willst – die App findet die beste Reihenfolge und alle Verbindungsstrecken."
        : n === 1 && !planner.points.length ? "Noch einen Pass oder einen Startort wählen." : `${n} Pässe gewählt – Reihenfolge wird automatisch optimiert.`;
    }
    const r = $("roundVal");
    if (planner.unit === "km") { r.min = 40; r.max = 400; r.step = 10; } else { r.min = 1; r.max = 8; r.step = 0.5; }
    r.value = planner.val;
    $("roundLbl").textContent = planner.unit === "km" ? `${planner.val} km` : `${fmt(planner.val, planner.val % 1 ? 1 : 0)} Std.`;
    // Punkte: immer mindestens ein leeres Feld für den nächsten Punkt
    const pts = planner.points.slice();
    const rows = planner.mode === "ziel" ? 2 : planner.mode !== "ab" ? 1 : Math.max(2, pts.length);
    let html = "";
    for (let i = 0; i < rows; i++) {
      const p = pts[i];
      const role = pointRole(i, rows);
      const lbl = role === "start" ? "A" : role === "end" ? (planner.mode === "ziel" ? "🎯" : "B") : String(i);
      html += `<div class="pt" data-i="${i}">
        <span class="dot ${p && p.pass ? "pass" : role}">${p && p.pass ? "⛰" : lbl}</span>
        <div class="field"><input type="search" autocomplete="off" data-i="${i}" placeholder="${placeholder(role)}" value="${p ? escapeHtml(p.name) : ""}">
          ${i === 0 ? `<button class="gps" data-gps="1" title="Mein Standort">◎</button>` : ""}</div>
        ${p && rows > 1 && planner.mode === "ab" ? `<button class="x" data-up="${i}" title="nach oben" ${i === 0 ? "disabled" : ""}>↑</button>` : ""}
        ${p ? `<button class="x" data-del="${i}" title="entfernen">✕</button>` : ""}
      </div>`;
    }
    $("planPoints").innerHTML = html;
    const n = planner.points.length;
    $("planHint").textContent = planner.mode === "ziel" ? (n === 0 ? "Start setzen: auf die Karte tippen, Ort suchen oder ◎." : n === 1 ? "Jetzt das Ziel setzen – z. B. Poschiavo." : "")
      : planner.mode === "chain" ? (n ? "Start gesetzt – die Tour beginnt und endet hier (optional)." : "Optional: Startort wählen. Ohne Start beginnt die Tour beim ersten Pass.")
      : planner.mode === "round"
      ? (n ? "Wähle Distanz oder Fahrzeit – die App schlägt eine kurvige Rundtour vor." : "Tippe auf die Karte oder suche deinen Startort.")
      : n === 0 ? "Tippe auf die Karte oder suche einen Ort, um den Start zu setzen."
        : n === 1 ? "Jetzt das Ziel setzen – auf die Karte tippen oder suchen." : "Weitere Klicks auf die Karte verlängern die Route.";
    renderSuggestions();
    $("passPicker").innerHTML = allSummits().map((x) => `<button class="chip" data-pass="${x.id}">${isClosed(x) ? "❄" : "⛰"} ${escapeHtml(x.name)}</button>`).join("");
  }

  /* Chips: Stichstrassen (Rundtour/Ziel) und «hin über / zurück über» (Ziel-Runde) */
  const viaChip = (kind, id, name, on, icon, title) => {
    const cl = id && isClosed(passById(id));
    return `<button class="chip${on ? " on" : ""}${cl ? " closed" : ""}" data-${kind}="${id}" title="${escapeHtml((title || "") + (cl ? " · typisch Wintersperre" : ""))}">${on ? "✓" : cl ? "❄" : icon} ${escapeHtml(name)}</button>`;
  };
  function renderViaLists() {
    const S = planner.points[0], Z = planner.mode === "ziel" ? planner.points[1] : null;
    if (S) {
      const ref = (c) => Math.min(P.dist(S.lon, S.lat, c.lon, c.lat), Z ? P.dist(Z.lon, Z.lat, c.lon, c.lat) : Infinity);
      const list = curvyEnds().map((c) => ({ c, d: ref(c) })).filter((x) => x.d < 60000 || planner.stichSel.includes(x.c.id)).sort((a, b) => a.d - b.d).slice(0, 14);
      $("stichList").innerHTML = list.length ? list.map(({ c, d }) => viaChip("stich", c.id, c.name, planner.stichSel.includes(c.id), "🌀", `${c.note} · ${fmt(d / 1000)} km Luftlinie`)).join("")
        : `<p class="hint">Keine kurvigen Stichstrassen in der Nähe.</p>`;
    }
    if (planner.mode !== "ziel") return;
    if (!S || !Z) { $("hinList").innerHTML = $("backList").innerHTML = `<p class="hint">Zuerst Start und Ziel setzen.</p>`; return; }
    const D = Math.max(1, P.dist(S.lon, S.lat, Z.lon, Z.lat));
    const det = (p) => (P.dist(S.lon, S.lat, p.lon, p.lat) + P.dist(p.lon, p.lat, Z.lon, Z.lat)) / D;
    // offene Pässe zuerst, typisch gesperrte (❄) dahinter – wählbar, falls man es trotzdem will
    const pool = allSummits().filter((p) => ((p.height || 0) >= (planner.minH || 0) && det(p) < 1.9 + 25000 / D) || planner.hin.includes(p.id) || planner.back.includes(p.id)).sort((a, b) => det(a) - det(b));
    const shut = (p) => planner.winter && isClosed(p);
    const cand = pool.filter((p) => !shut(p)).slice(0, 12).concat(pool.filter(shut).slice(0, 6));
    $("hinList").innerHTML = viaChip("hin", "", "automatisch", !planner.hin.length, "✨") + cand.map((p) => viaChip("hin", p.id, p.name, planner.hin.includes(p.id), "⛰", `${fmt(p.height)} m`)).join("");
    $("backList").innerHTML = viaChip("back", "", "automatisch", !planner.back.length, "✨") + cand.map((p) => viaChip("back", p.id, p.name, planner.back.includes(p.id), "⛰", `${fmt(p.height)} m`)).join("");
  }
  /* Welche Pässe liegen auf dem Hin- bzw. Rückweg? (für Namen der Ziel-Runde) */
  function viaNames(res, Z) {
    const c = res.coords;
    let zi = 0, zd = Infinity;
    for (let i = 0; i < c.length; i += 3) { const d = P.dist(c[i][0], c[i][1], Z.lon, Z.lat); if (d < zd) { zd = d; zi = i; } }
    const hin = [], back = [];
    for (const sm of allSummits()) {
      let bi = -1, bd = 400;
      for (let i = 0; i < c.length; i += 4) { const d = P.dist(c[i][0], c[i][1], sm.lon, sm.lat); if (d < bd) { bd = d; bi = i; } }
      if (bi >= 0) (bi < zi ? hin : back).push({ i: bi, name: sm.name.replace(/pass$/i, "").replace(/-$/, "") });
    }
    const f = (L) => L.sort((a, b) => a.i - b.i).map((x) => x.name);
    return { hin: f(hin), back: f(back) };
  }
  const viaText = (v) => (v.hin.length ? `➡️ ${v.hin.join(" · ")}` : "➡️ direkt") + "  " + (v.back.length ? `⬅️ ${v.back.join(" · ")}` : "⬅️ direkt");
  function revealResult() {
    if (!matchMedia("(max-width: 900px)").matches) return;
    document.body.classList.remove("sheet-peek");
    setTimeout(() => { const el = $("planResult"); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" }); }, 150);
  }

  function escapeHtml(s) { return String(s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c])); }

  // ---------- Ortssuche (swisstopo) ----------
  let searchT, searchSeq = 0;
  function onSearchInput(inp) {
    clearTimeout(searchT);
    const q = inp.value.trim();
    const box = inp.parentElement;
    box.querySelectorAll(".sugg").forEach((x) => x.remove());
    if (q.length < 2) return;
    searchT = setTimeout(async () => {
      const my = ++searchSeq;
      try {
        const u = `https://api3.geo.admin.ch/rest/services/api/SearchServer?type=locations&sr=4326&limit=8&searchText=${encodeURIComponent(q)}`;
        // weltweit: Photon (OpenStreetMap-Geocoder von komoot), parallel zur swisstopo-Suche
        const cam = state.viewer ? C.Cartographic.fromCartesian(state.viewer.camera.positionWC) : null;
        const pu = `https://photon.komoot.io/api/?limit=6&lang=de&q=${encodeURIComponent(q)}${cam ? `&lon=${(cam.longitude * 180 / Math.PI).toFixed(3)}&lat=${(cam.latitude * 180 / Math.PI).toFixed(3)}` : ""}`;
        const [res, world] = await Promise.all([
          fetch(u).then((r) => r.json()).then((d) => d.results || []).catch(() => []),
          fetch(pu).then((r) => r.json()).then((d) => d.features || []).catch(() => []),
        ]);
        if (my !== searchSeq) return;
        // Pässe aus der eigenen Liste zuerst
        const ql = q.toLowerCase();
        const own = allSummits().filter((x) => x.name.toLowerCase().includes(ql)).slice(0, 3)
          .map((x) => ({ name: x.name, sub: `Pass · ${fmt(x.height)} m`, lon: x.lon, lat: x.lat, pass: x.id }))
          .concat((abroad || []).filter((x) => x[0].toLowerCase().startsWith(ql)).slice(0, 3).map((x) => ({ name: x[0], sub: "Ort (Ausland)", lon: x[1], lat: x[2] })));
        const items = own.concat(res.map((x) => {
          const lbl = x.attrs.label.replace(/<[^>]+>/g, "");
          const typ = (x.attrs.label.match(/<i>([^<]+)<\/i>/) || [])[1] || "";
          return { name: lbl.replace(typ, "").trim(), sub: typ, lon: x.attrs.lon, lat: x.attrs.lat };
        }).slice(0, 5)).concat(world.filter((f) => f.properties && f.properties.name && f.properties.countrycode !== "CH").map((f) => {
          const pr = f.properties;
          const sub = [pr.osm_value === "city" || pr.osm_value === "town" || pr.osm_value === "village" ? "Ort" : pr.osm_value === "mountain_pass" ? "Pass" : "", pr.city && pr.city !== pr.name ? pr.city : "", pr.state, pr.country].filter(Boolean).join(" · ");
          return { name: pr.name + (pr.street && pr.housenumber ? ` (${pr.street} ${pr.housenumber})` : ""), sub, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] };
        })).slice(0, 8);
        const sg = document.createElement("div");
        sg.className = "sugg";
        sg.innerHTML = items.map((it, k) => `<button data-k="${k}">${escapeHtml(it.name)} <small>${escapeHtml(it.sub)}</small></button>`).join("") || `<button disabled>Nichts gefunden</button>`;
        sg.onclick = (e) => {
          const b = e.target.closest("[data-k]");
          if (!b) return;
          const it = items[+b.dataset.k];
          actions.setPoint(+inp.dataset.i, { lon: it.lon, lat: it.lat, name: it.name, pass: it.pass });
          state.viewer.camera.flyTo({ destination: C.Cartesian3.fromDegrees(it.lon, it.lat - 0.12, 16000), orientation: { heading: 0, pitch: C.Math.toRadians(-45), roll: 0 }, duration: 1.2 });
        };
        box.querySelectorAll(".sugg").forEach((x) => x.remove());
        box.appendChild(sg);
      } catch (e) { console.warn("Suche nicht erreichbar", e); }
    }, 220);
  }

  function useGps(i) {
    if (!navigator.geolocation) return toast("Standort ist auf diesem Gerät nicht verfügbar.");
    navigator.geolocation.getCurrentPosition((pos) => {
      actions.setPoint(i, { lon: pos.coords.longitude, lat: pos.coords.latitude, name: "Mein Standort" });
    }, () => toast("Standort konnte nicht ermittelt werden."), { enableHighAccuracy: true, timeout: 10000 });
  }

  // ---------- Rundtour-Vorschläge: Start setzen → passende Runden ----------
  const SUGGEST = [
    { key: "kurz", icon: "⏱", label: "Kurze Runde", h: 1.5 },
    { key: "halb", icon: "🌄", label: "Halbtag", h: 3 },
    { key: "tag", icon: "🏔", label: "Tagestour", h: 5 },
    { key: "paesse", icon: "⛰", label: "Pässe-Jagd", h: 4, passes: true },
    { key: "stich", icon: "🌀", label: "Kurven-Stich", h: 3, stich: true },
  ];
  // Einstellungen für Rundtouren (bleiben gespeichert)
  const PREF_KEY = "passfahrt.prefs.v1";
  try { Object.assign(planner, { dir: null, onlyCH: false, pause: false, sugH: 2, stich: false, winter: true, minH: 0, loud: false, gravel: "avoid" }, JSON.parse(localStorage.getItem(PREF_KEY)) || {}); } catch (e) { /* egal */ }
  planner.backAt = ""; // «Zurück um» gilt nur für heute – nicht speichern
  const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify({ dir: planner.dir, onlyCH: planner.onlyCH, pause: planner.pause, sugH: planner.sugH, stich: planner.stich, winter: planner.winter, minH: planner.minH, loud: planner.loud, gravel: planner.gravel })); } catch (e) { /* egal */ } };
  const GRAVEL = { avoid: 3, never: 1e4, ok: 1 }; // Schotter: meiden / nur Asphalt / erlaubt (Adventure)
  /* «Zurück um 17:00» → verfügbare Stunden ab jetzt (inkl. Pause), auf ¼ h gerundet */
  function hoursUntil(hhmm) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || "");
    if (!m) return null;
    const now = window.PF_NOW ? new Date(window.PF_NOW) : new Date();
    const t = new Date(now); t.setHours(+m[1], +m[2], 0, 0);
    const h = (t - now) / 3600000;
    return h < 0.5 ? null : Math.min(10, Math.round(h * 4) / 4);
  }
  const applyBackAt = () => {
    if (!planner.backAt || planner.mode !== "round") return;
    const h = hoursUntil(planner.backAt);
    if (h) { planner.unit = "h"; planner.val = h; }
  };
  const DIRS = { 0: "Norden", 45: "Nordosten", 90: "Osten", 135: "Südosten", 180: "Süden", 225: "Südwesten", 270: "Westen", 315: "Nordwesten" };
  /* Pause: ab 1¼ h Fahrt 15 min, ab 2½ h 30 min – in der Gesamtzeit eingerechnet */
  const pauseMin = (h) => (!planner.pause || h < 1.25 ? 0 : h >= 2.5 ? 30 : 15);
  const driveH = (h) => Math.max(0.5, h - pauseMin(h) / 60);
  planner.sugCache = new Map();
  planner.sugPending = new Set();
  let suggestSeq = 0;

  function nearbyClassics(p) {
    const out = [];
    for (const r of state.routes) {
      if (!r.tour) continue;
      let bd = Infinity, bi = 0;
      for (let i = 0; i < r.coords.length; i += 20) {
        const d = P.dist(p.lon, p.lat, r.coords[i][0], r.coords[i][1]);
        if (d < bd) { bd = d; bi = i; }
      }
      if (bd < 20000) out.push({ r, d: bd, at: r.waypoints.reduce((a, w) => (Math.abs(w.km * 1000 - r.m.s[bi]) < Math.abs(a.km * 1000 - r.m.s[bi]) ? w : a), r.waypoints[0]) });
    }
    return out.sort((a, b) => a.d - b.d).slice(0, 3);
  }
  function sugItems() {
    // weltweit: keine Bündner Stichstrassen-Liste → «Kurven-Stich» entfällt
    return SUGGEST.filter((x) => !(state.world && x.stich)).concat([{ key: "eigen", icon: "⏲", label: "Eigene Dauer", h: planner.sugH }]);
  }
  const sugBase = (start) => `${start.lon.toFixed(4)},${start.lat.toFixed(4)}|${planner.profile}|${planner.dir == null ? "-" : planner.dir}|${planner.onlyCH ? 1 : 0}|${planner.winter ? 1 : 0}|${planner.minH || 0}|${planner.loud ? 1 : 0}|${planner.gravel}`;
  const sugKeyOf = (base, it) => `${base}|${it.passes ? 1 : it.stich ? 2 : 0}|${driveH(it.h)}`;

  function renderSuggestions() {
    const el = $("roundSuggest");
    const start = planner.points[0];
    if (planner.mode !== "round" || !start) { el.innerHTML = ""; planner.suggest = null; drawNear(); return; }
    const base = sugBase(start);
    const items = sugItems().map((x) => {
      const k = sugKeyOf(base, x);
      const c = planner.sugCache.get(k);
      return Object.assign({}, x, { ck: k, dh: driveH(x.h), pm: pauseMin(x.h) }, c || { state: "busy" });
    });
    if (!planner.suggest || planner.suggest.start !== start) planner.suggestKey = null;
    planner.suggest = { start, items, classics: nearbyClassics(start) };
    const missing = items.filter((x) => x.state === "busy" && !planner.sugPending.has(x.ck));
    if (missing.length) {
      // Berechnung im Web Worker (js/suggest-worker.js) – die Oberfläche bleibt bedienbar
      if (!state.sugWorker) {
        state.sugWorker = new Worker("js/suggest-worker.js");
        state.sugWorker.onmessage = (e) => {
          const m = e.data;
          planner.sugPending.delete(m.key);
          const res = m.variants && m.variants[0];
          planner.sugCache.set(m.key, { state: m.state, variants: m.variants, res, km: m.km, time: m.time, curves: m.curves,
            passNames: res && res.passes ? res.passes.map(passLabel) : [] });
          if (planner.sugCache.size > 80) planner.sugCache.delete(planner.sugCache.keys().next().value);
          renderSuggestions();
        };
      }
      // noch offene Aufträge des alten Starts werden im Worker abgebrochen → hier neu einreihen
      const todo = items.filter((x) => x.state === "busy");
      planner.sugPending = new Set(todo.map((x) => x.ck));
      const sid = ++suggestSeq;
      const wasWorld = !!state.world;
      netFor([start]).then(() => {
        if (sid !== suggestSeq) return;
        if (!!state.world !== wasWorld) { planner.sugPending = new Set(); planner.suggest = null; return renderSuggestions(); }
        const w = state.world;
        let netMsg = null;
        if (w && state.sugWorkerNet !== w.key) { netMsg = { key: w.key, data: w.data }; state.sugWorkerNet = w.key; }
        state.sugWorker.postMessage({
        id: sid, start: { lon: start.lon, lat: start.lat }, profile: planner.profile, net: netMsg, gravel: GRAVEL[planner.gravel] || 3, netKey: w ? w.key : null,
        dir: planner.dir, onlyCH: planner.onlyCH,
        items: todo.map((x) => ({ key: x.ck, h: x.dh, passes: !!x.passes, stich: !!x.stich })),
        summits: routeSummits().map(({ id, lon, lat }) => ({ id, lon, lat })),
        closed: (planner.winter ? closedSummits() : []).concat(planner.loud ? noisySummits() : []).map((x) => [x.lon, x.lat]),
        ends: (w ? [] : curvyEnds()).map(({ id, lon, lat }) => ({ id, lon, lat })),
        veh: { cruise: VEH[state.vehicle].cruise, aLat: VEH[state.vehicle].aLat },
        });
      }).catch(() => {
        if (sid !== suggestSeq) return;
        todo.forEach((x) => { planner.sugPending.delete(x.ck); planner.sugCache.set(x.ck, { state: "none", offline: true }); });
        renderSuggestions();
      });
    }
    if (planner.pause) ensurePois().then(drawSuggestions);
    drawSuggestions();
  }

  function sugPause(it) {
    if (!it.pm || !it.res || !pois) return null;
    if (it.pauseFor !== it.res) {
      const c = planner.sugCache.get(it.ck);
      if (c && c.pauseFor === it.res) Object.assign(it, { pauseInfo: c.pauseInfo, pauseFor: c.pauseFor });
      else {
        it.pauseInfo = findPause(P.resample(it.res.coords, 12)); it.pauseFor = it.res;
        if (c) Object.assign(c, { pauseInfo: it.pauseInfo, pauseFor: it.res });
      }
    }
    return it.pauseInfo;
  }
  function sugLine(it) {
    if (it.state === "busy") return "wird berechnet …";
    if (it.state === "none" && it.offline) return "Strassendaten nicht erreichbar – später nochmals";
    if (it.state === "none") return planner.onlyCH ? "keine Runde ohne Grenzübertritt" : "keine passende Runde";
    return `${fmt(it.km)} km · ${fmtTime(it.time)}${it.pm ? ` + ${it.pm}′ ☕` : ""} · ${fmt(it.curves, 1)} Kurven/km`;
  }
  function sugButton(it, active) {
    const pz = sugPause(it);
    return `<button class="sug${active === it.key ? " on" : ""}" data-sug="${it.key}" ${it.state !== "ok" ? "disabled" : ""}>
        <span class="ic">${it.icon}</span><b>${it.label}${it.key === "eigen" ? ` · ${fmtH(it.h)}` : ""}</b>
        <small>${sugLine(it)}</small>
        ${it.passNames && it.passNames.length ? `<small class="pn">${it.stich ? "🌀" : "⛰"} ${escapeHtml(it.passNames.join(" · "))}</small>` : ""}
        ${pz ? `<small class="pz">☕ ${escapeHtml(pz.name)}</small>` : ""}
      </button>`;
  }
  const fmtH = (h) => (h % 1 ? `${Math.floor(h)} h ${String(Math.round((h % 1) * 60)).padStart(2, "0")}` : `${h} h`);

  function drawSuggestions() {
    const sg = planner.suggest;
    if (!sg) return drawNear();
    const active = planner.suggestKey;
    const opts = [planner.dir != null ? `Richtung ${DIRS[planner.dir]}` : "", planner.onlyCH ? "ohne Grenzübertritt" : "", planner.pause ? "mit Pause" : ""].filter(Boolean).join(" · ");
    $("roundSuggest").innerHTML = `<h3 class="sub-h">Vorschläge ab ${escapeHtml(sg.start.name)}</h3>
      ${opts ? `<p class="hint sug-opts">${opts}</p>` : ""}
      <div class="suggest">${sg.items.filter((x) => x.key !== "eigen").map((it) => sugButton(it, active)).join("")}</div>
      <div class="stepper"><span>⏲ Eigene Dauer${planner.pause ? " inkl. Pause" : ""}</span>
        <button data-step="-0.25" aria-label="kürzer" ${planner.sugH <= 0.75 ? "disabled" : ""}>−</button><b>${fmtH(planner.sugH)}</b><button data-step="0.25" aria-label="länger" ${planner.sugH >= 10 ? "disabled" : ""}>+</button></div>
      <div class="suggest one">${sugButton(sg.items.find((x) => x.key === "eigen"), active)}</div>
      ${sg.classics.length ? `<h3 class="sub-h">Klassiker in der Nähe</h3><div class="suggest">${sg.classics.map((c) => `<button class="sug classic" data-classic="${c.r.id}">
        <span class="ic">⭐</span><b>${escapeHtml(c.r.name)}</b><small>${fmt(c.r.m.lengthKm)} km · ${c.r.m.hairpins} Kehren · ${c.d < 1500 ? "startet hier" : `Einstieg ${escapeHtml(c.at.name)}, ${fmt(c.d / 1000, 0)} km entfernt`}</small></button>`).join("")}</div>` : ""}`;
    drawNear();
  }
  function pickSuggestion(key) {
    const it = planner.suggest && planner.suggest.items.find((x) => x.key === key);
    if (!it || !it.res) return;
    clearTimeout(recompT);
    planner.needRecompute = false;
    planner.suggestKey = key;
    planner.unit = "h"; planner.val = it.h; planner.passCollect = !!it.passes;
    $("passCollect").checked = planner.passCollect;
    if (it.stich !== undefined && !!it.stich !== !!planner.stich && it.key !== "eigen") { planner.stich = !!it.stich; savePrefs(); }
    planner.variants = it.variants; planner.variantIdx = 0;
    planner.seq++;
    renderPlanner();
    useResult(it.res);
    drawSuggestions();
    setTimeout(fitPlan, 300);
    revealResult();
  }
  function setSugH(h) {
    planner.sugH = Math.max(0.75, Math.min(10, Math.round(h * 4) / 4));
    savePrefs();
    planner.suggestKey = planner.suggestKey === "eigen" ? null : planner.suggestKey;
    clearTimeout(state.sugHT);
    drawSuggestions();
    state.sugHT = setTimeout(renderSuggestions, 400); // erst rechnen, wenn nicht mehr getippt wird
  }
  function setRoundOpt(k, v) {
    planner[k] = v;
    savePrefs();
    planner.suggestKey = null;
    renderPlanner();
    if ((planner.mode === "round" || planner.mode === "ziel") && planner.points.length) recompute();
  }

  // ---------- Pausenorte (Overture places, tools/build_pois.py) ----------
  let pois = null, poiGrid = null, poiPromise = null;
  const POI_CELL = 0.01;
  const POI_CAT = ["Restaurant", "Café", "Gasthaus / Hütte", "Bar / Biergarten", "Glace"];
  function ensurePois() {
    if (!poiPromise) {
      pois = []; poiGrid = new Map();
      poiPromise = fetch("data/pois.json").then((r) => r.json()).then((d) => addPois(d.p, allSummits())).catch(() => {});
    }
    // weltweit: Pausenorte rund um den Start aus OpenStreetMap nachladen (einmal je Gebiet)
    const w = state.world;
    if (w) {
      if (!w.poisP) w.poisP = poiPromise.then(() => window.PFOsm.fetchRegion(w, { kind: "pois", maxAge: offlineFor(w.key) ? Infinity : undefined })).then((d) => addPois(d.p, w.passes)).catch(() => { w.poisP = null; });
      return w.poisP;
    }
    return poiPromise;
  }
  function addPois(list, sm) {
    for (const [x, y, c, n] of list) {
      const lon = x / 1e5, lat = y / 1e5;
      const pass = sm.find((q) => P.dist(lon, lat, q.lon, q.lat) < 1500);
      const k = Math.floor(lon / POI_CELL) + ":" + Math.floor(lat / POI_CELL);
      if ((poiGrid.get(k) || []).some((i) => pois[i].name === n && P.dist(lon, lat, pois[i].lon, pois[i].lat) < 50)) continue; // doppelt
      if (!poiGrid.has(k)) poiGrid.set(k, []);
      poiGrid.get(k).push(pois.length);
      pois.push({ lon, lat, c, name: n, pass: pass ? pass.name : null });
    }
  }
  /* Bester Pausenort an der Route: etwa zur Halbzeit, Passhöhen und Hospize bevorzugt */
  function findPause(coords) {
    if (!pois || coords.length < 2) return null;
    const s = [0];
    for (let i = 1; i < coords.length; i++) s.push(s[i - 1] + P.dist(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]));
    const L = s[s.length - 1];
    const best = new Map();
    for (let i = 0; i < coords.length; i += 8) {
      const f = s[i] / L;
      if (f < 0.28 || f > 0.75) continue;
      const [lon, lat] = coords[i];
      const gx = Math.floor(lon / POI_CELL), gy = Math.floor(lat / POI_CELL);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const pi of poiGrid.get(gx + dx + ":" + (gy + dy)) || []) {
          const p = pois[pi];
          const d = P.dist(lon, lat, p.lon, p.lat);
          if (d > 220) continue;
          let sc = [3, 3, 2.5, 1, 1.5][p.c] - Math.abs(f - 0.5) * 7 - d / 120;
          if (p.pass) sc += 4;
          if (/hospiz|ospizio|passhöhe|passo |pass[ -]?hotel|bergrestaurant|alp/i.test(p.name)) sc += 2;
          const o = best.get(pi);
          if (!o || sc > o.sc) best.set(pi, { sc, s: s[i], d, f });
        }
      }
    }
    let top = null;
    best.forEach((v, pi) => { if (!top || v.sc > top.sc) top = Object.assign({ pi }, v); });
    if (!top) return null;
    const p = pois[top.pi];
    return { name: p.name, cat: POI_CAT[p.c], pass: p.pass, lon: p.lon, lat: p.lat, km: top.s / 1000, frac: top.f, off: top.d };
  }

  // ---------- Entdecken: Runden ab meinem Standort ----------
  function placeName(lon, lat) {
    const z = state.zones ? state.zones.at(lon, lat) : -1;
    return z >= 0 && state.zones.zones[z].name ? state.zones.zones[z].name : null;
  }
  function locateForExplore(silent) {
    if (!navigator.geolocation) return !silent && toast("Standort wird von diesem Gerät nicht unterstützt.");
    state.nearBusy = true; drawNear();
    navigator.geolocation.getCurrentPosition((pos) => {
      state.nearBusy = false;
      const lon = pos.coords.longitude, lat = pos.coords.latitude;
      const town = placeName(lon, lat);
      const p = { lon, lat, name: town ? `Mein Standort (${town})` : "Mein Standort", town, gps: true };
      state.nearStart = p;
      // Planer nur übernehmen, wenn dort noch nichts Eigenes geplant ist
      if (!planner.points.length || planner.points[0].gps) {
        planner.mode = "round";
        planner.points = [p];
        planner.result = null;
        planner.needRecompute = true;
        renderPlanner();
      } else drawNear();
    }, () => { state.nearBusy = false; drawNear(); if (!silent) toast("Standort konnte nicht ermittelt werden."); }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 });
  }
  function drawNear() {
    const el = $("nearSuggest");
    if (!el) return;
    const sg = planner.suggest;
    const own = sg && state.nearStart && sg.start === state.nearStart;
    if (!own) {
      el.innerHTML = state.nearBusy ? `<p class="hint">📍 Standort wird ermittelt …</p>`
        : `<button class="near-btn" id="nearLocate">📍 Runden ab meinem Standort zeigen</button>`;
      return;
    }
    const best = sg.items.filter((x) => ["kurz", "halb", "tag"].includes(x.key));
    const cl = sg.classics[0];
    el.innerHTML = `<h3 class="sub-h">Runden ab deinem Standort${sg.start.town ? ` (${escapeHtml(sg.start.town)})` : ""}</h3>
      <div class="suggest">${best.map((it) => sugButton(it, null).replace("data-sug=", "data-near=")).join("")}
      ${cl ? `<button class="sug classic" data-classic="${cl.r.id}"><span class="ic">⭐</span><b>${escapeHtml(cl.r.name)}</b><small>Klassiker · ${fmt(cl.r.m.lengthKm)} km · ${cl.d < 1500 ? "startet hier" : `${fmt(cl.d / 1000, 0)} km entfernt`}</small></button>` : ""}</div>`;
  }

  // ---------- Berechnung ----------
  let recompT;
  function recompute(debounced) {
    clearTimeout(recompT);
    recompT = setTimeout(doRecompute, debounced ? 350 : 30);
  }
  async function doRecompute() {
    const seq = ++planner.seq;
    drawPlanEntities();
    const pts = planner.points;
    const ready = planner.mode === "round" ? pts.length >= 1 : planner.mode === "ziel" ? pts.length >= 2 : planner.mode === "chain" ? planner.chain.length + pts.length >= 2 : pts.length >= 2;
    if (!ready) { planner.result = null; renderResult(); return; }
    $("planResult").innerHTML = `<div class="result"><div class="busy">Route wird berechnet …</div></div>`;
    const routePts = planner.mode === "chain" ? pts.concat(planner.chain.map(passById).filter(Boolean)) : pts;
    let net;
    try {
      if (routePts.length && !state.region && !insideBase(await ensureNetwork(), routePts)) {
        $("planResult").innerHTML = `<div class="result"><div class="busy">🌍 Strassen rund um ${escapeHtml(pts[0].name || "den Start")} werden aus OpenStreetMap geladen … (beim ersten Mal 10–60 s)</div></div>`;
      }
      net = routePts.length ? await netFor(routePts) : await ensureNetwork();
    } catch (e) {
      if (seq !== planner.seq) return;
      planner.result = null;
      $("planResult").innerHTML = `<div class="result"><div class="note">${e.message === "far" ? "Die Punkte liegen zu weit auseinander für Live-Strassendaten (max. ca. 300 km) – Zwischenziele näher setzen oder in Etappen planen." : "Die Strassendaten aus OpenStreetMap konnten nicht geladen werden (Server ausgelastet oder offline). Bitte in einer Minute nochmals versuchen."}</div></div>`;
      return;
    }
    if (seq !== planner.seq) return;
    applyClosed(net);
    net.gravelCost = GRAVEL[planner.gravel] || 3;
    let res;
    const normPts = (seq) => seq.map((p) => ({ lon: p.lon, lat: p.lat, name: p.name || passLabel(p.id), pass: p.pass || (p.id && passById(p.id) ? p.id : undefined) }));
    const sel = (ids) => ids.map(passById).filter(Boolean);
    if (planner.mode === "round" && planner.stichSel.length) {
      // gewählte Stichstrassen: Start → Arosa → Tschiertschen → Brambrüesch … → Start (je hoch und wieder runter)
      const order = P.orderPasses(pts[0], sel(planner.stichSel), true);
      const seqPts = [pts[0]].concat(order, [pts[0]]);
      res = net.route(seqPts.map((p) => [p.lon, p.lat]), planner.profile, { avoidRepeat: true, repeatFactor: 4, onlyCH: planner.onlyCH });
      if (res) { res.passes = order.map((x) => x.id); res.chainPts = normPts(seqPts); res.stichTour = true; res.repeat = P.repeatShare(res.coords); }
      planner.variants = res ? [res] : []; planner.variantIdx = 0;
    } else if (planner.mode === "ziel") {
      // Ziel-Runde: hin und zurück auf verschiedenen Wegen, optional über gewählte Pässe und Stichstrassen
      const v = net.targetLoop(pts[0], pts[1], planner.profile, { hin: sel(planner.hin), back: sel(planner.back), stich: sel(planner.stichSel),
        passes: routeSummits(), onlyCH: planner.onlyCH, maxEval: 10 });
      v.forEach((r) => (r.chainPts = normPts(r.chainPts)));
      planner.variants = P.pickDistinct(v, 3); planner.variantIdx = 0;
      res = planner.variants[0];
    } else if (planner.mode === "round") {
      applyBackAt();
      const hDrive = planner.unit === "h" ? driveH(planner.val) : 0; // Fahrzeit ohne Pause
      let km = planner.unit === "km" ? planner.val : hDrive * 48; // Startwert ≈ 48 km/h Schnitt
      const summits = routeSummits();
      const ro = { bearing: planner.dir == null ? null : (planner.dir * Math.PI) / 180, onlyCH: planner.onlyCH };
      const gen = (k) => {
        if (planner.stich) {
          // kurvige Ziele, auch Sackgassen (hoch und runter) – optional zusammen mit Pässen
          const targets = curvyEnds().concat(planner.passCollect ? summits : []);
          const v = net.passTour(pts[0].lon, pts[0].lat, k, planner.profile, targets, Object.assign({ maxEval: 24, repeatW: 250 }, ro));
          if (v.length) return v;
        }
        if (planner.passCollect) {
          // Pässe sammeln: möglichst viele Passhöhen, Verbindungen kurvig, nie zweimal dieselbe Strasse
          const v = net.passTour(pts[0].lon, pts[0].lat, k, planner.profile, summits, Object.assign({ maxEval: 30 }, ro));
          if (v.length) return v;
        }
        return net.roundTrip(pts[0].lon, pts[0].lat, k, planner.profile, Object.assign({ seed: Math.round(pts[0].lon * 1e4 + pts[0].lat * 1e3) }, ro));
      };
      planner.variants = gen(km);
      if (planner.unit === "h" && planner.variants.length) {
        // Fahrzeit-Ziel: mit tatsächlicher Fahrzeit (inkl. 50 innerorts) nachjustieren
        const T = hDrive * 3600;
        let best = { v: planner.variants, t: estimateTime(planner.variants[0]) };
        for (let k = 0; k < 3 && Math.abs(1 - T / best.t) > 0.12; k++) {
          km *= Math.max(0.6, Math.min(1.6, T / best.t));
          const v = gen(km);
          if (!v.length) break;
          const t = estimateTime(v[0]);
          if (Math.abs(t - T) < Math.abs(best.t - T)) best = { v, t };
          else break;
        }
        planner.variants = best.v;
      }
      planner.variants = P.pickDistinct(planner.variants, 3); // drei deutlich verschiedene Strecken
      planner.variantIdx = 0;
      res = planner.variants[0];
    } else if (planner.mode === "chain") {
      // Pässe verbinden: beste Reihenfolge, dann alle Verbindungen ohne doppelte Strassen
      const start = pts[0] || null;
      const order = P.orderPasses(start, planner.chain.map(passById).filter(Boolean), planner.chainRound);
      const seqPts = (start ? [start] : []).concat(order, start && planner.chainRound ? [start] : []);
      res = net.route(seqPts.map((p) => [p.lon, p.lat]), planner.profile, { avoidRepeat: true, repeatFactor: 4 });
      if (res) { res.passes = order.map((x) => x.id); res.chainPts = seqPts.map((p) => ({ lon: p.lon, lat: p.lat, name: p.name, pass: p.id || p.pass })); }
      planner.variants = [];
    } else {
      res = net.route(pts.map((p) => [p.lon, p.lat]), planner.profile, { avoidRepeat: pts.some((p) => p.pass), repeatFactor: 4 });
      planner.variants = [];
    }
    if (seq !== planner.seq) return;
    if (!res) {
      planner.result = null;
      $("planResult").innerHTML = `<div class="result"><div class="note">${planner.mode === "round" && planner.onlyCH ? "Keine Rundtour ohne Grenzübertritt gefunden – Option «Ohne Grenzübertritt» ausschalten oder eine andere Richtung wählen." : "Keine Verbindung gefunden. Liegen alle Punkte im Kartengebiet (Graubünden und Umgebung) an einer befahrbaren Strasse?"}</div></div>`;
      return;
    }
    useResult(res);
    if (planner.reveal) { planner.reveal = false; if (planner.mode === "ziel" || planner.stichSel.length) revealResult(); }
  }

  function estimateTime(r) {
    const c = P.resample(r.coords, 12).map((p) => [p[0], p[1], 0]);
    const m = M.analyze(c);
    return speedProf(c, m, VEH[state.vehicle]).total;
  }

  /* Ergebnis übernehmen: zuerst sofort in 2D, dann Höhen aus dem Gelände nachladen */
  async function useResult(res) {
    const seq = planner.seq;
    const coords = P.resample(res.coords, 12).map((p) => [p[0], p[1], 0]);
    const m = M.analyze(coords);
    const pp = res.chainPts && res.chainPts.length ? res.chainPts : planner.points;
    const r = {
      id: "plan", name: planner.mode === "ziel" ? `Ziel-Runde ${pp[0].name} ⇄ ${planner.points[1].name}`
        : res.stichTour ? `Stich-Tour ab ${pp[0].name}: ${res.passes.map(passLabel).join(" · ")}`
        : planner.mode === "chain" && res.passes ? `Pässe: ${res.passes.map(passLabel).join(" · ")}` : planner.mode === "round" ? (res.passes && res.passes.length ? `${res.passes.some((id) => curvyEnds().some((c) => c.id === id)) ? "Kurventour" : "Pässe-Tour"} ab ${pp[0].name}: ${res.passes.map(passLabel).join(" · ")}` : `Rundtour ab ${pp[0].name}`) : `${pp[0].name} → ${pp[pp.length - 1].name}`,
      from: pp[0].name, to: pp[pp.length - 1].name, desc: "",
      coords, m, heights: false, raw: res, repeat: res.repeat != null ? res.repeat : P.repeatShare(res.coords),
      info: { region: "PLAN", pass: "", height: 0, winter: "", notes: [] }, region: "PLAN",
      waypoints: [], world: state.world,
    };
    r.time = { moto: speedProf(coords, m, VEH.moto).total, cabrio: speedProf(coords, m, VEH.cabrio).total };
    if (planner.mode === "ziel") { res._via = res._via || viaNames(res, planner.points[1]); r.viaText = viaText(res._via); }
    if (planner.pause && (planner.mode === "round" || planner.mode === "ziel")) {
      await ensurePois();
      if (seq !== planner.seq) return;
      r.pause = findPause(coords);
      if (r.pause) r.pause.min = Math.max(15, pauseMin(planner.unit === "h" ? planner.val : r.time[state.vehicle] / 3600 + 0.5));
    }
    planner.result = r;
    state.byId.plan = r;
    drawPlanEntities();
    renderResult();
    setUrl({ p: P.encodePlan({ profile: planner.profile, mode: planner.mode === "round" && !res.chainPts ? "round" : "ab", km: planner.unit === "km" ? planner.val : Math.round(planner.val * 48), points: pp }) });
    // Höhen
    try {
      const withH = await sampleHeights(coords);
      if (seq !== planner.seq || planner.result !== r) return;
      const fixed = P.fixStructures(withH);
      r.coords = fixed.coords;
      r.structures = fixed.structures;
      r.m = M.analyze(r.coords);
      r.time = { moto: speedProf(r.coords, r.m, VEH.moto).total, cabrio: speedProf(r.coords, r.m, VEH.cabrio).total };
      r.heights = true;
      r.info.height = Math.round(r.m.maxH);
      if (r.pause) { const pz = findPause(r.coords); if (pz) r.pause = Object.assign(pz, { min: r.pause.min }); }
      r.waypoints = planWaypoints(r);
      renderResult();
      if (planner.navAfter) { planner.navAfter = false; startDrive([{ id: "plan", rev: false }], "nav", 0, true); }
    } catch (e) {
      console.warn("Höhen nicht verfügbar", e);
    }
  }

  function planWaypoints(r) {
    const s = r.m.s;
    const out = [];
    const near = (lon, lat) => {
      let bi = 0, bd = Infinity;
      for (let i = 0; i < r.coords.length; i += 2) {
        const d = M.segDist(r.coords[i], [lon, lat]);
        if (d < bd) { bd = d; bi = i; }
      }
      return bi;
    };
    const loopMode = planner.mode === "round" || planner.mode === "ziel";
    const pts = planner.mode === "round" ? [planner.points[0]] : planner.mode === "ziel" ? planner.points.slice(0, 2) : planner.points;
    pts.forEach((p) => { const i = near(p.lon, p.lat); out.push({ name: p.name, km: s[i] / 1000, lon: r.coords[i][0], lat: r.coords[i][1], h: r.coords[i][2] }); });
    if (loopMode) {
      const L = s[s.length - 1];
      out.push({ name: planner.points[0].name, km: L / 1000, lon: r.coords[r.coords.length - 1][0], lat: r.coords[r.coords.length - 1][1], h: r.coords[r.coords.length - 1][2] });
    }
    if (r.pause) out.push({ name: `☕ Pause: ${r.pause.name}`, km: r.pause.km, lon: r.pause.lon, lat: r.pause.lat, h: 0 });
    // höchster Punkt
    const top = r.m.summitIndex;
    out.push({ name: `Höchster Punkt ${fmt(r.m.maxH)} m`, km: s[top] / 1000, lon: r.coords[top][0], lat: r.coords[top][1], h: r.coords[top][2] });
    return out.sort((a, b) => a.km - b.km);
  }

  /* Höhen aus dem swisstopo-Geländemodell (Level 14: genug fürs Profil, lädt schnell) */
  async function worldHeights(coords) {
    const step = Math.max(1, Math.round(coords.length / 1500));
    const idx = [];
    for (let i = 0; i < coords.length; i += step) idx.push(i);
    if (idx[idx.length - 1] !== coords.length - 1) idx.push(coords.length - 1);
    const hs = await window.PFWorld.sample(idx.map((i) => coords[i]), 12);
    const out = coords.map((c) => [c[0], c[1], 0]);
    for (let k = 0; k < idx.length - 1; k++) {
      const a = idx[k], b = idx[k + 1];
      for (let i = a; i <= b; i++) out[i][2] = hs[k] + ((hs[k + 1] - hs[k]) * (i - a)) / Math.max(1, b - a);
    }
    return out;
  }
  async function sampleHeights(coords) {
    if (state.world) return worldHeights(coords);
    try {
      const out = await swissHeights(coords);
      if (out.every((c) => Number.isFinite(c[2]))) return out;
    } catch (e) { /* ausserhalb des swisstopo-Geländes */ }
    return worldHeights(coords);
  }
  async function swissHeights(coords) {
    const tp = await state.terrainPromise;
    const step = Math.max(1, Math.round(coords.length / 1500));
    const idx = [];
    for (let i = 0; i < coords.length; i += step) idx.push(i);
    if (idx[idx.length - 1] !== coords.length - 1) idx.push(coords.length - 1);
    const cartos = idx.map((i) => C.Cartographic.fromDegrees(coords[i][0], coords[i][1]));
    await C.sampleTerrain(tp, 14, cartos);
    const hs = cartos.map((c) => c.height - state.offset);
    const out = coords.map((c) => [c[0], c[1], 0]);
    for (let k = 0; k < idx.length - 1; k++) {
      const a = idx[k], b = idx[k + 1];
      for (let i = a; i <= b; i++) out[i][2] = hs[k] + ((hs[k + 1] - hs[k]) * (i - a)) / Math.max(1, b - a);
    }
    return out;
  }

  /* Drei Strecken zur Auswahl (Rundtour) – wie «Round-Trip Routing» */
  const VAR_COL = ["#ff6b1a", "#4aa8ff", "#3fcf8e"];
  function variantChips() {
    const vs = planner.variants;
    if ((planner.mode !== "round" && planner.mode !== "ziel") || !vs || vs.length < 2) return "";
    return `<div class="variants"><small>${vs.length} Strecken zur Auswahl – antippen zum Wechseln</small><div class="var-row">${vs.map((v, i) => {
      if (v._t == null) v._t = estimateTime(v);
      if (planner.mode === "ziel" && !v._via) v._via = viaNames(v, planner.points[1]);
      const names = planner.mode === "ziel" ? viaText(v._via) : v.passes && v.passes.length ? v.passes.map(passLabel).join(" · ") : "";
      return `<button class="var${i === planner.variantIdx ? " on" : ""}" data-var="${i}" style="--vc:${VAR_COL[i % 3]}">
        <b>${"ABC"[i] || i + 1}</b><span>${fmt(v.lengthKm)} km</span><span>${fmtTime(v._t)}</span><small>${fmt(v.curvPerKm)} °/km</small>${names ? `<em>${escapeHtml(names)}</em>` : ""}</button>`;
    }).join("")}</div></div>`;
  }

  function renderResult() {
    const r = planner.result;
    const el = $("planResult");
    if (!r) {
      el.innerHTML = planner.points.length ? "" : `<div class="empty"><span class="big">🗺</span>Plane deine eigene Tour auf allen Strassen Graubündens und über die Pässe rundum –<br>kurvig, schnell oder als Rundtour. Verbindungsstrecken zwischen den Pässen berechnet die App automatisch.</div>`;
      return;
    }
    const m = r.m;
    const badges = r.heights ? badgeHtml(r) : "";
    el.innerHTML = `<div class="result">
      ${variantChips()}
      <h3>${escapeHtml(r.name)}</h3>
      ${r.viaText ? `<div class="via-line">${escapeHtml(r.viaText)}</div>` : ""}
      <div class="ft">${PF_PROFILE_LABEL()} · ${r.heights ? m.verdict : "Höhenprofil wird geladen …"}</div>
      <div class="badges">${badges}</div>
      <div class="stats">
        <div><b>${fmt(m.lengthKm, 0)}</b>km</div>
        <div><b>${fmtTime(r.time[state.vehicle])}</b>Fahrzeit</div>
        <div><b>${m.hairpins}</b>Kehren</div>
        <div><b>${fmt(m.curvesPerKm, 1)}</b>Kurven/km</div>
        <div><b>${r.heights ? fmt(m.climb) : "…"}</b>Hm ↑</div>
        <div><b>${r.heights ? "ca. " + fmt(m.maxGrade) + " %" : "…"}</b>max. Steigung</div>
      </div>
      ${r.pause ? `<div class="pause-box"><span class="ic">☕</span><div><b>${escapeHtml(r.pause.name)}</b><small>${r.pause.cat}${r.pause.pass ? ` auf dem ${escapeHtml(r.pause.pass)}` : ""} · nach ${fmt(r.pause.km)} km (ca. ${fmtTime(r.time[state.vehicle] * r.pause.frac)}) · ${r.pause.min} min Pause · Gesamt ${fmtTime(r.time[state.vehicle] + r.pause.min * 60)}</small></div></div>` : ""}
      ${offlineBox(r)}
      ${r.world ? `<div class="note world">🌍 Strassen live aus OpenStreetMap (${fmt(r.world.data.km)} km Netz rund um den Start) – Tempolimits und Pässe dort ohne Gewähr.</div>` : ""}
      ${r.raw && r.raw.gravelM > 50 ? `<div class="note">🪨 Enthält ca. ${fmt(Math.round(r.raw.gravelM / 50) * 50)} m Naturbelag (Schotter) – die einzige Verbindung dorthin, mit dem Töff gut fahrbar, langsam fahren.</div>` : ""}
      ${(() => { const cl = closedOnRoute(r.coords); return cl.length ? `<div class="note winter">❄ Typische Wintersperre: ${cl.map((x) => `<b>${escapeHtml(x.name)}</b> (${escapeHtml(x.winter)})`).join(", ")} – vor der Fahrt die aktuelle Passinfo prüfen (alpen-paesse.ch, TCS).</div>` : ""; })()}
      ${(() => { const nz = noisySummits().filter((x) => r.coords.some((c, i) => i % 3 === 0 && P.dist(c[0], c[1], x.lon, x.lat) < 400)); return nz.length && state.vehicle === "moto" ? `<div class="note">🔇 Lärm-Fahrverbot: ${nz.map((x) => escapeHtml(x.name)).join(", ")} – gesperrt für Motorräder mit über 95 dB Standgeräusch (Fahrzeugausweis prüfen).</div>` : ""; })()}
      ${planner.mode === "round" && r.repeat > 0.3 ? `<div class="note">Teile der Strecke werden in beide Richtungen gefahren – in dieser Tallage gibt es wenige Rundwege.</div>` : ""}
      ${!r.heights ? `<div class="busy">Höhen werden aus dem Geländemodell geladen …</div>` : ""}
      <div class="acts">
        <button class="btn primary" data-act="drive" ${r.heights ? "" : "disabled"}>▶ <span class="t">In 3D abfahren</span><span class="ts">3D-Fahrt</span></button>
        <button class="btn" data-act="nav" ${r.heights ? "" : "disabled"}>🧭 <span class="t">Navigation</span><span class="ts">Navi</span></button>
        <button class="btn sec" data-act="gpx" title="GPX herunterladen" aria-label="GPX herunterladen">⬇<span class="t"> GPX</span></button>
        <button class="btn sec" data-act="save" title="Speichern" aria-label="Speichern">⭐<span class="t"> Speichern</span></button>
        <button class="btn sec" data-act="share" title="Teilen" aria-label="Teilen">🔗<span class="t"> Teilen</span></button>
        <button class="btn sec ghost" data-act="clear" title="Neu planen" aria-label="Neu planen">✕<span class="t"> Neu planen</span></button>
      </div>
      ${stepsHtml(r)}
      ${r.heights ? stayBox(routePlaces(r.coords, r.m).concat([r.from])) : ""}
    </div>`;
  }

  /* Wegbeschreibung wie in einem normalen Routenplaner: Strassenabschnitte mit Abbiegehinweis */
  function routeSteps(r) {
    const st = r.raw && r.raw.steps;
    if (!st || !st.length || !r.m || !r.m.s) return [];
    const s = r.m.s, c = r.coords, L = s[s.length - 1] || 1, scale = L / Math.max(1, st[st.length - 1].at + st[st.length - 1].m);
    const idxAt = (d) => { let lo = 0, hi = s.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (s[mid] < d) lo = mid + 1; else hi = mid; } return lo; };
    const brg = (a, b) => Math.atan2((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI;
    return st.map((x, k) => {
      const at = x.at * scale, i = idxAt(at);
      let turn = "";
      if (k > 0) {
        const a = c[idxAt(Math.max(0, at - 60))], b = c[i], d = c[idxAt(Math.min(L, at + 60))];
        const t = ((brg(b, d) - brg(a, b) + 540) % 360) - 180;
        const side = t > 0 ? "rechts" : "links", ab = Math.abs(t);
        turn = ab < 25 ? "Weiter auf" : ab < 60 ? `Leicht ${side} auf` : ab < 150 ? `${side[0].toUpperCase() + side.slice(1)} abbiegen auf` : "Wenden auf";
      }
      const arrow = !k ? "⬆" : /Wenden/.test(turn) ? "↩" : /Leicht rechts/.test(turn) ? "↗" : /Leicht links/.test(turn) ? "↖" : /Rechts/.test(turn) ? "➡" : /Links/.test(turn) ? "⬅" : "⬆";
      return { i, km: at / 1000, len: x.m * scale / 1000, name: x.name || "Strasse ohne Namen", text: k ? turn : "Start auf", arrow };
    });
  }
  function stepsHtml(r) {
    const st = routeSteps(r);
    if (st.length < 2) return "";
    return `<details class="steps"${planner.mode === "ab" && planner.stepsOpen ? " open" : ""}><summary>🧭 Wegbeschreibung <small>${st.length} Abschnitte</small></summary><ol>
      ${st.map((x, k) => `<li data-act="step" data-i="${x.i}"><span class="ar">${x.arrow}</span><div><b>${escapeHtml(x.text)} ${escapeHtml(x.name)}</b><small>km ${fmt(x.km, 1)} · ${x.len >= 1 ? fmt(x.len, 1) + " km" : Math.round(x.len * 1000 / 10) * 10 + " m"}</small></div></li>`).join("")}
      <li class="end"><span class="ar">🏁</span><div><b>${planner.mode === "round" || planner.mode === "ziel" ? "Zurück in " : "Ziel: "}${escapeHtml(planner.mode === "round" || planner.mode === "ziel" ? r.from : r.to)}</b><small>km ${fmt(r.m.lengthKm, 1)}</small></div></li>
    </ol></details>`;
  }
  const PF_PROFILE_LABEL = () => (planner.mode === "round" ? "Rundtour · " : "") + P.PROFILES[planner.profile].label;

  function resultAction(act) {
    const r = planner.result;
    if (!r) return;
    if (act === "drive") startDrive([{ id: "plan", rev: false }], "auto");
    if (act === "nav") startDrive([{ id: "plan", rev: false }], "nav", 0, true);
    if (act === "gpx") downloadGpx(r);
    if (act === "save") saveCurrent();
    if (act === "share") {
      navigator.clipboard?.writeText(location.href).then(() => toast("Link kopiert – damit öffnet sich genau diese Route."), () => toast(location.href));
    }
    if (act === "variant") actions.nextVariant();
    if (act === "clear") actions.clear();
    if (act === "offline") saveRegionOffline(r.world);
    if (act === "offline-rm" && r.world && confirm("Offline-Gebiet löschen?")) removeOffline(r.world.key);
  }

  function downloadGpx(r) {
    const wps = (r.waypoints && r.waypoints.length ? r.waypoints : planner.points.map((p) => ({ name: p.name, lon: p.lon, lat: p.lat })));
    const xml = P.toGPX(r.name, r.coords.filter((_, i) => i % 2 === 0 || i === r.coords.length - 1), wps);
    const blob = new Blob([xml], { type: "application/gpx+xml" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = r.name.replace(/[^\wäöüÄÖÜ\- ]+/g, "").replace(/\s+/g, "_").slice(0, 60) + ".gpx";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    toast("GPX gespeichert – importierbar in Garmin, TomTom, Kurviger, Calimoto u. a.");
  }

  // ---------- Kartendarstellung ----------
  function drawPlanEntities() {
    const ents = state.viewer.entities;
    planner.ents.forEach((e) => ents.remove(e));
    planner.ents = [];
    const n = planner.points.length;
    planner.points.forEach((p, i) => {
      const role = pointRole(i, n);
      const col = p.pass ? "#ff6b1a" : role === "start" ? "#2fb36b" : role === "end" ? "#ff4d4d" : "#4a5d78";
      planner.ents.push(ents.add({
        position: C.Cartesian3.fromDegrees(p.lon, p.lat),
        point: { pixelSize: 16, color: C.Color.fromCssColorString(col), outlineColor: C.Color.WHITE, outlineWidth: 3, heightReference: C.HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Number.POSITIVE_INFINITY },
        label: { text: p.pass ? "⛰ " + p.name : role === "start" ? "A " + p.name : role === "end" ? "B " + p.name : p.name, font: "600 13px Inter, sans-serif", fillColor: C.Color.WHITE,
          outlineColor: C.Color.BLACK, outlineWidth: 3, style: C.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new C.Cartesian2(0, -22), heightReference: C.HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY },
      }));
    });
    if (planner.mode === "chain") {
      const ord = planner.result && planner.result.raw && planner.result.raw.passes ? planner.result.raw.passes : planner.chain;
      ord.forEach((id, i) => {
        const x = passById(id);
        if (!x) return;
        planner.ents.push(ents.add({
          position: C.Cartesian3.fromDegrees(x.lon, x.lat),
          point: { pixelSize: 16, color: C.Color.fromCssColorString("#ff6b1a"), outlineColor: C.Color.WHITE, outlineWidth: 3, heightReference: C.HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Number.POSITIVE_INFINITY },
          label: { text: `${i + 1} ⛰ ${x.name}`, font: "600 13px Inter, sans-serif", fillColor: C.Color.WHITE, outlineColor: C.Color.BLACK, outlineWidth: 3,
            style: C.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new C.Cartesian2(0, -22), heightReference: C.HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Number.POSITIVE_INFINITY },
        }));
      });
    }
    const r = planner.result;
    if (r && r.raw && r.raw.chainPts && planner.mode !== "chain") {
      r.raw.chainPts.forEach((x) => {
        if (!x.pass) return;
        const isStich = curvyEnds().some((c) => c.id === x.pass);
        planner.ents.push(ents.add({
          position: C.Cartesian3.fromDegrees(x.lon, x.lat),
          point: { pixelSize: 13, color: C.Color.fromCssColorString(isStich ? "#b07cff" : "#ff6b1a"), outlineColor: C.Color.WHITE, outlineWidth: 3, heightReference: C.HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Number.POSITIVE_INFINITY },
          label: { text: (isStich ? "🌀 " : "⛰ ") + x.name, font: "600 12px Inter, sans-serif", fillColor: C.Color.WHITE, outlineColor: C.Color.BLACK, outlineWidth: 3,
            style: C.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new C.Cartesian2(0, -20), heightReference: C.HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Number.POSITIVE_INFINITY },
        }));
      });
    }
    if (r && r.pause) {
      planner.ents.push(ents.add({
        position: C.Cartesian3.fromDegrees(r.pause.lon, r.pause.lat),
        point: { pixelSize: 14, color: C.Color.fromCssColorString("#ffcc33"), outlineColor: C.Color.WHITE, outlineWidth: 3, heightReference: C.HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Number.POSITIVE_INFINITY },
        label: { text: "☕ " + r.pause.name, font: "600 12px Inter, sans-serif", fillColor: C.Color.WHITE, outlineColor: C.Color.BLACK, outlineWidth: 3,
          style: C.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new C.Cartesian2(0, -20), heightReference: C.HeightReference.CLAMP_TO_GROUND, disableDepthTestDistance: Number.POSITIVE_INFINITY },
      }));
    }
    if (r && r.raw) {
      const flat = [];
      const step = Math.max(1, Math.floor(r.raw.coords.length / 3000));
      r.raw.coords.forEach((c, i) => { if (i % step === 0 || i === r.raw.coords.length - 1) flat.push(c[0], c[1]); });
      planner.ents.push(ents.add({
        polyline: { positions: C.Cartesian3.fromDegreesArray(flat), width: 6, clampToGround: true, material: C.Color.fromCssColorString((planner.mode === "round" || planner.mode === "ziel") && planner.variants.length > 1 ? VAR_COL[planner.variantIdx % 3] : planner.profile === "fast" ? "#4aa8ff" : "#ff6b1a").withAlpha(0.95) },
      }));
    }
    if (r && (planner.mode === "round" || planner.mode === "ziel") && planner.variants.length > 1) {
      planner.variants.forEach((v, i) => {
        if (i === planner.variantIdx) return;
        const flat = [];
        const st = Math.max(1, Math.floor(v.coords.length / 1500));
        v.coords.forEach((c, k) => { if (k % st === 0 || k === v.coords.length - 1) flat.push(c[0], c[1]); });
        planner.ents.push(ents.add({ polyline: { positions: C.Cartesian3.fromDegreesArray(flat), width: 3, clampToGround: true,
          material: C.Color.fromCssColorString(VAR_COL[i % 3]).withAlpha(0.55) } }));
      });
    }
    const show = currentTab === "planner" && !state.active;
    planner.ents.forEach((e) => (e.show = show));
    state.overview.forEach((e) => (e.show = !show && !state.active));
  }

  function fitPlan() {
    const r = planner.result;
    if (r) flyToRoute(r.coords);
  }

  // ---------- Gespeichert ----------
  const SAVE_KEY = "passfahrt.saved.v1";
  const loadSaved = () => { try { return JSON.parse(localStorage.getItem(SAVE_KEY)) || []; } catch (e) { return []; } };
  function saveCurrent() {
    const r = planner.result;
    const list = loadSaved();
    const name = prompt("Name für die Tour:", r.name);
    if (name === null) return;
    list.unshift({
      id: Date.now().toString(36), name: name || r.name, date: new Date().toISOString().slice(0, 10),
      plan: P.encodePlan({ profile: planner.profile, mode: planner.mode === "round" && !(r.raw && r.raw.chainPts) ? "round" : "ab", km: planner.unit === "km" ? planner.val : Math.round(planner.val * 48), points: (r.raw && r.raw.chainPts) || planner.points }),
      km: r.m.lengthKm, hairpins: r.m.hairpins, time: r.time[state.vehicle],
    });
    localStorage.setItem(SAVE_KEY, JSON.stringify(list.slice(0, 100)));
    toast("Gespeichert ⭐");
    renderSaved();
  }
  /* ---------- Offline-Gebiete: Strassen, Pausenorte, Gelände- und Satellitenkacheln behalten ---------- */
  const OFF_KEY = "passfahrt.offline.v1";
  const loadOffline = () => { try { return JSON.parse(localStorage.getItem(OFF_KEY)) || []; } catch (e) { return []; } };
  const saveOfflineList = (l) => { try { localStorage.setItem(OFF_KEY, JSON.stringify(l)); } catch (e) { /* voll */ } };
  const offlineFor = (key) => loadOffline().find((x) => x.key === key);
  const EOX = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/{z}/{y}/{x}.jpg";
  // Gelände bis Zoom 11 (~70 m, reicht fürs Profil), Satellitenbild bis Zoom 12
  function offlineUrls(bbox) {
    const W = window.PFWorld, out = [];
    for (let z = 7; z <= 11; z++) W.tileList(bbox, z).forEach(([zz, x, y]) => out.push(W.url(zz, x, y)));
    for (let z = 7; z <= 12; z++) W.tileList(bbox, z).forEach(([zz, x, y]) => out.push(EOX.replace("{z}", zz).replace("{x}", x).replace("{y}", y)));
    return out;
  }
  const offlineMB = (bbox) => Math.round(offlineUrls(bbox).length * 0.06 + 3);
  async function saveRegionOffline(w) {
    if (!w || state.offlineBusy) return;
    if (typeof caches === "undefined") return toast("Offline-Speicher wird von diesem Browser nicht unterstützt.");
    state.offlineBusy = { done: 0, total: 0 };
    renderResult();
    try {
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      // Strassen und Pausenorte: Zwischenspeicher ohne Ablaufdatum
      await window.PFOsm.fetchRegion(w, { maxAge: Infinity });
      await window.PFOsm.fetchRegion(w, { kind: "pois", maxAge: Infinity }).catch(() => null);
      const urls = offlineUrls(w.bbox);
      state.offlineBusy.total = urls.length;
      const cache = await caches.open("passfahrt-offline");
      let fail = 0, k = 0;
      const worker = async () => {
        while (k < urls.length) {
          const u = urls[k++];
          try {
            if (!(await cache.match(u, { ignoreVary: true }))) { const r = await fetch(u); if (r.ok) await cache.put(u, r); else fail++; }
          } catch (e) { fail++; }
          state.offlineBusy.done++;
          if (state.offlineBusy.done % 20 === 0) renderResult();
        }
      };
      await Promise.all([1, 2, 3, 4, 5, 6].map(worker));
      const name = (planner.points[0] && planner.points[0].name) || "Gebiet";
      const l = loadOffline().filter((x) => x.key !== w.key);
      l.unshift({ key: w.key, bbox: w.bbox, name, date: new Date().toLocaleDateString("de-CH"), mb: offlineMB(w.bbox), km: w.data.km });
      saveOfflineList(l);
      toast(fail ? `Offline gespeichert – ${fail} Kacheln fehlen (später nochmals speichern).` : `Gebiet «${name}» offline gespeichert – Rundtouren gehen hier jetzt auch ohne Netz.`);
    } catch (e) {
      toast("Speichern nicht möglich – Verbindung prüfen und nochmals versuchen.");
    }
    state.offlineBusy = null;
    renderResult(); renderSaved();
  }
  async function removeOffline(key) {
    const x = offlineFor(key);
    if (!x) return;
    try {
      const c = await caches.open("passfahrt-offline");
      await Promise.all(offlineUrls(x.bbox).map((u) => c.delete(u, { ignoreVary: true })));
      const o = await caches.open("passfahrt-osm");
      await Promise.all(["v2", "pois"].map((k) => o.delete(`https://passfahrt.local/osm/${k}/${key}`)));
    } catch (e) { /* egal */ }
    saveOfflineList(loadOffline().filter((y) => y.key !== key));
    renderSaved(); renderResult();
  }
  function offlineBox(r) {
    if (!r.world) return "";
    const w = r.world, b = state.offlineBusy, kept = offlineFor(w.key);
    if (b) return `<div class="offline-box"><span class="ic">📥</span><div><b>Wird offline gespeichert …</b><small>${b.total ? `${b.done} / ${b.total} Kacheln` : "Strassen und Pausenorte"}</small><div class="bar"><i style="width:${b.total ? Math.round((100 * b.done) / b.total) : 3}%"></i></div></div></div>`;
    if (kept) return `<div class="offline-box ok"><span class="ic">✓</span><div><b>Offline verfügbar</b><small>Gebiet «${escapeHtml(kept.name)}» gespeichert am ${kept.date} · ca. ${kept.mb} MB</small></div><button class="btn small ghost" data-act="offline-rm">Löschen</button></div>`;
    return `<div class="offline-box"><span class="ic">📥</span><div><b>Für unterwegs ohne Netz behalten?</b><small>Strassen, Pausenorte, Gelände und Satellitenbild im Umkreis von ca. 60 km – ca. ${offlineMB(w.bbox)} MB. Ideal für Ferien und Funklöcher am Pass.</small></div><button class="btn small primary" data-act="offline">Offline speichern</button></div>`;
  }

  function renderSaved() {
    const list = loadSaved();
    $("savedList").innerHTML = list.length ? list.map((x) => `<article class="card" data-saved="${x.id}">
        <h3>${escapeHtml(x.name)}</h3>
        <div class="ft">${x.date} · ${fmt(x.km, 0)} km · ${x.hairpins} Kehren · ${fmtTime(x.time)}</div>
        <div class="acts"><button class="btn small primary" data-open="${x.id}">Öffnen</button><button class="btn small ghost" data-rm="${x.id}">Löschen</button></div>
      </article>`).join("")
      : `<div class="empty"><span class="big">⭐</span>Noch nichts gespeichert.<br>Plane eine Route und tippe auf «Speichern».</div>`;
    const off = loadOffline();
    if (off.length) {
      $("savedList").innerHTML += `<h3 class="sub-h">📥 Offline-Gebiete</h3>` + off.map((x) => `<article class="card" data-off="${x.key}">
        <h3>${escapeHtml(x.name)} <small>± 60 km</small></h3>
        <div class="ft">gespeichert am ${x.date} · ${fmt(x.km || 0)} km Strassen · ca. ${x.mb} MB</div>
        <div class="acts"><button class="btn small primary" data-off-open="${x.key}">Rundtour planen</button><button class="btn small ghost" data-off-rm="${x.key}">Löschen</button></div>
      </article>`).join("");
    }
  }
  function openPlan(str) {
    const pl = P.decodePlan(str);
    planner.mode = pl.mode; planner.profile = pl.profile;
    if (pl.mode === "round") { planner.unit = "km"; planner.val = pl.km || 150; }
    planner.points = pl.points.map((p, i) => {
      const pass = p.pass && passById(p.pass);
      return { lon: p.lon, lat: p.lat, pass: pass ? p.pass : undefined, name: pass ? pass.name : i === 0 ? "Start" : i === pl.points.length - 1 ? "Ziel" : `Punkt ${i}` };
    });
    showTab("planner");
    renderPlanner();
    recompute();
    setTimeout(fitPlan, 1500);
  }

  // =====================================================================
  //  Fahrt
  // =====================================================================
  function startDrive(parts, drive, startS, autoplay = true) {
    stopDrive(true);
    const d = makeDrive(parts);
    const off = state.offset;
    d.pos = smoothTrack(d.coords, off);
    d.prof = speedProf(d.coords, d.m, VEH[state.vehicle]);
    // Tempolimit je Punkt (km/h) und daraus ein «Limiter»-Profil, das vor der Ortstafel schon bremst
    d.lim = limitsFor(d.coords, d.m);
    if (d.lim) {
      const S = d.m.s, n = d.coords.length, vl = new Float64Array(n);
      for (let i = 0; i < n; i++) vl[i] = d.lim.limit[i] / 3.6;
      for (let i = n - 2; i >= 0; i--) vl[i] = Math.min(vl[i], Math.sqrt(vl[i + 1] ** 2 + 2 * 2.0 * (S[i + 1] - S[i])));
      d.vLim = vl;
    }
    d.townShown = null;
    const pr = parts.length === 1 && parts[0].id === "plan" && !parts[0].rev && planner.result && planner.result.pause;
    d.pause = pr ? { s: pr.km * 1000, name: pr.name } : null;
    d.s = Math.max(0, Math.min(startS || 0, d.length - 1));
    d.v = 0; d.playing = false; d.errors = 0; d.warned = new Set(); d.idx = 0; d.startTime = 0; d.elapsed = 0;
    state.active = d;
    state.drive = drive === "self" || drive === "nav" ? drive : "auto";
    state.camPos = null;
    state.rig = null;
    state.camDir = null;
    state.look = { yaw: 0, pitch: 0 };
    document.body.classList.add("drive");
    document.body.dataset.drive = state.drive;
    pushNav("drive");
    $("hud").classList.remove("hidden");
    $("camBar").classList.remove("hidden");
    $("hudName").textContent = d.name;
    setSeg("driveSeg", "drive", state.drive);
    $("tlSel").disabled = state.drive === "self";
    state.overview.forEach((e) => (e.show = false));
    // Routenlinie
    const flat = [];
    d.coords.forEach((c) => flat.push(c[0], c[1]));
    state.routeLine = state.viewer.entities.add({
      polyline: { positions: C.Cartesian3.fromDegreesArray(flat), width: 6, clampToGround: true, material: C.Color.fromCssColorString("#ff6b1a").withAlpha(0.55) },
    });
    state.routeLine.show = $("lyrLine").checked;
    // Etappen-Beschriftung
    state.wpEnts = d.wps.map((w) => {
      const p = posAt(d, w.s);
      return state.viewer.entities.add({
        position: C.Cartesian3.add(p, C.Cartesian3.multiplyByScalar(C.Ellipsoid.WGS84.geodeticSurfaceNormal(p, new C.Cartesian3()), 40, new C.Cartesian3()), new C.Cartesian3()),
        label: { text: w.name, font: "600 14px Inter, sans-serif", fillColor: C.Color.WHITE, outlineColor: C.Color.BLACK, outlineWidth: 3,
          style: C.LabelStyle.FILL_AND_OUTLINE, disableDepthTestDistance: Number.POSITIVE_INFINITY, distanceDisplayCondition: new C.DistanceDisplayCondition(0, 8000) },
      });
    });
    buildVehicle();
    setCam(state.cam);
    drawProfile();
    if (window.innerWidth <= 900) document.body.classList.add("side-closed");
    if (autoplay) setPlaying(true);
    else updateHud();
    const p = parts.length === 1 ? { strecke: parts[0].id } : { tour: parts.map((x) => x.id + (x.rev ? "-r" : "")).join(",") };
    setUrl(p);
    if (state.drive === "self") toast("Selbst fahren: ↑/W = Gas, ↓/S = Bremse. Halte dich an das empfohlene Kurventempo!");
    if (state.drive === "nav") startNav();
  }

  function stopDrive(silent) {
    const d = state.active;
    if (!d) return;
    const ents = state.viewer.entities;
    if (state.routeLine) ents.remove(state.routeLine);
    (state.wpEnts || []).forEach((e) => ents.remove(e));
    (state.vehEnts || []).forEach((e) => ents.remove(e));
    state.routeLine = null; state.wpEnts = []; state.vehEnts = [];
    stopNav();
    state.active = null;
    $("townSign").className = "town-sign";
    document.body.classList.remove("drive");
    $("hud").classList.add("hidden");
    $("camBar").classList.add("hidden");
    $("warn").classList.add("hidden");
    document.querySelectorAll(".finish").forEach((e) => e.remove());
    state.viewer.scene.screenSpaceCameraController.enableInputs = true;
    state.overview.forEach((e) => (e.show = true));
    if (!silent) {
      document.body.classList.remove("side-closed");
      $("sideOpen").classList.add("hidden");
    }
  }

  function setPlaying(p) {
    const d = state.active;
    if (!d) return;
    if (p && d.s >= d.length - 1) { d.s = 0; d.warned.clear(); d.errors = 0; d.elapsed = 0; }
    d.playing = p;
    $("playBtn").textContent = p ? "⏸" : "▶";
    if (state.drive === "self" && p) d.v = Math.max(d.v, 0);
  }

  // ---------- Geometrie entlang der Strecke ----------
  function findIndex(d, s) {
    const S = d.m.s;
    let lo = 0, hi = S.length - 1;
    if (d.idx < hi && S[d.idx] <= s && S[d.idx + 1] >= s) return d.idx;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (S[mid] <= s) lo = mid; else hi = mid;
    }
    d.idx = lo;
    return lo;
  }
  /* Fahrlinie glätten wie im Spiel: Lage σ ≈ 15 m (rundet Abzweigungen), Höhe σ ≈ 40 m */
  function smoothTrack(coords, off) {
    const n = coords.length;
    const lat0 = coords[0][1] * Math.PI / 180;
    const kx = 111320 * Math.cos(lat0), ky = 110540;
    const x = coords.map((c) => (c[0] - coords[0][0]) * kx), y = coords.map((c) => (c[1] - coords[0][1]) * ky), h = coords.map((c) => c[2]);
    const gauss = (arr, sigma) => {
      const r = Math.ceil(sigma * 2.5), w = [];
      for (let k = -r; k <= r; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
      return arr.map((_, i) => {
        let sum = 0, ws = 0;
        for (let k = -r; k <= r; k++) { const j = i + k; if (j < 0 || j >= n) continue; sum += arr[j] * w[k + r]; ws += w[k + r]; }
        return sum / ws;
      });
    };
    const xs = gauss(x, 1.5), ys = gauss(y, 1.5), hs = gauss(h, 3.5);
    return xs.map((_, i) => C.Cartesian3.fromDegrees(coords[0][0] + xs[i] / kx, coords[0][1] + ys[i] / ky, hs[i] + off + 0.12));
  }
  /* Position auf der Catmull-Rom-Spline durch die geglätteten Punkte → ruckelfreie Richtung */
  const _cr = [new C.Cartesian3(), new C.Cartesian3(), new C.Cartesian3(), new C.Cartesian3()];
  function posAt(d, s, out) {
    s = Math.max(0, Math.min(d.length, s));
    const i = findIndex(d, s);
    const N = d.pos.length;
    const j = Math.min(i + 1, N - 1);
    const L = d.m.s[j] - d.m.s[i];
    const t = L > 0 ? (s - d.m.s[i]) / L : 0;
    out = out || new C.Cartesian3();
    if (L <= 0) return C.Cartesian3.clone(d.pos[i], out);
    const P0 = d.pos[Math.max(0, i - 1)], P1 = d.pos[i], P2 = d.pos[j], P3 = d.pos[Math.min(N - 1, j + 1)];
    const t2 = t * t, t3 = t2 * t;
    const a = -0.5 * t3 + t2 - 0.5 * t, b = 1.5 * t3 - 2.5 * t2 + 1, c = -1.5 * t3 + 2 * t2 + 0.5 * t, e = 0.5 * t3 - 0.5 * t2;
    out.x = a * P0.x + b * P1.x + c * P2.x + e * P3.x;
    out.y = a * P0.y + b * P1.y + c * P2.y + e * P3.y;
    out.z = a * P0.z + b * P1.z + c * P2.z + e * P3.z;
    return out;
  }
  function valAt(d, arr, s) {
    const i = findIndex(d, s);
    const j = Math.min(i + 1, arr.length - 1);
    const L = d.m.s[j] - d.m.s[i];
    const t = L > 0 ? (s - d.m.s[i]) / L : 0;
    return arr[i] + (arr[j] - arr[i]) * t;
  }
  /* Lokales Koordinatensystem am Fahrzeug: x = vorwärts, y = links, z = oben */
  function frameAt(d, s, lean) {
    const p = posAt(d, s);
    const a = posAt(d, s - 2.5), b = posAt(d, s + 2.5);
    const f = C.Cartesian3.normalize(C.Cartesian3.subtract(b, a, new C.Cartesian3()), new C.Cartesian3());
    const up0 = C.Ellipsoid.WGS84.geodeticSurfaceNormal(p, new C.Cartesian3());
    let left = C.Cartesian3.normalize(C.Cartesian3.cross(up0, f, new C.Cartesian3()), new C.Cartesian3());
    let up = C.Cartesian3.cross(f, left, new C.Cartesian3());
    if (lean) {
      const cl = Math.cos(lean), sl = Math.sin(lean);
      const up2 = C.Cartesian3.add(C.Cartesian3.multiplyByScalar(up, cl, new C.Cartesian3()), C.Cartesian3.multiplyByScalar(left, -sl, new C.Cartesian3()), new C.Cartesian3());
      const left2 = C.Cartesian3.add(C.Cartesian3.multiplyByScalar(left, cl, new C.Cartesian3()), C.Cartesian3.multiplyByScalar(up, sl, new C.Cartesian3()), new C.Cartesian3());
      up = up2; left = left2;
    }
    return { p, f, left, up, up0 };
  }
  function localToWorld(fr, x, y, z) {
    const r = C.Cartesian3.clone(fr.p);
    C.Cartesian3.add(r, C.Cartesian3.multiplyByScalar(fr.f, x, new C.Cartesian3()), r);
    C.Cartesian3.add(r, C.Cartesian3.multiplyByScalar(fr.left, y, new C.Cartesian3()), r);
    C.Cartesian3.add(r, C.Cartesian3.multiplyByScalar(fr.up, z, new C.Cartesian3()), r);
    return r;
  }

  // ---------- Fahrzeug ----------
  /* Fahrzeuge aus runden Grundkörpern (x = vorwärts, y = links, z = oben; Masse in m).
     t: b = Quader, c = Zylinder (Achse quer → Rad), e = Ellipsoid; r = Neigung um die Querachse (Grad) */
  const WHEEL = (x, y, r, w) => [
    { t: "c", o: [x, y, r], r: r, l: w, c: "#151515" },
    { t: "c", o: [x, y, r], r: r * 0.62, l: w + 0.02, c: "#9aa3ad" },
  ];
  const PARTS = {
    moto: [
      ...WHEEL(0.74, 0, 0.32, 0.16), ...WHEEL(-0.72, 0, 0.33, 0.2),
      { t: "b", o: [0.02, 0, 0.47], d: [0.72, 0.3, 0.34], c: "#2b2f36" },             // Motor
      { t: "b", o: [0.62, 0, 0.62], d: [0.07, 0.2, 0.62], c: "#c9ced6", r: -25 },     // Gabel
      { t: "b", o: [-0.42, 0, 0.5], d: [0.6, 0.08, 0.07], c: "#888", r: 12 },         // Schwinge
      { t: "e", o: [0.2, 0, 0.84], e: [0.34, 0.19, 0.15], c: "#ff6b1a" },            // Tank
      { t: "b", o: [-0.3, 0, 0.83], d: [0.6, 0.27, 0.09], c: "#141414" },            // Sitz
      { t: "e", o: [-0.7, 0, 0.86], e: [0.3, 0.12, 0.08], c: "#ff6b1a" },            // Heck
      { t: "e", o: [-0.86, 0, 0.84], e: [0.03, 0.08, 0.03], c: "#ff2020" },          // Rücklicht
      { t: "e", o: [0.76, 0, 0.96], e: [0.09, 0.12, 0.12], c: "#fff7d6" },           // Scheinwerfer
      { t: "e", o: [0.66, 0, 1.12], e: [0.12, 0.2, 0.1], c: "#ff6b1a", r: -30 },     // Verkleidung
      { t: "b", o: [0.5, 0, 1.02], d: [0.05, 0.72, 0.04], c: "#111" },               // Lenker
      { t: "e", o: [-0.18, 0, 1.24], e: [0.16, 0.21, 0.3], c: "#28364a", r: 20 },    // Oberkörper
      { t: "b", o: [0.2, 0.22, 1.12], d: [0.5, 0.09, 0.09], c: "#28364a", r: 25 },   // Arme
      { t: "b", o: [0.2, -0.22, 1.12], d: [0.5, 0.09, 0.09], c: "#28364a", r: 25 },
      { t: "b", o: [-0.05, 0.2, 0.7], d: [0.45, 0.11, 0.13], c: "#1d2633", r: -35 }, // Beine
      { t: "b", o: [-0.05, -0.2, 0.7], d: [0.45, 0.11, 0.13], c: "#1d2633", r: -35 },
      { t: "e", o: [0.0, 0, 1.62], e: [0.15, 0.13, 0.15], c: "#f4f4f4" },            // Helm
      { t: "e", o: [0.1, 0, 1.61], e: [0.07, 0.11, 0.06], c: "#111" },               // Visier
    ],
    cabrio: [
      ...WHEEL(1.33, 0.8, 0.33, 0.24), ...WHEEL(1.33, -0.8, 0.33, 0.24), ...WHEEL(-1.33, 0.8, 0.33, 0.24), ...WHEEL(-1.33, -0.8, 0.33, 0.24),
      { t: "b", o: [0, 0, 0.5], d: [4.1, 1.76, 0.46], c: "#c8102e" },                // Karosserie
      { t: "e", o: [1.3, 0, 0.7], e: [0.95, 0.87, 0.18], c: "#c8102e" },             // Motorhaube
      { t: "e", o: [-1.35, 0, 0.72], e: [0.75, 0.87, 0.16], c: "#c8102e" },          // Heckdeckel
      { t: "b", o: [0, 0.89, 0.6], d: [3.2, 0.04, 0.3], c: "#e0e0e0" },              // Zierleiste
      { t: "b", o: [0, -0.89, 0.6], d: [3.2, 0.04, 0.3], c: "#e0e0e0" },
      { t: "b", o: [0.42, 0, 0.98], d: [0.04, 1.6, 0.42], c: "#bfe3ff", a: 0.35, r: -35 }, // Scheibe
      { t: "b", o: [-0.35, 0.4, 0.82], d: [0.55, 0.52, 0.22], c: "#2a1d14" },        // Sitze
      { t: "b", o: [-0.35, -0.4, 0.82], d: [0.55, 0.52, 0.22], c: "#2a1d14" },
      { t: "b", o: [-0.62, 0.4, 1.06], d: [0.12, 0.42, 0.5], c: "#2a1d14", r: 10 },
      { t: "b", o: [-0.62, -0.4, 1.06], d: [0.12, 0.42, 0.5], c: "#2a1d14", r: 10 },
      { t: "e", o: [-0.38, 0.4, 1.08], e: [0.16, 0.2, 0.26], c: "#3b5b7a" },         // Fahrer
      { t: "e", o: [-0.36, 0.4, 1.42], e: [0.11, 0.1, 0.13], c: "#e2b48c" },         // Kopf
      { t: "e", o: [-0.38, 0.4, 1.52], e: [0.12, 0.11, 0.06], c: "#4a3020" },        // Haare
      { t: "e", o: [2.04, 0.6, 0.62], e: [0.05, 0.16, 0.08], c: "#fff7d6" },         // Scheinwerfer
      { t: "e", o: [2.04, -0.6, 0.62], e: [0.05, 0.16, 0.08], c: "#fff7d6" },
      { t: "e", o: [-2.04, 0.65, 0.66], e: [0.04, 0.14, 0.06], c: "#ff2020" },       // Rücklichter
      { t: "e", o: [-2.04, -0.65, 0.66], e: [0.04, 0.14, 0.06], c: "#ff2020" },
      { t: "b", o: [2.06, 0, 0.42], d: [0.06, 1.3, 0.12], c: "#222" },               // Stossstange
    ],
  };
  const Q_WHEEL = C.Quaternion.fromAxisAngle(C.Cartesian3.UNIT_X, Math.PI / 2);
  /* Realistische 3D-Modelle (glTF/GLB): liegen sie in models/, werden sie statt der
     einfachen Bauklotz-Modelle verwendet. Einstellungen in models/vehicles.json:
     { "moto": { "uri": "models/moto.glb", "scale": 1, "heading": 0, "z": 0, "credit": "…" }, "cabrio": {…} } */
  let modelCfg = null;
  async function loadModelCfg() {
    if (modelCfg) return modelCfg;
    modelCfg = {};
    try {
      const r = await fetch("models/vehicles.json");
      if (r.ok) {
        const cfg = await r.json();
        for (const k of Object.keys(cfg)) {
          const h = await fetch(cfg[k].uri, { method: "HEAD" }).catch(() => null);
          if (h && h.ok) modelCfg[k] = cfg[k];
        }
      }
    } catch (e) { /* keine Modelle – Bauklotz-Modell */ }
    return modelCfg;
  }

  function buildVehicle() {
    const ents = state.viewer.entities;
    (state.vehEnts || []).forEach((e) => ents.remove(e));
    state.vehFrame = null;
    const PosProp = C.CallbackPositionProperty || C.CallbackProperty;
    const mc = modelCfg && modelCfg[state.vehicle];
    if (mc) {
      const off = C.Quaternion.fromAxisAngle(C.Cartesian3.UNIT_Z, ((mc.heading || 0) * Math.PI) / 180);
      state.vehEnts = [ents.add({
        position: new PosProp(() => (state.vehFrame ? localToWorld(state.vehFrame, 0, 0, mc.z || 0) : undefined), false),
        orientation: new C.CallbackProperty(() => (state.vehQuat ? C.Quaternion.multiply(state.vehQuat, off, new C.Quaternion()) : undefined), false),
        model: { uri: mc.uri, scale: mc.scale || 1, minimumPixelSize: 0, shadows: C.ShadowMode.ENABLED, lightColor: undefined },
      })];
      return;
    }
    state.vehEnts = PARTS[state.vehicle].map((pt) => {
      let local = pt.t === "c" ? Q_WHEEL : null;
      if (pt.r) {
        const q = C.Quaternion.fromAxisAngle(C.Cartesian3.UNIT_Y, (pt.r * Math.PI) / 180);
        local = local ? C.Quaternion.multiply(q, local, new C.Quaternion()) : q;
      }
      const mat = C.Color.fromCssColorString(pt.c).withAlpha(pt.a || 1);
      const e = {
        position: new PosProp(() => (state.vehFrame ? localToWorld(state.vehFrame, pt.o[0], pt.o[1], pt.o[2]) : undefined), false),
        orientation: new C.CallbackProperty(() => (local && state.vehQuat ? C.Quaternion.multiply(state.vehQuat, local, new C.Quaternion()) : state.vehQuat), false),
      };
      if (pt.t === "b") e.box = { dimensions: new C.Cartesian3(pt.d[0], pt.d[1], pt.d[2]), material: mat };
      if (pt.t === "c") e.cylinder = { length: pt.l, topRadius: pt.r, bottomRadius: pt.r, material: mat, slices: 20 };
      if (pt.t === "e") e.ellipsoid = { radii: new C.Cartesian3(pt.e[0], pt.e[1], pt.e[2]), material: mat, slicePartitions: 16, stackPartitions: 12 };
      return ents.add(e);
    });
  }
  function setVehicleShow(show) {
    (state.vehEnts || []).forEach((e) => (e.show = show));
  }

  // ---------- Kamera ----------
  function setCam(mode) {
    state.cam = mode;
    setSeg("camSeg", "cam", mode);
    const ctl = state.viewer.scene.screenSpaceCameraController;
    ctl.enableInputs = mode === "free" || !state.active;
    state.camPos = null;
    state.rig = null;
    state.camDir = null;
    state.look = { yaw: 0, pitch: 0 };
    if (state.active) setVehicleShow(mode !== "cockpit");
  }

  function updateCamera(fr, d, dt, lean) {
    if (state.cam === "free") return;
    const cam = state.viewer.camera;
    const V = VEH[state.vehicle];
    const v = d.v;
    let eye, target, upv = fr.up0;
    // Blick-Richtung horizontal (ohne Neigung des Fahrzeugs)
    const fFlat = C.Cartesian3.normalize(C.Cartesian3.cross(fr.left, fr.up0, new C.Cartesian3()), new C.Cartesian3());
    if (state.cam === "cockpit") {
      eye = C.Cartesian3.add(fr.p, C.Cartesian3.multiplyByScalar(fr.up, V.eye, new C.Cartesian3()), new C.Cartesian3());
      const ahead = Math.max(28, v * 2.8);
      const fa = frameAt(d, Math.min(d.length, d.s + ahead));
      target = C.Cartesian3.add(fa.p, C.Cartesian3.multiplyByScalar(fa.up0, V.eye * 0.75, new C.Cartesian3()), new C.Cartesian3());
      if (state.vehicle === "moto" && lean) {
        upv = C.Cartesian3.normalize(C.Cartesian3.add(C.Cartesian3.multiplyByScalar(fr.up0, Math.cos(lean * 0.7), new C.Cartesian3()),
          C.Cartesian3.multiplyByScalar(fr.left, -Math.sin(lean * 0.7), new C.Cartesian3()), new C.Cartesian3()), new C.Cartesian3());
      }
    } else {
      // Schienen-Kamera: läuft auf der Strasse hinter dem Fahrzeug mit (wie im Rennspiel)
      const [back, hgt] = state.cam === "chase" ? V.chase : [150, 95];
      const sb = d.s - back * 1.4;
      if (sb > 0) {
        eye = posAt(d, sb);
        // Abstand auf die gewünschte Distanz bringen (in Kehren liegt der Schienenpunkt näher)
        const rel = C.Cartesian3.subtract(eye, fr.p, new C.Cartesian3());
        const up0 = fr.up0;
        const vert = C.Cartesian3.dot(rel, up0);
        const horiz = C.Cartesian3.subtract(rel, C.Cartesian3.multiplyByScalar(up0, vert, new C.Cartesian3()), new C.Cartesian3());
        const hl = C.Cartesian3.magnitude(horiz);
        const dirH = hl > 1 ? C.Cartesian3.multiplyByScalar(horiz, 1 / hl, new C.Cartesian3()) : C.Cartesian3.negate(fFlat, new C.Cartesian3());
        eye = C.Cartesian3.add(fr.p, C.Cartesian3.multiplyByScalar(dirH, back, new C.Cartesian3()), new C.Cartesian3());
      } else {
        eye = C.Cartesian3.add(fr.p, C.Cartesian3.multiplyByScalar(fFlat, -back, new C.Cartesian3()), new C.Cartesian3());
      }
      C.Cartesian3.add(eye, C.Cartesian3.multiplyByScalar(fr.up0, hgt, new C.Cartesian3()), eye);
      target = C.Cartesian3.add(fr.p, C.Cartesian3.multiplyByScalar(fr.up0, state.cam === "chase" ? 1.2 : 0, new C.Cartesian3()), new C.Cartesian3());
      if (state.cam === "drone") C.Cartesian3.add(target, C.Cartesian3.multiplyByScalar(fFlat, 40, new C.Cartesian3()), target);
    }
    // Umschauen (Maus ziehen): um den Zielpunkt bzw. das Auge drehen
    if (state.look.yaw || state.look.pitch) {
      const q = C.Quaternion.fromAxisAngle(fr.up0, state.look.yaw);
      const rot = C.Matrix3.fromQuaternion(q);
      if (state.cam === "cockpit") {
        let dir = C.Cartesian3.subtract(target, eye, new C.Cartesian3());
        dir = C.Matrix3.multiplyByVector(rot, dir, dir);
        const side = C.Cartesian3.normalize(C.Cartesian3.cross(dir, fr.up0, new C.Cartesian3()), new C.Cartesian3());
        dir = C.Matrix3.multiplyByVector(C.Matrix3.fromQuaternion(C.Quaternion.fromAxisAngle(side, state.look.pitch)), dir, dir);
        target = C.Cartesian3.add(eye, dir, new C.Cartesian3());
      } else {
        let rel = C.Cartesian3.subtract(eye, target, new C.Cartesian3());
        rel = C.Matrix3.multiplyByVector(rot, rel, rel);
        const side = C.Cartesian3.normalize(C.Cartesian3.cross(rel, fr.up0, new C.Cartesian3()), new C.Cartesian3());
        rel = C.Matrix3.multiplyByVector(C.Matrix3.fromQuaternion(C.Quaternion.fromAxisAngle(side, -state.look.pitch)), rel, rel);
        eye = C.Cartesian3.add(target, rel, new C.Cartesian3());
      }
    }
    // Nicht unter das Gelände
    if (state.cam !== "cockpit") {
      const carto = C.Cartographic.fromCartesian(eye);
      const gh = state.viewer.scene.globe.getHeight(carto);
      if (gh !== undefined && carto.height < gh + 3) {
        carto.height = gh + 3;
        eye = C.Cartographic.toCartesian(carto);
      }
    }
    if (state.cam === "cockpit") return cockpitCam(cam, eye, target, upv, dt);
    rigCam(cam, eye, target, dt);
  }

  // Cockpit: Blickrichtung gedämpft (max. 45°/s), Auge fest am Fahrzeug
  function cockpitCam(cam, eye, target, upv, dt) {
    const dirT = C.Cartesian3.normalize(C.Cartesian3.subtract(target, eye, new C.Cartesian3()), new C.Cartesian3());
    let kd = 1 - Math.exp(-dt * 3);
    if (!state.camDir || !state.camPos || C.Cartesian3.distance(state.camPos, eye) > 500) {
      state.camDir = C.Cartesian3.clone(dirT); state.camUp = C.Cartesian3.clone(upv);
    } else {
      const ang = C.Cartesian3.angleBetween(state.camDir, dirT);
      const maxStep = (45 * Math.PI / 180) * dt;
      if (ang > 1e-6) kd = Math.min(kd, maxStep / ang);
      C.Cartesian3.normalize(C.Cartesian3.lerp(state.camDir, dirT, kd, state.camDir), state.camDir);
      C.Cartesian3.normalize(C.Cartesian3.lerp(state.camUp, upv, kd, state.camUp), state.camUp);
    }
    state.camPos = C.Cartesian3.clone(eye);
    state.rig = null;
    applyView(cam, eye, state.camDir, state.camUp);
  }

  // Verfolger/Drohne: Kamera-Rig wie bei railjourneys.app –
  // nicht die Augenposition wird geglättet, sondern Zielpunkt + Kugelkoordinaten
  // (Azimut, Elevation, Abstand) um das Ziel. Dadurch schwenkt die Kamera in Kurven
  // auf einem Kreisbogen statt quer durch die Kehre zu schneiden: keine rechten Winkel.
  function rigCam(cam, eye, target, dt) {
    const enu = C.Transforms.eastNorthUpToFixedFrame(target);
    const inv = C.Matrix4.inverseTransformation(enu, new C.Matrix4());
    const rel = C.Matrix4.multiplyByPoint(inv, eye, new C.Cartesian3());
    const r = Math.max(5, C.Cartesian3.magnitude(rel));
    const az = Math.atan2(rel.x, rel.y);
    const el = Math.asin(Math.max(-1, Math.min(1, rel.z / r)));
    const o = 1 - Math.exp(-Math.min(dt, 0.1) * (state.cam === "chase" ? 3.2 : 1.6));
    const oa = 1 - Math.exp(-Math.min(dt, 0.1) * 6);
    let R = state.rig;
    if (!R || C.Cartesian3.distance(R.aim, target) > 1500) {
      R = state.rig = { aim: C.Cartesian3.clone(target), az, el, r };
    } else {
      C.Cartesian3.lerp(R.aim, target, oa, R.aim);
      let da = az - R.az;
      while (da > Math.PI) da -= 2 * Math.PI;
      while (da < -Math.PI) da += 2 * Math.PI;
      // Schwenkgeschwindigkeit begrenzen (max. 40°/s) und weich (smoothstep-artig) einblenden
      const maxA = (40 * Math.PI / 180) * Math.min(dt, 0.1);
      R.az += Math.max(-maxA, Math.min(maxA, da * o));
      R.el += (el - R.el) * o;
      R.r += (r - R.r) * o;
    }
    // Auge aus den geglätteten Kugelkoordinaten rekonstruieren
    const enuA = C.Transforms.eastNorthUpToFixedFrame(R.aim);
    const ce = Math.cos(R.el);
    const local = new C.Cartesian3(R.r * ce * Math.sin(R.az), R.r * ce * Math.cos(R.az), R.r * Math.sin(R.el));
    let pos = C.Matrix4.multiplyByPoint(enuA, local, new C.Cartesian3());
    // Mindestens 6 m über Gelände (wie railjourneys)
    const carto = C.Cartographic.fromCartesian(pos);
    const gh = state.viewer.scene.globe.getHeight(carto);
    if (gh !== undefined && carto.height < gh + 6) { carto.height = gh + 6; pos = C.Cartographic.toCartesian(carto); }
    const up0 = C.Matrix4.getColumn(enuA, 2, new C.Cartesian4());
    const upv = new C.Cartesian3(up0.x, up0.y, up0.z);
    const dir = C.Cartesian3.normalize(C.Cartesian3.subtract(R.aim, pos, new C.Cartesian3()), new C.Cartesian3());
    state.camPos = pos;
    applyView(cam, pos, dir, upv);
  }

  function applyView(cam, pos, dir, upv) {
    const right = C.Cartesian3.normalize(C.Cartesian3.cross(dir, upv, new C.Cartesian3()), new C.Cartesian3());
    const up = C.Cartesian3.cross(right, dir, new C.Cartesian3());
    cam.setView({ destination: pos, orientation: { direction: C.Cartesian3.clone(dir), up } });
  }

  // ---------- Hauptschleife ----------
  let lastT = performance.now();
  function tick() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastT) / 1000);
    lastT = now;
    const d = state.active;
    if (!d) return;
    const V = VEH[state.vehicle];
    const vAdv = valAt(d, d.prof.v, d.s);
    if (state.drive === "nav") {
      // Live-Navigation: der GPS-Position weich folgen
      if (d.gpsS != null) {
        const diff = d.gpsS - d.s;
        d.s = Math.abs(diff) > 400 ? d.gpsS : d.s + diff * Math.min(1, dt * 2.5);
        d.v += ((d.gpsV || 0) - d.v) * Math.min(1, dt * 2);
      }
    } else if (d.playing) {
      if (state.drive === "auto") {
        d.v += (vAdv - d.v) * Math.min(1, dt * 3);
        d.s += d.v * dt * state.timeScale;
      } else {
        const gas = state.keys.up, brake = state.keys.down;
        if (gas) d.v += 3.2 * dt; else if (brake) d.v -= 7 * dt; else d.v -= 0.35 * dt;
        // Limiter: die erlaubte Höchstgeschwindigkeit wird nie überschritten
        const vMax = d.vLim ? valAt(d, d.vLim, d.s) : 80 / 3.6;
        d.v = Math.max(0, Math.min(d.v, vMax));
        d.s += d.v * dt;
      }
      d.elapsed += dt * (state.drive === "auto" ? state.timeScale : 1);
      if (d.s >= d.length - 0.5) { d.s = d.length - 0.5; finish(d); }
    }
    // Schräglage (Töff)
    const k = valAt(d, d.m.curv, d.s);
    let lean = 0;
    if (state.vehicle === "moto") lean = Math.max(-0.7, Math.min(0.7, Math.atan((d.v * d.v * k) / 9.81)));
    // Schräglage gedämpft (kein Zappeln)
    d.lean = d.lean == null ? lean : d.lean + (lean - d.lean) * Math.min(1, dt * 3.5);
    lean = d.lean;
    const fr = frameAt(d, d.s, lean);
    state.vehFrame = fr;
    const mtx = new C.Matrix3();
    C.Matrix3.setColumn(mtx, 0, fr.f, mtx);
    C.Matrix3.setColumn(mtx, 1, fr.left, mtx);
    C.Matrix3.setColumn(mtx, 2, fr.up, mtx);
    state.vehQuat = C.Quaternion.fromRotationMatrix(mtx);
    updateCamera(fr, d, dt, lean);
    updateHud(vAdv);
  }

  // ---------- Live-Navigation ----------
  async function startNav() {
    const d = state.active;
    if (!d) return;
    if (!navigator.geolocation) { toast("GPS ist auf diesem Gerät nicht verfügbar."); return; }
    setSeg("driveSeg", "drive", "nav");
    $("tlSel").disabled = true;
    d.playing = true;
    $("playBtn").textContent = state.voice ? "🔊" : "🔈";
    $("playBtn").title = "Sprachansagen ein/aus";
    toast("Navigation aktiv – Bildschirm bleibt an. Kurvenansagen per Lautsprecher-Knopf.");
    d.navWatch = navigator.geolocation.watchPosition((pos) => onGps(pos), (err) => toast("GPS: " + (err.message || "kein Signal")), { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
    try { if (navigator.wakeLock) d.wakeLock = await navigator.wakeLock.request("screen"); } catch (e) { /* nicht unterstützt */ }
  }
  function stopNav() {
    const d = state.active;
    if (!d) return;
    if (d.navWatch != null) navigator.geolocation.clearWatch(d.navWatch);
    d.navWatch = null;
    if (d.wakeLock) { d.wakeLock.release().catch(() => {}); d.wakeLock = null; }
    $("playBtn").title = "Start/Pause (Leertaste)";
    $("playBtn").textContent = d.playing ? "⏸" : "▶";
    $("tlSel").disabled = false;
    state.offRoute = false;
  }
  function onGps(pos) {
    const d = state.active;
    if (!d || state.drive !== "nav") return;
    const lon = pos.coords.longitude, lat = pos.coords.latitude;
    // nächster Routenpunkt, zuerst in der Nähe der letzten Position suchen
    const i0 = findIndex(d, d.s);
    let bi = -1, bd = Infinity;
    const scan = (a, b) => { for (let i = Math.max(0, a); i < Math.min(d.coords.length, b); i++) { const dd = M.segDist(d.coords[i], [lon, lat]); if (dd < bd) { bd = dd; bi = i; } } };
    scan(i0 - 200, i0 + 800);
    if (bd > 150) scan(0, d.coords.length);
    d.gpsS = d.m.s[bi];
    d.gpsV = pos.coords.speed != null && isFinite(pos.coords.speed) ? pos.coords.speed : d.gpsV || 0;
    const off = bd > 80;
    if (off !== state.offRoute) {
      state.offRoute = off;
      if (off) {
        const w = $("warn");
        w.className = "warn danger";
        w.innerHTML = `<span class="arrow">⚠</span><div>Abseits der Route (${fmt(bd)} m)<small><button class="btn small" id="reroute">↻ Neu berechnen</button></small></div>`;
        $("reroute").onclick = () => reroute(lon, lat);
      }
    }
  }
  function reroute(lon, lat) {
    const d = state.active;
    if (!d || d.parts[0].id !== "plan") return;
    const r = planner.result;
    // verbleibende Punkte hinter der aktuellen Position
    const rest = planner.points.filter((p, i) => i > 0 && r.waypoints.some((w) => w.name === p.name && w.km * 1000 > d.s + 200));
    const target = planner.mode === "round" ? [planner.points[0]] : rest.length ? rest : [planner.points[planner.points.length - 1]];
    planner.mode = "ab";
    planner.points = [{ lon, lat, name: "Mein Standort" }].concat(target);
    planner.navAfter = true;
    stopDrive(true);
    showTab("planner");
    renderPlanner();
    recompute();
    toast("Route wird neu berechnet …");
  }
  let spoken = new Set();
  function announce(text, key) {
    if (spoken.has(key)) return;
    spoken.add(key);
    if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
    if (!state.voice || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "de-CH";
    speechSynthesis.speak(u);
  }

  function finish(d) {
    setPlaying(false);
    if (document.querySelector(".finish")) return;
    const box = document.createElement("div");
    box.className = "finish";
    const pins = d.m.hairpinList.length;
    box.innerHTML = `<h2>🏁 Ziel erreicht</h2>
      <p>${d.name}: ${fmt(d.length / 1000, 1)} km, ${pins} Kehren gemeistert.</p>
      ${state.drive === "self" ? `<p>Fahrzeit ${fmtTime(d.elapsed)} · ${d.errors ? `⚠ ${d.errors}× zu schnell in eine Kurve` : "✓ alle Kurven sauber gefahren"}</p>` : ""}
      <div class="btn-row"><button class="btn primary" id="finAgain">↺ Nochmals</button><button class="btn" id="finClose">Zur Übersicht</button></div>`;
    document.body.appendChild(box);
    $("finAgain").onclick = () => { box.remove(); d.s = 0; d.v = 0; d.elapsed = 0; d.errors = 0; d.warned.clear(); setPlaying(true); };
    $("finClose").onclick = () => { box.remove(); exitDrive(); };
  }

  // ---------- HUD ----------
  let hudT = 0;
  function updateHud(vAdv) {
    const d = state.active;
    if (!d) return;
    const now = performance.now();
    const kmh = d.v * 3.6;
    $("spd").textContent = fmt(kmh);
    // Kurvenwarnung
    const look = Math.max(160, d.v * 9);
    const nextCurve = d.m.curveList.find((c) => c.s1 > d.s && c.s0 - d.s < look);
    let tooFast = false;
    if (state.drive === "self") {
      // empfohlenes Tempo in den nächsten 40 m
      let vmin = 1e9;
      for (let x = 0; x <= 40; x += 10) vmin = Math.min(vmin, valAt(d, d.prof.v, Math.min(d.length, d.s + x)));
      tooFast = d.v > vmin * 1.25 + 1.5 && d.v > 8;
      const key = nextCurve ? nextCurve.i0 : -1;
      if (tooFast && nextCurve && !d.warned.has(key) && nextCurve.s0 - d.s < 30) { d.warned.add(key); d.errors++; }
    }
    // Tempolimit-Schild und Ortstafel
    const limNow = d.lim ? Math.round(valAt(d, d.lim.limit, d.s)) : 80;
    const ls = $("limSign");
    if (ls.textContent !== String(limNow)) ls.textContent = limNow;
    const town = d.lim ? PFZones.Zones.townAt(d.lim, d.s) : null;
    if ((town && town.name) !== d.townShown) {
      d.townShown = town && town.name;
      const ts = $("townSign");
      if (town) { ts.innerHTML = `<b>${escapeHtml(town.name)}</b><small>Innerorts · 50</small>`; ts.className = "town-sign show"; clearTimeout(state.townT); state.townT = setTimeout(() => { ts.className = "town-sign"; }, 4500); }
      else ts.className = "town-sign";
      if (town && state.drive === "nav") announce(`${town.name}. Tempo 50`, "town" + town.s0);
    }
    if (d.pause && !d.pauseSaid && d.s > d.pause.s - 1200 && d.s < d.pause.s) {
      d.pauseSaid = true;
      toast(`☕ Pause in ${fmt(Math.max(100, Math.round((d.pause.s - d.s) / 100) * 100))} m: ${d.pause.name}`);
      if (state.drive === "nav") announce(`Pause in einem Kilometer: ${d.pause.name}`, "pause");
    }
    const overLimit = (state.drive === "nav" ? (d.gpsV || 0) * 3.6 : kmh) > limNow + 3;
    ls.classList.toggle("over", overLimit);
    if (overLimit && state.drive === "nav") announce(`Achtung, Höchstgeschwindigkeit ${limNow}`, "lim" + Math.floor(d.s / 500));
    $("spd").parentElement.classList.toggle("fast", tooFast || overLimit);
    if (nextCurve) {
      const dist = Math.max(0, nextCurve.s0 - d.s);
      let vrec = 1e9;
      for (let i = nextCurve.i0; i <= nextCurve.i1; i++) vrec = Math.min(vrec, d.prof.v[i]);
      const hp = nextCurve.hairpin;
      const pinNo = hp ? d.m.hairpinList.filter((h) => h.i0 <= nextCurve.i1).length : 0;
      const arrow = hp ? (nextCurve.dir === "links" ? "⤺" : "⤻") : nextCurve.dir === "links" ? "↰" : "↱";
      if (state.drive === "nav" && hp && dist < 220 && !state.offRoute) announce(`Kehre ${nextCurve.dir} in ${Math.round(dist / 50) * 50} Metern`, nextCurve.i0);
      const w = state.offRoute ? document.createElement("div") : $("warn");
      w.className = "warn" + (hp ? " hairpin" : "") + (tooFast ? " danger" : "");
      w.innerHTML = `<span class="arrow">${arrow}</span><div>${tooFast ? "Zu schnell! Bremsen" : hp ? `Kehre ${pinNo}/${d.m.hairpinList.length} ${nextCurve.dir}` : `${nextCurve.dir === "links" ? "Links" : "Rechts"}kurve ${Math.round(nextCurve.angle)}°`}
        <small>${dist > 5 ? `in ${fmt(Math.round(dist / 10) * 10)} m · ` : "jetzt · "}empfohlen ${fmt(Math.round(vrec * 3.6 / 5) * 5)} km/h</small></div>`;
    } else if (!state.offRoute) $("warn").className = "warn hidden";

    if (now - hudT < 120) return;
    hudT = now;
    $("hKm").textContent = `${fmt(d.s / 1000, 1)} / ${fmt(d.length / 1000, 1)} km`;
    const h = valAt(d, d.m.h, d.s);
    $("hAlt").textContent = `${fmt(h)} m`;
    const h2 = valAt(d, d.m.h, Math.min(d.length, d.s + 50)), h1 = valAt(d, d.m.h, Math.max(0, d.s - 50));
    const span = Math.min(d.length, d.s + 50) - Math.max(0, d.s - 50);
    const g = span > 10 ? ((h2 - h1) / span) * 100 : 0;
    $("hGrade").textContent = `${g >= 0 ? "↗" : "↘"} ${fmt(Math.abs(g), 0)} %`;
    const passed = d.m.hairpinList.filter((x) => x.s <= d.s).length;
    $("hPins").textContent = `${passed} / ${d.m.hairpinList.length}`;
    const remain = d.prof.time[d.prof.time.length - 1] - valAt(d, d.prof.time, d.s);
    $("hEta").textContent = state.drive === "auto" ? fmtTime(remain / state.timeScale) : fmtTime(remain);
    const nxt = d.wps.find((x) => x.s > d.s + 50);
    $("hudNext").textContent = nxt ? `→ ${nxt.name} in ${fmt((nxt.s - d.s) / 1000, 1)} km (${fmt(nxt.h)} m)` : "→ Ziel";
    drawProfileMarker();
  }

  // ---------- Höhenprofil ----------
  let profileImg = null;
  function drawProfile() {
    const d = state.active;
    const cv = $("profile");
    const dpr = window.devicePixelRatio || 1;
    const W = cv.clientWidth || 600, H = 70;
    cv.width = W * dpr; cv.height = H * dpr;
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const hs = d.m.h;
    let lo = Infinity, hi = -Infinity;
    for (const x of hs) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
    lo -= 40; hi += 60;
    const X = (s) => (s / d.length) * W, Y = (h) => H - 4 - ((h - lo) / (hi - lo)) * (H - 18);
    const grd = ctx.createLinearGradient(0, 0, 0, H);
    grd.addColorStop(0, "rgba(255,107,26,.55)"); grd.addColorStop(1, "rgba(255,107,26,.05)");
    ctx.beginPath(); ctx.moveTo(0, H);
    const step = Math.max(1, Math.floor(hs.length / W));
    for (let i = 0; i < hs.length; i += step) ctx.lineTo(X(d.m.s[i]), Y(hs[i]));
    ctx.lineTo(W, H); ctx.closePath(); ctx.fillStyle = grd; ctx.fill();
    ctx.beginPath();
    for (let i = 0; i < hs.length; i += step) (i ? ctx.lineTo : ctx.moveTo).call(ctx, X(d.m.s[i]), Y(hs[i]));
    ctx.strokeStyle = "#ff6b1a"; ctx.lineWidth = 1.5; ctx.stroke();
    // Ortschaften (Innerorts 50) als helle Bänder
    if (d.lim) {
      ctx.fillStyle = "rgba(255,255,255,.10)";
      d.lim.towns.forEach((t) => ctx.fillRect(X(t.s0), 14, Math.max(1.5, X(t.s1) - X(t.s0)), H - 14));
    }
    // Kehren
    ctx.fillStyle = "#ffd2b8";
    d.m.hairpinList.forEach((x) => { ctx.fillRect(X(x.s) - 0.5, 0, 1, 5); });
    // Übergänge zwischen Etappen
    ctx.strokeStyle = "rgba(255,204,51,.7)"; ctx.setLineDash([3, 3]);
    d.jumps.forEach((j) => { ctx.beginPath(); ctx.moveTo(X(j.s), 0); ctx.lineTo(X(j.s), H); ctx.stroke(); });
    ctx.setLineDash([]);
    // Etappen
    ctx.font = "10px Inter, sans-serif"; ctx.fillStyle = "#c5d1e0"; ctx.textAlign = "center";
    let lastX = -100;
    d.wps.forEach((w) => {
      const x = Math.max(20, Math.min(W - 20, X(w.s)));
      if (x - lastX < 60) return;
      lastX = x;
      ctx.fillText(w.name.length > 14 ? w.name.slice(0, 13) + "…" : w.name, x, 12);
    });
    profileImg = ctx.getImageData(0, 0, cv.width, cv.height);
    state.profScale = { X, Y, W, H, dpr };
  }
  function drawProfileMarker() {
    const d = state.active;
    if (!d || !profileImg) return;
    const cv = $("profile");
    const ctx = cv.getContext("2d");
    ctx.putImageData(profileImg, 0, 0);
    const { X, Y, H } = state.profScale;
    const x = X(d.s), y = Y(valAt(d, d.m.h, d.s));
    ctx.strokeStyle = "rgba(255,255,255,.6)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fill();
  }

  // =====================================================================
  //  Bedienung
  // =====================================================================
  function setSeg(id, key, val) {
    document.querySelectorAll(`#${id} button`).forEach((b) => b.classList.toggle("active", b.dataset[key] === val));
  }
  let toastT;
  function toast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.add("hidden"), 3800);
  }
  /* Zurück-Taste / Wischgeste (Handy): schliesst Fahrt bzw. Detail statt die App zu verlassen */
  let ignorePop = false;
  function pushNav(kind) {
    if (!(history.state && history.state.pf === kind)) history.pushState({ pf: kind }, "", location.href);
  }
  function popNav(kind) {
    if (history.state && history.state.pf === kind) { ignorePop = true; history.back(); }
  }
  window.addEventListener("popstate", () => {
    if (ignorePop) { ignorePop = false; return; }
    if (state.active) { exitDrive(true); return; }
    if (!$("tab-detail").classList.contains("hidden")) { showTab("list"); flyHome(); return; }
    if (document.body.classList.contains("sheet-full")) document.body.classList.remove("sheet-full");
  });

  function setUrl(p) {
    const u = new URL(location.href);
    ["strecke", "tour", "p"].forEach((k) => u.searchParams.delete(k));
    Object.entries(p).forEach(([k, v]) => v && u.searchParams.set(k, v));
    history.replaceState(history.state, "", u); // Marke für die Zurück-Taste behalten
  }
  function exitDrive(fromPop) {
    const d = state.active;
    if (!fromPop) popNav("drive");
    stopDrive();
    if (d && d.parts[0].id === "plan") { showTab("planner"); fitPlan(); }
    else if (d && d.parts.length === 1) showDetail(d.parts[0].id, true);
    else { showTab("list"); flyHome(); }
  }

  function bindUi() {
    document.querySelectorAll(".tab").forEach((t) => (t.onclick = () => showTab(t.dataset.tab)));
    $("badgeFilter").onclick = (e) => {
      const b = e.target.closest(".chip"); if (!b) return;
      state.filter.badge = b.dataset.badge;
      $("badgeFilter").querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c === b));
      renderList();
    };
    $("regionFilter").onclick = (e) => {
      const b = e.target.closest(".chip"); if (!b || b.disabled) return;
      state.filter.region = b.dataset.region;
      $("regionFilter").querySelectorAll(".chip").forEach((c) => c.classList.toggle("active", c === b));
      renderList();
    };
    $("sortSel").onchange = (e) => { state.sort = e.target.value; renderList(); };
    $("routeList").onclick = (e) => { const c = e.target.closest(".card"); if (c) showDetail(c.dataset.id, true); };
    $("routeList").onmouseover = (e) => {
      const c = e.target.closest(".card");
      state.overview.forEach((en) => {
        if (!en.polyline) return;
        const id = en.properties.routeId.getValue();
        en.polyline.width = c && id === c.dataset.id ? 10 : 5;
      });
    };
    $("sideToggle").onclick = () => { document.body.classList.add("side-closed"); $("sideOpen").classList.remove("hidden"); };
    $("sideOpen").onclick = () => { document.body.classList.remove("side-closed"); $("sideOpen").classList.add("hidden"); };
    $("homeBtn").onclick = () => { if (state.active) exitDrive(); showTab("list"); flyHome(); setUrl({}); };

    // Planer
    $("planMode").onclick = (e) => { const b = e.target.closest("button"); if (b) actions.setMode(b.dataset.mode); };
    $("profSeg").onclick = (e) => { const b = e.target.closest("button"); if (b) actions.setProfile(b.dataset.prof); };
    $("roundUnit").onclick = (e) => { const b = e.target.closest("button"); if (b) actions.setUnit(b.dataset.unit); };
    $("roundVal").oninput = (e) => actions.setVal(parseFloat(e.target.value));
    $("dirSeg").onclick = (e) => { const b = e.target.closest("button"); if (b) setRoundOpt("dir", b.dataset.dir === "" ? null : +b.dataset.dir); };
    $("onlyCH").onchange = (e) => setRoundOpt("onlyCH", e.target.checked);
    $("pauseOn").onchange = (e) => setRoundOpt("pause", e.target.checked);
    $("loudOn").onchange = (e) => { planner.loud = e.target.checked; savePrefs(); planner.suggestKey = null; renderPlanner(); recompute(); };
    $("winterOn").onchange = (e) => { planner.winter = e.target.checked; savePrefs(); planner.suggestKey = null; renderPlanner(); recompute(); };
    $("minHSeg").onclick = (e) => { const b = e.target.closest("button"); if (b) setRoundOpt("minH", +b.dataset.h); };
    $("stichOn").onchange = (e) => setRoundOpt("stich", e.target.checked);
    $("stichList").onclick = (e) => { const b = e.target.closest("[data-stich]"); if (b) actions.toggleVia("stichSel", b.dataset.stich); };
    $("hinList").onclick = (e) => { const b = e.target.closest("[data-hin]"); if (b) actions.toggleVia("hin", b.dataset.hin); };
    $("backList").onclick = (e) => { const b = e.target.closest("[data-back]"); if (b) actions.toggleVia("back", b.dataset.back); };
    $("layerToggle").onclick = () => $("layerBar").classList.toggle("open");
    $("nearSuggest").onclick = (e) => {
      if (e.target.closest("#nearLocate")) return locateForExplore(false);
      const b = e.target.closest("[data-near]");
      if (b) { planner.needRecompute = false; showTab("planner"); pickSuggestion(b.dataset.near); return; }
      const c = e.target.closest("[data-classic]"); if (c) showDetail(c.dataset.classic, true);
    };
    // Standort schon freigegeben → Runden ab hier gleich in «Entdecken» zeigen (ohne Nachfrage)
    if (navigator.permissions && navigator.geolocation) {
      navigator.permissions.query({ name: "geolocation" }).then((st) => { if (st.state === "granted") locateForExplore(true); else drawNear(); }).catch(() => drawNear());
    } else drawNear();
    $("roundSuggest").onclick = (e) => {
      const st = e.target.closest("[data-step]"); if (st) return setSugH(planner.sugH + parseFloat(st.dataset.step));
      const b = e.target.closest("[data-sug]"); if (b) return pickSuggestion(b.dataset.sug);
      const c = e.target.closest("[data-classic]"); if (c) showDetail(c.dataset.classic, true);
    };
    $("ctaRound").onclick = () => {
      showTab("planner"); actions.setMode("round");
      if (document.body.classList.contains("sheet-peek")) document.body.classList.remove("sheet-peek");
      if (!planner.points.length) {
        toast("Start setzen: auf die Karte tippen, Ort suchen oder ◎ für deinen Standort");
        setTimeout(() => { const i = document.querySelector('#planPoints input[data-i="0"]'); if (i) i.focus(); }, 200);
      }
    };
    $("chainList").onclick = (e) => { const b = e.target.closest("[data-chain]"); if (b) actions.toggleChain(b.dataset.chain); };
    $("chainRound").onchange = (e) => actions.setChainRound(e.target.checked);
    $("passCollect").onchange = (e) => { planner.passCollect = e.target.checked; recompute(); };
    $("addVia").onclick = () => {
      if (planner.points.length < 2) return toast("Zuerst Start und Ziel setzen.");
      toast("Tippe auf die Karte für das Zwischenziel.");
      planner.nextIsVia = true;
    };
    $("addPass").onclick = () => $("passPicker").classList.toggle("hidden");
    $("gravelSeg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; planner.gravel = b.dataset.g; savePrefs(); planner.sugCache.clear(); renderPlanner(); recompute(); };
    $("backAt").onchange = (e) => {
      planner.backAt = e.target.value || "";
      if (planner.backAt && !hoursUntil(planner.backAt)) toast("Diese Zeit ist schon vorbei oder zu knapp – mindestens 30 min ab jetzt.");
      applyBackAt(); planner.suggestKey = null; savePrefs(); renderPlanner(); recompute();
    };
    $("backAtClear").onclick = () => { planner.backAt = ""; savePrefs(); renderPlanner(); };
    $("abProf").onclick = (e) => { const b = e.target.closest("button"); if (b) actions.setProfile(b.dataset.prof); };
    $("swapAB").onclick = () => {
      if (planner.points.length < 2) return toast("Zuerst Start und Ziel setzen.");
      planner.points.reverse();
      renderPlanner(); recompute();
    };
    $("planResult").addEventListener("toggle", (e) => { if (e.target.matches("details.steps")) planner.stepsOpen = e.target.open; }, true);
    $("passPicker").onclick = (e) => { const b = e.target.closest("[data-pass]"); if (b) { actions.viaPass(b.dataset.pass); $("passPicker").classList.add("hidden"); } };
    $("planPoints").addEventListener("input", (e) => { if (e.target.matches("input[data-i]")) onSearchInput(e.target); });
    $("planPoints").addEventListener("click", (e) => {
      const g = e.target.closest("[data-gps]"); if (g) return useGps(0);
      const d = e.target.closest("[data-del]"); if (d) return actions.removePoint(+d.dataset.del);
      const u = e.target.closest("[data-up]"); if (u) return actions.movePoint(+u.dataset.up, -1);
    });
    $("planPoints").addEventListener("focusout", (e) => setTimeout(() => {
      if (!$("planPoints").contains(document.activeElement)) $("planPoints").querySelectorAll(".sugg").forEach((x) => x.remove());
    }, 200));
    $("planResult").onclick = (e) => {
      const v = e.target.closest("[data-var]");
      if (v) return actions.selectVariant(+v.dataset.var);
      const st = e.target.closest("[data-act=step]");
      if (st && planner.result) {
        const c = planner.result.coords[+st.dataset.i];
        if (c) state.viewer.camera.flyTo({ destination: C.Cartesian3.fromDegrees(c[0], c[1] - 0.025, (c[2] || 1000) + 2500), orientation: { heading: 0, pitch: C.Math.toRadians(-50), roll: 0 }, duration: 1.2 });
        return;
      }
      const b = e.target.closest("[data-act]"); if (b && !b.disabled) resultAction(b.dataset.act);
    };
    $("savedList").onclick = (e) => {
      const o = e.target.closest("[data-open]"), rm = e.target.closest("[data-rm]");
      const list = loadSaved();
      if (o) { const x = list.find((y) => y.id === o.dataset.open); if (x) openPlan(x.plan); }
      const oo = e.target.closest("[data-off-open]"), orm = e.target.closest("[data-off-rm]");
      if (orm && confirm("Offline-Gebiet löschen?")) return removeOffline(orm.dataset.offRm);
      if (oo) {
        const x = offlineFor(oo.dataset.offOpen);
        if (x) {
          planner.mode = "round";
          planner.points = [{ lon: (x.bbox[0] + x.bbox[2]) / 2, lat: (x.bbox[1] + x.bbox[3]) / 2, name: x.name }];
          showTab("planner"); renderPlanner(); recompute();
        }
        return;
      }
      if (rm && confirm("Diese Tour löschen?")) { localStorage.setItem(SAVE_KEY, JSON.stringify(list.filter((y) => y.id !== rm.dataset.rm))); renderSaved(); }
    };
    // Bottom-Sheet (Handy): Griff ziehen (rastet ein: klein / halb / gross) oder tippen = nächste Grösse
    const sheet = $("side"), grab = $("grabber");
    const snapTo = (k) => {
      const b = document.body.classList;
      b.toggle("sheet-peek", k === "peek"); b.toggle("sheet-full", k === "full");
    };
    let sDrag = null;
    grab.addEventListener("pointerdown", (e) => {
      if (window.innerWidth > 900) return;
      sDrag = { y: e.clientY, h: sheet.getBoundingClientRect().height, moved: false };
      grab.setPointerCapture(e.pointerId);
      sheet.style.transition = "none";
    });
    grab.addEventListener("pointermove", (e) => {
      if (!sDrag) return;
      const dy = e.clientY - sDrag.y;
      if (Math.abs(dy) > 6) sDrag.moved = true;
      if (sDrag.moved) sheet.style.height = Math.max(110, Math.min(window.innerHeight * 0.92, sDrag.h - dy)) + "px";
    });
    const endDrag = (e) => {
      if (!sDrag) return;
      const d = sDrag; sDrag = null;
      sheet.style.transition = ""; sheet.style.height = "";
      const b = document.body.classList;
      if (!d.moved) { // Tippen
        if (b.contains("sheet-peek")) snapTo("half"); else if (!b.contains("sheet-full")) snapTo("full"); else snapTo("peek");
        return;
      }
      const h = d.h - (e.clientY - d.y), H = window.innerHeight;
      const marks = [["peek", 150], ["half", H * 0.46], ["full", H * 0.88]];
      // Schwung in Zugrichtung bevorzugen
      const target = h + (e.clientY < d.y ? 40 : -40);
      snapTo(marks.reduce((a, m) => (Math.abs(m[1] - target) < Math.abs(a[1] - target) ? m : a))[0]);
    };
    grab.addEventListener("pointerup", endDrag);
    grab.addEventListener("pointercancel", endDrag);
    // Klick auf die Karte setzt Punkte (im Tab «Planen»)
    const mapHandler = new C.ScreenSpaceEventHandler(state.viewer.scene.canvas);
    mapHandler.setInputAction((ev) => {
      if (state.active || currentTab !== "planner") return;
      const ray = state.viewer.camera.getPickRay(ev.position);
      const pos = ray && state.viewer.scene.globe.pick(ray, state.viewer.scene);
      if (!pos) return;
      const c = C.Cartographic.fromCartesian(pos);
      const lon = C.Math.toDegrees(c.longitude), lat = C.Math.toDegrees(c.latitude);
      ensureNetwork().then((net) => {
        const sn = net.snap(lon, lat);
        if (!sn || sn.d > 3000) return toast("Hier gibt es keine befahrbare Strasse im Netz (nur Graubünden).");
        const p = { lon: sn.lon, lat: sn.lat, name: sn.name || `${lat.toFixed(3)}, ${lon.toFixed(3)}` };
        if (planner.nextIsVia) { planner.nextIsVia = false; actions.insertVia(p); }
        else actions.addPoint(p);
        if (window.innerWidth <= 900) document.body.classList.remove("sheet-peek");
      });
    }, C.ScreenSpaceEventType.LEFT_CLICK);

    // Fahrt
    $("playBtn").onclick = () => {
      if (!state.active) return;
      if (state.drive === "nav") { state.voice = !state.voice; $("playBtn").textContent = state.voice ? "🔊" : "🔈"; toast(state.voice ? "Sprachansagen ein" : "Sprachansagen aus"); return; }
      setPlaying(!state.active.playing);
    };
    $("camSeg").onclick = (e) => { const b = e.target.closest("button"); if (b) setCam(b.dataset.cam); };
    $("vehSeg").onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      state.vehicle = b.dataset.veh; setSeg("vehSeg", "veh", state.vehicle);
      if (state.active) {
        state.active.prof = speedProf(state.active.coords, state.active.m, VEH[state.vehicle]);
        buildVehicle(); setVehicleShow(state.cam !== "cockpit");
      }
    };
    $("driveSeg").onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.drive === "nav" && state.drive !== "nav") { state.drive = "nav"; startNav(); }
      else if (b.dataset.drive !== "nav" && state.drive === "nav") stopNav();
      state.drive = b.dataset.drive; setSeg("driveSeg", "drive", state.drive);
      document.body.dataset.drive = state.drive;
      $("tlSel").disabled = state.drive === "self";
      if (state.drive === "self") toast("↑/W = Gas, ↓/S = Bremse – auf dem Handy die Bildschirmhälften gedrückt halten.");
    };
    $("tlSel").onchange = (e) => (state.timeScale = parseFloat(e.target.value));
    $("exitDrive").onclick = () => exitDrive();
    $("profile").onclick = (e) => {
      const d = state.active; if (!d) return;
      const r = e.target.getBoundingClientRect();
      d.s = ((e.clientX - r.left) / r.width) * d.length;
      d.v = valAt(d, d.prof.v, d.s);
      state.camPos = null;
      document.querySelectorAll(".finish").forEach((x) => x.remove());
    };
    window.addEventListener("resize", () => state.active && drawProfile());

    // Tastatur
    const keyMap = { ArrowUp: "up", KeyW: "up", ArrowDown: "down", KeyS: "down" };
    window.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
      if (keyMap[e.code]) { state.keys[keyMap[e.code]] = true; if (state.active) e.preventDefault(); }
      if (!state.active) return;
      if (e.code === "Space") { e.preventDefault(); setPlaying(!state.active.playing); }
      if (e.code === "Escape") exitDrive();
      const cams = { Digit1: "cockpit", Digit2: "chase", Digit3: "drone", Digit4: "free" };
      if (cams[e.code]) setCam(cams[e.code]);
      if (state.drive === "self" && keyMap[e.code] === "up" && !state.active.playing) setPlaying(true);
    });
    window.addEventListener("keyup", (e) => { if (keyMap[e.code]) state.keys[keyMap[e.code]] = false; });

    // Umschauen per Maus/Finger (Cockpit/Verfolger/Drohne)
    const cv = state.viewer.scene.canvas;
    let drag = null;
    cv.addEventListener("pointerdown", (e) => {
      if (!state.active || state.cam === "free") return;
      if (state.drive === "self" && e.pointerType === "touch") {
        state.keys[e.clientY < window.innerHeight / 2 ? "up" : "down"] = true;
        if (!state.active.playing) setPlaying(true);
        drag = { touchDrive: true };
        return;
      }
      drag = { x: e.clientX, y: e.clientY, yaw: state.look.yaw, pitch: state.look.pitch };
    });
    window.addEventListener("pointermove", (e) => {
      if (!drag || drag.touchDrive) return;
      state.look.yaw = drag.yaw - (e.clientX - drag.x) * 0.006;
      state.look.pitch = Math.max(-0.9, Math.min(0.9, drag.pitch + (e.clientY - drag.y) * 0.004));
    });
    window.addEventListener("pointerup", () => {
      if (drag && drag.touchDrive) { state.keys.up = false; state.keys.down = false; }
      drag = null;
    });
    cv.addEventListener("dblclick", () => { state.look = { yaw: 0, pitch: 0 }; });
  }

  // =====================================================================
  //  Start
  // =====================================================================
  async function main() {
    if (!C) {
      $("loading").innerHTML = "<p>Die 3D-Bibliothek konnte nicht geladen werden. Bitte Internetverbindung prüfen.</p>";
      return;
    }
    try {
      await loadData();
      loadModelCfg();
      initViewer();
    } catch (e) {
      console.error(e);
      $("loading").innerHTML = `<p>Fehler beim Start: ${e.message}.<br>Unterstützt dein Browser WebGL?</p>`;
      return;
    }
    renderRegions();
    // Link-Parameter sofort lesen – bevor eigene Planungen (z. B. per Standort) die Adresszeile ändern
    const q = new URLSearchParams(location.search);
    bindUi();
    flyHome(true);
    $("loading").classList.add("hidden");
    await computeOffset();
    renderList();
    renderPlanner();
    // Link-Parameter
    if (q.get("p")) {
      openPlan(q.get("p"));
    } else if (q.get("tour")) {
      const parts = q.get("tour").split(",").map((x) => ({ id: x.replace(/-r$/, ""), rev: /-r$/.test(x) })).filter((p) => state.byId[p.id]);
      if (parts.length) startDrive(parts, "auto", 0, false);
    } else if (q.get("strecke") && state.byId[q.get("strecke")]) {
      showDetail(q.get("strecke"), true);
      if (q.get("fahrt") !== null) startDrive([{ id: q.get("strecke"), rev: false }], "auto", 0, false);
    }
    if (window.innerWidth <= 900) document.body.classList.add("sheet-peek");
    window.__pf = state; // für Tests
  }
  main();
})();

/* Offline-Zwischenspeicher (sw.js): App und Daten bleiben im Funkloch verfügbar */
if ("serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
