"""Troppo pieno: valle sintetica con una sponda dolce, una ripida e, se c'è, una sella lontana."""
import numpy as np
import pyproj
import pytest

from analysis.spillway import spillway_options

LON, LAT = 2.6, 9.3
U = pyproj.Transformer.from_crs(4326, 32631, always_xy=True); W = pyproj.Transformer.from_crs(32631, 4326, always_xy=True)
CX, CY = U.transform(LON, LAT)


class Valley:
    """Il fosso scende verso sud (1,5%); a ovest la sponda sale dolce, a est ripida."""
    def __init__(self, saddle=False):
        self.saddle = saddle

    def fetch_dem(self, bb, epsg, w, h, dem_instance=None):
        x = bb[0] + (np.arange(w) + .5) * (bb[2] - bb[0]) / w - CX; y = bb[3] - (np.arange(h) + .5) * (bb[3] - bb[1]) / h - CY
        X, Y = np.meshgrid(x, y)
        z = 100 + 0.015 * Y + np.where(X < 0, -X * 0.05, X * 0.25)
        if self.saddle:                                  # a 220 m a monte la sponda ovest si abbassa e scende dall'altra parte
            g = np.exp(-((Y - 220) / 60) ** 2)
            z = np.where(X < -60, z * (1 - g) + g * np.where(X < -120, 105.2 + (X + 120) * 0.05, np.minimum(z, 105.2)), z)
        return z


def ll(x, y):
    return list(W.transform(CX + x, CY + y))


# diga a Y=0: acqua a 105 (5 m), coronamento 106 → da X=−120 a X=24
AX = [ll(-120, 0), ll(24, 0)]
LAKE = [ll(-100, 0), ll(20, 0), ll(0, 330), ll(-100, 0)]


def run(saddle=False, **k):
    return spillway_options(Valley(saddle), AX, LAKE, 105.0, 106.0, 10.0, **k)


def test_gentle_bank_is_suggested():
    o = {x["k"]: x for x in run()["opts"]}
    assert set(o) == {"L", "R"}                          # guardando a valle (sud) la sinistra è l'est
    assert o["R"].get("best") and not o["L"].get("best")
    assert o["R"]["vol"] < o["L"]["vol"] and o["R"]["end"] == 0 and o["L"]["end"] == 1
    for x in o.values():
        assert x["drop"] > 4.5 and all(a[2] >= b[2] for a, b in zip(x["prof"], x["prof"][1:]))     # il fondo scende sempre
        ys = [U.transform(*p)[1] - CY for p in x["line"]]
        assert min(ys) < -30 and max(ys) < 25            # arriva a valle, senza passare dall'invaso


def test_channel_stays_off_the_dam():
    for x in run()["opts"]:
        p = np.array([U.transform(*q) for q in x["line"]]) - (CX, CY)
        d = np.linspace(0, 1, 60)[:, None]
        for a, b in zip(p[1:], p[2:]):
            q = a + d * (b - a)
            hh = np.clip(106 - (100 + 0.015 * q[:, 1] + np.where(q[:, 0] < 0, -q[:, 0] * .05, q[:, 0] * .25)), 0, None)
            assert not ((q[:, 0] > -115) & (q[:, 0] < 20) & (q[:, 1] < 0) & (q[:, 1] > -(1.5 + 2.5 * hh) + 6)).any()


def test_saddle_found_away_from_dam():
    o = {x["k"]: x for x in run(True)["opts"]}
    assert "S" in o
    x, y = U.transform(*o["S"]["line"][0]); assert abs(y - CY - 220) < 90 and x - CX < -50


def test_user_point():
    r = run(point=ll(-160, 10)); m = [x for x in r["opts"] if x["k"] == "M"][0]
    assert m["L"] > 30 and not m.get("best")
    with pytest.raises(ValueError):
        run(point=ll(-20, 60))
