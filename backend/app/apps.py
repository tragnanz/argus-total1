"""Un solo accesso per tutti i programmi di Argus.

L'identità (email e password) sta qui. Per ogni persona `users.apps` dice quali programmi può aprire
(origin, total, campo; vuoto = tutti e tre, com'era prima) e `users.smart` se può entrare in Argus Smart,
che ha archivio suo: lì restano ruolo, spazio e crediti dell'account con la stessa email.
Verso Smart si va con un biglietto firmato, monouso e valido 90 secondi: Smart lo fa verificare a noi,
quindi non serve alcun segreto condiviso. Con lo stesso biglietto il server agisce su Smart per conto
dell'amministratore che ha premuto il pulsante.
"""
from __future__ import annotations

import threading
import time
import uuid

import jwt
import requests
from fastapi import HTTPException
from sqlalchemy.orm import Session

from .config import settings
from .models import User

LOCAL = ("origin", "total", "campo")
ADMIN = ("owner", "admin")
_lock = threading.Lock()
_used: dict[str, float] = {}                       # biglietti già usati → scadenza
_cache: dict[int, tuple[float, frozenset[str]]] = {}


def local_apps(u: User) -> list[str]:
    """Programmi di questo server che la persona può aprire. Chi ha Total ha anche Campo (stessi dati)."""
    if u.role in ADMIN or u.apps is None:
        return list(LOCAL)
    have = set(u.apps.split(","))
    if "total" in have:
        have.add("campo")
    return [a for a in LOCAL if a in have]


def all_apps(u: User) -> list[str]:
    return local_apps(u) + (["smart"] if u.smart == 1 else [])


def forget(uid: int) -> None:
    _cache.pop(uid, None)


def allowed(path: str, apps: frozenset[str]) -> bool:
    """Una richiesta è ammessa se riguarda un programma abilitato."""
    if path.startswith(("/api/auth/", "/api/admin/", "/api/usage", "/api/push", "/api/registry")):
        return True
    if path.startswith("/api/origin/"):
        return "origin" in apps
    return "total" in apps or "campo" in apps


def apps_of(uid: int) -> frozenset[str] | None:
    """Programmi dell'utente, con una memoria di 15 secondi: si legge a ogni richiesta."""
    from .db import SessionLocal
    hit = _cache.get(uid)
    if hit and hit[0] > time.monotonic():
        return hit[1]
    with SessionLocal() as db:
        u = db.get(User, uid)
        if u is None:
            return None
        v = frozenset(local_apps(u))
    _cache[uid] = (time.monotonic() + 15, v)
    return v


# ---------------- biglietto ----------------
def make_ticket(u: User) -> str:
    return jwt.encode({"sub": f"ticket:{u.id}", "aud": "argus-smart", "jti": uuid.uuid4().hex,
                       "exp": int(time.time()) + 90}, settings.jwt_secret, algorithm="HS256")


def use_ticket(ticket: str) -> int | None:
    try:
        d = jwt.decode(ticket, settings.jwt_secret, algorithms=["HS256"], audience="argus-smart")
        uid, jti, exp = int(str(d["sub"]).removeprefix("ticket:")), str(d["jti"]), float(d["exp"])
    except Exception:  # noqa: BLE001
        return None
    with _lock:
        now = time.time()
        for k in [k for k, e in _used.items() if e < now]:
            _used.pop(k, None)
        if jti in _used:
            return None
        _used[jti] = exp
    return uid


def make_link(u: User) -> str:
    """Permesso con cui il server di Smart usa il registro di clienti e progetti per conto della persona (13 ore)."""
    return jwt.encode({"sub": f"link:{u.id}", "aud": "argus-link", "exp": int(time.time()) + 13 * 3600}, settings.jwt_secret, algorithm="HS256")


def read_link(token: str) -> int | None:
    try:
        return int(str(jwt.decode(token, settings.jwt_secret, algorithms=["HS256"], audience="argus-link")["sub"]).removeprefix("link:"))
    except Exception:  # noqa: BLE001
        return None


# ---------------- Argus Smart ----------------
class SmartError(HTTPException):
    pass


def _smart(method: str, path: str, token: str | None = None, **kw):
    try:
        r = requests.request(method, settings.smart_api_url.rstrip("/") + path, timeout=25,
                             headers={"Authorization": f"Bearer {token}"} if token else None, **kw)
    except requests.RequestException as e:
        raise SmartError(502, "Argus Smart non risponde: riprova fra poco.") from e
    if r.status_code >= 500:
        raise SmartError(502, "Argus Smart non risponde: riprova fra poco.")
    return r


def smart_token(u: User) -> str | None:
    """Sessione su Smart per conto della persona. None = non è abilitata."""
    r = _smart("POST", "/auth/sso", json={"ticket": make_ticket(u)})
    if r.status_code == 200:
        return r.json().get("access_token")
    if r.status_code == 403:
        return None
    raise SmartError(502, "Argus Smart non risponde: riprova fra poco.")


def resolve_smart(db: Session, u: User) -> None:
    """Chi c'era già prima dell'accesso unico: la prima volta si guarda se ha un account su Smart."""
    if u.smart is None:
        try:
            u.smart = 1 if smart_token(u) else 0
            db.commit()
        except SmartError:
            db.rollback()


def smart_password_login(email: str, password: str) -> dict | None:
    """Persona registrata solo su Smart che entra per la prima volta da Argus: la password la verifica Smart."""
    try:
        r = _smart("POST", "/auth/login", data={"username": email, "password": password})
        if r.status_code != 200:
            return None
        me = _smart("GET", "/auth/me", r.json()["access_token"])
        return me.json() if me.status_code == 200 and str(me.json().get("email", "")).lower() == email else None
    except (SmartError, ValueError, KeyError):
        return None


def smart_users(admin: User) -> tuple[str, list[dict]]:
    tok = smart_token(admin)
    if not tok:
        raise SmartError(403, "Il tuo account non è amministratore di Argus Smart.")
    r = _smart("GET", "/admin/users", tok)
    if r.status_code != 200:
        raise SmartError(403, "Il tuo account non è amministratore di Argus Smart.")
    return tok, r.json()


def set_smart(admin: User, u: User, on: bool, separate: bool) -> None:
    """Abilita o toglie Argus Smart: crea o riattiva l'account con la stessa email, oppure lo disattiva (i dati restano)."""
    tok, users = smart_users(admin)
    x = next((v for v in users if str(v.get("email", "")).lower() == u.email.lower()), None)
    if x is None:
        if not on:
            if u.smart == 1:
                u.smart = 0          # account in uno spazio suo su Smart: da Argus non ci entra più
            return
        r = _smart("POST", "/admin/users", tok, json={"email": u.email, "full_name": u.full_name, "separate": separate})
        if r.status_code != 200 and not (r.status_code == 400 and "già registrata" in r.text):
            raise SmartError(502, "Argus Smart non ha creato l'accesso: riprova fra poco.")
    elif bool(x.get("is_active")) != on and x.get("role") != "owner":
        r = _smart("PATCH", f"/admin/users/{x['id']}", tok, json={"is_active": on})
        if r.status_code != 200:
            raise SmartError(502, "Argus Smart non ha aggiornato l'accesso: riprova fra poco.")
    u.smart = 1 if on else 0
