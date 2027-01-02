"""Setup SQLAlchemy DB-agnostico (SQLite in dev, Postgres in prod)."""
from __future__ import annotations

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import settings


def _normalize(url: str) -> str:
    # Render fornisce spesso "postgres://": SQLAlchemy vuole il driver psycopg v3.
    if url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql+psycopg://", 1)
    elif url.startswith("postgresql://") and "+psycopg" not in url:
        url = url.replace("postgresql://", "postgresql+psycopg://", 1)
    return url


DATABASE_URL = _normalize(settings.database_url)

connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(DATABASE_URL, connect_args=connect_args, pool_pre_ping=True, future=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)


class Base(DeclarativeBase):
    pass


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _ensure_columns() -> None:
    """Micro-migrazione idempotente: aggiunge colonne nuove a tabelle già
    esistenti (create_all non altera tabelle preesistenti). Sicura su
    SQLite e Postgres; ignora l'errore se la colonna c'è già."""
    from sqlalchemy import inspect, text
    insp = inspect(engine)
    tables = set(insp.get_table_names())
    stmts = []
    if "areas" in tables:
        cols = {c["name"] for c in insp.get_columns("areas")}
        if "parent_area_id" not in cols:
            stmts.append("ALTER TABLE areas ADD COLUMN parent_area_id INTEGER")
        if "kind" not in cols:
            stmts.append("ALTER TABLE areas ADD COLUMN kind VARCHAR(20) DEFAULT 'field'")
        for col, typ in (("parked", "INTEGER DEFAULT 0 NOT NULL"), ("settings_json", "TEXT"), ("summary_json", "TEXT")):
            if col not in cols:
                stmts.append(f"ALTER TABLE areas ADD COLUMN {col} {typ}")
    # Multi-tenant: organizzazione sui clienti già esistenti (NULL → assegnata
    # alla prima organizzazione creata, vedi backfill nella registrazione owner).
    if "clients" in tables:
        ccols = {c["name"] for c in insp.get_columns("clients")}
        if "organization_id" not in ccols:
            stmts.append("ALTER TABLE clients ADD COLUMN organization_id INTEGER")
    if "projects" in tables:
        pcols = {c["name"] for c in insp.get_columns("projects")}
        if "organization_id" not in pcols:
            stmts.append("ALTER TABLE projects ADD COLUMN organization_id INTEGER")
        if "settings_json" not in pcols:
            stmts.append("ALTER TABLE projects ADD COLUMN settings_json TEXT")
        for col, typ in (("created_by_id", "INTEGER"), ("updated_by_id", "INTEGER"), ("updated_at", "TIMESTAMP")):
            if col not in pcols:
                stmts.append(f"ALTER TABLE projects ADD COLUMN {col} {typ}")
    if "users" in tables:
        ucols = {c["name"] for c in insp.get_columns("users")}
        for col, typ in (("apps", "VARCHAR(60)"), ("smart", "INTEGER")):
            if col not in ucols:
                stmts.append(f"ALTER TABLE users ADD COLUMN {col} {typ}")
    if "organizations" in tables:
        ocols = {c["name"] for c in insp.get_columns("organizations")}
        if "parent_id" not in ocols:
            stmts.append("ALTER TABLE organizations ADD COLUMN parent_id INTEGER")
    if "share_views" in tables:
        vcols = {c["name"] for c in insp.get_columns("share_views")}
        for col, typ in (("expires_at", "TIMESTAMP"), ("pw_hash", "VARCHAR(200)"), ("docs_sig", "VARCHAR(64)"),
                         ("docs_rev", "VARCHAR(40)"), ("docs_at", "TIMESTAMP")):
            if col not in vcols:
                stmts.append(f"ALTER TABLE share_views ADD COLUMN {col} {typ}")
    if "share_comments" in tables:
        if "ref" not in {c["name"] for c in insp.get_columns("share_comments")}:
            stmts.append("ALTER TABLE share_comments ADD COLUMN ref VARCHAR(200)")
    for tab, add in (("organizations", (("uid", "VARCHAR(36)"),)), ("clients", (("uid", "VARCHAR(36)"), ("mercurius_id", "VARCHAR(64)"))),
                     ("projects", (("uid", "VARCHAR(36)"), ("mercurius_id", "VARCHAR(64)"), ("smart_json", "TEXT"))), ("origin_searches", (("project_id", "INTEGER"),))):
        if tab in tables:
            have = {c["name"] for c in insp.get_columns(tab)}
            stmts += [f"ALTER TABLE {tab} ADD COLUMN {c} {y}" for c, y in add if c not in have]
    for s in stmts:
        try:
            with engine.begin() as conn:
                conn.execute(text(s))
        except Exception:  # noqa: BLE001  (colonna già presente / race)
            pass
    # Backfill idempotente dell'organizzazione dei progetti: quella del cliente;
    # i progetti senza cliente vanno all'unica organizzazione, se ce n'è una sola.
    if "projects" in tables and "clients" in tables:
        try:
            with engine.begin() as conn:
                conn.execute(text(
                    "UPDATE projects SET organization_id = (SELECT c.organization_id FROM clients c "
                    "WHERE c.id = projects.client_id) WHERE organization_id IS NULL AND client_id IS NOT NULL"))
                if "organizations" in tables:
                    orgs = conn.execute(text("SELECT id FROM organizations")).fetchall()
                    if len(orgs) == 1:
                        conn.execute(text("UPDATE projects SET organization_id = :o "
                                          "WHERE organization_id IS NULL AND client_id IS NULL"), {"o": orgs[0][0]})
        except Exception:  # noqa: BLE001
            pass


def _backfill_updated() -> None:
    """Progetti precedenti: la data dell'ultima modifica è quella dell'ultimo salvataggio di campi, livelli o
    rilievi; l'autore si conosce solo per quelli nati sul telefono. Idempotente: tocca solo le righe vuote."""
    from sqlalchemy import func, select
    from .models import Area, FieldProject, FieldRecord, Project, ProjectLayer
    try:
        with SessionLocal() as db:
            rows = db.scalars(select(Project).where(Project.updated_at.is_(None))).all()
            if not rows:
                return
            last = [dict(db.execute(select(m.project_id, func.max(m.created_at)).group_by(m.project_id)).all())
                    for m in (Area, ProjectLayer, FieldRecord)]
            born = {f.project_id: f for f in db.scalars(select(FieldProject)).all()}
            for p in rows:
                p.updated_at = max([p.created_at, *(d[p.id] for d in last if d.get(p.id))])
                f = born.get(p.id)
                if f and p.created_by_id is None and f.created_at >= p.created_at:
                    p.created_by_id = f.user_id
            db.commit()
    except Exception:  # noqa: BLE001  (un'altra istanza sta già facendo lo stesso)
        pass


def _backfill_creator() -> None:
    """Progetti nati prima che si registrasse l'autore: il creatore è il titolare dell'organizzazione
    (scelta di Andrea, 1/1/2027). Non tocca data e autore dell'ultima modifica."""
    from sqlalchemy import func, select, update
    from .models import Project, User
    try:
        with SessionLocal() as db:
            owners = db.execute(select(User.organization_id, func.min(User.id)).where(User.role == "owner").group_by(User.organization_id)).all()
            for org, uid in owners:
                db.execute(update(Project).where(Project.organization_id == org, Project.created_by_id.is_(None)).values(created_by_id=uid))
            db.commit()
    except Exception:  # noqa: BLE001
        pass


def _backfill_uid() -> None:
    """Codice universale per organizzazioni, clienti e progetti nati prima del registro comune."""
    from sqlalchemy import select
    from .models import Client, Organization, Project, new_uid
    with SessionLocal() as db:
        for m in (Organization, Client, Project):
            for x in db.scalars(select(m).where(m.uid.is_(None)).with_for_update()):
                x.uid = new_uid()
        db.commit()


def _name_owner() -> None:
    """Nome completo del titolare, mancante dalla registrazione (chiesto da lui, 1/1/2027). Solo se è vuoto."""
    from sqlalchemy import func, or_, update
    from .models import User
    try:
        with SessionLocal() as db:
            db.execute(update(User).where(func.lower(User.email) == "a.magnano@nabugroup.it", or_(User.full_name.is_(None), User.full_name == ""))
                       .values(full_name="Andrea Magnano"))
            db.commit()
    except Exception:  # noqa: BLE001
        pass


def init_db() -> None:
    from . import models  # noqa: F401  (registra le tabelle)
    Base.metadata.create_all(bind=engine)
    _ensure_columns()
    _backfill_updated()
    _backfill_creator()
    _backfill_uid()
    _name_owner()
