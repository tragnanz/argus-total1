"""CRUD dei livelli salvati del progetto (canali, pivot, altre strutture).

I livelli sono ri-editabili: il frontend salva geometria/parametri in `data`
(JSON) e li ricarica per rimetterli in modifica sulla mappa."""
from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Project, ProjectLayer, User
from ..security import get_current_user
from ..access import own_layer, own_project
from .. import variants as vr
from ..authorship import touch
from ..schemas import LayerIn, LayerOut, LayerPatch

router = APIRouter(prefix="/api", tags=["layers"])


def _out(x: ProjectLayer) -> LayerOut:
    return LayerOut(id=x.id, project_id=x.project_id, kind=x.kind, name=x.name,
                    data=json.loads(x.data), created_at=x.created_at)


@router.get("/projects/{project_id}/layers", response_model=list[LayerOut])
def list_layers(project_id: int, field: int | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = own_project(db, user, project_id)
    rows = db.scalars(
        select(ProjectLayer).where(ProjectLayer.project_id == project_id)
        .order_by(ProjectLayer.created_at.desc())
    ).all()
    if field is None:
        return [_out(x) for x in rows]
    sc, out = vr.Scope(db, p, field), []
    for x in rows:
        o = _out(x)
        if x.kind != "variant":
            o.data = vr.scoped_data(x.kind, o.data, sc)
        out.append(o)
    return out


@router.post("/layers", response_model=LayerOut, status_code=201)
def create_layer(body: LayerIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    try:
        p = own_project(db, user, body.project_id)
    except HTTPException:
        raise HTTPException(400, "Progetto inesistente") from None
    x = ProjectLayer(project_id=body.project_id, kind=body.kind, name=body.name,
                     data=json.dumps(body.data))
    touch(p, user)
    db.add(x); db.commit(); db.refresh(x)
    return _out(x)


@router.patch("/layers/{layer_id}", response_model=LayerOut)
def update_layer(layer_id: int, body: LayerPatch, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    x = own_layer(db, user, layer_id)
    if body.name is not None:
        x.name = body.name
    if body.data is not None:
        x.data = json.dumps(body.data)
    touch(db.get(Project, x.project_id), user)
    db.commit(); db.refresh(x)
    return _out(x)


@router.delete("/layers/{layer_id}", status_code=204)
def delete_layer(layer_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    x = own_layer(db, user, layer_id)
    touch(db.get(Project, x.project_id), user)
    db.delete(x); db.commit()
