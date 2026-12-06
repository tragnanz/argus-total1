"""Copertura verde fuori dal bordo dei pivot (effetto bordo): settori verdi e settori secchi."""
import numpy as np

from analysis.pivot_ndvi import edge_cover_from_ndvi


def test_edge_cover_sectors():
    # griglia 10 m, pivot di 300 m al centro; a est (x > centro) coltura verde fuori dal bordo, altrove suolo nudo
    res, n = 10.0, 160
    minx, maxy = 0.0, n * res
    cx = cy = n * res / 2
    xs = minx + (np.arange(n) + 0.5) * res
    X, _ = np.meshgrid(xs, xs)
    ndvi = np.where(X > cx + 50, 0.7, 0.1)
    out = edge_cover_from_ndvi(ndvi, minx, maxy, res, [{"r": 300}], [(cx, cy)])
    s = out["pivots"][0]["sectors"]
    assert len(s) == 36
    assert s[9] is not None and s[9] > 0.9          # 90°–100°: est, verde → riparato
    assert s[27] is not None and s[27] < 0.1        # 270°–280°: ovest, secco → esposto


def test_edge_cover_clouds_are_none():
    res, n = 10.0, 160
    ndvi = np.full((n, n), np.nan)
    out = edge_cover_from_ndvi(ndvi, 0.0, n * res, res, [{"r": 300}], [(n * res / 2, n * res / 2)])
    assert all(v is None for v in out["pivots"][0]["sectors"])
