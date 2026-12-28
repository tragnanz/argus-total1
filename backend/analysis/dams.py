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
    for k in range(st, st + n):
        dd = k % 365
        m = next(m for m in range(12) if dd < sum(_MDAYS[:m + 1]))
        eto_win += eto[m] / _MDAYS[m]
    return {"m3": round(mm * 10.0 * ha, -1), "mm": round(mm, 1), "ha": round(ha, 2), "weeks": int(n // 7),
            "kc": kc, "eff": eff, "month_from": m0 + 1, "month_to": m1 + 1,
            "peak_mm_day": round(max(win), 2), "eto_window_mm": round(eto_win, 1)}


def find_dam_sites(client, fields: list[dict], radius_m: float = 3000.0, max_h: float = 10.0,
                   max_len_m: float = 400.0, min_catch_ha: float = 25.0, max_catch_km2: float = 30.0,
                   runoff_c: float | None = None, n_sites: int = 6, need_m3_ha: float = 6000.0,
                   climate: dict | None = None, need: dict | None = None) -> dict:
    from scipy.ndimage import distance_transform_edt, gaussian_filter, label, map_coordinates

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
    catch_ha = acc * cellA / 10000.0
    stream = (catch_ha >= min_catch_ha)

    # celle d'impluvio candidate: entro il raggio dai campi, non dentro i campi
    near = (fdist <= radius_m).ravel() & ~fmask.ravel()
    cand = np.where(stream & near & (catch_ha <= max_catch_km2 * 100.0) & (rec >= 0) & (up >= 0))[0]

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
            if all(li <= x for x in nb):
                evals.append((h, i))

    # clima del sito
    rain_y = float(sum((climate or {}).get("rain_month_mm") or [0])) or 600.0
    eto_y = float((climate or {}).get("eto_year_mm") or 0) or 1600.0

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
        for (rr, cc, zz) in sides:
            k = int(np.nonzero(zz >= crest)[0][0])
            ends.append((rr[k], cc[k]))
            hh = np.clip(crest - zz[:k + 1], 0, None)
            b = 3.0 if h < 6 else 4.0
            fill += float(np.sum(b * hh + 2.75 * hh * hh) * 0.3 * res)
            ri = np.round(rr[:k + 1]).astype(int) - r0; ci = np.round(cc[:k + 1]).astype(int) - c0
            okk = (ri >= 0) & (ri < sub.shape[0]) & (ci >= 0) & (ci < sub.shape[1])
            bar[ri[okk], ci[okk]] = True
        bar[r - r0, c - c0] = True
        sub &= ~bar
        lab, _nl = label(sub)
        su = walk(i, 2, up); rs, cs = divmod(su, wp)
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
        if (comp & fmask[r0:r1_, c0:c1_]).any():
            continue                                   # allagherebbe i campi
        depth = fsl - z[r0:r1_, c0:c1_][comp]
        vol = float(depth.sum() * cellA)
        area = float(comp.sum() * cellA)
        if vol < 2000:
            continue
        cha = float(catch_ha[i])
        sl = float(sacc[i] / acc[i])
        C = float(runoff_c) if runoff_c else _runoff_c(sl)
        inflow = cha * 10000.0 * rain_y / 1000.0 * C
        # evaporazione: nelle settimane di servizio (se l'invaso è dimensionato su un fabbisogno), altrimenti in un anno
        ev_mm = need["eto_window_mm"] if need else eto_y
        evap = 0.6 * area * ev_mm * 1.05 / 1000.0
        stored = min(vol, inflow)
        net = max(0.0, stored * 0.9 - evap)          # 10% volume morto
        ratio = net / max(fill, 1.0)
        dz = z0 - f_max
        grav = "all" if z0 - 2.0 >= f_max else ("part" if z0 - 2.0 > f_min else "no")
        dist = float(fdist[r, c])
        score = ratio * (1.35 if grav == "all" else 1.15 if grav == "part" else 1.0) / (1.0 + dist / 4000.0)
        gi = (np.nonzero(comp)[0] + r0) * wp + (np.nonzero(comp)[1] + c0)
        found.append(dict(i=i, h=h, fsl=fsl, crest=crest, z0=z0, len=L[h][i], fill=fill, vol=vol, area=area,
                          catch=cha, trunc=bool(edge[i]), slope=sl, c=C, inflow=inflow, evap=evap, net=net,
                          ratio=ratio, dz=dz, grav=grav, dist=dist, score=score, cells=gi, ends=ends))

    if need and need.get("m3", 0) > 0:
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
            d["score"] = (1e6 + g * req / max(d["fill"], 1.0) / (1.0 + d["dist"] / 4000.0)) if d["cover"] >= 1.0 \
                else d["cover"] * g * 1000.0 / (1.0 + d["dist"] / 4000.0)
    found.sort(key=lambda d: -d["score"])
    taken: list[dict] = []
    used = np.zeros(n, bool)
    for d in found:
        if d["net"] < 3000 or d["ratio"] < 0.5:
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
            "fills": d["inflow"] >= d["vol"], "net_m3": round(d["net"], -2), "ratio": round(d["ratio"], 1),
            "irrigable_ha": round(d["net"] / max(need["m3"] / max(need["ha"], 0.01), 1.0), 1) if need and need.get("m3") else round(d["net"] / max(need_m3_ha, 1.0), 1),
            "cover_pct": round(min(999.0, d["net"] / need["m3"] * 100.0)) if need and need.get("m3") else None,
            "gravity": d["grav"], "dz_fields_m": round(d["dz"], 1), "dist_m": round(d["dist"]),
        })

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
        "sites": sites,
        "streams": {"type": "FeatureCollection", "features": lines},
        "res_m": round(res, 1), "candidates": int(len(evals)), "evaluated": int(len(found)),
        "rain_year_mm": round(rain_y), "eto_year_mm": round(eto_y),
        "fields_z_mean": round(f_mean, 1), "fields_z_min": round(f_min, 1), "fields_z_max": round(f_max, 1),
        "need": need,
        "params": {"radius_m": radius_m, "max_h": max_h, "max_len_m": max_len_m, "min_catch_ha": min_catch_ha,
                   "max_catch_km2": max_catch_km2, "runoff_c": runoff_c, "need_m3_ha": need_m3_ha},
    }
