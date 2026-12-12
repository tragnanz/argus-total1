"""Proprietà del suolo senza campioni: pH, sostanza organica, nutrienti e tessitura del campo.

- Africa: iSDAsoil (Hengl et al., Scientific Reports 2021), carte a 30 m costruite su circa 100 000
  campioni di laboratorio e immagini satellitari, a 0–20 e 20–50 cm, con la deviazione standard di
  ogni stima. File Cloud-Optimized GeoTIFF pubblici (AWS Open Data, bucket isdasoil): si legge solo la
  finestra del campo.
- Resto del mondo: SoilGrids 2.0 (ISRIC), 250 m, interrogato nel punto centrale, con l'intervallo
  5–95 %. Non ha fosforo e potassio.

Sono stime modellate, non analisi: il risultato porta sempre fonte, risoluzione e intervallo.
"""
from __future__ import annotations

import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pyproj
import requests

ISDA_URL = "https://isdasoil.s3.amazonaws.com/soil_data/{p}/{p}.tif"
ISDA_BBOX = (-31.46, -34.89, 57.08, 37.65)            # lon/lat dell'estensione delle carte
# chiave, retro-trasformazione dei valori del file (x = valore memorizzato), unità
ISDA_PROPS: dict[str, tuple[str, str]] = {
    "ph": ("x/10", ""),
    "carbon_organic": ("expm1(x/10)", "g/kg"),
    "nitrogen_total": ("expm1(x/100)", "g/kg"),   # il catalogo STAC indica x/10, che dà centinaia di g/kg: la guida iSDA usa x/100
    "phosphorous_extractable": ("expm1(x/10)", "ppm"),
    "potassium_extractable": ("expm1(x/10)", "ppm"),
    "cation_exchange_capacity": ("expm1(x/10)", "cmol(+)/kg"),
    "clay_content": ("x", "%"),
    "sand_content": ("x", "%"),
    "silt_content": ("x", "%"),
    "stone_content": ("expm1(x/10)", "%"),
    "bedrock_depth": ("x", "cm"),
}
SG_URL = "https://rest.isric.org/soilgrids/v2.0/properties/query"
# SoilGrids → stessi nomi di iSDAsoil (unità convenzionali dopo il d_factor)
SG_PROPS = {"phh2o": "ph", "soc": "carbon_organic", "nitrogen": "nitrogen_total", "cec": "cation_exchange_capacity",
            "clay": "clay_content", "sand": "sand_content", "silt": "silt_content", "cfvo": "stone_content"}
SG_UNITS = {"ph": "", "carbon_organic": "g/kg", "nitrogen_total": "g/kg", "cation_exchange_capacity": "cmol(+)/kg",
            "clay_content": "%", "sand_content": "%", "silt_content": "%", "stone_content": "%"}

_CACHE: dict[tuple, tuple[float, dict]] = {}
_LOCK = threading.Lock()


def back(expr: str, x):
    x = np.asarray(x, dtype="float64")
    if expr == "x/10":
        return x / 10.0
    if expr == "expm1(x/10)":
        return np.expm1(x / 10.0)
    if expr == "expm1(x/100)":
        return np.expm1(x / 100.0)
    return x


def in_isda(lon: float, lat: float) -> bool:
    return ISDA_BBOX[0] <= lon <= ISDA_BBOX[2] and ISDA_BBOX[1] <= lat <= ISDA_BBOX[3]


def _ring3857(geom: dict) -> tuple[list[list[tuple[float, float]]], tuple[float, float, float, float]]:
    tr = pyproj.Transformer.from_crs(4326, 3857, always_xy=True)
    rings = [[tr.transform(p[0], p[1]) for p in ring] for ring in geom["coordinates"]]
    xs = [x for x, _ in rings[0]]; ys = [y for _, y in rings[0]]
    return rings, (min(xs), min(ys), max(xs), max(ys))


def _read_isda(prop: str, geom: dict, pad: float = 60.0):
    """Finestra del campo per una proprietà: (bande 4×H×W uint8, trasformazione, maschera del poligono)."""
    import rasterio
    from rasterio.features import geometry_mask
    from rasterio.windows import from_bounds
    rings, (x0, y0, x1, y1) = _ring3857(geom)
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
                      GDAL_HTTP_MAX_RETRY="2", GDAL_HTTP_TIMEOUT="30"):
        with rasterio.open("/vsicurl/" + ISDA_URL.format(p=prop)) as ds:
            win = from_bounds(x0 - pad, y0 - pad, x1 + pad, y1 + pad, ds.transform).round_offsets().round_lengths()
            arr = ds.read(window=win, boundless=True, fill_value=255)
            tr = ds.window_transform(win)
    inside = geometry_mask([{"type": "Polygon", "coordinates": rings}], out_shape=arr.shape[1:], transform=tr, invert=True)
    if inside.sum() < 1:                                  # campo più piccolo di un pixel: pixel centrale
        inside = np.zeros(arr.shape[1:], dtype=bool); inside[arr.shape[1] // 2, arr.shape[2] // 2] = True
    return arr, tr, inside


def _stats_isda(prop: str, geom: dict) -> dict | None:
    expr, unit = ISDA_PROPS[prop]
    arr, _, inside = _read_isda(prop, geom)
    m = inside & (arr[0] != 255)
    if m.sum() == 0:
        return None
    t0 = arr[0][m].astype("float64")                       # valori memorizzati 0–20 cm
    v0 = back(expr, t0)
    if arr.shape[0] >= 4:                                  # media 0–20, media 20–50, sd 0–20, sd 20–50
        sub = arr[1][inside & (arr[1] != 255)].astype("float64"); sd = arr[2][m].astype("float64")
    else:                                                  # una sola profondità (roccia madre): media, sd
        sub = np.array([]); sd = arr[1][m].astype("float64")
    tm, sdm = float(t0.mean()), float(sd.mean())
    lo, hi = float(back(expr, tm - sdm)), float(back(expr, tm + sdm))
    return {"mean": round(float(v0.mean()), 2), "p10": round(float(np.percentile(v0, 10)), 2), "p90": round(float(np.percentile(v0, 90)), 2),
            "sub": round(float(back(expr, sub).mean()), 2) if sub.size else None,
            "lo": round(min(lo, hi), 2), "hi": round(max(lo, hi), 2), "unit": unit, "n_px": int(m.sum())}


def isda_props(geom: dict) -> dict:
    with ThreadPoolExecutor(max_workers=6) as ex:
        res = dict(zip(ISDA_PROPS, ex.map(lambda p: _stats_isda(p, geom), ISDA_PROPS)))
    props = {k: v for k, v in res.items() if v}
    if not props:
        raise ValueError("iSDAsoil non ha dati per questo campo (acqua o fuori dalle carte).")
    return {"source": "iSDAsoil", "res_m": 30, "depth": "0–20 cm", "depth_sub": "20–50 cm", "props": props,
            "note": "Stima da modello (iSDAsoil, 30 m): intervallo = ± una deviazione standard della stima."}


def soilgrids_props(lat: float, lon: float, timeout: float = 30.0) -> dict:
    params = [("lon", f"{lon:.5f}"), ("lat", f"{lat:.5f}")]
    params += [("property", p) for p in SG_PROPS]
    params += [("depth", d) for d in ("0-5cm", "5-15cm", "15-30cm", "30-60cm")]
    params += [("value", v) for v in ("mean", "Q0.05", "Q0.95")]
    last: Exception | None = None
    for _ in range(2):
        try:
            r = requests.get(SG_URL, params=params, timeout=timeout); r.raise_for_status(); break
        except Exception as e:  # noqa: BLE001
            last = e
    else:
        raise last or RuntimeError("SoilGrids")
    top = {"0-5cm": 5, "5-15cm": 10, "15-30cm": 15}
    props: dict[str, dict] = {}
    for layer in r.json()["properties"]["layers"]:
        k = SG_PROPS.get(layer["name"]); df = float(layer["unit_measure"]["d_factor"]) or 1.0
        acc = {"mean": [0.0, 0.0], "Q0.05": [0.0, 0.0], "Q0.95": [0.0, 0.0]}; sub = None
        for d in layer["depths"]:
            if d["label"] == "30-60cm":
                v = d["values"].get("mean"); sub = None if v is None else float(v) / df
                continue
            w = top.get(d["label"], 0)
            for q in acc:
                v = d["values"].get(q)
                if v is not None:
                    acc[q][0] += float(v) / df * w; acc[q][1] += w
        if k and acc["mean"][1]:
            mean = acc["mean"][0] / acc["mean"][1]
            lo = acc["Q0.05"][0] / acc["Q0.05"][1] if acc["Q0.05"][1] else None
            hi = acc["Q0.95"][0] / acc["Q0.95"][1] if acc["Q0.95"][1] else None
            props[k] = {"mean": round(mean, 2), "p10": None, "p90": None, "sub": None if sub is None else round(sub, 2),
                        "lo": None if lo is None else round(lo, 2), "hi": None if hi is None else round(hi, 2), "unit": SG_UNITS[k]}
    if not props:
        raise ValueError("SoilGrids non ha dati per questo punto (acqua, roccia o area urbana).")
    return {"source": "SoilGrids", "res_m": 250, "depth": "0–30 cm", "depth_sub": "30–60 cm", "props": props,
            "note": "Stima da modello (SoilGrids 2.0, 250 m, punto centrale del campo): intervallo 5–95 %. Fosforo e potassio non disponibili."}


def soil_props(geom: dict) -> dict:
    ring = geom["coordinates"][0]
    lon = sum(p[0] for p in ring) / len(ring); lat = sum(p[1] for p in ring) / len(ring)
    key = (round(lon, 4), round(lat, 4), len(ring), round(sum(p[0] + p[1] for p in ring), 5))
    with _LOCK:
        hit = _CACHE.get(key)
        if hit and time.time() - hit[0] < 7 * 86400:
            return hit[1]
    out = None
    if in_isda(lon, lat):
        try:
            out = isda_props(geom)
        except ValueError:
            out = None
    if out is None:
        out = soilgrids_props(lat, lon)
    p = out["props"]
    if all(k in p for k in ("sand_content", "silt_content", "clay_content")):
        from analysis.soil import usda_class
        s, si, c = (p[k]["mean"] for k in ("sand_content", "silt_content", "clay_content"))
        tot = s + si + c or 1
        out["texture_usda"] = usda_class(s * 100 / tot, si * 100 / tot, c * 100 / tot)
    with _LOCK:
        _CACHE[key] = (time.time(), out)
    return out


def isda_map(geom: dict, prop: str) -> tuple[np.ndarray, list[list[float]]]:
    """Valori 0–20 cm della proprietà nel campo (NaN fuori) e limiti [[S, O], [N, E]] per la mappa."""
    expr, _ = ISDA_PROPS[prop]
    arr, tr, inside = _read_isda(prop, geom, pad=30.0)
    v = back(expr, arr[0])
    v = np.where(inside & (arr[0] != 255), v, np.nan)
    h, w = v.shape
    to_wgs = pyproj.Transformer.from_crs(3857, 4326, always_xy=True)
    x0, y0 = tr * (0, h); x1, y1 = tr * (w, 0)
    (lo0, la0), (lo1, la1) = to_wgs.transform(x0, y0), to_wgs.transform(x1, y1)
    return v, [[la0, lo0], [la1, lo1]]
