"""Iscrizione alle notifiche push di un telefono (app da campo) o di un computer (programma principale)."""
from __future__ import annotations

import json
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import push
from ..db import get_db
from ..models import PushSub, User
from ..security import get_current_user

router = APIRouter(prefix="/api/push", tags=["push"])


class Keys(BaseModel):
    p256dh: str = Field(min_length=40, max_length=200)
    auth: str = Field(min_length=10, max_length=100)


class SubIn(BaseModel):
    endpoint: str
    keys: Keys
    scope: Literal["campo", "office"]
    texts: dict[str, str] = Field(default_factory=dict, max_length=30)
    projects: list[int] = Field(default_factory=list, max_length=500)


class EndIn(BaseModel):
    endpoint: str


@router.get("/key")
def key(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return {"key": push.public_key(db)}


@router.post("/subscribe")
def subscribe(body: SubIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if not push.endpoint_ok(body.endpoint):
        raise HTTPException(400, "Servizio di notifica non riconosciuto")
    s = db.scalar(select(PushSub).where(PushSub.endpoint == body.endpoint))
    if not s:
        s = PushSub(endpoint=body.endpoint); db.add(s)
    s.user_id, s.scope, s.p256dh, s.auth = user.id, body.scope, body.keys.p256dh, body.keys.auth
    s.texts = json.dumps({k: v[:200] for k, v in body.texts.items() if push.TEXT_KEY.match(k)}, ensure_ascii=False)
    s.projects = json.dumps(sorted(set(body.projects)))
    db.commit()
    return {"ok": True}


def _mine(db: Session, user: User, endpoint: str) -> PushSub | None:
    return db.scalar(select(PushSub).where(PushSub.endpoint == endpoint, PushSub.user_id == user.id))


@router.post("/unsubscribe")
def unsubscribe(body: EndIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = _mine(db, user, body.endpoint)
    if s:
        db.delete(s); db.commit()
    return {"ok": True}


@router.post("/test")
def test(body: EndIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    s = _mine(db, user, body.endpoint)
    if not s:
        raise HTTPException(404, "Dispositivo non iscritto")
    tx = json.loads(s.texts or "{}")
    return {"sent": push.send(db, s, {"title": "Argus Campo" if s.scope == "campo" else "Argus Total",
                                      "body": tx.get("test", "OK"), "url": "/campo" if s.scope == "campo" else "/", "tag": "test"})}
