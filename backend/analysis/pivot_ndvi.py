"""NDVI di ogni pivot dall'ultima scena Sentinel-2 L2A poco nuvolosa (controllo dopo la posa).

Per pivot: NDVI medio, coefficiente di variazione (uniformità), quota di superficie «debole»
(NDVI sotto la media di oltre 0,15) e profilo per anelli dal centro alla punta, che fa vedere
i difetti tipici dell'irrigazione (punta secca, ugelli sbagliati in una campata, centro bagnato).
Le nuvole e le loro ombre sono tolte con la classificazione SCL della scena.
"""
from __future__ import annotations

import datetime as dt
import math

import numpy as np
import pyproj

from processing.indices import compute_index

BANDS = ["B02", "B03", "B04", "B05", "B08", "B11"]
SCL_BAD = {0, 1, 3, 8, 9, 10, 11}          # nessun dato, saturi, ombre, nuvole, cirri, neve


def pivots_ndvi(client, pivots: list[dict], days: int = 120, max_cloud: float = 30.0) -> dict:
    if not pivots:
        raise ValueError("Nessun pivot.")
    lons = [p["lng"] for p in pivots]; lats = [p["lat"] for p in pivots]
    lat0, lon0 = sum(lats) / len(lats), sum(lons) / len(lons)
    epsg = 32600 + int((lon0 + 180) // 6) + 1 + (0 if lat0 >= 0 else 100)
    to_utm = pyproj.Transformer.from_crs(4326, epsg, always_xy=True)
    xy = [to_utm.transform(p["lng"], p["lat"]) for p in pivots]
    rmax = max(float(p["r"]) for p in pivots) + 30
    minx, maxx = min(x for x, _ in xy) - rmax, max(x for x, _ in xy) + rmax
    miny, maxy = min(y for _, y in xy) - rmax, max(y for _, y in xy) + rmax
    res = max(10.0, max(maxx - minx, maxy - miny) / 2400)
    w, h = int(math.ceil((maxx - minx) / res)), int(math.ceil((maxy - miny) / res))
    to_wgs = pyproj.Transformer.from_crs(epsg, 4326, always_xy=True)
    a, b = to_wgs.transform(minx, miny), to_wgs.transform(maxx, maxy)
    today = dt.date.today()
    scenes = client.search_scenes([a[0], a[1], b[0], b[1]], str(today - dt.timedelta(days=days)), str(today), max_cloud=max_cloud)
    if not scenes:
        raise ValueError(f"Nessuna scena Sentinel-2 con nuvolosità ≤ {int(max_cloud)}% negli ultimi {days} giorni.")
    sc = scenes[0]                                    # la più recente fra quelle poco nuvolose
    arr = client.fetch_bands([minx, miny, maxx, maxy], epsg, w, h, sc["date"])
    bands = {k: arr[i].astype("float64") for i, k in enumerate(BANDS)}
    ndvi = compute_index("ndvi", bands)
    if arr.shape[0] > 6:
        scl = np.rint(arr[6]).astype(int)
        ndvi = np.where(np.isin(scl, list(SCL_BAD)), np.nan, ndvi)
    H, W = ndvi.shape
    xs = minx + (np.arange(W) + 0.5) * res
    ys = maxy - (np.arange(H) + 0.5) * res
    X, Y = np.meshgrid(xs, ys)
    out = []
    for k, (p, (cx, cy)) in enumerate(zip(pivots, xy)):
        r = float(p["r"])
        d = np.hypot(X - cx, Y - cy)
        m = d <= r
        deg = float(p.get("deg") or 360)
        if deg < 359.5:                               # settore: azimut da nord in senso orario
            az = (np.degrees(np.arctan2(X - cx, Y - cy)) + 360) % 360
            a0 = float(p.get("az") or 0) % 360
            m &= ((az - a0) % 360) <= deg
        v = ndvi[m & np.isfinite(ndvi)]
        n_all = int(m.sum())
        if v.size < 20:
            out.append({"i": k, "ok": False, "valid_pct": round(100 * v.size / max(1, n_all))}); continue
        mean = float(v.mean()); sd = float(v.std())
        rings = []
        for j in range(5):
            mm = m & (d >= r * j / 5) & (d < r * (j + 1) / 5) & np.isfinite(ndvi)
            rings.append(round(float(ndvi[mm].mean()), 3) if mm.any() else None)
        out.append({"i": k, "ok": True, "mean": round(mean, 3), "cv": round(100 * sd / max(1e-3, abs(mean)), 1),
                    "weak_pct": round(100 * float((v < mean - 0.15).mean()), 1), "p10": round(float(np.percentile(v, 10)), 3),
                    "p90": round(float(np.percentile(v, 90)), 3), "rings": rings, "valid_pct": round(100 * v.size / max(1, n_all))})
    return {"date": sc["date"], "cloud": sc.get("cloud"), "res_m": round(res, 1), "pivots": out, "source": "Sentinel-2 L2A (Copernicus)"}


def pivots_edge_cover(client, pivots: list[dict], days: int = 365, max_cloud: float = 20.0,
                      ring: tuple[float, float] = (20.0, 300.0), green: float = 0.4, candidates: int = 6) -> dict:
    """Quota di superficie verde (NDVI ≥ green) fuori dal bordo di ogni pivot, per 36 settori da 10°
    (azimut da nord, orari), nella fascia ring = (da, a) metri oltre il raggio. None dove la scena non
    ha pixel validi (nuvole, ombre).

    L'effetto bordo conta nella stagione irrigua: fra le scene poco nuvolose dell'ultimo anno (fino a
    «candidates», distribuite nel tempo) si sceglie quella con i pivot più verdi e più pixel validi
    attorno, non semplicemente l'ultima (d'inverno attorno sarebbe tutto «secco»)."""
    from concurrent.futures import ThreadPoolExecutor
    if not pivots:
        raise ValueError("Nessun pivot.")
    lons = [p["lng"] for p in pivots]; lats = [p["lat"] for p in pivots]
    lat0, lon0 = sum(lats) / len(lats), sum(lons) / len(lons)
    epsg = 32600 + int((lon0 + 180) // 6) + 1 + (0 if lat0 >= 0 else 100)
    to_utm = pyproj.Transformer.from_crs(4326, epsg, always_xy=True)
    xy = [to_utm.transform(p["lng"], p["lat"]) for p in pivots]
    rmax = max(float(p["r"]) for p in pivots) + ring[1] + 20
    minx, maxx = min(x for x, _ in xy) - rmax, max(x for x, _ in xy) + rmax
    miny, maxy = min(y for _, y in xy) - rmax, max(y for _, y in xy) + rmax
    res = max(10.0, max(maxx - minx, maxy - miny) / 2400)
    w, h = int(math.ceil((maxx - minx) / res)), int(math.ceil((maxy - miny) / res))
    to_wgs = pyproj.Transformer.from_crs(epsg, 4326, always_xy=True)
    a, b = to_wgs.transform(minx, miny), to_wgs.transform(maxx, maxy)
    today = dt.date.today()
    scenes = client.search_scenes([a[0], a[1], b[0], b[1]], str(today - dt.timedelta(days=days)), str(today), max_cloud=max_cloud)
    if not scenes:
        raise ValueError(f"Nessuna scena Sentinel-2 con nuvolosità ≤ {int(max_cloud)}% negli ultimi {days} giorni.")
    scenes = sorted(scenes, key=lambda s: s["date"])
    if len(scenes) > candidates:
        idx = np.unique(np.round(np.linspace(0, len(scenes) - 1, candidates)).astype(int))
        scenes = [scenes[i] for i in idx]
    xs = minx + (np.arange(w) + 0.5) * res; ys = maxy - (np.arange(h) + 0.5) * res
    X, Y = np.meshgrid(xs, ys)
    inside = np.zeros((h, w), bool); around = np.zeros((h, w), bool)
    for p, (cx, cy) in zip(pivots, xy):
        d = np.hypot(X - cx, Y - cy); r = float(p["r"])
        inside |= d <= r * 0.9; around |= (d >= r + ring[0]) & (d <= r + ring[1])

    def one(sc):
        try:
            arr = client.fetch_bands([minx, miny, maxx, maxy], epsg, w, h, sc["date"])
        except Exception:  # noqa: BLE001 — una scena fallita non ferma la scelta
            return sc, None, -1.0
        bands = {k: arr[i].astype("float64") for i, k in enumerate(BANDS)}
        ndvi = compute_index("ndvi", bands)
        if arr.shape[0] > 6:
            scl = np.rint(arr[6]).astype(int)
            ndvi = np.where(np.isin(scl, list(SCL_BAD)), np.nan, ndvi)
        v_in = ndvi[inside & np.isfinite(ndvi)]
        valid = float(np.isfinite(ndvi[around]).mean()) if around.any() else 0.0
        score = (float(np.median(v_in)) if v_in.size else 0.0) * valid
        return sc, ndvi, score

    with ThreadPoolExecutor(max_workers=3) as ex:
        res_list = list(ex.map(one, scenes))
    sc, ndvi, score = max(res_list, key=lambda t: t[2])
    if ndvi is None:
        raise ValueError("Scene Sentinel-2 non leggibili in questo momento.")
    return edge_cover_from_ndvi(ndvi, minx, maxy, res, pivots, xy, ring, green) | {
        "date": sc["date"], "cloud": sc.get("cloud"), "res_m": round(res, 1), "source": "Sentinel-2 L2A (Copernicus)",
        "pivot_ndvi": round(score, 2), "candidates": len(scenes)}


def edge_cover_from_ndvi(ndvi, minx: float, maxy: float, res: float, pivots: list[dict], xy: list[tuple[float, float]],
                         ring: tuple[float, float] = (20.0, 300.0), green: float = 0.4) -> dict:
    """Parte di calcolo di pivots_edge_cover su una griglia NDVI già pronta (testabile senza rete)."""
    H, W = ndvi.shape
    xs = minx + (np.arange(W) + 0.5) * res
    ys = maxy - (np.arange(H) + 0.5) * res
    X, Y = np.meshgrid(xs, ys)
    out = []
    for k, (p, (cx, cy)) in enumerate(zip(pivots, xy)):
        r = float(p["r"])
        d = np.hypot(X - cx, Y - cy)
        band = (d >= r + ring[0]) & (d <= r + ring[1])
        az = (np.degrees(np.arctan2(X - cx, Y - cy)) + 360) % 360
        sect = []
        for s in range(36):
            m = band & (az >= s * 10) & (az < (s + 1) * 10) & np.isfinite(ndvi)
            sect.append(round(float((ndvi[m] >= green).mean()), 3) if m.sum() >= 3 else None)
        out.append({"i": k, "sectors": sect})
    return {"pivots": out}
