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


def test_dam_curve_profile_and_monthly_balance():
    """Per la pagina di simulazione: ogni sito porta la curva delle altezze (acqua e terra) e il profilo dell'asse."""
    from analysis.dams import service_need
    ring = [[11.0, 45.0], [11.004, 45.0], [11.004, 45.003], [11.0, 45.003], [11.0, 45.0]]
    clim = {"rain_month_mm": [120, 110, 90, 60, 30, 10, 5, 10, 40, 90, 130, 140], "eto_month_mm": [30, 40, 70, 100, 140, 170, 180, 160, 110, 70, 40, 30]}
    need = service_need(clim, 1.0, 10, 0.85, 20.0)
    out = find_dam_sites(_Valleys(), [{"type": "Polygon", "coordinates": [ring]}], radius_m=2500, max_h=8, climate=clim, need=need)
    assert out["sites"]
    s = out["sites"][0]
    cv = s["curve"]
    assert len(cv) >= 2 and any(abs(c["h_m"] - s["h_m"]) < 0.01 for c in cv)
    hs = [c["h_m"] for c in cv]
    assert hs == sorted(hs)
    # più alta la diga, più acqua e più terra
    assert cv[-1]["vol_m3"] > cv[0]["vol_m3"] and cv[-1]["fill_m3"] > cv[0]["fill_m3"] and cv[-1]["foot_m2"] > cv[0]["foot_m2"]
    for c in cv:
        assert len(c["store_m3"]) == 12 and len(c["draw_m"]) == 12 and len(c["evap_m"]) == 12
        assert max(c["store_m3"]) <= c["vol_m3"] * 1.001
        # prelievi mai oltre il fabbisogno del mese
        assert all(w <= m + 10 for w, m in zip(c["draw_m"], need["month_m3"]))
    pr = s["profile"]
    assert pr and len(pr) >= 5 and pr == sorted(pr, key=lambda p: p[0])
    # il fondo dell'asse è al punto più basso del profilo (circa)
    assert min(p[1] for p in pr) <= s["z_bed"] + 0.5


def test_model_ground_rectangle():
    """«Modella»: griglia del terreno dentro un rettangolo, distanza dal bordo, perimetro, asse e afflusso."""
    from analysis.dams import model_ground
    to = pyproj.Transformer.from_crs(4326, 32631, always_xy=True)
    fr = pyproj.Transformer.from_crs(32631, 4326, always_xy=True)
    x, y = to.transform(2.6, 9.3)
    ring = [list(fr.transform(x + dx, y + dy)) for dx, dy in ((-200, -100), (200, -100), (200, 100), (-200, 100), (-200, -100))]
    out = model_ground(_Valleys(), ring, climate={"rain_month_mm": [120] * 6 + [10] * 6, "eto_year_mm": 1600})
    assert abs(out["area_m2"] - 80000) < 800 and abs(out["perim_m"] - 1200) < 10
    n = len(out["z"])
    assert n == len(out["dist"]) and abs(n * out["cell_m2"] - 80000) / 80000 < 0.06
    assert max(out["dist"]) <= 100.5 and min(out["dist"]) >= 0
    assert abs(len(out["perim_z"]) * out["perim_ds"] - 1200) < 1
    ax = out["axis"]
    assert len(ax["t"]) == len(ax["z"]) == len(ax["d"]) == 120
    assert ax["d"][0] < 0 and ax["d"][-1] < 0 and max(ax["d"]) > 50       # parte fuori, passa dentro, esce
    assert abs(ax["t"][-1] - 480) < 2                                    # 400 m di lato lungo + 40 m per parte
    assert len(out["inflow_month_m3"]) == 12 and out["catch_ha"] >= 8


def test_dam_cascade_links():
    """Simulazione complessiva: ogni sito dice quale diga ha subito a valle (o nessuna)."""
    ring = [[11.0, 45.0], [11.004, 45.0], [11.004, 45.003], [11.0, 45.003], [11.0, 45.0]]
    out = find_dam_sites(_Valleys(), [{"type": "Polygon", "coordinates": [ring]}], radius_m=2500, max_h=8, n_sites=8)
    ids = {s["id"]: s for s in out["sites"]}
    assert ids and all("down_id" in s for s in ids.values())
    for s in ids.values():
        if s["down_id"] is not None:
            assert s["down_id"] in ids and s["down_id"] != s["id"]
            assert ids[s["down_id"]]["catch_ha"] > s["catch_ha"]          # a valle il bacino è più grande
    print({k: v["down_id"] for k, v in ids.items()})


class _LongValley:
    """Valli parallele larghe 5 km che nascono da un crinale 20 km a nord dei campi: fisse nello spazio."""
    def __init__(self, x0, y0, fail_wide=False):
        self.x0, self.y0, self.fail = x0, y0, fail_wide

    def fetch_dem(self, b, e, w, h, dem_instance=None):
        if self.fail and b[2] - b[0] > 40000:
            raise RuntimeError("fuori servizio")
        X, Y = np.meshgrid(b[0] + (np.arange(w) + 0.5) * (b[2] - b[0]) / w - self.x0, b[3] - (np.arange(h) + 0.5) * (b[3] - b[1]) / h - self.y0)
        return (300 - 0.004 * np.abs(Y - 20000) + 0.03 * np.abs((X + 2500) % 5000 - 2500)).astype("float32")


def test_catchment_beyond_window():
    """Un bacino più grande della finestra va misurato per intero; se il rilievo largo manca resta «almeno»."""
    to = pyproj.Transformer.from_crs(4326, 32631, always_xy=True); fr = pyproj.Transformer.from_crs(32631, 4326, always_xy=True)
    x, y = to.transform(2.6, 9.3)
    F = [{"type": "Polygon", "coordinates": [[list(fr.transform(x + dx, y + dy)) for dx, dy in ((500, -400), (1300, -400), (1300, 400), (500, 400), (500, -400))]]}]
    kw = dict(radius_m=2000, max_h=4, max_catch_km2=2000, at=fr.transform(x, y))
    a = find_dam_sites(_LongValley(x, y), F, **kw)
    assert abs(a["at"]["catch_ha"] - 10000) < 800                         # 5 km × 20 km
    assert a["sites"] and not a["sites"][0]["catch_truncated"] and abs(a["sites"][0]["catch_ha"] - 10000) < 800
    b = find_dam_sites(_LongValley(x, y, True), F, **kw)
    assert b["sites"][0]["catch_truncated"] and b["sites"][0]["catch_ha"] < 4500
    assert a["sites"][0]["inflow_m3"] > 2 * b["sites"][0]["inflow_m3"]
    # ricerca automatica: il massimo scelto vale sul bacino intero, e si dice perché non c'è nessun sito
    c = find_dam_sites(_LongValley(x, y), F, radius_m=2000, max_h=4, max_catch_km2=60)
    assert all(s["catch_ha"] <= 6000 for s in c["sites"]) and (c["sites"] or c["over_max"])
