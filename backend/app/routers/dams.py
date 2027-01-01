"""Siti consigliati per piccole dighe in terra attorno ai campi (pagina Dighe)."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import get_client
from ..models import User
from ..schemas import GeoPolygon
from ..security import charge, get_current_user

router = APIRouter(prefix="/api", tags=["dams"])


class DamsIn(BaseModel):
    fields: list[GeoPolygon] = Field(min_length=1, max_length=200)
    radius_m: float = Field(default=3000, ge=300, le=15000)
    max_h: float = Field(default=10, ge=2, le=20)
    max_len_m: float = Field(default=400, ge=50, le=1500)
    min_catch_ha: float = Field(default=25, ge=2, le=5000)
    max_catch_km2: float = Field(default=30, ge=0.1, le=2000)
    runoff_c: Optional[float] = Field(default=None, ge=0.02, le=0.9)
    need_m3_ha: float = Field(default=6000, ge=100, le=40000)
    n_sites: int = Field(default=6, ge=1, le=15)
    # dimensionamento dell'invaso: coltura (Kc), ettari da irrigare, settimane di servizio
    kc: float = Field(default=1.15, ge=0.2, le=1.5)
    ha: Optional[float] = Field(default=None, ge=0.1, le=100000)
    weeks: int = Field(default=12, ge=0, le=52)
    eff: float = Field(default=0.85, ge=0.3, le=1.0)
    start_month: Optional[int] = Field(default=None, ge=1, le=12)
    # fabbisogno già calcolato dai campi (coltura e stagione di ognuno): sostituisce kc/ha/weeks
    need_m3: Optional[float] = Field(default=None, ge=0, le=1e10)
    need_months: Optional[list[int]] = Field(default=None, max_length=12)
    need_peak_m3_day: Optional[float] = Field(default=None, ge=0, le=1e9)
    need_month_m3: Optional[list[float]] = Field(default=None, min_length=12, max_length=12)
    soil: str = Field(default="loam", pattern="^(sand|loam|clay|rock)$")
    inside: bool = True
    placement: Optional[str] = Field(default=None, pattern="^(in|out|both)$")


class DamsAtIn(DamsIn):
    # diga in un punto segnato dall'utente, oppure invaso disegnato (anello lon/lat)
    point: Optional[list[float]] = Field(default=None, min_length=2, max_length=2)
    ring: Optional[list[list[float]]] = Field(default=None, min_length=4, max_length=2000)
    axis: Optional[list[list[float]]] = Field(default=None, min_length=2, max_length=200)
    snap: bool = True
    flood: bool = False       # diga già scelta (Argus Origin): vale anche se l'invaso occupa parte dei campi


def _need(body, clim, fields, lat):
    need = None
    if body.need_m3 and body.need_months:
        mons = [m for m in body.need_months if 1 <= m <= 12] or list(range(1, 13))
        md = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
        eto = list((clim or {}).get("eto_month_mm") or [140.0] * 12)
        ha = body.ha or 1.0
        days = sum(md[m - 1] for m in mons)
        need = {"m3": round(body.need_m3), "mm": round(body.need_m3 / max(ha, 0.01) / 10.0, 1), "ha": round(ha, 2),
                "weeks": max(1, round(days / 7)), "kc": None, "eff": body.eff, "month_from": mons[0], "month_to": mons[-1],
                "peak_mm_day": round((body.need_peak_m3_day or 0) / max(ha, 0.01) / 10.0, 2),
                "eto_window_mm": round(sum(eto[m - 1] for m in mons), 1), "source": "fields",
                "month_m3": [float(x) for x in body.need_month_m3] if body.need_month_m3 else
                [body.need_m3 * md[k] / days if (k + 1) in mons else 0.0 for k in range(12)]}
    elif body.weeks > 0:
        from analysis.dams import service_need
        ha = body.ha
        if not ha:
            from pyproj import Geod
            g = Geod(ellps="WGS84")
            ha = sum(abs(g.polygon_area_perimeter([p[0] for p in f["coordinates"][0]], [p[1] for p in f["coordinates"][0]])[0]) for f in fields) / 10000.0
        need = service_need(clim, body.kc, body.weeks, body.eff, ha, body.start_month)
    return need


def _climate_and_need(body, fields):
    pts = [p for f in fields for p in f["coordinates"][0]]
    lon = sum(p[0] for p in pts) / len(pts); lat = sum(p[1] for p in pts) / len(pts)
    clim = None
    try:
        from analysis.eto import eto_year
        from analysis.suitability import _get_climate_cached
        c, elev = _get_climate_cached(lat, lon, True)
        clim = eto_year(c, elev, lat)
    except Exception:  # noqa: BLE001
        clim = None
    return clim, _need(body, clim, fields, lat)


@router.post("/dams/assess")
def dams_assess(body: DamsAtIn, client=Depends(get_client), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Consiglio sulle dimensioni di una diga nel punto segnato o di un invaso disegnato."""
    from analysis.dams import assess_pond, find_dam_sites
    if not body.point and not body.ring and not body.axis:
        raise HTTPException(422, "Serve un punto o un confine")
    charge(db, user)
    fields = [f.model_dump() for f in body.fields]
    clim, need = _climate_and_need(body, fields)
    try:
        if body.ring:
            out = assess_pond(client, body.ring, fields, climate=clim, need=need, soil=body.soil, runoff_c=body.runoff_c)
            out["kind"] = "pond"
        else:
            out = find_dam_sites(client, fields, radius_m=body.radius_m, max_h=body.max_h, max_len_m=body.max_len_m,
                                 min_catch_ha=body.min_catch_ha, max_catch_km2=body.max_catch_km2, runoff_c=body.runoff_c,
                                 n_sites=1, need_m3_ha=body.need_m3_ha, climate=clim, need=need, soil=body.soil,
                                 at=(body.point[0], body.point[1]) if body.point else None, snap=body.snap, axis=body.axis, flood=body.flood)
            out["kind"] = "dam"
    except ValueError as e:
        raise HTTPException(422, str(e))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Errore nella valutazione: {e}")
    out["rain_month_mm"] = [round(float(v), 1) for v in (clim or {}).get("rain_month_mm") or []]
    return out


@router.post("/dams/model")
def dams_model(body: DamsAtIn, client=Depends(get_client), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Terreno di un'area disegnata (rettangolo o poligono) per la pagina «Modella»."""
    from analysis.dams import model_ground
    if not body.ring or len(body.ring) < 4:
        raise HTTPException(422, "Serve l'area: un rettangolo o un poligono")
    charge(db, user)
    fields = [f.model_dump() for f in body.fields]
    clim, need = _climate_and_need(body, fields)
    try:
        return model_ground(client, body.ring, climate=clim, need=need, soil=body.soil, runoff_c=body.runoff_c)
    except ValueError as e:
        raise HTTPException(422, str(e))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Errore nella lettura del terreno: {e}")


class SpillIn(BaseModel):
    axis: list[list[float]] = Field(min_length=2, max_length=50)
    lake: list[list[float]] = Field(min_length=4, max_length=2000)
    z_fsl: float = Field(ge=-500, le=6000)
    z_crest: float = Field(ge=-500, le=6000)
    width: float = Field(default=10, ge=2, le=400)
    dn: float = Field(default=2.5, ge=1, le=6)
    b: float = Field(default=3, ge=1, le=20)
    point: Optional[list[float]] = Field(default=None, min_length=2, max_length=2)


@router.post("/dams/spillway")
def dams_spillway(body: SpillIn, client=Depends(get_client), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Dove mettere il troppo pieno della diga e per dove far scendere lo scolo."""
    from analysis.spillway import spillway_options
    if body.z_crest <= body.z_fsl:
        raise HTTPException(422, "Il coronamento deve stare sopra l'acqua")
    charge(db, user)
    try:
        return spillway_options(client, body.axis, body.lake, body.z_fsl, body.z_crest, body.width, dn=body.dn, b=body.b, point=body.point)
    except ValueError as e:
        raise HTTPException(422, str(e))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Errore nella lettura del terreno: {e}")


@router.post("/dams")
def dams(body: DamsIn, client=Depends(get_client), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    from analysis.dams import find_dam_sites
    charge(db, user)
    fields = [f.model_dump() for f in body.fields]
    clim, need = _climate_and_need(body, fields)
    try:
        out = find_dam_sites(client, fields, radius_m=body.radius_m, max_h=body.max_h, max_len_m=body.max_len_m,
                             min_catch_ha=body.min_catch_ha, max_catch_km2=body.max_catch_km2,
                             runoff_c=body.runoff_c, n_sites=body.n_sites, need_m3_ha=body.need_m3_ha,
                             climate=clim, need=need, soil=body.soil, inside=body.inside, placement=body.placement)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Errore ricerca siti per dighe: {e}")
    out["rain_month_mm"] = [round(float(v), 1) for v in (clim or {}).get("rain_month_mm") or []]
    return out
