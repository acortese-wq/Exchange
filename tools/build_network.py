#!/usr/bin/env python3
"""
Passfahrt – Strassennetz Graubünden für den Routenplaner
Urheber: Alessandro Cortese

Lädt alle Strassen aus swissTLM3D (© swisstopo) im Kanton Graubünden (plus Grenzsaum),
behält die asphaltierten, öffentlich befahrbaren Strassen und schreibt einen kompakten
Routing-Graphen nach data/network.json.

Aufruf:  python3 tools/build_network.py      (benötigt: pip install shapely)
"""
import json
import math
import os
import sys
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

from shapely.geometry import shape, box, Point, LineString
from shapely.ops import unary_union

sys.path.insert(0, os.path.dirname(__file__))
import build_routes as B  # noqa: E402

OUT = os.path.join(os.path.dirname(__file__), "..", "data", "network.json")
BORDER = os.path.join(B.CACHE_DIR, "kanton_gr.json")

# swissTLM3D objektart: 0–2 Autobahn/Autostrasse/Anschlüsse, 3–6 Zufahrten/Plätze/Verbindungen,
# 8 = 10 m, 9 = 8 m, 10 = 6 m, 11 = 4 m Strasse, 20/21 = Ortsstrassen/Verbindungen; ab 15 Wege
DRIVABLE = {0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 20, 21}
HIGHWAY = {0, 1, 2}
RESTRICTED = {1400, 1800, 1900, 2000}  # Fahrverbote u. ä. auf Nebenstrassen
MINOR = {3, 4, 5, 6, 10, 11, 20, 21}  # nur Nebenstrassen mit OSM abgleichen (nie Haupt- und Passstrassen)
PASS_ROADS = {"Pragelstrasse", "Richisauerstrasse"}  # Passstrassen mit nur zeitweisem Fahrverbot (Wochenende) – trotzdem aufnehmen
# Verbindungen zwischen den ausserkantonalen Pässen (lon, lat)
CONNECTORS = [
    [(8.594, 46.636), (8.59, 46.67), (8.6, 46.707), (8.64, 46.74), (8.67, 46.77), (8.65, 46.82), (8.64, 46.88)],  # Andermatt – Wassen – Amsteg – Erstfeld – Altdorf
    [(8.361, 46.562), (8.33, 46.53), (8.31, 46.505)],                                                         # Gletsch – Oberwald – Ulrichen
    [(8.612, 46.528), (8.58, 46.56), (8.594, 46.636)],                                                        # Airolo – Gotthard – Andermatt
    [(8.997, 46.92), (9.04, 46.96), (9.07, 46.995), (9.068, 47.04), (9.06, 47.10), (9.13, 47.12),
     (9.2, 47.12), (9.31, 47.12), (9.39, 47.09), (9.44, 47.05), (9.5, 47.03)],                                # Linthal – Glarus – Walensee – Sargans
    [(8.9447, 46.5297), (8.94, 46.455), (8.955, 46.44), (8.975, 46.425), (8.98, 46.405), (8.9697, 46.3592),
     (8.909, 46.379), (8.874, 46.401), (8.84, 46.44), (8.7967, 46.4775), (8.74, 46.49), (8.6097, 46.5283)],                                                                       # Olivone – Biasca – Leventina – Airolo
    # Pässe der Nachbarkantone (St. Gallen, Appenzell, Glarus/Schwyz, Tessin)
    [(9.44, 47.05), (9.48, 47.07), (9.49, 47.12), (9.47, 47.17), (9.44, 47.2), (9.40, 47.205), (9.35, 47.2), (9.31, 47.2),
     (9.28, 47.192), (9.25, 47.188), (9.225, 47.195), (9.19, 47.225), (9.15, 47.25), (9.12, 47.265), (9.09, 47.3)],                              # Sargans – Buchs – Wildhaus – Toggenburg – Wattwil
    [(9.19, 47.225), (9.22, 47.24), (9.27, 47.245), (9.304, 47.254), (9.29, 47.29), (9.28, 47.32)],            # Neu St. Johann – Schwägalp – Urnäsch
    [(9.28, 47.32), (9.35, 47.325), (9.41, 47.33), (9.45, 47.36), (9.4654, 47.362), (9.5, 47.37), (9.55, 47.38)],  # Urnäsch – Appenzell – Gais – Stoss – Altstätten
    [(9.45, 47.36), (9.46, 47.385), (9.47, 47.405), (9.5028, 47.396), (9.53, 47.385), (9.55, 47.38)],         # Gais – Trogen – Ruppen – Altstätten
    [(9.47, 47.17), (9.5, 47.26), (9.56, 47.32), (9.55, 47.38)],                                               # Rheintal Buchs – Oberriet – Altstätten
    [(9.09, 47.3), (9.06, 47.28), (9.047, 47.266), (9.02, 47.24), (8.99, 47.22), (9.0, 47.18), (9.06, 47.135), (9.1, 47.13)],  # Wattwil – Ricken – Uznach – Weesen
    [(9.06, 47.06), (9.02, 47.04), (8.98, 47.03), (8.92, 47.01), (8.8695, 46.999), (8.80, 46.98), (8.76, 46.97),
     (8.70, 46.99), (8.65, 47.02), (8.61, 46.995), (8.62, 46.95), (8.625, 46.905), (8.64, 46.88)],                  # Netstal – Klöntal – Pragel – Muotathal – Schwyz – Axen – Altdorf
    [(9.11, 46.24), (9.07, 46.23), (9.04, 46.21), (9.02, 46.19), (9.0, 46.17), (8.95, 46.155), (8.907, 46.139), (8.92, 46.125)],  # San Vittore – Bellinzona – Monte Ceneri
    [(8.9697, 46.3592), (9.0, 46.3), (9.02, 46.25), (9.02, 46.19)],                                            # Biasca – Bellinzona
    [(9.4116, 46.8562), (9.43, 46.89), (9.44, 46.91), (9.45, 46.95), (9.47, 46.98), (9.49, 47.0), (9.50, 47.01)],  # Kunkelspass – Vättis – Pfäfers – Bad Ragaz
    [(8.6544, 47.0207), (8.70, 47.02), (8.7333, 47.0174), (8.78, 47.04), (8.80, 47.06), (8.81, 47.095), (8.84, 47.115),
     (8.8466, 47.1274), (8.88, 47.125), (8.90, 47.12), (8.90, 47.17), (8.95, 47.17), (8.98, 47.17), (9.06, 47.135)],  # Schwyz – Ibergeregg – Iberg – Sattelegg – Siebnen – Ziegelbrücke
    [(8.81, 47.095), (8.75, 47.13), (8.7722, 47.1734), (8.78, 47.20), (8.85, 47.19), (8.90, 47.17)],         # Euthal – Einsiedeln – Etzel – Pfäffikon – Lachen – Siebnen
    [(8.75, 47.13), (8.72, 47.15), (8.6637, 47.1418), (8.61, 47.135), (8.64, 47.08), (8.6544, 47.0207)],      # Einsiedeln – Biberbrugg – Raten – Oberägeri – Sattel – Schwyz
    [(9.09, 47.3), (9.085, 47.32), (9.07, 47.36), (9.04, 47.36), (9.01, 47.38), (8.9668, 47.3625), (8.93, 47.35)],  # Wattwil – Bütschwil – Mosnang – Hulftegg – Steg
    [(8.95, 46.155), (8.89, 46.15), (8.84, 46.145), (8.845, 46.12), (8.8453, 46.1106), (8.826, 46.094)],       # Cadenazzo – Vira – Alpe di Neggia – Indemini
]


def canton_shape():
    if not os.path.exists(BORDER):
        q = urllib.parse.urlencode({
            "geometryType": "esriGeometryPoint", "geometry": "9.6,46.7", "sr": "4326",
            "layers": "all:ch.swisstopo.swissboundaries3d-kanton-flaeche.fill", "tolerance": 0,
            "returnGeometry": "true", "geometryFormat": "geojson", "imageDisplay": "100,100,96", "mapExtent": "9,46,10,47"})
        g = B.get_json(f"{B.API}/MapServer/identify?{q}")["results"][0]["geometry"]
        os.makedirs(B.CACHE_DIR, exist_ok=True)
        B.save_cache(BORDER, g)
    with open(BORDER) as f:
        return shape(json.load(f))


def tiles_for(poly, tl=0.015, tw=0.02):
    w, s, e, n = poly.bounds
    out = []
    for ty in range(math.floor(s / tl), math.floor(n / tl) + 1):
        for tx in range(math.floor(w / tw), math.floor(e / tw) + 1):
            b = (tx * tw, ty * tl, (tx + 1) * tw, (ty + 1) * tl)
            if poly.intersects(box(*b)):
                out.append(b)
    return out


def classify(p):
    oa, vb = p.get("objektart"), p.get("verkehrsbedeutung")
    if oa in HIGHWAY:
        return 0  # Autobahn
    if vb in (100, 200):
        return 1  # Hauptstrasse
    if vb == 300 or oa in (8, 9):
        return 2  # Verbindungsstrasse
    return 3  # Nebenstrasse


def keep(p):
    oa = p.get("objektart")
    if oa not in DRIVABLE:
        return False
    if p.get("belagsart") == 200:  # Naturbelag
        return False
    if oa in (10, 11, 20, 21, 3, 4, 5, 6) and p.get("verkehrsbeschraenkung") in RESTRICTED and p.get("strassenname") not in PASS_ROADS:
        return False
    return True


def simplify(line, tol=2.5):
    """Douglas-Peucker in Metern (lokal eben)."""
    if len(line) < 3:
        return line
    lat0 = math.radians(line[0][1])
    kx, ky = 111320 * math.cos(lat0), 110540
    pts = [((c[0] - line[0][0]) * kx, (c[1] - line[0][1]) * ky) for c in line]
    keepf = [False] * len(line)
    keepf[0] = keepf[-1] = True
    stack = [(0, len(line) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]
        bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        L = math.hypot(dx, dy) or 1e-9
        best, bi = 0, -1
        for i in range(a + 1, b):
            d = abs(dy * (pts[i][0] - ax) - dx * (pts[i][1] - ay)) / L
            if d > best:
                best, bi = d, i
        if best > tol:
            keepf[bi] = True
            stack += [(a, bi), (bi, b)]
    return [c for c, k in zip(line, keepf) if k]


def curviness(line):
    """Summe der Richtungsänderungen in Grad (ohne Knicke < 3°)."""
    tot = 0.0
    for a, b, c in zip(line, line[1:], line[2:]):
        h1 = B.math.atan2((b[0] - a[0]) * math.cos(math.radians(b[1])), b[1] - a[1])
        h2 = B.math.atan2((c[0] - b[0]) * math.cos(math.radians(b[1])), c[1] - b[1])
        d = abs((h2 - h1 + math.pi) % (2 * math.pi) - math.pi)
        if d > math.radians(3):
            tot += math.degrees(d)
    return tot


def main():
    t0 = time.time()
    gr = canton_shape()
    parts = [gr.buffer(0.012)]  # ca. 1 km Grenzsaum für Anschlüsse
    # Pässe der Nachbarkantone und Liechtenstein samt Verbindungsstrecken ins Netz aufnehmen
    routes_file = os.path.join(os.path.dirname(__file__), "..", "data", "routes.json")
    if os.path.exists(routes_file):
        with open(routes_file) as f:
            for r in json.load(f)["routes"]:
                parts.append(LineString([(c[0], c[1]) for c in r["coords"][::5]]).buffer(0.012))
    for line in CONNECTORS:
        parts.append(LineString(line).buffer(0.03))
    parts.append(box(9.47, 47.04, 9.64, 47.28))  # Liechtenstein
    area = unary_union(parts)
    tiles = tiles_for(area)
    print(f"{len(tiles)} Kacheln …")
    feats = {}
    done = [0]

    def job(b):
        res = B.identify(*b)
        done[0] += 1
        if done[0] % 50 == 0:
            print(f"\r  {done[0]}/{len(tiles)} Kacheln, {time.time() - t0:.0f} s", end="", flush=True)
        return res

    with ThreadPoolExecutor(max_workers=6) as ex:
        for res in ex.map(job, tiles):
            for f in res:
                fid = f.get("featureId") or f.get("id")
                if fid not in feats and keep(f["properties"]):
                    feats[fid] = f
    print(f"\n{len(feats)} befahrbare Strassenabschnitte")
    # ---- Fahrverbote, die swissTLM3D nicht kennt (Wald-/Flurstrassen): Abgleich mit OpenStreetMap
    import access_bans
    bans = access_bans.Bans()
    if bans.ok:
        dropped, km = {}, 0.0
        for fid in list(feats):
            p = feats[fid]["properties"]
            if p.get("objektart") not in MINOR or classify(p) != 3 or p.get("strassenname") in PASS_ROADS:
                continue
            g = feats[fid]["geometry"]
            lines = g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]
            if any(bans.banned([[c[0], c[1]] for c in ln]) for ln in lines if len(ln) > 1):
                L = sum(B.dist(a, b) for ln in lines for a, b in zip(ln, ln[1:]))
                nm = p.get("strassenname") or "(ohne Namen)"
                dropped[nm] = dropped.get(nm, 0) + L
                km += L / 1000
                del feats[fid]
        top = sorted(dropped.items(), key=lambda x: -x[1])[:15]
        print(f"Fahrverbot laut OSM: {km:.0f} km Nebenstrassen weggelassen, z. B. " + ", ".join(f"{n} ({v / 1000:.1f} km)" for n, v in top))
    else:
        print("Hinweis: tools/.cache/overture_access.json fehlt – python3 tools/fetch_access.py ausführen")

    # ---- Graph: Knoten an gemeinsamen Punkten, danach Ketten (Grad 2) zusammenfassen
    key = lambda c: (round(c[0], 6), round(c[1], 6))
    segs = []  # (coords, cls, name)
    deg = {}
    for f in feats.values():
        g = f["geometry"]
        parts = g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]
        p = f["properties"]
        cls = classify(p)
        for line in parts:
            if len(line) < 2:
                continue
            line = [[c[0], c[1]] for c in line]
            if not area.contains(Point(line[0])) and not area.contains(Point(line[-1])):
                continue
            segs.append((line, cls, p.get("strassenname") or ""))
            for c in line:
                k = key(c)
                deg[k] = deg.get(k, 0)
            deg[key(line[0])] += 1
            deg[key(line[-1])] += 1
            for c in line[1:-1]:
                deg[key(c)] += 2
    # ---- Ausland (Overture Maps / OSM): Italien, Österreich – siehe tools/fetch_overture.py
    ov_file = os.path.join(B.CACHE_DIR, "overture_roads.json")
    n_tlm = len(segs)
    if os.path.exists(ov_file):
        with open(ov_file) as f:
            ov = json.load(f)["roads"]
        for r in ov:
            line = r["c"]
            if len(line) < 2:
                continue
            segs.append((line, r["k"], r["n"]))
            for c in line:
                deg.setdefault(key(c), 0)
            deg[key(line[0])] += 1
            deg[key(line[-1])] += 1
            for c in line[1:-1]:
                deg[key(c)] += 2
        # Grenzübergänge: lose Enden der einen Quelle mit dem nächsten Punkt der anderen verbinden
        from shapely.strtree import STRtree
        def grid_index(seg_range):
            pts, src = [], []
            for si in seg_range:
                for c in segs[si][0]:
                    pts.append(Point(c))
                    src.append(c)
            return STRtree(pts), pts, src
        t_tlm = grid_index(range(n_tlm))
        t_ov = grid_index(range(n_tlm, len(segs)))
        links = 0
        for rng, (tree, pts, src) in ((range(n_tlm), t_ov), (range(n_tlm, len(segs)), t_tlm)):
            for si in rng:
                line, cls, name = segs[si]
                for end in (line[0], line[-1]):
                    if deg[key(end)] != 1:
                        continue
                    j = tree.nearest(Point(end))
                    c = src[j]
                    dm = B.dist(end, c)
                    if 0.05 < dm < 80:
                        segs.append(([end, c], cls, name))
                        deg[key(end)] += 1
                        deg[key(c)] += 1
                        links += 1
                    elif dm <= 0.05:
                        pass
        print(f"{len(segs) - n_tlm - links} Auslandsabschnitte, {links} Grenzverbindungen")
    # Knoten = Punkte mit Grad != 2 oder Klassen-/Namenswechsel → wir teilen an allen Kreuzungen
    node_keys = {k for k, d in deg.items() if d != 2}
    # Kanten aus den Segmenten bilden, an Kreuzungen aufteilen
    raw_edges = []
    for line, cls, name in segs:
        cur = [line[0]]
        for c in line[1:]:
            cur.append(c)
            if key(c) in node_keys:
                raw_edges.append((cur, cls, name))
                cur = [c]
        if len(cur) > 1:
            raw_edges.append((cur, cls, name))
    # Ketten über Grad-2-Endpunkte (gleiche Klasse) zusammenfügen
    ends = {}
    for i, (ln, cls, name) in enumerate(raw_edges):
        for k in (key(ln[0]), key(ln[-1])):
            ends.setdefault(k, []).append(i)
    used = [False] * len(raw_edges)
    edges = []
    for i in range(len(raw_edges)):
        if used[i]:
            continue
        used[i] = True
        ln, cls, name = raw_edges[i]
        ln = list(ln)
        for direction in (0, 1):
            while True:
                end = key(ln[-1]) if direction == 0 else key(ln[0])
                cand = [j for j in ends.get(end, []) if not used[j]]
                if len(ends.get(end, [])) != 2 or len(cand) != 1 or raw_edges[cand[0]][1] != cls:
                    break
                j = cand[0]
                used[j] = True
                lj = list(raw_edges[j][0])
                if direction == 0:
                    if key(lj[0]) != end:
                        lj.reverse()
                    ln += lj[1:]
                else:
                    if key(lj[-1]) != end:
                        lj.reverse()
                    ln = lj[:-1] + ln
                if not name:
                    name = raw_edges[j][2]
        if key(ln[0]) == key(ln[-1]) and len(ln) < 4:
            continue
        edges.append((ln, cls, name))

    # Knotenliste
    nodes = {}
    for ln, _, _ in edges:
        for k in (key(ln[0]), key(ln[-1])):
            if k not in nodes:
                nodes[k] = len(nodes)
    names = {}
    out_edges = []
    total = 0.0
    for ln, cls, name in edges:
        ln = simplify(ln)
        L = sum(B.dist(a, b) for a, b in zip(ln, ln[1:]))
        if L < 1:
            if nodes[key(ln[0])] == nodes[key(ln[-1])]:
                continue
            L = 1.0  # Mini-Verbindungsstück (z. B. Klassenwechsel) – nötig für den Zusammenhang
        total += L
        ni = names.setdefault(name, len(names))
        # Zwischenpunkte delta-kodiert (1e-5 Grad ≈ 1 m)
        mid = []
        px, py = round(ln[0][0] * 1e5), round(ln[0][1] * 1e5)
        for c in ln[1:-1]:
            x, y = round(c[0] * 1e5), round(c[1] * 1e5)
            mid += [x - px, y - py]
            px, py = x, y
        out_edges.append([nodes[key(ln[0])], nodes[key(ln[-1])], cls, round(L), round(curviness(ln)), ni, mid])
    node_arr = [0] * (2 * len(nodes))
    for k, i in nodes.items():
        node_arr[2 * i] = round(k[0] * 1e5)
        node_arr[2 * i + 1] = round(k[1] * 1e5)
    data = {
        "source": "swissTLM3D © swisstopo; Ausland: Overture Maps (ODbL, © OpenStreetMap-Mitwirkende)", "generated": time.strftime("%Y-%m-%d"),
        "format": "nodes: [x,y]*1e5; edges: [a, b, klasse(0 Autobahn,1 Haupt,2 Verbindung,3 Neben), länge m, kurvigkeit °, name, deltas*1e5, [Naturbelag 1]]",
        "names": [n for n, _ in sorted(names.items(), key=lambda x: x[1])],
        "nodes": node_arr, "edges": out_edges,
    }
    with open(OUT, "w") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(nodes)} Knoten, {len(out_edges)} Kanten, {total / 1000:.0f} km Strassen, "
          f"{os.path.getsize(OUT) / 1e6:.1f} MB, {time.time() - t0:.0f} s")
    # Nahtstellen schliessen, kurze Naturbelag-Verbindungen, unerreichbare Inseln entfernen
    import connect_network
    connect_network.main(OUT)


if __name__ == "__main__":
    main()
