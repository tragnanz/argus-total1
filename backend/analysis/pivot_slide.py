"""Scorrimento dei pivot fuori dalle zone rosse (pendenza oltre il limite, scarpate, ristagni).

La posa controlla la zona rossa solo al CENTRO del pivot: il cerchio può coprirne un pezzo anche quando
basterebbe spostare di poco la fila per evitarlo. Qui i pivot già posati si fanno scorrere, tutti insieme
e SENZA cambiare numero né raggi (quindi a parità di superficie irrigata), finché i cerchi escono dalle zone
rosse; restano dentro il campo, lontani dagli ostacoli e senza sovrapporsi. Le zone che non si possono
evitare così (troppo grandi, o senza spazio attorno) restano coperte come prima."""
from __future__ import annotations

import math
import time

import numpy as np

TOL = 0.4            # m: violazione residua accettata (la posa stessa ammette 1 m)


def _border(P, A, B):
    """Distanza di ogni centro dal bordo del campo e versore che allontana dal bordo (centri interni)."""
    V = B - A
    L2 = np.maximum((V ** 2).sum(1), 1e-9)
    t = np.clip(((P[:, None] - A[None]) * V[None]).sum(2) / L2[None], 0, 1)
    D = P[:, None] - (A[None] + t[..., None] * V[None])
    d = np.hypot(D[..., 0], D[..., 1])
    k = d.argmin(1)
    i = np.arange(len(P))
    return d[i, k], D[i, k] / np.maximum(d[i, k], 1e-6)[:, None]


def _cells_points(cells, res):
    """Punti fitti (bordo compreso) dei quadretti rossi: la distanza dal più vicino è quella dalla zona."""
    k = np.linspace(-0.5, 0.5, 5) * res
    ox, oy = np.meshgrid(k, k)
    return (cells[:, None, :] + np.c_[ox.ravel(), oy.ravel()][None]).reshape(-1, 2)


def covered_ha(P, r, cells, res):
    """Superficie rossa (ha) sotto i cerchi."""
    if not len(P) or not len(cells):
        return 0.0
    q = _cells_points(cells, res * 0.8)               # 25 punti interni per quadretto
    hit = np.zeros(len(q), bool)
    for (x, y), rr in zip(P, r):
        hit |= (q[:, 0] - x) ** 2 + (q[:, 1] - y) ** 2 < rr * rr
    return float(hit.sum()) / 25.0 * res * res / 1e4


def slide(P0, r, *, ring, zones, res, gap=0.0, overhang=0.0, obs_dist=None, center_ok=None, budget_s=6.0):
    """Sposta i pivot fuori dalle zone rosse. P0 (n,2) e r (n,) in metri; `zones` = lista di (m,2) centri dei
    quadretti di lato `res` di ogni macchia rossa. Restituisce (P, prima_ha, dopo_ha)."""
    from matplotlib.path import Path
    from scipy.spatial import cKDTree
    P0 = np.asarray(P0, float).reshape(-1, 2)
    r = np.asarray(r, float)
    n = len(P0)
    zones = [np.asarray(z, float) for z in zones if len(z)]
    if not n or not zones:
        return P0, 0.0, 0.0
    allc = np.vstack(zones)
    before = covered_ha(P0, r, allc, res)
    if before <= 0 or n > 150:
        return P0, before, before
    ring = np.asarray(ring, float)
    A, B = ring[:-1], ring[1:]
    path = Path(ring)
    rb = r * (1.0 - overhang)
    need = r[:, None] + r[None] + gap
    np.fill_diagonal(need, 0.0)
    # tolleranza di partenza: la posa lascia già scarti fino a ~1 m, non vanno pagati spostando tutto
    t0 = time.monotonic()

    def obs_push(P):
        d = np.asarray(obs_dist(P[:, 0], P[:, 1]), float)
        G = np.zeros_like(P)
        near = np.flatnonzero(d < r + 5)
        if near.size:
            Q = P[near]
            gx = obs_dist(Q[:, 0] + 2, Q[:, 1]) - obs_dist(Q[:, 0] - 2, Q[:, 1])
            gy = obs_dist(Q[:, 0], Q[:, 1] + 2) - obs_dist(Q[:, 0], Q[:, 1] - 2)
            g = np.c_[gx, gy]
            G[near] = g / np.maximum(np.hypot(gx, gy), 1e-6)[:, None]
        return d, G

    def viol(P, tree):
        v = 0.0
        D = np.hypot(*(P[:, None] - P[None]).transpose(2, 0, 1))
        v = max(v, float((need - D - np.eye(n) * 0).max()))
        d, _ = _border(P, A, B)
        v = max(v, float((rb - d).max()))
        if not path.contains_points(P).all():
            return math.inf
        if obs_dist is not None:
            v = max(v, float((r - np.asarray(obs_dist(P[:, 0], P[:, 1]), float)).max()))
        if tree is not None:
            d, _ = tree.query(P)
            v = max(v, float((r - d).max()))
        return v

    v0 = viol(P0, None)
    lim = max(TOL, min(1.2, v0 + 0.05))

    def relax(P, tree, iters=1500):
        P = P.copy()
        for it in range(iters):
            mv = np.zeros_like(P); mx = 0.0
            d, near = tree.query(P)
            pen = r + 0.2 - d
            for i in np.flatnonzero(pen > 0):
                u = P[i] - tree.data[near[i]]; l = math.hypot(*u)
                if l < 1e-6:
                    return None
                mv[i] += u / l * pen[i]
            mx = max(mx, float(pen.max()) - 0.2)
            V = P[:, None] - P[None]
            D = np.hypot(V[..., 0], V[..., 1])
            O = need - D
            mx = max(mx, float(O.max()))
            O = np.where(O > 0, O, 0.0)
            if O.any():
                mv += (V / np.maximum(D, 1e-6)[..., None] * (O * 0.5)[..., None]).sum(1)
            db, ub = _border(P, A, B)
            pb = rb - db
            mx = max(mx, float(pb.max()))
            mv += ub * np.maximum(pb, 0)[:, None]
            if obs_dist is not None:
                do, uo = obs_push(P)
                po = r - do
                mx = max(mx, float(po.max()))
                mv += uo * np.maximum(po, 0)[:, None]
            if mx <= TOL * 0.5:
                return P
            step = np.hypot(mv[:, 0], mv[:, 1])
            mv *= np.minimum(1.0, 40.0 / np.maximum(step, 1e-9))[:, None]
            P += mv
            if it % 25 == 0:
                if not path.contains_points(P).all() or time.monotonic() - t0 > budget_s:
                    return None
        return P

    rng = np.random.default_rng(7)
    cur, best = P0, before
    cov = [covered_ha(P0, r, z, res) for z in zones]
    free = [i for i, c in enumerate(cov) if c <= 0]                       # zone già libere: da non coprire
    todo = sorted((i for i, c in enumerate(cov) if c > 0), key=lambda i: len(zones[i]))
    # tutte insieme, poi una alla volta (prima le più piccole) tenendo quelle riuscite
    plans = [todo] if len(todo) > 1 else []
    plans += [[i] for i in todo]
    done: list[int] = []
    for pl in plans:
        want = [i for i in pl if i not in done]
        if not want or time.monotonic() - t0 > budget_s:
            continue
        if any(math.sqrt(len(zones[i]) * res * res / math.pi) > r.max() * 1.5 for i in want):
            continue                                                       # zona più grande dei pivot: non si aggira
        tree = cKDTree(_cells_points(np.vstack([zones[i] for i in free + done + want]), res))
        cand = None
        for k in range(10):
            start = cur if k == 0 else cur + rng.normal(0, 0.04 + 0.03 * k, cur.shape) * r[:, None]
            Q = relax(start, tree)
            if Q is None or viol(Q, tree) > lim or (center_ok is not None and not all(center_ok(x, y, rr) for (x, y), rr in zip(Q, r))):
                continue
            c = float(np.hypot(*(Q - cur).T).sum())
            if cand is None or c < cand[0]:
                cand = (c, Q)
            if k == 0:
                break
        if cand is None:
            continue
        now = covered_ha(cand[1], r, allc, res)
        if now < best - 1e-6:
            cur, best = cand[1], now
            done += want
    return cur, before, best
