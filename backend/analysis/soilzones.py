"""Zone omogenee del campo senza campioni: suolo nudo da Sentinel-2, storico della vegetazione e rilievo.

Tre strati, tutti sulla stessa griglia UTM dentro il poligono:

1. Suolo nudo. Per ogni scena Sentinel-2 L2A poco nuvolosa degli ultimi anni si tengono i pixel con
   suolo scoperto (NDVI < 0,25, niente nuvole, ombre, acqua o neve secondo la classificazione SCL).
   La mediana della riflettanza di quei pixel fra tutte le scene è il «composito di suolo nudo»
   (approccio SCMaP, Rogge et al. 2018). Suolo più chiaro = in genere più sabbioso o più povero di
   sostanza organica; più scuro = più organico, più argilloso o più umido.
2. Storico della vegetazione. Nelle scene con coltura in campo (NDVI mediano ≥ 0,45) si calcola lo
   scarto di ogni pixel dalla mediana del campo, in deviazioni standard. La media degli scarti fra
   scene di anni diversi indica dove il campo rende di più o di meno in modo stabile.
3. Rilievo. Dal DEM Copernicus a 30 m: posizione relativa (quota meno la media nel raggio di ~150 m),
   per avvallamenti (ristagno, accumulo) e dossi (erosione, suolo sottile).

Gli strati si standardizzano e si raggruppano con k-medie in 2–5 zone, poi si puliscono le macchie
più piccole di ~0,5 ha. Ogni zona ha superficie, valori medi e un livello di confidenza che dipende
da quante osservazioni di suolo nudo ci sono e da quanto la resa relativa si ripete negli anni.
In Africa a ogni zona si associano anche pH, carbonio organico, P, K e tessitura di iSDAsoil.
"""
from __future__ import annotations

import datetime as dt
import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pyproj

SCL_OK = {4, 5}                    # vegetazione, suolo non vegetato
BARE_NDVI = 0.25
GREEN_FIELD_NDVI = 0.45
MAX_PX = 140_000                   # pixel della griglia (memoria e tempo)

_CACHE: dict[str, tuple[float, dict]] = {}
_LOCK = threading.Lock()


def _key(geom: dict, parts: list[dict] | None) -> str:
    rings = [geom["coordinates"][0]] + [p["coordinates"][0] for p in (parts or [])]
    return "|".join(";".join(f"{x:.5f},{y:.5f}" for x, y, *_ in r) for r in rings)


def _grid(geom: dict, pad_m: float = 20.0):
    ring = geom["coordinates"][0]
    lon0 = sum(p[0] for p in ring) / len(ring); lat0 = sum(p[1] for p in ring) / len(ring)
    epsg = (32600 if lat0 >= 0 else 32700) + int((lon0 + 180) // 6) + 1
    to_utm = pyproj.Transformer.from_crs(4326, epsg, always_xy=True)
    xy = np.array([to_utm.transform(p[0], p[1]) for p in ring])
    minx, miny = xy.min(0) - pad_m; maxx, maxy = xy.max(0) + pad_m
    res = 10.0
    while (maxx - minx) * (maxy - miny) / res ** 2 > MAX_PX:
        res *= 1.25
    w, h = int(math.ceil((maxx - minx) / res)), int(math.ceil((maxy - miny) / res))
    maxx, miny = minx + w * res, maxy - h * res
    return epsg, to_utm, (float(minx), float(miny), float(maxx), float(maxy)), res, w, h


def _mask(polys: list[dict], to_utm, bbox, res, w, h) -> np.ndarray:
    from rasterio.features import geometry_mask
    from rasterio.transform import from_origin
    tr = from_origin(bbox[0], bbox[3], res, res)
    shapes = [{"type": "Polygon", "coordinates": [[to_utm.transform(p[0], p[1]) for p in ring] for ring in g["coordinates"]]} for g in polys]
    return geometry_mask(shapes, out_shape=(h, w), transform=tr, invert=True, all_touched=False)


def _pick_dates(client, bbox_wgs, years: int, max_scenes: int, max_cloud: float) -> list[str]:
    today = dt.date.today()
    found: dict[str, float] = {}
    for y in range(years):
        d1 = today - dt.timedelta(days=365 * y); d0 = d1 - dt.timedelta(days=365)
        try:
            for s in client.search_scenes(bbox_wgs, str(d0), str(d1), max_cloud=max_cloud, limit=100):
                found[s["date"]] = s.get("cloud") or 0
        except Exception:  # noqa: BLE001 — un anno senza catalogo non blocca gli altri
            continue
    dates = sorted(found)
    if len(dates) > max_scenes:                       # distribuite nel tempo: tutte le stagioni, tutti gli anni
        idx = np.unique(np.round(np.linspace(0, len(dates) - 1, max_scenes)).astype(int))
        dates = [dates[i] for i in idx]
    return dates


def _tpi(dem: np.ndarray, res: float, radius_m: float = 150.0) -> np.ndarray:
    from scipy.ndimage import uniform_filter
    k = max(3, int(round(2 * radius_m / res)) | 1)
    d = np.where(np.isfinite(dem), dem, np.nanmean(dem))
    return d - uniform_filter(d, size=k, mode="nearest")


def build_layers(client, geom: dict, parts: list[dict] | None = None, years: int = 3,
                 max_scenes: int = 24, max_cloud: float = 30.0) -> dict:
    """Strati per pixel (composito di suolo nudo, resa relativa, rilievo) e conteggi di qualità."""
    from scipy.ndimage import gaussian_filter
    epsg, to_utm, bbox, res, w, h = _grid(geom)
    inside = _mask(parts or [geom], to_utm, bbox, res, w, h)
    if inside.sum() < 30:
        raise ValueError("Campo troppo piccolo per le zone omogenee (servono almeno ~0,3 ha).")
    to_wgs = pyproj.Transformer.from_crs(epsg, 4326, always_xy=True)
    a, b = to_wgs.transform(bbox[0], bbox[1]), to_wgs.transform(bbox[2], bbox[3])
    bbox_wgs = [a[0], a[1], b[0], b[1]]
    dates = _pick_dates(client, bbox_wgs, years, max_scenes, max_cloud)
    if len(dates) < 3:
        raise ValueError("Troppo poche scene Sentinel-2 senza nuvole sul campo negli ultimi anni.")

    def get(day):
        try:
            return day, client.fetch_bands(list(bbox), epsg, w, h, day)
        except Exception:  # noqa: BLE001 — una scena fallita non ferma il composito
            return day, None

    with ThreadPoolExecutor(max_workers=4) as ex:
        scenes = list(ex.map(get, dates))
    try:
        dem = client.fetch_dem(list(bbox), epsg, w, h)
    except Exception:  # noqa: BLE001
        dem = None

    bare_b = {k: [] for k in ("B02", "B04", "B08", "B11")}
    z_list: list[np.ndarray] = []; z_years: list[int] = []
    used = 0; bare_scenes = 0
    for day, arr in scenes:
        if arr is None or arr.shape[0] < 7:
            continue
        B = {k: arr[i].astype("float32") for i, k in enumerate(("B02", "B03", "B04", "B05", "B08", "B11"))}
        scl = np.rint(arr[6]).astype(int)
        ok = np.isin(scl, list(SCL_OK)) & (B["B04"] > 0) & (B["B08"] > 0)
        if ok[inside].mean() < 0.6:                    # nuvole sul campo in quella data
            continue
        used += 1
        with np.errstate(invalid="ignore", divide="ignore"):
            ndvi = (B["B08"] - B["B04"]) / (B["B08"] + B["B04"])
        bare = ok & (ndvi < BARE_NDVI) & (B["B08"] > 0.06) & (B["B11"] > B["B08"] * 0.8)   # niente acqua e ombre
        if bare[inside].mean() > 0.05:
            bare_scenes += 1
            for k in bare_b:
                bare_b[k].append(np.where(bare, B[k], np.nan).astype("float32"))
        v = ndvi[inside & ok]
        if v.size > 20 and float(np.median(v)) >= GREEN_FIELD_NDVI:
            sd = float(np.std(v)) or 1e-3
            z_list.append(np.where(ok & inside, (ndvi - float(np.median(v))) / sd, np.nan).astype("float32"))
            z_years.append(int(day[:4]))
    if used < 3:
        raise ValueError("Le scene Sentinel-2 trovate sono quasi tutte nuvolose sul campo.")

    with np.errstate(invalid="ignore"), __import__("warnings").catch_warnings():
        __import__("warnings").simplefilter("ignore", category=RuntimeWarning)
        n_bare = np.sum([np.isfinite(x) for x in bare_b["B04"]], axis=0) if bare_b["B04"] else np.zeros((h, w), int)
        comp = {k: (np.nanmedian(np.stack(v), axis=0) if v else np.full((h, w), np.nan)) for k, v in bare_b.items()}
        bright = (comp["B02"] + comp["B04"] + comp["B08"] + comp["B11"]) / 4
        prod = np.nanmean(np.stack(z_list), axis=0) if z_list else np.full((h, w), np.nan)
        # ripetibilità della resa: correlazione fra la media di ogni anno e la media degli altri anni
        cons = None
        yrs = sorted(set(z_years))
        if len(yrs) >= 2:
            rs = []
            for y in yrs:
                me = np.nanmean(np.stack([z for z, yy in zip(z_list, z_years) if yy == y]), axis=0)
                ot = np.nanmean(np.stack([z for z, yy in zip(z_list, z_years) if yy != y]), axis=0)
                m = inside & np.isfinite(me) & np.isfinite(ot)
                if m.sum() > 30:
                    rs.append(float(np.corrcoef(me[m], ot[m])[0, 1]))
            cons = round(float(np.nanmean(rs)), 2) if rs else None
    tpi = _tpi(dem, res) if dem is not None and np.isfinite(dem).any() else None
    if tpi is not None:
        tpi = gaussian_filter(tpi, 1.0)
    return {"epsg": epsg, "bbox": bbox, "res": res, "w": w, "h": h, "inside": inside, "to_wgs": to_wgs,
            "bright": bright, "red_ratio": comp["B04"] / np.where(comp["B02"] > 0, comp["B02"], np.nan),
            "swir_nir": comp["B11"] / np.where(comp["B08"] > 0, comp["B08"], np.nan),
            "prod": prod, "tpi": tpi, "dem": dem, "n_bare": n_bare, "scenes": used, "bare_scenes": bare_scenes,
            "green_scenes": len(z_list), "green_years": len(yrs), "consistency": cons,
            "dates": [d for d, a in scenes if a is not None], "first": dates[0], "last": dates[-1]}


def _robust_z(x: np.ndarray, m: np.ndarray) -> np.ndarray:
    v = x[m & np.isfinite(x)]
    if v.size < 10:
        return np.zeros_like(x)
    med = float(np.median(v)); iqr = float(np.subtract(*np.percentile(v, [75, 25]))) or float(np.std(v)) or 1e-6
    z = (x - med) / (iqr / 1.349)
    return np.clip(np.where(np.isfinite(z), z, 0.0), -4, 4)


def _fill_nearest(x: np.ndarray, inside: np.ndarray) -> np.ndarray:
    """Riempie i pixel senza dato con il valore del pixel valido più vicino (solo per il raggruppamento)."""
    from scipy.ndimage import distance_transform_edt
    ok = np.isfinite(x)
    if ok.all() or not ok.any():
        return x
    idx = distance_transform_edt(~ok, return_distances=False, return_indices=True)
    return x[tuple(idx)]


def kmeans(X: np.ndarray, k: int, seed: int = 0, iters: int = 60, restarts: int = 4) -> tuple[np.ndarray, np.ndarray]:
    """k-medie con inizializzazione k-means++ (numpy, senza dipendenze), miglior inerzia fra più avvii."""
    rng = np.random.default_rng(seed)
    n = X.shape[0]
    sub = X if n <= 20000 else X[rng.choice(n, 20000, replace=False)]
    best = None
    for _ in range(restarts):
        c = [sub[rng.integers(len(sub))]]
        for _j in range(1, k):
            d2 = np.min(((sub[:, None, :] - np.array(c)[None]) ** 2).sum(-1), axis=1)
            p = d2 / d2.sum() if d2.sum() > 0 else None
            c.append(sub[rng.choice(len(sub), p=p)])
        C = np.array(c)
        for _it in range(iters):
            lab = np.argmin(((sub[:, None, :] - C[None]) ** 2).sum(-1), axis=1)
            Cn = np.array([sub[lab == j].mean(0) if (lab == j).any() else C[j] for j in range(k)])
            if np.allclose(Cn, C, atol=1e-5):
                break
            C = Cn
        inert = float((((sub - C[lab]) ** 2).sum(-1)).sum())
        if best is None or inert < best[0]:
            best = (inert, C)
    C = best[1]
    lab = np.concatenate([np.argmin(((X[i:i + 50000, None, :] - C[None]) ** 2).sum(-1), axis=1) for i in range(0, n, 50000)])
    return lab, C


def _clean(lab: np.ndarray, inside: np.ndarray, k: int, min_px: int) -> np.ndarray:
    """Filtro di maggioranza 3×3 e assorbimento delle macchie piccole nella zona confinante più presente."""
    from scipy.ndimage import binary_dilation, label, uniform_filter
    L = np.where(inside, lab, -1)
    for _ in range(2):
        votes = np.stack([uniform_filter((L == j).astype("float32"), 3) for j in range(k)])
        L = np.where(inside, votes.argmax(0), -1)
    for _ in range(3):
        changed = False
        for j in range(k):
            cc, n = label(L == j)
            if n == 0:
                continue
            sizes = np.bincount(cc.ravel())
            for i in np.nonzero(sizes < min_px)[0]:
                if i == 0:
                    continue
                blob = cc == i
                ring = binary_dilation(blob) & ~blob & inside
                nb = L[ring]; nb = nb[nb >= 0]
                if nb.size:
                    L[blob] = np.bincount(nb, minlength=k).argmax(); changed = True
        if not changed:
            break
    return L


def zones_from_layers(lay: dict, k: int = 3) -> dict:
    inside = lay["inside"]; res = lay["res"]
    cover_bare = float((lay["n_bare"][inside] >= 2).mean())
    feats, names = [], []
    # il suolo nudo entra nel raggruppamento solo se si vede su gran parte del campo: altrimenti le parti
    # mai scoperte (prato, frutteto, bosco) formerebbero una zona solo per mancanza di dati
    if cover_bare >= 0.6:
        feats.append(_robust_z(_fill_nearest(lay["bright"], inside), inside)); names.append("bright")
        if np.isfinite(lay["swir_nir"][inside]).mean() > 0.6:
            feats.append(0.5 * _robust_z(_fill_nearest(lay["swir_nir"], inside), inside)); names.append("swir_nir")
    if lay["green_scenes"] >= 2:
        feats.append(_robust_z(_fill_nearest(lay["prod"], inside), inside)); names.append("prod")
    if lay["tpi"] is not None and float(np.nanstd(lay["tpi"][inside])) > 0.5:
        # DEM di superficie a 30 m: alberi ed edifici fanno picchi, quindi peso ridotto e valori limitati
        feats.append(0.5 * np.clip(_robust_z(lay["tpi"], inside), -2.5, 2.5)); names.append("tpi")
    if not feats:
        raise ValueError("Né suolo nudo né colture visibili abbastanza spesso: zone non calcolabili per questo campo.")
    from scipy.ndimage import gaussian_filter
    F = np.stack([gaussian_filter(f, 1.0) for f in feats], -1)
    X = F[inside]
    k = int(max(2, min(5, k)))
    lab, C = kmeans(X, k, seed=int(abs(hash(round(float(X.sum()), 3))) % 1000))
    L = np.full(inside.shape, -1, int); L[inside] = lab
    min_px = max(4, int(round(5000 / res ** 2)))              # ~0,5 ha
    L = _clean(L, inside, k, min_px)
    # ordina: zona 1 = più produttiva (o, senza colture, suolo più scuro)
    def zmean(arr, j):
        v = arr[(L == j) & np.isfinite(arr)]
        return float(v.mean()) if v.size else float("nan")
    key = (lambda j: -zmean(lay["prod"], j)) if "prod" in names else (lambda j: zmean(lay["bright"], j))
    present = [j for j in range(k) if (L == j).any()]
    order = sorted(present, key=lambda j: (math.inf if math.isnan(key(j)) else key(j)))
    remap = {old: new for new, old in enumerate(order)}
    lut = np.full(k + 1, -1, int)
    for old, new in remap.items():
        lut[old] = new
    L = lut[L]                                                 # -1 (fuori) → lut[-1] = -1
    px_ha = res * res / 10000
    fb = lay["bright"][inside]; fb_mean = float(np.nanmean(fb)) if np.isfinite(fb).any() else None
    zones = []
    for j in range(len(order)):
        m = L == j
        nb = lay["n_bare"][m]
        br = zmean(lay["bright"], j); pr = zmean(lay["prod"], j); tp = zmean(lay["tpi"], j) if lay["tpi"] is not None else float("nan")
        el = zmean(lay["dem"], j) if lay["dem"] is not None else float("nan")
        bare_ok = float((nb >= 2).mean())
        zones.append({"zone": j + 1, "area_ha": round(float(m.sum()) * px_ha, 2), "pct": round(100 * float(m.sum()) / float(inside.sum()), 1),
                      "bright_rel": None if fb_mean is None or math.isnan(br) else round(100 * (br / fb_mean - 1), 1),
                      "prod_z": None if math.isnan(pr) else round(pr, 2), "tpi_m": None if math.isnan(tp) else round(tp, 2),
                      "elev_m": None if math.isnan(el) else round(el, 1), "bare_obs": int(np.median(nb)) if nb.size else 0,
                      "bare_cover": round(bare_ok, 2)})
    # separazione fra zone (distanza minima fra centri, in deviazioni standard)
    Cs = np.array([F[L == j].mean(0) for j in range(len(order))])
    sep = float(min(np.linalg.norm(Cs[i] - Cs[j]) for i in range(len(Cs)) for j in range(i + 1, len(Cs)))) if len(Cs) > 1 else 0.0
    cons = lay["consistency"]
    for z in zones:
        pts = 0
        pts += 2 if z["bare_cover"] >= 0.6 and z["bare_obs"] >= 3 else 1 if z["bare_cover"] >= 0.3 else 0
        if "prod" in names:
            pts += 2 if (cons or 0) >= 0.5 and lay["green_years"] >= 2 else 1 if lay["green_scenes"] >= 3 else 0
        pts += 1 if sep >= 1.0 else 0
        z["confidence"] = "alta" if pts >= 4 else "media" if pts >= 2 else "bassa"
    return {"labels": L, "zones": zones, "layers": names, "separation": round(sep, 2), "k": len(order), "F": F, "C": Cs}


def sample_points(L: np.ndarray, F: np.ndarray, C: np.ndarray, lay: dict, big_ha: float = 8.0) -> list[dict]:
    """Punti di campionamento suggeriti: 1 per zona (2 sopra ~8 ha), nella parte più rappresentativa
    (strati vicini alla media della zona) e lontana dai bordi della zona e del campo. Attorno a ogni punto
    si preleva un campione composto (10–15 carotaggi entro ~15 m, 0–30 cm)."""
    from scipy.ndimage import distance_transform_edt
    res = lay["res"]; px_ha = res * res / 10000
    from rasterio.transform import from_origin, xy
    tr = from_origin(lay["bbox"][0], lay["bbox"][3], res, res)
    out = []
    for j in range(len(C)):
        m = L == j
        if not m.any():
            continue
        dist = distance_transform_edt(m) * res                        # m dal bordo della zona
        typ = np.linalg.norm(F - C[j], axis=-1)                       # scarto dagli strati medi della zona
        score = np.where(m, np.minimum(dist, 60.0) / 60.0 - 0.5 * typ, -np.inf)
        n = 2 if m.sum() * px_ha >= big_ha else 1
        taken: list[tuple[int, int]] = []
        for i in range(n):
            sc = score.copy()
            for (r0, c0) in taken:                                     # il secondo punto lontano dal primo
                rr, cc = np.ogrid[: L.shape[0], : L.shape[1]]
                R = max(80.0, math.sqrt(m.sum() * res * res) / 3) / res
                sc[(rr - r0) ** 2 + (cc - c0) ** 2 < R * R] = -np.inf
            if not np.isfinite(sc).any():
                break
            r, c = np.unravel_index(int(np.argmax(sc)), sc.shape)
            if dist[r, c] < min(15.0, float(dist.max()) * 0.5):
                break
            taken.append((r, c))
            x, y = xy(tr, r, c)
            lon, lat = lay["to_wgs"].transform(x, y)
            out.append({"id": f"Z{j + 1}-{'AB'[i]}", "zone": j + 1, "lon": round(lon, 7), "lat": round(lat, 7),
                        "edge_m": round(float(dist[r, c])), "row": int(r), "col": int(c)})
    return out


ZONE_COLORS = ["#1a9850", "#a6d96a", "#fee08b", "#f46d43", "#a50026"]


def zones_png(L: np.ndarray) -> bytes:
    import io
    from PIL import Image
    h, w = L.shape
    rgba = np.zeros((h, w, 4), "uint8")
    for j, c in enumerate(ZONE_COLORS):
        m = L == j
        rgba[m] = [int(c[1:3], 16), int(c[3:5], 16), int(c[5:7], 16), 200]
    im = Image.fromarray(rgba, "RGBA")
    if max(im.size) < 600:
        f = max(1, 600 // max(im.size)); im = im.resize((w * f, h * f), Image.NEAREST)
    buf = io.BytesIO(); im.save(buf, "PNG"); return buf.getvalue()


def zones_geojson(L: np.ndarray, lay: dict) -> list[dict]:
    """Poligoni delle zone in lon/lat (bordi a gradini sulla griglia), per KMZ e mappe di prescrizione."""
    from rasterio.features import shapes
    from rasterio.transform import from_origin
    tr = from_origin(lay["bbox"][0], lay["bbox"][3], lay["res"], lay["res"])
    to_wgs = lay["to_wgs"]
    out = []
    for j in range(int(L.max()) + 1):
        m = L == j
        polys = []
        for g, v in shapes(m.astype("uint8"), mask=m, transform=tr):
            if v != 1:
                continue
            polys.append([[[round(c, 7) for c in to_wgs.transform(x, y)] for x, y in ring] for ring in g["coordinates"]])
        if polys:
            out.append({"type": "Feature", "properties": {"zone": j + 1}, "geometry": {"type": "MultiPolygon", "coordinates": polys}})
    return out


def isda_by_zone(L: np.ndarray, lay: dict, points: list[dict] | None = None) -> tuple[dict[int, dict], None]:
    """pH, carbonio organico, P, K, argilla e sabbia di iSDAsoil (30 m, 0–20 cm) medi per zona (solo Africa)."""
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.transform import from_origin
    from rasterio.warp import reproject
    from analysis.soilprops import ISDA_PROPS, ISDA_URL, back
    props = ["ph", "carbon_organic", "phosphorous_extractable", "potassium_extractable", "clay_content", "sand_content"]
    dst_t = from_origin(lay["bbox"][0], lay["bbox"][3], lay["res"], lay["res"])

    def one(p):
        dst = np.full((lay["h"], lay["w"]), 255, "uint8")
        with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif", GDAL_HTTP_TIMEOUT="30"):
            with rasterio.open("/vsicurl/" + ISDA_URL.format(p=p)) as ds:
                reproject(rasterio.band(ds, 1), dst, dst_transform=dst_t, dst_crs=f"EPSG:{lay['epsg']}",
                          resampling=Resampling.nearest, dst_nodata=255)
        return p, dst

    with ThreadPoolExecutor(max_workers=6) as ex:
        rasters = dict(ex.map(one, props))
    out: dict[int, dict] = {}
    for j in range(int(L.max()) + 1):
        m = L == j; row = {}
        for p, r in rasters.items():
            v = r[m & (r != 255)]
            if v.size:
                row[p] = round(float(back(ISDA_PROPS[p][0], v.astype("float64")).mean()), 2)
        out[j + 1] = row
    for pt in points or []:                                           # stima iSDAsoil nel punto (per la taratura)
        est = {}
        for p, r in rasters.items():
            v = r[max(0, pt["row"] - 1): pt["row"] + 2, max(0, pt["col"] - 1): pt["col"] + 2]
            v = v[v != 255]
            if v.size:
                est[p] = round(float(back(ISDA_PROPS[p][0], v.astype("float64")).mean()), 2)
        pt["est"] = est
    return out, None


def soil_zones(client, geom: dict, k: int = 3, parts: list[dict] | None = None) -> dict:
    key = _key(geom, parts)
    with _LOCK:
        hit = _CACHE.get(key)
    lay = hit[1] if hit and time.time() - hit[0] < 7 * 86400 else None
    if lay is None:
        lay = build_layers(client, geom, parts)
        with _LOCK:
            if len(_CACHE) > 40:
                _CACHE.pop(next(iter(_CACHE)))
            _CACHE[key] = (time.time(), lay)
    z = zones_from_layers(lay, k)
    L = z["labels"]
    import base64
    to_wgs = lay["to_wgs"]; x0, y0, x1, y1 = lay["bbox"]
    lls = [to_wgs.transform(x, y) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
    bounds = [[min(p[1] for p in lls), min(p[0] for p in lls)], [max(p[1] for p in lls), max(p[0] for p in lls)]]
    soil = None
    pts = sample_points(L, z["F"], z["C"], lay)
    ring = geom["coordinates"][0]
    from analysis.soilprops import in_isda
    if in_isda(sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)):
        try:
            soil, _ = isda_by_zone(L, lay, pts)
        except Exception:  # noqa: BLE001 — le zone valgono anche senza iSDAsoil
            soil = None
    for zz in z["zones"]:
        zz["soil"] = (soil or {}).get(zz["zone"])
    return {"image": "data:image/png;base64," + base64.b64encode(zones_png(L)).decode(), "bounds": bounds,
            "zones": z["zones"], "points": [{k: v for k, v in p.items() if k not in ("row", "col")} for p in pts], "features": zones_geojson(L, lay), "colors": ZONE_COLORS[:z["k"]],
            "layers": z["layers"], "separation": z["separation"], "k": z["k"], "res_m": round(lay["res"], 1),
            "scenes": lay["scenes"], "bare_scenes": lay["bare_scenes"], "green_scenes": lay["green_scenes"],
            "green_years": lay["green_years"], "consistency": lay["consistency"],
            "period": [lay["first"], lay["last"]], "soil_source": "iSDAsoil" if soil else None,
            "source": "Sentinel-2 L2A (Copernicus), DEM Copernicus GLO-30"}


def zone_season(client, geom: dict, k: int = 3, parts: list[dict] | None = None, days: int = 150, n: int = 8) -> dict:
    """Andamento della coltura per zona nella stagione: NDVI medio di ogni zona nelle ultime scene poco
    nuvolose (fino a n negli ultimi «days» giorni), confrontato con la media del campo. Una zona stabilmente
    sotto la media del campo è «in ritardo»: acqua, concime o ruscellamento da controllare."""
    key = _key(geom, parts)
    with _LOCK:
        hit = _CACHE.get(key)
    lay = hit[1] if hit else None
    if lay is None:
        lay = build_layers(client, geom, parts)
        with _LOCK:
            _CACHE[key] = (time.time(), lay)
    L = zones_from_layers(lay, k)["labels"]
    kz = int(L.max()) + 1
    to_wgs = lay["to_wgs"]; x0, y0, x1, y1 = lay["bbox"]
    a, b = to_wgs.transform(x0, y0), to_wgs.transform(x1, y1)
    today = dt.date.today()
    sc = sorted(client.search_scenes([a[0], a[1], b[0], b[1]], str(today - dt.timedelta(days=days)), str(today), max_cloud=40, limit=100),
                key=lambda s: s["date"])
    if not sc:
        raise ValueError(f"Nessuna scena Sentinel-2 negli ultimi {days} giorni.")
    if len(sc) > n:
        idx = np.unique(np.round(np.linspace(0, len(sc) - 1, n)).astype(int)); sc = [sc[i] for i in idx]

    def one(s):
        try:
            return s["date"], client.fetch_bands(list(lay["bbox"]), lay["epsg"], lay["w"], lay["h"], s["date"])
        except Exception:  # noqa: BLE001
            return s["date"], None

    with ThreadPoolExecutor(max_workers=4) as ex:
        got = list(ex.map(one, sc))
    series = []
    inside = L >= 0
    for day, arr in got:
        if arr is None or arr.shape[0] < 7:
            continue
        scl = np.rint(arr[6]).astype(int)
        ok = np.isin(scl, list(SCL_OK)) & (arr[2] > 0) & (arr[4] > 0) & inside
        if ok.sum() < 0.5 * inside.sum():
            continue
        with np.errstate(invalid="ignore", divide="ignore"):
            ndvi = (arr[4] - arr[2]) / (arr[4] + arr[2])
        row = {"date": day, "field": round(float(np.nanmean(ndvi[ok])), 3), "zones": {}}
        for j in range(kz):
            m = ok & (L == j)
            if m.sum() >= 0.5 * max(1, (L == j).sum()):
                row["zones"][j + 1] = round(float(np.nanmean(ndvi[m])), 3)
        series.append(row)
    if not series:
        raise ValueError("Le scene della stagione sono nuvolose sul campo.")
    last = series[-1]
    # ritardo: sotto la media del campo di oltre 0,07 nell'ultima scena e nella media delle ultime tre
    lag = []
    for j in range(1, kz + 1):
        recent = [r["zones"].get(j) - r["field"] for r in series[-3:] if r["zones"].get(j) is not None]
        if last["zones"].get(j) is not None and last["zones"][j] < last["field"] - 0.07 and recent and float(np.mean(recent)) < -0.05:
            lag.append(j)
    return {"series": series, "lagging": lag, "k": kz, "days": days, "crop_on": last["field"] >= 0.3}
