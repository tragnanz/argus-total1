"""Statistiche della quota dentro il poligono: media, dislivello e superficie vicina alla media."""
import numpy as np

from app.routers.satellite import dem_stats


def test_dem_stats_inside_polygon():
    # griglia 10 m, 100×100 px, pendenza da 100 a 199 m lungo x; il poligono prende la metà sinistra
    import pyproj
    epsg, res, n = 32632, 10.0, 100
    minx, top = 500000.0, 5000000.0
    dem = np.tile(100 + np.arange(n, dtype=float), (n, 1))
    to_wgs = pyproj.Transformer.from_crs(epsg, 4326, always_xy=True)
    ring = [to_wgs.transform(x, y) for x, y in [(minx, top - n * res), (minx + n * res / 2, top - n * res),
                                                  (minx + n * res / 2, top), (minx, top), (minx, top - n * res)]]
    s = dem_stats(dem, {"type": "Polygon", "coordinates": [ring]}, {"epsg": epsg, "minx": minx, "top": top, "res": res, "hp": n, "wp": n})
    assert 99 <= s["min"] <= 101 and 148 <= s["max"] <= 151
    assert abs(s["mean"] - 124.5) < 1.5
    assert abs(s["relief"] - (s["max"] - s["min"])) < 0.11
    b1 = next(x for x in s["near_mean"] if x["band_m"] == 1.0)["pct"]
    assert 2 <= b1 <= 7                     # 3 colonne su 50 entro ±1 m
    assert next(x for x in s["near_mean"] if x["band_m"] == 10.0)["pct"] > 35
