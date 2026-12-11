#!/usr/bin/env python3
"""
Erzeugt data/routes.json: Strassenverläufe ausgewählter Bündner Pass- und Bergstrassen.

Quelle: swisstopo – swissTLM3D Strassen (Layer ch.swisstopo.swisstlm3d-strassen) und
Ortssuche (SearchServer) über api3.geo.admin.ch. © swisstopo, frei nutzbar (OGD).

Ablauf je Route:
 1. Wegpunkte (Orte/Passhöhen) über die swisstopo-Suche geokodieren
 2. Strassensegmente in einem Korridor entlang der Wegpunkte kachelweise laden
 3. Strassengraph bilden und mit Dijkstra (Hauptstrassen bevorzugt) den Weg berechnen

Aufruf:  python3 tools/build_routes.py            (alle Routen)
         python3 tools/build_routes.py julier     (nur eine Route)
"""
import hashlib
import heapq
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request

API = "https://api3.geo.admin.ch/rest/services/api"
OUT = os.path.join(os.path.dirname(__file__), "..", "data", "routes.json")
CACHE_DIR = os.path.join(os.path.dirname(__file__), ".cache")

# Wegpunkte: (Suchbegriff, bevorzugte Objektart im Label) – Reihenfolge = Fahrtrichtung
ROUTES = [
    {"id": "julier", "name": "Julierpass", "from": "Tiefencastel", "to": "Silvaplana",
     "desc": "Klassische Verbindung vom Albulatal ins Oberengadin, vorbei am Stausee Marmorera.",
     "wp": [("Tiefencastel", "Ort"), ("Savognin", "Ort"), ("Bivio", "Ort"), ("Julierpass", "Strassenpass"), ("Silvaplana", "Ort")]},
    {"id": "albula", "name": "Albulapass", "from": "Filisur", "to": "La Punt",
     "desc": "Schmale, kurvenreiche Passstrasse entlang der Albulalinie der Rhätischen Bahn (UNESCO-Welterbe).",
     "wp": [("Filisur", "Ort"), ("Bergün", "Ort"), ("Preda", "Ort"), ("Albulapass", "Strassenpass"), ("La Punt", "Ort")]},
    {"id": "flueela", "name": "Flüelapass", "from": "Davos", "to": "Susch",
     "desc": "Von Davos über die hochalpine Passhöhe mit dem Schottensee hinunter ins Unterengadin.",
     "wp": [("Davos Dorf", "Ort"), ("Flüelapass", "Strassenpass"), ("Susch", "Ort")]},
    {"id": "bernina", "name": "Berninapass", "from": "Pontresina", "to": "Poschiavo",
     "desc": "Vom Engadin vorbei an Gletschern und Seen ins italienischsprachige Puschlav.",
     "wp": [("Pontresina", "Ort"), ("Berninapass", "Strassenpass"), ("Poschiavo", "Ort")]},
    {"id": "maloja", "name": "Malojapass", "from": "Silvaplana", "to": "Vicosoprano",
     "desc": "Den Engadiner Seen entlang und dann über die berühmten Kehren hinunter ins Bergell.",
     "wp": [("Silvaplana", "Ort"), ("Maloja", "Ort"), ("Casaccia", "Ort"), ("Vicosoprano", "Ort")]},
    {"id": "oberalp", "name": "Oberalppass", "from": "Disentis", "to": "Andermatt",
     "desc": "Durch die Surselva via Sedrun hinauf zum Rheinquell-Leuchtturm und in Kehren hinunter nach Andermatt.",
     "wp": [("Disentis", "Ort"), ("Sedrun", "Ort"), ("Oberalppass", ""), ("Andermatt", "Ort")]},
    {"id": "lukmanier", "name": "Lukmanierpass", "from": "Disentis", "to": "Olivone",
     "desc": "Durch die Medelser Schlucht hinauf zum Stausee Santa Maria auf der Passhöhe.",
     "wp": [("Disentis", "Ort"), ("Curaglia", "Ort"), ("Lukmanierpass", "Strassenpass"), ("Olivone", "Ort")]},
    {"id": "sanbernardino", "name": "San-Bernardino-Pass", "from": "Splügen", "to": "San Bernardino",
     "desc": "Die alte Passstrasse über den San Bernardino statt durch den Tunnel, vom Rheinwald ins Misox.",
     "wp": [("Splügen", "Ort"), ("Hinterrhein", "Ort"), ("Passo del San Bernardino", "Strassenpass"), ("San Bernardino", "Ort")]},
    {"id": "spluegen", "name": "Splügenpass", "from": "Splügen", "to": "Splügenpass",
     "desc": "Enge Kehren vom Dorf Splügen hinauf zur Landesgrenze mit Italien.",
     "wp": [("Splügen", "Ort"), ("Splügenpass", "Strassenpass")]},
    {"id": "ofen", "name": "Ofenpass", "from": "Zernez", "to": "Müstair",
     "desc": "Quer durch den Schweizerischen Nationalpark ins Val Müstair mit dem Kloster St. Johann (UNESCO).",
     "wp": [("Zernez", "Ort"), ("Ofenpass", "Strassenpass"), ("Tschierv", "Ort"), ("Müstair", "Ort")]},
    {"id": "umbrail", "name": "Umbrailpass", "from": "Santa Maria", "to": "Umbrailpass",
     "desc": "Der höchste Strassenpass der Schweiz, mit unzähligen Kehren ab Santa Maria.",
     "wp": [("Santa Maria Val Müstair", "Ort"), ("Pass Umbrail", "Strassenpass")]},
    {"id": "lenzerheide", "name": "Lenzerheide", "from": "Chur", "to": "Tiefencastel",
     "desc": "Von der Bündner Hauptstadt über die Lenzerheide hinunter ins Albulatal.",
     "wp": [("Chur", "Ort"), ("Churwalden", "Ort"), ("Lenzerheide/Lai", "Ort"), ("Tiefencastel", "Ort")]},
    # ---- ausserkantonal ----
    {"id": "tremola", "name": "Gotthardpass (Tremola)", "from": "Airolo", "to": "Andermatt",
     "desc": "Über die gepflasterte Tremola mit 24 Kehren, das längste Strassenbaudenkmal der Schweiz.",
     "wp": [("Airolo", "Ort"), ("Val Tremola", "Tal"), ("Gotthardpass", "Strassenpass"), ("Hospental", "Ort"), ("Andermatt", "Ort")]},
    {"id": "furka", "name": "Furkapass", "from": "Andermatt", "to": "Gletsch",
     "desc": "Hochalpine Panoramastrasse am Rhonegletscher vorbei, bekannt aus dem Kino.",
     "wp": [("Andermatt", "Ort"), ("Realp", "Ort"), ("Furkapass", "Strassenpass"), ("Gletsch", "Flurname swisstopo")]},
    {"id": "grimsel", "name": "Grimselpass", "from": "Gletsch", "to": "Innertkirchen",
     "desc": "Kehren ab Gletsch, Stauseen und Granit auf der Passhöhe, dann das Haslital hinunter.",
     "wp": [("Gletsch", "Flurname swisstopo"), ("Grimselpass", "Strassenpass"), ("Guttannen", "Ort"), ("Innertkirchen", "Ort")]},
    {"id": "susten", "name": "Sustenpass", "from": "Innertkirchen", "to": "Wassen",
     "desc": "Breit ausgebaute Ingenieursstrasse mit Tunneln und Blick auf den Steingletscher.",
     "wp": [("Innertkirchen", "Ort"), ("Gadmen", "Ort"), ("Sustenpass", "Strassenpass"), ("Wassen UR", "Ort")]},
    {"id": "klausen", "name": "Klausenpass", "from": "Altdorf", "to": "Linthal",
     "desc": "Vom Urnerland über die Hochebene Urnerboden ins Glarnerland.",
     "wp": [("Altdorf UR", "Ort"), ("Unterschächen", "Ort"), ("Klausenpass", "Strassenpass"), ("Linthal", "Ort")]},
    {"id": "nufenen", "name": "Nufenenpass", "from": "Ulrichen", "to": "Airolo",
     "desc": "Höchster Strassenpass ganz auf Schweizer Boden, vom Goms ins Bedrettotal.",
     "wp": [("Ulrichen", "Ort"), ("Nufenenpass", "Strassenpass"), ("Airolo", "Ort")]},
    {"id": "malbun", "name": "Malbun (FL)", "from": "Vaduz", "to": "Malbun",
     "desc": "Von Vaduz in engen Kehren nach Triesenberg, durch den Kulmtunnel ins Bergdorf Malbun.",
     "wp": [("Vaduz", "Ort"), ("Triesenberg", "Ort"), ("Malbun", "Ort")]},
    # ---- Rundtouren ----
    {"id": "runde_engadin", "name": "Runde Albula–Flüela", "from": "Davos", "to": "Davos", "tour": True,
     "desc": "Klassische Tagesrunde: Flüela ins Unterengadin, das Engadin hinauf und über den Albula zurück.",
     "wp": [("Davos Dorf", "Ort"), ("Flüelapass", "Strassenpass"), ("Susch", "Ort"), ("Zernez", "Ort"), ("La Punt", "Ort"),
            ("Albulapass", "Strassenpass"), ("Bergün", "Ort"), ("Filisur", "Ort"), ("Davos Wiesen", "Ort"), ("Davos Platz", "Ort")]},
    {"id": "runde_3paesse", "name": "Drei-Pässe-Runde Grimsel–Furka–Susten", "from": "Innertkirchen", "to": "Innertkirchen", "tour": True,
     "desc": "Die berühmteste Töff-Runde der Zentralschweiz mit drei Pässen über 2100 m.",
     "wp": [("Innertkirchen", "Ort"), ("Guttannen", "Ort"), ("Grimselpass", "Strassenpass"), ("Gletsch", "Flurname swisstopo"),
            ("Furkapass", "Strassenpass"), ("Realp", "Ort"), ("Andermatt", "Ort"), ("Wassen UR", "Ort"), ("Sustenpass", "Strassenpass"),
            ("Gadmen", "Ort"), ("Innertkirchen", "Ort")]},
]


def get_json(url, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return json.load(r)
        except Exception as e:  # noqa: BLE001
            if i == tries - 1:
                raise
            time.sleep(2 * (i + 1))


def save_cache(path, data):
    """Atomar schreiben, damit ein Abbruch keine halbe Datei hinterlässt."""
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(data, f)
    os.replace(tmp, path)


def geocode(text, prefer):
    q = urllib.parse.urlencode({"searchText": text, "type": "locations", "sr": "4326", "limit": 10})
    res = get_json(f"{API}/SearchServer?{q}")["results"]
    res = [r for r in res if r["attrs"].get("origin") == "gazetteer"] or res
    if prefer:
        pref = [r for r in res if f"<i>{prefer}</i>" in r["attrs"]["label"]]
        res = pref or res
    a = res[0]["attrs"]
    label = a["label"].replace("<b>", "").replace("</b>", "")
    return {"name": text, "label": label, "lat": a["lat"], "lon": a["lon"]}


def identify(w, s, e, n):
    """Strassen in einem Rechteck; teilt rekursiv, wenn das Trefferlimit (~200) erreicht ist."""
    key = f"{w:.5f}_{s:.5f}_{e:.5f}_{n:.5f}"
    path = os.path.join(CACHE_DIR, key + ".json")
    if os.path.exists(path):
        with open(path) as f:
            res = json.load(f)
    else:
        q = urllib.parse.urlencode({
            "geometryType": "esriGeometryEnvelope", "geometry": f"{w},{s},{e},{n}", "sr": "4326",
            "layers": "all:ch.swisstopo.swisstlm3d-strassen", "tolerance": 0, "returnGeometry": "true",
            "geometryFormat": "geojson", "limit": 200})
        res = get_json(f"{API}/MapServer/identify?{q}")["results"]
        os.makedirs(CACHE_DIR, exist_ok=True)
        save_cache(path, res)
    if len(res) >= 195 and (e - w) > 0.002:
        mx, my = (w + e) / 2, (s + n) / 2
        out = []
        for box in ((w, s, mx, my), (mx, s, e, my), (w, my, mx, n), (mx, my, e, n)):
            out += identify(*box)
        return out
    return res


def dist(a, b):
    """Meter zwischen [lon,lat]-Punkten (Äquirektangulär, genügt für kurze Distanzen)."""
    lat = math.radians((a[1] + b[1]) / 2)
    dx = math.radians(b[0] - a[0]) * math.cos(lat) * 6371000
    dy = math.radians(b[1] - a[1]) * 6371000
    return math.hypot(dx, dy)


def corridor_tiles(wps, buffer_m=2500, tile_lat=0.015, tile_lon=0.02):
    tiles = set()
    for a, b in zip(wps, wps[1:]):
        steps = max(1, int(dist([a["lon"], a["lat"]], [b["lon"], b["lat"]]) / 500))
        for i in range(steps + 1):
            lon = a["lon"] + (b["lon"] - a["lon"]) * i / steps
            lat = a["lat"] + (b["lat"] - a["lat"]) * i / steps
            dlat = buffer_m / 111000
            dlon = buffer_m / (111000 * math.cos(math.radians(lat)))
            for ty in range(math.floor((lat - dlat) / tile_lat), math.floor((lat + dlat) / tile_lat) + 1):
                for tx in range(math.floor((lon - dlon) / tile_lon), math.floor((lon + dlon) / tile_lon) + 1):
                    tiles.add((tx, ty))
    return [(tx * tile_lon, ty * tile_lat, (tx + 1) * tile_lon, (ty + 1) * tile_lat) for tx, ty in sorted(tiles)]


def weight_factor(p):
    vb = p.get("verkehrsbedeutung")
    oa = p.get("objektart")
    f = 1.0 if vb in (100, 200) else 1.6 if vb == 300 else 4.0
    if oa is not None and oa >= 11:
        f *= 6  # Wege, Fahrspuren
    return f


def build_graph(features):
    nodes = {}
    adj = {}
    major = set()
    main_nodes = set()

    def nid(pt):
        k = (round(pt[0], 6), round(pt[1], 6))
        if k not in nodes:
            nodes[k] = len(nodes)
            adj[nodes[k]] = []
        return nodes[k]

    seen = set()
    for f in features:
        fid = f.get("featureId") or f.get("id")
        if fid in seen:
            continue
        seen.add(fid)
        p = f["properties"]
        g = f["geometry"]
        parts = g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]
        fac = weight_factor(p)
        is_major = fac < 6  # befahrbare Strasse (keine Wege/Fahrspuren)
        for line in parts:
            for a, b in zip(line, line[1:]):
                ia, ib = nid(a), nid(b)
                w = dist(a, b) * fac
                adj[ia].append((ib, w))
                adj[ib].append((ia, w))
                if is_major:
                    major.update((ia, ib))
                if p.get("verkehrsbedeutung") in (100, 200):
                    main_nodes.update((ia, ib))
    coords = [None] * len(nodes)
    for k, i in nodes.items():
        coords[i] = [k[0], k[1]]
    return coords, adj, major, main_nodes


def nearest(coords, cand, pt):
    best, bd = None, 1e18
    for i in cand:
        d = dist(coords[i], pt)
        if d < bd:
            best, bd = i, d
    return best, bd


def dijkstra(adj, s, t):
    D = {s: 0.0}
    prev = {}
    pq = [(0.0, s)]
    while pq:
        d, u = heapq.heappop(pq)
        if u == t:
            break
        if d > D.get(u, 1e18):
            continue
        for v, w in adj[u]:
            nd = d + w
            if nd < D.get(v, 1e18):
                D[v] = nd
                prev[v] = u
                heapq.heappush(pq, (nd, v))
    if t not in D:
        return None
    path = [t]
    while path[-1] != s:
        path.append(prev[path[-1]])
    return path[::-1]


# ---------- Höhen (swisstopo Profil-Dienst, swissALTI3D) ----------
def wgs_to_lv95(lon, lat):
    """Näherungsformel swisstopo (Genauigkeit ~1 m)."""
    p = (lat * 3600 - 169028.66) / 10000
    l = (lon * 3600 - 26782.5) / 10000
    e = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l ** 3
    n = 1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p ** 3
    return e, n


def lv95_to_wgs(e, n):
    y = (e - 2600000) / 1e6
    x = (n - 1200000) / 1e6
    lam = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y ** 3
    phi = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.0140 * x ** 3
    return lam * 100 / 36, phi * 100 / 36


def profile_chunk(pts_lv95, nb):
    geom = json.dumps({"type": "LineString", "coordinates": [[round(e, 2), round(n, 2)] for e, n in pts_lv95]}, separators=(",", ":"))
    key = "prof_" + hashlib.md5(geom.encode()).hexdigest()[:16] + f"_{nb}"
    path = os.path.join(CACHE_DIR, key + ".json")
    if os.path.exists(path):
        with open(path) as f:
            return json.load(f)
    q = urllib.parse.urlencode({"geom": geom, "sr": "2056", "nb_points": nb, "distinct_points": "true"})
    res = get_json(f"https://api3.geo.admin.ch/rest/services/profile.json?{q}")
    os.makedirs(CACHE_DIR, exist_ok=True)
    save_cache(path, res)
    return res


def add_heights(line, step=10.0, chunk_m=1500.0):
    """Linie gleichmässig (≈ step m) neu abtasten und Höhen aus swissALTI3D ergänzen → [[lon,lat,h],…]"""
    lv = [wgs_to_lv95(*c) for c in line]
    # in Abschnitte von ~chunk_m teilen (Endpunkt = Startpunkt des nächsten)
    chunks, cur, acc = [], [lv[0]], 0.0
    for a, b in zip(lv, lv[1:]):
        acc += math.hypot(b[0] - a[0], b[1] - a[1])
        cur.append(b)
        if acc >= chunk_m or len(cur) >= 90:  # URL-Länge des Profildienstes ist begrenzt (~4000 Zeichen)
            chunks.append((cur, acc))
            cur, acc = [b], 0.0
    if len(cur) > 1:
        chunks.append((cur, acc))
    out = []
    for i, (pts, length) in enumerate(chunks):
        nb = max(2, int(round(length / step)) + 1)
        res = profile_chunk(pts, nb)
        rows = [(r["easting"], r["northing"], r["alts"].get("COMB") or r["alts"].get("DTM2") or r["alts"].get("DTM25")) for r in res]
        if out:
            rows = rows[1:]
        for e, n, h in rows:
            lon, lat = lv95_to_wgs(e, n)
            out.append([round(lon, 6), round(lat, 6), round(h, 1)])
        print(f"\r  Höhen: Abschnitt {i + 1}/{len(chunks)}", end="", flush=True)
    print()
    return out



def fix_structures(line, gmax=0.16):
    """Tunnel und Brücken: Das Geländemodell liegt dort über bzw. unter der Strasse.
    Abschnitte mit unmöglicher Steigung werden zwischen stabilen Punkten linear überbrückt."""
    n = len(line)
    h = [c[2] for c in line]
    d = [0.0] + [dist(line[i - 1], line[i]) for i in range(1, n)]
    s = [0.0] * n
    for i in range(1, n):
        s[i] = s[i - 1] + d[i]
    bad = [False] * n
    for i in range(1, n):
        if d[i] > 0 and abs(h[i] - h[i - 1]) / d[i] > gmax * 1.4:
            bad[i] = True
    groups = []
    i = 1
    while i < n:
        if not bad[i]:
            i += 1
            continue
        a = i - 1
        b = i
        while True:
            j = b + 1
            # Lücken < 250 m zwischen Problemstellen zusammenfassen (Tunnelinneres)
            while j < n and not bad[j] and s[j] - s[b] < 250:
                j += 1
            if j < n and bad[j]:
                b = j
            else:
                break
        groups.append([a, b])
        i = b + 1
    structures = []
    for a, b in groups:
        # erweitern, bis die Verbindungslinie fahrbar ist
        for _ in range(400):
            g = abs(h[b] - h[a]) / max(1.0, s[b] - s[a])
            if g <= gmax:
                break
            a = max(0, a - 1)
            b = min(n - 1, b + 1)
        orig = h[a:b + 1]
        for k in range(a, b + 1):
            t = (s[k] - s[a]) / max(1.0, s[b] - s[a])
            h[k] = h[a] + (h[b] - h[a]) * t
        diff = sum(o - n_ for o, n_ in zip(orig, h[a:b + 1])) / max(1, b - a + 1)
        structures.append({"km0": round(s[a] / 1000, 3), "km1": round(s[b] / 1000, 3), "type": "tunnel" if diff > 0 else "bruecke"})
    out = [[c[0], c[1], round(hh, 1)] for c, hh in zip(line, h)]
    if structures:
        print(f"  Kunstbauten geglättet: {len(structures)} (" + ", ".join(f"{x['type']} km {x['km0']:.1f}" for x in structures[:8]) + ")")
    return out, structures


def build_route(r):
    wps = [geocode(t, p) for t, p in r["wp"]]
    tiles = corridor_tiles(wps)
    feats = []
    for i, box in enumerate(tiles):
        feats += identify(*box)
        print(f"\r  {r['id']}: Kachel {i + 1}/{len(tiles)}, {len(feats)} Segmente", end="", flush=True)
    print()
    coords, adj, major, main_nodes = build_graph(feats)
    cand = list(major) or list(range(len(coords)))
    cand_main = list(main_nodes)
    snaps = []
    for w in wps:
        i, d = nearest(coords, cand_main, [w["lon"], w["lat"]]) if cand_main else (None, 1e18)
        if d > 700:  # keine Hauptstrasse in der Nähe → jede befahrbare Strasse
            i, d = nearest(coords, cand, [w["lon"], w["lat"]])
        if d > 1500:
            raise RuntimeError(f"Wegpunkt {w['name']} liegt {d:.0f} m neben einer Hauptstrasse")
        snaps.append(i)
    path = []
    for s, t in zip(snaps, snaps[1:]):
        leg = dijkstra(adj, s, t)
        if leg is None:
            raise RuntimeError(f"Keine Verbindung gefunden ({r['id']})")
        path += leg if not path else leg[1:]
    line, kunst = fix_structures(add_heights([coords[i] for i in path]))
    km = [0.0]
    for a, b in zip(line, line[1:]):
        km.append(km[-1] + dist(a, b))
    wp_out = []
    j_prev = 0
    for w, i in zip(wps, snaps):
        # fortlaufend suchen: bei Rundtouren liegen Start und Ziel am selben Ort
        j = min(range(j_prev, len(line)), key=lambda k: (dist(line[k], coords[i]) > 60, k if dist(line[k], coords[i]) <= 60 else dist(line[k], coords[i])))
        j_prev = j
        wp_out.append({"name": w["name"].split("/")[0].replace(" Val Müstair", "").replace("Pass Umbrail", "Umbrailpass")
                       .replace("Passo del San Bernardino", "San-Bernardino-Pass").replace("Davos Dorf", "Davos").replace("Davos Platz", "Davos")
                       .replace("Davos Wiesen", "Wiesen").replace(" UR", ""),
                       "km": round(km[j] / 1000, 2), "lon": line[j][0], "lat": line[j][1], "h": line[j][2]})
    hs = [c[2] for c in line]
    up = sum(max(0, b - a) for a, b in zip(hs, hs[1:]))
    return {
        "id": r["id"], "name": r["name"], "from": r["from"], "to": r["to"], "desc": r["desc"], "tour": r.get("tour", False),
        "lengthKm": round(km[-1] / 1000, 2), "maxH": round(max(hs)), "minH": round(min(hs)), "climb": round(up),
        "waypoints": wp_out, "structures": kunst, "coords": line,
    }


def main():
    only = set(sys.argv[1:])
    existing = {}
    if os.path.exists(OUT):
        with open(OUT) as f:
            existing = {r["id"]: r for r in json.load(f)["routes"]}
    out = []
    for r in ROUTES:
        if only and r["id"] not in only:
            if r["id"] in existing:
                out.append(existing[r["id"]])
            continue
        print(f"Route {r['name']} …")
        res = build_route(r)
        print(f"  {res['lengthKm']} km, {len(res['coords'])} Punkte, Wegpunkte: " +
              ", ".join(f"{w['name']} {w['km']}" for w in res["waypoints"]))
        out.append(res)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as f:
        json.dump({"source": "swisstopo swissTLM3D (© swisstopo)", "generated": time.strftime("%Y-%m-%d"), "routes": out},
                  f, ensure_ascii=False, separators=(",", ":"))
    print(f"Gespeichert: {OUT}")


if __name__ == "__main__":
    main()
