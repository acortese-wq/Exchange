#!/usr/bin/env python3
"""
Passfahrt – Strassennetz zusammenhängend machen
Urheber: Alessandro Cortese

0. Kurze Naturbelag-Stücke (≤ 800 m, öffentlich befahrbar) aufnehmen, wenn sie sonst abgeschnittene
   Asphaltstrassen anbinden (z. B. hinteres Safiental). Sie sind markiert (Feld 8 = 1); der Router meidet sie.
1. Nahtstellen schliessen: Inseln, deren Sackgassen-Ende nahe am Hauptnetz liegt
   (Kachel- oder Datensatzgrenze swissTLM3D ↔ Overture), erhalten eine kurze Verbindungskante.
2. Was danach nicht erreichbar ist (nur über Naturbelag/Fusswege erreichbar oder am Rand des
   Datengebiets abgeschnitten), wird entfernt – so führt jeder Punkt im Netz zu jedem anderen.

Aufruf: python3 tools/connect_network.py   (liest und schreibt data/network.json)
"""
import glob
import json
import math
import os
import sys
from collections import defaultdict

ROOT = os.path.join(os.path.dirname(__file__), "..")
NET = os.path.join(ROOT, "data", "network.json")

SEAM_ANY = 15      # m: jede Annäherung gilt als Naht
SEAM_DEADEND = 50  # m: Sackgassen-Ende → Hauptnetz
SEAM_MAIN = 120    # m: Haupt-/Verbindungsstrasse, Sackgasse ↔ Sackgasse
CELL = 0.002       # Gitter ≈ 150–220 m


def dist(ax, ay, bx, by):
    k = math.cos(math.radians((ay + by) / 2))
    return math.hypot((bx - ax) * k, by - ay) * math.pi / 180 * 6371000


def components(nn, edges):
    parent = list(range(nn))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    for e in edges:
        ra, rb = find(e[0]), find(e[1])
        if ra != rb:
            parent[ra] = rb
    return [find(i) for i in range(nn)]


def gravel_segments():
    """Kurze, öffentlich befahrbare Naturbelag-Abschnitte aus dem swissTLM3D-Zwischenspeicher."""
    sys.path.insert(0, os.path.dirname(__file__))
    import build_network as N  # noqa: E402
    import access_bans  # noqa: E402
    bans = access_bans.Bans()  # Wald-/Flurwege mit Fahrverbot laut OSM nicht als Verbindung nehmen
    out, seen = [], set()
    for f in glob.glob(os.path.join(os.path.dirname(__file__), ".cache", "[0-9]*_*_*_*.json")):
        try:
            with open(f) as fh:
                res = json.load(fh)
        except Exception:
            continue
        if not isinstance(res, list):
            continue
        for r in res:
            p = r.get("properties") or {}
            fid = r.get("featureId") or r.get("id")
            if fid in seen or p.get("belagsart") != 200:
                continue
            seen.add(fid)
            q = dict(p, belagsart=100)
            if not N.keep(q):
                continue
            g = r["geometry"]
            for line in (g["coordinates"] if g["type"] == "MultiLineString" else [g["coordinates"]]):
                L = sum(dist(*line[i - 1][:2], *line[i][:2]) for i in range(1, len(line)))
                if 2 <= len(line) and L <= 800 and not bans.banned([[c[0], c[1]] for c in line]):
                    out.append(([[c[0], c[1]] for c in line], L, N.classify(p), p.get("strassenname") or ""))
    return out


def edge_pts(nodes, e):
    """Stützpunkte einer Kante als ganze Zahlen (·1e5)."""
    x, y = nodes[2 * e[0]], nodes[2 * e[0] + 1]
    out = [(x, y)]
    d = e[6]
    for k in range(0, len(d), 2):
        x += d[k]; y += d[k + 1]
        out.append((x, y))
    out.append((nodes[2 * e[1]], nodes[2 * e[1] + 1]))
    return out


def make_edge(a, b, pts, cls, curv, name, extra):
    """Kante aus Stützpunkten (erster/letzter = Knoten a/b)."""
    deltas = []
    for i in range(1, len(pts) - 1):
        deltas += [pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]
    L = sum(dist(pts[i - 1][0] / 1e5, pts[i - 1][1] / 1e5, pts[i][0] / 1e5, pts[i][1] / 1e5) for i in range(1, len(pts)))
    return [a, b, cls, round(max(L, 0.5), 1), curv, name, deltas] + extra


def add_gravel(data, X, Y, edges, nn, max_island_gravel=1500):
    """Naturbelag-Stücke als eigenes Teilnetz einfügen (Kanten an Treffpunkten auftrennen),
    dann je abgeschnittener Asphalt-Insel nur den kürzesten Schotterweg zum Hauptnetz behalten."""
    import heapq
    segs = gravel_segments()
    print(f"{len(segs)} kurze Naturbelag-Abschnitte im Zwischenspeicher", flush=True)
    nodes = data["nodes"]
    names = data["names"]
    name_ix = {n: i for i, n in enumerate(names)}
    n_paved_edges = len(edges)
    # --- Knoten-Gitter
    grid = defaultdict(list)

    def add_node(xi, yi):
        nodes.extend([xi, yi])
        i = len(nodes) // 2 - 1
        X.append(xi / 1e5); Y.append(yi / 1e5)
        grid[(int(X[i] // CELL), int(Y[i] // CELL))].append(i)
        return i
    for i in range(len(X)):
        grid[(int(X[i] // CELL), int(Y[i] // CELL))].append(i)

    def near_node(x, y, tol):
        best = (tol, -1)
        gx, gy = int(x // CELL), int(y // CELL)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for j in grid.get((gx + dx, gy + dy), ()):
                    d = dist(x, y, X[j], Y[j])
                    if d <= best[0]:
                        best = (d, j)
        return best[1]
    # --- Stützpunkt-Gitter der Asphaltkanten (für Treffpunkte mitten auf einer Kante)
    vgrid = defaultdict(list)
    for ei in range(n_paved_edges):
        pts = edge_pts(nodes, edges[ei])
        for k in range(1, len(pts) - 1):
            vgrid[(int(pts[k][0] / 1e5 // CELL), int(pts[k][1] / 1e5 // CELL))].append((ei, k))
    splits = defaultdict(dict)  # Kante → {Stützpunkt-Index: neuer Knoten}

    def attach(x, y):
        j = near_node(x, y, 4)
        if j >= 0:
            return j
        best = (10, None)
        gx, gy = int(x // CELL), int(y // CELL)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for ei, k in vgrid.get((gx + dx, gy + dy), ()):
                    p = edge_pts(nodes, edges[ei])[k]
                    d = dist(x, y, p[0] / 1e5, p[1] / 1e5)
                    if d <= best[0]:
                        best = (d, (ei, k, p))
        if best[1]:
            ei, k, p = best[1]
            if k not in splits[ei]:
                splits[ei][k] = add_node(*p)
            return splits[ei][k]
        return add_node(round(x * 1e5), round(y * 1e5))  # freies Ende (Kette aus Naturbelag-Stücken)
    gedges = []
    for line, L, cls, nm in segs:
        a = attach(*line[0])
        b = attach(*line[-1])
        if a == b:
            continue
        if nm not in name_ix:
            name_ix[nm] = len(names)
            names.append(nm)
        pts = [(nodes[2 * a], nodes[2 * a + 1])] + [(round(c[0] * 1e5), round(c[1] * 1e5)) for c in line[1:-1]] + [(nodes[2 * b], nodes[2 * b + 1])]
        gedges.append(make_edge(a, b, pts, max(cls, 2), 0, name_ix[nm], [1]))
    # --- aufgetrennte Asphaltkanten ersetzen
    new_paved = []
    for ei, sp in splits.items():
        e = edges[ei]
        pts = edge_pts(nodes, e)
        cut = sorted(sp)
        bounds = [0] + cut + [len(pts) - 1]
        ids = [e[0]] + [sp[k] for k in cut] + [e[1]]
        for t in range(len(bounds) - 1):
            part = pts[bounds[t]:bounds[t + 1] + 1]
            frac_curv = e[4] * (bounds[t + 1] - bounds[t]) / max(1, len(pts) - 1)
            new_paved.append(make_edge(ids[t], ids[t + 1], part, e[2], round(frac_curv, 1), e[5], list(e[7:])))
    for ei in sorted(splits, reverse=True):
        edges.pop(ei)
    edges.extend(new_paved)
    nn2 = len(X)
    # --- Asphalt-Komponenten
    pcomp = components(nn2, edges)
    size = defaultdict(int)
    for i in range(nn2):
        size[pcomp[i]] += 1
    main_c = max(size, key=size.get)
    # --- Dijkstra vom Hauptnetz: Asphalt kostet 0, Naturbelag seine Länge
    adj = defaultdict(list)
    for gi, e in enumerate(gedges):
        adj[e[0]].append((e[1], e[3], gi))
        adj[e[1]].append((e[0], e[3], gi))
    for e in edges:
        adj[e[0]].append((e[1], 0.0, -1))
        adj[e[1]].append((e[0], 0.0, -1))
    D = [math.inf] * nn2
    prev = [None] * nn2
    h = []
    for i in range(nn2):
        if pcomp[i] == main_c:
            D[i] = 0.0
            h.append((0.0, i))
    heapq.heapify(h)
    while h:
        d, u = heapq.heappop(h)
        if d > D[u] or d > max_island_gravel:
            continue
        for v, w, gi in adj[u]:
            nd = d + w
            if nd < D[v]:
                D[v] = nd
                prev[v] = (u, gi)
                heapq.heappush(h, (nd, v))
    # je Asphalt-Insel: Knoten mit kleinster Schotter-Distanz → Weg zurückverfolgen
    best = {}
    paved_nodes = set()
    for e in edges:
        paved_nodes.add(e[0]); paved_nodes.add(e[1])
    for i in paved_nodes:
        c = pcomp[i]
        if c != main_c and D[i] <= max_island_gravel and (c not in best or D[i] < D[best[c]]):
            best[c] = i
    use = set()
    for c, i in best.items():
        u = i
        while prev[u] is not None:
            pu, gi = prev[u]
            if gi >= 0:
                use.add(gi)
            u = pu
    total = sum(gedges[gi][3] for gi in use)
    edges.extend(gedges[gi] for gi in sorted(use))
    print(f"{len(splits)} Asphaltkanten an Treffpunkten aufgetrennt · {len(best)} Inseln über Naturbelag erreichbar", flush=True)
    return len(use), total, nn2


def main(path=NET):
    with open(path) as f:
        data = json.load(f)
    nodes, edges = data["nodes"], data["edges"]
    nn = len(nodes) // 2
    X = [nodes[2 * i] / 1e5 for i in range(nn)]
    Y = [nodes[2 * i + 1] / 1e5 for i in range(nn)]
    g_added, g_km, nn = add_gravel(data, X, Y, edges, nn)
    print(f"{g_added} Naturbelag-Verbindungen ({g_km / 1000:.1f} km) ergänzt", flush=True)
    deg = [0] * nn
    ncls = [9] * nn
    for e in edges:
        for v in (e[0], e[1]):
            deg[v] += 1
            ncls[v] = min(ncls[v], e[2])
    added = 0
    for rnd in range(6):
        comp = components(nn, edges)
        size = defaultdict(int)
        for c in comp:
            size[c] += 1
        main_c = max(size, key=size.get)
        grid = defaultdict(list)
        for i in range(nn):
            if comp[i] == main_c:
                grid[(int(X[i] // CELL), int(Y[i] // CELL))].append(i)
        # beste Verbindung je Insel
        best = {}
        for i in range(nn):
            c = comp[i]
            if c == main_c or deg[i] == 0:
                continue
            gx, gy = int(X[i] // CELL), int(Y[i] // CELL)
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for j in grid.get((gx + dx, gy + dy), ()):
                        d = dist(X[i], Y[i], X[j], Y[j])
                        ok = d <= SEAM_ANY or (deg[i] == 1 and d <= SEAM_DEADEND) or \
                            (deg[i] == 1 and deg[j] == 1 and ncls[i] <= 2 and ncls[j] <= 2 and d <= SEAM_MAIN)
                        if ok and (c not in best or d < best[c][0]):
                            best[c] = (d, i, j)
        if not best:
            break
        for c, (d, i, j) in best.items():
            edges.append([i, j, max(ncls[i], ncls[j]) if max(ncls[i], ncls[j]) < 9 else 3, round(max(d, 0.5), 1), 0, 0, []])
            deg[i] += 1
            deg[j] += 1
            added += 1
        print(f"Runde {rnd + 1}: {len(best)} Nahtstellen geschlossen", flush=True)

    comp = components(nn, edges)
    size = defaultdict(int)
    for c in comp:
        size[c] += 1
    main_c = max(size, key=size.get)
    keep = [comp[i] == main_c for i in range(nn)]
    new_id = [-1] * nn
    nodes2 = []
    for i in range(nn):
        if keep[i]:
            new_id[i] = len(nodes2) // 2
            nodes2 += [nodes[2 * i], nodes[2 * i + 1]]
    km_all = sum(e[3] for e in edges) / 1000
    edges2 = []
    for e in edges:
        if keep[e[0]]:
            e2 = list(e)
            e2[0], e2[1] = new_id[e[0]], new_id[e[1]]
            edges2.append(e2)
    km_keep = sum(e[3] for e in edges2) / 1000
    data["nodes"], data["edges"] = nodes2, edges2
    data["connected"] = f"zusammenhängend: {g_added} kurze Naturbelag-Verbindungen, {added} Nahtstellen geschlossen, {km_all - km_keep:.0f} km unerreichbare Inseln entfernt"
    with open(path, "w") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{added} Verbindungen ergänzt · entfernt {nn - len(nodes2) // 2} Knoten / {km_all - km_keep:.1f} km · "
          f"Netz {len(nodes2) // 2} Knoten, {len(edges2)} Kanten, {km_keep:.0f} km")


if __name__ == "__main__":
    main(*sys.argv[1:])
