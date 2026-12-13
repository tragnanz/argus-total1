"""Carta consigliata del suolo per l'irrigazione su tutta un'area, e suolo sotto ogni pivot.

È un consiglio: indica dove il suolo è più adatto a un impianto irriguo, non sceglie al posto del
progettista. Banche dati, senza campioni:
- Africa: iSDAsoil a 30 m (0–20 cm), letto ai livelli ridotti dei COG per le aree grandi;
- altrove: SoilGrids 2.0 a 250 m (strato 5–15 cm).

Indice di qualità 0–100 per l'irrigazione:
- acqua disponibile (Saxton, da sabbia e argilla) pesa di più: 40 punti fissi + fino a 60;
- poi moltiplicatori per pH fuori 5,5–7,8, scheletro sopra il 10 %, roccia entro 1 m (solo iSDAsoil),
  sabbia sopra l'85 % (non trattiene) o argilla sopra il 50 % (infiltra poco).
Classi: ottimo ≥ 75, buono 60–75, discreto 45–60, scarso < 45.
"""
from __future__ import annotations

import io
import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from analysis.soilprops import ISDA_URL, back, in_isda

SG_URL = "https://files.isric.org/soilgrids/latest/data/{p}/{p}_5-15cm_mean.vrt"
SG_SCALE = {"clay": 0.1, "sand": 0.1, "phh2o": 0.1, "cfvo": 0.1}           # g/kg→%, pH×10, cm³/dm³→%
ISDA_P = {"clay": ("clay_content", "x"), "sand": ("sand_content", "x"), "ph": ("ph", "x/10"),
          "stone": ("stone_content", "expm1(x/10)"), "rock": ("bedrock_depth", "x")}
CLASSES = [("ottimo", 75, "#1a9850"), ("buono", 60, "#91cf60"), ("discreto", 45, "#fee08b"), ("scarso", -1, "#d73027")]
MAX_PX = 700_000

_CACHE: dict[str, tuple[float, dict]] = {}
_LOCK = threading.Lock()


def _env():
    import rasterio
    return rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif,.vrt",
                        GDAL_HTTP_TIMEOUT="40", GDAL_HTTP_MAX_RETRY="2", VSI_CACHE="TRUE")


def _grid(bbox: tuple[float, float, float, float], min_res_m: float):
    """Griglia in gradi sul riquadro: pixel non più fini della banca dati e al massimo MAX_PX."""
    lon0, lat0, lon1, lat1 = bbox
    kx = 111320 * math.cos(math.radians((lat0 + lat1) / 2)); ky = 110540
    wm, hm = (lon1 - lon0) * kx, (lat1 - lat0) * ky
    res = max(min_res_m, math.sqrt(wm * hm / MAX_PX))
    w, h = max(2, int(math.ceil(wm / res))), max(2, int(math.ceil(hm / res)))
    from rasterio.transform import from_bounds
    return from_bounds(lon0, lat0, lon1, lat1, w, h), w, h, res


def _read(url: str, tr, w: int, h: int, band: int = 1, nodata: float | None = None) -> np.ndarray:
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.vrt import WarpedVRT
    with _env(), rasterio.open(url) as src, WarpedVRT(src, crs="EPSG:4326", transform=tr, width=w, height=h,
                                                     resampling=Resampling.average, src_nodata=nodata if nodata is not None else src.nodata) as v:
        a = v.read(band, masked=True).astype("float64")
    return a.filled(np.nan)


def soil_layers(bbox: tuple[float, float, float, float]) -> dict:
    lon_c, lat_c = (bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2
    africa = in_isda(lon_c, lat_c)
    tr, w, h, res = _grid(bbox, 30.0 if africa else 250.0)
    if africa:
        def one(item):
            k, (p, expr) = item
            return k, back(expr, _read("/vsicurl/" + ISDA_URL.format(p=p), tr, w, h, 1, 255))
        with ThreadPoolExecutor(max_workers=5) as ex:
            L = dict(ex.map(one, ISDA_P.items()))
        src = "iSDAsoil"
    else:
        def one(p):
            return p, _read("/vsicurl/" + SG_URL.format(p=p), tr, w, h) * SG_SCALE[p]
        with ThreadPoolExecutor(max_workers=4) as ex:
            R = dict(ex.map(one, SG_SCALE))
        L = {"clay": R["clay"], "sand": R["sand"], "ph": R["phh2o"], "stone": R["cfvo"], "rock": None}
        src = "SoilGrids"
    return {"layers": L, "tr": tr, "w": w, "h": h, "res": res, "source": src, "bbox": bbox}


def taw_mm_m(sand: np.ndarray, clay: np.ndarray) -> np.ndarray:
    s = np.clip(sand, 5, 95); c = np.clip(clay, 5, 60)
    a = np.exp(-4.396 - 0.0715 * c - 4.88e-4 * s * s - 4.285e-5 * s * s * c) * 100
    b = -3.14 - 0.00222 * c * c - 3.484e-5 * s * s * c
    return ((33 / a) ** (1 / b) - (1500 / a) ** (1 / b)) * 1000


def quality(L: dict) -> dict:
    sand, clay, ph, st, rock = L["sand"], L["clay"], L["ph"], L["stone"], L.get("rock")
    taw = taw_mm_m(sand, clay)
    s_taw = np.clip((taw - 60) / 100, 0, 1)
    f_ph = np.where((ph >= 5.5) & (ph <= 7.8), 1.0, np.where((ph >= 5.0) & (ph <= 8.3), 0.8, 0.6))
    f_st = 1 - np.clip((st - 10) / 40, 0, 0.6)
    f_rock = np.ones_like(taw) if rock is None else np.where(rock >= 100, 1.0, np.where(rock >= 50, 0.75, 0.45))
    f_tex = np.where(sand > 85, 0.6, np.where(clay > 50, 0.7, 1.0))
    score = (40 + 60 * s_taw) * f_ph * f_st * f_rock * f_tex
    ok = np.isfinite(sand) & np.isfinite(clay)
    score = np.where(ok, score, np.nan)
    # fattore che più abbassa l'indice in ogni pixel
    pen = np.stack([1 - (0.4 + 0.6 * s_taw), 1 - f_ph, 1 - f_st, 1 - f_rock, 1 - f_tex])
    lim = np.where(ok & (np.nanmax(pen, axis=0) > 0.15), np.nanargmax(np.where(np.isfinite(pen), pen, -1), axis=0), -1)
    return {"score": score, "taw": taw, "lim": lim}


LIM_NAMES = ["acqua_disponibile", "ph", "scheletro", "roccia", "tessitura"]


def _mask(polys: list[dict], tr, w: int, h: int) -> np.ndarray:
    from rasterio.features import geometry_mask
    return geometry_mask(polys, out_shape=(h, w), transform=tr, invert=True, all_touched=False)


def _key(polys: list[dict]) -> str:
    return "|".join(";".join(f"{x:.4f},{y:.4f}" for x, y, *_ in p["coordinates"][0][:: max(1, len(p["coordinates"][0]) // 40)]) for p in polys)


def soil_map(polys: list[dict]) -> dict:
    xs = [c[0] for p in polys for c in p["coordinates"][0]]; ys = [c[1] for p in polys for c in p["coordinates"][0]]
    pad = 0.002
    bbox = (min(xs) - pad, min(ys) - pad, max(xs) + pad, max(ys) + pad)
    if max(bbox[2] - bbox[0], bbox[3] - bbox[1]) > 1.6:
        raise ValueError("Area troppo grande per la carta del suolo (oltre circa 170 km): dividila in blocchi.")
    key = _key(polys)
    with _LOCK:
        hit = _CACHE.get(key)
    if hit and time.time() - hit[0] < 7 * 86400:
        G = hit[1]
    else:
        G = soil_layers(bbox)
        G.update(quality(G["layers"]))
        G["inside"] = _mask(polys, G["tr"], G["w"], G["h"])
        with _LOCK:
            if len(_CACHE) > 20:
                _CACHE.pop(next(iter(_CACHE)))
            _CACHE[key] = (time.time(), G)
    return G


def class_idx(sc: np.ndarray) -> np.ndarray:
    """0 ottimo (≥ 75) · 1 buono (60–75) · 2 discreto (45–60) · 3 scarso (< 45) · −1 senza dato."""
    k = np.full(sc.shape, -1, int)
    f = np.isfinite(sc)
    k[f] = np.where(sc[f] >= 75, 0, np.where(sc[f] >= 60, 1, np.where(sc[f] >= 45, 2, 3)))
    return k


def rel_thresholds(G: dict) -> list[float]:
    """Quartili dell'indice dentro l'area: la carta «relativa» mostra il meglio e il peggio dell'area stessa."""
    v = G["score"][G["inside"] & np.isfinite(G["score"])]
    return [round(float(x), 1) for x in np.percentile(v, [75, 50, 25])] if v.size else [75, 60, 45]


def map_png(G: dict, rel: bool = False) -> bytes:
    from PIL import Image
    if rel:
        t75, t50, t25 = rel_thresholds(G); sc = G["score"]; k = np.full(sc.shape, -1, int); f = np.isfinite(sc)
        k[f] = np.where(sc[f] >= t75, 0, np.where(sc[f] >= t50, 1, np.where(sc[f] >= t25, 2, 3)))
        k = np.where(G["inside"], k, -1)
    else:
        k = np.where(G["inside"], class_idx(G["score"]), -1)
    rgba = np.zeros((G["h"], G["w"], 4), "uint8")
    for i, (_, _, col) in enumerate(CLASSES):
        rgba[k == i] = [int(col[1:3], 16), int(col[3:5], 16), int(col[5:7], 16), 190]
    im = Image.fromarray(rgba, "RGBA")
    if max(im.size) < 700:
        f = max(1, 700 // max(im.size)); im = im.resize((im.width * f, im.height * f), Image.NEAREST)
    buf = io.BytesIO(); im.save(buf, "PNG"); return buf.getvalue()


def class_of(v: float) -> str:
    return CLASSES[int(class_idx(np.array([v]))[0])][0]


def summary(G: dict) -> dict:
    sc, ins = G["score"], G["inside"]
    lat_c = (G["bbox"][1] + G["bbox"][3]) / 2
    px_ha = (G["tr"].a * 111320 * math.cos(math.radians(lat_c))) * (-G["tr"].e * 110540) / 10000
    v = ins & np.isfinite(sc)
    k = np.where(v, class_idx(sc), -1)
    cls = {name: round(float((k == i).sum()) * px_ha, 1) for i, (name, _, _) in enumerate(CLASSES)}
    lim = {LIM_NAMES[i]: round(float((v & (G["lim"] == i)).sum()) * px_ha, 1) for i in range(len(LIM_NAMES))}
    return {"classes": cls, "colors": {n: c for n, _, c in CLASSES}, "mean": round(float(np.nanmean(sc[v])), 1) if v.any() else None,
            "taw_mean": round(float(np.nanmean(G["taw"][v])), 0) if v.any() else None, "limits_ha": lim,
            "area_ha": round(float(v.sum()) * px_ha, 1), "res_m": round(G["res"]), "source": G["source"]}


def pivot_soil(G: dict, pivots: list[dict]) -> list[dict]:
    """Suolo sotto ogni pivot: indice medio, quota scarsa, acqua disponibile, fattore limitante prevalente."""
    tr = G["tr"]; out = []
    lon0, lat_top = tr.c, tr.f; dx, dy = tr.a, -tr.e
    for i, p in enumerate(pivots):
        kx = 111320 * math.cos(math.radians(p["lat"])); ky = 110540
        r = float(p["r"])
        c0 = int((p["lng"] - r / kx - lon0) / dx); c1 = int(math.ceil((p["lng"] + r / kx - lon0) / dx))
        r0 = int((lat_top - (p["lat"] + r / ky)) / dy); r1 = int(math.ceil((lat_top - (p["lat"] - r / ky)) / dy))
        c0, r0 = max(0, c0), max(0, r0); c1, r1 = min(G["w"], max(c0 + 1, c1)), min(G["h"], max(r0 + 1, r1))
        cols = lon0 + (np.arange(c0, c1) + 0.5) * dx; rows = lat_top - (np.arange(r0, r1) + 0.5) * dy
        X, Y = np.meshgrid((cols - p["lng"]) * kx, (rows - p["lat"]) * ky)
        m = (X ** 2 + Y ** 2 <= r * r) & np.isfinite(G["score"][r0:r1, c0:c1])
        if not m.any():                                                  # pivot più piccolo di un pixel
            rr = min(G["h"] - 1, max(0, int((lat_top - p["lat"]) / dy))); cc = min(G["w"] - 1, max(0, int((p["lng"] - lon0) / dx)))
            s = np.array([G["score"][rr, cc]]); t = np.array([G["taw"][rr, cc]]); l = np.array([G["lim"][rr, cc]])
        else:
            s = G["score"][r0:r1, c0:c1][m]; t = G["taw"][r0:r1, c0:c1][m]; l = G["lim"][r0:r1, c0:c1][m]
        s = s[np.isfinite(s)]
        if not s.size:
            out.append({"i": i, "score": None}); continue
        lv = l[l >= 0]
        out.append({"i": i, "score": round(float(s.mean()), 1), "cls": class_of(float(s.mean())), "poor_pct": round(100 * float((s < 45).mean()), 0),
                    "taw": round(float(np.nanmean(t)), 0), "limit": LIM_NAMES[int(np.bincount(lv).argmax())] if lv.size else None})
    return out
