"""Endpoint layout automatico dei pivot + dimensionamento idrico (Milestone 3)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..deps import get_client
from ..db import get_db
from ..models import User
from ..security import charge, get_current_user
from ..schemas import LayoutIn, LayoutOut, ZonesIn

from analysis.layout import compute_layout, excluded_zones

router = APIRouter(prefix="/api/layout", tags=["layout"])


@router.post("", response_model=LayoutOut)
def layout(body: LayoutIn, client=Depends(get_client), user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    charge(db, user)
    params = {
        "config": body.config, "radius_m": body.radius_m, "gap_m": body.gap_m,
        "transport": body.transport,
        "auto_orient": body.auto_orient, "canal_azimuth_deg": body.canal_azimuth_deg,
        "canal_flip": body.canal_flip,
        "only_suitable": body.only_suitable, "min_suitability": body.min_suitability,
        "date": body.date, "overhang_pct": body.overhang_pct,
        "n_phases": body.n_phases, "phase_order": body.phase_order,
        "kc_peak": body.kc_peak, "efficiency": body.efficiency,
        "hours_per_day": body.hours_per_day,
        "roads": body.roads, "clear_road_m": body.clear_road_m,
        "min_pivot_pct": body.min_pivot_pct, "fill_full": body.fill_full, "free_layout": body.free_layout, "soft_boxes": body.soft_boxes, "canal_rows": body.canal_rows, "canal_corridor_m": body.canal_corridor_m,
        "pivot_slope_max_pct": body.pivot_slope_max_pct, "pivot_slope_tol_pct": body.pivot_slope_tol_pct,
        "dem": body.dem, "dem_smooth_m": body.dem_smooth_m,
    }
    if body.slope_max_pct is not None:
        params["slope_max_pct"] = body.slope_max_pct
    if body.slope_ideal_pct is not None:
        params["slope_ideal_pct"] = body.slope_ideal_pct
    try:
        out = compute_layout(client, body.geom.model_dump(), params)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Errore layout: {e}")
    return LayoutOut(**out)


@router.post("/zones")
def zones(body: ZonesIn, client=Depends(get_client), user: User = Depends(get_current_user)):
    """Zone rosse del campo: senza addebito, si richiama riaprendo il progetto."""
    try:
        return excluded_zones(client, body.geom.model_dump(), body.model_dump(exclude={"geom"}))
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Errore zone: {e}") from None
