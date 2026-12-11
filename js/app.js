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
  };
  const VEH = {
    moto: { cruise: 80 / 3.6, aLat: 3.0, eye: 1.45, chase: [9, 3.2], label: "Töff" },
    cabrio: { cruise: 80 / 3.6, aLat: 2.4, eye: 1.15, chase: [14, 4.5], label: "Cabrio" },
  };

  const state = {
    routes: [], byId: {}, viewer: null, offset: null,
    filter: { badge: "", region: "" }, sort: "default",
    active: null, // { route(obj), m, prof, pos[], s, v, playing }
    cam: "chase", vehicle: "moto", drive: "auto", timeScale: 5,
    keys: {}, look: { yaw: 0, pitch: 0 }, camPos: null,
    plan: [], // [{id, rev}]
    overview: [], tiles: {},
  };

  // =====================================================================
  //  Daten
  // =====================================================================
  async function loadData() {
    const res = await fetch("data/routes.json");
    const data = await res.json();
    for (const r of data.routes) {
      const info = INFO.passes[r.id] || { region: "GR", pass: r.name, height: r.maxH, winter: "–", notes: [] };
      r.info = info;
      r.region = info.region;
      r.m = M.analyze(r.coords);
      r.time = { moto: M.speedProfile(r.coords, r.m, VEH.moto).total, cabrio: M.speedProfile(r.coords, r.m, VEH.cabrio).total };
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
      const top = r.coords[r.m.summitIndex];
      state.overview.push(ents.add({
        position: C.Cartesian3.fromDegrees(top[0], top[1], (top[2] || 0) + state.offset + 30),
        point: { pixelSize: 11, color: col, outlineColor: C.Color.WHITE, outlineWidth: 2, disableDepthTestDistance: Number.POSITIVE_INFINITY },
        label: {
          text: `${r.info.pass}\n${r.m.hairpins} Kehren · ${fmt(r.info.height)} m`,
          font: "600 13px Inter, Segoe UI, sans-serif", fillColor: C.Color.WHITE, outlineColor: C.Color.fromCssColorString("#0e1622"),
          outlineWidth: 4, style: C.LabelStyle.FILL_AND_OUTLINE, pixelOffset: new C.Cartesian2(0, -24),
          disableDepthTestDistance: Number.POSITIVE_INFINITY, showBackground: false,
          distanceDisplayCondition: new C.DistanceDisplayCondition(0, 600000),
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
        <div class="ft">${r.from} → ${r.to}</div>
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

  function showTab(tab) {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === tab));
    $("tab-list").classList.toggle("hidden", tab !== "list");
    $("tab-planner").classList.toggle("hidden", tab !== "planner");
    $("tab-detail").classList.add("hidden");
    if (tab === "planner") renderPlanner();
  }

  function showDetail(id, fly) {
    const r = state.byId[id];
    if (!r) return;
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === "list"));
    $("tab-list").classList.add("hidden");
    $("tab-planner").classList.add("hidden");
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
        <button class="btn ghost" data-plan="${r.id}">＋ Tourplaner</button>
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
      <p class="disclaimer">Messwerte aus swisstopo-Daten berechnet (Kurven ab 35°, Kehren ab 150° Richtungsänderung). Sperrzeiten sind Erfahrungswerte – aktuelle Passzustände vor der Fahrt prüfen. Fahrzeit ohne Pausen bei angepasstem Tempo, max. 80 km/h.</p>
    </div>`;
    $("backBtn").onclick = () => { showTab("list"); if (!state.active) flyHome(); };
    d.querySelectorAll("[data-go]").forEach((b) => (b.onclick = () => startDrive([{ id: r.id, rev: false }], b.dataset.go)));
    d.querySelector("[data-plan]").onclick = () => { addToPlan(r.id); showTab("planner"); };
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
  //  Tourplaner
  // =====================================================================
  function addToPlan(id) {
    // Richtung automatisch passend zur vorherigen Etappe wählen
    const r = state.byId[id];
    let rev = false;
    if (state.plan.length) {
      const prevEnd = endOf(state.plan[state.plan.length - 1]);
      rev = M.segDist(prevEnd, r.coords[r.coords.length - 1]) < M.segDist(prevEnd, r.coords[0]);
    }
    state.plan.push({ id, rev });
    renderPlanner();
    toast(`${r.name} zum Tourplaner hinzugefügt`);
  }
  const startOf = (p) => { const c = state.byId[p.id].coords; return p.rev ? c[c.length - 1] : c[0]; };
  const endOf = (p) => { const c = state.byId[p.id].coords; return p.rev ? c[0] : c[c.length - 1]; };

  function planSummary() {
    const veh = $("planVehicle").value;
    const pause = parseFloat($("planPause").value) * 60;
    let km = 0, pins = 0, climb = 0, t = 0, transfer = 0, transferT = 0;
    const gaps = [];
    state.plan.forEach((p, i) => {
      const r = state.byId[p.id];
      km += r.m.lengthKm; pins += r.m.hairpins; climb += p.rev ? r.m.descent : r.m.climb;
      t += r.time[veh] + pause;
      if (i > 0) {
        const g = M.segDist(endOf(state.plan[i - 1]), startOf(p)) / 1000;
        gaps.push(g);
        if (g > 1.5) { transfer += g * 1.35; transferT += (g * 1.35) / 55 * 3600; }
      }
    });
    return { km, pins, climb, t: t + transferT, transfer, gaps };
  }

  function renderPlanner() {
    const list = $("planList");
    const sum = planSummary();
    if (!state.plan.length) {
      list.innerHTML = `<li class="plan-empty">Noch keine Pässe gewählt. Tipp: mit einem Pass starten und dann einen anschliessenden hinzufügen.</li>`;
    } else {
      list.innerHTML = state.plan.map((p, i) => {
        const r = state.byId[p.id];
        const gap = i > 0 ? sum.gaps[i - 1] : 0;
        const gapHtml = i > 0 ? `<li class="gap ${gap <= 1.5 ? "ok" : ""}">${gap <= 1.5 ? "✓ direkter Anschluss" : `↝ Verbindungsstrecke ca. ${fmt(gap * 1.35)} km (wird im 3D übersprungen)`}</li>` : "";
        return `${gapHtml}<li>
          <span class="nm">${i + 1}. ${r.name}<small>${p.rev ? r.to : r.from} → ${p.rev ? r.from : r.to} · ${fmt(r.m.lengthKm, 1)} km · ${r.m.hairpins} Kehren</small></span>
          <button data-act="rev" data-i="${i}" title="Richtung umkehren">⇄</button>
          <button data-act="up" data-i="${i}" title="nach oben" ${i === 0 ? "disabled" : ""}>↑</button>
          <button data-act="del" data-i="${i}" title="entfernen">✕</button>
        </li>`;
      }).join("");
    }
    $("planStats").innerHTML = state.plan.length ? `
      <div><b>${fmt(sum.km + sum.transfer)}</b>km total</div>
      <div><b>${sum.pins}</b>Kehren</div>
      <div><b>${fmt(sum.climb)}</b>Hm ↑</div>
      <div><b>${fmtTime(sum.t)}</b>Fahrzeit inkl. Pausen</div>
      <div><b>${state.plan.length}</b>Pässe</div>
      <div><b>${fmt(sum.transfer)}</b>km Verbindung</div>` : "";
    ["planDrive", "planShare", "planClear"].forEach((b) => ($(b).disabled = !state.plan.length));
    // Vorschläge: anschliessende Pässe zuerst
    const lastEnd = state.plan.length ? endOf(state.plan[state.plan.length - 1]) : null;
    const cand = state.routes.filter((r) => r.region !== "TOUR").map((r) => {
      const d = lastEnd ? Math.min(M.segDist(lastEnd, r.coords[0]), M.segDist(lastEnd, r.coords[r.coords.length - 1])) / 1000 : 0;
      return { r, d };
    }).sort((a, b) => (lastEnd ? a.d - b.d : score(b.r) - score(a.r)));
    $("planAdd").innerHTML = cand.map(({ r, d }) => `<button data-add="${r.id}"><span>${r.name}</span><small>${lastEnd ? (d < 1.5 ? "✓ schliesst an" : `${fmt(d)} km entfernt`) : `${r.m.hairpins} Kehren · ${fmt(r.m.lengthKm, 0)} km`}</small></button>`).join("");
  }

  function planAction(e) {
    const b = e.target.closest("button[data-act]");
    if (!b) return;
    const i = +b.dataset.i;
    if (b.dataset.act === "del") state.plan.splice(i, 1);
    if (b.dataset.act === "rev") state.plan[i].rev = !state.plan[i].rev;
    if (b.dataset.act === "up" && i > 0) [state.plan[i - 1], state.plan[i]] = [state.plan[i], state.plan[i - 1]];
    renderPlanner();
  }

  // =====================================================================
  //  Fahrt
  // =====================================================================
  function startDrive(parts, drive, startS, autoplay = true) {
    stopDrive(true);
    const d = makeDrive(parts);
    const off = state.offset;
    d.pos = d.coords.map((c) => C.Cartesian3.fromDegrees(c[0], c[1], c[2] + off + 0.15));
    d.prof = M.speedProfile(d.coords, d.m, VEH[state.vehicle]);
    d.s = Math.max(0, Math.min(startS || 0, d.length - 1));
    d.v = 0; d.playing = false; d.errors = 0; d.warned = new Set(); d.idx = 0; d.startTime = 0; d.elapsed = 0;
    state.active = d;
    state.drive = drive === "self" ? "self" : "auto";
    state.camPos = null;
    state.look = { yaw: 0, pitch: 0 };
    document.body.classList.add("drive");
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
  }

  function stopDrive(silent) {
    const d = state.active;
    if (!d) return;
    const ents = state.viewer.entities;
    if (state.routeLine) ents.remove(state.routeLine);
    (state.wpEnts || []).forEach((e) => ents.remove(e));
    (state.vehEnts || []).forEach((e) => ents.remove(e));
    state.routeLine = null; state.wpEnts = []; state.vehEnts = [];
    state.active = null;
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
  function posAt(d, s, out) {
    s = Math.max(0, Math.min(d.length, s));
    const i = findIndex(d, s);
    const j = Math.min(i + 1, d.pos.length - 1);
    const L = d.m.s[j] - d.m.s[i];
    const t = L > 0 ? (s - d.m.s[i]) / L : 0;
    return C.Cartesian3.lerp(d.pos[i], d.pos[j], t, out || new C.Cartesian3());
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
    const a = posAt(d, s - 4), b = posAt(d, s + 4);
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
  const PARTS = {
    moto: [
      { o: [0, 0, 0.62], d: [1.75, 0.32, 0.42], c: "#ff6b1a" },
      { o: [0.35, 0, 0.88], d: [0.6, 0.38, 0.22], c: "#d9520c" },
      { o: [0.72, 0, 0.33], d: [0.64, 0.14, 0.64], c: "#1b1b1b" },
      { o: [-0.72, 0, 0.33], d: [0.66, 0.2, 0.66], c: "#1b1b1b" },
      { o: [-0.12, 0, 1.2], d: [0.42, 0.44, 0.62], c: "#2a3646" },
      { o: [0.08, 0, 1.66], d: [0.3, 0.28, 0.3], c: "#f2f2f2" },
      { o: [0.55, 0, 1.05], d: [0.08, 0.7, 0.06], c: "#888" },
    ],
    cabrio: [
      { o: [0, 0, 0.5], d: [4.3, 1.8, 0.55], c: "#c8102e" },
      { o: [1.35, 0, 0.82], d: [1.4, 1.7, 0.12], c: "#a50d25" },
      { o: [0.45, 0, 1.05], d: [0.06, 1.62, 0.42], c: "#9fd3ff", a: 0.45 },
      { o: [-0.35, 0.42, 0.95], d: [0.5, 0.5, 0.4], c: "#1d1d1d" },
      { o: [-0.35, -0.42, 0.95], d: [0.5, 0.5, 0.4], c: "#1d1d1d" },
      { o: [1.35, 0.82, 0.34], d: [0.68, 0.26, 0.68], c: "#111" },
      { o: [1.35, -0.82, 0.34], d: [0.68, 0.26, 0.68], c: "#111" },
      { o: [-1.35, 0.82, 0.34], d: [0.68, 0.26, 0.68], c: "#111" },
      { o: [-1.35, -0.82, 0.34], d: [0.68, 0.26, 0.68], c: "#111" },
    ],
  };
  function buildVehicle() {
    const ents = state.viewer.entities;
    (state.vehEnts || []).forEach((e) => ents.remove(e));
    state.vehFrame = null;
    const PosProp = C.CallbackPositionProperty || C.CallbackProperty;
    state.vehEnts = PARTS[state.vehicle].map((pt) => ents.add({
      position: new PosProp(() => (state.vehFrame ? localToWorld(state.vehFrame, pt.o[0], pt.o[1], pt.o[2]) : undefined), false),
      orientation: new C.CallbackProperty(() => state.vehQuat, false),
      box: { dimensions: new C.Cartesian3(pt.d[0], pt.d[1], pt.d[2]), material: C.Color.fromCssColorString(pt.c).withAlpha(pt.a || 1) },
    }));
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
      const ahead = Math.max(22, v * 2.4);
      const fa = frameAt(d, Math.min(d.length, d.s + ahead));
      target = C.Cartesian3.add(fa.p, C.Cartesian3.multiplyByScalar(fa.up0, V.eye * 0.75, new C.Cartesian3()), new C.Cartesian3());
      if (state.vehicle === "moto" && lean) {
        upv = C.Cartesian3.normalize(C.Cartesian3.add(C.Cartesian3.multiplyByScalar(fr.up0, Math.cos(lean * 0.7), new C.Cartesian3()),
          C.Cartesian3.multiplyByScalar(fr.left, -Math.sin(lean * 0.7), new C.Cartesian3()), new C.Cartesian3()), new C.Cartesian3());
      }
    } else {
      const [back, hgt] = state.cam === "chase" ? V.chase : [150, 95];
      eye = C.Cartesian3.add(fr.p, C.Cartesian3.multiplyByScalar(fFlat, -back, new C.Cartesian3()), new C.Cartesian3());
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
    // Glätten
    const k = state.cam === "cockpit" ? 1 : 1 - Math.exp(-dt * (state.cam === "chase" ? 6 : 2.5));
    if (!state.camPos || C.Cartesian3.distance(state.camPos, eye) > 2000) state.camPos = C.Cartesian3.clone(eye);
    else C.Cartesian3.lerp(state.camPos, eye, k, state.camPos);
    const dir = C.Cartesian3.normalize(C.Cartesian3.subtract(target, state.camPos, new C.Cartesian3()), new C.Cartesian3());
    const right = C.Cartesian3.normalize(C.Cartesian3.cross(dir, upv, new C.Cartesian3()), new C.Cartesian3());
    const up = C.Cartesian3.cross(right, dir, new C.Cartesian3());
    cam.setView({ destination: state.camPos, orientation: { direction: dir, up } });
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
    if (d.playing) {
      if (state.drive === "auto") {
        d.v += (vAdv - d.v) * Math.min(1, dt * 3);
        d.s += d.v * dt * state.timeScale;
      } else {
        const gas = state.keys.up, brake = state.keys.down;
        if (gas) d.v += 3.2 * dt; else if (brake) d.v -= 7 * dt; else d.v -= 0.35 * dt;
        d.v = Math.max(0, Math.min(d.v, 130 / 3.6));
        d.s += d.v * dt;
      }
      d.elapsed += dt * (state.drive === "auto" ? state.timeScale : 1);
      if (d.s >= d.length - 0.5) { d.s = d.length - 0.5; finish(d); }
    }
    // Schräglage (Töff)
    const k = valAt(d, d.m.curv, d.s);
    let lean = 0;
    if (state.vehicle === "moto") lean = Math.max(-0.7, Math.min(0.7, Math.atan((d.v * d.v * k) / 9.81)));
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
    const w = $("warn");
    let tooFast = false;
    if (state.drive === "self") {
      // empfohlenes Tempo in den nächsten 40 m
      let vmin = 1e9;
      for (let x = 0; x <= 40; x += 10) vmin = Math.min(vmin, valAt(d, d.prof.v, Math.min(d.length, d.s + x)));
      tooFast = d.v > vmin * 1.25 + 1.5 && d.v > 8;
      const key = nextCurve ? nextCurve.i0 : -1;
      if (tooFast && nextCurve && !d.warned.has(key) && nextCurve.s0 - d.s < 30) { d.warned.add(key); d.errors++; }
    }
    $("spd").parentElement.classList.toggle("fast", tooFast);
    if (nextCurve) {
      const dist = Math.max(0, nextCurve.s0 - d.s);
      let vrec = 1e9;
      for (let i = nextCurve.i0; i <= nextCurve.i1; i++) vrec = Math.min(vrec, d.prof.v[i]);
      const hp = nextCurve.hairpin;
      const pinNo = hp ? d.m.hairpinList.filter((h) => h.i0 <= nextCurve.i1).length : 0;
      const arrow = hp ? (nextCurve.dir === "links" ? "⤺" : "⤻") : nextCurve.dir === "links" ? "↰" : "↱";
      w.className = "warn" + (hp ? " hairpin" : "") + (tooFast ? " danger" : "");
      w.innerHTML = `<span class="arrow">${arrow}</span><div>${tooFast ? "Zu schnell! Bremsen" : hp ? `Kehre ${pinNo}/${d.m.hairpinList.length} ${nextCurve.dir}` : `${nextCurve.dir === "links" ? "Links" : "Rechts"}kurve ${Math.round(nextCurve.angle)}°`}
        <small>${dist > 5 ? `in ${fmt(Math.round(dist / 10) * 10)} m · ` : "jetzt · "}empfohlen ${fmt(Math.round(vrec * 3.6 / 5) * 5)} km/h</small></div>`;
    } else w.className = "warn hidden";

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
  function setUrl(p) {
    const u = new URL(location.href);
    u.searchParams.delete("strecke"); u.searchParams.delete("tour");
    Object.entries(p).forEach(([k, v]) => v && u.searchParams.set(k, v));
    history.replaceState(null, "", u);
  }
  function exitDrive() {
    const d = state.active;
    stopDrive();
    if (d && d.parts.length === 1) showDetail(d.parts[0].id, true);
    else { showTab("planner"); flyHome(); }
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
    $("planList").onclick = planAction;
    $("planAdd").onclick = (e) => { const b = e.target.closest("[data-add]"); if (b) addToPlan(b.dataset.add); };
    $("planVehicle").onchange = renderPlanner;
    $("planPause").onchange = renderPlanner;
    $("planClear").onclick = () => { state.plan = []; renderPlanner(); };
    $("planDrive").onclick = () => {
      state.vehicle = $("planVehicle").value; setSeg("vehSeg", "veh", state.vehicle);
      startDrive(state.plan.map((p) => ({ ...p })), "auto");
    };
    $("planShare").onclick = () => {
      const u = new URL(location.href);
      u.searchParams.delete("strecke");
      u.searchParams.set("tour", state.plan.map((x) => x.id + (x.rev ? "-r" : "")).join(","));
      navigator.clipboard?.writeText(u.toString()).then(() => toast("Link zur Tour kopiert"), () => toast(u.toString()));
    };

    // Fahrt
    $("playBtn").onclick = () => state.active && setPlaying(!state.active.playing);
    $("camSeg").onclick = (e) => { const b = e.target.closest("button"); if (b) setCam(b.dataset.cam); };
    $("vehSeg").onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      state.vehicle = b.dataset.veh; setSeg("vehSeg", "veh", state.vehicle);
      if (state.active) {
        state.active.prof = M.speedProfile(state.active.coords, state.active.m, VEH[state.vehicle]);
        buildVehicle(); setVehicleShow(state.cam !== "cockpit");
      }
    };
    $("driveSeg").onclick = (e) => {
      const b = e.target.closest("button"); if (!b) return;
      state.drive = b.dataset.drive; setSeg("driveSeg", "drive", state.drive);
      $("tlSel").disabled = state.drive === "self";
      if (state.drive === "self") toast("↑/W = Gas, ↓/S = Bremse – auf dem Handy die Bildschirmhälften gedrückt halten.");
    };
    $("tlSel").onchange = (e) => (state.timeScale = parseFloat(e.target.value));
    $("exitDrive").onclick = exitDrive;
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
      initViewer();
    } catch (e) {
      console.error(e);
      $("loading").innerHTML = `<p>Fehler beim Start: ${e.message}.<br>Unterstützt dein Browser WebGL?</p>`;
      return;
    }
    renderRegions();
    bindUi();
    flyHome(true);
    $("loading").classList.add("hidden");
    await computeOffset();
    renderList();
    renderPlanner();
    // Link-Parameter
    const q = new URLSearchParams(location.search);
    if (q.get("tour")) {
      const parts = q.get("tour").split(",").map((x) => ({ id: x.replace(/-r$/, ""), rev: /-r$/.test(x) })).filter((p) => state.byId[p.id]);
      if (parts.length) { state.plan = parts; renderPlanner(); showTab("planner"); startDrive(parts, "auto", 0, false); }
    } else if (q.get("strecke") && state.byId[q.get("strecke")]) {
      showDetail(q.get("strecke"), true);
      if (q.get("fahrt") !== null) startDrive([{ id: q.get("strecke"), rev: false }], "auto", 0, false);
    }
    window.__pf = state; // für Tests
  }
  main();
})();
