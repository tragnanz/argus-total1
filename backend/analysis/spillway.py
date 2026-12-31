"""Troppo pieno (sfioratore) di una diga in terra e suo scolo: dove metterlo e per dove scende l'acqua.

Regole: mai sopra il rilevato; soglia scavata nel terreno naturale, alla quota di massimo invaso, oltre l'estremità del
coronamento (sponda sinistra o destra guardando a valle), in una sella lontana dalla diga se il terreno ne offre una
bassa abbastanza, oppure nel punto indicato dall'utente. Lo scolo è il percorso che scende con meno scavo fino al fosso
a valle, a distanza dal piede della diga. Tutto dal rilievo satellitare: è un consiglio, non un progetto.
"""
from __future__ import annotations

import heapq
import math

import numpy as np
import pyproj
from rasterio import features
from rasterio.transform import from_origin

from .dams import _epsg

SILL_M = 20.0          # lunghezza della soglia nel senso della corrente
MIN_GRADE = 0.003      # pendenza minima del fondo dello scolo
N8 = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]


def _dp(p: np.ndarray, tol: float) -> np.ndarray:
    """Semplifica una linea (Douglas–Peucker)."""
    keep = np.zeros(len(p), bool); keep[[0, -1]] = True
    st = [(0, len(p) - 1)]
    while st:
        a, b = st.pop()
        if b <= a + 1:
            continue
        d = p[b] - p[a]; L = float(np.hypot(*d)); q = p[a + 1:b] - p[a]
        h = np.abs(q[:, 0] * d[1] - q[:, 1] * d[0]) / L if L > 0 else np.hypot(q[:, 0], q[:, 1])
        i = int(np.argmax(h))
        if h[i] > tol:
            k = a + 1 + i; keep[k] = True; st += [(a, k), (k, b)]
    return p[keep]


def spillway_options(client, axis: list[list[float]], lake: list[list[float]], z_fsl: float, z_crest: float,
                     width: float, dn: float = 2.5, b: float = 3.0, point: list[float] | None = None) -> dict:
    from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates
    epsg = _epsg(axis[0][0], axis[0][1])
    to_utm = pyproj.Transformer.from_crs(4326, epsg, always_xy=True); to_wgs = pyproj.Transformer.from_crs(epsg, 4326, always_xy=True)
    A = np.array(to_utm.transform(*axis[0][:2])); B = np.array(to_utm.transform(*axis[-1][:2]))
    lk = np.array([to_utm.transform(p[0], p[1]) for p in lake])
    La = float(np.hypot(*(B - A)))
    if La < 5 or len(lk) < 4:
        raise ValueError("Diga senza asse o senza invaso")
    pts = [A, B, *lk] + ([np.array(to_utm.transform(*point[:2]))] if point else [])
    P = np.array(pts); mg = 500.0
    minx, miny = P.min(axis=0) - mg; maxx, maxy = P.max(axis=0) + mg
    span = max(maxx - minx, maxy - miny)
    if span > 30000:
        raise ValueError("Invaso troppo grande")
    res = max(10.0, span / 360.0)
    w, h = int(math.ceil((maxx - minx) / res)), int(math.ceil((maxy - miny) / res))
    maxx = minx + w * res; miny = maxy - h * res
    try:
        dem = client.fetch_dem([minx, miny, maxx, maxy], epsg, w, h, dem_instance="COPERNICUS_30")
    except TypeError:
        dem = client.fetch_dem([minx, miny, maxx, maxy], epsg, w, h)
    dem = np.asarray(dem, dtype="float64")
    if not np.isfinite(dem).any():
        raise RuntimeError("DEM non disponibile")
    dem = np.where(np.isfinite(dem), dem, np.nanmin(dem))
    z = gaussian_filter(dem, max(0.5, 16.0 / res))
    xs = minx + (np.arange(w) + 0.5) * res; ys = maxy - (np.arange(h) + 0.5) * res
    X, Y = np.meshgrid(xs, ys)
    lakem = features.rasterize([({"type": "Polygon", "coordinates": [[tuple(q) for q in lk]]}, 1)], out_shape=(h, w),
                               transform=from_origin(minx, maxy, res, res), fill=0, dtype="uint8").astype(bool)

    def rc(p):
        return min(h - 1, max(0, int((maxy - p[1]) / res))), min(w - 1, max(0, int((p[0] - minx) / res)))

    def zat(q):
        q = np.atleast_2d(q)
        return map_coordinates(z, [np.clip((maxy - q[:, 1]) / res - 0.5, 0, h - 1), np.clip((q[:, 0] - minx) / res - 0.5, 0, w - 1)], order=1)

    # asse, versante di valle (dalla parte opposta dell'invaso) e corpo della diga
    u = (B - A) / La; nrm = np.array([-u[1], u[0]]); mid = (A + B) / 2
    if float((lk.mean(axis=0) - mid) @ nrm) > 0:
        nrm = -nrm
    along = (X - A[0]) * u[0] + (Y - A[1]) * u[1]; down = (X - A[0]) * nrm[0] + (Y - A[1]) * nrm[1]
    hgt = np.clip(z_crest - z, 0, None)
    in_ax = (along > -res) & (along < La + res)
    body = in_ax & (down <= b / 2 + dn * hgt + 8) & (down >= -(b / 2 + 3 * hgt + 8)) & (hgt > 0)
    if not body.any():
        body = in_ax & (np.abs(down) <= res)
    foot = float(np.max(np.where(body, down, 0)))
    # arrivo dello scolo: il fosso a valle, a distanza dal piede
    ring = (along > -0.2 * La - 60) & (along < 1.2 * La + 60) & (down > foot + 25) & (down < foot + 70 + 3 * res) & ~lakem
    if not ring.any():
        raise ValueError("Terreno a valle non leggibile")
    t = np.unravel_index(int(np.argmin(np.where(ring, z, np.inf))), z.shape)

    def route(start, block):
        """Percorso con meno scavo: le salite e le discese ripide costano di più."""
        D = np.full(z.shape, np.inf); prev = np.full((h, w, 2), -1, int); D[start] = 0
        q = [(0.0, start)]
        while q:
            d0, (r, c) = heapq.heappop(q)
            if (r, c) == t:
                break
            if d0 > D[r, c]:
                continue
            for dr, dc in N8:
                r1, c1 = r + dr, c + dc
                if not (0 <= r1 < h and 0 <= c1 < w) or block[r1, c1]:
                    continue
                L = res * (1.4142 if dr and dc else 1.0); g = (z[r1, c1] - z[r, c]) / L
                over = max(0.0, z[r1, c1] - z_fsl)
                v = d0 + L * (1 + 20 * max(0.0, g) + 3 * max(0.0, -g - 0.15) + over)
                if v < D[r1, c1]:
                    D[r1, c1] = v; prev[r1, c1] = (r, c); heapq.heappush(q, (v, (r1, c1)))
        if not np.isfinite(D[t]):
            return None
        out = [t]
        while out[-1] != start:
            out.append(tuple(prev[out[-1]]))
        return np.array([(xs[c], ys[r]) for r, c in out[::-1]])

    def option(kind, sill, line, end=None):
        """Profilo del terreno e fondo dello scolo, con lo scavo che ne viene."""
        line = np.vstack([sill, line]) if np.hypot(*(line[0] - sill)) > 1 else line
        line = _dp(line, res * 0.8)
        seg = np.hypot(*np.diff(line, axis=0).T); s = np.r_[0, np.cumsum(seg)]; L = float(s[-1])
        if L < 20:
            return None
        k = max(8, min(400, int(L / 5))); d = np.linspace(0, L, k)
        q = np.c_[np.interp(d, s, line[:, 0]), np.interp(d, s, line[:, 1])]; g = zat(q)
        bed = np.empty(k); bed[0] = z_fsl
        for i in range(1, k):
            bed[i] = min(bed[i - 1] - MIN_GRADE * (d[i] - d[i - 1]), g[i] - 0.5)
        cut = np.clip(g - bed, 0.5, None); ds = np.gradient(d)
        s1, s2 = float((cut * ds).sum()), float((cut ** 2 * ds).sum())
        # pendenza su tratti di almeno 25 m: il rilievo non vede di meno
        m = max(1, int(round(25 / (d[1] - d[0])))); sl = (bed[:-m] - bed[m:]) / (d[m:] - d[:-m]) if k > m else np.array([(bed[0] - bed[-1]) / L])
        zs = float(zat(sill)[0]); wc = max(3.0, 0.4 * width)
        vol = width * SILL_M * (max(0.0, zs - z_fsl) + 0.5) + wc * s1 + 1.5 * s2
        j = np.unique(np.linspace(0, k - 1, 25).astype(int))
        lon, lat = to_wgs.transform(line[:, 0], line[:, 1])
        return {"k": kind, "end": end, "line": [[round(a, 6), round(c, 6)] for a, c in zip(lon, lat)],
                "prof": [[round(float(d[i]), 1), round(float(g[i]), 1), round(float(bed[i]), 1)] for i in j],
                "L": round(L), "drop": round(float(z_fsl - bed[-1]), 1), "zs": round(zs, 1), "s1": round(s1, 1), "s2": round(s2, 1),
                "slope": round(float((z_fsl - bed[-1]) / L) * 100, 1), "smax": round(float(sl.max()) * 100, 1), "vol": round(vol),
                # meno scavo, più corto e meno ripido è meglio; terreno sotto l'acqua = servirebbe un argine
                "score": round(vol + 15 * L + 30 * L * max(0.0, float(sl.max()) - 0.1) + 400 * width * max(0.0, z_fsl - zs))}

    near = distance_transform_edt(~body) * res < 10
    opts = []
    # guardando a valle, la sinistra è dalla parte di nrm ruotato di +90°
    left = np.array([-nrm[1], nrm[0]])
    for end, (E, out) in enumerate(((A, -u), (B, u))):
        sill = E + out * (width / 2 + 5)
        st = rc(sill)
        block = (lakem | near | (down < -res))
        block = block.copy(); r, c = st; block[max(0, r - 1):r + 2, max(0, c - 1):c + 2] = False
        ln = route(st, block)
        if ln is not None:
            o = option("L" if float(out @ left) > 0 else "R", sill, ln, end)
            if o:
                opts.append(o)
    # sella: il punto più basso da cui l'invaso traboccherebbe altrove, lontano dalla diga
    far = (along < -80 - width) | (along > La + 80 + width) | (np.abs(down) > 80 + foot)
    if lakem.any():
        top = np.full(z.shape, np.inf); par = {}; q = []
        for r, c in zip(*np.nonzero(lakem & ~near)):
            top[r, c] = z_fsl; q.append((z_fsl, int(r), int(c)))
        heapq.heapify(q); hit = None
        wall = near | (in_ax & (np.abs(down) <= 1.5 * res)) | (~far & ~lakem & (down > -res))
        while q:
            t0, r, c = heapq.heappop(q)
            if t0 > top[r, c]:
                continue
            if t0 > z_crest + 1.5:
                break
            if not lakem[r, c] and z[r, c] < z_fsl - 1.5:
                hit = (r, c); break
            for dr, dc in N8:
                r1, c1 = r + dr, c + dc
                if not (0 <= r1 < h and 0 <= c1 < w) or wall[r1, c1]:
                    continue
                v = max(t0, z[r1, c1])
                if v < top[r1, c1]:
                    top[r1, c1] = v; par[(r1, c1)] = (r, c); heapq.heappush(q, (v, r1, c1))
        if hit:
            ch = [hit]
            while ch[-1] in par and not lakem[ch[-1]]:
                ch.append(par[ch[-1]])
            ch = ch[::-1]; i = int(np.argmax([z[p] for p in ch]))
            if len(ch) - i >= 3 and far[ch[i]]:
                ln = np.array([(xs[c], ys[r]) for r, c in ch[i:]])
                o = option("S", ln[0], ln)
                if o:
                    opts.append(o)
    if opts:
        min(opts, key=lambda o: o["score"])["best"] = True
    if point:
        p = np.array(to_utm.transform(*point[:2])); st = rc(p)
        if lakem[st] or body[st]:
            raise ValueError("Il punto è dentro l'invaso o sul corpo della diga: sceglilo sul terreno naturale accanto")
        block = (lakem | near).copy(); r, c = st; block[max(0, r - 1):r + 2, max(0, c - 1):c + 2] = False
        ln = route(st, block)
        o = option("M", p, ln) if ln is not None else None
        if not o:
            raise ValueError("Da questo punto lo scolo non trova una discesa verso valle: provane un altro")
        opts.append(o)
    if not opts:
        raise ValueError("Nessuna posizione adatta trovata sul rilievo")
    return {"z": round(z_fsl, 2), "opts": opts, "res_m": round(res, 1)}
