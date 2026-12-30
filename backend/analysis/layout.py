"""Layout automatico dei center-pivot + dimensionamento idrico (Milestone 3).

Due configurazioni scelte dall'utente:
  - "square"     → maglia quadrata (file/colonne allineate, adduttrici dritte
                   perpendicolari al canale). Densità d'uso suolo ≈ π/4 = 78,5%.
  - "staggered"  → maglia rettangolare sfalsata (quinconce): file sfalsate,
                   adduttrici diagonali più lunghe. Densità → π/(2√3) = 90,7%.

Il tipo di trasporto acqua imposta il vincolo di PENDENZA (dal DEM):
  - "canal"  → canali a gravità: serve terreno pianeggiante (max ~5‰).
  - "buried" → tubazioni interrate in pressione: tollera più pendenza (~70‰),
               ma cresce l'energia di sollevamento.

I pivot sono posati solo se il cerchio sta INTERO nell'area (niente sbordo) e la
pendenza del centro è entro il limite del trasporto. Nessuna sovrapposizione
(spaziatura reticolare). Adduzione modellata a "spine" (una pompa per fila/
diagonale sul canale), coerente con gli schemi di progetto.

Rifiniture:
  - Il reticolo è ORIENTATO al canale/campo: di default si allinea al bordo più
    lungo del poligono (file parallele al canale); l'utente può forzare un azimut
    o mettere il canale sul bordo opposto (canal_flip).
  - only_suitable=True: i pivot vengono posati SOLO dove l'idoneità (M2) ≥ soglia
    (incrocio diretto con la mappa di idoneità), oltre al vincolo di pendenza.
"""
from __future__ import annotations

import hashlib
import math

import numpy as np
import pyproj

from processing.satellite_export import _utm_bbox, _plan_grid
from processing.climate import get_climate
from .eto import eto_year
from .suitability import score_grid, sample_grid

_DEM_CACHE: dict[str, tuple] = {}

# soglie di pendenza (%) per tipo di trasporto: (ideale, massima).
# NB: l'interfaccia le mostra in ‰ (per mille) → qui in % = ‰/10.
#   canali:    ideale 2‰ (0,2%),  massima 5‰ (0,5%)
#   tubazioni: ideale 5‰ (0,5%),  massima 70‰ (7,0%)
# Ricerca dell'origine del reticolo: spostamenti provati per lato (n² tentativi
# entro un interasse). n si adatta perché il costo resti limitato: tanti tentativi
# con pivot grandi (pochi nodi), meno con pivot piccoli (molti nodi).
GRID_SHIFTS_MIN, GRID_SHIFTS_MAX = 6, 20
GRID_EVAL_BUDGET = 40000          # nodi del reticolo valutati in tutto
GRID_SHIFTS = None                # se impostato (test), forza n

TRANSPORT_SLOPE = {
    "canal":  {"ideal": 0.2, "max": 0.5},
    "buried": {"ideal": 0.5, "max": 7.0},
}


def dem_slope(dem: np.ndarray, res: float, smooth_m: float) -> np.ndarray:
    """Pendenza (%) da un DEM. Il Copernicus DEM è un modello di SUPERFICIE
    (alberi, edifici, argini, rumore radar): la pendenza grezza cella per cella
    esplode su ogni ostacolo e su terreni pianeggianti segna pendenze che il
    pivot non vede. Si leviga il DEM su una base di `smooth_m` metri (ordine di
    una campata) prima del gradiente; i NaN non propagano."""
    z = np.asarray(dem, dtype="float64")
    ok = np.isfinite(z)
    if smooth_m > 0 and res > 0:
        from scipy.ndimage import gaussian_filter
        sig = max(0.5, float(smooth_m) / float(res) / 2.0)
        num = gaussian_filter(np.where(ok, z, 0.0), sig, mode="nearest")
        den = gaussian_filter(ok.astype("float64"), sig, mode="nearest")
        z = np.where(den > 1e-6, num / np.maximum(den, 1e-6), np.nan)
    gy, gx = np.gradient(z, res, res)
    return np.sqrt(gx ** 2 + gy ** 2) * 100.0


def _dem_grid(client, geom, smooth_m: float = 100.0, dem_instance: str = "COPERNICUS_30"):
    """DEM + pendenza(%) su griglia comune (cache per area, DEM e levigatura)."""
    epsg, minx, miny, maxx, maxy, to_wgs = _utm_bbox(geom)
    res, wp, hp, nx, ny = _plan_grid(minx, miny, maxx, maxy, max_dim=500, max_tiles=1)
    top = miny + hp * res
    sig = hashlib.sha1(f"{epsg}|{round(minx)}|{round(miny)}|{wp}|{hp}|{dem_instance}|{round(smooth_m)}".encode()).hexdigest()[:16]
    if sig in _DEM_CACHE:
        dem, slope = _DEM_CACHE[sig]
    else:
        south, east = top - hp * res, minx + wp * res
        try:
            dem = client.fetch_dem([minx, south, east, top], epsg, wp, hp, dem_instance=dem_instance).astype("float64")
        except TypeError:                                   # provider senza scelta del DEM
            dem = client.fetch_dem([minx, south, east, top], epsg, wp, hp).astype("float64")
        slope = dem_slope(dem, res, smooth_m)
        _DEM_CACHE[sig] = (dem, slope)
    # top/res/wp/hp = griglia DEM (per campionare pendenza e quota).
    # minx/miny/maxx/maxy = bbox VERO del poligono (per reticolo e canale).
    return dict(epsg=epsg, minx=minx, miny=miny, maxx=maxx, maxy=maxy,
                top=top, res=res, wp=wp, hp=hp, to_wgs=to_wgs, slope=slope, dem=dem)


def _slope_at(g, x, y) -> float:
    col = int((x - g["minx"]) / g["res"])
    row = int((g["top"] - y) / g["res"])
    if 0 <= row < g["hp"] and 0 <= col < g["wp"]:
        v = g["slope"][row, col]
        return float(v) if np.isfinite(v) else 0.0
    return 0.0


def _elev_at(g, x, y) -> float:
    """Quota (m) dal DEM nel punto UTM (x, y); NaN se fuori griglia/non finita."""
    col = int((x - g["minx"]) / g["res"])
    row = int((g["top"] - y) / g["res"])
    if 0 <= row < g["hp"] and 0 <= col < g["wp"]:
        v = g["dem"][row, col]
        return float(v) if np.isfinite(v) else float("nan")
    return float("nan")


def _azimuth_longest_edge(ring_xy) -> float:
    """Azimut (rad) del lato più lungo del poligono (direzione del canale)."""
    best, best_len = 0.0, -1.0
    for i in range(len(ring_xy) - 1):
        x1, y1 = ring_xy[i]; x2, y2 = ring_xy[i + 1]
        d = math.hypot(x2 - x1, y2 - y1)
        if d > best_len:
            best_len, best = d, math.atan2(y2 - y1, x2 - x1)
    return best


def compute_layout(client, geom: dict, params: dict) -> dict:
    cfg = params.get("config", "staggered")
    R = float(params.get("radius_m", 400.0))
    gap = max(0.0, float(params.get("gap_m", 0.0)))            # distanza tra i bordi dei pivot
    transport = params.get("transport", "buried")
    tslope = TRANSPORT_SLOPE.get(transport, TRANSPORT_SLOPE["buried"])
    slope_max = float(params.get("slope_max_pct", tslope["max"]))
    kc = float(params.get("kc_peak", 1.15))
    eff = float(params.get("efficiency", 0.85))
    hours = float(params.get("hours_per_day", 20.0))
    # orientamento del reticolo
    auto_orient = bool(params.get("auto_orient", True))
    az = params.get("canal_azimuth_deg", None)
    canal_flip = bool(params.get("canal_flip", False))
    # incrocio con l'idoneità (M2)
    only_suitable = bool(params.get("only_suitable", False))
    min_suit = float(params.get("min_suitability", 60.0))
    suit_date = params.get("date", None)
    # sbordo controllato: quota di raggio che può uscire dall'area (0 = niente)
    overhang = min(0.4, max(0.0, float(params.get("overhang_pct", 0.0)) / 100.0))
    # fasi di sviluppo
    n_phases = max(1, int(params.get("n_phases", 1)))
    phase_order = params.get("phase_order", "canal_distance")   # canal_distance|suitability|rows

    dem_instance = params.get("dem", "COPERNICUS_30")
    if dem_instance not in ("COPERNICUS_30", "COPERNICUS_90"):
        dem_instance = "COPERNICUS_30"
    g = _dem_grid(client, geom, smooth_m=max(0.0, min(500.0, float(params.get("dem_smooth_m", 100.0)))), dem_instance=dem_instance)
    # SCARPATE: pendenza massima sotto il pivot (non solo al centro). Si conta la quota della superficie del
    # cerchio sopra il limite; oltre la tolleranza il pivot non si posa. 0 = controllo spento.
    piv_slope_max = float(params.get("pivot_slope_max_pct") or 0.0)
    piv_slope_tol = max(0.0, min(1.0, float(params.get("pivot_slope_tol_pct", 5.0)) / 100.0))
    _steep_cache: dict[int, np.ndarray] = {}

    def _steep_grid(r: float):
        """Quota del cerchio di raggio r sopra il limite di pendenza, per ogni pixel (None = controllo spento)."""
        if piv_slope_max <= 0:
            return None
        key = max(1, int(round(r / 10.0)) * 10)
        fr = _steep_cache.get(key)
        if fr is None:
            from scipy.signal import fftconvolve
            sl = g["slope"]
            steep = (np.nan_to_num(sl, nan=0.0) > piv_slope_max).astype("float64")
            rp = max(1.0, key / g["res"])
            n = int(np.ceil(rp))
            yy, xx = np.mgrid[-n:n + 1, -n:n + 1]
            disk = ((xx * xx + yy * yy) <= rp * rp).astype("float64")
            fr = fftconvolve(steep, disk / disk.sum(), mode="same")
            _steep_cache[key] = fr
        return fr

    def _steep_ok(x: float, y: float, r: float) -> bool:
        fr = _steep_grid(r)
        if fr is None:
            return True
        col = int((x - g["minx"]) / g["res"]); row = int((g["top"] - y) / g["res"])
        if not (0 <= row < fr.shape[0] and 0 <= col < fr.shape[1]):
            return True
        return float(fr[row, col]) <= piv_slope_tol + 1e-9
    epsg, res = g["epsg"], g["res"]
    to_utm = pyproj.Transformer.from_crs(4326, epsg, always_xy=True)
    to_wgs = g["to_wgs"]
    from matplotlib.path import Path
    ring_utm = [to_utm.transform(lon, lat) for lon, lat, *_ in geom["coordinates"][0]]

    # Ostacoli lineari preesistenti (strade/canali) con SPESSORE: footprint da
    # evitare. Costruisco la distanza (m) dall'ostacolo più vicino sulla griglia DEM.
    obs_roads = params.get("roads")
    dist_obs = None
    obs_mask = None
    _obs_geo: list = []                 # (geometria UTM, semi-spessore + franco) per la distanza esatta
    if obs_roads:
        try:
            from rasterio.features import rasterize as _rz
            from rasterio.transform import from_origin as _fo
            from scipy.ndimage import binary_dilation as _bd, distance_transform_edt as _edt
            wp0, hp0, res0 = g["wp"], g["hp"], g["res"]
            tr = _fo(g["minx"], g["top"], res0, res0)
            om = np.zeros((hp0, wp0), bool)
            for f in obs_roads:
                gg = f.get("geojson") or f
                coords = gg.get("coordinates"); typ = gg.get("type")
                try:
                    w = float(f.get("width_m", 0.0)) if isinstance(f, dict) else 0.0
                    cl = float(f.get("clear_m", 0.0)) if isinstance(f, dict) else 0.0
                except Exception:  # noqa: BLE001
                    w = cl = 0.0
                if typ == "LineString" and coords:
                    gu = {"type": "LineString", "coordinates": [to_utm.transform(lo, la) for lo, la, *_ in coords]}
                elif typ == "Polygon" and coords:
                    gu = {"type": "Polygon", "coordinates": [[to_utm.transform(lo, la) for lo, la, *_ in coords[0]]]}
                else:
                    continue
                _obs_geo.append((gu, w / 2.0 + cl))
                rm = _rz([(gu, 1)], out_shape=(hp0, wp0), transform=tr, fill=0, all_touched=True).astype(bool)
                pad = int(round((w / 2.0 + cl) / res0))     # semi-spessore + franco proprio
                if pad >= 1:
                    rm = _bd(rm, iterations=pad)
                om |= rm
            if om.any():
                dist_obs = _edt(~om) * res0
                obs_mask = om
        except Exception:  # noqa: BLE001
            dist_obs = None

    # Distanza ESATTA (m) dal bordo del footprint degli ostacoli: punti fitti (ogni 4 m) lungo le linee e i
    # contorni, un albero per spessore; dentro un poligono la distanza è 0. La griglia del DEM (30 m) da sola
    # sbagliava di decine di metri e qualche pivot finiva sopra il fiume.
    _obs_trees = []
    _obs_polys = []
    if dist_obs is not None and _obs_geo:
        try:
            from scipy.spatial import cKDTree
            by_pad: dict = {}
            for gu, pad in _obs_geo:
                lines = [gu["coordinates"]] if gu["type"] == "LineString" else [gu["coordinates"][0]]
                if gu["type"] == "Polygon":
                    _obs_polys.append((Path(gu["coordinates"][0]), pad))
                for ln in lines:
                    pts = []
                    for (x1, y1), (x2, y2) in zip(ln[:-1], ln[1:]):
                        nseg = max(1, int(math.hypot(x2 - x1, y2 - y1) / 4.0))
                        t = np.arange(nseg) / nseg
                        pts.append(np.c_[x1 + (x2 - x1) * t, y1 + (y2 - y1) * t])
                    pts.append(np.array([ln[-1]], float))
                    by_pad.setdefault(round(pad, 2), []).append(np.vstack(pts))
            _obs_trees = [(cKDTree(np.vstack(v)), pad) for pad, v in by_pad.items()]
        except Exception:  # noqa: BLE001
            _obs_trees = []

    def _obs_dist(xs, ys):
        xs = np.atleast_1d(np.asarray(xs, float)); ys = np.atleast_1d(np.asarray(ys, float))
        if dist_obs is None:
            return np.full(xs.shape, np.inf)
        if not _obs_trees:                          # ripiego: griglia del DEM
            cols = ((xs - g["minx"]) / g["res"]).astype(int); rows = ((g["top"] - ys) / g["res"]).astype(int)
            okg = (rows >= 0) & (rows < g["hp"]) & (cols >= 0) & (cols < g["wp"])
            return np.where(okg, dist_obs[np.clip(rows, 0, g["hp"] - 1), np.clip(cols, 0, g["wp"] - 1)], np.inf)
        out = np.full(xs.shape, np.inf)
        q = np.c_[xs, ys]
        for tree, pad in _obs_trees:
            dd, _ = tree.query(q)
            np.minimum(out, dd - pad, out=out)
        for pth, pad in _obs_polys:
            out[pth.contains_points(q)] = 0.0
        return np.maximum(out, 0.0)

    def _obs_ok(x, y):
        if dist_obs is None:
            return True
        return float(_obs_dist(x, y)[0]) >= R - 1.0     # franco già incluso nel footprint

    # griglia di idoneità (M2): serve se posiamo solo su aree idonee OPPURE se le
    # fasi sono ordinate per idoneità
    suit = None
    if (only_suitable or phase_order == "suitability") and suit_date:
        sparams = {"slope_ideal_pct": float(params.get("slope_ideal_pct", tslope["ideal"])),
                   "slope_max_pct": slope_max,
                   "allow_climate_network": params.get("allow_climate_network", True)}
        sg = score_grid(client, geom, suit_date, sparams)
        suit = (sg["score100"], sg["ctx"])

    # --- orientamento: ruota la scena così che il canale sia orizzontale ---
    ax = sum(p[0] for p in ring_utm[:-1]) / (len(ring_utm) - 1)
    ay = sum(p[1] for p in ring_utm[:-1]) / (len(ring_utm) - 1)
    if az is not None:
        theta = math.radians(float(az))
    elif auto_orient:
        theta = _azimuth_longest_edge(ring_utm)
    else:
        theta = 0.0
    ct, st = math.cos(theta), math.sin(theta)

    def rot(x, y):
        dx_, dy_ = x - ax, y - ay
        return (dx_ * ct + dy_ * st, -dx_ * st + dy_ * ct)

    def unrot(rx, ry):
        return (ax + rx * ct - ry * st, ay + rx * st + ry * ct)

    ring_rot = [rot(x, y) for x, y in ring_utm]
    path_rot = Path(ring_rot)
    rxs = [p[0] for p in ring_rot]; rys = [p[1] for p in ring_rot]
    rminx, rmaxx, rminy, rmaxy = min(rxs), max(rxs), min(rys), max(rys)

    # lato del canale nel frame ruotato (bordo più lungo → in alto, salvo flip)
    le_mid = None
    if az is None and auto_orient:
        # midpoint del lato più lungo, ruotato → decide alto/basso
        best_len, mid = -1.0, (0.0, 0.0)
        for i in range(len(ring_utm) - 1):
            x1, y1 = ring_utm[i]; x2, y2 = ring_utm[i + 1]
            d = math.hypot(x2 - x1, y2 - y1)
            if d > best_len:
                best_len = d; mid = ((x1 + x2) / 2, (y1 + y2) / 2)
        le_mid = rot(*mid)
    top = True if le_mid is None else (le_mid[1] >= (rminy + rmaxy) / 2)
    # Canali a gravità: l'acqua scende dall'alto verso il basso → il canale va
    # sul bordo PIÙ ALTO, così serve i pivot a valle. (Le tubazioni in pressione
    # spingono anche in salita: nessun vincolo di direzione.)
    if transport == "canal":
        xs_s = np.linspace(rminx + R, rmaxx - R, 20)
        def _edge_elev(cry):
            vals = [_elev_at(g, *unrot(float(sx), cry)) for sx in xs_s]
            vals = [v for v in vals if v == v]
            return (sum(vals) / len(vals)) if vals else float("nan")
        e_top, e_bot = _edge_elev(rmaxy), _edge_elev(rminy)
        if e_top == e_top and e_bot == e_bot:
            top = e_top >= e_bot
    if canal_flip:
        top = not top
    canal_ry = rmaxy if top else rminy      # riga del canale nel frame ruotato (bordo bbox)

    # Riga del COLLETTORE (canale/header/pompe): il bordo del bbox è spesso
    # esterno a un poligono irregolare; rientro verso il centro finché la linea
    # orizzontale ha un tratto interno lungo, così tutta l'adduzione resta DENTRO
    # il campo. `canal_runs` = tratti interni del collettore (campo concavo → più d'uno).
    def _inside_runs(cry):
        runs = []; cur = []
        nseg = max(8, int((rmaxx - rminx) / max(res, 1.0)))
        for k in range(nseg + 1):
            rx = rminx + (rmaxx - rminx) * k / nseg
            if path_rot.contains_point((rx, cry)):
                cur.append(rx)
            else:
                if len(cur) >= 2:
                    runs.append((cur[0], cur[-1]))
                cur = []
        if len(cur) >= 2:
            runs.append((cur[0], cur[-1]))
        return runs

    _step_in = -1.0 if top else 1.0
    canal_disp_ry = canal_ry
    canal_runs = _inside_runs(canal_disp_ry)
    _max_steps = int(abs(rmaxy - rminy) / max(res, 1.0) / 2)
    _steps = 0
    while (not canal_runs or max((b - a) for a, b in canal_runs) < 2 * R) and _steps < _max_steps:
        canal_disp_ry += _step_in * res
        canal_runs = _inside_runs(canal_disp_ry)
        _steps += 1

    # --- reticolo dei centri (parte dal canale) ---
    s = 2 * R + gap                                             # interasse minimo tra pivot
    dx = s
    dy = (math.sqrt(3) / 2 * s) if cfg == "staggered" else s
    ang = np.linspace(0, 2 * math.pi, 16, endpoint=False)
    # con sbordo, si garantisce dentro l'area solo il cerchio interno R*(1-overhang)
    off = np.stack([np.cos(ang), np.sin(ang)], 1) * (R * (1.0 - overhang) * 0.999)

    def depth_of(ry):
        return (rmaxy - ry) if top else (ry - rminy)

    # Canali tra le file: con l'alimentazione a canali ogni canale serve `canal_rows` file di pivot per
    # lato (2 o 3 → un canale ogni 4 o 6 pivot); tra un gruppo e l'altro resta un CORRIDOIO libero largo
    # `canal_corridor_m` (canale + argini + pista) dove non passa nessun pivot.
    n_side = int(params.get("canal_rows", 0) or 0) if transport == "canal" else 0
    corr_w = max(0.0, float(params.get("canal_corridor_m", 30.0))) if n_side > 0 else 0.0

    def corridors_before(j):                       # corridoi prima della fila j (file 0..)
        if n_side <= 0 or j < n_side:
            return 0
        return (j - n_side) // (2 * n_side) + 1

    def _grid(ox, oy):
        """Centri del reticolo con origine spostata di (ox, oy) dall'angolo del bbox."""
        out = []                # (rx, ry, x, y) — ruotate + UTM
        j = 0
        ry0 = (rmaxy - R - oy) if top else (rminy + R + oy)
        ry = ry0
        while (ry >= rminy + R - 1e-6) if top else (ry <= rmaxy - R + 1e-6):
            rx = rminx + R + ox + (dx / 2 if (cfg == "staggered" and j % 2 == 1) else 0.0)
            while rx <= rmaxx - R + 1e-6:
                pts = off + np.array([rx, ry])
                if path_rot.contains_point((rx, ry)) and path_rot.contains_points(pts).all():
                    x, y = unrot(rx, ry)
                    ok = _slope_at(g, x, y) <= slope_max and _steep_ok(x, y, R)
                    if ok and transport == "canal":
                        # gravità: il pivot dev'essere a valle del canale (quota ≤ canale)
                        e_p = _elev_at(g, x, y)
                        e_c = _elev_at(g, *unrot(rx, canal_ry))
                        if e_p == e_p and e_c == e_c:
                            ok = e_p <= e_c + 1e-6
                    if ok and only_suitable and suit is not None:
                        sc = sample_grid(suit[0], suit[1], x, y)
                        ok = (sc == sc) and sc >= min_suit          # sc==sc → non NaN
                    if ok:
                        ok = _obs_ok(x, y)                          # niente pivot sul footprint di strade/canali
                    if ok:
                        out.append((rx, ry, x, y))
                rx += dx
            j += 1
            ry = ry0 + (-1 if top else 1) * (j * dy + corridors_before(j) * corr_w)
        return out

    def corridor_lines(oy):
        """Quote (frame ruotato) degli assi dei corridoi dei canali per l'origine oy del reticolo."""
        if n_side <= 0:
            return []
        ry0 = (rmaxy - R - oy) if top else (rminy + R + oy)
        out, k = [], 0
        while True:
            j_last = n_side - 1 + 2 * n_side * k                 # ultima fila prima del corridoio k
            y_last = ry0 + (-1 if top else 1) * (j_last * dy + k * corr_w)
            yc = y_last + (-1 if top else 1) * (R + (dy - 2 * R) / 2 + corr_w / 2)
            if (yc < rminy) if top else (yc > rmaxy):
                break
            out.append(yc); k += 1
        return out

    # Ricerca dell'origine: il reticolo resta regolare (dorsali dritte), ma se
    # ne provano n_sh×n_sh spostamenti entro un interasse e si tiene
    # quello con più pivot; a parità, quello più vicino al collettore. Lo
    # spostamento nullo è il primo provato, così a parità vince il reticolo di prima.
    n_nodes = max(1.0, (rmaxx - rminx) * (rmaxy - rminy) / (dx * dy))
    n_sh = GRID_SHIFTS or int(min(GRID_SHIFTS_MAX, max(GRID_SHIFTS_MIN, math.sqrt(GRID_EVAL_BUDGET / n_nodes))))
    best_key, centers, grid_shift = None, [], (0.0, 0.0)
    for iy in range(n_sh):
        for ix in range(n_sh):
            ox, oy = dx * ix / n_sh, dy * iy / n_sh
            cand = _grid(ox, oy)
            mean_depth = (sum(depth_of(c[1]) for c in cand) / len(cand)) if cand else 0.0
            key = (len(cand), -mean_depth)
            if best_key is None or key > best_key:
                best_key, centers, grid_shift = key, cand, (ox, oy)

    corr_ys = corridor_lines(grid_shift[1])
    _obs_base = _obs_dist if dist_obs is not None else None
    if corr_ys:
        def _obs_fill(xs, ys):
            xs = np.atleast_1d(np.asarray(xs, float)); ys = np.atleast_1d(np.asarray(ys, float))
            _, ryv = rot(xs, ys)
            dc = np.min(np.abs(ryv[:, None] - np.array(corr_ys)[None, :]), axis=1) - corr_w / 2 - gap
            dc = np.maximum(dc, 0.0)
            return dc if _obs_base is None else np.minimum(dc, _obs_base(xs, ys))
    else:
        _obs_fill = _obs_base

    # --- RIEMPIMENTO DEI BORDI con pivot più piccoli (fino a min_pivot_pct % del
    # raggio): la maglia principale copre il grosso del campo con pivot pieni,
    # poi sui contorni si aggiungono pivot ridotti per guadagnare superficie,
    # senza sovrapposizioni e restando dentro l'area. ---
    min_pct = min(1.0, max(0.3, float(params.get("min_pivot_pct", 100.0)) / 100.0))
    # fill_full: riempie i vuoti anche con pivot a piena dimensione fuori griglia
    # (con min_pct = 100% il passaggio prima era saltato del tutto).
    fill_full = bool(params.get("fill_full", False))
    fill = []                                    # (x_utm, y_utm, r_m)
    # disposizione LIBERA: niente maglia fissa, tutti i pivot posati dove ci stanno (dal più grande, nel
    # posto più stretto) — copre più superficie nei campi irregolari, a scapito di dorsali dritte
    free = bool(params.get("free_layout", False)) and transport != "canal"
    if free:
        fill_full = True
        centers = []
    if (min_pct < 0.999 or fill_full) and centers is not None:
        fill = _fill_gaps(
            centers=centers, R=R, min_r=min_pct * R, gap=gap, overhang=overhang, fill_full=fill_full,
            ring_rot=ring_rot, path_rot=path_rot, bbox_rot=(rminx, rmaxx, rminy, rmaxy), unrot=unrot,
            g=g, slope_max=slope_max, obs_dist=_obs_fill, steep_ok=_steep_ok, steep_grid=_steep_grid, steep_tol=piv_slope_tol, r_step=max(0.1, float(params.get("radius_step_m", 0.1))),
            suit_ok=(lambda xu, yu: (lambda sc: sc == sc and sc >= min_suit)(sample_grid(suit[0], suit[1], xu, yu)))
            if (only_suitable and suit is not None) else None)
        if free:
            # i pivot a piena dimensione tornano «pieni» (fasi, collettore, dorsali); il resto è riempimento
            full = [f for f in fill if f[2] >= R - 0.5]
            fill = [f for f in fill if f[2] < R - 0.5]
            centers = [(*rot(xf, yf), xf, yf) for (xf, yf, _) in full]
            centers.sort(key=lambda c: (-c[1] if top else c[1], c[0]))

    # --- fuori dalle ZONE ROSSE: a parità di pivot e raggi si fanno scorrere finché i cerchi non le coprono ---
    slid_n, red_before, red_after = 0, 0.0, 0.0
    if free:
        try:
            red = _red_zones(g, ring_utm, slope_max, piv_slope_max, params.get("soft_boxes"), to_utm)
            if red:
                from .pivot_slide import slide
                P0 = np.array([(c[2], c[3]) for c in centers] + [(f[0], f[1]) for f in fill], float).reshape(-1, 2)
                rr0 = np.array([R] * len(centers) + [f[2] for f in fill], float)

                def _center_ok(x, y, r_):
                    if _slope_at(g, x, y) > slope_max or not _steep_ok(x, y, r_):
                        return False
                    if only_suitable and suit is not None:
                        sc = sample_grid(suit[0], suit[1], x, y)
                        return sc == sc and sc >= min_suit
                    return True
                P1, red_before, red_after = slide(P0, rr0, ring=ring_utm if ring_utm[0] == ring_utm[-1] else ring_utm + ring_utm[:1],
                                                  zones=red, res=res, gap=gap, overhang=overhang, obs_dist=_obs_fill, center_ok=_center_ok)
                slid_n = int((np.hypot(*(P1 - P0).T) > 1.0).sum()) if len(P0) else 0
                if slid_n:
                    nc = len(centers)
                    centers = [(*rot(float(x), float(y)), float(x), float(y)) for x, y in P1[:nc]]
                    centers.sort(key=lambda c: (-c[1] if top else c[1], c[0]))
                    fill = [(float(x), float(y), f[2]) for (x, y), f in zip(P1[nc:], fill)]
        except Exception:  # noqa: BLE001  (la posa di partenza resta valida)
            slid_n = 0

    n = len(centers)
    pivot_ha = math.pi * R * R / 10000.0
    fill_ha = sum(math.pi * rf * rf / 10000.0 for (_, _, rf) in fill)
    net_ha = round(n * pivot_ha + fill_ha, 1)
    field_ha = round(abs(_ring_area(ring_utm)) / 10000.0, 1)
    coverage = round(100 * net_ha / field_ha, 1) if field_ha else 0.0
    if centers:
        cxs = [c[0] for c in centers]; cys = [c[1] for c in centers]
        gross_block_ha = round((max(cxs) - min(cxs) + 2 * R) * (max(cys) - min(cys) + 2 * R) / 10000.0, 1)
        packing_pct = round(100 * net_ha / gross_block_ha, 1) if gross_block_ha else 0.0
    else:
        gross_block_ha = 0.0; packing_pct = 0.0

    # --- fasi di sviluppo: assegna a ogni pivot una fase 1..n_phases ---
    def _phase_key(i):
        rx, ry, x, y = centers[i]
        if phase_order == "suitability" and suit is not None:
            sc = sample_grid(suit[0], suit[1], x, y)
            return -(sc if sc == sc else -1.0)         # idoneità alta → fase prima
        if phase_order == "rows":
            return depth_of(ry)                        # per righe dal canale
        return depth_of(ry)                            # canal_distance (default)
    phase_idx = [1] * n
    if n_phases > 1 and n:
        order = sorted(range(n), key=_phase_key)
        per = math.ceil(n / n_phases)
        for rank, i in enumerate(order):
            phase_idx[i] = min(n_phases, rank // per + 1)

    # --- adduzione a spine (una pompa per fila/diagonale), nel frame ruotato ---
    spines: dict[int, list] = {}
    slope_along = (dx / 2) / dy if (cfg == "staggered" and dy > 0) else 0.0
    for (rx, ry, x, y) in centers:
        d = depth_of(ry)
        key = round((rx - slope_along * d) / dx)         # colonna (o diagonale)
        spines.setdefault(key, []).append((rx, ry, x, y, d))

    pipe_total = 0.0
    pipe_lengths = []
    pump_along = []     # posizione along-canale delle pompe (frame ruotato)
    pumps = []          # (lon,lat)
    spine_lines = []    # [(lon,lat)_pump, (lon,lat)_far]
    ry0 = canal_disp_ry                                 # collettore sulla riga interna
    for key, group in spines.items():
        far = max(group, key=lambda t: t[4])            # pivot più lontano dal canale
        rx0 = far[0] - slope_along * far[4]             # along al canale (depth 0)
        px, py = unrot(rx0, ry0)
        length = math.hypot(far[0] - rx0, far[4])       # lunghezza spina fino al più lontano
        pipe_total += length
        pipe_lengths.append(length)
        pump_along.append(rx0)
        pumps.append(to_wgs.transform(px, py))
        spine_lines.append((to_wgs.transform(px, py), to_wgs.transform(far[2], far[3])))

    n_pumps = len(spines)
    pipe_max = round(max(pipe_lengths), 0) if pipe_lengths else 0.0
    # collettore (header) lungo il canale che collega le pompe a un'unica presa,
    # e lunghezza TOTALE della rete (spine + collettore).
    header_m = round(max(pump_along) - min(pump_along), 0) if pump_along else 0.0
    network_total_m = round(pipe_total + header_m, 0)
    pipe_total = round(pipe_total, 0)

    # --- dimensionamento idrico (ET₀ di punta al centroide) ---
    ring = geom["coordinates"][0]
    lon0 = sum(p[0] for p in ring) / len(ring)
    lat0 = sum(p[1] for p in ring) / len(ring)
    clim, elev = get_climate(lat0, lon0, allow_network=params.get("allow_climate_network", True))
    et = eto_year(clim, elev, lat0)
    et0_peak = max(et["eto_day"])                        # mm/giorno
    # Irraggiamento per il dimensionamento fotovoltaico: kWh/m²/giorno (= ore di
    # sole equivalenti) del MESE DI PUNTA dell'ET₀, cioè quando i pivot consumano
    # di più, più la media annua e il mese peggiore come riferimento.
    _rs_kwh = [round(v / 3.6, 2) for v in (clim.get("rs") or [])]
    _m_peak = max(range(len(et["eto_day"])), key=lambda i: et["eto_day"][i])
    solar = ({"psh_design": _rs_kwh[_m_peak], "psh_year": round(sum(_rs_kwh) / len(_rs_kwh), 2),
              "psh_min": min(_rs_kwh), "design_month": _m_peak + 1, "rs_month_kwh": _rs_kwh}
             if len(_rs_kwh) == 12 else None)
    etc_peak = et0_peak * kc
    gross_mm_day = etc_peak / eff
    area_pivot_m2 = math.pi * R * R
    vol_pivot_day_m3 = gross_mm_day * area_pivot_m2 / 1000.0     # mm·m² = L → /1000 = m³
    q_pivot_ls = vol_pivot_day_m3 * 1000.0 / (hours * 3600.0)    # l/s
    # i pivot di riempimento contano in proporzione alla loro area (r²/R²)
    fill_eq = sum((rf / R) ** 2 for (_, _, rf) in fill)       # pivot "equivalenti" pieni
    q_total_ls = q_pivot_ls * (n + fill_eq)
    vol_total_day_m3 = vol_pivot_day_m3 * (n + fill_eq)

    # riepilogo per fase di sviluppo
    phases_out = []
    for ph in range(1, n_phases + 1):
        npv = sum(1 for i in range(n) if phase_idx[i] == ph)
        eq = float(npv)
        if ph == n_phases and fill:                      # il riempimento sta nell'ultima fase
            npv += len(fill); eq += fill_eq
        phases_out.append({
            "phase": ph, "n_pivots": npv, "net_ha": round(eq * pivot_ha, 1),
            "q_ls": round(q_pivot_ls * eq, 1), "q_m3h": round(q_pivot_ls * eq * 3.6, 1),
        })

    # --- GeoJSON per la mappa (cerchi + pompe + spine) ---
    circ_ang = np.linspace(0, 2 * math.pi, 48, endpoint=False)
    circ_off = np.stack([np.cos(circ_ang), np.sin(circ_ang)], 1) * R
    features = []
    for i, (rx, ry, x, y) in enumerate(centers):
        pts = circ_off + np.array([x, y])
        coords = [list(to_wgs.transform(px, py)) for px, py in pts]
        coords.append(coords[0])
        features.append({"type": "Feature",
                         "properties": {"kind": "pivot", "id": i, "phase": phase_idx[i]},
                         "geometry": {"type": "Polygon", "coordinates": [coords]}})
    # pivot di riempimento dei bordi (raggio ridotto proprio), fase = ultima
    for j, (xf, yf, rf) in enumerate(fill):
        circ = np.stack([np.cos(circ_ang), np.sin(circ_ang)], 1) * rf
        pts = circ + np.array([xf, yf])
        coords = [list(to_wgs.transform(pxx, pyy)) for pxx, pyy in pts]
        coords.append(coords[0])
        features.append({"type": "Feature",
                         "properties": {"kind": "pivot", "id": n + j, "phase": n_phases, "r_m": round(rf, 1), "fill": True},
                         "geometry": {"type": "Polygon", "coordinates": [coords]}})
    # collettore lungo il canale (header) tra la prima e l'ultima pompa
    if pump_along and len(pump_along) > 1:
        h0 = unrot(min(pump_along), ry0); h1 = unrot(max(pump_along), ry0)
        features.append({"type": "Feature", "properties": {"kind": "header"},
                         "geometry": {"type": "LineString",
                                      "coordinates": [list(to_wgs.transform(*h0)),
                                                      list(to_wgs.transform(*h1))]}})
    for (pa, pb) in spine_lines:
        features.append({"type": "Feature", "properties": {"kind": "pipe"},
                         "geometry": {"type": "LineString", "coordinates": [list(pa), list(pb)]}})
    for (plon, plat) in pumps:
        features.append({"type": "Feature", "properties": {"kind": "pump"},
                         "geometry": {"type": "Point", "coordinates": [plon, plat]}})
    # canali nei corridoi tra i gruppi di file (tratti dentro il poligono)
    for yc in corr_ys:
        for (rx0, rx1) in _inside_runs(yc):
            # quote lungo il canale: l'acqua entra dal capo più alto (testa) e scende verso l'altro
            zs = [_elev_at(g, *unrot(rx0 + (rx1 - rx0) * k / 20.0, yc)) for k in range(21)]
            zs = [z for z in zs if z == z]
            za = _elev_at(g, *unrot(rx0, yc)); zb = _elev_at(g, *unrot(rx1, yc))
            if za == za and zb == zb and zb > za:
                rx0, rx1, za, zb = rx1, rx0, zb, za
            Lc = abs(rx1 - rx0)
            seg = [list(to_wgs.transform(*unrot(rx0, yc))), list(to_wgs.transform(*unrot(rx1, yc)))]
            props = {"kind": "canal", "role": "corridor", "length_m": round(Lc, 1)}
            if za == za and zb == zb and Lc > 0:
                props.update({"z_head": round(float(za), 2), "z_tail": round(float(zb), 2),
                              "terrain_permille": round(float((za - zb) / Lc * 1000.0), 3),
                              "z_max": round(float(max(zs)), 2) if zs else None, "z_min": round(float(min(zs)), 2) if zs else None})
            features.append({"type": "Feature", "properties": props,
                             "geometry": {"type": "LineString", "coordinates": seg}})
    # linea del canale sul collettore interno (tratti dentro il poligono)
    for (rx0, rx1) in canal_runs:
        seg = [list(to_wgs.transform(*unrot(rx0, canal_disp_ry))),
               list(to_wgs.transform(*unrot(rx1, canal_disp_ry)))]
        features.append({"type": "Feature", "properties": {"kind": "canal"},
                         "geometry": {"type": "LineString", "coordinates": seg}})

    # --- RETE DI SICUREZZA: nulla può uscire dal campo. Ritaglio ogni geometria
    # sul poligono: linee (tubi/collettore/canale) tenute solo nei tratti interni,
    # pompe fuori scartate, pivot invariati (già dentro con l'eventuale sbordo). ---
    field_path = Path(ring_utm)

    def _ll_inside(lon, lat):
        x, y = to_utm.transform(lon, lat)
        return field_path.contains_point((x, y))

    def _clip_ll(coords):
        uv = [to_utm.transform(c[0], c[1]) for c in coords]
        out = []; cur = []
        for i in range(len(uv) - 1):
            x0, y0 = uv[i]; x1, y1 = uv[i + 1]
            dseg = math.hypot(x1 - x0, y1 - y0)
            nn = max(1, int(dseg / max(res, 1.0)))
            for k in range(nn + 1):
                t = k / nn
                xx = x0 + (x1 - x0) * t; yy = y0 + (y1 - y0) * t
                if field_path.contains_point((xx, yy)):
                    cur.append((xx, yy))
                else:
                    if len(cur) >= 2:
                        out.append(cur)
                    cur = []
        if len(cur) >= 2:
            out.append(cur)
        return [[list(to_wgs.transform(*r[0])), list(to_wgs.transform(*r[-1]))] for r in out]

    clipped = []
    for f in features:
        k = f["properties"].get("kind"); gg = f["geometry"]; typ = gg["type"]
        if k == "pivot":
            clipped.append(f)
        elif typ == "Point":
            lo, la = gg["coordinates"]
            if _ll_inside(lo, la):
                clipped.append(f)
        elif typ == "LineString":
            for seg in _clip_ll(gg["coordinates"]):
                clipped.append({"type": "Feature", "properties": f["properties"],
                                "geometry": {"type": "LineString", "coordinates": seg}})
        else:
            clipped.append(f)
    features = clipped

    # --- ZONE ESCLUSE PER PENDENZA: pixel del DEM dentro il campo con pendenza
    # oltre il massimo, cioè le posizioni dove il reticolo rifiuta un centro
    # pivot. Restituite come poligoni (kind "excluded") da tratteggiare in mappa.
    excl_feats, excluded_ha = _excluded_slope(g, ring_utm, slope_max, to_wgs)
    features.extend(excl_feats)
    # ...e le fasce dei corsi d'acqua da evitare (spessore + fascia di rispetto): lì un pivot non passa
    excluded_steep_ha = 0.0
    if 0 < piv_slope_max < slope_max:
        # scarpate: pendenza oltre il limite sotto il pivot (più basso di quello del centro)
        sl_ = np.nan_to_num(g["slope"], nan=0.0)
        st_feats, excluded_steep_ha = _excluded_mask(g, ring_utm, (sl_ > piv_slope_max) & (sl_ <= slope_max), to_wgs, "steep")
        features.extend(st_feats)
    water_feats, excluded_water_ha = _excluded_mask(g, ring_utm, obs_mask, to_wgs, "water")
    features.extend(water_feats)

    minx, miny, maxx, maxy = g["minx"], g["miny"], g["maxx"], g["maxy"]
    corners = [(minx, miny), (maxx, miny), (maxx, maxy), (minx, maxy)]
    lls = [to_wgs.transform(x, y) for x, y in corners]
    lons = [p[0] for p in lls]; lats = [p[1] for p in lls]
    bounds = [[min(lats), min(lons)], [max(lats), max(lons)]]

    meta = {
        "config": cfg, "radius_m": R, "gap_m": gap, "transport": transport,
        "slope_max_pct": slope_max,
        "orientation_deg": round(math.degrees(theta), 1),
        "auto_orient": (az is None and auto_orient), "canal_flip": canal_flip,
        "canal_rows": n_side, "canal_corridor_m": corr_w, "n_canals": len(corr_ys),
        "only_suitable": only_suitable, "min_suitability": min_suit if only_suitable else None,
        "overhang_pct": round(overhang * 100, 1),
        "n_phases": n_phases, "phase_order": phase_order, "phases": phases_out,
        "free_layout": free, "n_pivots": n + len(fill), "n_pivots_full": n, "n_pivots_fill": len(fill), "min_pivot_pct": round(min_pct * 100), "fill_full": fill_full,
        "grid_shift_m": [round(grid_shift[0], 1), round(grid_shift[1], 1)], "n_pumps": n_pumps,
        "net_ha": net_ha, "field_ha": field_ha, "coverage_pct": coverage,
        "excluded_slope_ha": excluded_ha, "excluded_water_ha": excluded_water_ha, "excluded_steep_ha": excluded_steep_ha,
        "red_before_ha": round(red_before, 1), "red_after_ha": round(red_after, 1), "slid_pivots": slid_n,
        "gross_block_ha": gross_block_ha, "packing_pct": packing_pct,
        "pivot_ha": round(pivot_ha, 1),
        "pipe_total_m": pipe_total, "pipe_max_m": pipe_max,
        "header_m": header_m, "network_total_m": network_total_m,
        "water": {
            "et0_peak_mm": round(et0_peak, 2), "kc_peak": kc, "etc_peak_mm": round(etc_peak, 2),
            "efficiency": eff, "gross_mm_day": round(gross_mm_day, 2), "hours_day": hours,
            "q_pivot_ls": round(q_pivot_ls, 1), "q_pivot_m3h": round(q_pivot_ls * 3.6, 1),
            "q_total_ls": round(q_total_ls, 1), "q_total_m3h": round(q_total_ls * 3.6, 1),
            "vol_pivot_day_m3": round(vol_pivot_day_m3, 0), "vol_total_day_m3": round(vol_total_day_m3, 0),
            "climate_source": et["source"],
        },
        "solar": solar,
        # clima mensile del sito (pluviometria + ET₀): serve al dimensionamento
        # della stazione di pompaggio per il consumo ANNUO, non solo di punta
        "climate": {"eto_month_mm": et.get("eto_month_mm"), "rain_month_mm": et.get("rain_month_mm"),
                    "eto_year_mm": et.get("eto_year_mm"), "rain_year_mm": et.get("rain_year_mm"),
                    "source": et.get("source")},
    }
    return {"geojson": {"type": "FeatureCollection", "features": features},
            "bounds": bounds, "meta": meta}


def _fill_gaps(*, centers, R, min_r, gap, overhang, fill_full, ring_rot, path_rot, bbox_rot, unrot,
               g, slope_max, obs_dist, steep_ok, steep_grid, steep_tol=0.05, suit_ok=None, r_step=6.0):
    """Riempie i vuoti lasciati dalla maglia dei pivot pieni con pivot di raggio variabile (da min_r a R).

    Su una griglia fine di posizioni (frame ruotato) si calcola per ognuna il raggio massimo che ci sta:
    distanza dal bordo del campo, dagli ostacoli (corsi d'acqua da evitare, strade) e dai pivot già posati
    (meno la distanza tra i pivot). Poi, per raggi decrescenti, si posa ogni volta nel posto più «stretto»
    (aderente a pivot, bordo od ostacolo) e si INGRANDISCE il pivot fino al raggio massimo del posto.
    Infine ogni pivot di riempimento si prova a SPOSTARE nei dintorni dove può essere più grande, e si
    riempie di nuovo lo spazio liberato. Restituisce [(x_utm, y_utm, r_m)]."""
    rminx, rmaxx, rminy, rmaxy = bbox_rot
    res = g["res"]
    oh_k = max(1e-6, (1.0 - overhang) * 0.999)
    h = max(10.0, min(res, R * 0.04))                       # passo delle posizioni candidate (16 m con R = 400)
    m = min_r * (1.0 - overhang)
    gx = np.arange(rminx + m, rmaxx - m + 1e-6, h)
    gy = np.arange(rminy + m, rmaxy - m + 1e-6, h)
    if not len(gx) or not len(gy):
        return []
    GX, GY = np.meshgrid(gx, gy)
    qx, qy = GX.ravel(), GY.ravel()
    ins = path_rot.contains_points(np.c_[qx, qy])
    qx, qy = qx[ins], qy[ins]
    if not qx.size:
        return []
    # distanza dal bordo del campo (a pezzi: niente matrici enormi)
    de = np.full(qx.size, np.inf)
    for i in range(len(ring_rot) - 1):
        ax_, ay_ = ring_rot[i]; bx_, by_ = ring_rot[i + 1]
        vx, vy = bx_ - ax_, by_ - ay_
        L2 = max(vx * vx + vy * vy, 1e-9)
        t_ = np.clip(((qx - ax_) * vx + (qy - ay_) * vy) / L2, 0, 1)
        np.minimum(de, np.hypot(qx - ax_ - t_ * vx, qy - ay_ - t_ * vy), out=de)
    cap0 = np.minimum(de / oh_k, R)
    xu, yu = unrot(qx, qy)
    cols = ((xu - g["minx"]) / res).astype(int); rows = ((g["top"] - yu) / res).astype(int)
    ing = (rows >= 0) & (rows < g["hp"]) & (cols >= 0) & (cols < g["wp"])
    rr, cc = np.clip(rows, 0, g["hp"] - 1), np.clip(cols, 0, g["wp"] - 1)
    sl = np.where(ing, np.nan_to_num(g["slope"][rr, cc], nan=0.0), 0.0)
    cap0[sl > slope_max] = 0.0                               # pendenza al centro oltre il limite
    if obs_dist is not None:
        near = cap0 >= min_r - 1e-6
        if near.any():
            cap0[near] = np.minimum(cap0[near], obs_dist(xu[near], yu[near]) + 1.0)
    if suit_ok is not None:
        for k in np.flatnonzero(cap0 >= min_r):
            if not suit_ok(float(xu[k]), float(yu[k])):
                cap0[k] = 0.0
    keep = cap0 >= min_r - 1e-6
    qx, qy, xu, yu, cap0, rr, cc, ing = qx[keep], qy[keep], xu[keep], yu[keep], cap0[keep], rr[keep], cc[keep], ing[keep]
    if not qx.size:
        return []

    def steep_mask(r):
        fr = steep_grid(r)
        if fr is None:
            return np.ones(qx.size, bool)
        return ~ing | (fr[rr, cc] <= steep_tol + 1e-9)

    # pivot già posati, frame ruotato: (x, y, r, è_riempimento)
    piv = [(float(c[0]), float(c[1]), float(R), False) for c in centers]
    dpv = np.full(qx.size, np.inf)
    for (cx, cy, cr, _) in piv:
        np.minimum(dpv, np.hypot(qx - cx, qy - cy) - cr - gap, out=dpv)

    # i raggi vanno a passi di r_step (0,1 m: raggio libero al decimetro) sotto il raggio pieno: R, R-6, R-12, … fino al minimo
    def rq(r):
        return R - r_step * math.ceil((R - r) / r_step - 1e-9)

    min_r = R - r_step * math.floor((R - min_r) / r_step + 1e-9)
    lv_step = max(r_step, 6.0)                              # livelli di posa (ordine dei raggi), 6 m

    def grow(k, r_lo, cap_k):
        """Raggio più grande (≤ cap_k, a passi di r_step) che passa il controllo scarpate, almeno r_lo."""
        r = rq(min(cap_k, R))
        x_, y_ = float(xu[k]), float(yu[k])
        while r > r_lo + 1e-6:
            if steep_ok(x_, y_, r):
                return r
            r = max(r_lo, rq(r - lv_step))
        return r_lo

    def place_levels():
        nonlocal dpv
        top = R if fill_full else rq(0.9 * R)
        levels = [top]
        while levels[-1] - lv_step > min_r - 1e-6:
            levels.append(rq(levels[-1] - lv_step))
        if levels[-1] > min_r + 1e-6:
            levels.append(min_r)
        cap = np.minimum(cap0, dpv + 1.0)
        for lv in levels:
            alive = (cap >= lv - 1e-6) & steep_mask(lv)
            while alive.any():
                k = int(np.argmin(np.where(alive, cap, np.inf)))   # il posto più stretto per questo raggio
                r = grow(k, lv, float(cap[k]))
                cx, cy = float(qx[k]), float(qy[k])
                piv.append((cx, cy, r, True))
                d_new = np.hypot(qx - cx, qy - cy) - r - gap
                np.minimum(dpv, d_new, out=dpv)
                cap = np.minimum(cap0, dpv + 1.0)
                alive &= cap >= lv - 1e-6

    place_levels()
    # spostamenti locali: ogni pivot di riempimento (dal più piccolo) va dove può essere più grande
    for _round in range(2):
        moved = False
        order = sorted((i for i, p in enumerate(piv) if p[3]), key=lambda i: piv[i][2])
        for i in order:
            cx, cy, cr, _ = piv[i]
            if cr >= R - 0.5:
                continue
            win = np.flatnonzero((np.abs(qx - cx) <= cr + 0.25 * R) & (np.abs(qy - cy) <= cr + 0.25 * R))
            if not win.size:
                continue
            d_loc = np.full(win.size, np.inf)
            for j, (ox, oy, orr, _) in enumerate(piv):
                if j == i or abs(ox - cx) > orr + cr + 1.3 * R + gap or abs(oy - cy) > orr + cr + 1.3 * R + gap:
                    continue
                np.minimum(d_loc, np.hypot(qx[win] - ox, qy[win] - oy) - orr - gap, out=d_loc)
            capl = np.minimum(cap0[win], d_loc + 1.0)
            best_r, best_k = cr, -1
            for kk in np.argsort(-capl)[:12]:                 # i posti col raggio massimo più grande
                if capl[kk] <= best_r + 2.0:
                    break
                r_ = grow(int(win[kk]), min_r, float(capl[kk]))
                if r_ > best_r + 2.0 and steep_ok(float(xu[win[kk]]), float(yu[win[kk]]), r_):
                    best_r, best_k = r_, int(win[kk])
            if best_k >= 0:
                piv[i] = (float(qx[best_k]), float(qy[best_k]), best_r, True)
                moved = True
        if not moved:
            break
        dpv = np.full(qx.size, np.inf)
        for (ox, oy, orr, _) in piv:
            np.minimum(dpv, np.hypot(qx - ox, qy - oy) - orr - gap, out=dpv)
        place_levels()
    out = []
    for (cx, cy, cr, isf) in piv:
        if isf:
            x_, y_ = unrot(cx, cy)
            out.append((float(x_), float(y_), round(float(cr), 1)))
    return out



def excluded_zones(client, geom: dict, params: dict) -> dict:
    """Solo le zone rosse del campo (pendenza, scarpate, fasce dei corsi d'acqua), senza posare i pivot:
    servono a ridisegnarle riaprendo il progetto. Stessi criteri di compute_layout."""
    dem_instance = params.get("dem") if params.get("dem") in ("COPERNICUS_30", "COPERNICUS_90") else "COPERNICUS_30"
    g = _dem_grid(client, geom, smooth_m=max(0.0, min(500.0, float(params.get("dem_smooth_m", 100.0)))), dem_instance=dem_instance)
    to_utm = pyproj.Transformer.from_crs(4326, g["epsg"], always_xy=True)
    to_wgs = g["to_wgs"]
    ring = [to_utm.transform(p[0], p[1]) for p in geom["coordinates"][0]]
    slope_max = float(params.get("slope_max_pct") or TRANSPORT_SLOPE["buried"]["max"])
    lim = float(params.get("pivot_slope_max_pct") or 0.0)
    feats, slope_ha = _excluded_slope(g, ring, slope_max, to_wgs)
    steep_ha = water_ha = 0.0
    if 0 < lim < slope_max:
        sl = np.nan_to_num(g["slope"], nan=0.0)
        f2, steep_ha = _excluded_mask(g, ring, (sl > lim) & (sl <= slope_max), to_wgs, "steep")
        feats += f2
    mask = _obstacle_mask(g, params.get("roads"), to_utm)
    f3, water_ha = _excluded_mask(g, ring, mask, to_wgs, "water")
    feats += f3
    return {"features": feats, "excluded_slope_ha": slope_ha, "excluded_steep_ha": steep_ha, "excluded_water_ha": water_ha, "slope_max_pct": slope_max}


def _obstacle_mask(g, obs, to_utm):
    """Pixel del DEM occupati dagli ostacoli (spessore + franco)."""
    if not obs:
        return None
    from rasterio.features import rasterize
    from rasterio.transform import from_origin
    from scipy.ndimage import binary_dilation
    om = np.zeros((g["hp"], g["wp"]), bool)
    tr = from_origin(g["minx"], g["top"], g["res"], g["res"])
    for f in obs:
        gg = f.get("geojson") or f
        coords, typ = gg.get("coordinates"), gg.get("type")
        if typ not in ("LineString", "Polygon") or not coords:
            continue
        pts = [to_utm.transform(c[0], c[1]) for c in (coords if typ == "LineString" else coords[0])]
        if len(pts) < (2 if typ == "LineString" else 4):
            continue
        rm = rasterize([({"type": typ, "coordinates": pts if typ == "LineString" else [pts]}, 1)], out_shape=om.shape, transform=tr, fill=0, all_touched=True).astype(bool)
        pad = int(round((float(f.get("width_m") or 0) / 2 + float(f.get("clear_m") or 0)) / g["res"]))
        if pad >= 1:
            rm = binary_dilation(rm, iterations=pad)
        om |= rm
    return om if om.any() else None


def _red_zones(g, ring_utm, slope_max, piv_slope_max, soft_boxes, to_utm, min_px: int = 4, max_zones: int = 40):
    """Macchie rosse del campo (le stesse tratteggiate in mappa, senza i corsi d'acqua che i pivot evitano già):
    lista di (m,2) centri UTM dei pixel. `soft_boxes` = riquadri [ovest, sud, est, nord] di ristagni e specchi d'acqua."""
    from matplotlib.path import Path
    from scipy import ndimage
    hp, wp, res = g["hp"], g["wp"], g["res"]
    lim = min(slope_max, piv_slope_max) if piv_slope_max > 0 else slope_max
    bad = np.nan_to_num(g["slope"], nan=0.0) > lim
    wet = np.zeros_like(bad)
    for b in (soft_boxes or [])[:20000]:
        x0, y0 = to_utm.transform(b[0], b[1]); x1, y1 = to_utm.transform(b[2], b[3])
        c0, c1 = int(math.floor((x0 - g["minx"]) / res)), int(math.floor((x1 - g["minx"]) / res))
        r0, r1 = int(math.floor((g["top"] - y1) / res)), int(math.floor((g["top"] - y0) / res))
        if c1 < 0 or r1 < 0 or c0 >= wp or r0 >= hp:
            continue
        wet[max(0, r0):r1 + 1, max(0, c0):c1 + 1] = True
    ys, xs = np.mgrid[0:hp, 0:wp]
    X = g["minx"] + (xs + 0.5) * res
    Y = g["top"] - (ys + 0.5) * res
    inside = Path(ring_utm).contains_points(np.c_[X.ravel(), Y.ravel()]).reshape(hp, wp)
    lab, n = ndimage.label(((bad | wet) & inside), structure=np.ones((3, 3)))
    if not n:
        return []
    sizes = ndimage.sum(np.ones_like(lab), lab, range(1, n + 1))
    ids = [int(i) + 1 for i in np.argsort(-sizes)[:max_zones] if sizes[i] * res * res >= min(min_px * res * res, 2500)]
    return [np.c_[X[lab == i], Y[lab == i]] for i in ids]


def _excluded_slope(g, ring_utm, slope_max, to_wgs, min_px: int = 4):
    """Poligoni (WGS84) delle zone del campo con pendenza oltre slope_max (%), e
    loro superficie in ha. Le macchie sotto `min_px` pixel non si disegnano
    (rumore del DEM) ma contano nella superficie."""
    from matplotlib.path import Path
    try:
        from rasterio.features import shapes
        from rasterio.transform import Affine
        from scipy import ndimage
    except Exception:  # noqa: BLE001  (dipendenze opzionali: niente tratteggio)
        return [], 0.0
    slope = np.nan_to_num(g["slope"], nan=0.0)
    return _excluded_mask(g, ring_utm, slope > slope_max, to_wgs, "slope", min_px)


def _excluded_mask(g, ring_utm, mask, to_wgs, reason: str, min_px: int = 4):
    """Poligoni (WGS84, kind "excluded") dei pixel di `mask` dentro il campo e loro superficie in ha."""
    from matplotlib.path import Path
    if mask is None:
        return [], 0.0
    try:
        from rasterio.features import shapes
        from rasterio.transform import Affine
        from scipy import ndimage
    except Exception:  # noqa: BLE001
        return [], 0.0
    hp, wp, res = g["hp"], g["wp"], g["res"]
    ys, xs = np.mgrid[0:hp, 0:wp]
    X = g["minx"] + (xs + 0.5) * res
    Y = g["top"] - (ys + 0.5) * res
    inside = Path(ring_utm).contains_points(np.c_[X.ravel(), Y.ravel()]).reshape(hp, wp)
    bad = inside & mask
    excluded_ha = round(float(bad.sum()) * res * res / 10000.0, 1)
    if not bad.any():
        return [], 0.0
    lab, n = ndimage.label(bad)
    sizes = ndimage.sum(bad, lab, range(1, n + 1))
    keep = np.isin(lab, 1 + np.flatnonzero(sizes >= min_px))
    feats = []
    tr = Affine(res, 0, g["minx"], 0, -res, g["top"])
    for geom, val in shapes(keep.astype("uint8"), mask=keep, transform=tr):
        if val != 1:
            continue
        rings = [[list(to_wgs.transform(x, y)) for x, y in r] for r in geom["coordinates"]]
        feats.append({"type": "Feature", "properties": {"kind": "excluded", "reason": reason},
                      "geometry": {"type": "Polygon", "coordinates": rings}})
    return feats, excluded_ha


def _ring_area(ring_xy) -> float:
    """Area con la formula del gaussiano (shoelace) su coord proiettate (m²)."""
    a = 0.0
    n = len(ring_xy)
    for i in range(n):
        x1, y1 = ring_xy[i]
        x2, y2 = ring_xy[(i + 1) % n]
        a += x1 * y2 - x2 * y1
    return a / 2.0
