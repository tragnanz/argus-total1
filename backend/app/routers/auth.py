"""Autenticazione: registrazione del primo owner, login, profilo corrente."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from .. import apps
from ..config import settings
from ..db import get_db
from ..models import Client, Organization, User
from pydantic import BaseModel

from ..schemas import LoginIn, MeOut, RegisterIn, TokenOut
from ..security import (create_token, credits_remaining, decode_invite_token,
                        get_current_user, hash_password, is_admin, verify_password)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _me(user: User) -> MeOut:
    return MeOut(
        id=user.id, email=user.email, full_name=user.full_name, role=user.role,
        is_admin=is_admin(user), organization_id=user.organization_id,
        credits=user.credits, credits_used=user.credits_used or 0,
        credits_remaining=credits_remaining(user), apps=apps.all_apps(user))


@router.post("/register", response_model=TokenOut)
def register(body: RegisterIn, db: Session = Depends(get_db)):
    """La PRIMA registrazione crea l'organizzazione e l'utente owner (super-admin,
    crediti illimitati). Dopo, la registrazione è chiusa: i nuovi utenti li crea
    l'amministratore. I clienti/progetti già esistenti (senza organizzazione)
    vengono assegnati a questa prima organizzazione."""
    n_users = db.scalar(select(func.count()).select_from(User)) or 0
    if n_users > 0:
        raise HTTPException(403, "Registrazione chiusa: chiedi all'amministratore di crearti un accesso.")
    email = (body.email or "").strip().lower()
    if not email or "@" not in email:
        raise HTTPException(400, "Email non valida.")
    if len(body.password or "") < 8:
        raise HTTPException(400, "La password deve avere almeno 8 caratteri.")
    org = Organization(name=(body.organization_name or "La mia organizzazione").strip())
    db.add(org); db.flush()
    owner = User(
        organization_id=org.id, email=email, password_hash=hash_password(body.password),
        full_name=(body.full_name or None), role="owner", is_active=1,
        credits=None, credits_used=0)
    db.add(owner)
    # Backfill: i dati preesistenti (clienti senza org) diventano dell'owner.
    db.execute(update(Client).where(Client.organization_id.is_(None)).values(organization_id=org.id))
    db.commit(); db.refresh(owner)
    return TokenOut(access_token=create_token(owner.id))


def _from_smart(db: Session, email: str, password: str) -> User | None:
    """Chi aveva solo Argus Smart entra con la password che già usa: nasce qui la sua identità unica, abilitata
    al solo Smart e in uno spazio suo (i clienti e i progetti dell'organizzazione non li vede)."""
    root = db.scalar(select(User).where(User.role == "owner").order_by(User.id))
    who = apps.smart_password_login(email, password) if root else None
    if not who:
        return None
    name = (who.get("full_name") or "").strip()
    org = Organization(name=f"Smart · {name or email}"[:200], parent_id=root.organization_id)
    db.add(org); db.flush()
    u = User(organization_id=org.id, email=email, password_hash=hash_password(password), full_name=name or None,
             role="member", is_active=1, credits=0, credits_used=0, apps="", smart=1)
    db.add(u); db.commit(); db.refresh(u)
    return u


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, db: Session = Depends(get_db)):
    email = (body.email or "").strip().lower()
    user = db.scalar(select(User).where(func.lower(User.email) == email))
    if user is None and email and body.password:
        user = _from_smart(db, email, body.password)
    if user is not None and not user.password_hash:
        raise HTTPException(403, "Accesso non ancora attivato: usa il link d'invito che hai ricevuto.")
    if user is None or not verify_password(body.password or "", user.password_hash):
        raise HTTPException(401, "Email o password non corretti.")
    if not user.is_active:
        raise HTTPException(403, "Utente disattivato: contatta l'amministratore.")
    return TokenOut(access_token=create_token(user.id))


@router.get("/me", response_model=MeOut)
def me(user: User = Depends(get_current_user)):
    return _me(user)


@router.get("/apps")
def my_apps(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Programmi che la persona può aprire; la prima volta verifica anche Argus Smart."""
    apps.resolve_smart(db, user)
    return {"apps": apps.all_apps(user)}


@router.post("/ticket")
def ticket(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Indirizzo per entrare in Argus Smart senza un altro accesso (vale una volta, per 90 secondi)."""
    apps.resolve_smart(db, user)
    if user.smart == 0:
        raise HTTPException(403, "Il tuo accesso non comprende questo programma.")
    return {"url": f"{settings.smart_url.rstrip('/')}/entra#t={apps.make_ticket(user)}"}


class TicketIn(BaseModel):
    ticket: str


@router.post("/ticket/verify")
def ticket_verify(body: TicketIn, db: Session = Depends(get_db)):
    """Lo chiama il server di Argus Smart: di chi è il biglietto. Poi il biglietto non vale più."""
    uid = apps.use_ticket(body.ticket or "")
    user = db.get(User, uid) if uid else None
    if user is None or not user.is_active:
        raise HTTPException(401, "Biglietto non valido o scaduto.")
    org = db.get(Organization, user.organization_id)
    return {"email": user.email, "full_name": user.full_name, "link": apps.make_link(user),
            "org": org.uid, "main": org.parent_id is None, "apps": apps.all_apps(user)}


class ActivateIn(BaseModel):
    token: str
    password: str


def _invited(db: Session, token: str) -> User:
    uid = decode_invite_token(token or "")
    user = db.get(User, uid) if uid else None
    if user is None:
        raise HTTPException(400, "Link d'invito non valido o scaduto: chiedine uno nuovo all'amministratore.")
    if user.password_hash:
        raise HTTPException(409, "Accesso già attivato: entra con la tua password.")
    return user


@router.get("/invite")
def invite_info(token: str, db: Session = Depends(get_db)):
    """Dati minimi per la pagina di attivazione, prima di scegliere la password."""
    user = _invited(db, token)
    return {"email": user.email, "full_name": user.full_name}


@router.post("/activate", response_model=TokenOut)
def activate(body: ActivateIn, db: Session = Depends(get_db)):
    """L'invitato sceglie la propria password ed entra. Il link vale una volta sola."""
    user = _invited(db, body.token)
    if len(body.password or "") < 8:
        raise HTTPException(400, "La password deve avere almeno 8 caratteri.")
    if not user.is_active:
        raise HTTPException(403, "Utente disattivato: contatta l'amministratore.")
    user.password_hash = hash_password(body.password)
    db.commit()
    return TokenOut(access_token=create_token(user.id))
