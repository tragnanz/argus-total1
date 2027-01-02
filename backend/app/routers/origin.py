"""Archivio delle ricerche di Argus Origin: si salvano, si riaprono e si cancellano per organizzazione."""
from __future__ import annotations

import datetime as dt
import json

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import OriginSearch, User
from ..security import get_current_user

router = APIRouter(prefix="/api/origin/searches", tags=["origin"])
_MAX = 30 * 1024 * 1024


class NameIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    project: str | None = None          # uid del progetto comune; "" = nessuno


from .registry import _project  # noqa: E402


def _own(db: Session, user: User, sid: int) -> OriginSearch:
    s = db.get(OriginSearch, sid)
    if not s or s.organization_id != user.organization_id:
        raise HTTPException(404, "Ricerca non trovata")
    return s


def _out(s: OriginSearch) -> dict:
    return {"id": s.id, "name": s.name, "author": s.author, "info": json.loads(s.info or "{}"), "size": s.size, "project_id": s.project_id,
            "updated_at": s.updated_at.replace(tzinfo=dt.timezone.utc).isoformat()}


async def _body(request: Request) -> bytes:
    """File .origin: gzip. Si legge a pezzi, così un invio troppo grande si ferma prima."""
    b = bytearray()
    async for k in request.stream():
        b += k
        if len(b) > _MAX:
            raise HTTPException(413, "Ricerca troppo grande")
    if b[:2] != b"\x1f\x8b":
        raise HTTPException(422, "File non valido")
    return bytes(b)


def _info(s: str) -> str:
    try:
        v = json.loads(s)
    except ValueError:
        v = None
    if not isinstance(v, dict) or len(s) > 2000:
        raise HTTPException(422, "Riassunto non valido")
    return json.dumps(v, ensure_ascii=False)


@router.get("")
def list_searches(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    q = select(OriginSearch).where(OriginSearch.organization_id == user.organization_id)
    return [_out(s) for s in db.scalars(q.order_by(OriginSearch.updated_at.desc(), OriginSearch.id.desc()))]


@router.post("", status_code=201)
async def create_search(request: Request, name: str, info: str = "{}", db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    i, d = _info(info), await _body(request)
    s = OriginSearch(organization_id=user.organization_id, author=user.full_name or user.email, name=name.strip()[:200] or "Origin",
                     info=i, data=d, size=len(d), updated_at=dt.datetime.utcnow())
    db.add(s); db.commit(); db.refresh(s)
    return _out(s)


@router.get("/{sid}/data")
def read_search(sid: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return Response(_own(db, user, sid).data, media_type="application/octet-stream", headers={"Cache-Control": "no-store"})


@router.put("/{sid}")
async def update_search(sid: int, request: Request, name: str, info: str = "{}", db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = _own(db, user, sid)
    i, d = _info(info), await _body(request)
    s.name, s.info, s.data, s.size, s.updated_at = name.strip()[:200] or s.name, i, d, len(d), dt.datetime.utcnow()
    db.commit(); db.refresh(s)
    return _out(s)


@router.patch("/{sid}")
def rename_search(sid: int, body: NameIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = _own(db, user, sid)
    if body.name is not None:
        s.name = body.name.strip() or s.name
    if body.project is not None:
        s.project_id = _project(db, user, body.project).id if body.project else None
    db.commit(); db.refresh(s)
    return _out(s)


@router.delete("/{sid}", status_code=204)
def delete_search(sid: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    db.delete(_own(db, user, sid)); db.commit()
