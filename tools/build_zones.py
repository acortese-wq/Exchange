#!/usr/bin/env python3
"""
Passfahrt – Innerorts-Bereiche (Tempo 50) aus den Bauzonen Schweiz (© ARE / Kantone, geo.admin.ch)
Urheber: Alessandro Cortese

Die Bauzonen einer Ortschaft werden zu zusammenhängenden Flächen verschmolzen. Strassen darin
gelten in der App als innerorts (50 km/h). Bewusst grosszügig: lieber zu früh 50 als zu schnell.

Aufruf:  python3 tools/build_zones.py      (nach build_network.py; benötigt shapely)
"""
import json
import math
import os
import sys
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

from shapely.geometry import shape, mapping, box
from shapely.ops import unary_union

sys.path.insert(0, os.path.dirname(__file__))
import build_routes as B  # noqa: E402
import build_network as N  # noqa: E402

OUT = os.path.join(os.path.dirname(__file__), "..", "data", "zones.json")
LAYER = "ch.are.bauzonen"


def identify_zones(w, s, e, n, depth=0, layer=LAYER, prefix="zone"):
    key = f"{prefix}_{w:.5f}_{s:.5f}_{e:.5f}_{n:.5f}"
    path = os.path.join(B.CACHE_DIR, key + ".json")
    if os.path.exists(path):
        with open(path) as f:
            res = json.load(f)
    else:
        q = urllib.parse.urlencode({
            "geometryType": "esriGeometryEnvelope", "geometry": f"{w},{s},{e},{n}", "sr": "4326",
            "layers": f"all:{layer}", "tolerance": 0, "returnGeometry": "true", "geometryFormat": "geojson", "limit": 200})
        res = B.get_json(f"{B.API}/MapServer/identify?{q}")["results"]
        B.save_cache(path, res)
    if len(res) >= 195 and depth < 6:
        mx, my = (w + e) / 2, (s + n) / 2
        out = []
        for b in ((w, s, mx, my), (mx, s, e, my), (w, my, mx, n), (mx, my, e, n)):
            out += identify_zones(*b, depth=depth + 1, layer=layer, prefix=prefix)
        return out
    return res


def main():
    t0 = time.time()
    gr = N.canton_shape()
    parts = [gr.buffer(0.012)]
    routes_file = os.path.join(os.path.dirname(__file__), "..", "data", "routes.json")
    with open(routes_file) as f:
        for r in json.load(f)["routes"]:
            from shapely.geometry import LineString
            parts.append(LineString([(c[0], c[1]) for c in r["coords"][::5]]).buffer(0.012))
    from shapely.geometry import LineString
    for line in N.CONNECTORS:
        parts.append(LineString(line).buffer(0.02))
    parts.append(box(9.47, 47.04, 9.64, 47.28))
    area = unary_union(parts)
    tiles = N.tiles_for(area, tl=0.03, tw=0.04)
    print(f"{len(tiles)} Kacheln …")
    feats = {}
    done = [0]

    def job(b):
        r = identify_zones(*b)
        done[0] += 1
        if done[0] % 50 == 0:
            print(f"\r  {done[0]}/{len(tiles)}, {time.time() - t0:.0f} s", end="", flush=True)
        return r

    with ThreadPoolExecutor(max_workers=6) as ex:
        for res in ex.map(job, tiles):
            for f in res:
                fid = f.get("featureId") or f.get("id")
                if fid not in feats:
                    feats[fid] = f
    print(f"\n{len(feats)} Bauzonen")
    # in Meter-ähnliches Mass umrechnen: 1e-5° ≈ 1 m (Breite), Länge × cos(46.7°)
    geoms, names = [], []
    for f in feats.values():
        try:
            g = shape(f["geometry"])
            if not g.is_valid:
                g = g.buffer(0)
            geoms.append(g)
            names.append((f["properties"].get("name") or "").split(" (")[0])
        except Exception:
            pass
    d = lambda m: m / 111000  # Meter → Grad (grob, reicht zum Verschmelzen)
    merged = unary_union([g.buffer(d(45)) for g in geoms]).buffer(-d(25))
    merged = merged.simplify(d(8), preserve_topology=True)
    polys = list(merged.geoms) if merged.geom_type == "MultiPolygon" else [merged]
    polys = [p for p in polys if p.area > d(60) ** 2]  # Kleinstflächen weglassen
    # Ortsname je Fläche: Gemeinde mit dem grössten Bauzonen-Anteil
    from shapely.strtree import STRtree
    tree = STRtree(polys)
    weight = [dict() for _ in polys]
    for g, nm in zip(geoms, names):
        pt = g.representative_point()
        for k in tree.query(pt):
            if polys[k].contains(pt):
                weight[k][nm] = weight[k].get(nm, 0) + g.area
                break
    labels = [max(w.items(), key=lambda x: x[1])[0] if w else "" for w in weight]
    # Dorfnamen aus swissNAMES3D (objektart «Ort») bevorzugen
    print("Ortsnamen (swissNAMES3D) …")
    orte = {}
    with ThreadPoolExecutor(max_workers=6) as ex:
        for res in ex.map(lambda b: identify_zones(*b, layer="ch.swisstopo.swissnames3d", prefix="name"), tiles):
            for f in res:
                pr = f["properties"]
                if pr.get("objektart") != "Ort":
                    continue
                nm = pr.get("name", "").split("|")[0].strip()
                try:
                    pt = shape(f["geometry"]).representative_point()
                except Exception:
                    continue
                orte[(nm, round(pt.x, 3), round(pt.y, 3))] = pt
    print(f"{len(orte)} Orte")
    for (nm, _, _), pt in orte.items():
        for k in tree.query(pt):
            if polys[k].contains(pt):
                c = polys[k].centroid
                dd = (pt.x - c.x) ** 2 + (pt.y - c.y) ** 2
                cur = weight[k].get("__ort")
                if cur is None or dd < cur[1]:
                    weight[k]["__ort"] = (nm, dd)
                break
    labels = [w["__ort"][0] if "__ort" in w else lab for w, lab in zip(weight, labels)]
    # ---- Ausland (Italien/Österreich): Siedlungen aus Overture-Wohnstrassen + Ortsnamen
    ov_r = os.path.join(B.CACHE_DIR, "overture_roads.json")
    ov_t = os.path.join(B.CACHE_DIR, "overture_towns.json")
    if os.path.exists(ov_r) and os.path.exists(ov_t):
        from shapely.geometry import LineString as _LS, Point as _Pt
        with open(ov_r) as f:
            roads = json.load(f)["roads"]
        with open(ov_t) as f:
            towns = json.load(f)["towns"]
        lines = [_LS(r["c"]) for r in roads if len(r["c"]) > 1 and (r.get("cl") == "residential" or (r.get("v") and r["v"] <= 50))]
        geo = unary_union([ln.buffer(0.0007) for ln in lines]).buffer(-0.00035)
        geo = geo.simplify(0.00008)
        ab = [g for g in getattr(geo, "geoms", [geo]) if g.area > 4e-6]
        n0 = len(polys)
        for g in ab:
            c = g.centroid
            best, bd = "", 1e9
            for t in towns:
                dd = ((t["x"] - c.x) * 0.69) ** 2 + (t["y"] - c.y) ** 2
                if g.contains(_Pt(t["x"], t["y"])):
                    dd *= 0.01  # Ortspunkt liegt in der Fläche
                if dd < bd and t["n"]:
                    best, bd = t["n"], dd
            if bd > 0.03 ** 2:
                best = ""
            polys.append(g)
            labels.append(best)
        print(f"{len(polys) - n0} Siedlungsflächen im Ausland")
    out = []
    for p in polys:
        rings = [p.exterior] + list(p.interiors)
        enc = []
        for ring in rings:
            pts = list(ring.coords)
            x0, y0 = round(pts[0][0] * 1e5), round(pts[0][1] * 1e5)
            arr = [x0, y0]
            px, py = x0, y0
            for x, y in pts[1:]:
                xi, yi = round(x * 1e5), round(y * 1e5)
                arr += [xi - px, yi - py]
                px, py = xi, yi
            enc.append(arr)
        out.append(enc)
    out = [{"n": labels[i], "r": out[i]} for i in range(len(out))]
    data = {"source": "Bauzonen Schweiz (harmonisiert) © ARE/Kantone – geo.admin.ch", "generated": time.strftime("%Y-%m-%d"),
            "format": "zones: [{n: Ortsname (Gemeinde), r: [Ring, …]}]; Ring = [x0, y0, dx, dy, …] in 1e-5 Grad; Ring 0 = Aussenrand",
            "limitInside": 50, "limitOutside": 80, "zones": out}
    with open(OUT, "w") as f:
        json.dump(data, f, separators=(",", ":"))
    print(f"{len(out)} Innerortsflächen, {os.path.getsize(OUT) / 1e6:.1f} MB, {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
