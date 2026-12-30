"""Zone rosse: i pivot scorrono fuori, a parità di numero e raggi; se non c'è spazio restano dove sono."""
import numpy as np

from analysis import layout as L
from analysis.pivot_slide import slide

RING = [(0, 0), (2600, 0), (2600, 900), (0, 900), (0, 0)]


def _zone(x, y, w, res=20.0):
    k = np.arange(-w / 2 + res / 2, w / 2, res)
    a, b = np.meshgrid(x + k, y + k)
    return np.c_[a.ravel(), b.ravel()]


def test_la_fila_scorre():
    P = np.array([[410., 450.], [1230., 450.], [2050., 450.]]); r = np.full(3, 400.)
    # macchia sotto il bordo sinistro del primo pivot: basta spostare la fila a destra
    Q, before, after = slide(P, r, ring=RING, zones=[_zone(40, 450, 80)], res=20.0, gap=10.0)
    assert before > 0 and after == 0
    assert (Q[:, 0] > P[:, 0] + 20).all()
    assert min(Q[1, 0] - Q[0, 0], Q[2, 0] - Q[1, 0]) >= 809 and Q[2, 0] <= 2201


def test_senza_spazio_non_cambia():
    P = np.array([[410., 450.], [1230., 450.], [2050., 450.]]); r = np.full(3, 400.)
    ring = [(0, 0), (2460, 0), (2460, 900), (0, 900), (0, 0)]
    Q, before, after = slide(P, r, ring=ring, zones=[_zone(60, 450, 80)], res=20.0, gap=10.0)
    assert before == after and np.allclose(P, Q)


class Bump:
    """Piano con un dosso ripido e piccolo vicino al bordo del campo."""
    def fetch_dem(self, bbox, epsg, wp, hp, dem_instance=None):
        x0, y0, x1, y1 = bbox
        X, Y = np.meshgrid(np.linspace(x0, x1, wp), np.linspace(y1, y0, hp))
        cx, cy = x0 + 0.12 * (x1 - x0), y0 + 0.5 * (y1 - y0)
        return 100.0 + 25.0 * np.exp(-((X - cx) ** 2 + (Y - cy) ** 2) / (2 * 60.0 ** 2))


def test_layout_libero(monkeypatch):
    geom = {"type": "Polygon", "coordinates": [[[10.0, 45.0], [10.036, 45.0], [10.036, 45.0085], [10.0, 45.0085], [10.0, 45.0]]]}
    p = dict(radius_m=400, gap_m=10, transport="buried", slope_max_pct=7, dem_smooth_m=0, free_layout=True, min_pivot_pct=70, allow_climate_network=False)
    L._DEM_CACHE.clear(); b = L.compute_layout(Bump(), geom, dict(p))["meta"]
    monkeypatch.setattr(L, "_red_zones", lambda *a, **k: [])
    L._DEM_CACHE.clear(); a = L.compute_layout(Bump(), geom, dict(p))["meta"]
    assert b["n_pivots"] == a["n_pivots"] and abs(b["net_ha"] - a["net_ha"]) < 0.11
    assert b["red_after_ha"] <= b["red_before_ha"]


def test_ristagni_dal_terraforming():
    class Flat:
        def fetch_dem(self, bbox, epsg, wp, hp, dem_instance=None):
            return np.full((hp, wp), 50.0)
    geom = {"type": "Polygon", "coordinates": [[[10.0, 45.0], [10.0345, 45.0], [10.0345, 45.0085], [10.0, 45.0085], [10.0, 45.0]]]}
    p = dict(radius_m=400, gap_m=10, transport="buried", slope_max_pct=7, dem_smooth_m=0, free_layout=True, min_pivot_pct=90, allow_climate_network=False)
    L._DEM_CACHE.clear()
    r = L.compute_layout(Flat(), geom, dict(p, soft_boxes=[[10.0003, 45.0036, 10.0009, 45.0044]]))["meta"]
    print(r["red_before_ha"], r["red_after_ha"], r["slid_pivots"])
    assert r["red_after_ha"] == 0 and r["n_pivots"] >= 3


def test_zone_uguali_alla_posa():
    """Le zone rosse chieste da sole coincidono con quelle restituite dalla posa."""
    geom = {"type": "Polygon", "coordinates": [[[10.0, 45.0], [10.036, 45.0], [10.036, 45.0085], [10.0, 45.0085], [10.0, 45.0]]]}
    obs = [{"geojson": {"type": "LineString", "coordinates": [[10.02, 44.99], [10.02, 45.02]]}, "width_m": 10, "clear_m": 40}]
    p = dict(radius_m=400, gap_m=10, transport="buried", slope_max_pct=7, pivot_slope_max_pct=5, dem_smooth_m=0, roads=obs, free_layout=True, min_pivot_pct=70, allow_climate_network=False)
    L._DEM_CACHE.clear()
    a = L.compute_layout(Bump(), geom, p); b = L.excluded_zones(Bump(), geom, p)
    for k in ("excluded_slope_ha", "excluded_steep_ha", "excluded_water_ha"):
        assert a["meta"][k] == b[k]
    assert b["excluded_slope_ha"] > 0 and b["excluded_water_ha"] > 0
    assert [f["geometry"] for f in a["geojson"]["features"] if f["properties"]["kind"] == "excluded"] == [f["geometry"] for f in b["features"]]
