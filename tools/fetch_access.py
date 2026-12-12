#!/usr/bin/env python3
"""
Passfahrt – Fahrverbote aus OpenStreetMap (via Overture Maps) für das Bündner Netz
Urheber: Alessandro Cortese

swissTLM3D führt viele Wald- und Flurstrassen als 3- bzw. 4-m-Strasse ohne Beschränkung
(z. B. Pradamalerstrasse Felsberg–Tamins), obwohl dort ein allgemeines Fahrverbot gilt.
In OpenStreetMap sind solche Strecken als Weg (track, Fuss-/Rad-/Reitweg) oder mit
«motor_vehicle=no» erfasst. Dieses Skript lädt die OSM-Abschnitte im Gebiet des Netzes und
schreibt sie markiert nach tools/.cache/overture_access.json:

  "b" = für Töffs gesperrt (Weg ohne Freigabe für Motorfahrzeuge oder allgemeines Fahrverbot,
        auch «Zubringer gestattet» – für eine Ausfahrt nicht erlaubt)
  "r" = Strasse, für Motorfahrzeuge offen

build_network.py und connect_network.py lassen swisstopo-Nebenstrassen weg, die überwiegend
auf gesperrten OSM-Abschnitten liegen (tools/access_bans.py).

Aufruf:  python3 tools/fetch_access.py      (benötigt: pip install pyarrow shapely)
"""
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import pyarrow.compute as pc
import pyarrow.fs as pfs
import pyarrow.parquet as pq
from shapely import wkb

sys.path.insert(0, os.path.dirname(__file__))
import build_routes as B  # noqa: E402
import fetch_overture as F  # noqa: E402

OUT = os.path.join(B.CACHE_DIR, "overture_access.json")
NET = os.path.join(os.path.dirname(__file__), "..", "data", "network.json")
CELL = 0.02  # Grad – nur Kacheln, in denen das Netz Knoten hat (± 1 Zelle)

WAYS = {"track", "path", "footway", "cycleway", "bridleway", "steps", "pedestrian"}
ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service"}
MOTOR = {"motor_vehicle", "motorcycle", "vehicle", "moped"}


def _covers(r):
    b = r.get("between")
    return not b or (b[1] - b[0]) >= 0.5


def motor_denied(ar):
    """Allgemeines Fahrverbot für Motorfahrzeuge (ohne Zeitfenster, Richtung oder Gewichtslimite)."""
    for r in ar or []:
        if r.get("access_type") != "denied" or not _covers(r):
            continue
        w = r.get("when") or {}
        if w.get("heading") or w.get("during") or w.get("vehicle"):
            continue  # Einbahn, zeitlich, nur für Lastwagen …
        mode = w.get("mode")
        if mode is None or MOTOR & set(mode):
            return True
    return False


def motor_allowed(ar):
    """Ausdrücklich für Motorfahrzeuge freigegeben (ohne «nur Zubringer», «privat» …)."""
    for r in ar or []:
        if r.get("access_type") not in ("allowed", "designated") or not _covers(r):
            continue
        w = r.get("when") or {}
        if w.get("using") or w.get("recognized") or w.get("during"):
            continue
        mode = w.get("mode")
        if mode and MOTOR & set(mode):
            return True
    return False


def flag(cls, ar):
    if cls in WAYS:
        return "r" if motor_allowed(ar) else "b"
    if cls in ROADS or cls == "unknown":
        return "b" if motor_denied(ar) and not motor_allowed(ar) else "r"
    return None


def main():
    t0 = time.time()
    with open(NET) as f:
        nodes = json.load(f)["nodes"]
    cells = set()
    for i in range(0, len(nodes), 2):
        cx, cy = int(nodes[i] / 1e5 // CELL), int(nodes[i + 1] / 1e5 // CELL)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                cells.add((cx + dx, cy + dy))
    xs = [c[0] for c in cells]
    ys = [c[1] for c in cells]
    W, E, S, N = min(xs) * CELL, (max(xs) + 1) * CELL, min(ys) * CELL, (max(ys) + 1) * CELL
    print(f"Gebiet {W:.2f}–{E:.2f} / {S:.2f}–{N:.2f}, {len(cells)} Zellen")

    fs = F.s3()
    base = f"overturemaps-us-west-2/release/{F.RELEASE}/theme=transportation/type=segment/"
    files = [i.path for i in fs.get_file_info(pfs.FileSelector(base)) if i.path.endswith(".parquet")]

    def scan(path):
        pf = pq.ParquetFile(path, filesystem=fs)
        md = pf.metadata
        names = [md.row_group(0).column(i).path_in_schema for i in range(md.num_columns)]
        idx = {k: names.index("bbox." + k) for k in ("xmin", "xmax", "ymin", "ymax")}
        out = []
        for g in range(md.num_row_groups):
            st = {k: md.row_group(g).column(i).statistics for k, i in idx.items()}
            if not (st["xmax"].max < W or st["xmin"].min > E or st["ymax"].max < S or st["ymin"].min > N):
                out.append((path, g))
        return out

    with ThreadPoolExecutor(max_workers=16) as ex:
        groups = [x for res in ex.map(scan, files) for x in res]
    print(f"{len(groups)} Blöcke ({time.time() - t0:.0f} s)")

    done = [0]

    def read(pg):
        path, g = pg
        t = pq.ParquetFile(path, filesystem=fs).read_row_group(g, columns=["subtype", "class", "access_restrictions", "geometry", "bbox"])
        bb = t.column("bbox")
        m = pc.and_(pc.and_(pc.greater_equal(pc.struct_field(bb, "xmax"), W), pc.less_equal(pc.struct_field(bb, "xmin"), E)),
                    pc.and_(pc.greater_equal(pc.struct_field(bb, "ymax"), S), pc.less_equal(pc.struct_field(bb, "ymin"), N)))
        t = t.filter(pc.and_(m, pc.equal(t.column("subtype"), "road")))
        res = []
        for r in t.to_pylist():
            b = r["bbox"]
            cx, cy = int(((b["xmin"] + b["xmax"]) / 2) // CELL), int(((b["ymin"] + b["ymax"]) / 2) // CELL)
            if (cx, cy) not in cells:
                continue
            fl = flag(r["class"], r["access_restrictions"])
            if not fl:
                continue
            g = wkb.loads(r["geometry"])
            if g.geom_type != "LineString":
                continue
            res.append([fl, [[round(x, 5), round(y, 5)] for x, y in g.coords]])
        done[0] += 1
        if done[0] % 20 == 0:
            print(f"\r  {done[0]}/{len(groups)} Blöcke, {time.time() - t0:.0f} s", end="", flush=True)
        return res

    out = []
    with ThreadPoolExecutor(max_workers=8) as ex:
        for res in ex.map(read, groups):
            out += res
    nb = sum(1 for x in out if x[0] == "b")
    print(f"\n{len(out)} OSM-Abschnitte, davon {nb} gesperrt ({time.time() - t0:.0f} s)")
    with open(OUT, "w") as f:
        json.dump({"source": "Overture Maps (ODbL, © OpenStreetMap-Mitwirkende)", "release": F.RELEASE, "ways": out}, f, separators=(",", ":"))


if __name__ == "__main__":
    main()
