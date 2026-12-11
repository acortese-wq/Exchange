#!/usr/bin/env python3
"""
Passfahrt – Geländehöhen aus dem swisstopo-Terrain (quantized-mesh, weltweit, Level 14)
Urheber: Alessandro Cortese

Dasselbe Gelände, das die App in 3D zeigt – Fahrzeug und Strasse liegen damit exakt auf dem Boden,
auch in Italien und Österreich.

Aufruf:  python3 tools/terrain.py in.json out.json     (in: [[lon, lat], …]  →  out: [h, …])
"""
import gzip
import json
import os
import struct
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import numpy as np

BASE = "https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/20250101/{z}/{x}/{y}.terrain?v=1.43646.0"
CACHE = os.path.join(os.path.dirname(__file__), ".cache", "qm")
LEVEL = 14


def tile_of(lon, lat, z):
    size = 180.0 / (2 ** z)
    return int((lon + 180) / size), int((lat + 90) / size)


def fetch(z, x, y):
    path = os.path.join(CACHE, f"{z}_{x}_{y}.bin")
    if os.path.exists(path):
        with open(path, "rb") as f:
            return f.read()
    req = urllib.request.Request(BASE.format(z=z, x=x, y=y), headers={"Accept": "application/vnd.quantized-mesh"})
    for k in range(4):
        try:
            b = urllib.request.urlopen(req, timeout=40).read()
            break
        except Exception as e:  # noqa: BLE001
            if getattr(e, "code", 0) == 404:
                return None
            time.sleep(1 + 2 * k)
    else:
        raise RuntimeError(f"Kachel {z}/{x}/{y} nicht ladbar")
    if b[:2] == b"\x1f\x8b":
        b = gzip.decompress(b)
    os.makedirs(CACHE, exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(b)
    os.replace(tmp, path)
    return b


def zz(v):
    return (v >> 1) ^ (-(v & 1))


def decode(b):
    """→ (u, v in 0..1, h in m, Dreiecke [n,3])"""
    min_h, max_h = struct.unpack_from("<2f", b, 24)
    n = struct.unpack_from("<I", b, 88)[0]
    o = 92
    arr = np.frombuffer(b, dtype="<u2", count=3 * n, offset=o).astype(np.int64)
    o += 6 * n
    out = []
    for k in range(3):
        d = arr[k * n:(k + 1) * n]
        d = (d >> 1) ^ (-(d & 1))
        out.append(np.cumsum(d))
    u, v, h = out
    big = n > 65536
    if big and o % 4:
        o += 4 - o % 4
    elif not big and o % 2:
        o += 1
    tc = struct.unpack_from("<I", b, o)[0]
    o += 4
    idx = np.frombuffer(b, dtype="<u4" if big else "<u2", count=3 * tc, offset=o).astype(np.int64)
    # High-Water-Mark-Dekodierung
    res = np.empty_like(idx)
    hw = 0
    for i, c in enumerate(idx.tolist()):
        val = hw - c
        res[i] = val
        if c == 0:
            hw += 1
    return u / 32767.0, v / 32767.0, min_h + h / 32767.0 * (max_h - min_h), res.reshape(-1, 3)


def sample_tile(mesh, pu, pv):
    u, v, h, tri = mesh
    ax, ay = u[tri[:, 0]], v[tri[:, 0]]
    bx, by = u[tri[:, 1]], v[tri[:, 1]]
    cx, cy = u[tri[:, 2]], v[tri[:, 2]]
    det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
    det[det == 0] = 1e-12
    out = np.full(len(pu), np.nan)
    for i in range(len(pu)):
        l1 = ((by - cy) * (pu[i] - cx) + (cx - bx) * (pv[i] - cy)) / det
        l2 = ((cy - ay) * (pu[i] - cx) + (ax - cx) * (pv[i] - cy)) / det
        l3 = 1 - l1 - l2
        m = (l1 >= -1e-6) & (l2 >= -1e-6) & (l3 >= -1e-6)
        k = np.argmax(m)
        if m[k]:
            out[i] = l1[k] * h[tri[k, 0]] + l2[k] * h[tri[k, 1]] + l3[k] * h[tri[k, 2]]
    return out


def sample(points, level=LEVEL):
    pts = np.asarray(points, dtype=float)
    size = 180.0 / (2 ** level)
    tx = np.floor((pts[:, 0] + 180) / size).astype(int)
    ty = np.floor((pts[:, 1] + 90) / size).astype(int)
    keys = sorted(set(zip(tx.tolist(), ty.tolist())))
    with ThreadPoolExecutor(max_workers=8) as ex:
        blobs = dict(zip(keys, ex.map(lambda k: fetch(level, k[0], k[1]), keys)))
    h = np.full(len(pts), np.nan)
    for k in keys:
        sel = np.where((tx == k[0]) & (ty == k[1]))[0]
        b = blobs[k]
        if b is None:
            continue
        mesh = decode(b)
        w = -180 + k[0] * size
        s = -90 + k[1] * size
        h[sel] = sample_tile(mesh, (pts[sel, 0] - w) / size, (pts[sel, 1] - s) / size)
    if np.isnan(h).any() and level > 10:
        bad = np.where(np.isnan(h))[0]
        h[bad] = sample(pts[bad].tolist(), level - 1)
    return h


if __name__ == "__main__":
    with open(sys.argv[1]) as f:
        pts = json.load(f)
    t0 = time.time()
    hs = sample(pts)
    with open(sys.argv[2], "w") as f:
        json.dump([round(float(x), 1) for x in hs], f)
    print(f"{len(pts)} Höhen in {time.time() - t0:.0f} s", file=sys.stderr)
