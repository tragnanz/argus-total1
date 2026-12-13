"""Zone omogenee: k-medie, pulizia delle macchie, ordinamento e confidenza (dati sintetici)."""
import numpy as np

import analysis.soilzones as sz
from processing.providers.synthetic import SyntheticClient

G = {"type": "Polygon", "coordinates": [[[10.0, 45.0], [10.01, 45.0], [10.01, 45.008], [10.0, 45.008], [10.0, 45.0]]]}


def test_kmeans_separates_blobs():
    rng = np.random.default_rng(1)
    X = np.concatenate([rng.normal(0, 0.1, (300, 2)), rng.normal(3, 0.1, (300, 2)), rng.normal([0, 3], 0.1, (300, 2))])
    lab, C = sz.kmeans(X, 3)
    assert len(set(lab[:300])) == 1 and len(set(lab[300:600])) == 1 and len(set(lab[600:])) == 1
    assert len(set(lab)) == 3


def test_clean_absorbs_small_patches():
    L = np.zeros((40, 40), int); L[:, 20:] = 1; L[5:7, 5:7] = 1          # macchia di 4 px dentro la zona 0
    inside = np.ones_like(L, bool)
    out = sz._clean(L, inside, 2, min_px=10)
    assert out[5, 5] == 0 and out[30, 30] == 1


def test_zones_synthetic_end_to_end():
    sz._CACHE.clear()
    r = sz.soil_zones(SyntheticClient(), G, k=3)
    assert r["k"] == 3 and len(r["zones"]) == 3
    assert abs(sum(z["pct"] for z in r["zones"]) - 100) < 0.5
    prods = [z["prod_z"] for z in r["zones"]]
    assert prods == sorted(prods, reverse=True)                      # zona 1 = più produttiva
    assert all(z["confidence"] in ("alta", "media", "bassa") for z in r["zones"])
    assert r["image"].startswith("data:image/png;base64,") and len(r["features"]) == 3
    r4 = sz.soil_zones(SyntheticClient(), G, k=4)                     # strati in cache, solo nuovo raggruppamento
    assert r4["k"] == 4


def test_bare_soil_composite_from_dry_scenes():
    """Scene con suolo nudo: il composito restituisce la luminosità della metà chiara e di quella scura."""
    class C(SyntheticClient):
        def fetch_bands(self, bbox, epsg, w, h, day):
            a = np.zeros((7, h, w), "float32")
            refl = np.where(np.arange(w)[None, :] < w // 2, 0.12, 0.24) * np.ones((h, 1))
            a[0] = refl * 0.6; a[1] = refl * 0.8; a[2] = refl; a[3] = refl * 1.1; a[4] = refl * 1.2; a[5] = refl * 1.5
            a[6] = 5
            return a
    lay = sz.build_layers(C(), G)
    m = lay["inside"]
    left = lay["bright"][:, : lay["w"] // 3][m[:, : lay["w"] // 3]]; right = lay["bright"][:, -lay["w"] // 3:][m[:, -lay["w"] // 3:]]
    assert right.mean() > left.mean() * 1.8
    assert lay["bare_scenes"] >= 3 and lay["green_scenes"] == 0
    z = sz.zones_from_layers(lay, 2)
    assert z["layers"][0] == "bright"
    brs = [x["bright_rel"] for x in z["zones"]]
    assert brs == sorted(brs)                                          # senza colture: zona 1 = suolo più scuro


def test_sample_points_inside_their_zone():
    sz._CACHE.clear()
    r = sz.soil_zones(SyntheticClient(), G, k=3)
    pts = r["points"]
    assert {p["zone"] for p in pts} == {1, 2, 3}                     # almeno un punto per zona
    for z in r["zones"]:
        n = sum(1 for p in pts if p["zone"] == z["zone"])
        assert n == (2 if z["area_ha"] >= 8 else 1)
    assert all(p["edge_m"] >= 15 for p in pts)                       # lontani dai bordi
    ring = G["coordinates"][0]
    assert all(ring[0][0] < p["lon"] < ring[1][0] and ring[0][1] < p["lat"] < ring[2][1] for p in pts)


def test_zone_season_flags_lagging_zone():
    sz._CACHE.clear()
    r = sz.zone_season(SyntheticClient(), G, k=3, days=120)
    assert r["series"] and all("field" in s and s["zones"] for s in r["series"])
    assert r["k"] == 3 and isinstance(r["lagging"], list)
