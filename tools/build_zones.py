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


def encode_poly(p):
    enc = []
    for ring in [p.exterior] + list(p.interiors):
        pts = list(ring.coords)
        x0, y0 = round(pts[0][0] * 1e5), round(pts[0][1] * 1e5)
        arr = [x0, y0]
        px, py = x0, y0
        for x, y in pts[1:]:
            xi, yi = round(x * 1e5), round(y * 1e5)
            arr += [xi - px, yi - py]
            px, py = xi, yi
        enc.append(arr)
    return enc


def abroad_zones():
    """Italien/Österreich: Siedlungen aus Overture-Wohnstrassen und Ortszentren → [(Polygon, Name)]"""
    from shapely.geometry import LineString as _LS, Point as _Pt
    from shapely import affinity as _aff
    ov_r = os.path.join(B.CACHE_DIR, "overture_roads.json")
    ov_t = os.path.join(B.CACHE_DIR, "overture_towns.json")
    if not (os.path.exists(ov_r) and os.path.exists(ov_t)):
        return []
    with open(ov_r) as f:
        roads = json.load(f)["roads"]
    with open(ov_t) as f:
        towns = json.load(f)["towns"]
    lines = [_LS(r["c"]) for r in roads if len(r["c"]) > 1 and (r.get("cl") == "residential" or (r.get("v") and r["v"] <= 50))]
    RAD = {"city": 0.009, "town": 0.005, "village": 0.0025}  # Grad Breite (≈ 1000 / 550 / 280 m)
    discs = [_aff.scale(_Pt(t["x"], t["y"]).buffer(RAD[t["c"]], 16), 1 / 0.69, 1.0) for t in towns if t["n"] and t["c"] in RAD]
    geo = unary_union([ln.buffer(0.0007) for ln in lines] + [d_.buffer(0.00035) for d_ in discs]).buffer(-0.00035)
    geo = geo.simplify(0.00008)
    rank = {"city": 3, "town": 2, "village": 1}
    out = []
    for g in getattr(geo, "geoms", [geo]):
        if g.area <= 4e-6:
            continue
        inside = [t for t in towns if t["n"] and g.contains(_Pt(t["x"], t["y"]))]
        if inside:
            best = max(inside, key=lambda t: (rank.get(t["c"], 0), t["p"] or 0))["n"]
        else:
            c = g.centroid
            best, bd = "", 1e9
            for t in towns:
                dd = ((t["x"] - c.x) * 0.69) ** 2 + (t["y"] - c.y) ** 2
                if dd < bd and t["n"]:
                    best, bd = t["n"], dd
            if bd > 0.02 ** 2:
                best = ""
        out.append((g, best))
    return out


def abroad_only():
    """Nur den Auslandteil in data/zones.json neu berechnen (Schweizer Teil bleibt)."""
    with open(OUT) as f:
        data = json.load(f)
    import fetch_overture as FO
    ch = FO.ch_fl_shape()
    from shapely.geometry import Point as _Pt
    keep = [z for z in data["zones"] if not z.get("a") and ch.contains(_Pt(z["r"][0][0] / 1e5, z["r"][0][1] / 1e5))]
    ab = abroad_zones()
    data["zones"] = keep + [{"n": n, "r": encode_poly(g), "a": 1} for g, n in ab]
    with open(OUT, "w") as f:
        json.dump(data, f, separators=(",", ":"))
    print(f"{len(keep)} Schweiz + {len(ab)} Ausland, {os.path.getsize(OUT) / 1e6:.1f} MB")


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
        parts.append(LineString(line).buffer(0.03))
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
    def orte_in(b):
        # nur «Ort»-Punkte behalten – die übrigen swissNAMES3D-Objekte (mit Geometrie) sofort verwerfen (Speicher)
        out = []
        for f in identify_zones(*b, layer="ch.swisstopo.swissnames3d", prefix="name"):
            pr = f["properties"]
            if pr.get("objektart") != "Ort":
                continue
            nm = pr.get("name", "").split("|")[0].strip()
            try:
                pt = shape(f["geometry"]).representative_point()
            except Exception:
                continue
            out.append((nm, pt))
        return out

    with ThreadPoolExecutor(max_workers=4) as ex:
        for res in ex.map(orte_in, tiles):
            for nm, pt in res:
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
    ab = abroad_zones()
    polys += [g for g, _ in ab]
    labels += [n for _, n in ab]
    abroad_flags = [0] * (len(polys) - len(ab)) + [1] * len(ab)
    print(f"{len(ab)} Siedlungsflächen im Ausland")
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
    out = [dict({"n": labels[i], "r": out[i]}, **({"a": 1} if abroad_flags[i] else {})) for i in range(len(out))]
    data = {"source": "Bauzonen Schweiz (harmonisiert) © ARE/Kantone – geo.admin.ch", "generated": time.strftime("%Y-%m-%d"),
            "format": "zones: [{n: Ortsname (Gemeinde), r: [Ring, …]}]; Ring = [x0, y0, dx, dy, …] in 1e-5 Grad; Ring 0 = Aussenrand",
            "limitInside": 50, "limitOutside": 80, "zones": out}
    with open(OUT, "w") as f:
        json.dump(data, f, separators=(",", ":"))
    print(f"{len(out)} Innerortsflächen, {os.path.getsize(OUT) / 1e6:.1f} MB, {time.time() - t0:.0f} s")


if __name__ == "__main__":
    abroad_only() if "--abroad-only" in sys.argv else main()
