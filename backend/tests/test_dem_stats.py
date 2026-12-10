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


def test_dem_stats_parts_union():
    # due quadrati separati (colonne 0–19 e 80–99): la media ignora la fascia in mezzo
    import pyproj
    epsg, res, n = 32632, 10.0, 100
    minx, top = 500000.0, 5000000.0
    dem = np.tile(100 + np.arange(n, dtype=float), (n, 1))
    to_wgs = pyproj.Transformer.from_crs(epsg, 4326, always_xy=True)
    def sq(x0, x1):
        return {"type": "Polygon", "coordinates": [[to_wgs.transform(x, y) for x, y in
                [(minx + x0 * res, top - n * res), (minx + x1 * res, top - n * res), (minx + x1 * res, top), (minx + x0 * res, top), (minx + x0 * res, top - n * res)]]]}
    hull = sq(0, 100)
    g = {"epsg": epsg, "minx": minx, "top": top, "res": res, "hp": n, "wp": n}
    s = dem_stats(dem, hull, g, parts=[sq(0, 20), sq(80, 100)])
    assert abs(s["mean"] - 149.5) < 1.5 and s["relief"] > 95
    b10 = next(x for x in s["near_mean"] if x["band_m"] == 10.0)["pct"]
    assert b10 < 5                           # in mezzo non c'è terreno della cartella
