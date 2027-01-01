"""CRUD gerarchia Cliente → Progetto → Area di progetto."""
from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Area, Client, Project, ProjectLayer, User
from ..security import get_current_user
from .field import keep_field_data
from .. import push
from ..authorship import born, named, settings_changed, touch
from ..access import own_area, own_client, own_project, visible_projects_query
from ..schemas import (TreeIn, TreeOut, AreaIn, AreaOut, AreaPatch, ClientIn, ClientOut,
                       ClientPatch, ProjectIn, ProjectOut, ProjectPatch)

router = APIRouter(prefix="/api", tags=["projects"])


def _area_out(a: Area) -> AreaOut:
    return AreaOut(
        id=a.id, project_id=a.project_id,
        parent_area_id=getattr(a, "parent_area_id", None),
        kind=getattr(a, "kind", None) or "field",
        name=a.name,
        geojson=json.loads(a.geojson), area_ha=a.area_ha, created_at=a.created_at)


# ---------------- Clienti ----------------
@router.get("/clients", response_model=list[ClientOut])
def list_clients(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    # Isolamento per organizzazione: ogni utente vede solo i clienti della propria org.
    return db.scalars(
        select(Client).where(Client.organization_id == user.organization_id).order_by(Client.name)
    ).all()


@router.post("/clients", response_model=ClientOut, status_code=201)
def create_client(body: ClientIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = Client(name=body.name, notes=body.notes, organization_id=user.organization_id)
    db.add(c); db.commit(); db.refresh(c)
    return c


@router.patch("/clients/{client_id}", response_model=ClientOut)
def update_client(client_id: int, body: ClientPatch, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = own_client(db, user, client_id)
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(c, k, v)
    db.commit(); db.refresh(c)
    return c


@router.delete("/clients/{client_id}", status_code=204)
def delete_client(client_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    # Solo clienti della propria organizzazione: la cancellazione elimina a
    # cascata tutti i suoi progetti.
    c = own_client(db, user, client_id)
    db.delete(c); db.commit()


# ---------------- Progetti ----------------
@router.get("/projects", response_model=list[ProjectOut])
def list_projects(client_id: int | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    q = visible_projects_query(user).order_by(Project.created_at.desc())
    if client_id is not None:
        own_client(db, user, client_id)
        q = q.where(Project.client_id == client_id)
    return named(db, list(db.scalars(q).all()))


@router.post("/projects", response_model=ProjectOut, status_code=201)
def create_project(body: ProjectIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if body.client_id is not None:
        try:
            own_client(db, user, body.client_id)
        except HTTPException:
            raise HTTPException(400, "Cliente inesistente") from None
    p = Project(name=body.name, client_id=body.client_id, organization_id=user.organization_id,
                description=body.description, crop=body.crop)
    born(p, user)
    db.add(p); db.commit(); db.refresh(p)
    return named(db, [p])[0]


@router.get("/projects/{project_id}", response_model=ProjectOut)
def get_project(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return named(db, [own_project(db, user, project_id)])[0]


def project_settings(p: Project) -> dict:
    return dict(p.settings)


@router.patch("/projects/{project_id}", response_model=ProjectOut)
def update_project(project_id: int, body: ProjectPatch, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = own_project(db, user, project_id)
    data = body.model_dump(exclude_unset=True)
    if data.get("client_id") is not None:
        try:
            own_client(db, user, data["client_id"])
        except HTTPException:
            raise HTTPException(400, "Cliente inesistente") from None
    patch_settings = data.pop("settings", None)
    if any(getattr(p, k) != v for k, v in data.items()):
        touch(p, user)
    for k, v in data.items():
        setattr(p, k, v)
    if patch_settings is not None:
        cur = project_settings(p)
        old = json.loads(json.dumps(cur))
        keep_field_data(cur, patch_settings)
        for k, v in patch_settings.items():
            if v is None:
                cur.pop(k, None)
            else:
                cur[k] = v
        raw = json.dumps(cur, ensure_ascii=False)
        if len(raw) > 2_000_000:
            raise HTTPException(413, "Impostazioni di progetto troppo grandi")
        p.settings_json = raw
        push.queue(db, p.id, user.id, "changed", {k: 1 for k in sorted(push.settings_diff(old, cur))})
        if settings_changed(old, cur):
            touch(p, user)
    db.commit(); db.refresh(p)
    return named(db, [p])[0]


@router.delete("/projects/{project_id}", status_code=204)
def delete_project(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = own_project(db, user, project_id)
    db.delete(p); db.commit()


# ---------------- Aree di progetto ----------------
@router.get("/projects/{project_id}/areas", response_model=list[AreaOut])
def list_areas(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    own_project(db, user, project_id)
    rows = db.scalars(
        select(Area).where(Area.project_id == project_id).order_by(Area.created_at.desc())
    ).all()
    return [_area_out(a) for a in rows]


@router.post("/areas", response_model=AreaOut, status_code=201)
def create_area(body: AreaIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    try:
        p = own_project(db, user, body.project_id)
    except HTTPException:
        raise HTTPException(400, "Progetto inesistente") from None
    if body.parent_area_id is not None:
        parent = db.get(Area, body.parent_area_id)
        if not parent or parent.project_id != body.project_id:
            raise HTTPException(400, "Area padre inesistente o di un altro progetto")
    a = Area(project_id=body.project_id, name=body.name,
             geojson=body.geojson.model_dump_json(), area_ha=body.area_ha,
             parent_area_id=body.parent_area_id, kind=body.kind or "field")
    touch(p, user)
    db.add(a); db.commit(); db.refresh(a)
    return _area_out(a)


def _resolve_refs(x, ids: dict[int, int]):
    """Sostituisce "@ref:N" (valori e chiavi) con l'id dell'area salvata; se manca, None."""
    def one(s: str):
        return ids.get(int(s[5:]))
    if isinstance(x, str):
        return one(x) if x.startswith("@ref:") else x
    if isinstance(x, list):
        return [_resolve_refs(v, ids) for v in x]
    if isinstance(x, dict):
        out = {}
        for k, v in x.items():
            if k.startswith("@ref:"):
                i = one(k)
                if i is None:
                    continue
                k = str(i)
            out[k] = _resolve_refs(v, ids)
        return out
    return x


@router.put("/projects/{project_id}/tree", response_model=TreeOut)
def save_tree(project_id: int, body: TreeIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Salva campi e livelli in UNA transazione: o passa tutto o non cambia niente.

    I campi già salvati si aggiornano tenendo il loro id: un salvataggio interrotto
    o due finestre aperte non possono più lasciare due copie degli stessi campi."""
    p = own_project(db, user, project_id)
    # un salvataggio alla volta per progetto
    db.execute(select(Project.id).where(Project.id == project_id).with_for_update())
    if len({a.ref for a in body.areas}) != len(body.areas):
        raise HTTPException(400, "Riferimenti ripetuti")
    areas_of = select(Area).where(Area.project_id == project_id)
    layers_of = select(ProjectLayer).where(ProjectLayer.project_id == project_id)
    cur = {a.id: a for a in db.scalars(areas_of).all()}
    before = push.snapshot(cur.values(), db.scalars(layers_of).all())
    ids: dict[int, int] = {}
    used: set[int] = set()
    same: set[tuple[str, str]] = set()
    for n in body.areas:
        parent = None
        if n.parent_ref is not None:
            parent = ids.get(n.parent_ref)
            if parent is None:
                raise HTTPException(400, "Area padre inesistente")
        a = cur.get(n.id) if n.id is not None and n.id not in used else None
        gj = n.geojson.model_dump_json()
        if a is None:
            a = Area(project_id=project_id)
            db.add(a)
        a.name, a.geojson, a.area_ha, a.kind, a.parent_area_id = n.name, gj, n.area_ha, n.kind or "field", parent
        db.flush()
        ids[n.ref] = a.id
        used.add(a.id)
        same.add((n.name, gj))
    # Via i campi tolti in questa finestra e le copie identiche di quelli appena
    # salvati; un campo aggiunto da un'altra finestra, che questa non ha mai visto, resta.
    known = set(body.known)
    drop = {i for i, a in cur.items() if i not in used and (i in known or (a.name, a.geojson) in same)}
    for i, a in cur.items():
        if i not in used and i not in drop and a.parent_area_id in drop:
            a.parent_area_id = None
    for i in drop:
        cur[i].parent_area_id = None
    db.flush()
    for i in drop:
        db.delete(cur[i])
    kinds = set(body.replace_kinds) | {x.kind for x in body.layers}
    for x in db.scalars(select(ProjectLayer).where(ProjectLayer.project_id == project_id)).all():
        if x.kind in kinds:
            db.delete(x)
    for x in body.layers:
        db.add(ProjectLayer(project_id=project_id, kind=x.kind, name=x.name,
                            data=json.dumps(_resolve_refs(x.data, ids))))
    db.flush()
    what = push.diff(before, push.snapshot(db.scalars(areas_of).all(), db.scalars(layers_of).all()))
    push.queue(db, project_id, user.id, "changed", {k: 1 for k in sorted(what)})
    if what:
        touch(p, user)
    db.commit()
    return TreeOut(ids=ids)


@router.get("/areas/{area_id}", response_model=AreaOut)
def get_area(area_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    a = own_area(db, user, area_id)
    return _area_out(a)


@router.patch("/areas/{area_id}", response_model=AreaOut)
def update_area(area_id: int, body: AreaPatch, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    a = own_area(db, user, area_id)
    data = body.model_dump(exclude_unset=True)
    if "name" in data:
        a.name = data["name"]
    if "area_ha" in data:
        a.area_ha = data["area_ha"]
    if body.geojson is not None:
        a.geojson = body.geojson.model_dump_json()
    touch(a.project, user)
    db.commit(); db.refresh(a)
    return _area_out(a)


@router.delete("/areas/{area_id}", status_code=204)
def delete_area(area_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    a = own_area(db, user, area_id)
    # elimina anche le eventuali sotto-aree (il FK cascade non è garantito su
    # tutti i backend, es. SQLite senza PRAGMA foreign_keys).
    for child in db.scalars(select(Area).where(Area.parent_area_id == area_id)).all():
        db.delete(child)
    touch(a.project, user)
    db.delete(a); db.commit()
