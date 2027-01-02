"""Gestione utenti e crediti (solo amministratori dell'organizzazione)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Client, Organization, Project, User
from ..schemas import AdminUserCreate, AdminUserOut, AdminUserPatch
from ..security import (ADMIN_ROLES, credits_remaining, get_admin_user,
                        hash_password, invite_url)

router = APIRouter(prefix="/api/admin", tags=["admin"])


def _out(u: User, ws: str | None = None) -> AdminUserOut:
    return AdminUserOut(
        id=u.id, email=u.email, full_name=u.full_name, role=u.role,
        is_active=bool(u.is_active), credits=u.credits, credits_used=u.credits_used or 0,
        credits_remaining=credits_remaining(u), created_at=u.created_at, workspace=ws,
        pending=not u.password_hash)


def _child_orgs(db: Session, admin: User) -> dict[int, str]:
    """Spazi separati (demo) creati da questa organizzazione: id → nome."""
    return {o.id: o.name for o in db.scalars(
        select(Organization).where(Organization.parent_id == admin.organization_id)).all()}


def _target(db: Session, admin: User, user_id: int) -> User:
    u = db.get(User, user_id)
    if u is None or (u.organization_id != admin.organization_id and u.organization_id not in _child_orgs(db, admin)):
        raise HTTPException(404, "Utente non trovato.")
    return u


@router.get("/users", response_model=list[AdminUserOut])
def list_users(admin: User = Depends(get_admin_user), db: Session = Depends(get_db)):
    child = _child_orgs(db, admin)
    users = db.scalars(
        select(User).where(User.organization_id.in_([admin.organization_id, *child])).order_by(User.created_at)
    ).all()
    return [_out(u, child.get(u.organization_id)) for u in users]


@router.post("/users", response_model=AdminUserOut)
def create_user(body: AdminUserCreate, admin: User = Depends(get_admin_user), db: Session = Depends(get_db)):
    email = (body.email or "").strip().lower()
    if not email or "@" not in email:
        raise HTTPException(400, "Email non valida.")
    if body.password and len(body.password) < 8:
        raise HTTPException(400, "La password deve avere almeno 8 caratteri.")
    exists = db.scalar(select(func.count()).select_from(User).where(func.lower(User.email) == email))
    if exists:
        raise HTTPException(400, "Esiste già un utente con questa email.")
    org_id, ws = admin.organization_id, None
    if body.separate:
        ws = f"Demo · {(body.full_name or email).strip()}"[:200]
        org = Organization(name=ws, parent_id=admin.organization_id)
        db.add(org); db.flush(); org_id = org.id
    u = User(
        organization_id=org_id, email=email,
        password_hash=(hash_password(body.password) if body.password else ""),
        full_name=(body.full_name or None),
        role="member", is_active=1, credits=body.credits, credits_used=0)
    db.add(u); db.commit(); db.refresh(u)
    out = _out(u, ws)
    if not body.password:
        out.invite_url = invite_url(u.id)
    return out


@router.post("/users/{user_id}/invite", response_model=AdminUserOut)
def new_invite(user_id: int, admin: User = Depends(get_admin_user), db: Session = Depends(get_db)):
    """Nuovo link d'invito per chi non ha ancora scelto la password."""
    u = _target(db, admin, user_id)
    if u.password_hash:
        raise HTTPException(409, "Utente già attivato: per un nuovo accesso imposta una password.")
    out = _out(u, _child_orgs(db, admin).get(u.organization_id))
    out.invite_url = invite_url(u.id)
    return out


@router.patch("/users/{user_id}", response_model=AdminUserOut)
def update_user(user_id: int, body: AdminUserPatch, admin: User = Depends(get_admin_user), db: Session = Depends(get_db)):
    u = _target(db, admin, user_id)
    if u.role == "owner":
        raise HTTPException(403, "Il proprietario non è modificabile.")
    if body.separate and u.organization_id == admin.organization_id:
        if u.role in ADMIN_ROLES or u.id == admin.id:
            raise HTTPException(403, "Un amministratore non può essere spostato in uno spazio separato.")
        org = Organization(name=f"Demo · {(u.full_name or u.email).strip()}"[:200], parent_id=admin.organization_id)
        db.add(org); db.flush(); u.organization_id = org.id
    if body.join and u.organization_id != admin.organization_id:
        # dallo spazio separato (demo) a quello principale: vede i clienti e i progetti dell'organizzazione;
        # i suoi clienti e progetti vengono con lui (lo spazio separato resta, vuoto)
        old_org = u.organization_id
        u.organization_id = admin.organization_id
        for c in db.scalars(select(Client).where(Client.organization_id == old_org)).all():
            c.organization_id = admin.organization_id
        for p in db.scalars(select(Project).where(Project.organization_id == old_org)).all():
            p.organization_id = admin.organization_id
    if body.credits is not None:
        u.credits = max(0, int(body.credits))
    if body.reset_used:
        u.credits_used = 0
    if body.is_active is not None:
        u.is_active = 1 if body.is_active else 0
    if body.full_name is not None:
        u.full_name = body.full_name or None
    if body.role is not None:
        if body.role not in ("member", "viewer") or u.role in ADMIN_ROLES:
            raise HTTPException(400, "Ruolo non valido.")
        u.role = body.role
    if body.password:
        if len(body.password) < 8:
            raise HTTPException(400, "La password deve avere almeno 8 caratteri.")
        u.password_hash = hash_password(body.password)
    db.add(u); db.commit(); db.refresh(u)
    return _out(u, _child_orgs(db, admin).get(u.organization_id))


@router.delete("/users/{user_id}")
def delete_user(user_id: int, admin: User = Depends(get_admin_user), db: Session = Depends(get_db)):
    u = _target(db, admin, user_id)
    if u.role == "owner":
        raise HTTPException(403, "Il proprietario non è eliminabile.")
    db.delete(u); db.commit()
    return {"ok": True}
