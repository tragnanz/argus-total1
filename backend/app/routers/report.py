"""Export scheda progetto in PDF brandizzato (Milestone 4)."""
from __future__ import annotations

import math
import threading

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import get_client
from ..models import User
from ..security import get_current_user
from ..access import own_project
from ..schemas import ReportIn

from analysis.layout import TRANSPORT_SLOPE

router = APIRouter(prefix="/api/project", tags=["report"])


# Un export alla volta. L'endpoint e' sincrono, quindi FastAPI lo esegue nel
# threadpool: due richieste in parallelo raddoppierebbero il picco di memoria e
# su un'istanza piccola basta questo a far riavviare il servizio. Chi arriva
# dopo aspetta qualche secondo invece di far cadere tutti.
_EXPORT_LOCK = threading.Semaphore(1)
_EXPORT_WAIT_S = 120.0


def _trim_memory() -> None:
    """Restituisce al sistema operativo le pagine liberate.

    Dopo un export l'allocatore di glibc tiene le arene libere nel processo:
    la memoria e' libera per Python ma il sistema continua a vedere l'RSS
    alto, e su un'istanza piccola bastano pochi export per farla riavviare.
    """
    import ctypes
    try:
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except Exception:  # noqa: BLE001 — non su glibc: si prosegue
        pass

def _ring_area_ha(ring: list[list[float]]) -> float:
    """Area di un anello lon/lat in ettari (proiezione locale equivalente)."""
    if len(ring) < 4:
        return 0.0
    lat0 = sum(p[1] for p in ring) / len(ring)
    kx = 111320.0 * math.cos(math.radians(lat0))
    a = 0.0
    for i in range(len(ring) - 1):
        x1, y1 = ring[i][0] * kx, ring[i][1] * 110540.0
        x2, y2 = ring[i + 1][0] * kx, ring[i + 1][1] * 110540.0
        a += x1 * y2 - x2 * y1
    return abs(a) / 2.0 / 10000.0


def _covered_ha(ring: list[list[float]], pivots: list[dict], field_ha: float) -> float:
    """Superficie del campo effettivamente coperta dai pivot, in ettari.

    Sommare le aree dei cerchi sbaglia due volte: conta due volte le
    sovrapposizioni e include le parti che escono dal poligono. Si campiona
    quindi una griglia e si misura l'unione dei cerchi intersecata col campo.
    """
    import numpy as np

    if not ring or not pivots or field_ha <= 0:
        return 0.0
    lons = np.array([p[0] for p in ring]); lats = np.array([p[1] for p in ring])
    lat0 = float(lats.mean())
    kx = 111320.0 * math.cos(math.radians(lat0)); ky = 110540.0
    px, py = lons * kx, lats * ky

    # 500x500 in float32: ~1 MB per griglia invece di 4. L'errore sulla
    # copertura resta sotto il decimo di punto percentuale.
    n = 500
    gx = np.linspace(px.min(), px.max(), n, dtype=np.float32)
    gy = np.linspace(py.min(), py.max(), n, dtype=np.float32)
    X, Y = np.meshgrid(gx, gy)

    inside = np.zeros(X.shape, dtype=bool)      # ray casting vettorizzato
    for i in range(len(px) - 1):
        x1, y1, x2, y2 = px[i], py[i], px[i + 1], py[i + 1]
        if y1 == y2:
            continue
        cross = ((y1 > Y) != (y2 > Y)) & (X < (x2 - x1) * (Y - y1) / (y2 - y1) + x1)
        inside ^= cross
    tot = int(inside.sum())
    if not tot:
        return 0.0

    cov = np.zeros(X.shape, dtype=bool)
    dx = np.empty(X.shape, dtype=np.float32)
    dy = np.empty(X.shape, dtype=np.float32)
    for pv in pivots:
        # Operazioni in place: con oltre cento macchine le copie temporanee
        # costerebbero piu' della griglia stessa.
        np.subtract(X, np.float32(pv["lon"] * kx), out=dx)
        np.subtract(Y, np.float32(pv["lat"] * ky), out=dy)
        np.multiply(dx, dx, out=dx)
        np.multiply(dy, dy, out=dy)
        np.add(dx, dy, out=dx)
        cov |= dx <= np.float32(pv["r"] ** 2)
    return field_ha * float((inside & cov).sum()) / tot


def tr_rev(lang: str, n: int) -> str:
    """Etichetta della revisione per il cartiglio (es. «Rev. 5»)."""
    from analysis.report_i18n import tr
    return tr(lang, "ps_rev", n=n)


def _next_revision(db, body, kit: dict | None, want_sheet: bool, want_plan: bool) -> int | None:
    """Registra l'export e ritorna il numero di revisione.

    La numerazione e' per progetto e per campo: ogni tavola ha la sua storia,
    così due campi dello stesso progetto non si rubano i numeri a vicenda.
    """
    import json
    from sqlalchemy import select, func as sqlfunc
    from ..models import ExportRevision

    if not body.project_id:
        return None                      # export non legato a un progetto salvato
    try:
        last = db.scalar(
            select(sqlfunc.max(ExportRevision.n)).where(
                ExportRevision.project_id == body.project_id,
                ExportRevision.area_id.is_(body.area_id) if body.area_id is None
                else ExportRevision.area_id == body.area_id,
            )
        ) or 0
        n = int(last) + 1
        summary = {}
        if kit:
            summary = {"pivots": len(kit.get("pivots") or []),
                       "cells": {k: v for k, v in (kit.get("cells") or [])}}
        db.add(ExportRevision(
            project_id=body.project_id, area_id=body.area_id, n=n,
            label=(body.project_name or "")[:200],
            fmt=(body.plan_format or "a3").lower()[:8], lang=(body.lang or "it")[:8],
            sections=("scheda+tavola" if want_sheet and want_plan
                      else "scheda" if want_sheet else "tavola"),
            summary=json.dumps(summary, ensure_ascii=False)[:4000],
        ))
        db.commit()
        return n
    except Exception:  # noqa: BLE001 — la numerazione non deve bloccare l'export
        db.rollback()
        return None


def _sheet_kit(body, geom: dict, plan_gj: dict, meta: dict, lang: str, rev: str,
               status: dict) -> dict | None:
    """Prepara la TAVOLA A3: mappa, schede dei pivot e celle del cartiglio.

    Serve il progetto reale: senza pivot disegnati non c'e' nulla da mettere
    nelle schede laterali e si resta sulla tavola semplice.
    """
    import datetime as _dt
    from analysis.report_i18n import tr, fmt_num, fmt_date

    feats = plan_gj.get("features") or []
    pivs = [f for f in feats if (f.get("properties") or {}).get("kind") == "pivot"]
    if not pivs:
        return None

    field_ha = meta.get("field_ha", 0.0) or 0.0
    cards, ring_of = [], []
    for i, f in enumerate(pivs, 1):
        pr = f.get("properties") or {}
        ring = (f.get("geometry") or {}).get("coordinates", [[]])[0]
        if not ring:
            continue
        lons = [p[0] for p in ring]; lats = [p[1] for p in ring]
        lat = (min(lats) + max(lats)) / 2.0
        lon = (min(lons) + max(lons)) / 2.0
        r = pr.get("r")
        if not r:      # ricavato dal raggio del cerchio, se non arriva dal client
            r = (max(lats) - min(lats)) / 2.0 * 110540.0
        ha = _ring_area_ha(ring)
        if pr.get("ha"):
            ha = float(pr["ha"])               # con settore e irrigatore finale la calcola il client
        cards.append({
            "n": i, "lat": pr.get("lat", lat), "lon": pr.get("lng", lon),
            "r": round(r), "ha": ha, "deg": pr.get("deg"), "az": pr.get("az"), "gun": pr.get("gun"),
            "pct": (ha / field_ha * 100.0) if field_ha else None,
            "q_m3h": pr.get("q_m3h"), "p_bar": pr.get("p_bar"), "elev": pr.get("z"),
        })
        ring_of.append(ring)

    rings = [geom["coordinates"][0]] + [r for r in (body.plan_rings or [])]
    pipes = [(f.get("geometry") or {}).get("coordinates", [])
             for f in feats if (f.get("properties") or {}).get("kind") == "pipe"]
    canals = list(body.plan_canals or [])

    from analysis.report import plan_map_png
    from analysis.plan_sheet import geometry

    # La mappa si disegna alla proporzione del riquadro del formato scelto, con
    # tratti e corpi coerenti: in A3 piu' sottili, cosi' ci sta piu' roba.
    g = geometry(body.plan_format)
    mx0, my0, mx1, my1 = g["map"]
    box_w, box_h = mx1 - mx0, my1 - my0
    px_w = 1810 if g["fmt"] == "a3" else 1420
    px_h = max(400, int(round(px_w * box_h / box_w)))
    png, denom = plan_map_png(rings, cards, pipes, canals, lang=lang, status=status,
                              px_w=px_w, px_h=px_h, lk=g["lk"] * 1.18, fk=g["fk"] * 1.08,
                              detail=g["detail"], printed_pt=box_w,
                              source=body.plan_source if isinstance(body.plan_source, dict) else None)

    all_lat = [c["lat"] for c in cards] or [0.0]
    all_lon = [c["lon"] for c in cards] or [0.0]
    centre = (sum(all_lat) / len(all_lat), sum(all_lon) / len(all_lon))

    net = _covered_ha(geom["coordinates"][0], cards, field_ha)
    non = max(0.0, field_ha - net)
    scale = f"1:{round(denom / 500) * 500:d}"
    now = _dt.datetime.now()
    cells = [
        (tr(lang, "ps_cliente"), body.client_name or "—"),
        (tr(lang, "ps_riferimento"), body.project_name or "—"),
        (tr(lang, "ps_sup_campo"), f"{fmt_num(lang, field_ha, 2)} ha"),
        (tr(lang, "ps_copertura"), f"{fmt_num(lang, (net / field_ha * 100.0) if field_ha else 0, 1)} %"),
        (tr(lang, "ps_cop_non"), f"{fmt_num(lang, net, 1)} / {fmt_num(lang, non, 1)} ha"),
        (tr(lang, "ps_macchine"), f"{len(cards)} · {scale}"),
        (tr(lang, "ps_data"), f"{fmt_date(lang, now.date())} {now:%H:%M}"),
    ]
    return {"map_png": png, "pivots": cards, "centre": centre, "cells": cells,
            "rev": f"{rev} · {now:%Y-%m-%d}", "fmt": g["fmt"]}


def _real_plan(body, lay) -> tuple[dict, dict]:
    """Sostituisce layout e conteggi con il progetto realmente disegnato.

    Ritorna (geojson da disegnare, meta per scheda e titolo). Senza `plan_fc`
    restituisce il layout ricalcolato, come prima.
    """
    fc = body.plan_fc or {}
    feats = list(fc.get("features") or [])
    if not feats:
        return lay["geojson"], lay["meta"]

    # I canali arrivano a parte (sono livelli di rilievo, non del layout).
    for coords in (body.plan_canals or []):
        if coords and len(coords) >= 2:
            feats.append({"type": "Feature", "properties": {"kind": "canal"},
                          "geometry": {"type": "LineString", "coordinates": coords}})

    meta = dict(lay["meta"])
    pivots = [f for f in feats if (f.get("properties") or {}).get("kind") == "pivot"]
    net_ha = sum(_ring_area_ha((f.get("geometry") or {}).get("coordinates", [[]])[0]) for f in pivots)
    field_ha = meta.get("field_ha", 0.0) or 0.0

    old_net = meta.get("net_ha") or 0.0
    meta["n_pivots"] = len(pivots)
    meta["net_ha"] = net_ha
    if field_ha > 0:
        meta["packing_pct"] = net_ha / field_ha * 100.0
        meta["coverage_pct"] = net_ha / field_ha * 100.0
    # Il fabbisogno segue la superficie irrigata: si riscalano i totali, non i
    # valori unitari (che restano quelli del dimensionamento).
    if old_net > 0 and net_ha > 0:
        k = net_ha / old_net
        w = dict(meta.get("water") or {})
        for key in ("q_total_ls", "q_total_m3h", "vol_total_day_m3"):
            if w.get(key):
                w[key] = w[key] * k
        meta["water"] = w
    # Il progetto reale non ha fasi: una sola classe in legenda.
    meta["n_phases"] = 1
    meta["phases"] = []
    return {"type": "FeatureCollection", "features": feats}, meta



@router.post("/report")
def project_report(body: ReportIn, client=Depends(get_client), db: Session = Depends(get_db),
                   user: User = Depends(get_current_user)):
    # Il report registra una revisione sul progetto: dev'essere dell'organizzazione.
    if body.project_id:
        own_project(db, user, body.project_id)
    geom = body.geom.model_dump()
    transport = body.transport
    slope_max = body.slope_max_pct if body.slope_max_pct is not None \
        else TRANSPORT_SLOPE.get(transport, TRANSPORT_SLOPE["buried"])["max"]

    ring = geom["coordinates"][0]
    want_sheet = bool(body.include_sheet)
    want_plan = bool(body.include_plan)
    if not want_sheet and not want_plan:
        raise HTTPException(400, "Seleziona almeno una sezione da stampare.")
    has_real = bool((body.plan_fc or {}).get("features"))

    # Stampando la SOLA tavola di un progetto gia' disegnato non serve
    # ricalcolare il layout: della scheda non si usa nulla, e compute_layout su
    # un poligono di migliaia di ettari e' la parte piu' pesante dell'export.
    # Basta la superficie del campo, che si ricava dal poligono.
    if has_real and not want_sheet:
        lay = {"geojson": {"type": "FeatureCollection", "features": []},
               "meta": {"field_ha": _ring_area_ha(ring), "n_phases": 1, "phases": [],
                        "config": body.config, "radius_m": body.radius_m,
                        "net_ha": 0.0, "water": {}}}
        return _finish(body, geom, ring, lay, None, want_sheet, want_plan, db)

    layout_params = {
        "config": body.config, "radius_m": body.radius_m, "gap_m": body.gap_m,
        "transport": transport, "slope_max_pct": slope_max,
        "auto_orient": body.auto_orient, "canal_azimuth_deg": body.canal_azimuth_deg,
        "canal_flip": body.canal_flip,
        "only_suitable": body.only_suitable, "min_suitability": body.min_suitability,
        "date": body.date, "overhang_pct": body.overhang_pct,
        "n_phases": body.n_phases, "phase_order": body.phase_order,
        "kc_peak": body.kc_peak, "efficiency": body.efficiency, "hours_per_day": body.hours_per_day,
    }
    # scipy/scikit-image entrano in memoria solo se il layout va ricalcolato
    from analysis.layout import compute_layout
    try:
        lay = compute_layout(client, geom, layout_params)
        # le zone escluse (tratteggio in mappa) non vanno nella tavola stampata
        lay["geojson"]["features"] = [f for f in lay["geojson"]["features"]
                                      if (f.get("properties") or {}).get("kind") != "excluded"]
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Errore layout per la scheda: {e}")

    suit_meta = None
    if body.include_suitability and body.date:
        try:
            from analysis.suitability import compute_suitability
            sp = {"weights": body.suit_weights.model_dump(),
                  "slope_ideal_pct": TRANSPORT_SLOPE.get(transport, TRANSPORT_SLOPE["buried"])["ideal"],
                  "slope_max_pct": slope_max}
            suit_meta = compute_suitability(client, geom, body.date, sp)["meta"]
        except Exception:  # noqa: BLE001 — la scheda si genera comunque senza idoneità
            suit_meta = None

    return _finish(body, geom, ring, lay, suit_meta, want_sheet, want_plan, db)


def _finish(body, geom: dict, ring: list, lay: dict, suit_meta, want_sheet: bool,
            want_plan: bool, db=None):
    """Dal layout (vero o minimo) al PDF: disegno, composizione, risposta."""
    import gc
    from ..main import REV
    from analysis.report import layout_schematic_png, build_pdf

    lat0 = sum(p[1] for p in ring) / len(ring)
    info = {"project_name": body.project_name, "client_name": body.client_name, "notes": body.notes}
    lang = body.lang or "it"
    # Se il client manda il progetto reale (pivot e tubazioni disegnati a mano),
    # e' quello a fare testo: la tavola e i conteggi devono corrispondere a cio'
    # che l'utente vede sulla mappa, non a un layout ricalcolato.
    plan_gj, meta = _real_plan(body, lay)

    if not _EXPORT_LOCK.acquire(timeout=_EXPORT_WAIT_S):
        raise HTTPException(503, "Server occupato con un'altra esportazione. Riprova fra poco.")
    status: dict = {}
    try:
        kit = None
        png = b""
        if want_plan:
            # Con il progetto reale si stampa la TAVOLA A3; altrimenti si resta
            # sulla tavola A4 generata dal layout ricalcolato.
            kit = _sheet_kit(body, geom, plan_gj, meta, lang, f"v{REV}", status)
            if kit is not None and db is not None:
                # Il numero si assegna qui: la cella DATA · REV. del cartiglio
                # deve portarlo, quindi prima di comporre il PDF.
                from analysis.report_i18n import tr
                rev_n = _next_revision(db, body, kit, want_sheet, want_plan)
                if rev_n:
                    kit["cells"] = [
                        (lab, f"{val} · {tr_rev(lang, rev_n)}") if i == len(kit["cells"]) - 1
                        else (lab, val)
                        for i, (lab, val) in enumerate(kit["cells"])
                    ]
                    status["revision"] = rev_n
            if kit is None:
                png = layout_schematic_png(plan_gj, meta, lat0, lang=lang,
                                           field_geom=geom, status=status)
        pdf = build_pdf(info, meta.get("field_ha", 0.0), suit_meta, meta, png,
                        f"v{REV}", lang=lang, with_sheet=want_sheet, with_plan=want_plan,
                        sheet_kit=kit, extra_sections=body.extra_sections)
        # La mappa e il layout pesano decine di MB: si lasciano andare prima di
        # tenere in memoria anche il PDF finito.
        if kit:
            kit["map_png"] = b""
        kit = None; png = b""; plan_gj = None; lay = None
        gc.collect()
        _trim_memory()
    except HTTPException:
        raise
    except Exception as e:  # noqa: BLE001
        raise HTTPException(500, f"Errore generazione PDF: {e}")
    finally:
        _EXPORT_LOCK.release()

    fname = "".join(c if c.isalnum() or c in "-_" else "_" for c in body.project_name)[:40] or "scheda"
    return Response(content=pdf, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="scheda_{fname}.pdf"',
                             # Diagnostica: dice se l'ortofoto e' stata scaricata.
                             "X-Argus-Revision": str(status.get("revision", "")),
                             "X-Argus-Basemap": str(status.get("basemap", "none")),
                             "X-Argus-Basemap-Error": str(status.get("error", ""))[:180],
                             "Access-Control-Expose-Headers": "X-Argus-Revision, X-Argus-Basemap, X-Argus-Basemap-Error"})

@router.get("/revisions")
def list_revisions(project_id: int, area_id: int | None = None, limit: int = 50,
                   db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Storico delle revisioni esportate, dalla piu' recente."""
    own_project(db, user, project_id)
    import json
    from sqlalchemy import select
    from ..models import ExportRevision

    q = select(ExportRevision).where(ExportRevision.project_id == project_id)
    if area_id is not None:
        q = q.where(ExportRevision.area_id == area_id)
    rows = db.scalars(q.order_by(ExportRevision.n.desc()).limit(max(1, min(200, limit)))).all()
    out = []
    for r in rows:
        try:
            summary = json.loads(r.summary or "{}")
        except Exception:  # noqa: BLE001
            summary = {}
        out.append({"n": r.n, "area_id": r.area_id, "label": r.label, "fmt": r.fmt,
                    "lang": r.lang, "sections": r.sections, "summary": summary,
                    "created_at": r.created_at.isoformat() if r.created_at else None})
    return out


# ---------------------------------------------------------------------------
# Confronto tra varianti (PDF Nabu) e ortofoto per il file .ceres
# ---------------------------------------------------------------------------
from typing import Any  # noqa: E402

from pydantic import BaseModel, Field  # noqa: E402


class VariantsPdfIn(BaseModel):
    title: str = Field(max_length=200)
    subtitle: str = Field(default="", max_length=300)
    date: str = Field(default="", max_length=40)
    note: str = Field(default="", max_length=2000)
    columns: list[str] = Field(min_length=1, max_length=12)
    rows: list[dict[str, Any]] = Field(default_factory=list, max_length=60)
    qty_title: str = Field(default="", max_length=200)
    qty_rows: list[dict[str, Any]] = Field(default_factory=list, max_length=600)
    lang: str = "it"
    footer: str = Field(default="", max_length=200)


@router.post("/variants-pdf")
def variants_pdf(body: VariantsPdfIn, user: User = Depends(get_current_user)):
    from analysis.variants_pdf import build_variants_pdf
    from ..main import REV
    if not _EXPORT_LOCK.acquire(timeout=_EXPORT_WAIT_S):
        raise HTTPException(503, "Export occupato, riprova fra poco.")
    try:
        pdf = build_variants_pdf(body.title, body.subtitle, body.date, body.note, body.columns, body.rows,
                                 body.qty_title, body.qty_rows, REV, body.lang, body.footer)
    finally:
        _EXPORT_LOCK.release(); _trim_memory()
    return Response(pdf, media_type="application/pdf")


class OrthoIn(BaseModel):
    bbox: list[float] = Field(min_length=4, max_length=4)   # ovest, sud, est, nord (WGS84)
    ratio: float = Field(default=1.387, gt=0.2, lt=5)
    width_px: int = Field(default=1600, ge=400, le=2400)


@router.post("/ortho")
def ortho(body: OrthoIn, user: User = Depends(get_current_user)):
    """Ortofoto del riquadro per la planimetria del .ceres (Mercurius)."""
    from analysis.variants_pdf import ortho_for_bbox
    w, s, e, n = body.bbox
    if not (-180 <= w < e <= 180 and -85 <= s < n <= 85) or (e - w) > 0.6 or (n - s) > 0.6:
        raise HTTPException(400, "Riquadro non valido.")
    if not _EXPORT_LOCK.acquire(timeout=_EXPORT_WAIT_S):
        raise HTTPException(503, "Export occupato, riprova fra poco.")
    try:
        out = ortho_for_bbox(w, s, e, n, body.ratio, body.width_px)
    finally:
        _EXPORT_LOCK.release(); _trim_memory()
    if out is None:
        raise HTTPException(502, "Ortofoto non disponibile in questo momento.")
    return out


class TechAnnexIn(BaseModel):
    doc: dict[str, Any]


@router.post("/tech-annex")
def tech_annex(body: TechAnnexIn, user: User = Depends(get_current_user)):
    """Allegato tecnico dell'impianto: nessun prezzo (i prezzi stanno in Mercurius)."""
    from analysis.tech_annex import build_tech_annex
    from ..main import REV
    if not _EXPORT_LOCK.acquire(timeout=_EXPORT_WAIT_S):
        raise HTTPException(503, "Export occupato, riprova fra poco.")
    try:
        pdf = build_tech_annex(body.doc, REV)
    except ValueError as e:
        raise HTTPException(422, str(e))
    finally:
        _EXPORT_LOCK.release(); _trim_memory()
    return Response(pdf, media_type="application/pdf")


@router.get("/climate")
def site_climate(lat: float, lon: float, user: User = Depends(get_current_user)):
    """Normali climatici mensili del sito (NASA POWER, o stima sintetica senza rete) con l'ET₀ FAO-56
    Penman-Monteith: dati meteorologici della relazione tecnica."""
    from analysis.suitability import _get_climate_cached
    from analysis.eto import eto_year
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise HTTPException(422, "Coordinate non valide.")
    clim, elev = _get_climate_cached(lat, lon, True)
    out = eto_year(clim, elev, lat)
    r2 = lambda v: [round(float(x), 2) for x in v]  # noqa: E731
    out.update({"tmax": r2(clim["tmax"]), "tmin": r2(clim["tmin"]), "rh": r2(clim["rh"]), "wind": r2(clim["wind"]),
                "wdir": r2(clim["wdir"]) if clim.get("wdir") else None,
                "rs": r2(clim["rs"]), "elev": round(float(elev or 0), 1), "lat": lat, "lon": lon})
    return out


class SolarSheetIn(BaseModel):
    doc: dict[str, Any]


@router.post("/solar-sheet")
def solar_sheet(body: SolarSheetIn, user: User = Depends(get_current_user)):
    """Scheda in scala del campo fotovoltaico di un pivot solare (PDF A3)."""
    from analysis.solar_sheet import build_solar_sheet
    if not _EXPORT_LOCK.acquire(timeout=_EXPORT_WAIT_S):
        raise HTTPException(503, "Export occupato, riprova fra poco.")
    try:
        pdf = build_solar_sheet(body.doc)
    except (ValueError, KeyError, TypeError) as e:
        raise HTTPException(422, str(e))
    finally:
        _EXPORT_LOCK.release(); _trim_memory()
    return Response(pdf, media_type="application/pdf")


class ComponentSheetIn(BaseModel):
    doc: dict[str, Any]


@router.post("/component-sheet")
def component_sheet(body: ComponentSheetIn, client=Depends(get_client), user: User = Depends(get_current_user)):
    """Tavola di disegno di uno o più componenti (canale, strada, tubazione): PDF A3."""
    from analysis.component_sheet import build_component_sheet
    if not _EXPORT_LOCK.acquire(timeout=_EXPORT_WAIT_S):
        raise HTTPException(503, "Export occupato, riprova fra poco.")
    try:
        pdf = build_component_sheet(client, body.doc)
    except (ValueError, KeyError, TypeError) as e:
        raise HTTPException(422, str(e))
    finally:
        _EXPORT_LOCK.release(); _trim_memory()
    return Response(pdf, media_type="application/pdf")


class RelazioneIn(BaseModel):
    doc: dict[str, Any]
    bbox: list[float] | None = None     # riquadro della foto di copertina (ovest, sud, est, nord)


@router.post("/relazione")
def relazione(body: RelazioneIn, user: User = Depends(get_current_user)):
    """Relazione tecnica generale per il cliente (senza prezzi)."""
    import base64
    from analysis.explanatory_note import build_note
    from analysis.variants_pdf import ortho_for_bbox
    from ..main import REV
    if not _EXPORT_LOCK.acquire(timeout=_EXPORT_WAIT_S):
        raise HTTPException(503, "Export occupato, riprova fra poco.")
    try:
        cover = None
        if body.bbox and len(body.bbox) == 4:
            w, s, e, n = body.bbox
            if -180 <= w < e <= 180 and -85 <= s < n <= 85 and (e - w) <= 0.6 and (n - s) <= 0.6:
                try:
                    o = ortho_for_bbox(w, s, e, n, ratio=595.0 / (0.56 * 842.0), width_px=1800, quality=82)
                    if o:
                        cover = base64.b64decode(o["immagine"].split(",", 1)[1])
                except Exception:  # noqa: BLE001 — senza foto la copertina resta a tinta unita
                    cover = None
        pdf = build_note(body.doc, REV, cover)
    except ValueError as e:
        raise HTTPException(422, str(e))
    finally:
        _EXPORT_LOCK.release(); _trim_memory()
    return Response(pdf, media_type="application/pdf")


@router.get("/river")
def river_flow(lat: float, lon: float, basin: int = 1, client=Depends(get_client), user: User = Depends(get_current_user)):
    """Portata del fiume alla presa: tratti GEOGLOWS vicini corretti con la stazione misurata sullo stesso
    fiume, celle GloFAS vicine (serie giornaliera 2004-2023) e bacino che drena fino alla presa (rete
    GEOGLOWS sui fiumi della rete, altrimenti dal DEM), con le piogge mensili (NASA POWER)."""
    from analysis.river import glofas, basin as dem_basin
    from analysis.suitability import _get_climate_cached
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise HTTPException(422, "Coordinate non valide.")
    out: dict[str, Any] = {"lat": lat, "lon": lon}
    try:
        out["glofas"] = glofas(lat, lon, n=2, start="2004-01-01")   # 25 celle × 20 anni: ~3 volte meno peso sul limite di Open-Meteo
    except Exception as e:  # noqa: BLE001
        out["glofas"] = {"cells": [], "pick": -1, "error": str(e)[:200]}
    # GEOGLOWS v2: ogni fiume del mondo (bacino ≥ 1.000 km²), senza limiti di richieste, corretto con le stazioni
    try:
        from analysis.geoglows import at as geoglows_at
        out["geoglows"] = geoglows_at(lat, lon)
    except Exception as e:  # noqa: BLE001
        out["geoglows"] = {"cells": [], "pick": -1, "error": str(e)[:200]}
    if basin:
        try:
            b = dem_basin(client, lon, lat)
            out["basin"] = b
            clim, _el = _get_climate_cached(b["outlet"][1], b["outlet"][0], True)
            out["basin"]["rain_month_mm"] = [round(float(x), 1) for x in clim["rain"]]
        except Exception as e:  # noqa: BLE001
            out["basin"] = {"error": str(e)[:200]}
    # presa su un fiume della rete GEOGLOWS: il bacino vero è quello della rete (il DEM locale vede solo
    # la finestra attorno alla presa e si aggancia spesso a un fosso vicino)
    try:
        G = out.get("geoglows") or {}
        if basin and G.get("pick", -1) >= 0:
            c = G["cells"][G["pick"]]
            b = out.get("basin") or {}
            if not b.get("area_km2") or b["area_km2"] < 0.5 * c["area_km2"]:
                nb = {"area_km2": float(c["area_km2"]), "source": "geoglows", "dem_area_km2": b.get("area_km2"),
                      "truncated": False, "outlet": [c["lon"], c["lat"]], "ring": []}
                try:
                    clim, _el = _get_climate_cached(lat, lon, True)
                    nb["rain_month_mm"] = [round(float(x), 1) for x in clim["rain"]]
                    nb["rain_at"] = "presa"
                except Exception:  # noqa: BLE001
                    pass
                out["basin"] = nb
    except Exception:  # noqa: BLE001
        pass
    return out


@router.get("/river-extra")
def river_extra(lat: float, lon: float, user: User = Depends(get_current_user)):
    """Sul fiume della presa (rete GEOGLOWS): piogge medie del bacino a monte, previsione a 15 giorni
    e livelli dell'acqua dall'altimetria satellitare. Chiamata a parte perché più lenta (~15 s la prima volta)."""
    from concurrent.futures import ThreadPoolExecutor
    from analysis import geoglows as G
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise HTTPException(422, "Coordinate non valide.")
    near = [r for r in G.reaches_near(lat, lon, 3.0)]
    if not near:
        return {"reach": None}
    r = max(near, key=lambda x: x["area_km2"])
    i = r["i"]
    out: dict[str, Any] = {"reach": i, "area_km2": r["area_km2"]}
    def safe(fn, *a):
        try:
            return fn(*a)
        except Exception as e:  # noqa: BLE001
            return {"error": str(e)[:200]}
    with ThreadPoolExecutor(max_workers=3) as ex:
        fr = ex.submit(safe, G.basin_rain, i, lat, lon)
        ff = ex.submit(safe, G.forecast, i)
        fl = ex.submit(safe, G.levels, i)
        out["basin_rain"], out["forecast"], out["levels"] = fr.result(), ff.result(), fl.result()
    return out


def _median_slope(client, lat: float, lon: float, half_m: float = 400.0) -> float | None:
    """Pendenza mediana (%) del terreno in un quadrato di 800 m attorno al punto, dal DEM a 30 m."""
    import numpy as np
    from pyproj import Transformer
    from processing.geo_prep import utm_epsg
    try:
        epsg = utm_epsg(lon, lat)
        x, y = Transformer.from_crs(4326, epsg, always_xy=True).transform(lon, lat)
        n = int(2 * half_m / 30)
        z = np.asarray(client.fetch_dem([x - half_m, y - half_m, x + half_m, y + half_m], epsg, n, n), dtype=float)
        if z.size < 9 or not np.isfinite(z).any() or (np.nanmax(z) == 0 and np.nanmin(z) == 0):   # mare o nessun dato
            return None
        gy, gx = np.gradient(z, 30.0)
        s = np.hypot(gx, gy) * 100
        return float(np.nanmedian(s))
    except Exception:  # noqa: BLE001
        return None


@router.get("/soil")
def site_soil(lat: float, lon: float, client=Depends(get_client), user: User = Depends(get_current_user)):
    """Tessitura del suolo (SoilGrids, 0-30 cm), classe USDA, acqua disponibile, Ks e soglia di ruscellamento
    (intensità oltre la quale l'acqua non entra più e scorre in superficie), ridotta per la pendenza del DEM."""
    from analysis.soil import soil_at, runoff_threshold
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise HTTPException(422, "Coordinate non valide.")
    try:
        out = dict(soil_at(lat, lon))
        sl = _median_slope(client, lat, lon)
        run = runoff_threshold(out["usda"], out.get("ks_mmh", out["inf_mmh"]), sl)
        out.update({"slope_pct": None if sl is None else round(sl, 1), "run_mmh": run["run_mmh"], "slope_factor": run["slope_factor"]})
        return out
    except ValueError as e:
        raise HTTPException(404, str(e))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"SoilGrids non raggiungibile: {str(e)[:160]}")


class PivotNdviIn(BaseModel):
    pivots: list[dict[str, Any]] = Field(..., min_length=1, max_length=300)
    days: int = 120
    max_cloud: float = 30.0


@router.post("/pivot-edge")
def pivot_edge(body: PivotNdviIn, client=Depends(get_client), user: User = Depends(get_current_user)):
    """Copertura verde fuori dal bordo di ogni pivot (Sentinel-2): 36 settori da 10°, quota di pixel con
    NDVI ≥ 0,4 nella fascia da 20 a 300 m oltre il raggio. Serve a dire quali bordi danno su colture
    irrigate (riparati) e quali su terreno secco (esposti all'effetto bordo)."""
    from analysis.pivot_ndvi import pivots_edge_cover
    try:
        return pivots_edge_cover(client, body.pivots, days=max(10, min(365, body.days)), max_cloud=max(5.0, min(90.0, body.max_cloud)))
    except ValueError as e:
        raise HTTPException(404, str(e))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Sentinel-2 non disponibile: {str(e)[:200]}")


@router.post("/pivot-ndvi")
def pivot_ndvi(body: PivotNdviIn, client=Depends(get_client), user: User = Depends(get_current_user)):
    """NDVI per pivot dall'ultima scena Sentinel-2 poco nuvolosa: media, uniformità, zone deboli, anelli."""
    from analysis.pivot_ndvi import pivots_ndvi
    try:
        return pivots_ndvi(client, body.pivots, days=max(10, min(365, body.days)), max_cloud=max(5.0, min(90.0, body.max_cloud)))
    except ValueError as e:
        raise HTTPException(404, str(e))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Sentinel-2 non disponibile: {str(e)[:200]}")


class SoilPropsIn(BaseModel):
    geom: dict[str, Any]
    prop: str | None = None


def _soil_geom(g: dict[str, Any]) -> dict[str, Any]:
    if g.get("type") != "Polygon" or not g.get("coordinates") or len(g["coordinates"][0]) < 4:
        raise HTTPException(422, "Serve un poligono.")
    ring = g["coordinates"][0]
    span = max(max(p[0] for p in ring) - min(p[0] for p in ring), max(p[1] for p in ring) - min(p[1] for p in ring))
    if span > 0.5:
        raise HTTPException(422, "Area troppo grande per la lettura del suolo (oltre circa 50 km).")
    return g


@router.post("/soil-props")
def soil_props_ep(body: SoilPropsIn, user: User = Depends(get_current_user)):
    """pH, sostanza organica, N, P, K, CSC, tessitura, scheletro e profondità della roccia, senza campioni:
    iSDAsoil a 30 m in Africa (statistiche dentro il poligono), SoilGrids a 250 m altrove (punto centrale)."""
    from analysis.soilprops import soil_props
    try:
        return soil_props(_soil_geom(body.geom))
    except ValueError as e:
        raise HTTPException(404, str(e))
    except HTTPException:
        raise
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Banca dati del suolo non raggiungibile: {str(e)[:200]}")


SOIL_CMAP = {"ph": "RdYlBu", "clay_content": "YlOrBr", "sand_content": "YlOrBr", "silt_content": "YlOrBr",
             "stone_content": "Greys", "bedrock_depth": "viridis"}


@router.post("/soil-props/map")
def soil_props_map(body: SoilPropsIn, user: User = Depends(get_current_user)):
    """Carta della proprietà dentro il campo (iSDAsoil, 30 m, 0–20 cm): PNG trasparente fuori dal poligono."""
    import base64
    import io
    import numpy as np
    from PIL import Image
    from analysis.soilprops import ISDA_PROPS, isda_map, in_isda
    from processing.satellite_export import _cmap_stops, _get_cmap
    import matplotlib.colors as mcolors
    g = _soil_geom(body.geom)
    prop = body.prop or "ph"
    if prop not in ISDA_PROPS:
        raise HTTPException(422, "Proprietà sconosciuta.")
    ring = g["coordinates"][0]
    if not in_isda(sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)):
        raise HTTPException(404, "La carta a 30 m c'è solo in Africa (iSDAsoil).")
    try:
        v, bounds = isda_map(g, prop)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"iSDAsoil non raggiungibile: {str(e)[:200]}")
    fin = v[np.isfinite(v)]
    if fin.size == 0:
        raise HTTPException(404, "Nessun dato nel campo.")
    vmin, vmax = float(np.percentile(fin, 2)), float(np.percentile(fin, 98))
    # campo quasi uniforme: allarga la scala (pH almeno 1 unità, il resto almeno il 30 % della mediana),
    # così le piccole differenze di quantizzazione del dato non sembrano zone diverse
    span = 1.0 if prop == "ph" else max(0.3 * float(np.median(fin)), 1e-3)
    if vmax - vmin < span:
        mid = (vmax + vmin) / 2; vmin, vmax = mid - span / 2, mid + span / 2
    cmap = SOIL_CMAP.get(prop, "YlGn")
    rgba = (_get_cmap(cmap)(mcolors.Normalize(vmin, vmax, clip=True)(np.where(np.isfinite(v), v, vmin))) * 255).astype("uint8")
    rgba[..., 3] = np.where(np.isfinite(v), 215, 0)
    im = Image.fromarray(rgba, "RGBA")
    if max(im.size) < 400:                                  # pixel netti, non sfocati
        k = max(1, 400 // max(im.size)); im = im.resize((im.width * k, im.height * k), Image.NEAREST)
    buf = io.BytesIO(); im.save(buf, "PNG")
    return {"image": "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode(), "bounds": bounds,
            "meta": {"kind": "soil", "prop": prop, "unit": ISDA_PROPS[prop][1], "res_m": 30,
                     "scale": {"cmap": cmap, "vmin": round(vmin, 2), "vmax": round(vmax, 2), "colors": _cmap_stops(cmap)}}}


class SoilZonesIn(BaseModel):
    geom: dict[str, Any]
    parts: list[dict[str, Any]] | None = None
    k: int = 3


@router.post("/soil-zones")
def soil_zones_ep(body: SoilZonesIn, client=Depends(get_client), user: User = Depends(get_current_user)):
    """Zone omogenee senza campioni: composito di suolo nudo Sentinel-2, resa relativa negli anni e rilievo,
    raggruppati in 2–5 zone con superficie, valori medi e confidenza (in Africa anche pH, C, P, K, tessitura
    di iSDAsoil per zona). Il primo calcolo legge ~24 scene (20–40 s); cambiare il numero di zone è immediato."""
    from analysis.soilzones import soil_zones
    g = _soil_geom(body.geom)
    try:
        return soil_zones(client, g, k=max(2, min(5, body.k)), parts=body.parts or None)
    except ValueError as e:
        raise HTTPException(404, str(e))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Sentinel-2 non disponibile: {str(e)[:200]}")


class SoilMapIn(BaseModel):
    polys: list[dict[str, Any]]
    mode: str = "assoluta"
    pivots: list[dict[str, Any]] | None = None


@router.post("/soil-map")
def soil_map_ep(body: SoilMapIn, user: User = Depends(get_current_user)):
    """Carta consigliata del suolo per l'irrigazione su tutta l'area (iSDAsoil 30 m in Africa, SoilGrids
    250 m altrove): indice 0–100, classi assolute o quartili dell'area, ettari per classe e fattori limitanti.
    Con «pivots» restituisce anche il suolo sotto ogni pivot. È un consiglio, non una scelta automatica."""
    import base64
    from analysis.soilmap import map_png, pivot_soil, rel_thresholds, soil_map, summary
    polys = [p for p in body.polys if p.get("type") == "Polygon" and p.get("coordinates")]
    if not polys:
        raise HTTPException(422, "Serve almeno un poligono.")
    try:
        G = soil_map(polys)
    except ValueError as e:
        raise HTTPException(422, str(e))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Banca dati del suolo non raggiungibile: {str(e)[:200]}")
    tr = G["tr"]
    bounds = [[tr.f + G["h"] * tr.e, tr.c], [tr.f, tr.c + G["w"] * tr.a]]
    rel = body.mode == "relativa"
    return {"image": "data:image/png;base64," + base64.b64encode(map_png(G, rel)).decode(), "bounds": bounds,
            "summary": summary(G), "mode": "relativa" if rel else "assoluta", "thresholds": rel_thresholds(G) if rel else [75, 60, 45],
            "pivots": pivot_soil(G, body.pivots) if body.pivots else []}


class ZoneSeasonIn(BaseModel):
    geom: dict[str, Any]
    parts: list[dict[str, Any]] | None = None
    k: int = 3
    days: int = 150


@router.post("/soil-zones/season")
def soil_zones_season(body: ZoneSeasonIn, client=Depends(get_client), user: User = Depends(get_current_user)):
    """Andamento della coltura per zona nella stagione (NDVI Sentinel-2 delle ultime scene per zona, contro la
    media del campo) con le zone in ritardo."""
    from analysis.soilzones import zone_season
    g = _soil_geom(body.geom)
    try:
        return zone_season(client, g, k=max(2, min(5, body.k)), parts=body.parts or None, days=max(30, min(365, body.days)))
    except ValueError as e:
        raise HTTPException(404, str(e))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Sentinel-2 non disponibile: {str(e)[:200]}")
