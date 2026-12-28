"""Siti per dighe su un terreno sintetico con tre valli e campi a valle."""
import numpy as np
import pyproj

from analysis.dams import find_dam_sites


class _Valleys:
    def fetch_dem(self, b, e, w, h, dem_instance=None):
        minx, miny, maxx, maxy = b
        xs = minx + (np.arange(w) + 0.5) * (maxx - minx) / w
        ys = maxy - (np.arange(h) + 0.5) * (maxy - miny) / h
        X, Y = np.meshgrid(xs - (minx + maxx) / 2, ys - (miny + maxy) / 2)
        z = 400 - 0.012 * Y
        for x0, A in ((-2500, 35), (0, 45), (2600, 30)):
            cx = x0 + 300 * np.sin(Y / 1500)
            wv = 450 + 300 * np.sin(Y / 900 + x0) ** 2
            z -= A * np.exp(-((X - cx) / wv) ** 2)
        z += 25 * np.sin(X / 700) * np.cos(Y / 900)
        return z.astype("float32")


def test_dam_sites_upstream_of_axis_and_outside_fields():
    to = pyproj.Transformer.from_crs(4326, 32631, always_xy=True)
    fr = pyproj.Transformer.from_crs(32631, 4326, always_xy=True)
    x, y = to.transform(2.6, 9.3)
    ring = [list(fr.transform(x + dx, y + dy)) for dx, dy in
            ((-1500, 2500), (1500, 2500), (1500, 4000), (-1500, 4000), (-1500, 2500))]
    out = find_dam_sites(_Valleys(), [{"type": "Polygon", "coordinates": [ring]}],
                         climate={"rain_month_mm": [70] * 12, "eto_year_mm": 1700})
    s = out["sites"]
    assert len(s) >= 3
    assert all(a["vol_m3"] > 0 and a["fill_m3"] > 0 and a["len_m"] <= 400 for a in s)
    assert s[0]["ratio"] >= s[-1]["ratio"]
    assert out["streams"]["features"]
