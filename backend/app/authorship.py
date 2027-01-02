"""Chi ha creato un progetto e chi ha fatto l'ultima modifica, e quando."""
from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import push
from .models import Project, User

# Dati scaricati o contati dal programma e scelte di sola vista: non sono modifiche al progetto.
_AUTO = {"site_climate", "net_profile", "ceres_rev", "comments_off"}
# Elenchi che nascono vuoti: una voce in più è una modifica. Negli altri una chiave nuova
# può essere solo il valore predefinito che l'app aggiunge aprendo il progetto.
_BY_FIELD = {"frost", "crop_season", "crop_cal", "map_notes", "soil_study", "field_plans", "systems"}


def _differs(a, b) -> bool:
    if isinstance(a, dict) and isinstance(b, dict) and a:
        return any(_differs(v, b.get(k)) for k, v in a.items())
    return a != b


def settings_changed(old: dict, new: dict) -> bool:
    for k in set(old) | set(new):
        if k in _AUTO:
            continue
        a, b = push._norm(old.get(k)) or None, push._norm(new.get(k)) or None
        if k == "design" and isinstance(a, dict) and isinstance(b, dict):      # suolo letto da solo dal satellite
            auto = set() if b.get("infT") else {"infiltration", "soilKey"}
            auto |= set() if b.get("surfT") else {"surfStore"}
            a, b = ({q: v for q, v in d.items() if q not in auto} for d in (a, b))
        if k in _BY_FIELD:
            hit = a != b
        elif k not in old:          # predefinito aggiunto alla prima apertura
            hit = False
        else:
            hit = a != b if k in push.SETTING_WHAT else _differs(a, b)
        if hit:
            return True
    return False


def touch(p: Project, user: User) -> None:
    """Segna la modifica (stessa transazione del salvataggio: chi chiama fa commit). Chi ha la sola lettura si ferma qui."""
    can_edit(user)
    p.updated_at, p.updated_by_id = push.now(), user.id


def can_edit(user: User) -> None:
    if user.role == "viewer":
        raise HTTPException(403, "Il tuo accesso è in sola lettura.")


def born(p: Project, user: User) -> None:
    p.created_by_id = user.id
    touch(p, user)


def named(db: Session, ps: list[Project]) -> list[Project]:
    """Aggiunge i nomi da mostrare: un'unica lettura degli utenti per tutto l'elenco."""
    ids = {i for p in ps for i in (p.created_by_id, p.updated_by_id) if i is not None}
    who = {u.id: u.full_name or u.email.split("@")[0] for u in db.scalars(select(User).where(User.id.in_(ids))).all()} if ids else {}
    for p in ps:
        p.created_by, p.updated_by = who.get(p.created_by_id), who.get(p.updated_by_id)
    return ps
