"""Carta consigliata del suolo: indice di qualità, classi, quartili e suolo sotto i pivot (dati sintetici)."""
import numpy as np
from rasterio.transform import from_bounds

import analysis.soilmap as sm


def _G():
    h = w = 40
    sand = np.tile(np.linspace(20, 92, w), (h, 1)); clay = np.full((h, w), 20.0)
    L = {"sand": sand, "clay": clay, "ph": np.full((h, w), 6.8), "stone": np.full((h, w), 2.0), "rock": np.full((h, w), 150.0)}
    G = {"layers": L, "tr": from_bounds(10.0, 45.0, 10.04, 45.04, w, h), "w": w, "h": h, "res": 100.0, "source": "test", "bbox": (10.0, 45.0, 10.04, 45.04)}
    G.update(sm.quality(L)); G["inside"] = np.ones((h, w), bool)
    return G


def test_quality_prefers_loam_over_sand():
    G = _G()
    assert G["score"][:, 2].mean() > G["score"][:, -2].mean() + 20      # franco meglio della sabbia
    assert (G["lim"][:, -1] >= 0).all()                                  # sulla sabbia c'è un fattore limitante
    s = sm.summary(G)
    assert abs(sum(s["classes"].values()) - s["area_ha"]) < 1
    assert s["classes"]["scarso"] > 0 and s["classes"]["ottimo"] + s["classes"]["buono"] > 0


def test_relative_quartiles_and_pivots():
    G = _G()
    t = sm.rel_thresholds(G)
    assert t[0] > t[1] > t[2]
    png = sm.map_png(G, rel=True)
    assert png[:4] == b"\x89PNG"
    pv = sm.pivot_soil(G, [{"lat": 45.02, "lng": 10.005, "r": 300}, {"lat": 45.02, "lng": 10.035, "r": 300}])
    assert pv[0]["score"] > pv[1]["score"] and pv[1]["poor_pct"] >= pv[0]["poor_pct"]
