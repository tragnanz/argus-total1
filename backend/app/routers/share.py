"""Link pubblici di sola lettura di un progetto.

Ogni progetto può avere PIÙ link, ognuno con la propria configurazione di
visibilità (quali campi/aree e gruppi di pivot mostrare). Così si possono far
vedere a clienti diversi viste diverse dello stesso impianto.

- POST   /api/projects/{id}/shares  → crea un nuovo link (nome + config)
- GET    /api/projects/{id}/shares  → elenca i link del progetto
- DELETE /api/shares/{token}        → elimina un link
- GET    /api/share/{token}         → dati pubblici (progetto + aree + layer + config)

Relazione tecnica allegata al link (una fotografia, in tutte le lingue):
- PUT    /api/shares/{token}/report       → allega o aggiorna (autenticato)
- GET    /api/share/{token}/report?lang=  → (pubblico) relazione nella lingua chiesta
- GET    /api/share/{token}/report.pdf?lang= → (pubblico) la stessa relazione in PDF

Commenti dei clienti:
- GET    /api/share/{token}/comments      → (pubblico) commenti del link
- POST   /api/share/{token}/comments      → (pubblico) nuovo commento, con limiti anti-abuso
- GET    /api/projects/{id}/comments      → tutti i commenti del progetto (autenticato)
- POST   /api/projects/{id}/comments/seen → segna tutti come letti
- PATCH  /api/comments/{id}               → letto / risolto
- DELETE /api/comments/{id}               → elimina
"""
from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import json
import secrets
import threading
import time
from collections import deque

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..config import settings
from ..models import Area, Project, ProjectLayer, Share, ShareComment, ShareEvent, ShareFile, ShareReport, ShareView, User
from ..security import get_current_user, hash_password, verify_password
from ..access import own_project

router = APIRouter(prefix="/api", tags=["share"])


class ShareIn(BaseModel):
    name: str | None = None
    # eslint: config di visibilità del link (hiddenFields/hiddenPivots per id area)
    config: dict | None = None


class ShareOut(BaseModel):
    token: str
    name: str
    created_at: str | None = None
    report_langs: list[str] | None = None
    files: list[str] | None = None
    expires_at: str | None = None
    has_password: bool = False
    opens: int = 0
    downloads: int = 0
    last_open: str | None = None
    docs_sig: str | None = None
    docs_rev: str | None = None
    docs_at: str | None = None
    report_lang: str | None = None


def _iso(d: dt.datetime | None) -> str | None:
    return d.isoformat() if d else None


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)


def _ip(request: Request) -> str:
    return (request.headers.get("x-forwarded-for", "").split(",")[0].strip()
            or (request.client.host if request.client else "?"))


def _who(request: Request) -> str:
    """Impronta troncata dell'IP (non reversibile): serve solo a non contare due volte la stessa visita."""
    return hashlib.sha256((_ip(request) + "|" + settings.jwt_secret).encode()).hexdigest()[:16]


def _key_for(sv: ShareView) -> str:
    """Chiave d'accesso di un link con password: cambia se cambia la password."""
    return hmac.new(settings.jwt_secret.encode(), f"{sv.token}|{sv.pw_hash}".encode(), hashlib.sha256).hexdigest()[:32]


def _guard(db: Session, token: str, request: Request) -> tuple[int, str]:
    """Come _share_of, ma per le richieste pubbliche: link scaduto → 410, password mancante o errata → 401."""
    sv = db.scalar(select(ShareView).where(ShareView.token == token))
    if sv:
        if sv.expires_at and _now() > sv.expires_at:
            raise HTTPException(410, "Link scaduto")
        if sv.pw_hash:
            k = request.headers.get("x-share-key") or request.query_params.get("k") or ""
            if not k or not hmac.compare_digest(k, _key_for(sv)):
                raise HTTPException(401, "password")
        return sv.project_id, sv.name
    return _share_of(db, token)


_EV_GAP = {"open": 1800, "download": 600, "read": 1800}


def _log(db: Session, project_id: int, token: str, kind: str, what: str, request: Request) -> None:
    """Registra un'apertura o un download; la stessa visita (stessa impronta) non si conta di nuovo a breve."""
    try:
        who = _who(request)
        since = _now() - dt.timedelta(seconds=_EV_GAP.get(kind, 600))
        if db.scalar(select(ShareEvent.id).where(ShareEvent.token == token, ShareEvent.kind == kind, ShareEvent.what == what,
                                                 ShareEvent.who == who, ShareEvent.at >= since).limit(1)):
            return
        db.add(ShareEvent(token=token, project_id=project_id, kind=kind, what=what[:24], who=who, at=_now()))
        db.commit()
    except Exception:  # noqa: BLE001  (il conteggio non deve mai bloccare il link)
        db.rollback()


# ---- Compat: singolo link legacy (una tantum per progetto) ----
@router.post("/projects/{project_id}/share")
def create_share_legacy(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = own_project(db, user, project_id)
    s = db.scalar(select(Share).where(Share.project_id == project_id))
    if not s:
        s = Share(token=secrets.token_urlsafe(9), project_id=project_id)
        db.add(s)
        db.commit()
        db.refresh(s)
    return {"token": s.token}


# ---- Link multipli con configurazione di visibilità ----
@router.post("/projects/{project_id}/shares", response_model=ShareOut)
def create_share(project_id: int, body: ShareIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = own_project(db, user, project_id)
    name = (body.name or "").strip() or "Vista"
    sv = ShareView(
        token=secrets.token_urlsafe(9), project_id=project_id,
        name=name[:200], config=json.dumps(body.config or {}),
    )
    db.add(sv)
    db.commit()
    db.refresh(sv)
    return ShareOut(token=sv.token, name=sv.name, created_at=sv.created_at.isoformat() if sv.created_at else None)


@router.get("/projects/{project_id}/shares", response_model=list[ShareOut])
def list_shares(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    own_project(db, user, project_id)
    rows = db.scalars(
        select(ShareView).where(ShareView.project_id == project_id)
        .order_by(ShareView.created_at.desc())
    ).all()
    rr = db.scalars(select(ShareReport).where(ShareReport.project_id == project_id)).all()
    reps = {r.token: r.langs.split(",") for r in rr}
    rdl = {r.token: r.default_lang for r in rr}
    fl: dict[str, list[str]] = {}
    for tk, kd in db.execute(select(ShareFile.token, ShareFile.kind).where(ShareFile.project_id == project_id)).all():
        fl.setdefault(tk, []).append(kd)
    ev: dict[str, dict] = {}
    for tk, kd, at in db.execute(select(ShareEvent.token, ShareEvent.kind, ShareEvent.at).where(ShareEvent.project_id == project_id)).all():
        e = ev.setdefault(tk, {"open": 0, "download": 0, "last": None})
        if kd == "open":
            e["open"] += 1
            if at and (e["last"] is None or at > e["last"]):
                e["last"] = at
        elif kd == "download":
            e["download"] += 1
    return [ShareOut(token=x.token, name=x.name, created_at=_iso(x.created_at),
                     report_langs=reps.get(x.token), files=fl.get(x.token),
                     expires_at=_iso(x.expires_at), has_password=bool(x.pw_hash),
                     opens=ev.get(x.token, {}).get("open", 0), downloads=ev.get(x.token, {}).get("download", 0),
                     last_open=_iso(ev.get(x.token, {}).get("last")),
                     docs_sig=x.docs_sig, docs_rev=x.docs_rev, docs_at=_iso(x.docs_at), report_lang=rdl.get(x.token)) for x in rows]


class SharePatch(BaseModel):
    name: str | None = Field(default=None, max_length=200)
    expires_at: dt.datetime | None = None          # null = nessuna scadenza
    password: str | None = Field(default=None, max_length=72)   # "" = togli la password
    docs_sig: str | None = Field(default=None, max_length=64)
    docs_rev: str | None = Field(default=None, max_length=40)
    default_lang: str | None = Field(default=None, max_length=8)   # lingua della relazione proposta al cliente


@router.patch("/shares/{token}", response_model=ShareOut)
def patch_share(token: str, body: SharePatch, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Nome, scadenza e password del link; firma e revisione del progetto dei documenti allegati."""
    sv = db.scalar(select(ShareView).where(ShareView.token == token))
    if not sv:
        raise HTTPException(404, "Link non trovato")
    own_project(db, user, sv.project_id)
    f = body.model_fields_set
    if "name" in f and (body.name or "").strip():
        sv.name = body.name.strip()[:200]
    if "expires_at" in f:
        e = body.expires_at
        sv.expires_at = e.astimezone(dt.timezone.utc).replace(tzinfo=None) if e and e.tzinfo else e
    if "password" in f:
        pw = (body.password or "").strip()
        if pw and len(pw) < 4:
            raise HTTPException(422, "La password deve avere almeno 4 caratteri")
        sv.pw_hash = hash_password(pw) if pw else None
    if "docs_sig" in f:
        sv.docs_sig = body.docs_sig; sv.docs_at = _now()
    if "docs_rev" in f:
        sv.docs_rev = body.docs_rev
    if "default_lang" in f and body.default_lang:
        rep = db.scalar(select(ShareReport).where(ShareReport.token == token))
        if not rep or body.default_lang not in rep.langs.split(","):
            raise HTTPException(422, "Relazione non disponibile in questa lingua")
        rep.default_lang = body.default_lang
    db.commit(); db.refresh(sv)
    return ShareOut(token=sv.token, name=sv.name, created_at=_iso(sv.created_at), expires_at=_iso(sv.expires_at),
                    has_password=bool(sv.pw_hash), docs_sig=sv.docs_sig, docs_rev=sv.docs_rev, docs_at=_iso(sv.docs_at))


@router.get("/shares/{token}/events")
def share_events(token: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Ultime aperture e download del link (dal più recente)."""
    project_id, _ = _share_of(db, token)
    own_project(db, user, project_id)
    rows = db.scalars(select(ShareEvent).where(ShareEvent.token == token).order_by(ShareEvent.at.desc(), ShareEvent.id.desc()).limit(200)).all()
    return [{"kind": e.kind, "what": e.what, "at": _iso(e.at)} for e in rows]


class UnlockIn(BaseModel):
    password: str = Field(min_length=1, max_length=72)


@router.post("/share/{token}/unlock")
def unlock_share(token: str, body: UnlockIn, request: Request, db: Session = Depends(get_db)):
    """Password del link → chiave d'accesso (da rimandare come header X-Share-Key o parametro k)."""
    sv = db.scalar(select(ShareView).where(ShareView.token == token))
    if not sv:
        raise HTTPException(404, "Link non valido o revocato")
    if sv.expires_at and _now() > sv.expires_at:
        raise HTTPException(410, "Link scaduto")
    if not sv.pw_hash:
        return {"key": ""}
    if not _rate_ok(f"pw|{_ip(request)}|{token}"):
        raise HTTPException(429, "Troppi tentativi: riprova tra qualche minuto")
    if not verify_password(body.password, sv.pw_hash):
        raise HTTPException(403, "Password errata")
    return {"key": _key_for(sv)}


@router.delete("/shares/{token}", status_code=204)
def delete_share(token: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    sv = db.scalar(select(ShareView).where(ShareView.token == token))
    if sv:
        own_project(db, user, sv.project_id)          # 404 se il link è di un'altra organizzazione
        db.delete(sv)
        for e in db.scalars(select(ShareEvent).where(ShareEvent.token == token)).all():
            db.delete(e)
        rep = db.scalar(select(ShareReport).where(ShareReport.token == token))
        if rep:
            db.delete(rep)
        for f in db.scalars(select(ShareFile).where(ShareFile.token == token)).all():
            db.delete(f)
        db.commit()
        _pdf_drop(token)


@router.get("/share/{token}")
def get_share(token: str, request: Request, db: Session = Depends(get_db)):
    _guard(db, token, request)                 # scaduto → 410, password → 401
    # cerca prima tra i link multipli (con config), poi tra i legacy
    sv = db.scalar(select(ShareView).where(ShareView.token == token))
    config = None
    project_id = None
    if sv:
        project_id = sv.project_id
        try:
            config = json.loads(sv.config) if sv.config else {}
        except Exception:  # noqa: BLE001
            config = {}
    else:
        s = db.scalar(select(Share).where(Share.token == token))
        if not s:
            raise HTTPException(404, "Link non valido o revocato")
        project_id = s.project_id

    p = db.get(Project, project_id)
    if not p:
        raise HTTPException(404, "Progetto non trovato")
    areas = db.scalars(select(Area).where(Area.project_id == p.id, Area.parked == 0)).all()
    layers = db.scalars(select(ProjectLayer).where(ProjectLayer.project_id == p.id, ProjectLayer.kind != "variant")).all()
    rep = db.scalar(select(ShareReport).where(ShareReport.token == token))
    files = db.execute(select(ShareFile.kind, ShareFile.name, ShareFile.mime, ShareFile.size, ShareFile.pages, ShareFile.updated_at)
                       .where(ShareFile.token == token)).all()
    _log(db, p.id, token, "open", "", request)
    return {
        "expires_at": _iso(sv.expires_at) if sv else None,
        "docs_rev": sv.docs_rev if sv else None,
        "project": {"name": p.name, "crop": p.crop},
        "files": [{"kind": k, "name": n, "mime": m, "size": sz, "pages": pg, "updated_at": u.isoformat() if u else None} for k, n, m, sz, pg, u in files],
        "config": config,
        "report": {"langs": rep.langs.split(","), "default_lang": rep.default_lang, "revision": rep.revision,
                   "updated_at": rep.updated_at.isoformat() if rep.updated_at else None} if rep else None,
        "areas": [
            {
                "id": a.id,
                "parent_area_id": getattr(a, "parent_area_id", None),
                "kind": getattr(a, "kind", None) or "field",
                "name": a.name,
                "geojson": json.loads(a.geojson),
                "area_ha": a.area_ha,
            }
            for a in areas
        ],
        "layers": [
            {"kind": l.kind, "name": l.name, "data": json.loads(l.data)}
            for l in layers
        ],
    }


# ---------------- Commenti dei clienti ----------------
COMMENT_MAX_PER_LINK = 500            # tetto di commenti per singolo link
_RATE_N, _RATE_WINDOW_S = 10, 600     # max 10 commenti ogni 10 minuti per IP e link
_rate: dict[str, deque] = {}
_rate_lock = threading.Lock()


def _rate_ok(key: str) -> bool:
    now = time.monotonic()
    with _rate_lock:
        q = _rate.setdefault(key, deque())
        while q and now - q[0] > _RATE_WINDOW_S:
            q.popleft()
        if len(q) >= _RATE_N:
            return False
        q.append(now)
        if len(_rate) > 5000:                      # pulizia: niente crescita illimitata
            for k in [k for k, v in _rate.items() if not v]:
                _rate.pop(k, None)
        return True


def _share_of(db: Session, token: str) -> tuple[int, str]:
    """(project_id, nome del link) dal token; 404 se il link non esiste più."""
    sv = db.scalar(select(ShareView).where(ShareView.token == token))
    if sv:
        return sv.project_id, sv.name
    s = db.scalar(select(Share).where(Share.token == token))
    if s:
        return s.project_id, ""
    raise HTTPException(404, "Link non valido o revocato")


class CommentIn(BaseModel):
    author: str = Field(default="", max_length=80)
    body: str = Field(min_length=1, max_length=2000)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lng: float | None = Field(default=None, ge=-180, le=180)
    ref: str | None = Field(default=None, max_length=200)      # oggetto commentato: «livello|nome»


class CommentPatch(BaseModel):
    seen: bool | None = None
    resolved: bool | None = None


def _c_public(c: ShareComment) -> dict:
    return {"id": c.id, "author": c.author, "body": c.body, "lat": c.lat, "lng": c.lng, "ref": c.ref,
            "resolved": bool(c.resolved), "created_at": c.created_at.isoformat() if c.created_at else None}


def _c_full(c: ShareComment) -> dict:
    return {**_c_public(c), "token": c.token, "share_name": c.share_name, "seen": bool(c.seen)}


@router.get("/share/{token}/comments")
def list_link_comments(token: str, request: Request, db: Session = Depends(get_db)):
    _guard(db, token, request)
    rows = db.scalars(select(ShareComment).where(ShareComment.token == token)
                      .order_by(ShareComment.created_at.asc(), ShareComment.id.asc())).all()
    return [_c_public(c) for c in rows]


@router.post("/share/{token}/comments", status_code=201)
def add_link_comment(token: str, body: CommentIn, request: Request, db: Session = Depends(get_db)):
    project_id, share_name = _guard(db, token, request)
    text = body.body.strip()
    if not text:
        raise HTTPException(400, "Commento vuoto")
    ip = (request.headers.get("x-forwarded-for", "").split(",")[0].strip()
          or (request.client.host if request.client else "?"))
    if not _rate_ok(f"{ip}|{token}"):
        raise HTTPException(429, "Troppi commenti in poco tempo: riprova tra qualche minuto")
    n = len(db.scalars(select(ShareComment.id).where(ShareComment.token == token)).all())
    if n >= COMMENT_MAX_PER_LINK:
        raise HTTPException(429, "Raggiunto il numero massimo di commenti per questo link")
    c = ShareComment(project_id=project_id, token=token, share_name=share_name[:200],
                     author=(body.author or "").strip()[:80], body=text,
                     lat=body.lat if body.lng is not None else None,
                     lng=body.lng if body.lat is not None else None,
                     ref=(body.ref or "").strip()[:200] or None)
    db.add(c); db.commit(); db.refresh(c)
    return _c_public(c)


@router.get("/projects/{project_id}/comments")
def list_project_comments(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    own_project(db, user, project_id)
    rows = db.scalars(select(ShareComment).where(ShareComment.project_id == project_id)
                      .order_by(ShareComment.created_at.desc(), ShareComment.id.desc())).all()
    return [_c_full(c) for c in rows]


@router.post("/projects/{project_id}/comments/seen", status_code=204)
def mark_comments_seen(project_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    own_project(db, user, project_id)
    for c in db.scalars(select(ShareComment).where(ShareComment.project_id == project_id,
                                                   ShareComment.seen.is_(False))).all():
        c.seen = True
    db.commit()


def _own_comment(db: Session, user: User, comment_id: int) -> ShareComment:
    c = db.get(ShareComment, comment_id)
    if not c:
        raise HTTPException(404, "Commento non trovato")
    try:
        own_project(db, user, c.project_id)
    except HTTPException:
        raise HTTPException(404, "Commento non trovato") from None
    return c


@router.patch("/comments/{comment_id}")
def update_comment(comment_id: int, body: CommentPatch, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = _own_comment(db, user, comment_id)
    if body.seen is not None:
        c.seen = body.seen
    if body.resolved is not None:
        c.resolved = body.resolved
        if body.resolved:
            c.seen = True
    db.commit(); db.refresh(c)
    return _c_full(c)


@router.delete("/comments/{comment_id}", status_code=204)
def delete_comment(comment_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    c = _own_comment(db, user, comment_id)
    db.delete(c); db.commit()



# ---------------- Relazione tecnica allegata al link ----------------
_REPORT_MAX = 30_000_000          # JSON grezzo di tutte le lingue
_PDF_CACHE: dict[tuple[str, str], tuple[str, bytes]] = {}
_PDF_LOCK = threading.Lock()


def _pdf_drop(token: str) -> None:
    with _PDF_LOCK:
        for k in [k for k in _PDF_CACHE if k[0] == token]:
            _PDF_CACHE.pop(k, None)


def _pack(obj) -> str:
    import base64, zlib
    return base64.b64encode(zlib.compress(json.dumps(obj, ensure_ascii=False).encode("utf-8"), 6)).decode("ascii")


def _unpack(s: str):
    import base64, zlib
    return json.loads(zlib.decompress(base64.b64decode(s)).decode("utf-8"))


class ReportIn(BaseModel):
    docs: dict[str, dict]                      # {lingua: doc della relazione}
    default_lang: str = "it"
    bbox: list[float] | None = None
    revision: str = ""


@router.put("/shares/{token}/report")
def put_share_report(token: str, body: ReportIn, request: Request, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project_id, _name = _share_of(db, token)
    own_project(db, user, project_id)
    if not body.docs:
        raise HTTPException(422, "Relazione vuota")
    raw = int(request.headers.get("content-length") or 0)
    if raw > _REPORT_MAX:
        raise HTTPException(413, "Relazione troppo grande")
    langs = [k for k in body.docs if isinstance(k, str) and 1 < len(k) <= 8][:30]
    dl = body.default_lang if body.default_lang in body.docs else langs[0]
    rep = db.scalar(select(ShareReport).where(ShareReport.token == token))
    if not rep:
        rep = ShareReport(token=token, project_id=project_id, docs="")
        db.add(rep)
    rep.docs = _pack({k: body.docs[k] for k in langs})
    rep.langs = ",".join(langs)
    rep.default_lang = dl
    rep.bbox = json.dumps(body.bbox) if body.bbox and len(body.bbox) == 4 else ""
    rep.revision = body.revision[:40]
    db.commit()
    _pdf_drop(token)
    return {"langs": langs, "default_lang": dl}


def _report_of(db: Session, token: str, lang: str | None, request: Request):
    _guard(db, token, request)                 # 404 se il link non c'è più, 410 se scaduto, 401 senza password
    rep = db.scalar(select(ShareReport).where(ShareReport.token == token))
    if not rep:
        raise HTTPException(404, "Nessuna relazione allegata a questo link")
    docs = _unpack(rep.docs)
    lg = lang if lang in docs else (rep.default_lang if rep.default_lang in docs else next(iter(docs)))
    return rep, docs, lg


@router.get("/share/{token}/report")
def get_share_report(token: str, request: Request, lang: str | None = None, db: Session = Depends(get_db)):
    rep, docs, lg = _report_of(db, token, lang, request)
    _log(db, rep.project_id, token, "read", "relazione", request)
    return {"lang": lg, "langs": list(docs), "default_lang": rep.default_lang, "revision": rep.revision,
            "updated_at": rep.updated_at.isoformat() if rep.updated_at else None, "doc": docs[lg]}


@router.get("/share/{token}/report.pdf")
def get_share_report_pdf(token: str, request: Request, lang: str | None = None, db: Session = Depends(get_db)):
    from fastapi import Response
    rep, docs, lg = _report_of(db, token, lang, request)
    _log(db, rep.project_id, token, "download", "relazione", request)
    stamp = rep.updated_at.isoformat() if rep.updated_at else ""
    with _PDF_LOCK:
        hit = _PDF_CACHE.get((token, lg))
    if hit and hit[0] == stamp:
        pdf = hit[1]
    else:
        import base64
        from analysis.explanatory_note import build_note
        from analysis.variants_pdf import ortho_for_bbox
        from ..main import REV
        from .report import _EXPORT_LOCK, _EXPORT_WAIT_S, _trim_memory
        if not _EXPORT_LOCK.acquire(timeout=_EXPORT_WAIT_S):
            raise HTTPException(503, "Export occupato, riprova fra poco.")
        try:
            cover = None
            bbox = json.loads(rep.bbox) if rep.bbox else None
            if bbox and len(bbox) == 4:
                w, s_, e, n = bbox
                if -180 <= w < e <= 180 and -85 <= s_ < n <= 85 and (e - w) <= 0.6 and (n - s_) <= 0.6:
                    try:
                        o = ortho_for_bbox(w, s_, e, n, ratio=595.0 / (0.56 * 842.0), width_px=1800, quality=82)
                        if o:
                            cover = base64.b64decode(o["immagine"].split(",", 1)[1])
                    except Exception:  # noqa: BLE001
                        cover = None
            pdf = build_note(docs[lg], REV, cover)
        except ValueError as e:
            raise HTTPException(422, str(e))
        finally:
            _EXPORT_LOCK.release(); _trim_memory()
        with _PDF_LOCK:
            if len(_PDF_CACHE) >= 12:
                _PDF_CACHE.pop(next(iter(_PDF_CACHE)))
            _PDF_CACHE[(token, lg)] = (stamp, pdf)
    name = f"relazione_{lg}.pdf"
    return Response(pdf, media_type="application/pdf", headers={"Content-Disposition": f'inline; filename="{name}"'})



# ---------------- Documenti allegati al link (tavole, schede, computo, KMZ, mappa informativa) ----------------
FILE_KINDS = {"tavole": "application/pdf", "elementi": "application/pdf", "schede": "application/pdf", "computo": "application/pdf",
              "kmz": "application/vnd.google-earth.kmz", "map": "application/json"}
_FILE_MAX = 60_000_000


@router.put("/shares/{token}/files/{kind}")
async def put_share_file(token: str, kind: str, request: Request, name: str = "", pages: int = 0,
                         db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Allega (o sostituisce) un documento al link: il corpo della richiesta è il file stesso."""
    if kind not in FILE_KINDS:
        raise HTTPException(422, "Tipo di documento non previsto")
    project_id, _ = _share_of(db, token)
    own_project(db, user, project_id)
    if int(request.headers.get("content-length") or 0) > _FILE_MAX:
        raise HTTPException(413, "File troppo grande")
    data = await request.body()
    if not data or len(data) > _FILE_MAX:
        raise HTTPException(413 if data else 422, "File troppo grande" if data else "File vuoto")
    if FILE_KINDS[kind] == "application/pdf" and not data.startswith(b"%PDF"):
        raise HTTPException(422, "Non è un PDF")
    f = db.scalar(select(ShareFile).where(ShareFile.token == token, ShareFile.kind == kind))
    if not f:
        f = ShareFile(token=token, project_id=project_id, kind=kind, data=b"")
        db.add(f)
    f.data = data; f.size = len(data); f.mime = FILE_KINDS[kind]; f.name = (name or kind)[:200]; f.pages = max(0, int(pages))
    db.commit()
    return {"kind": kind, "size": len(data)}


@router.delete("/shares/{token}/files/{kind}", status_code=204)
def delete_share_file(token: str, kind: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    project_id, _ = _share_of(db, token)
    own_project(db, user, project_id)
    f = db.scalar(select(ShareFile).where(ShareFile.token == token, ShareFile.kind == kind))
    if f:
        db.delete(f); db.commit()


@router.get("/share/{token}/files/{kind}")
def get_share_file(token: str, kind: str, request: Request, download: int = 0, db: Session = Depends(get_db)):
    """Documento allegato al link, pubblico come il link: PDF aperti nel browser (stampabili) o scaricati."""
    from fastapi import Response
    project_id, _ = _guard(db, token, request)
    f = db.scalar(select(ShareFile).where(ShareFile.token == token, ShareFile.kind == kind))
    if not f:
        raise HTTPException(404, "Documento non allegato a questo link")
    ext = {"application/pdf": "pdf", "application/json": "json", "application/vnd.google-earth.kmz": "kmz"}.get(f.mime, "bin")
    fname = "".join(ch if ch.isalnum() or ch in "-_." else "_" for ch in (f.name or kind))
    if not fname.lower().endswith("." + ext):
        fname += "." + ext
    disp = "attachment" if download or ext == "kmz" else "inline"
    if kind != "map":
        _log(db, project_id, token, "download", kind, request)
    return Response(f.data, media_type=f.mime, headers={"Content-Disposition": f'{disp}; filename="{fname}"', "Cache-Control": "private, max-age=300"})
