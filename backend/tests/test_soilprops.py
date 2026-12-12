"""Proprietà del suolo senza campioni: retro-trasformazioni iSDAsoil, statistiche nel poligono, SoilGrids."""
import numpy as np
from affine import Affine

import analysis.soilprops as sp


def _fake_read(prop, geom, pad=60.0):
    h = w = 10
    if prop == "bedrock_depth":
        arr = np.stack([np.full((h, w), 150, "uint8"), np.full((h, w), 20, "uint8")])
    else:
        x = np.tile(np.arange(w, dtype="uint8") + 60, (h, 1))            # 60..69 lungo x
        arr = np.stack([x, x - 5, np.full((h, w), 2, "uint8"), np.full((h, w), 3, "uint8")])
        arr[0, 0, 0] = 255                                                # nodata
    inside = np.zeros((h, w), bool); inside[:, :5] = True                 # metà sinistra: 60..64
    return arr, Affine(30, 0, 0, 0, -30, 300), inside


def test_back_transforms():
    assert sp.back("x/10", 65) == 6.5
    assert abs(sp.back("expm1(x/10)", 20) - (np.e ** 2 - 1)) < 1e-9
    assert abs(sp.back("expm1(x/100)", 61) - 0.840) < 0.01            # azoto: ~0,84 g/kg, non centinaia


def test_isda_stats_inside_polygon(monkeypatch):
    monkeypatch.setattr(sp, "_read_isda", _fake_read)
    g = {"type": "Polygon", "coordinates": [[[2, 7], [2.01, 7], [2.01, 7.01], [2, 7.01], [2, 7]]]}
    out = sp.isda_props(g)
    ph = out["props"]["ph"]
    assert 6.0 <= ph["mean"] <= 6.4 and ph["p10"] >= 6.0 and ph["p90"] <= 6.4   # solo i pixel dentro
    assert ph["sub"] < ph["mean"]
    assert ph["lo"] < ph["mean"] < ph["hi"]
    assert ph["n_px"] == 49
    assert out["props"]["bedrock_depth"]["mean"] == 150 and out["props"]["bedrock_depth"]["sub"] is None
    assert out["source"] == "iSDAsoil" and out["res_m"] == 30


def test_soilgrids_parse(monkeypatch):
    def layer(name, d, vals):
        return {"name": name, "unit_measure": {"d_factor": d},
                "depths": [{"label": l, "values": {"mean": v, "Q0.05": v * 0.8, "Q0.95": v * 1.2}}
                           for l, v in zip(("0-5cm", "5-15cm", "15-30cm", "30-60cm"), vals)]}

    class R:
        def raise_for_status(self): pass
        def json(self):
            return {"properties": {"layers": [layer("phh2o", 10, [70, 72, 74, 76]), layer("nitrogen", 100, [150, 120, 90, 60]),
                                              layer("clay", 10, [200, 200, 200, 250])]}}
    monkeypatch.setattr(sp.requests, "get", lambda *a, **k: R())
    out = sp.soilgrids_props(45.0, 10.0)
    p = out["props"]
    assert abs(p["ph"]["mean"] - (7.0 * 5 + 7.2 * 10 + 7.4 * 15) / 30) < 0.01
    assert abs(p["nitrogen_total"]["mean"] - 1.1) < 0.01 and p["nitrogen_total"]["unit"] == "g/kg"
    assert p["clay_content"]["mean"] == 20 and p["clay_content"]["sub"] == 25
    assert out["source"] == "SoilGrids" and "phosphorous_extractable" not in p
