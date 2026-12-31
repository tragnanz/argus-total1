"""Notifiche push (Web Push) dell'app da campo e del programma principale.

- progetto modificato  → i telefoni («campo») che hanno scaricato quel progetto;
- nuovi rilievi        → i computer dell'ufficio («office») della stessa organizzazione.
Chi ha fatto la modifica o il rilievo non riceve il proprio avviso.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import re
import threading
from urllib.parse import urlparse

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .access import project_org
from .config import settings
from .models import AppKey, Project, PushPending, PushSub, User

log = logging.getLogger("argus.push")

# attesa dall'ultima modifica e attesa massima dalla prima (secondi)
QUIET = {"changed": 600, "field": 60}
LONGEST = {"changed": 3600, "field": 600}
# servizi di notifica dei browser: il server non scrive a nessun altro indirizzo
HOSTS = ("fcm.googleapis.com", ".push.apple.com", ".notify.windows.com", ".push.services.mozilla.com")
# impostazioni del progetto che al tecnico interessano davvero → voce mostrata nell'avviso
SETTING_WHAT = {"map_notes": "points", "soil_study": "samples", "field_plans": "rows", "crops": "crops",
                "systems": "irrigation", "infra": "buildings", "dams": "water", "fonte": "water"}
LAYER_WHAT = {"pivots": "pivots", "waters": "water", "roads": "roads", "canals": "canals", "canal": "canals"}


def now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)


def endpoint_ok(url: str) -> bool:
    try:
        u = urlparse(url)
        port = u.port
    except ValueError:
        return False
    h = (u.hostname or "").lower()
    return (u.scheme == "https" and port in (None, 443) and not u.username and len(url) <= 1000
            and any(h == x or (x.startswith(".") and h.endswith(x)) for x in HOSTS))


# ---------------------------------------------------------------- chiavi

def _vapid(db: Session):
    from py_vapid import Vapid
    k = db.get(AppKey, "vapid")
    if not k:
        v = Vapid(); v.generate_keys()
        db.add(AppKey(name="vapid", value=v.private_pem().decode()))
        try:
            db.commit()
        except Exception:  # noqa: BLE001  (creata nello stesso istante da un'altra richiesta)
            db.rollback()
        k = db.get(AppKey, "vapid")
    return Vapid.from_pem(k.value.encode())


def public_key(db: Session) -> str:
    import base64

    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
    raw = _vapid(db).public_key.public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


# ---------------------------------------------------------------- cosa è cambiato

_VOLATILE = {"q_ls", "struct"}     # ricalcolati a ogni salvataggio, non sono modifiche


def _norm(x):
    if isinstance(x, dict):
        return {k: _norm(v) for k, v in x.items() if k not in _VOLATILE and v is not None}
    if isinstance(x, list):
        return [_norm(v) for v in x]
    if isinstance(x, (int, float)) and not isinstance(x, bool):
        return round(float(x), 6)
    return x


def snapshot(areas, layers) -> dict:
    """Fotografia confrontabile di campi e livelli del progetto (prima e dopo il salvataggio)."""
    out: dict = {"fields": sorted(json.dumps([a.id, a.name, _norm(json.loads(a.geojson))], sort_keys=True) for a in areas)}
    for x in layers:
        w = LAYER_WHAT.get(x.kind)
        d = json.loads(x.data)
        if x.kind == "styles":
            w, d = "fields", {"excl": d.get("excl") or {}}
            if not d["excl"]:
                continue
        if w:
            out.setdefault(w + ":" + x.kind, []).append(json.dumps(_norm(d.get("geojson", d) if x.kind == "pivots" else d), sort_keys=True))
    return out


def diff(a: dict, b: dict) -> set[str]:
    return {k.split(":")[0] for k in set(a) | set(b) if a.get(k) != b.get(k)}


def settings_diff(cur: dict, new: dict) -> set[str]:
    return {w for k, w in SETTING_WHAT.items() if _norm(cur.get(k) or None) != _norm(new.get(k) or None)}


# ---------------------------------------------------------------- coda e invio

def queue(db: Session, project_id: int, user_id: int, kind: str, what: dict[str, int]) -> None:
    """Aggiunge l'avviso alla coda (stessa transazione del salvataggio: chi chiama fa commit)."""
    if not what:
        return
    x = db.scalar(select(PushPending).where(PushPending.project_id == project_id, PushPending.user_id == user_id,
                                            PushPending.kind == kind).with_for_update())   # non mentre la si sta inviando
    t = now()
    if not x:
        db.add(PushPending(project_id=project_id, user_id=user_id, kind=kind, what=json.dumps(what), first_at=t, last_at=t))
        return
    w = json.loads(x.what or "{}")
    for k, n in what.items():
        w[k] = w.get(k, 0) + n
    x.what, x.last_at = json.dumps(w), t


def _text(sub: PushSub, kind: str, by: str, what: dict[str, int]) -> str:
    tx = json.loads(sub.texts or "{}")
    items = [f"{n} {tx.get(k, k)}" if kind == "field" else tx.get(k, k) for k, n in what.items()]
    return (tx.get(kind) or "{by}: {what}").replace("{by}", by).replace("{what}", ", ".join(items))[:300]


def send(db: Session, sub: PushSub, payload: dict) -> bool:
    """Invia a un dispositivo. Se il browser ha revocato l'iscrizione, la si toglie."""
    from pywebpush import WebPushException, webpush
    try:
        webpush({"endpoint": sub.endpoint, "keys": {"p256dh": sub.p256dh, "auth": sub.auth}}, json.dumps(payload, ensure_ascii=False),
                vapid_private_key=_vapid(db), vapid_claims={"sub": settings.frontend_url}, ttl=86400, timeout=10)
        return True
    except WebPushException as e:
        code = getattr(e.response, "status_code", None)
        if code in (404, 410):
            db.delete(sub); db.commit()
        else:
            log.warning("notifica non inviata: %s", code)
    except Exception as e:  # noqa: BLE001
        log.warning("notifica non inviata: %s", type(e).__name__)
    return False


def recipients(db: Session, p: Project, kind: str, author: int) -> list[PushSub]:
    org = project_org(p)
    if org is None:
        return []
    subs = db.scalars(select(PushSub).join(User, User.id == PushSub.user_id).where(
        User.organization_id == org, User.is_active == 1, PushSub.user_id != author,
        PushSub.scope == ("campo" if kind == "changed" else "office"))).all()
    return [s for s in subs if kind != "changed" or p.id in json.loads(s.projects or "[]")]


def flush(db: Session, t: dt.datetime | None = None) -> int:
    """Manda gli avvisi maturi. Ognuno si toglie dalla coda prima dell'invio: mai due volte."""
    t = t or now()
    n = 0
    for x in db.scalars(select(PushPending)).all():
        if (t - x.last_at).total_seconds() < QUIET[x.kind] and (t - x.first_at).total_seconds() < LONGEST[x.kind]:
            continue
        pid, uid, kind, what = x.project_id, x.user_id, x.kind, json.loads(x.what or "{}")
        # solo se nel frattempo non si è aggiunto altro (e non l'ha già presa un'altra istanza)
        got = db.execute(delete(PushPending).where(PushPending.id == x.id, PushPending.last_at == x.last_at)).rowcount
        db.commit()
        if not got:
            continue
        p, u = db.get(Project, pid), db.get(User, uid)
        if not p or not u:
            continue
        by = u.full_name or u.email.split("@")[0]
        for s in recipients(db, p, kind, uid):
            url = f"/campo?p={pid}" if kind == "changed" else f"/?project={pid}"
            n += send(db, s, {"title": p.name, "body": _text(s, kind, by, what), "url": url, "tag": f"{kind}-{pid}"})
    return n


_started = threading.Event()


def start_worker() -> None:
    if _started.is_set():
        return
    _started.set()

    def loop():
        from .db import SessionLocal
        while True:
            try:
                with SessionLocal() as db:
                    flush(db)
            except Exception as e:  # noqa: BLE001  (il database può essere in riavvio: si riprova)
                log.warning("coda notifiche: %s", type(e).__name__)
            threading.Event().wait(30)
    threading.Thread(target=loop, daemon=True, name="push").start()


TEXT_KEY = re.compile(r"^[a-z]{2,20}$")
