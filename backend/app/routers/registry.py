"""Registro unico di clienti e progetti di Argus.

Clienti e progetti sono uno solo per Origin, Total e Smart: stanno qui, e ogni programma ci attacca il suo
contenuto (Total i campi e il progetto, Origin le ricerche, Smart i campi esistenti e le analisi). Ogni voce ha
un `uid` (UUID) valido ovunque e un `mercurius_id` per l'anagrafica di Mercurius, oggi vuoto.

Argus Smart ha un archivio suo: a ogni apertura degli elenchi chiama /sync, dice quanto contenuto ha per
progetto e riceve il registro aggiornato. Entra con il permesso `link` ricevuto alla verifica del biglietto
(vedi app/apps.py), che vale solo qui e agisce per conto della persona che sta usando Smart.

Nessun programma cancella il lavoro di un altro: una voce si elimina dal registro solo quando è vuota.
"""
from __future__ import annotations

import datetime as dt
import json
import re
import uuid as _uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import apps
from ..authorship import born, can_edit
from ..db import get_db
from ..models import Area, Client, FieldPhoto, FieldRecord, OriginSearch, Project, ProjectLayer, User
from ..security import decode_token

router = APIRouter(prefix="/api/registry", tags=["registry"])


def registry_user(request: Request, db: Session = Depends(get_db)) -> User:
    """Sessione di Argus oppure permesso di Argus Smart."""
    h = request.headers.get("authorization", "")
    tok = h[7:] if h[:7].lower() == "bearer " else ""
    smart = apps.read_link(tok) if tok else None
    uid = smart or (decode_token(tok) if tok else None)
    u = db.get(User, uid) if uid else None
    if u is None or not u.is_active or (smart and u.smart == 0):
        raise HTTPException(401, "Sessione non valida o scaduta")
    request.state.smart = bool(smart)
    return u


def _uid(x: str) -> str:
    try:
        return str(_uuid.UUID(x))
    except ValueError:
        raise HTTPException(422, "Codice non valido") from None


def _name(x: str | None) -> str:
    n = re.sub(r"\s+", " ", x or "").strip()[:200]
    if not n:
        raise HTTPException(422, "Serve un nome")
    return n


def _client(db: Session, user: User, uid: str) -> Client:
    c = db.scalar(select(Client).where(Client.uid == _uid(uid), Client.organization_id == user.organization_id))
    if c is None:
        raise HTTPException(404, "Cliente non trovato")
    return c


def _project(db: Session, user: User, uid: str) -> Project:
    p = db.scalar(select(Project).where(Project.uid == _uid(uid), Project.organization_id == user.organization_id))
    if p is None:
        raise HTTPException(404, "Progetto non trovato")
    return p


def smart_of(p: Project) -> dict:
    try:
        v = json.loads(p.smart_json or "{}")
        return v if isinstance(v, dict) else {}
    except ValueError:
        return {}


def has_smart(p: Project) -> bool:
    s = smart_of(p)
    return bool(s.get("fields") or s.get("analyses"))


def has_total(db: Session, p: Project) -> bool:
    return any(db.scalar(select(func.count()).select_from(m).where(m.project_id == p.id)) for m in (Area, ProjectLayer, FieldRecord, FieldPhoto, OriginSearch))


def out(db: Session, user: User) -> dict:
    org = user.organization_id
    cl = list(db.scalars(select(Client).where(Client.organization_id == org).order_by(func.lower(Client.name))))
    ps = list(db.scalars(select(Project).where(Project.organization_id == org).order_by(Project.created_at.desc())))
    by = {c.id: c.uid for c in cl}
    n = {i: (k, ha) for i, k, ha in db.execute(select(Area.project_id, func.count(), func.sum(Area.area_ha)).where(
        Area.project_id.in_([p.id for p in ps]), func.coalesce(Area.kind, "field") == "field", Area.parent_area_id.is_(None), Area.parked == 0).group_by(Area.project_id))}
    se: dict[int, list] = {}
    for i, pid, nm, at in db.execute(select(OriginSearch.id, OriginSearch.project_id, OriginSearch.name, OriginSearch.updated_at).where(
            OriginSearch.organization_id == org, OriginSearch.project_id.is_not(None)).order_by(OriginSearch.updated_at.desc())):
        se.setdefault(pid, []).append({"id": i, "name": nm, "updated_at": at.replace(tzinfo=dt.timezone.utc).isoformat()})
    return {"clients": [{"id": c.id, "uid": c.uid, "name": c.name, "mercurius_id": c.mercurius_id} for c in cl],
            "projects": [{"id": p.id, "uid": p.uid, "name": p.name, "client_uid": by.get(p.client_id), "mercurius_id": p.mercurius_id,
                          "updated_at": (p.updated_at or p.created_at).replace(tzinfo=dt.timezone.utc).isoformat() if (p.updated_at or p.created_at) else None,
                          "total": {"fields": n.get(p.id, (0, 0))[0], "ha": round(n.get(p.id, (0, 0))[1] or 0, 1)},
                          "smart": smart_of(p), "origin": se.get(p.id, [])} for p in ps]}


@router.get("")
def registry(db: Session = Depends(get_db), user: User = Depends(registry_user)):
    return out(db, user)


class Usage(BaseModel):
    uid: str
    fields: int = Field(ge=0)
    ha: float = Field(default=0, ge=0)
    analyses: int = Field(default=0, ge=0)
    at: str | None = Field(default=None, max_length=40)


class SyncIn(BaseModel):
    usage: list[Usage] = Field(default=[], max_length=5000)


@router.post("/sync")
def sync(body: SyncIn, request: Request, db: Session = Depends(get_db), user: User = Depends(registry_user)):
    """Smart dichiara il suo contenuto per progetto (elenco completo) e riceve il registro."""
    if not request.state.smart:
        raise HTTPException(403, "Riservato ad Argus Smart")
    use = {_uid(u.uid): {k: v for k, v in u.model_dump(exclude={"uid"}).items() if v is not None} for u in body.usage}
    for p in db.scalars(select(Project).where(Project.organization_id == user.organization_id)):
        v = use.get(p.uid)
        if (v or {}) != smart_of(p):
            p.smart_json = json.dumps(v) if v else None
    db.commit()
    return out(db, user)


class ClientNew(BaseModel):
    name: str


class ProjectNew(BaseModel):
    name: str
    client_uid: str | None = None
    fresh: bool = False          # True: crea sempre una voce nuova, anche se ce n'è una con lo stesso nome


@router.post("/clients")
def add_client(body: ClientNew, db: Session = Depends(get_db), user: User = Depends(registry_user)):
    """Stesso nome = stesso cliente: così gli elenchi nati separati si uniscono da soli."""
    can_edit(user)
    n = _name(body.name)
    c = db.scalar(select(Client).where(Client.organization_id == user.organization_id, func.lower(Client.name) == n.lower()).order_by(Client.id))
    if c is None:
        c = Client(name=n, organization_id=user.organization_id)
        db.add(c); db.commit()
    return {"id": c.id, "uid": c.uid, "name": c.name}


@router.post("/projects")
def add_project(body: ProjectNew, db: Session = Depends(get_db), user: User = Depends(registry_user)):
    can_edit(user)
    n, c = _name(body.name), _client(db, user, body.client_uid) if body.client_uid else None
    p = None
    if not body.fresh:
        p = db.scalar(select(Project).where(Project.organization_id == user.organization_id, func.lower(Project.name) == n.lower(),
                                            Project.client_id == c.id if c else Project.client_id.is_(None)).order_by(Project.id))
    if p is None:
        p = Project(name=n, client_id=c.id if c else None, organization_id=user.organization_id)
        born(p, user)
        db.add(p); db.commit()
    return {"id": p.id, "uid": p.uid, "name": p.name}


class ItemPatch(BaseModel):
    name: str | None = None
    client_uid: str | None = None


@router.patch("/clients/{uid}")
def edit_client(uid: str, body: ItemPatch, db: Session = Depends(get_db), user: User = Depends(registry_user)):
    c = _client(db, user, uid); can_edit(user)
    if body.name is not None:
        c.name = _name(body.name)
    db.commit()
    return {"uid": c.uid, "name": c.name}


@router.patch("/projects/{uid}")
def edit_project(uid: str, body: ItemPatch, db: Session = Depends(get_db), user: User = Depends(registry_user)):
    p = _project(db, user, uid); can_edit(user)
    if body.name is not None:
        p.name = _name(body.name)
    if body.client_uid is not None:
        p.client_id = _client(db, user, body.client_uid).id
    db.commit()
    return {"uid": p.uid, "name": p.name}


def _drop(db: Session, p: Project) -> None:
    from sqlalchemy import delete
    from ..models import Variant
    db.execute(delete(Variant).where(Variant.project_id == p.id))
    db.delete(p)


@router.delete("/projects/{uid}")
def drop_project(uid: str, request: Request, db: Session = Depends(get_db), user: User = Depends(registry_user)):
    """Toglie il progetto se è vuoto. Da Smart: prima si azzera il suo contenuto, poi resta solo se serve agli altri."""
    p = _project(db, user, uid); can_edit(user)
    if request.state.smart:
        p.smart_json = None
    keep = has_total(db, p) or has_smart(p)
    if not keep:
        _drop(db, p)
    db.commit()
    return {"removed": not keep}


@router.delete("/clients/{uid}")
def drop_client(uid: str, request: Request, db: Session = Depends(get_db), user: User = Depends(registry_user)):
    c = _client(db, user, uid); can_edit(user)
    keep = False
    for p in list(c.projects):
        if request.state.smart:
            p.smart_json = None
        if has_total(db, p) or has_smart(p):
            keep = True
        else:
            _drop(db, p)
    db.flush()
    if not keep:
        db.expire(c); db.delete(c)
    db.commit()
    return {"removed": not keep}


@router.get("/projects/{uid}/fields")
def project_fields(uid: str, db: Session = Depends(get_db), user: User = Depends(registry_user)):
    """Confini dei campi di Argus Total, per portarli in Argus Smart senza ridisegnarli."""
    p = _project(db, user, uid)
    rows = db.scalars(select(Area).where(Area.project_id == p.id, func.coalesce(Area.kind, "field") == "field", Area.parent_area_id.is_(None), Area.parked == 0).order_by(Area.id)).all()
    return [{"id": a.id, "name": a.name, "ha": a.area_ha, "geojson": json.loads(a.geojson)} for a in rows]
