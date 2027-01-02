"""App da campo: foto e rilievi raccolti sul telefono, anche senza rete, e inviati più tardi.

Ogni foto e ogni rilievo porta un codice unico (uid) generato sul telefono: un invio ripetuto
(rete che cade a metà, app riaperta) non crea doppioni. I rilievi finiscono nel progetto:
- punto con nota e foto  → settings.map_notes (le note della mappa, con fuid e foto)
- campione di suolo      → settings.soil_study[…].samples[i].field (osservazioni di campo)
- area di intervento     → area del progetto, scelta prima di partire per scaricarne la mappa
- confine col GPS        → progetto nato sul telefono: nuova area (campo); se cade nell'area di intervento, ne diventa un campo
                         → progetto arrivato da Total: livello «Commenti» (map_notes con ring), il disegno originale non cambia
"""
from __future__ import annotations

import datetime as dt
import json
import math
import re

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..access import own_client, own_project
from ..authorship import born, touch
from .. import push
from .. import variants as vr
from ..db import get_db
from ..models import Area, Client, FieldPhoto, FieldProject, FieldRecord, Project, User
from ..security import get_current_user

router = APIRouter(prefix="/api", tags=["field"])

UID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
MAX_PHOTO = 6 * 1024 * 1024
NOTE_COLORS = {"#dc2626", "#ea580c", "#ca8a04", "#16a34a", "#2563eb", "#7c3aed"}


def _uid(v: str) -> str:
    if not UID_RE.match(v or ""):
        raise HTTPException(400, "Codice del rilievo non valido")
    return v


def _settings(p) -> dict:
    s = p.settings
    return s if isinstance(s, dict) else {}


def _save_settings(p, s: dict) -> None:
    raw = json.dumps(s, ensure_ascii=False)
    if len(raw) > 2_000_000:
        raise HTTPException(413, "Impostazioni di progetto troppo grandi")
    p.settings_json = raw


def _num(v, lo=None, hi=None):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(x) or (lo is not None and x < lo) or (hi is not None and x > hi):
        return None
    return x


def _txt(v, n=2000) -> str:
    return str(v or "").strip()[:n]


def _photos(v) -> list[str]:
    return [x for x in (v or []) if isinstance(x, str) and UID_RE.match(x)][:12]


def ring_area_ha(ring: list[list[float]]) -> float:
    """Area geodetica di un anello lon/lat (formula sferica, raggio medio WGS84)."""
    if len(ring) < 3:
        return 0.0
    R = 6371008.8
    tot = 0.0
    n = len(ring)
    for i in range(n):
        lon1, lat1 = ring[i]
        lon2, lat2 = ring[(i + 1) % n]
        tot += math.radians(lon2 - lon1) * (2 + math.sin(math.radians(lat1)) + math.sin(math.radians(lat2)))
    return abs(tot * R * R / 2) / 10_000


# ---------------------------------------------------------------- progetto creato in campo

class NewProjectIn(BaseModel):
    uid: str
    name: str = Field(min_length=1, max_length=200)
    client_id: int | None = None
    client_name: str | None = Field(default=None, max_length=200)


def _project_out(db: Session, p: Project, dup: bool) -> dict:
    cl = db.get(Client, p.client_id) if p.client_id else None
    return {"id": p.id, "name": p.name, "client_id": p.client_id, "client": cl.name if cl else None, "dup": dup}


@router.post("/field/projects")
def create_field_project(body: NewProjectIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Progetto creato sul telefono, anche senza rete: stesso uid = stesso progetto. Se il cliente scelto non
    c'è più si usa (o si crea) quello con lo stesso nome: il lavoro fatto in campo non resta mai bloccato."""
    _uid(body.uid)

    def known():
        x = db.get(FieldProject, body.uid)
        return _project_out(db, own_project(db, user, x.project_id), True) if x else None
    if (old := known()):
        return old
    cl = None
    if body.client_id is not None:
        try:
            cl = own_client(db, user, body.client_id)
        except HTTPException:
            cl = None
    name = _txt(body.client_name, 200)
    if not cl and name:
        cl = db.scalar(select(Client).where(Client.organization_id == user.organization_id, func.lower(Client.name) == name.lower()).order_by(Client.id))
        if not cl:
            cl = Client(name=name, organization_id=user.organization_id)
            db.add(cl); db.flush()
    if not cl:
        raise HTTPException(400, "Serve il cliente del progetto")
    p = Project(name=_txt(body.name, 200) or "Campo", client_id=cl.id, organization_id=user.organization_id)
    born(p, user)
    db.add(p); db.flush()
    db.add(FieldProject(uid=body.uid, project_id=p.id, user_id=user.id))
    try:
        db.flush()
    except IntegrityError:                     # stesso invio arrivato due volte insieme
        db.rollback()
        if (old := known()):
            return old
        raise HTTPException(409, "Progetto già in creazione") from None
    push.queue(db, p.id, user.id, "field", {"newproject": 1})
    db.commit()
    return _project_out(db, p, False)


# ---------------------------------------------------------------- foto

@router.put("/projects/{project_id}/field/photos/{uid}")
async def put_photo(project_id: int, uid: str, request: Request, db: Session = Depends(get_db),
                    user: User = Depends(get_current_user)):
    own_project(db, user, project_id)
    _uid(uid)
    old = db.scalar(select(FieldPhoto).where(FieldPhoto.uid == uid))
    if old:
        if old.project_id != project_id:
            raise HTTPException(409, "Codice già usato")
        return {"uid": uid, "size": old.size, "dup": True}
    body = await request.body()
    if not body:
        raise HTTPException(400, "Foto vuota")
    if len(body) > MAX_PHOTO:
        raise HTTPException(413, "Foto troppo grande")
    mime = (request.headers.get("content-type") or "image/jpeg").split(";")[0].strip()
    if not mime.startswith("image/"):
        raise HTTPException(415, "Serve un'immagine")
    db.add(FieldPhoto(uid=uid, project_id=project_id, mime=mime[:80], size=len(body), data=body))
    db.commit()
    return {"uid": uid, "size": len(body)}


@router.get("/projects/{project_id}/field/photos/{uid}")
def get_photo(project_id: int, uid: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    own_project(db, user, project_id)
    ph = db.scalar(select(FieldPhoto).where(FieldPhoto.uid == _uid(uid), FieldPhoto.project_id == project_id))
    if not ph:
        raise HTTPException(404, "Foto non trovata")
    return Response(ph.data, media_type=ph.mime, headers={"Cache-Control": "private, max-age=31536000, immutable"})


# ---------------------------------------------------------------- rilievi

class RecIn(BaseModel):
    uid: str
    kind: str
    data: dict = Field(default_factory=dict)


class RecsIn(BaseModel):
    records: list[RecIn] = Field(default_factory=list, max_length=200)


def _apply_note(s: dict, r: RecIn, user: User) -> dict:
    d = r.data
    lat, lng = _num(d.get("lat"), -90, 90), _num(d.get("lng"), -180, 180)
    if lat is None or lng is None:
        raise ValueError("coordinate mancanti")
    notes = [n for n in (s.get("map_notes") or []) if isinstance(n, dict)]
    nid = max([int(n.get("id") or 0) for n in notes] + [int(dt.datetime.now().timestamp() * 1000)]) + 1
    color = d.get("color") if d.get("color") in NOTE_COLORS else "#2563eb"
    n = {"id": nid, "lat": lat, "lng": lng, "title": _txt(d.get("title"), 120), "note": _txt(d.get("note")),
         "color": color, "fuid": r.uid, "photos": _photos(d.get("photos")), "at": _txt(d.get("at"), 40),
         "by": user.email, "acc": _num(d.get("acc"), 0, 10_000)}
    path = d.get("path")                                   # percorso posato, dalla tracciatura in campo: [[lng, lat], …]
    if isinstance(path, list):
        q = [[_num(c[0], -180, 180), _num(c[1], -90, 90)] for c in path[:2000] if isinstance(c, (list, tuple)) and len(c) >= 2]
        q = [[round(c[0], 7), round(c[1], 7)] for c in q if c[0] is not None and c[1] is not None]
        if len(q) >= 2:
            n["path"] = q
    notes.append(n)
    s["map_notes"] = notes
    return {"note_id": nid}


def _apply_comment(s: dict, r: RecIn, user: User) -> dict:
    """Confine rilevato su un progetto che arriva da Total: non tocca i campi, resta un commento con la sua forma."""
    ring, holes, ha = _shape(r.data)
    xs, ys = [c[0] for c in ring], [c[1] for c in ring]
    lat, lng = sum(ys) / len(ys), sum(xs) / len(xs)
    if not _inside(lng, lat, ring):                       # forma concava: il segnaposto va su un vertice
        lng, lat = ring[0]
    d = {**r.data, "lat": lat, "lng": lng, "title": r.data.get("name") or "Campo rilevato", "color": r.data.get("color") or "#7c3aed"}
    out = _apply_note(s, RecIn(uid=r.uid, kind="note", data=d), user)
    rd = lambda q: [[round(c[0], 7), round(c[1], 7)] for c in q]
    s["map_notes"][-1].update({"ring": rd(ring), "ha": ha, **({"holes": [rd(h) for h in holes]} if holes else {})})
    return {**out, "area_ha": ha}


def _apply_sample(s: dict, r: RecIn, user: User) -> dict:
    d = r.data
    sid, key = _txt(d.get("sample_id"), 40), _txt(d.get("key"), 80)
    obs = {"lat": _num(d.get("lat"), -90, 90), "lon": _num(d.get("lon"), -180, 180), "acc": _num(d.get("acc"), 0, 10_000),
           "depth_cm": _num(d.get("depth_cm"), 0, 300), "texture": _txt(d.get("texture"), 30),
           "moist": _txt(d.get("moist"), 30), "ph": _num(d.get("ph"), 0, 14), "note": _txt(d.get("note")),
           "photos": _photos(d.get("photos")), "at": _txt(d.get("at"), 40), "by": user.email, "fuid": r.uid}
    obs = {k: v for k, v in obs.items() if v not in (None, "", [])}
    studies = s.get("soil_study") if isinstance(s.get("soil_study"), dict) else {}
    keys = [key] if key in studies else list(studies.keys())
    for k in keys:
        st = studies.get(k)
        if not isinstance(st, dict):
            continue
        for smp in st.get("samples") or []:
            if isinstance(smp, dict) and str(smp.get("id")) == sid:
                smp["field"] = obs
                s["soil_study"] = studies
                return {"sample": sid, "key": k}
    # campione non previsto (o studio rifatto nel frattempo): resta come nota della mappa
    lat, lon = obs.get("lat"), obs.get("lon")
    if lat is None or lon is None:
        raise ValueError("campione non trovato e senza coordinate")
    bits = [f"{obs['depth_cm']:g} cm" if "depth_cm" in obs else "", obs.get("texture", ""), obs.get("moist", ""),
            f"pH {obs['ph']:g}" if "ph" in obs else "", obs.get("note", "")]
    rr = RecIn(uid=r.uid, kind="note", data={"lat": lat, "lng": lon, "title": f"Campione {sid}".strip(),
                                             "note": " · ".join(b for b in bits if b), "color": "#ca8a04",
                                             "photos": obs.get("photos"), "at": obs.get("at"), "acc": obs.get("acc")})
    out = _apply_note(s, rr, user)
    return {**out, "sample": sid, "as_note": True}


def _inside(x: float, y: float, ring: list) -> bool:
    c = False
    for i in range(len(ring)):
        (x1, y1), (x2, y2) = ring[i][:2], ring[i - 1][:2]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            c = not c
    return c


def _zone_of(db: Session, p: Project, ring: list[list[float]], ha: float) -> int | None:
    """Area di intervento scelta dal telefono, o lotto arrivato da Argus Origin, che contiene il confine (almeno
    3 vertici su 4): il campo ne diventa figlio."""
    ids = [json.loads(z.result or "{}").get("area_id") for z in db.scalars(select(FieldRecord).where(FieldRecord.project_id == p.id, FieldRecord.kind == "zone").order_by(FieldRecord.id.desc()))]
    o = _settings(p).get("origin")
    ids += [x for x in (o.get("areas") or []) if isinstance(x, int)] if isinstance(o, dict) else []
    for i in ids:
        a = db.get(Area, i or 0)
        if not a or a.project_id != p.id or (a.area_ha or 0) < ha:
            continue
        out = json.loads(a.geojson)["coordinates"][0]
        if sum(_inside(p[0], p[1], out) for p in ring) >= 0.75 * len(ring):
            return a.id
    return None


def _ring(v) -> list[list[float]]:
    ring = []
    for p in v if isinstance(v, list) else []:
        if isinstance(p, (list, tuple)) and len(p) >= 2:
            lon, lat = _num(p[0], -180, 180), _num(p[1], -90, 90)
            if lon is not None and lat is not None:
                ring.append([lon, lat])
    if len(ring) > 1 and ring[0] == ring[-1]:
        ring = ring[:-1]
    return ring[:5000]


def _shape(d: dict) -> tuple[list, list, float]:
    ring = _ring(d.get("ring"))
    if len(ring) < 3:
        raise ValueError("confine con meno di 3 punti")
    hs = d.get("holes")
    holes = [h for h in (_ring(x) for x in (hs if isinstance(hs, list) else [])[:200]) if len(h) >= 3]   # isole di un lotto importato
    return ring, holes, round(max(0.0, ring_area_ha(ring) - sum(ring_area_ha(h) for h in holes)), 4)


def _apply_boundary(db: Session, p: Project, r: RecIn) -> dict:
    d = r.data
    ring, holes, ha = _shape(d)
    par = _zone_of(db, p, ring, ha) if r.kind == "boundary" else None
    a = Area(project_id=p.id, parent_area_id=par, name=_txt(d.get("name"), 200) or ("Campo rilevato" if r.kind == "boundary" else "Area di intervento"),
             geojson=json.dumps({"type": "Polygon", "coordinates": [x + [x[0]] for x in (ring, *holes)]}), area_ha=ha, kind="field-child" if par else "field")
    db.add(a); db.flush()
    return {"area_id": a.id, "area_ha": ha}


@router.post("/projects/{project_id}/field/records")
def post_records(project_id: int, body: RecsIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    p = own_project(db, user, project_id)
    s = _settings(p)
    out = []
    changed = False
    new: dict[str, int] = {}
    # nato sul telefono: i confini sono i suoi campi. Arrivato da Total: vanno nel livello «Commenti»
    fp = db.scalar(select(FieldProject).where(FieldProject.project_id == project_id).order_by(FieldProject.created_at.desc()).limit(1))
    from_field = fp is not None and fp.created_at >= p.created_at      # (SQLite riusa gli id dei progetti eliminati)
    for r in sorted(body.records, key=lambda r: r.kind != "zone"):        # prima l'area, poi i campi che ci stanno dentro
        _uid(r.uid)
        old = db.scalar(select(FieldRecord).where(FieldRecord.uid == r.uid))
        if old:
            out.append({"uid": r.uid, "ok": True, "dup": True, **json.loads(old.result or "{}")})
            continue
        try:
            if r.kind == "note":
                res = _apply_note(s, r, user); changed = True
            elif r.kind == "sample":
                res = _apply_sample(s, r, user); changed = True
            elif r.kind == "boundary" and not from_field:
                res = _apply_comment(s, r, user); changed = True
            elif r.kind in ("boundary", "zone"):
                res = _apply_boundary(db, p, r)
            else:
                raise ValueError("tipo di rilievo sconosciuto")
        except ValueError as e:
            out.append({"uid": r.uid, "ok": False, "error": str(e)})
            continue
        db.add(FieldRecord(uid=r.uid, project_id=project_id, user_id=user.id, kind=r.kind,
                           data=json.dumps(r.data, ensure_ascii=False)[:100_000], result=json.dumps(res)))
        db.flush()
        out.append({"uid": r.uid, "ok": True, **res})
        w = {"note": "points", "sample": "samples", "boundary": "bounds"}.get(r.kind)
        if w:                                  # l'area arriva insieme al progetto nuovo, già annunciato
            new[w] = new.get(w, 0) + 1
    if changed:
        _save_settings(p, s)
        vr.spread(db, p)                       # i campioni arrivano anche nei campi con impostazioni proprie
    push.queue(db, project_id, user.id, "field", new)
    if new:
        touch(p, user)
    db.commit()
    return {"results": out}


# ---------------------------------------------------------------- salvataggi dal programma principale

def keep_field_data(cur: dict, patch: dict) -> None:
    """Il programma principale salva le impostazioni intere: se era aperto mentre arrivavano i rilievi
    dal campo, le sue note e i suoi campioni sono vecchi. Le note arrivate dal campo restano (salvo
    quelle eliminate apposta, in field_removed) e le osservazioni di campo dei campioni non si perdono."""
    if isinstance(patch.get("map_notes"), list):
        removed = set(patch.get("field_removed") or cur.get("field_removed") or [])
        have = {n.get("fuid") for n in patch["map_notes"] if isinstance(n, dict) and n.get("fuid")}
        for n in cur.get("map_notes") or []:
            if isinstance(n, dict) and n.get("fuid") and n["fuid"] not in have and n["fuid"] not in removed:
                patch["map_notes"].append(n)
    if isinstance(patch.get("soil_study"), dict) and isinstance(cur.get("soil_study"), dict):
        for k, st in patch["soil_study"].items():
            old = cur["soil_study"].get(k)
            if not isinstance(st, dict) or not isinstance(old, dict):
                continue
            fo = {str(x.get("id")): x.get("field") for x in old.get("samples") or [] if isinstance(x, dict) and x.get("field")}
            for smp in st.get("samples") or []:
                if isinstance(smp, dict) and not smp.get("field") and str(smp.get("id")) in fo:
                    smp["field"] = fo[str(smp.get("id"))]
