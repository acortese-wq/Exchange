"""Tests für tools/build_routes.py – ausführen mit: python3 -m unittest discover -s tests -p 'test_*.py'"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
import build_routes as B  # noqa: E402


class BuildTests(unittest.TestCase):
    def test_lv95_hin_und_zurueck(self):
        for lon, lat in [(9.53, 46.85), (10.45, 46.53), (8.56, 46.56)]:
            e, n = B.wgs_to_lv95(lon, lat)
            lon2, lat2 = B.lv95_to_wgs(e, n)
            self.assertLess(B.dist([lon, lat], [lon2, lat2]), 2.0)
        e, n = B.wgs_to_lv95(7.43863, 46.95108)  # Bern, Referenzpunkt
        self.assertAlmostEqual(e, 2600000, delta=50)
        self.assertAlmostEqual(n, 1200000, delta=50)

    def test_tunnel_wird_geglaettet(self):
        # 2 km Strasse mit 5 % Steigung, dazwischen ein «Berg» von 150 m (Tunnel im Geländemodell)
        line = []
        for i in range(201):
            h = 1000 + i * 10 * 0.05
            if 90 <= i <= 110:
                h += 150 * (1 - abs(i - 100) / 10)
            line.append([9.8, 46.5 + i * 10 / 111195, h])
        out, st = B.fix_structures(line)
        self.assertEqual(len(st), 1)
        self.assertEqual(st[0]["type"], "tunnel")
        grades = [abs(out[i][2] - out[i - 1][2]) / 10 for i in range(1, len(out))]
        self.assertLess(max(grades), 0.17)


if __name__ == "__main__":
    unittest.main()
