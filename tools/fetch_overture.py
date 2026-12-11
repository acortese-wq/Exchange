#!/usr/bin/env python3
"""
Passfahrt – Strassen im Ausland rund um Graubünden (Italien, Österreich)
Urheber: Alessandro Cortese

Quelle: Overture Maps Foundation, Thema «transportation» (ODbL, enthält OpenStreetMap-Daten).
Gelesen werden nur die Parquet-Blöcke, deren Ausdehnung das Gebiet berührt (anonymer S3-Zugriff).
Schweiz und Liechtenstein werden weggelassen – dort gilt swissTLM3D (genauer, amtlich).

Ergebnis: tools/.cache/overture_roads.json  → wird von build_network.py eingelesen.
Aufruf:  python3 tools/fetch_overture.py      (benötigt: pip install pyarrow shapely)
"""
import json
import os
import sys
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

import pyarrow.compute as pc
import pyarrow.fs as pfs
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import shape, box
from shapely.ops import unary_union
from shapely.prepared import prep

sys.path.insert(0, os.path.dirname(__file__))
import build_routes as B  # noqa: E402

RELEASE = os.environ.get("OVERTURE_RELEASE", "2026-11-18.0")
BBOX = (8.9, 46.1, 10.75, 47.3)  # Comersee-Nord, Veltlin, Stilfserjoch, Gavia, Reschen, Silvretta, Arlberg, Vorarlberg
# Zusätzliche Korridore (lon, lat) zu Pässen ausserhalb des Rechtecks; Puffer ca. 1.5 km
EXTRA = [
    [(10.566, 47.14), (10.62, 47.15), (10.68, 47.19), (10.74, 47.23)],                                       # Landeck – Imst
    [(10.62, 47.12), (10.65, 47.13), (10.676, 47.135), (10.73, 47.165), (10.75, 47.21)],                     # Fliess – Pillerhöhe – Wenns – Arzl
    [(10.74, 47.24), (10.70, 47.275), (10.674, 47.29), (10.62, 47.31), (10.55, 47.34), (10.43, 47.31),
     (10.43, 47.29), (10.34, 47.26), (10.29, 47.24), (10.18, 47.25)],                                          # Imst – Hahntennjoch – Lechtal – Warth
    [(10.74, 47.24), (10.79, 47.28), (10.84, 47.32), (10.83, 47.36), (10.89, 47.38), (10.88, 47.40)],         # Imst – Nassereith – Fernpass – Lermoos
    [(10.66, 47.08), (10.75, 47.03), (10.73, 46.95), (10.72, 46.86)],                                          # Prutz – Kaunertaler Gletscherstrasse
    [(9.6, 47.24), (9.66, 47.30), (9.69, 47.36), (9.74, 47.41), (9.81, 47.42), (9.86, 47.41), (9.9, 47.38),
     (9.95, 47.35), (9.98, 47.32), (10.02, 47.31), (10.09, 47.26)],                                                                            # Rheintal – Dornbirn – Bödele – Bregenzerwald – Schröcken
    [(9.57, 46.135), (9.59, 46.1), (9.6253, 46.0353), (9.67, 46.01), (9.66, 45.97)],                          # Morbegno – Passo San Marco – Mezzoldo
    [(10.3, 46.16), (10.28, 46.12), (10.29, 46.08), (10.24, 46.05), (10.205, 46.035), (10.155, 45.99),
     (10.10, 45.96), (10.07, 45.94), (10.03, 45.91)],       # Val Camonica – Passo del Vivione – Schilpario – Presolana
]
OUT = os.path.join(B.CACHE_DIR, "overture_roads.json")


def area_shape():
    from shapely.geometry import LineString
    return unary_union([box(*BBOX)] + [LineString(c).buffer(0.03) for c in EXTRA])


MAX_LON = 10.89  # swisstopo-Terrain (3D und Höhenprofil) reicht bis ca. 10.9° Ost
AREA = area_shape()
AREA_P = prep(AREA)
CH_FILE = os.path.join(B.CACHE_DIR, "ch_fl.json")

# Overture-Klasse → eigene Klasse (0 Autobahn, 1 Haupt, 2 Verbindung, 3 Neben)
CLASSES = {"motorway": 0, "trunk": 1, "primary": 1, "secondary": 2, "tertiary": 2, "unclassified": 3, "residential": 3}
UNPAVED = {"unpaved", "gravel", "dirt", "ground", "compacted", "sand", "grass", "fine_gravel"}


def ch_fl_shape():
    """Landesfläche Schweiz + Liechtenstein (swissBOUNDARIES3D)."""
    if not os.path.exists(CH_FILE):
        geoms = []
        for pt in ("8.2,46.8", "9.53,47.14"):
            q = urllib.parse.urlencode({
                "geometryType": "esriGeometryPoint", "geometry": pt, "sr": "4326",
                "layers": "all:ch.swisstopo.swissboundaries3d-land-flaeche.fill", "tolerance": 0,
                "returnGeometry": "true", "geometryFormat": "geojson", "imageDisplay": "100,100,96", "mapExtent": "5,45,11,48"})
            res = B.get_json(f"{B.API}/MapServer/identify?{q}")["results"]
            geoms += [r["geometry"] for r in res]
        B.save_cache(CH_FILE, geoms)
    with open(CH_FILE) as f:
        return unary_union([shape(g) for g in json.load(f)]).buffer(0)


def s3():
    u = urllib.parse.urlparse(os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy") or "")
    kw = {"anonymous": True, "region": "us-west-2"}
    if u.hostname:
        kw["proxy_options"] = {"scheme": "http", "host": u.hostname, "port": u.port}
    return pfs.S3FileSystem(**kw)


def overlaps(rg, idx):
    st = {k: rg.column(i).statistics for k, i in idx.items()}
    w, s, e, n = AREA.bounds
    return not (st["xmax"].max < w or st["xmin"].min > e or st["ymax"].max < s or st["ymin"].min > n)


def surface_ok(rs):
    if not rs:
        return True
    paved = 0.0
    for r in rs:
        a, b = (r.get("between") or [0, 1])[:2] if r.get("between") else (0, 1)
        if r.get("value") not in UNPAVED:
            paved += b - a
    return paved >= 0.5


def denied(ar):
    """Allgemeines Fahrverbot (ohne Bedingungen)?"""
    for r in ar or []:
        if r.get("access_type") == "denied" and not r.get("when") and not r.get("between"):
            return True
    return False


def max_speed(sl):
    for r in sl or []:
        ms = r.get("max_speed")
        if ms and ms.get("value") and not r.get("when"):
            v = ms["value"]
            return round(v * 1.609) if ms.get("unit") == "mph" else v
    return None


TOWNS = os.path.join(B.CACHE_DIR, "overture_towns.json")


def fetch_localities(fs):
    """Ortsnamen (Overture divisions, subtype locality) im Gebiet, ausserhalb CH/FL."""
    base = f"overturemaps-us-west-2/release/{RELEASE}/theme=divisions/type=division/"
    files = [i.path for i in fs.get_file_info(pfs.FileSelector(base)) if i.path.endswith(".parquet")]
    ch = prep(ch_fl_shape())
    out = []
    for path in files:
        pf = pq.ParquetFile(path, filesystem=fs)
        md = pf.metadata
        names = [md.row_group(0).column(i).path_in_schema for i in range(md.num_columns)]
        idx = {k: names.index("bbox." + k) for k in ("xmin", "xmax", "ymin", "ymax")}
        for g in range(md.num_row_groups):
            if not overlaps(md.row_group(g), idx):
                continue
            t = pf.read_row_group(g, columns=["names", "subtype", "class", "geometry", "bbox", "population"])
            for r in t.to_pylist():
                if r["subtype"] not in ("locality", "localadmin") or r["class"] in ("hamlet", "neighborhood"):
                    continue
                pt = wkb.loads(r["geometry"])
                if not AREA_P.contains(pt) or ch.contains(pt):
                    continue
                out.append({"n": (r["names"] or {}).get("primary") or "", "x": round(pt.x, 5), "y": round(pt.y, 5),
                            "p": r.get("population") or 0, "c": r["class"]})
    return out


def main():
    t0 = time.time()
    fs = s3()
    base = f"overturemaps-us-west-2/release/{RELEASE}/theme=transportation/type=segment/"
    files = [i.path for i in fs.get_file_info(pfs.FileSelector(base)) if i.path.endswith(".parquet")]
    print(f"{len(files)} Dateien, suche Blöcke im Gebiet {BBOX} …")
    cols = ["id", "names", "subtype", "class", "road_surface", "access_restrictions", "speed_limits", "geometry", "bbox"]

    def scan(path):
        pf = pq.ParquetFile(path, filesystem=fs)
        md = pf.metadata
        names = [md.row_group(0).column(i).path_in_schema for i in range(md.num_columns)]
        idx = {k: names.index("bbox." + k) for k in ("xmin", "xmax", "ymin", "ymax")}
        return [(path, g) for g in range(md.num_row_groups) if overlaps(md.row_group(g), idx)]

    with ThreadPoolExecutor(max_workers=16) as ex:
        groups = [x for res in ex.map(scan, files) for x in res]
    print(f"{len(groups)} Blöcke betroffen ({time.time() - t0:.0f} s)")

    ch = prep(ch_fl_shape())
    area = AREA_P
    w, s, e, n = AREA.bounds
    out = []
    done = [0]

    def read(pg):
        path, g = pg
        t = pq.ParquetFile(path, filesystem=fs).read_row_group(g, columns=cols)
        bb = t.column("bbox")
        m = pc.and_(pc.and_(pc.greater_equal(pc.struct_field(bb, "xmax"), w), pc.less_equal(pc.struct_field(bb, "xmin"), e)),
                    pc.and_(pc.greater_equal(pc.struct_field(bb, "ymax"), s), pc.less_equal(pc.struct_field(bb, "ymin"), n)))
        m = pc.and_(m, pc.equal(t.column("subtype"), "road"))
        t = t.filter(m)
        res = []
        for r in t.to_pylist():
            cls = CLASSES.get(r["class"])
            if cls is None or not surface_ok(r["road_surface"]) or denied(r["access_restrictions"]):
                continue
            geom = wkb.loads(r["geometry"])
            if geom.geom_type != "LineString" or not area.intersects(geom):
                continue
            coords = [[round(x, 6), round(y, 6)] for x, y in geom.coords]
            if max(c[0] for c in coords) > MAX_LON:
                continue
            # nur Abschnitte, die (teilweise) ausserhalb CH/FL liegen
            if all(ch.contains(shape({"type": "Point", "coordinates": c})) for c in (coords[0], coords[len(coords) // 2], coords[-1])):
                continue
            res.append({"c": coords, "k": cls, "cl": r["class"], "n": (r["names"] or {}).get("primary") or "", "v": max_speed(r["speed_limits"])})
        done[0] += 1
        print(f"\r  {done[0]}/{len(groups)} Blöcke", end="", flush=True)
        return res

    with ThreadPoolExecutor(max_workers=8) as ex:
        for res in ex.map(read, groups):
            out += res
    print(f"\n{len(out)} Strassenabschnitte im Ausland, {time.time() - t0:.0f} s")
    towns = fetch_localities(fs)
    print(f"{len(towns)} Ortschaften (Ausland)")
    B.save_cache(TOWNS, {"source": f"Overture Maps {RELEASE} divisions", "towns": towns})
    B.save_cache(OUT, {"source": f"Overture Maps {RELEASE} (ODbL, © OpenStreetMap-Mitwirkende)", "bbox": BBOX, "extra": EXTRA, "roads": out})


if __name__ == "__main__":
    main()
