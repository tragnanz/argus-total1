"""Siti consigliati per piccole dighe in terra (Argus Total — pagina Dighe).

Serve all'inizio del progetto, soprattutto dove non c'è un fiume perenne: dove
sbarrare un impluvio per trattenere l'acqua delle piogge e usarla per irrigare.

Metodo (dal DEM Copernicus 30 m, sempre e solo come consiglio):
1. Finestra attorno ai campi (raggio di ricerca + margine per bacini e invasi).
2. Priority-Flood → direzione di deflusso e superficie drenata di ogni cella;
   gli impluvi sono le celle con bacino tra il minimo e il massimo scelti.
3. Per ogni cella d'impluvio e per più altezze d'acqua: asse della diga
   perpendicolare all'impluvio, spalle dove il terreno supera il coronamento,
   lunghezza; si tengono le strette (lunghezza minima lungo l'impluvio).
4. Invaso = celle sotto la quota di massimo invaso collegate a monte dell'asse;
   scartati i siti che allagano i campi, che aggirano le spalle o che escono
   dalla finestra.
5. Bilancio di un anno medio: afflusso = bacino × pioggia × coefficiente di
   deflusso; evaporazione dallo specchio d'acqua (ET₀ × 1,05 su ~60% della
   superficie piena); volume del rilevato (coronamento 3–4 m, scarpe 3:1 e
   2,5:1). Classifica per acqua utile per m³ di terra, con bonus se l'invaso
   è più alto dei campi (a gravità).
"""
from __future__ import annotations

import math

import numpy as np
import pyproj
from rasterio import features
from rasterio.transform import from_origin

from .macroareas import _simplify_ring
from .river import _priority_flood

_NB8 = [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)]


def _epsg(lon: float, lat: float) -> int:
    return 32600 + int((lon + 180) // 6) + 1 + (0 if lat >= 0 else 100)


def _runoff_c(slope_pct: float) -> float:
    """Coefficiente di deflusso annuo indicativo dalla pendenza media del bacino."""
    if slope_pct < 3:
        return 0.10
    if slope_pct < 8:
        return 0.15
    if slope_pct < 15:
        return 0.22
    return 0.30


_MDAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

# Curve Number (AMC II) per pascolo/savana in condizioni discrete, per gruppo idrologico del terreno
CN2_SOIL = {"sand": 49.0, "loam": 69.0, "clay": 79.0, "rock": 86.0}
def _gq():
    from scipy.stats import gamma
    return gamma.ppf((np.arange(60) + 0.5) / 60.0, 0.7, scale=1.0 / 0.7)


_GQ = _gq()      # piogge giornaliere / media: distribuzione gamma k = 0,7 (pochi temporali forti fanno gran parte della pioggia)


def cn_slope(cn2: float, slope_frac: float) -> float:
    """CN corretto per la pendenza (Sharpley e Williams, 1990): più pendenza, più deflusso."""
    cn3 = cn2 * math.exp(0.00673 * (100.0 - cn2))
    return float(min(98.0, max(30.0, (cn3 - cn2) / 3.0 * (1.0 - 2.0 * math.exp(-13.86 * slope_frac)) + cn2)))


def monthly_runoff_mm(rain_mm: float, cn: float) -> float:
    """Deflusso del mese (mm) col metodo SCS-CN sulle piogge giornaliere: i giorni piovosi e la pioggia
    media di un giorno piovoso vengono dal totale del mese (più pioggia → giorni più intensi), le piogge
    giornaliere hanno distribuzione gamma (k = 0,7), Ia = 0,2·S."""
    if rain_mm <= 0.5:
        return 0.0
    d = 10.0 + rain_mm / 25.0                       # mm in un giorno piovoso, in media
    nd = rain_mm / d
    S = 25400.0 / cn - 254.0
    ia = 0.2 * S
    P = d * _GQ
    q = np.where(P > ia, (P - ia) ** 2 / np.maximum(P - ia + S, 1e-9), 0.0)
    return float(nd * q.mean())


def outside_catchment(client, epsg: int, box: tuple[float, float, float, float], z: np.ndarray, rec: np.ndarray, order: np.ndarray,
                      need: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Superficie drenata che entra da fuori nella finestra letta attorno ai campi: ettari da aggiungere a ogni cella.

    Il rilievo fine copre solo la zona di lavoro: un bacino più grande vi entra tagliato, e afflusso e piena risultano
    sottostimati. Qui si rilegge il rilievo su una finestra larga a maglia più grossa (50 km, poi 160 km se non basta) e
    se ne prende solo l'acqua che attraversa il bordo; da lì in giù vale la rete del rilievo fine, così i due reticoli
    non vanno mai sovrapposti a occhio (in pianura non coincidono).
    box: (minx, miny, maxx, maxy); need: celle che interessano. Rende (ettari da fuori, misura ancora incompleta)."""
    minx, miny, maxx, maxy = box
    hp, wp = z.shape; n = hp * wp; rf = (maxx - minx) / wp
    ext, bad = np.zeros(n), np.zeros(n, bool)
    bad[need] = True                                    # finché non si legge fuori resta «almeno»
    corsa = np.zeros(n)                                 # strada che l'acqua fa ancora dentro la finestra (m), sul rilievo fine
    for i in order.tolist():
        if rec[i] >= 0:
            corsa[i] = corsa[rec[i]] + rf
    cx, cy, span = (minx + maxx) / 2.0, (miny + maxy) / 2.0, max(maxx - minx, maxy - miny)
    for side in (max(50000.0, span * 2.5), max(160000.0, span * 6.0)):
        N = 400; res = side / N; x0, y1 = cx - side / 2.0, cy + side / 2.0
        try:
            try:
                dem = client.fetch_dem([x0, y1 - side, x0 + side, y1], epsg, N, N, dem_instance="COPERNICUS_90")
            except TypeError:
                dem = client.fetch_dem([x0, y1 - side, x0 + side, y1], epsg, N, N)
            dem = np.asarray(dem, dtype="float64")
            if not np.isfinite(dem).any():
                break
        except Exception:  # noqa: BLE001
            break
        rc, oc = _priority_flood(np.where(np.isfinite(dem), dem, np.nanmin(dem)))
        xs = x0 + (np.arange(N) + 0.5) * res; ys = y1 - (np.arange(N) + 0.5) * res
        ins = ((ys[:, None] >= miny) & (ys[:, None] <= maxy) & (xs[None, :] >= minx) & (xs[None, :] <= maxx)).ravel()
        cut = np.zeros((N, N), bool); cut[1, :] = cut[-2, :] = cut[:, 1] = cut[:, -2] = True; cut = cut.ravel()
        a = (~ins).astype(float); dr = ins.astype(float); perso = np.zeros(N * N)   # perso: acqua passata dalla finestra, uscita e forse rientrata
        strada = np.zeros(N * N)                        # la stessa sulla griglia larga
        for i in oc.tolist():
            if ins[i] and rc[i] >= 0:
                strada[i] = strada[rc[i]] + res
        ha = res * res / 1e4; e2, b2 = np.zeros(n), np.zeros(n, bool)
        for i in oc[::-1].tolist():
            j = rc[i]
            if j < 0:
                continue
            if not ins[i] and ins[j]:                   # attraversa il bordo: si consegna alla cella fine più bassa lì accanto
                big = a[i] * ha > 500.0
                r = (maxy - (y1 - (i // N + 0.5) * res)) / rf; c = (x0 + (i % N + 0.5) * res - minx) / rf; k = int(math.ceil((3.0 if big else 1.5) * res / rf))
                r0, r1, c0, c1 = max(1, int(r) - k), min(hp - 1, int(r) + k + 1), max(1, int(c) - k), min(wp - 1, int(c) + k + 1)
                if r0 < r1 and c0 < c1:
                    sub = z[r0:r1, c0:c1]
                    # mai in un fossetto che esce subito, se il corso vero attraversa la zona
                    lunga = corsa.reshape(hp, wp)[r0:r1, c0:c1] >= 0.5 * strada[j]
                    q = int(np.argmin(np.where(lunga, sub, np.inf) if lunga.any() else sub)); f = (r0 + q // sub.shape[1]) * wp + c0 + q % sub.shape[1]
                    e2[f] += a[i] * ha
                    if cut[i] or perso[i] > 0.1 * (a[i] + perso[i]):
                        b2[f] = True
                dr[j] += a[i] + perso[i]
                continue
            if ins[i] and not ins[j]:
                perso[j] += dr[i]; continue
            if ins[i]:
                dr[j] += dr[i]; continue
            a[j] += a[i]
            if cut[i]:
                cut[j] = True
            perso[j] += perso[i]
        for i in order[::-1].tolist():
            j = rec[i]
            if j >= 0 and (e2[i] or b2[i]):
                e2[j] += e2[i]
                if b2[i]:
                    b2[j] = True
        ext = np.maximum(ext, e2); bad = b2
        if not bad[need].any():
            break
    return ext, bad


def simulate_reservoir(vmax: float, amax: float, inflow: list[float], rain: list[float], eto: list[float],
                       draw: list[float] | None, dead: float = 0.1) -> dict:
    """Bilancio mensile dell'invaso, 3 anni partendo vuoto (si tiene il terzo): afflusso dal bacino +
    pioggia sullo specchio − evaporazione (ET₀ × 1,05) − prelievo per irrigare; il di più sfiora."""
    V = 0.0
    out = None
    for yr in range(3):
        st, de, sp, ev, wd = [], 0.0, 0.0, 0.0, 0.0
        ev_m, wd_m, sp_m, rl_m, short_m = [], [], [], [], []
        for m in range(12):
            A = amax * (V / vmax) ** (2.0 / 3.0) if V > 0 else 0.0
            V += inflow[m] + A * (rain[m] - eto[m] * 1.05) / 1000.0
            e = A * eto[m] * 1.05 / 1000.0
            ev += e
            V = max(0.0, V)
            s_ = 0.0
            if V > vmax:
                s_ = V - vmax; sp += s_; V = vmax
            want = (draw or [0.0] * 12)[m]
            w = min(want, max(0.0, V - dead * vmax))
            V -= w; wd += w
            st.append(V)
            ev_m.append(e); wd_m.append(w); sp_m.append(s_); rl_m.append(A * rain[m] / 1000.0); short_m.append(want - w)
        # mese per mese (terzo anno): evaporazione, prelievo, sfioro, pioggia sullo specchio, acqua mancante
        out = {"store": st, "spill": sp, "evap": ev, "delivered": wd,
               "evap_m": ev_m, "draw_m": wd_m, "spill_m": sp_m, "rain_lake_m": rl_m, "short_m": short_m}
    return out


def service_need(climate: dict | None, kc: float, weeks: int, eff: float, ha: float,
                 start_month: int | None = None, rain_eff: float = 0.75) -> dict:
    """Acqua da avere in invaso per irrigare `ha` ettari per `weeks` settimane.
    Giorno per giorno: (ET₀ × Kc − pioggia utile) / efficienza dell'impianto, dai normali
    mensili. Senza mese d'inizio prende le settimane consecutive più asciutte dell'anno."""
    eto = list((climate or {}).get("eto_month_mm") or [])
    rain = list((climate or {}).get("rain_month_mm") or [])
    if len(eto) != 12:
        eto = [140.0] * 12
    if len(rain) != 12:
        rain = [30.0] * 12
    day = []
    for m in range(12):
        dd = max(0.0, (eto[m] * kc - rain_eff * rain[m]) / _MDAYS[m]) / max(0.3, eff)
        day += [dd] * _MDAYS[m]
    n = max(1, min(52, int(weeks))) * 7
    ext = day + day
    if start_month and 1 <= int(start_month) <= 12:
        st = sum(_MDAYS[:int(start_month) - 1])
    else:
        cs = np.concatenate([[0.0], np.cumsum(ext)])
        st = int(np.argmax(cs[n:n + 365] - cs[0:365]))
    win = ext[st:st + n]
    mm = float(sum(win))
    first = st % 365
    m0 = next(m for m in range(12) if first < sum(_MDAYS[:m + 1]))
    last = (st + n - 1) % 365
    m1 = next(m for m in range(12) if last < sum(_MDAYS[:m + 1]))
    eto_win = 0.0
    month_mm = [0.0] * 12
    for k in range(st, st + n):
        dd = k % 365
        m = next(m for m in range(12) if dd < sum(_MDAYS[:m + 1]))
        eto_win += eto[m] / _MDAYS[m]
        month_mm[m] += ext[k]
    return {"m3": round(mm * 10.0 * ha, -1), "mm": round(mm, 1), "ha": round(ha, 2), "weeks": int(n // 7),
            "kc": kc, "eff": eff, "month_from": m0 + 1, "month_to": m1 + 1,
            "peak_mm_day": round(max(win), 2), "eto_window_mm": round(eto_win, 1),
            "month_m3": [round(x * 10.0 * ha) for x in month_mm]}


def find_dam_sites(client, fields: list[dict], radius_m: float = 3000.0, max_h: float = 10.0,
                   max_len_m: float = 400.0, min_catch_ha: float = 25.0, max_catch_km2: float = 30.0,
                   runoff_c: float | None = None, n_sites: int = 6, need_m3_ha: float = 6000.0,
                   climate: dict | None = None, need: dict | None = None, soil: str = "loam", inside: bool = True, placement: str | None = None,
                   at: tuple[float, float] | None = None, snap: bool = True,
                   axis: list[list[float]] | None = None, flood: bool = False) -> dict:
    """Con `at` (lon, lat) valuta solo la diga nel punto segnato dall'utente: impluvio più vicino
    (entro ~250 m), tutte le altezze, e consiglia la più bassa che copre il fabbisogno."""
    from scipy.ndimage import distance_transform_edt, gaussian_filter, label, map_coordinates
    if axis and len(axis) >= 2:
        at = ((axis[0][0] + axis[-1][0]) / 2.0, (axis[0][1] + axis[-1][1]) / 2.0)
    if at:
        max_len_m = max(max_len_m, 1500.0)

    pts = [p for g in fields for ring in g["coordinates"][:1] for p in ring]
    if not pts:
        raise ValueError("Nessun campo")
    lon0 = sum(p[0] for p in pts) / len(pts)
    lat0 = sum(p[1] for p in pts) / len(pts)
    epsg = _epsg(lon0, lat0)
    to_utm = pyproj.Transformer.from_crs(4326, epsg, always_xy=True)
    to_wgs = pyproj.Transformer.from_crs(epsg, 4326, always_xy=True)
    uxy = [to_utm.transform(p[0], p[1]) for p in pts]
    fminx, fmaxx = min(x for x, _ in uxy), max(x for x, _ in uxy)
    fminy, fmaxy = min(y for _, y in uxy), max(y for _, y in uxy)
    if at:
        ax, ay = to_utm.transform(at[0], at[1])
        fminx, fmaxx, fminy, fmaxy = min(fminx, ax - 500), max(fmaxx, ax + 500), min(fminy, ay - 500), max(fmaxy, ay + 500)
    margin = max(1500.0, radius_m * 0.6)
    minx, maxx = fminx - radius_m - margin, fmaxx + radius_m + margin
    miny, maxy = fminy - radius_m - margin, fmaxy + radius_m + margin
    span = max(maxx - minx, maxy - miny)
    res = max(20.0, span / 420.0)
    wp = int(math.ceil((maxx - minx) / res)); hp = int(math.ceil((maxy - miny) / res))
    maxx = minx + wp * res; miny = maxy - hp * res
    inst = "COPERNICUS_30" if res < 60 else "COPERNICUS_90"
    try:
        dem = client.fetch_dem([minx, miny, maxx, maxy], epsg, wp, hp, dem_instance=inst)
    except TypeError:
        dem = client.fetch_dem([minx, miny, maxx, maxy], epsg, wp, hp)
    dem = np.asarray(dem, dtype="float64")
    if not np.isfinite(dem).any():
        raise RuntimeError("DEM non disponibile")
    dem = np.where(np.isfinite(dem), dem, np.nanmin(dem))
    z = gaussian_filter(dem, 0.8)            # toglie il rumore del modello di superficie
    cellA = res * res

    # maschera dei campi e distanza dai campi
    tr = from_origin(minx, maxy, res, res)
    fshapes = []
    for g in fields:
        rings = [[to_utm.transform(x, y) for x, y, *_ in r] for r in g["coordinates"]]
        fshapes.append(({"type": "Polygon", "coordinates": rings}, 1))
    fmask = features.rasterize(fshapes, out_shape=(hp, wp), transform=tr, fill=0, dtype="uint8").astype(bool)
    if not fmask.any():
        raise RuntimeError("Campi troppo piccoli per il DEM")
    fdist = distance_transform_edt(~fmask) * res
    f_mean = float(z[fmask].mean()); f_max = float(z[fmask].max()); f_min = float(z[fmask].min())

    # deflusso e bacini
    rec, order = _priority_flood(z)
    n = hp * wp
    acc = np.ones(n)
    gy, gx = np.gradient(z, res)
    slope = np.hypot(gx, gy).ravel() * 100.0
    sacc = slope.copy()
    edge = np.zeros((hp, wp), bool)
    edge[1, :] = edge[-2, :] = edge[:, 1] = edge[:, -2] = True
    edge = edge.ravel()
    up = np.full(n, -1, np.int64); upacc = np.zeros(n)
    for i in order[::-1].tolist():
        j = rec[i]
        if j >= 0:
            acc[j] += acc[i]; sacc[j] += sacc[i]
            if edge[i]:
                edge[j] = True
            if acc[i] > upacc[j]:
                upacc[j] = acc[i]; up[j] = i
    # bacini che escono dalla finestra: si aggiunge l'acqua che arriva da fuori, prima di scegliere impluvi e siti
    acc0 = acc; loc_ha = acc * cellA / 10000.0; bad = np.zeros(n, bool)
    zona = (fdist <= radius_m).ravel()
    if at:
        ra_, ca_ = int((maxy - ay) / res), int((ax - minx) / res); k_ = int((400.0 + (math.hypot(*(np.subtract(to_utm.transform(*axis[0][:2]), to_utm.transform(*axis[-1][:2])))) / 2 if axis and len(axis) >= 2 else 0.0)) / res) + 1
        zona = np.zeros((hp, wp), bool); zona[max(0, ra_ - k_):ra_ + k_ + 1, max(0, ca_ - k_):ca_ + k_ + 1] = True; zona = zona.ravel()
    need_i = np.where(edge & zona & ((loc_ha >= min_catch_ha) | bool(at)))[0]
    if need_i.size:
        ext, bad = outside_catchment(client, epsg, (minx, miny, maxx, maxy), z, rec, order, need_i)
        if ext.any():
            acc = acc0 + ext * 1e4 / cellA
            up[:] = -1; upacc[:] = 0.0                  # il ramo principale a monte è quello che porta più acqua, anche da fuori
            for i in order[::-1].tolist():
                j = rec[i]
                if j >= 0 and acc[i] > upacc[j]:
                    upacc[j] = acc[i]; up[j] = i
    catch_ha = acc * cellA / 10000.0
    stream = (catch_ha >= min_catch_ha)

    # celle d'impluvio candidate: entro il raggio dai campi, non dentro i campi
    # con inside le dighe si cercano anche dentro i campi (l'invaso ne occupa una parte, che pesa nella classifica)
    # placement: "in" = diga e invaso dentro i campi, "out" = fuori dai campi (non li allaga), "both" = dove conviene
    placement = placement or ("both" if inside else "out")
    inside = placement != "out"
    if placement == "in":
        near = fmask.ravel().copy()
    elif placement == "out":
        near = (fdist <= radius_m).ravel() & ~fmask.ravel()
    else:
        near = (fdist <= radius_m).ravel()
    f_tot_ha = float(fmask.sum() * cellA / 1e4)
    cand = np.where(stream & near & (catch_ha <= max_catch_km2 * 100.0) & (rec >= 0) & (up >= 0))[0]
    at_info = None
    if at:
        ra = int((maxy - ay) / res); ca = int((ax - minx) / res)
        k = max(2, int(250 / res))
        best_i, best_a = -1, 0.0
        for rr_ in range(max(1, ra - k), min(hp - 1, ra + k + 1)):
            for cc_ in range(max(1, ca - k), min(wp - 1, ca + k + 1)):
                if (rr_ - ra) ** 2 + (cc_ - ca) ** 2 > k * k:
                    continue
                ii = rr_ * wp + cc_
                if rec[ii] >= 0 and up[ii] >= 0 and acc[ii] > best_a:
                    best_a, best_i = float(acc[ii]), ii
        if not snap:                                   # posizione forzata: la cella del punto
            ii = ra * wp + ca
            best_i = ii if 0 <= ra < hp and 0 <= ca < wp and rec[ii] >= 0 else -1
        axis_g = None; axis_len = None
        if axis and len(axis) >= 2:
            # asse disegnato: la diga sta esattamente lì; il fondo è il punto più basso lungo l'asse
            (xa, ya), (xb, yb) = to_utm.transform(axis[0][0], axis[0][1]), to_utm.transform(axis[-1][0], axis[-1][1])
            ra_, ca_ = (maxy - ya) / res - 0.5, (xa - minx) / res - 0.5
            rb_, cb_ = (maxy - yb) / res - 0.5, (xb - minx) / res - 0.5
            nn = max(2, int(math.hypot(rb_ - ra_, cb_ - ca_) / 0.3))
            tt = np.linspace(0, 1, nn + 1)
            rr0 = ra_ + (rb_ - ra_) * tt; cc0 = ca_ + (cb_ - ca_) * tt
            okk = (rr0 >= 0) & (rr0 <= hp - 1) & (cc0 >= 0) & (cc0 <= wp - 1)
            zz0 = map_coordinates(z, [np.clip(rr0, 0, hp - 1), np.clip(cc0, 0, wp - 1)], order=1)
            zz0[~okk] = 1e9
            # l'impluvio è la cella dell'asse (o accanto) che drena di più
            best_i, best_a, kmin = -1, -1.0, int(np.argmin(zz0))
            for kk in range(len(rr0)):
                if not okk[kk]:
                    continue
                for dr in (-1, 0, 1):
                    for dc in (-1, 0, 1):
                        ri, ci = int(round(rr0[kk])) + dr, int(round(cc0[kk])) + dc
                        if 0 <= ri < hp and 0 <= ci < wp and rec[ri * wp + ci] >= 0 and acc[ri * wp + ci] > best_a:
                            best_a, best_i, kmin = float(acc[ri * wp + ci]), ri * wp + ci, kk
            axis_g = (rr0, cc0, kmin)
            axis_len = math.hypot(xb - xa, yb - ya)
        cand = np.array([best_i] if best_i >= 0 else [], dtype=np.int64)
        at_info = {"forced": (not snap) or bool(axis), "axis": bool(axis), "axis_len_m": round(axis_len) if axis_len else None, "snap_m": round(math.hypot((best_i // wp - ra), (best_i % wp - ca)) * res) if best_i >= 0 else None,
                   "catch_ha": round(float(catch_ha[best_i]), 1) if best_i >= 0 else 0.0}

    def walk(i, k, nxt):
        for _ in range(k):
            j = nxt[i]
            if j < 0:
                break
            i = j
        return i

    heights = sorted({float(h) for h in range(2, int(max_h) + 1)} | {float(max_h)})
    nstep = int(max_len_m / (res * 0.3)) + 2
    sgrid = np.arange(1, nstep + 1) * 0.3              # in celle
    # profili trasversali e lunghezze per ogni candidato e altezza
    prof = {}
    L = {h: {} for h in heights}
    for i in cand.tolist():
        r, c = divmod(i, wp)
        dn = walk(i, 3, rec); upi = walk(i, 3, up)
        r1, c1 = divmod(upi, wp); r2, c2 = divmod(dn, wp)
        vx, vy = (c2 - c1), -(r2 - r1)                # verso valle (x est, y nord)
        nv = math.hypot(vx, vy)
        if nv == 0:
            continue
        px, py = -vy / nv, vx / nv                      # perpendicolare
        sides = []
        if at and axis_g is not None:
            # spalle lungo l'asse disegnato, dal punto più basso verso i due estremi (oltre l'estremo: niente spalla)
            rr0, cc0, kmin = axis_g
            for seg in (slice(kmin, None), slice(kmin, None, -1) if kmin > 0 else slice(0, 1)):
                rs_, cs_ = rr0[seg], cc0[seg]
                dd_ = np.concatenate([[0.0], np.cumsum(np.hypot(np.diff(rs_), np.diff(cs_)))])
                rr = np.interp(sgrid, dd_, rs_, right=np.nan); cc = np.interp(sgrid, dd_, cs_, right=np.nan)
                ok = np.isfinite(rr)
                zz = map_coordinates(z, [np.clip(np.nan_to_num(rr), 0, hp - 1), np.clip(np.nan_to_num(cc), 0, wp - 1)], order=1)
                zz[~ok] = -1e9
                rr = np.where(ok, rr, rr0[-1]); cc = np.where(ok, cc, cc0[-1])
                sides.append((rr, cc, zz))
            z0 = float(np.min(map_coordinates(z, [rr0, cc0], order=1)))
            prof[i] = (z0, sides)
            for h in heights:
                crest = z0 + h + (1.0 if h <= 6 else 1.5)
                tot = 0.0; fine = True
                for (_rr, _cc, zz) in sides:
                    hit = np.nonzero(zz >= crest)[0]
                    if not hit.size:
                        fine = False; break
                    tot += sgrid[hit[0]] * res
                if fine:
                    L[h][i] = tot
            continue
        for sg in (1.0, -1.0):
            cc = c + sg * px * sgrid; rr = r - sg * py * sgrid
            ok = (cc >= 0) & (cc <= wp - 1) & (rr >= 0) & (rr <= hp - 1)
            zz = map_coordinates(z, [np.clip(rr, 0, hp - 1), np.clip(cc, 0, wp - 1)], order=1)
            zz[~ok] = -1e9
            sides.append((rr, cc, zz))
        z0 = float(z[r, c])
        prof[i] = (z0, sides)
        for h in heights:
            crest = z0 + h + (1.0 if h <= 6 else 1.5)
            tot = 0.0; fine = True
            for (_rr, _cc, zz) in sides:
                hit = np.nonzero(zz >= crest)[0]
                if not hit.size:
                    fine = False; break
                tot += sgrid[hit[0]] * res
            if fine and tot <= max_len_m:
                L[h][i] = tot

    # strette: lunghezza minima rispetto a 2 celle a monte e a valle
    evals = []
    for h in heights:
        Lh = L[h]
        for i, li in Lh.items():
            nb = []
            a = i; b = i
            for _ in range(2):
                a = rec[a] if a >= 0 else -1
                b = up[b] if b >= 0 else -1
                if a >= 0 and a in Lh:
                    nb.append(Lh[a])
                if b >= 0 and b in Lh:
                    nb.append(Lh[b])
            if at or all(li <= x for x in nb):
                evals.append((h, i))

    # clima del sito
    rain_m = [float(x) for x in ((climate or {}).get("rain_month_mm") or [])]
    if len(rain_m) != 12:
        rain_m = [50.0] * 12
    eto_m = [float(x) for x in ((climate or {}).get("eto_month_mm") or [])]
    if len(eto_m) != 12:
        eto_m = [float((climate or {}).get("eto_year_mm") or 1600.0) / 12.0] * 12
    rain_y = float(sum(rain_m)); eto_y = float(sum(eto_m))
    cn2 = CN2_SOIL.get(soil, CN2_SOIL["loam"])
    runoff_cache: dict = {}
    draw = [float(x) for x in need["month_m3"]] if need and len(need.get("month_m3") or []) == 12 else None

    W = 90                                             # semi-finestra dell'invaso (celle)
    zf = z.ravel()
    found = []
    for h, i in evals:
        r, c = divmod(i, wp)
        z0, sides = prof[i]
        fb = 1.0 if h <= 6 else 1.5
        fsl = z0 + h; crest = fsl + fb
        r0, r1_ = max(0, r - W), min(hp, r + W + 1)
        c0, c1_ = max(0, c - W), min(wp, c + W + 1)
        sub = z[r0:r1_, c0:c1_] < fsl
        bar = np.zeros_like(sub)
        ends = []
        fill = 0.0
        foot = 0.0                                     # impronta del rilevato a terra (m²): scotico e taglione
        for (rr, cc, zz) in sides:
            k = int(np.nonzero(zz >= crest)[0][0])
            ends.append((rr[k], cc[k]))
            hh = np.clip(crest - zz[:k + 1], 0, None)
            b = 3.0 if h < 6 else 4.0
            # sezione trapezia: coronamento b, scarpa di monte 1:3 e di valle 1:2,5 → area b·h + 2,75·h²
            fill += float(np.sum(b * hh + 2.75 * hh * hh) * 0.3 * res)
            foot += float(np.sum((b + 5.5 * hh) * (hh > 0)) * 0.3 * res)
            ri = np.round(rr[:k + 1]).astype(int) - r0; ci = np.round(cc[:k + 1]).astype(int) - c0
            okk = (ri >= 0) & (ri < sub.shape[0]) & (ci >= 0) & (ci < sub.shape[1])
            bar[ri[okk], ci[okk]] = True
        bar[r - r0, c - c0] = True
        sub &= ~bar
        lab, _nl = label(sub)
        su = walk(i, 2, up)
        if su == i:                                     # nessun donatore: la cella vicina più alta fuori dall'asse
            nbs = [(rr2 * wp + cc2) for rr2 in (r - 2, r, r + 2) for cc2 in (c - 2, c, c + 2) if 0 <= rr2 < hp and 0 <= cc2 < wp and (rr2, cc2) != (r, c)]
            nbs = [q for q in nbs if not bar[q // wp - r0, q % wp - c0]] if nbs else []
            su = max(nbs, key=lambda q: acc[q]) if nbs else i
        if at:                                          # l'impluvio può cadere appena a valle dell'asse: si risale finché si esce dalla diga
            for k in range(3, 9):
                ra_, ca_ = su // wp - r0, su % wp - c0
                if not (0 <= ra_ < bar.shape[0] and 0 <= ca_ < bar.shape[1]) or not bar[ra_, ca_]:
                    break
                su = walk(i, k, up)
        rs, cs = divmod(su, wp)
        rs -= r0; cs -= c0
        if not (0 <= rs < sub.shape[0] and 0 <= cs < sub.shape[1]) or lab[rs, cs] == 0:
            continue
        k = lab[rs, cs]
        comp = lab == k
        dn = walk(i, 2, rec); rd, cd = divmod(dn, wp)
        rd -= r0; cd -= c0
        if 0 <= rd < sub.shape[0] and 0 <= cd < sub.shape[1] and lab[rd, cd] == k:
            continue                                   # l'acqua aggira le spalle
        if comp[0, :].any() or comp[-1, :].any() or comp[:, 0].any() or comp[:, -1].any():
            continue                                   # invaso troppo esteso per la finestra
        fl_ha = float((comp & fmask[r0:r1_, c0:c1_]).sum() * cellA / 1e4)
        floods = fl_ha > 0
        if floods and not at and not inside:
            continue                                   # allagherebbe i campi
        depth = fsl - z[r0:r1_, c0:c1_][comp]
        vol = float(depth.sum() * cellA)
        area = float(comp.sum() * cellA)
        if vol < 2000:
            continue
        cha = float(catch_ha[i])
        sl = float(sacc[i] / acc0[i])
        if runoff_c:
            cn = None
            q_m = [float(runoff_c) * r for r in rain_m]
        else:
            cn = cn_slope(cn2, sl / 100.0)
            q_m = [runoff_cache.setdefault((round(cn, 1), mi), monthly_runoff_mm(rain_m[mi], round(cn, 1))) for mi in range(12)]
        inflow_m = [cha * 10.0 * q for q in q_m]      # m³ al mese (1 mm su 1 ha = 10 m³)
        inflow = float(sum(inflow_m))
        C = (sum(q_m) / rain_y) if rain_y > 0 else 0.0
        sim = simulate_reservoir(vol, area, inflow_m, rain_m, eto_m, draw)
        evap = sim["evap"]
        if draw:
            net = sim["delivered"]
        else:                                          # senza prelievi: acqua utile al massimo invaso dell'anno
            net = max(0.0, max(sim["store"]) - 0.1 * vol)
        ratio = net / max(fill, 1.0)
        dz = z0 - f_max
        grav = "all" if z0 - 2.0 >= f_max else ("part" if z0 - 2.0 > f_min else "no")
        dist = float(fdist[r, c])
        pen = 1.0 / (1.0 + 5.0 * fl_ha / max(f_tot_ha, 1.0))     # campi occupati dall'invaso
        score = pen * ratio * (1.35 if grav == "all" else 1.15 if grav == "part" else 1.0) / (1.0 + dist / 4000.0)
        gi = (np.nonzero(comp)[0] + r0) * wp + (np.nonzero(comp)[1] + c0)
        found.append(dict(i=i, h=h, fsl=fsl, crest=crest, z0=z0, len=L[h][i], fill=fill, foot=foot, vol=vol, area=area,
                          catch=cha, trunc=bool(bad[i]), slope=sl, c=C, cn=cn, inflow=inflow, inflow_m=inflow_m, sim=sim, evap=evap, net=net,
                          ratio=ratio, dz=dz, grav=grav, dist=dist, score=score, cells=gi, ends=ends, floods=floods, fl_ha=fl_ha, pen=pen))

    found_all = list(found)
    if need and need.get("m3", 0) > 0 and not at:
        # per ogni sito l'altezza più bassa che copre il fabbisogno; se nessuna basta, quella che ne copre di più
        req = float(need["m3"])
        by: dict = {}
        for d in found:
            d["cover"] = d["net"] / req
            by.setdefault(d["i"], []).append(d)
        found = []
        for opts in by.values():
            ok = [d for d in opts if d["cover"] >= 1.0]
            found.append(min(ok, key=lambda d: d["h"]) if ok else max(opts, key=lambda d: d["cover"]))
        for d in found:
            g = 1.35 if d["grav"] == "all" else 1.15 if d["grav"] == "part" else 1.0
            # chi copre il fabbisogno viene prima, poi meno terra da muovere; gli altri per copertura
            d["score"] = (1e6 + d["pen"] * g * req / max(d["fill"], 1.0) / (1.0 + d["dist"] / 4000.0)) if d["cover"] >= 1.0 \
                else d["pen"] * d["cover"] * g * 1000.0 / (1.0 + d["dist"] / 4000.0)
    options = []
    if at:
        allf = sorted(found_all, key=lambda d: d["h"])
        req = float(need["m3"]) if need and need.get("m3") else 0.0
        for d in allf:
            options.append({"h_m": d["h"], "len_m": round(d["len"]), "vol_m3": round(d["vol"], -2), "area_ha": round(d["area"] / 1e4, 2),
                            "fill_m3": round(d["fill"], -1), "net_m3": round(d["net"], -2), "evap_m3": round(d["evap"], -2),
                            "inflow_m3": round(d["inflow"], -2), "spill_m3": round(d["sim"]["spill"], -2),
                            "max_fill_pct": round(min(100.0, max(d["sim"]["store"]) / max(d["vol"], 1.0) * 100.0), 1),
                            "cover_pct": round(min(999.0, d["net"] / req * 100.0)) if req else None, "floods_fields": d["floods"]})
        ok = [d for d in allf if not d["floods"]] or (allf if flood else [])
        pick = None
        if ok:
            if req:
                cov = [d for d in ok if d["net"] >= req]
                pick = min(cov, key=lambda d: d["h"]) if cov else max(ok, key=lambda d: (round(d["net"] / req, 2), -d["h"]))
            else:
                pick = max(ok, key=lambda d: d["ratio"])
        found = [pick] if pick else []
    found.sort(key=lambda d: -d["score"])
    taken: list[dict] = []
    used = np.zeros(n, bool)
    for d in found:
        if not at and (d["net"] < 3000 or d["ratio"] < 0.5):
            continue
        if used[d["cells"]].any():
            continue
        r, c = divmod(d["i"], wp)
        if any(math.hypot(r - t["rc"][0], c - t["rc"][1]) * res < 250 for t in taken):
            continue
        d["rc"] = (r, c)
        used[d["cells"]] = True
        taken.append(d)
        if len(taken) >= n_sites:
            break

    def ll(rr, cc):
        x = minx + (cc + 0.5) * res; y = maxy - (rr + 0.5) * res
        lo, la = to_wgs.transform(x, y)
        return [round(lo, 6), round(la, 6)]

    by_i: dict = {}
    for x in found_all:
        by_i.setdefault(x["i"], []).append(x)

    def ring_of(cells, tol):
        """Contorno del lago (lon/lat, semplificato) dalle sue celle."""
        mm = np.zeros(n, np.uint8); mm[cells] = 1
        mm = mm.reshape(hp, wp)
        best, out = 0, None
        for g, _v in features.shapes(mm, mask=mm.astype(bool), transform=tr):
            ring = [(float(x), float(y)) for x, y in g["coordinates"][0]]
            if len(ring) > best:
                best = len(ring)
                t_ = tol
                rs = _simplify_ring(ring, t_)
                while len(rs) > 150 and t_ < res * 20:      # contorni leggeri: si salvano nel progetto
                    t_ *= 1.6; rs = _simplify_ring(ring, t_)
                out = [[round(a, 5), round(b, 5)] for a, b in (to_wgs.transform(x, y) for x, y in rs)]
        if out and out[0] != out[-1]:
            out.append(out[0])
        return out if out and len(out) >= 4 else None

    def curve_of(d):
        """Tutte le altezze valutate per questo sito: volumi d'acqua, terra da muovere, bilancio mensile."""
        out = []
        for x in sorted(by_i.get(d["i"], []), key=lambda q: q["h"]):
            sm = x["sim"]
            out.append({"h_m": round(x["h"], 1), "z_fsl": round(x["fsl"], 1), "z_crest": round(x["crest"], 1), "len_m": round(x["len"]),
                        "fill_m3": round(x["fill"], -1), "foot_m2": round(x["foot"], -1), "vol_m3": round(x["vol"], -2), "area_ha": round(x["area"] / 1e4, 2),
                        "net_m3": round(x["net"], -2), "evap_m3": round(x["evap"], -2), "spill_m3": round(sm["spill"], -2),
                        "floods_fields": bool(x["floods"]), "flooded_field_ha": round(x["fl_ha"], 1),
                        "store_m3": [round(v, -1) for v in sm["store"]], "evap_m": [round(v, -1) for v in sm["evap_m"]],
                        "draw_m": [round(v, -1) for v in sm["draw_m"]], "spill_m": [round(v, -1) for v in sm["spill_m"]],
                        "rain_lake_m": [round(v, -1) for v in sm["rain_lake_m"]], "short_m": [round(v, -1) for v in sm["short_m"]],
                        # contorno del lago e asse della diga a questa altezza: per allargare o restringere l'invaso sulla mappa
                        "lake": ring_of(x["cells"], res * 1.2),
                        "axis": [ll(*x["ends"][0]), ll(*x["ends"][1])]})
        return out

    def profile_of(d):
        """Terreno lungo l'asse della diga (m dalla spalla sinistra, quota): per disegnare la sezione."""
        z0, sides = prof[d["i"]]
        top = max([x["crest"] for x in by_i.get(d["i"], [])] + [d["crest"]]) + 2.0
        segs = []
        for (_rr, _cc, zz) in sides:
            hit = np.nonzero(zz >= top)[0]
            k = int(hit[0]) if hit.size else int(np.sum(zz > -1e8)) - 1
            k = max(0, min(k, len(zz) - 1))
            segs.append([(float(sgrid[j] * res), float(zz[j])) for j in range(0, k + 1)])
        if len(segs) < 2:
            return None
        a, b = segs[0], segs[1]
        L0 = a[-1][0] if a else 0.0
        pts = [(L0 - dd, zz) for dd, zz in reversed(a)] + [(L0, z0)] + [(L0 + dd, zz) for dd, zz in b]
        step = max(1, len(pts) // 120)
        pts = pts[::step] + ([pts[-1]] if (len(pts) - 1) % step else [])
        return [[round(x, 1), round(y, 2)] for x, y in pts]

    sites = []
    for k, d in enumerate(taken):
        r, c = d["rc"]
        m = np.zeros(n, np.uint8); m[d["cells"]] = 1
        m = m.reshape(hp, wp)
        ring_ll = None
        best = 0
        for g, _v in features.shapes(m, mask=m.astype(bool), transform=tr):
            ring = [(float(x), float(y)) for x, y in g["coordinates"][0]]
            if len(ring) > best:
                best = len(ring)
                ring = _simplify_ring(ring, res * 0.8)
                ring_ll = [[round(a, 6), round(b, 6)] for a, b in (to_wgs.transform(x, y) for x, y in ring)]
        if not ring_ll or len(ring_ll) < 4:
            continue
        if ring_ll[0] != ring_ll[-1]:
            ring_ll.append(ring_ll[0])
        (ra, ca), (rb, cb) = d["ends"]
        sites.append({
            "id": k + 1,
            "dam": ll(r, c),
            "axis": {"type": "LineString", "coordinates": [ll(ra, ca), ll(rb, cb)]},
            "lake": {"type": "Polygon", "coordinates": [ring_ll]},
            "h_m": round(d["h"], 1), "freeboard_m": round(d["crest"] - d["fsl"], 1),
            "z_bed": round(d["z0"], 1), "z_fsl": round(d["fsl"], 1), "z_crest": round(d["crest"], 1),
            "len_m": round(d["len"]), "fill_m3": round(d["fill"], -1),
            "vol_m3": round(d["vol"], -2), "area_ha": round(d["area"] / 10000.0, 2),
            "depth_mean_m": round(d["vol"] / max(d["area"], 1.0), 1),
            "catch_ha": round(d["catch"], 1), "catch_truncated": d["trunc"], "slope_pct": round(d["slope"], 1),
            "runoff_c": round(d["c"], 2), "inflow_m3": round(d["inflow"], -2), "evap_m3": round(d["evap"], -2),
            "fills": max(d["sim"]["store"]) >= 0.98 * d["vol"] or d["sim"]["spill"] > 0, "net_m3": round(d["net"], -2), "ratio": round(d["ratio"], 1),
            "cn": round(d["cn"], 1) if d["cn"] else None, "inflow_month_m3": [round(x, -1) for x in d["inflow_m"]],
            "fill_month_pct": [round(min(100.0, x / max(d["vol"], 1.0) * 100.0), 1) for x in d["sim"]["store"]],
            "spill_m3": round(d["sim"]["spill"], -2), "max_fill_pct": round(min(100.0, max(d["sim"]["store"]) / max(d["vol"], 1.0) * 100.0), 1),
            "irrigable_ha": round(d["net"] / max(need["m3"] / max(need["ha"], 0.01), 1.0), 1) if need and need.get("m3") else round(d["net"] / max(need_m3_ha, 1.0), 1),
            "cover_pct": round(min(999.0, d["net"] / need["m3"] * 100.0)) if need and need.get("m3") else None,
            "gravity": d["grav"], "dz_fields_m": round(d["dz"], 1), "dist_m": round(d["dist"]), "floods_fields": bool(d.get("floods")), "flooded_field_ha": round(d.get("fl_ha", 0.0), 1),
            "foot_m2": round(d["foot"], -1), "curve": curve_of(d), "profile": profile_of(d),
        })

    # dighe in cascata sulla stessa valle: per ogni diga, la prima diga a valle che la sua acqua raggiunge
    # (seguendo la linea di deflusso fino al lago o all'asse di un'altra). Serve alla simulazione complessiva:
    # il bacino a valle non va contato due volte e l'acqua che sfiora a monte arriva a valle.
    built = {k + 1: d for k, d in enumerate(taken) if any(x["id"] == k + 1 for x in sites)}
    lake_of = {sid: set(int(c) for c in np.asarray(d["cells"]).ravel().tolist()) | {int(d["i"])} for sid, d in built.items()}
    for x in sites:
        d = built[x["id"]]
        a, steps, down = int(d["i"]), 0, None
        own = lake_of[x["id"]]
        while a >= 0 and steps < 20000 and down is None:
            a = int(rec[a]); steps += 1
            if a < 0 or a in own:
                continue
            for sid, cells in lake_of.items():
                if sid != x["id"] and a in cells:
                    down = sid; break
        x["down_id"] = down
    # impluvi per la mappa: tracciati dalle teste verso valle (solo vicino ai campi)
    show = stream & ((fdist <= radius_m + margin * 0.5).ravel())
    has_up = np.zeros(n, bool)
    src = np.nonzero(show)[0]
    tgt = rec[src]
    okt = tgt >= 0
    has_up[tgt[okt][show[tgt[okt]]]] = True
    seen = np.zeros(n, bool)
    lines = []
    for h0 in np.nonzero(show & ~has_up)[0].tolist():
        path = [h0]; i = h0; seen[i] = True
        while True:
            j = rec[i]
            if j < 0 or not show[j]:
                break
            path.append(j)
            if seen[j]:
                break
            seen[j] = True; i = j
        if len(path) < 3:
            continue
        coords = [ll(*divmod(p, wp)) for p in path[::2]] + ([ll(*divmod(path[-1], wp))] if len(path) % 2 == 0 else [])
        lines.append({"type": "Feature", "properties": {"catch_ha": round(float(catch_ha[path[-1]]), 0)},
                      "geometry": {"type": "LineString", "coordinates": coords}})

    return {
        # nessun sito perché i bacini, misurati per intero, superano il massimo scelto
        "over_max": bool(not sites and not at and np.any(stream & near & (catch_ha > max_catch_km2 * 100.0))),
        "sites": sites, "options": options, "at": at_info,
        "streams": {"type": "FeatureCollection", "features": lines},
        "res_m": round(res, 1), "candidates": int(len(evals)), "evaluated": int(len(found)),
        "rain_year_mm": round(rain_y), "eto_year_mm": round(eto_y), "soil": soil, "cn2": cn2,
        "rain_m": [round(x, 1) for x in rain_m], "eto_m": [round(x, 1) for x in eto_m],
        "fields_z_mean": round(f_mean, 1), "fields_z_min": round(f_min, 1), "fields_z_max": round(f_max, 1),
        "need": need,
        "params": {"radius_m": radius_m, "max_h": max_h, "max_len_m": max_len_m, "min_catch_ha": min_catch_ha,
                   "max_catch_km2": max_catch_km2, "runoff_c": runoff_c, "need_m3_ha": need_m3_ha},
    }


def assess_pond(client, ring: list[list[float]], fields: list[dict], climate: dict | None = None, need: dict | None = None,
                soil: str = "loam", runoff_c: float | None = None, slope_in: float = 2.5, max_depth: float = 8.0) -> dict:
    """Invaso disegnato dall'utente (vasca scavata e arginata sul confine): per ogni profondità utile
    volume con le scarpe interne, evaporazione, afflusso dal proprio bacino (dal DEM) e bilancio mensile;
    consiglia la profondità più bassa che copre il fabbisogno e, se la pioggia del bacino non basta,
    quanta acqua pompare dalla fonte nei mesi umidi."""
    from rasterio import features as rfeat
    from scipy.ndimage import gaussian_filter
    lon0 = sum(p[0] for p in ring) / len(ring); lat0 = sum(p[1] for p in ring) / len(ring)
    epsg = _epsg(lon0, lat0)
    to_utm = pyproj.Transformer.from_crs(4326, epsg, always_xy=True)
    pu = [to_utm.transform(x, y) for x, y, *_ in ring]
    if pu[0] != pu[-1]:
        pu.append(pu[0])
    A = 0.0; P = 0.0
    for (x1, y1), (x2, y2) in zip(pu[:-1], pu[1:]):
        A += x1 * y2 - x2 * y1; P += math.hypot(x2 - x1, y2 - y1)
    A = abs(A) / 2.0
    if A < 200:
        raise ValueError("Invaso troppo piccolo")
    # DEM attorno all'invaso, abbastanza largo per il suo bacino
    xs = [x for x, _ in pu]; ys = [y for _, y in pu]
    mg = 3000.0
    minx, maxx, miny, maxy = min(xs) - mg, max(xs) + mg, min(ys) - mg, max(ys) + mg
    res = max(15.0, max(maxx - minx, maxy - miny) / 360.0)
    wp = int(math.ceil((maxx - minx) / res)); hp = int(math.ceil((maxy - miny) / res))
    maxx = minx + wp * res; miny = maxy - hp * res
    try:
        dem = client.fetch_dem([minx, miny, maxx, maxy], epsg, wp, hp, dem_instance="COPERNICUS_30")
    except TypeError:
        dem = client.fetch_dem([minx, miny, maxx, maxy], epsg, wp, hp)
    dem = np.asarray(dem, dtype="float64")
    dem = np.where(np.isfinite(dem), dem, np.nanmin(dem))
    z = gaussian_filter(dem, 0.8)
    tr = from_origin(minx, maxy, res, res)
    m = rfeat.rasterize([({"type": "Polygon", "coordinates": [pu]}, 1)], out_shape=(hp, wp), transform=tr, fill=0, dtype="uint8").astype(bool)
    if not m.any():
        r_ = int((maxy - sum(ys) / len(ys)) / res); c_ = int((sum(xs) / len(xs) - minx) / res); m[r_, c_] = True
    zin = z[m]
    rec, order = _priority_flood(z)
    n = hp * wp
    acc = np.ones(n)
    gy, gx = np.gradient(z, res)
    slope = np.hypot(gx, gy).ravel() * 100.0
    sacc = slope.copy()
    edge = np.zeros((hp, wp), bool); edge[1, :] = edge[-2, :] = edge[:, 1] = edge[:, -2] = True; edge = edge.ravel()
    for i in order[::-1].tolist():
        j = rec[i]
        if j >= 0:
            acc[j] += acc[i]; sacc[j] += sacc[i]
            if edge[i]:
                edge[j] = True
    idx = np.nonzero(m.ravel())[0]
    out_i = int(idx[np.argmax(acc[idx])])               # cella dell'invaso che drena di più: il suo bacino
    catch_ha, trunc = float(acc[out_i] * res * res / 1e4), bool(edge[out_i])
    if trunc:
        ext, bad = outside_catchment(client, epsg, (minx, miny, maxx, maxy), z, rec, order, np.array([out_i]))
        catch_ha += float(ext[out_i]); trunc = bool(bad[out_i])
    sl = float(sacc[out_i] / acc[out_i])
    rain_m = [float(x) for x in ((climate or {}).get("rain_month_mm") or [])] or [50.0] * 12
    eto_m = [float(x) for x in ((climate or {}).get("eto_month_mm") or [])] or [float((climate or {}).get("eto_year_mm") or 1600.0) / 12.0] * 12
    if runoff_c:
        cn = None; q_m = [float(runoff_c) * r for r in rain_m]
    else:
        cn = cn_slope(CN2_SOIL.get(soil, CN2_SOIL["loam"]), sl / 100.0)
        q_m = [monthly_runoff_mm(r, cn) for r in rain_m]
    # il bacino comprende l'invaso: la pioggia sull'invaso è già nel bilancio dello specchio d'acqua
    cat_net = max(0.0, catch_ha * 1e4 - A)
    inflow_m = [cat_net * q / 1000.0 for q in q_m]
    draw = [float(x) for x in need["month_m3"]] if need and len(need.get("month_m3") or []) == 12 else None
    req = float(need["m3"]) if need and need.get("m3") else 0.0
    opts = []
    d = 1.5
    while d <= max_depth + 1e-9:
        V = A * d - P * slope_in * d * d / 2.0 + math.pi * slope_in ** 2 * d ** 3 / 3.0
        if V <= 0:
            break
        sim = simulate_reservoir(V, A, inflow_m, rain_m, eto_m, draw)
        net = sim["delivered"] if draw else max(0.0, max(sim["store"]) - 0.1 * V)
        # acqua da pompare dalla fonte nei mesi senza prelievo, perché a inizio stagione l'invaso sia pieno
        pump = 0.0
        if draw and req and net < req:
            pump = (req - net) * 1.15
        earth = V * (1.0 + 0.5 / d) * 1.0
        opts.append({"depth_m": round(d, 1), "vol_m3": round(V, -1), "evap_m3": round(sim["evap"], -1), "inflow_m3": round(sum(inflow_m), -1),
                     "net_m3": round(net, -1), "cover_pct": round(min(999.0, net / req * 100.0)) if req else None,
                     "max_fill_pct": round(min(100.0, max(sim["store"]) / max(V, 1.0) * 100.0), 1),
                     "fill_month_pct": [round(min(100.0, x / max(V, 1.0) * 100.0), 1) for x in sim["store"]],
                     "spill_m3": round(sim["spill"], -1), "pump_m3": round(pump, -1), "earth_m3": round(earth, -1)})
        d += 0.5
    if not opts:
        raise ValueError("Invaso troppo stretto per le scarpe delle sponde")
    if req:
        cov = [o for o in opts if (o["cover_pct"] or 0) >= 100]
        # se il bacino non basta: la profondità che, riempita anche pompando, tiene il fabbisogno + evaporazione
        fit = [o for o in opts if o["vol_m3"] >= (req + o["evap_m3"]) / 0.9]
        rec_o = min(cov, key=lambda o: o["depth_m"]) if cov else (min(fit, key=lambda o: o["depth_m"]) if fit else opts[-1])
    else:
        rec_o = max(opts, key=lambda o: o["net_m3"] / max(o["earth_m3"], 1.0))
    # superficie che servirebbe (a 4 m di profondità utile) se l'invaso disegnato è troppo piccolo
    area_needed_ha = None
    if req and (rec_o["cover_pct"] or 0) < 100 and rec_o["vol_m3"] < (req + rec_o["evap_m3"]) / 0.9:
        dd = 4.0; Vn = req / 0.9
        for _ in range(20):
            An = Vn / dd * 1.1
            Vn = (req + 0.6 * An * sum(eto_m) * 1.05 / 1000.0) / 0.9
        area_needed_ha = round(Vn / dd * 1.1 / 1e4, 1)
    wet = [i for i in range(12) if (draw or [0] * 12)[i] <= 0]
    pump_lps = None
    if rec_o["pump_m3"] > 0 and wet:
        secs = sum(_MDAYS[i] for i in wet) * 86400.0
        pump_lps = round(rec_o["pump_m3"] / secs * 1000.0, 1)
    return {"area_ha": round(A / 1e4, 2), "perim_m": round(P), "z_min": round(float(zin.min()), 1), "z_max": round(float(zin.max()), 1),
            "relief_m": round(float(zin.max() - zin.min()), 1), "catch_ha": round(catch_ha, 1), "catch_truncated": trunc, "slope_pct": round(sl, 1),
            "cn": round(cn, 1) if cn else None, "runoff_c": round(sum(q_m) / max(sum(rain_m), 1.0), 3), "slope_in": slope_in,
            "options": opts, "rec": rec_o, "pump_lps": pump_lps, "area_needed_ha": area_needed_ha, "pump_months": [i + 1 for i in wet] if pump_lps else [],
            "rain_m": [round(x, 1) for x in rain_m], "need": need, "res_m": round(res, 1)}


def _seg_dist(px: np.ndarray, py: np.ndarray, ring: list[tuple[float, float]]) -> np.ndarray:
    """Distanza (m) di ogni punto dal contorno del poligono (segmenti in UTM)."""
    out = np.full(px.shape, np.inf)
    for (x1, y1), (x2, y2) in zip(ring[:-1], ring[1:]):
        dx, dy = x2 - x1, y2 - y1
        L2 = dx * dx + dy * dy
        if L2 <= 0:
            continue
        t = np.clip(((px - x1) * dx + (py - y1) * dy) / L2, 0.0, 1.0)
        out = np.minimum(out, np.hypot(px - (x1 + t * dx), py - (y1 + t * dy)))
    return out


def model_ground(client, ring: list[list[float]], climate: dict | None = None, need: dict | None = None,
                 soil: str = "loam", runoff_c: float | None = None, max_pts: int = 12000) -> dict:
    """Terreno dentro un'area disegnata (rettangolo o poligono) per modellare una vasca arginata:
    quote del terreno su una griglia fitta con la distanza dal bordo, quote lungo il perimetro e lungo
    l'asse lungo, e il bacino proprio dell'area (afflusso mensile). I volumi d'acqua, di scavo e di
    riporto li calcola la pagina «Modella» al variare di profondità, argini e scarpe."""
    from scipy.ndimage import gaussian_filter, map_coordinates
    lon0 = sum(p[0] for p in ring) / len(ring); lat0 = sum(p[1] for p in ring) / len(ring)
    epsg = _epsg(lon0, lat0)
    to_utm = pyproj.Transformer.from_crs(4326, epsg, always_xy=True)
    to_wgs = pyproj.Transformer.from_crs(epsg, 4326, always_xy=True)
    pu = [to_utm.transform(x, y) for x, y, *_ in ring]
    if pu[0] != pu[-1]:
        pu.append(pu[0])
    A = 0.0; P = 0.0
    for (x1, y1), (x2, y2) in zip(pu[:-1], pu[1:]):
        A += x1 * y2 - x2 * y1; P += math.hypot(x2 - x1, y2 - y1)
    A = abs(A) / 2.0
    if A < 200:
        raise ValueError("Area troppo piccola")
    if A > 2.0e7:
        raise ValueError("Area troppo grande (oltre 2.000 ha)")
    xs = [x for x, _ in pu]; ys = [y for _, y in pu]
    # DEM largo per il bacino proprio, come per l'invaso disegnato
    mg = 3000.0
    minx, maxx, miny, maxy = min(xs) - mg, max(xs) + mg, min(ys) - mg, max(ys) + mg
    res = max(15.0, max(maxx - minx, maxy - miny) / 360.0)
    wp = int(math.ceil((maxx - minx) / res)); hp = int(math.ceil((maxy - miny) / res))
    maxx = minx + wp * res; miny = maxy - hp * res
    try:
        dem = client.fetch_dem([minx, miny, maxx, maxy], epsg, wp, hp, dem_instance="COPERNICUS_30")
    except TypeError:
        dem = client.fetch_dem([minx, miny, maxx, maxy], epsg, wp, hp)
    dem = np.asarray(dem, dtype="float64")
    dem = np.where(np.isfinite(dem), dem, np.nanmin(dem))
    z = gaussian_filter(dem, 0.8)
    tr = from_origin(minx, maxy, res, res)

    def zat(x, y):
        cc = (np.asarray(x) - minx) / res - 0.5; rr = (maxy - np.asarray(y)) / res - 0.5
        return map_coordinates(z, [np.clip(rr, 0, hp - 1), np.clip(cc, 0, wp - 1)], order=1)

    # bacino proprio dell'area: la cella che drena di più
    m = features.rasterize([({"type": "Polygon", "coordinates": [pu]}, 1)], out_shape=(hp, wp), transform=tr, fill=0, dtype="uint8").astype(bool)
    if not m.any():
        m[int((maxy - sum(ys) / len(ys)) / res), int((sum(xs) / len(xs) - minx) / res)] = True
    rec, order = _priority_flood(z)
    n = hp * wp
    acc = np.ones(n)
    gy, gx = np.gradient(z, res)
    slope = np.hypot(gx, gy).ravel() * 100.0
    sacc = slope.copy()
    edge = np.zeros((hp, wp), bool); edge[1, :] = edge[-2, :] = edge[:, 1] = edge[:, -2] = True; edge = edge.ravel()
    for i in order[::-1].tolist():
        j = rec[i]
        if j >= 0:
            acc[j] += acc[i]; sacc[j] += sacc[i]
            if edge[i]:
                edge[j] = True
    idx = np.nonzero(m.ravel())[0]
    out_i = int(idx[np.argmax(acc[idx])])
    catch_ha, trunc = float(acc[out_i] * res * res / 1e4), bool(edge[out_i])
    if trunc:
        ext, bad = outside_catchment(client, epsg, (minx, miny, maxx, maxy), z, rec, order, np.array([out_i]))
        catch_ha += float(ext[out_i]); trunc = bool(bad[out_i])
    sl = float(sacc[out_i] / acc[out_i])
    rain_m = [float(x) for x in ((climate or {}).get("rain_month_mm") or [])] or [50.0] * 12
    eto_m = [float(x) for x in ((climate or {}).get("eto_month_mm") or [])] or [float((climate or {}).get("eto_year_mm") or 1600.0) / 12.0] * 12
    if runoff_c:
        cn = None; q_m = [float(runoff_c) * r for r in rain_m]
    else:
        cn = cn_slope(CN2_SOIL.get(soil, CN2_SOIL["loam"]), sl / 100.0)
        q_m = [monthly_runoff_mm(r, cn) for r in rain_m]
    cat_net = max(0.0, catch_ha * 1e4 - A)
    inflow_m = [cat_net * q / 1000.0 for q in q_m]

    # griglia fitta dentro l'area
    s = max(2.0, math.sqrt(A / max_pts))
    gw = int(math.ceil((max(xs) - min(xs)) / s)) + 1; gh = int(math.ceil((max(ys) - min(ys)) / s)) + 1
    gtr = from_origin(min(xs), max(ys), s, s)
    gm = features.rasterize([({"type": "Polygon", "coordinates": [pu]}, 1)], out_shape=(gh, gw), transform=gtr, fill=0, dtype="uint8").astype(bool)
    rr, cc = np.nonzero(gm)
    px = min(xs) + (cc + 0.5) * s; py = max(ys) - (rr + 0.5) * s
    zg = zat(px, py)
    dg = _seg_dist(px, py, pu)
    # perimetro ogni s metri
    per_z = []
    for (x1, y1), (x2, y2) in zip(pu[:-1], pu[1:]):
        L = math.hypot(x2 - x1, y2 - y1); k = max(1, int(round(L / s)))
        tt = (np.arange(k) + 0.5) / k
        per_z += zat(x1 + tt * (x2 - x1), y1 + tt * (y2 - y1)).tolist()
    per_ds = P / max(1, len(per_z))
    # asse lungo (componente principale dei vertici), dal terreno esterno a quello esterno: per la sezione
    V = np.array(pu[:-1]); c0 = V.mean(axis=0)
    w_, vecs = np.linalg.eigh(np.cov((V - c0).T))
    ax = vecs[:, int(np.argmax(w_))]
    proj = (V - c0) @ ax
    t0, t1 = float(proj.min()) - 40.0, float(proj.max()) + 40.0
    tt = np.linspace(t0, t1, 120)
    lx = c0[0] + tt * ax[0]; ly = c0[1] + tt * ax[1]
    lz = zat(lx, ly)
    ld = _seg_dist(lx, ly, pu)
    lin = features.rasterize([({"type": "Polygon", "coordinates": [pu]}, 1)], out_shape=(gh, gw), transform=gtr, fill=0, dtype="uint8").astype(bool)
    ci = np.clip(((lx - min(xs)) / s).astype(int), 0, gw - 1); ri = np.clip(((max(ys) - ly) / s).astype(int), 0, gh - 1)
    inside = lin[ri, ci] & (lx >= min(xs)) & (lx <= max(xs)) & (ly >= min(ys)) & (ly <= max(ys))
    sd = np.where(inside, ld, -ld)                      # distanza dal bordo: + dentro, − fuori
    ends = [list(to_wgs.transform(lx[0], ly[0])), list(to_wgs.transform(lx[-1], ly[-1]))]
    return {
        "area_m2": round(A, 1), "perim_m": round(P, 1), "cell_m2": round(s * s, 3), "step_m": round(s, 2),
        "z": [round(float(v), 2) for v in zg], "dist": [round(float(v), 1) for v in dg],
        "perim_z": [round(float(v), 2) for v in per_z], "perim_ds": round(per_ds, 3),
        "axis": {"t": [round(float(v - t0), 1) for v in tt], "z": [round(float(v), 2) for v in lz], "d": [round(float(v), 1) for v in sd], "ends": ends},
        "z_min": round(float(zg.min()) if zg.size else 0.0, 2), "z_max": round(float(zg.max()) if zg.size else 0.0, 2),
        "z_mean": round(float(zg.mean()) if zg.size else 0.0, 2),
        "catch_ha": round(catch_ha, 1), "catch_truncated": trunc, "slope_pct": round(sl, 1), "cn": round(cn, 1) if cn else None,
        "runoff_c": round(sum(q_m) / max(sum(rain_m), 1.0), 3),
        "inflow_month_m3": [round(v, 1) for v in inflow_m], "rain_m": [round(v, 1) for v in rain_m], "eto_m": [round(v, 1) for v in eto_m],
        "need": need, "dem_res_m": round(res, 1),
    }
