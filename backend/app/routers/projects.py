"""CRUD gerarchia Cliente → Progetto → Area di progetto."""
from __future__ import annotations

import json

from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session
from pydantic import BaseModel, Field

from ..db import get_db
from ..models import Area, Client, OriginSearch, Project, ProjectLayer, User, Variant
from ..security import get_current_user
from .field import keep_field_data
from .registry import has_smart
from .. import push
from .. import variants as vr
from ..authorship import born, can_edit, named, settings_changed, touch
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
    can_edit(user)
    c = Client(name=body.name, notes=body.notes, organization_id=user.organization_id)
    db.add(c); db.commit(); db.refresh(c)
    return c


@router.patch("/clients/{client_id}", response_model=ClientOut)
def update_client(client_id: int, body: ClientPatch, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = own_client(db, user, client_id)
    can_edit(user)
    for k, v in body.model_dump(exclude_unset=True).items():
        setattr(c, k, v)
    db.commit(); db.refresh(c)
    return c


@router.delete("/clients/{client_id}", status_code=204)
def delete_client(client_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    # Solo clienti della propria organizzazione: la cancellazione elimina a
    # cascata tutti i suoi progetti.
    c = own_client(db, user, client_id)
    can_edit(user)
    for p in c.projects:
        _keep_smart(p)
    for p in c.projects:
        _free_searches(db, p)
    db.delete(c); db.commit()


def _keep_smart(p: Project) -> None:
    """Il progetto è comune ai programmi: da qui non si cancella il lavoro fatto in Argus Smart."""
    if has_smart(p):
        raise HTTPException(409, "Il progetto ha campi in Argus Smart: eliminali prima da lì.")


def _free_searches(db: Session, p: Project) -> None:
    db.execute(update(OriginSearch).where(OriginSearch.project_id == p.id).values(project_id=None))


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
    db.add(p); db.flush()
    db.execute(delete(Variant).where(Variant.project_id == p.id))      # SQLite riusa gli id dei progetti eliminati
    db.commit(); db.refresh(p)
    return named(db, [p])[0]


@router.get("/projects/{project_id}", response_model=ProjectOut)
def get_project(project_id: int, field: int | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return _project_out(db, own_project(db, user, project_id), field)


def _project_out(db: Session, p: Project, field: int | None) -> ProjectOut:
    """Il progetto com'è visto da un campo: nome e dati suoi, impostazioni del campo."""
    out = ProjectOut.model_validate(named(db, [p])[0])
    if field is not None:
        out.settings = vr.view_settings(p, vr.Scope(db, p, field))
    return out


def project_settings(p: Project) -> dict:
    return dict(p.settings)


@router.patch("/projects/{project_id}", response_model=ProjectOut)
def update_project(project_id: int, body: ProjectPatch, field: int | None = None, x_variant: str | None = Header(None), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = own_project(db, user, project_id)
    data = body.model_dump(exclude_unset=True)
    if data.get("client_id") is not None:
        try:
            own_client(db, user, data["client_id"])
        except HTTPException:
            raise HTTPException(400, "Cliente inesistente") from None
    patch_settings = data.pop("settings", None)
    if patch_settings is not None:
        db.execute(select(Project.id).where(Project.id == p.id).with_for_update())
        db.refresh(p)
        vr.check_key(db, p.id, field, x_variant)
    if any(getattr(p, k) != v for k, v in data.items()):
        touch(p, user)
    for k, v in data.items():
        setattr(p, k, v)
    if patch_settings is not None:
        sc = vr.Scope(db, p, field) if field is not None else None
        cur = vr.view_settings(p, sc) if sc else project_settings(p)
        old = json.loads(json.dumps(cur))
        keep_field_data(cur, patch_settings)
        for k, v in patch_settings.items():
            if v is None:
                cur.pop(k, None)
            else:
                cur[k] = v
        if sc:
            changed = vr.save_scoped(p, sc, old, cur)
        else:
            raw = json.dumps(cur, ensure_ascii=False)
            if len(raw) > 2_000_000:
                raise HTTPException(413, "Impostazioni di progetto troppo grandi")
            p.settings_json = raw
            vr.spread(db, p)
            changed = settings_changed(old, cur)
        push.queue(db, p.id, user.id, "changed", {k: 1 for k in sorted(push.settings_diff(old, cur))})
        if changed:
            touch(p, user)
        else:
            can_edit(user)
    db.commit(); db.refresh(p)
    return _project_out(db, p, field)


@router.delete("/projects/{project_id}", status_code=204)
def delete_project(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = own_project(db, user, project_id)
    can_edit(user)
    _keep_smart(p)
    _free_searches(db, p)
    db.execute(delete(Variant).where(Variant.project_id == p.id))
    db.delete(p); db.commit()


# ---------------- Aree di progetto ----------------
@router.get("/projects/{project_id}/areas", response_model=list[AreaOut])
def list_areas(project_id: int, field: int | None = None, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = own_project(db, user, project_id)
    if field is not None:
        sc = vr.Scope(db, p, field)
        return [_area_out(a) for a in sc.areas if a.id in sc.ids]
    rows = vr.live_areas(db, project_id)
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
def save_tree(project_id: int, body: TreeIn, field: int | None = None, x_variant: str | None = Header(None), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Salva campi e livelli in UNA transazione: o passa tutto o non cambia niente.

    I campi già salvati si aggiornano tenendo il loro id: un salvataggio interrotto
    o due finestre aperte non possono più lasciare due copie degli stessi campi."""
    p = own_project(db, user, project_id)
    # un salvataggio alla volta per progetto
    db.execute(select(Project.id).where(Project.id == project_id).with_for_update())
    vr.check_key(db, project_id, field, x_variant)
    can_edit(user)
    sc = vr.Scope(db, p, field) if field is not None else None
    if len({a.ref for a in body.areas}) != len(body.areas):
        raise HTTPException(400, "Riferimenti ripetuti")
    areas_of = select(Area).where(Area.project_id == project_id, Area.parked == 0)
    layers_of = select(ProjectLayer).where(ProjectLayer.project_id == project_id)
    cur = {a.id: a for a in db.scalars(areas_of).all()}
    # un campo eliminato e poi ripreso con «annulla» può essere stato solo messo da parte
    want = {n.id for n in body.areas if n.id is not None} - set(cur)
    for a in db.scalars(select(Area).where(Area.project_id == project_id, Area.id.in_(want))).all() if want else []:
        a.parked = 0
        cur[a.id] = a
    before = push.snapshot(cur.values(), db.scalars(layers_of).all())
    roots0 = {a.id for a in cur.values() if a.parent_area_id is None}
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
    drop = {i for i, a in cur.items() if i not in used and (i in known or ((sc is None or i in sc.ids) and (a.name, a.geojson) in same))}
    for i, a in cur.items():
        if i not in used and i not in drop and a.parent_area_id in drop:
            a.parent_area_id = None
    for i in drop:
        cur[i].parent_area_id = None
    db.flush()
    for i in drop:
        vr.drop_area(db, cur[i])
    db.flush()
    kinds = set(body.replace_kinds) | {x.kind for x in body.layers}
    if sc and sc.multi and field in used:
        gone = sc.ids
        sc = vr.Scope(db, p, field)
        sc.ids |= gone | used
        vr.merge_layers(db, p, sc, [{"kind": x.kind, "name": x.name, "data": _resolve_refs(x.data, ids)} for x in body.layers], kinds)
    else:
        for x in db.scalars(select(ProjectLayer).where(ProjectLayer.project_id == project_id)).all():
            if x.kind in kinds:
                db.delete(x)
        for x in body.layers:
            db.add(ProjectLayer(project_id=project_id, kind=x.kind, name=x.name,
                                data=json.dumps(_resolve_refs(x.data, ids))))
    db.flush()
    vr.fields_changed(db, p, roots0)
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
    for child in db.scalars(select(Area).where(Area.parent_area_id == area_id, Area.parked == 0)).all():
        vr.drop_area(db, child)
    p, r0 = a.project, {x.id for x in vr.roots(vr.live_areas(db, a.project_id))}
    touch(a.project, user)
    vr.drop_area(db, a); db.flush()
    vr.fields_changed(db, p, r0); db.commit()


# ---------------- Varianti e campi ----------------
class VariantIn(BaseModel):
    field: int | None = None                       # id del campo; assente = variante del progetto
    name: str = Field(min_length=1, max_length=200)
    source: str = "current"                        # "current" | "empty" | id di un'altra variante
    first_name: str = Field(default="Variante A", min_length=1, max_length=200)   # nome di ciò che c'è già
    parts: list[str] | None = Field(default=None, max_length=30)   # elementi da importare; assente = tutto, [] = solo i confini
    open: bool = True
    summary: dict[str, Any] | None = None          # numeri della nuova variante, se già calcolati


class VariantPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    chosen: bool | None = None


class SummaryIn(BaseModel):
    field: int | None = None
    summary: dict[str, Any]


def _own_variant(db: Session, user: User, variant_id: int) -> tuple[Project, Variant]:
    v = db.get(Variant, variant_id)
    if not v:
        raise HTTPException(404, "Variante non trovata")
    try:
        p = own_project(db, user, v.project_id)
    except HTTPException:
        raise HTTPException(404, "Variante non trovata") from None
    return p, v


def _lock(db: Session, p: Project) -> None:
    db.execute(select(Project.id).where(Project.id == p.id).with_for_update())
    db.expire_all()


def _tree(db: Session, p: Project) -> dict:
    """Campi e varianti del progetto, con i numeri per il confronto."""
    areas = vr.live_areas(db, p.id)
    pv, fv = vr.project_variants(db, p.id), vr.field_variants(db, p.id)
    ids = {i for v in [*pv, *fv] for i in (v.created_by_id, v.updated_by_id) if i is not None}
    who = {u.id: u.full_name or u.email.split("@")[0] for u in db.scalars(select(User).where(User.id.in_(ids))).all()} if ids else {}

    def out(v: Variant, live: str | None = None) -> dict:
        return {"id": v.id, "field": v.area_id, "name": v.name, "active": bool(v.active), "chosen": bool(v.chosen),
                "summary": json.loads((live if v.active and live else v.summary) or "null"), "created_by": who.get(v.created_by_id), "updated_by": who.get(v.updated_by_id),
                "created_at": v.created_at, "updated_at": v.updated_at}
    rs = vr.roots(areas)
    return {"key": vr.key_of(db, p.id, None), "keys": {str(a.id): vr.key_of(db, p.id, a.id) for a in rs}, "project": [out(v) for v in pv],
            "fields": [{"id": a.id, "name": a.name, "area_ha": a.area_ha, "geojson": json.loads(a.geojson), "own": a.settings_json is not None, "summary": json.loads(a.summary_json or "null"),
                        "variants": [out(v, a.summary_json) for v in fv if v.area_id == a.id]} for a in rs]}


@router.get("/projects/{project_id}/variants")
def list_variants(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return _tree(db, own_project(db, user, project_id))


@router.post("/projects/{project_id}/split")
def split_project(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Passa a progettare campo per campo: ogni campo parte da una copia di fonte, pompaggio e opere del progetto."""
    p = own_project(db, user, project_id)
    can_edit(user); _lock(db, p)
    areas = vr.live_areas(db, p.id)
    if len(vr.roots(areas)) > 1:
        vr.split(p, areas)
        touch(p, user)
    db.commit()
    return _tree(db, p)


@router.post("/projects/{project_id}/variants", status_code=201)
def create_variant(project_id: int, body: VariantIn, x_variant: str | None = Header(None), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = own_project(db, user, project_id)
    can_edit(user); _lock(db, p)
    if set(body.parts or []) - set(vr.PARTS):
        raise HTTPException(400, "Elemento sconosciuto")
    v = vr.create(db, p, user.id, body.field, body.name.strip() or "Variante", body.source, body.first_name.strip() or "Variante A", None if body.parts is None else set(body.parts))
    if body.summary is not None:
        v.summary = json.dumps(body.summary)
    if body.open:
        vr.open_variant(db, p, v)
    touch(p, user); db.commit()
    return {"id": v.id, **_tree(db, p)}


@router.post("/variants/{variant_id}/open")
def open_variant(variant_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p, v = _own_variant(db, user, variant_id)
    can_edit(user); _lock(db, p)
    vr.open_variant(db, p, v)
    db.commit()
    return _tree(db, p)


@router.patch("/variants/{variant_id}")
def update_variant(variant_id: int, body: VariantPatch, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p, v = _own_variant(db, user, variant_id)
    touch(p, user)
    if body.name is not None:
        v.name = body.name.strip() or v.name
    if body.chosen is not None:
        for x in db.scalars(select(Variant).where(Variant.project_id == p.id, Variant.area_id.is_(None) if v.area_id is None else Variant.area_id == v.area_id,
                                                  Variant.parent_id.is_(None) if v.parent_id is None else Variant.parent_id == v.parent_id)).all():
            x.chosen = int(body.chosen and x.id == v.id)
    v.updated_at, v.updated_by_id = push.now(), user.id
    db.commit()
    return _tree(db, p)


@router.delete("/variants/{variant_id}")
def delete_variant(variant_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p, v = _own_variant(db, user, variant_id)
    can_edit(user); _lock(db, p)
    vr.delete(db, p, v)
    touch(p, user)
    db.commit()
    return _tree(db, p)


@router.put("/projects/{project_id}/summary", status_code=204)
def save_summary(project_id: int, body: SummaryIn, x_variant: str | None = Header(None), db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Numeri e computo dello stato aperto (calcolati dall'app): servono a confrontarlo con le altre varianti."""
    p = own_project(db, user, project_id)
    can_edit(user); vr.check_key(db, p.id, body.field, x_variant)
    raw = json.dumps(body.summary)
    if len(raw) > 1_500_000:
        raise HTTPException(413, "Riepilogo troppo grande")
    if body.field is not None:
        vr.Scope(db, p, body.field).root.summary_json = raw
        v = next((x for x in vr.field_variants(db, p.id, body.field) if x.active), None)
    else:
        v = vr.active_project(db, p.id)
    if v:
        v.summary, v.updated_at, v.updated_by_id = raw, p.updated_at or push.now(), p.updated_by_id
    db.commit()
