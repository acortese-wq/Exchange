#!/usr/bin/env python3
"""
Passfahrt – Pausenorte (Restaurants, Cafés, Passhospize) und Landesgrenze CH/FL
Urheber: Alessandro Cortese

Quellen:
  * Pausenorte: Overture Maps Foundation, Thema «places» (CDLA Permissive 2.0 / ODbL-Anteile aus OSM)
  * Landesgrenze: swissBOUNDARIES3D © swisstopo (bereits von fetch_overture.py zwischengespeichert)

Ergebnis:
  data/pois.json    – Pausenorte direkt an befahrbaren Strassen (≤ 150 m)
  data/border.json  – vereinfachte Landesfläche Schweiz + Liechtenstein für «ohne Zoll»
Aufruf:  python3 tools/build_pois.py
"""
import json
import os
import sys

import pyarrow.fs as pfs
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import LineString, Point, box
from shapely.strtree import STRtree

sys.path.insert(0, os.path.dirname(__file__))
import fetch_overture as F  # noqa: E402

ROOT = os.path.join(os.path.dirname(__file__), "..")
BBOX = (8.35, 45.95, 10.8, 47.4)

# Overture-Kategorie → eigener Code (0 Restaurant, 1 Café/Bäckerei, 2 Hütte/Gasthaus, 3 Bar/Biergarten, 4 Glace)
def cat_code(tx):
    """tx = Overture «taxonomy» {primary, hierarchy}."""
    if not tx:
        return None
    hier = set(tx.get("hierarchy") or [])
    c = tx.get("primary") or ""
    if c in ("cafe", "coffee_shop", "bakery", "tea_room") or hier & {"cafe", "coffee_shop", "bakery"}:
        return 1
    if hier & {"ice_cream_shop"} or c in ("ice_cream_shop", "gelato"):
        return 4
    if c in ("mountain_hut", "inn", "guest_house") or hier & {"mountain_hut"}:
        return 2
    if hier & {"bar", "pub"} or c in ("pub", "beer_garden", "bar", "wine_bar"):
        return 3
    if "restaurant" in hier or "restaurant" in c:
        return 0
    if c in ("cafe", "coffee_shop", "bakery", "tea_room", "patisserie_cake_shop", "coffee_roastery", "cafeteria"):
        return 1
    if c in ("mountain_hut", "inn", "guest_house", "bed_and_breakfast", "hostel", "mountain_lodge", "hotel"):
        return 2
    if c in ("pub", "beer_garden", "bar", "wine_bar", "beer_bar", "biergarten"):
        return 3
    if c in ("ice_cream_shop", "gelato", "frozen_yogurt_shop"):
        return 4
    if "restaurant" in c or c in ("bistro", "pizzeria", "grill", "trattoria", "osteria", "steakhouse", "diner", "brasserie"):
        return 0
    return None


def network_tree():
    with open(os.path.join(ROOT, "data", "network.json")) as f:
        net = json.load(f)
    nodes = net["nodes"]
    lines = []
    for e in net["edges"]:
        if e[2] > 2:  # nur Haupt- und Verbindungsstrassen (dort fährt man durch)
            continue
        a, b = e[0], e[1]
        x, y = nodes[2 * a], nodes[2 * a + 1]
        pts = [(x / 1e5, y / 1e5)]
        for k in range(0, len(e[6]), 2):
            x += e[6][k]; y += e[6][k + 1]
            pts.append((x / 1e5, y / 1e5))
        pts.append((nodes[2 * b] / 1e5, nodes[2 * b + 1] / 1e5))
        if len(pts) >= 2:
            lines.append(LineString(pts))
    return STRtree(lines), lines


def fetch_places(fs):
    base = f"overturemaps-us-west-2/release/{F.RELEASE}/theme=places/type=place/"
    files = [i.path for i in fs.get_file_info(pfs.FileSelector(base)) if i.path.endswith(".parquet")]
    w, s, e, n = BBOX
    out = []
    for path in files:
        pf = pq.ParquetFile(path, filesystem=fs)
        md = pf.metadata
        names = [md.row_group(0).column(i).path_in_schema for i in range(md.num_columns)]
        idx = {k: names.index("bbox." + k) for k in ("xmin", "xmax", "ymin", "ymax")}
        for g in range(md.num_row_groups):
            st = {k: md.row_group(g).column(i).statistics for k, i in idx.items()}
            if st["xmax"].max < w or st["xmin"].min > e or st["ymax"].max < s or st["ymin"].min > n:
                continue
            t = pf.read_row_group(g, columns=["names", "taxonomy", "confidence", "operating_status", "geometry"])
            for r in t.to_pylist():
                c = cat_code(r.get("taxonomy"))
                if c is None or (r.get("operating_status") or "open") != "open" or (r.get("confidence") or 0) < 0.55:
                    continue
                nm = ((r.get("names") or {}).get("primary") or "").strip()
                if not nm:
                    continue
                pt = wkb.loads(r["geometry"])
                if w <= pt.x <= e and s <= pt.y <= n:
                    out.append((pt.x, pt.y, c, nm))
        print(os.path.basename(path), len(out), flush=True)
    return out


def main():
    # Landesgrenze (vereinfacht, ~80 m) – reicht, um Strassen jenseits der Grenze zu erkennen
    ch = F.ch_fl_shape().intersection(box(*BBOX)).simplify(0.0008)
    polys = [ch] if ch.geom_type == "Polygon" else list(ch.geoms)
    rings = [[[round(x * 1e5), round(y * 1e5)] for x, y in p.exterior.coords] for p in polys if p.area > 1e-5]
    with open(os.path.join(ROOT, "data", "border.json"), "w") as f:
        json.dump({"source": "swissBOUNDARIES3D © swisstopo (vereinfacht)", "note": "Schweiz + Liechtenstein, Koordinaten ·1e5", "rings": rings}, f, separators=(",", ":"))
    print("Grenze:", sum(len(r) for r in rings), "Punkte")

    tree, lines = network_tree()
    places = fetch_places(F.s3())
    keep, seen = [], set()
    for x, y, c, nm in places:
        p = Point(x, y)
        near = tree.query(p.buffer(0.002))
        d = min((lines[i].distance(p) for i in near), default=1)
        if d * 111000 * 0.75 > 150:  # grob in Metern (Breitengrad ~46.5°)
            continue
        k = (nm.lower(), round(x, 3), round(y, 3))
        if k in seen:
            continue
        seen.add(k)
        keep.append([round(x * 1e5), round(y * 1e5), c, nm[:48]])
    keep.sort()
    with open(os.path.join(ROOT, "data", "pois.json"), "w") as f:
        json.dump({"source": f"Overture Maps {F.RELEASE} places (© OpenStreetMap-Mitwirkende u. a.)",
                   "cats": ["Restaurant", "Café", "Gasthaus", "Bar", "Glace"], "p": keep}, f, ensure_ascii=False, separators=(",", ":"))
    print("Pausenorte:", len(keep))


if __name__ == "__main__":
    main()
