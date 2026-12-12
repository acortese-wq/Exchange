"""
Passfahrt – swisstopo-Nebenstrassen mit Fahrverbot erkennen (Abgleich mit OpenStreetMap)
Urheber: Alessandro Cortese

Liest tools/.cache/overture_access.json (tools/fetch_access.py). Eine swissTLM3D-Strasse gilt als
gesperrt, wenn ihre Punkte (ohne die Enden an den Kreuzungen) überwiegend auf OSM-Abschnitten
liegen, die für Motorfahrzeuge gesperrt sind (Wald-/Flurweg, Fussweg, Fahrverbot), und kaum auf
offenen Strassen.
"""
import json
import math
import os

from shapely import STRtree
from shapely.geometry import LineString, Point

HERE = os.path.dirname(__file__)
FILE = os.path.join(HERE, ".cache", "overture_access.json")
KX, KY = 111320 * math.cos(math.radians(46.7)), 110540  # m pro Grad (lokal eben, Graubünden)
NEAR = 14   # m: so nah muss ein OSM-Abschnitt liegen
BAN_SHARE = 0.6
ROAD_SHARE = 0.2


class Bans:
    def __init__(self, path=FILE):
        self.ok = os.path.exists(path)
        if not self.ok:
            return
        with open(path) as f:
            ways = json.load(f)["ways"]
        self.flags = [w[0] for w in ways]
        self.tree = STRtree([LineString([(x * KX, y * KY) for x, y in w[1]]) for w in ways])

    def samples(self, line):
        pts = [(x * KX, y * KY) for x, y in line]
        seg = [math.dist(a, b) for a, b in zip(pts, pts[1:])]
        L = sum(seg)
        if L < 1:
            return []
        n = max(3, int(L / 25))
        out = []
        for k in range(n):
            t = (0.1 + 0.8 * (k + 0.5) / n) * L
            acc = 0.0
            for (a, b), s in zip(zip(pts, pts[1:]), seg):
                if acc + s >= t and s > 0:
                    f = (t - acc) / s
                    out.append(Point(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f))
                    break
                acc += s
        return out

    def banned(self, line):
        """True, wenn die Strasse laut OSM für Töffs gesperrt ist; None ohne Daten."""
        if not self.ok:
            return None
        sp = self.samples(line)
        if not sp:
            return False
        idx, _ = self.tree.query_nearest(sp, max_distance=NEAR, return_distance=True, all_matches=False)
        b = r = 0
        seen = set()
        for i_pt, i_way in zip(idx[0], idx[1]):
            if i_pt in seen:
                continue
            seen.add(i_pt)
            if self.flags[i_way] == "b":
                b += 1
            else:
                r += 1
        n = len(sp)
        return b >= BAN_SHARE * n and r <= ROAD_SHARE * n
