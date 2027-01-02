"""Varianti complete del progetto e del campo, e lavoro «dentro il campo».

Struttura: organizzazione → cliente → progetto → campo → varianti.

- Lo stato vivo (aree, livelli, impostazioni) è sempre quello della variante APERTA: si modifica e si
  salva come prima. Le altre varianti conservano il loro contenuto intero (campi, pivot, tubazioni,
  canali, strade, acque, stili e tutte le impostazioni: fonte, pompaggio, impianti, colture…).
- Aprire una variante = mettere via lo stato vivo in quella che si lascia e riportare vivo il suo.
- Variante del CAMPO (area_id): il campo con i suoi sottocampi. Variante del PROGETTO (area_id NULL):
  tutto il progetto, comprese le varianti dei suoi campi (parent_id).
- Con più campi, ognuno ha le sue impostazioni (Area.settings_json): fonte, pompaggio e rete sono del
  campo. Vale da subito per i progetti che passano da uno a più campi; quelli che avevano già più campi
  con una fonte sola si dividono a richiesta (`split`), e ogni campo parte da una copia.
- Un campo tolto in una variante ma presente in un'altra non si cancella: si mette da parte
  (Area.parked), così il suo id resta valido ovunque.
"""
from __future__ import annotations

import datetime as dt
import json

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .authorship import settings_changed
from .models import Area, Project, ProjectLayer, Variant

# Del progetto intero: punti e note (di ogni variante i suoi, vedi notes_of), commenti dal campo, provenienza.
COMMON = {"map_notes", "comments_off", "field_removed", "origin"}
# Impostazioni con una voce per campo: (percorso, prefisso davanti all'id dell'area).
KEYED = (("systems", "a"), ("field_plans", "a"), ("frost", "a"), ("soil_study", "a"), ("crop_season", ""), ("crops.fields", ""),
         ("drain.prof", "a"), ("design.fs", "a"), ("terra.prep.by", "a"))
# Opere e misure legate al luogo: con più campi stanno solo nei campi.
SITE = ("fonte", "dams", "terra", "power", "infra", "drain", "ndvi", "net_profile", "soil_sat")
ITEMS = ("canals", "roads", "waters")
STYLE_MAPS = ("byArea", "levels", "scores", "hiddenFields", "hiddenPivots", "hiddenPipes", "folders", "excl")
MAX_BYTES = 12_000_000


def _load(s: str | None) -> dict:
    try:
        v = json.loads(s or "{}")
        return v if isinstance(v, dict) else {}
    except ValueError:
        return {}


def _dump(x) -> str:
    return json.dumps(x, ensure_ascii=False)


# ---------------------------------------------------------------- aree

def live_areas(db: Session, pid: int) -> list[Area]:
    return list(db.scalars(select(Area).where(Area.project_id == pid, Area.parked == 0).order_by(Area.created_at.desc())).all())


def roots(areas: list[Area]) -> list[Area]:
    return sorted((a for a in areas if a.parent_area_id is None), key=lambda a: a.id)


def subtree(areas: list[Area], root: int) -> set[int]:
    out, todo = {root}, [root]
    while todo:
        x = todo.pop()
        for a in areas:
            if a.parent_area_id == x and a.id not in out:
                out.add(a.id); todo.append(a.id)
    return out


class Scope:
    """Il campo in cui si sta lavorando. `multi`: il progetto ha più campi, quindi le impostazioni sono del campo."""

    def __init__(self, db: Session, p: Project, root: int):
        self.areas = live_areas(db, p.id)
        self.root = next((a for a in self.areas if a.id == root and a.parent_area_id is None), None)
        if self.root is None:
            raise HTTPException(404, "Campo non trovato")
        self.ids = subtree(self.areas, root)
        self.multi = len(roots(self.areas)) > 1
        self.ring = _ring(self.root)


def _ring(a: Area) -> list:
    try:
        return json.loads(a.geojson)["coordinates"][0]
    except (ValueError, KeyError, IndexError, TypeError):
        return []


def _inside(x: float, y: float, ring: list) -> bool:
    c, j = False, len(ring) - 1
    for i in range(len(ring)):
        xi, yi, xj, yj = ring[i][0], ring[i][1], ring[j][0], ring[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            c = not c
        j = i
    return c


def _points(x) -> list:
    """Tutti i punti [lon, lat] di una geometria o di un oggetto che ne contiene una."""
    if isinstance(x, dict):
        for k in ("geojson", "geometry", "coords", "coordinates"):
            if k in x:
                return _points(x[k])
        return []
    if isinstance(x, list):
        if len(x) >= 2 and isinstance(x[0], (int, float)) and isinstance(x[1], (int, float)):
            return [x]
        return [q for y in x for q in _points(y)]
    return []


def _within(item, ring: list) -> bool:
    pts = _points(item)
    return bool(pts) and bool(ring) and all(_inside(q[0], q[1], ring) for q in pts)


def _touches(item, ring: list) -> bool:
    return bool(ring) and any(_inside(q[0], q[1], ring) for q in _points(item))


def _dist2(x: float, y: float, ring: list) -> float:
    return min(((q[0] - x) ** 2 + (q[1] - y) ** 2 for q in ring), default=9e9)


# ---------------------------------------------------------------- livelli

def _rows(db: Session, pid: int) -> list[ProjectLayer]:
    return list(db.scalars(select(ProjectLayer).where(ProjectLayer.project_id == pid, ProjectLayer.kind != "variant")
                           .order_by(ProjectLayer.created_at.desc())).all())


def _owner(kind: str, x: dict):
    return (x.get("properties") or {}).get("field") if kind == "pivots" else x.get("ownerArea")


def _own(kind: str, x: dict, root: int) -> dict:
    if kind == "pivots":
        return {**x, "properties": {**(x.get("properties") or {}), "field": root}}
    return {**x, "ownerArea": root}


def _list(kind: str, d: dict) -> list:
    return ((d.get("geojson") or {}).get("features") if kind == "pivots" else d.get("items")) or []


def _with(kind: str, d: dict, items: list) -> dict:
    if kind == "pivots":
        return {**d, "geojson": {**(d.get("geojson") or {"type": "FeatureCollection"}), "features": items}}
    return {**d, "items": items}


def scoped_data(kind: str, d: dict, sc: Scope) -> dict:
    """La parte di un livello che riguarda il campo. Con un solo campo è tutto. Con più campi gli oggetti senza campo
    che stanno tutti dentro il confine diventano suoi; quelli che lo attraversano restano comuni."""
    if not sc.multi:
        return d
    if kind == "styles":
        keys = {str(i) for i in sc.ids}
        return {**d, **{m: {k: v for k, v in (d.get(m) or {}).items() if k in keys} for m in STYLE_MAPS if d.get(m)}}
    if kind not in ITEMS and kind != "pivots":
        return d
    live, out = {a.id for a in sc.areas}, []
    for x in _list(kind, d):
        o = _owner(kind, x)
        if o in sc.ids:
            out.append(x)
        elif o is None or o not in live:
            if kind == "pivots":
                if _touches(x, sc.ring):
                    out.append(_own(kind, x, sc.root.id))
            elif _within(x, sc.ring):
                out.append(_own(kind, x, sc.root.id))
            else:
                out.append(x)
    return _with(kind, d, out)


def _key_geom(x: dict) -> str:
    return json.dumps(_points(x)[:40])


def merge_layers(db: Session, p: Project, sc: Scope, incoming: list[dict], kinds: set[str], *, restore: bool = False) -> None:
    """Rimette nel progetto i livelli del campo lasciando intatti quelli degli altri campi.
    `restore`: si sta riaprendo una variante: gli oggetti comuni del progetto restano, e tornano quelli che la variante aveva."""
    live = {a.id for a in sc.areas}
    rows = _rows(db, p.id)
    for kind in kinds:
        olds = [r for r in rows if r.kind == kind]
        new = [x for x in incoming if x["kind"] == kind]
        if kind == "styles":
            base = _load(olds[0].data) if olds else {}
            inc = new[-1]["data"] if new else {}
            sub = {str(i) for i in sc.ids}
            for m in STYLE_MAPS:
                v = {k: y for k, y in (base.get(m) or {}).items() if k not in sub}
                v.update(inc.get(m) or {})
                base[m] = v
            data, name = base, (new[-1]["name"] if new else (olds[0].name if olds else "Stili"))
            full = any(base[m] for m in STYLE_MAPS)
        elif kind in ITEMS or kind == "pivots":
            base = _load(olds[0].data) if olds else {}
            keep = []
            for r in olds:
                for x in _list(kind, _load(r.data)):
                    o = _owner(kind, x)
                    if o in sc.ids:
                        continue
                    if o is None or o not in live:
                        # visto dal campo, quindi riscritto da lui; riaprendo una variante quelli comuni restano
                        mine = _touches(x, sc.ring) if kind == "pivots" else _within(x, sc.ring)
                        if mine or (kind != "pivots" and not restore):
                            continue
                    keep.append(x)
            seen = {_key_geom(x) for x in keep} if restore else set()
            inc = new[-1]["data"] if new else {}
            add = []
            for x in _list(kind, inc):
                if _owner(kind, x) is None:
                    if restore and _key_geom(x) in seen:
                        continue
                    if (_touches(x, sc.ring) if kind == "pivots" else _within(x, sc.ring)):
                        x = _own(kind, x, sc.root.id)
                add.append(x)
            data = _with(kind, {**base, **inc}, keep + add)
            name = new[-1]["name"] if new else (olds[0].name if olds else kind)
            full = bool(keep or add)
        else:
            continue
        for r in olds:
            db.delete(r)
        if full:
            db.add(ProjectLayer(project_id=p.id, kind=kind, name=name, data=_dump(data)))
    db.flush()


# ---------------------------------------------------------------- impostazioni

def _get(s: dict, path: str) -> dict:
    for k in path.split("."):
        s = s.get(k) if isinstance(s, dict) else None
    return s if isinstance(s, dict) else {}


def _set(s: dict, path: str, v: dict) -> None:
    *head, last = path.split(".")
    for k in head:
        s = s.setdefault(k, {}) if isinstance(s.get(k), dict) or k not in s else s.__setitem__(k, {}) or s[k]
    s[last] = v


def _keys(ids: set[int], prefix: str) -> set[str]:
    return {f"{prefix}{i}" for i in ids}


def copy_keyed(src: dict, dst: dict, ids: set[int]) -> None:
    """Riporta in `dst` le voci dei campi `ids` (impianti, filari, colture…) com'erano in `src`."""
    for path, prefix in KEYED:
        ks, a, b = _keys(ids, prefix), _get(src, path), _get(dst, path)
        if not a and not b:
            continue
        _set(dst, path, {**{k: v for k, v in b.items() if k not in ks}, **{k: v for k, v in a.items() if k in ks}})


def derive(s: dict, sc: Scope) -> dict:
    """Impostazioni di partenza di un campo mai progettato da solo: quelle del progetto, con le sole voci sue."""
    out = json.loads(json.dumps({k: v for k, v in s.items() if k not in COMMON}))
    ids = {a.id for a in sc.areas} - sc.ids
    for path, prefix in KEYED:
        ks, v = _keys(ids, prefix), _get(out, path)
        if v:
            _set(out, path, {k: x for k, x in v.items() if k not in ks})
    rs = [(a.id, _ring(a)) for a in roots(sc.areas)]

    def mine(lon, lat) -> bool:
        """Dighe e termitai: del campo che li contiene, altrimenti del più vicino."""
        try:
            x, y = float(lon), float(lat)
        except (TypeError, ValueError):
            return True
        hit = next((i for i, r in rs if _inside(x, y, r)), None)
        return (hit if hit is not None else min(rs, key=lambda q: _dist2(x, y, q[1]))[0]) == sc.root.id
    res = _get(out, "dams.res")
    if isinstance(res.get("sites"), list):
        def at(x):
            q = x.get("at") or x.get("point") or x.get("pt") or next(iter(_points(x.get("axis") or x.get("dam") or x.get("lake") or [])), None)
            return q if isinstance(q, list) and len(q) >= 2 else ((x.get("lon") or x.get("lng"), x.get("lat")) if isinstance(x, dict) else (None, None))
        res["sites"] = [x for x in res["sites"] if not isinstance(x, dict) or mine(*at(x)[:2])]
    terra = _get(out, "terra")
    if isinstance(terra.get("mounds"), list):
        terra["mounds"] = [q for q in terra["mounds"] if not isinstance(q, list) or len(q) < 2 or mine(q[0], q[1])]
    return out


def field_settings(p: Project, sc: Scope) -> dict:
    """Impostazioni del campo, senza quelle comuni del progetto."""
    s = {k: v for k, v in p.settings.items() if k not in COMMON}
    own = _load(sc.root.settings_json) if sc.root.settings_json else None
    if not sc.multi:
        return {**s, **own} if own else s
    return own if own is not None else derive(p.settings, sc)


def view_settings(p: Project, sc: Scope) -> dict:
    return {**field_settings(p, sc), **{k: v for k, v in p.settings.items() if k in COMMON}}


def _store_project(p: Project, s: dict) -> None:
    raw = _dump(s)
    if len(raw) > 2_000_000:
        raise HTTPException(413, "Impostazioni di progetto troppo grandi")
    p.settings_json = raw


def _store_field(a: Area, s: dict) -> None:
    raw = _dump(s)
    if len(raw) > 2_000_000:
        raise HTTPException(413, "Impostazioni di progetto troppo grandi")
    a.settings_json = raw


def save_scoped(p: Project, sc: Scope, old: dict, new: dict) -> bool:
    """Salva le impostazioni viste dal campo (`new`, comprese quelle comuni). True se è una modifica vera."""
    changed = settings_changed(old, new)
    common = {k: v for k, v in new.items() if k in COMMON}
    mine = {k: v for k, v in new.items() if k not in COMMON}
    if not sc.multi:
        _store_project(p, {**mine, **common})
        sc.root.settings_json = None
        return changed
    # guardare un campo non divide il progetto: succede alla prima modifica vera
    own = sc.root.settings_json is not None
    if not own and settings_changed({k: v for k, v in old.items() if k not in COMMON}, mine):
        split(p, sc.areas); own = True
    proj = {k: v for k, v in p.settings.items() if k not in COMMON}
    copy_keyed(mine, proj, sc.ids)
    _store_project(p, {**proj, **common})
    if own:
        _store_field(sc.root, mine)
    return changed


def split(p: Project, areas: list[Area], blank: set[int] | frozenset = frozenset()) -> None:
    """Ogni campo prende le sue impostazioni, a partire da quelle del progetto; i campi `blank` (nuovi) senza opere.
    Nel progetto restano solo le regole generali e le voci dei campi."""
    s = p.settings
    for a in roots(areas):
        if a.settings_json is None:
            sc = Scope.__new__(Scope)
            sc.areas, sc.root, sc.ids, sc.multi, sc.ring = areas, a, subtree(areas, a.id), True, _ring(a)
            _store_field(a, derive({k: v for k, v in s.items() if k not in SITE} if a.id in blank else s, sc))
    _store_project(p, {k: v for k, v in s.items() if k not in SITE})


def fields_changed(db: Session, p: Project, before: set[int]) -> None:
    """Dopo che è cambiato l'elenco dei campi (`before`: quelli di prima). Da uno a più campi il progetto si divide;
    se ne resta uno solo, le sue impostazioni tornano a essere quelle del progetto."""
    areas = live_areas(db, p.id)
    now = roots(areas)
    if len(now) == 1 and now[0].settings_json is not None:
        own = _load(now[0].settings_json)
        _store_project(p, {**own, **{k: v for k, v in p.settings.items() if k in COMMON}})
        now[0].settings_json = None
    elif len(now) > 1 and (len(before) <= 1 or any(a.settings_json is not None for a in now)):
        split(p, areas, {a.id for a in now} - before)


def spread(db: Session, p: Project) -> None:
    """Dopo una modifica fatta sul progetto intero: le voci dei singoli campi arrivano anche nei campi con impostazioni proprie."""
    areas = live_areas(db, p.id)
    for a in roots(areas):
        if a.settings_json is not None:
            s = _load(a.settings_json)
            copy_keyed(p.settings, s, subtree(areas, a.id))
            _store_field(a, s)


# ---------------------------------------------------------------- contenuto delle varianti

def _area_dict(a: Area) -> dict:
    return {"id": a.id, "parent": a.parent_area_id, "kind": a.kind, "name": a.name, "geojson": _load(a.geojson), "area_ha": a.area_ha}


def field_content(db: Session, p: Project, sc: Scope) -> dict:
    layers = []
    for r in _rows(db, p.id):
        d = scoped_data(r.kind, _load(r.data), sc)
        if sc.multi and r.kind in ITEMS:          # dei corsi comuni solo quelli che toccano il campo
            d = _with(r.kind, d, [x for x in _list(r.kind, d) if _owner(r.kind, x) is not None or _touches(x, sc.ring)])
        if d is not None and (not sc.multi or r.kind in ITEMS or r.kind in ("pivots", "styles")):
            layers.append({"kind": r.kind, "name": r.name, "data": d})
    return {"areas": [_area_dict(a) for a in sorted(sc.areas, key=lambda a: a.id) if a.id in sc.ids], "layers": layers,
            "settings": field_settings(p, sc), "notes": notes_of(p, sc.ring if sc.multi else None)}


def project_content(db: Session, p: Project) -> dict:
    areas = sorted(live_areas(db, p.id), key=lambda a: a.id)
    return {"areas": [_area_dict(a) for a in areas], "layers": [{"kind": r.kind, "name": r.name, "data": _load(r.data)} for r in _rows(db, p.id)],
            "settings": {k: v for k, v in p.settings.items() if k not in COMMON}, "notes": notes_of(p, None),
            "fields": {str(a.id): _load(a.settings_json) for a in areas if a.settings_json is not None},
            "summaries": {str(a.id): _load(a.summary_json) for a in areas if a.summary_json}}


# Elementi che si possono portare in una nuova variante. I confini dei campi ci sono sempre.
PARTS = ("blocks", "excl", "water", "soil", "crops", "pivots", "systems", "pipes", "source", "dams", "roads", "earth", "rules", "notes")
TERRAIN = {"excl", "water", "soil", "notes"}
# Di chi è ogni impostazione; quelle non elencate sono regole generali ("rules").
_PART_OF = {"soil_study": "soil", "soil_sat": "soil", "zone_climate": "soil", "climate_cfg": "soil", "crop_cal": "soil", "ndvi": "soil", "terrain": "soil",
            "crops": "crops", "field_plans": "crops", "crop_season": "crops", "fert": "crops", "cu_model": "crops", "systems": "systems", "frost": "systems",
            "canal_design": "pipes", "fonte": "source", "power": "source", "solar_pv": "source", "dams": "dams", "infra": "roads", "terra": "earth", "drain": "earth"}
_DERIVED = {"net_profile", "ceres_rev"}      # calcolati sull'insieme: con una scelta parziale si rifanno


def pick_content(c: dict, parts: set[str]) -> dict:
    """Solo gli elementi scelti. Senza i sottocampi, ciò che stava in un sottocampo passa al suo campo."""
    here = {a["id"]: a for a in c["areas"]}

    def top(i):
        while i in here and here[i]["parent"] in here:
            i = here[i]["parent"]
        return i
    blocks = "blocks" in parts
    areas = c["areas"] if blocks else [{**a, "parent": None} for a in c["areas"] if top(a["id"]) == a["id"]]
    ids = {a["id"] for a in areas}
    lost = {i for i in here if i not in ids}

    def own(kind: str, x: dict) -> dict:
        o = _owner(kind, x)
        return _own(kind, x, top(o)) if o in lost else x

    def keep(kind: str, x: dict) -> bool:
        if kind == "pivots":
            return ("pivots" if (x.get("properties") or {}).get("kind") == "pivot" else "pipes") in parts
        if kind == "waters":
            return ("dams" if x.get("dam") is not None or x.get("role") == "pond" else "water") in parts
        if kind == "canals":
            return ("water" if x.get("exist") else "pipes") in parts
        return "roads" in parts
    layers = []
    for x in c["layers"]:
        k, d = x["kind"], x["data"]
        if k == "styles":
            live = {str(i) for i in ids}
            m = {n: {q: v for q, v in (d.get(n) or {}).items() if q in live} for n in STYLE_MAPS}
            ex = {}
            for q, v in (d.get("excl") or {}).items():
                o = str(top(int(q))) if q.isdigit() and int(q) in lost else q
                v = [e for e in v if ("dams" if e.get("dam") is not None else "excl") in parts]
                if v and o in live:
                    ex.setdefault(o, []).extend(v)
            layers.append({**x, "data": {**d, **m, "excl": ex}})
        elif k in ITEMS or k == "pivots":
            it = [own(k, q) for q in _list(k, d) if keep(k, q)]
            if it:
                layers.append({**x, "data": _with(k, d, it)})
        elif "pipes" in parts:
            layers.append(x)

    def settings(s: dict) -> dict:
        out = {k: v for k, v in s.items() if k == "site_climate" or (k not in _DERIVED and _PART_OF.get(k, "rules") in parts)}
        for path, prefix in KEYED:
            v = _get(out, path)
            if v and lost:
                gone = _keys(lost, prefix)
                _set(out, path, {k: y for k, y in v.items() if k not in gone})
        return out
    out = {"areas": areas, "layers": layers, "settings": settings(json.loads(_dump(c.get("settings") or {}))), "notes": (c.get("notes") or []) if "notes" in parts else []}
    if c.get("fields"):
        out["fields"] = {k: settings(json.loads(_dump(v))) for k, v in c["fields"].items() if int(k) in ids}
    return out


# ---------------------------------------------------------------- punti e note
# Quelli messi nel programma sono della variante; quelli arrivati dal campo (`fuid`) valgono per tutte.

def _mine(n: dict, ring: list | None) -> bool:
    return not n.get("fuid") and (ring is None or _inside(n.get("lng") or 0, n.get("lat") or 0, ring))


def notes_of(p: Project, ring: list | None) -> list:
    return [n for n in p.settings.get("map_notes") or [] if _mine(n, ring)]


def put_notes(p: Project, c: dict, rings: list) -> None:
    if "notes" not in c:                 # varianti salvate prima che le note fossero loro
        return
    s = p.settings
    s["map_notes"] = sorted([n for n in s.get("map_notes") or [] if not any(_mine(n, r) for r in rings)] + c["notes"], key=lambda n: n.get("id") or 0)
    _store_project(p, s)


def _remap(c: dict, m: dict[int, int]) -> dict:
    """Aree ricreate con un altro id: aggiorna tutti i riferimenti del contenuto."""
    if not m:
        return c
    one = lambda o: m.get(o, o)                                                              # noqa: E731
    sk = lambda d: {str(one(int(k))) if k.isdigit() else k: v for k, v in (d or {}).items()}  # noqa: E731
    for a in c["areas"]:
        a["id"], a["parent"] = one(a["id"]), one(a["parent"])
    for x in c["layers"]:
        d, k = x["data"], x["kind"]
        if k == "styles":
            for s in STYLE_MAPS:
                if d.get(s):
                    d[s] = sk(d[s])
        elif k in ITEMS or k == "pivots":
            x["data"] = _with(k, d, [_own(k, it, one(_owner(k, it))) if _owner(k, it) is not None else it for it in _list(k, d)])
    for s in [c.get("settings") or {}, *(c.get("fields") or {}).values()]:
        for path, prefix in KEYED:
            v = _get(s, path)
            if v:
                _set(s, path, {(f"{prefix}{one(int(k[len(prefix):]))}" if k.startswith(prefix) and k[len(prefix):].isdigit() else k): y for k, y in v.items()})
    for k in ("fields", "summaries"):
        if c.get(k):
            c[k] = sk(c[k])
    return c


def _put_areas(db: Session, p: Project, want: list[dict], current: set[int], keep_name: int | None) -> dict[int, int]:
    """Rende vive le aree del contenuto e mette da parte quelle che in questa variante non ci sono."""
    remap: dict[int, int] = {}
    have: dict[int, Area] = {}
    for w in want:
        a = db.get(Area, w["id"])
        if a is None or a.project_id != p.id:
            a = Area(project_id=p.id, name=w["name"], geojson=_dump(w["geojson"]))
            db.add(a); db.flush(); remap[w["id"]] = a.id
        have[w["id"]] = a
    for w in want:
        a = have[w["id"]]
        a.parked, a.geojson, a.area_ha, a.kind = 0, _dump(w["geojson"]), w.get("area_ha"), w.get("kind") or "field"
        if w["id"] != keep_name:
            a.name = w["name"]
        par = have.get(w["parent"]) if w.get("parent") is not None else None
        a.parent_area_id = par.id if par else None
    db.flush()
    used = {a.id for a in have.values()}
    for i in current - used:
        a = db.get(Area, i)
        if a:
            a.parked = 1
    db.flush()
    return remap


def put_field(db: Session, p: Project, sc: Scope, c: dict) -> None:
    c = _remap(c, _put_areas(db, p, c["areas"], sc.ids, sc.root.id))
    new = {a["id"] for a in c["areas"]}
    sc2 = Scope(db, p, sc.root.id)
    sc2.ids |= sc.ids | new                       # via anche ciò che era dei sottocampi messi da parte
    sc2.areas = list({a.id: a for a in [*sc.areas, *sc2.areas]}.values())
    if sc.multi:
        merge_layers(db, p, sc2, c["layers"], {*ITEMS, "pivots", "styles"}, restore=True)
        s = c.get("settings") or {}
        _store_field(sc.root, s)
        proj = dict(p.settings); copy_keyed(s, proj, sc2.ids); _store_project(p, proj)
    else:
        _put_layers(db, p, c["layers"])
        _store_project(p, {**(c.get("settings") or {}), **{k: v for k, v in p.settings.items() if k in COMMON}})
        sc.root.settings_json = None
    put_notes(p, c, [sc.ring, sc2.ring] if sc.multi else [None])


def _put_layers(db: Session, p: Project, layers: list[dict]) -> None:
    for r in _rows(db, p.id):
        db.delete(r)
    for x in layers:
        db.add(ProjectLayer(project_id=p.id, kind=x["kind"], name=x["name"], data=_dump(x["data"])))
    db.flush()


def put_project(db: Session, p: Project, c: dict) -> None:
    c = _remap(c, _put_areas(db, p, c["areas"], {a.id for a in live_areas(db, p.id)}, None))
    _put_layers(db, p, c["layers"])
    _store_project(p, {**(c.get("settings") or {}), **{k: v for k, v in p.settings.items() if k in COMMON}})
    put_notes(p, c, [None])
    for a in live_areas(db, p.id):
        f, s = (c.get("fields") or {}).get(str(a.id)), (c.get("summaries") or {}).get(str(a.id))
        a.settings_json = _dump(f) if f is not None else None
        a.summary_json = _dump(s) if s else None


# ---------------------------------------------------------------- elenco e passaggio

def project_variants(db: Session, pid: int) -> list[Variant]:
    return list(db.scalars(select(Variant).where(Variant.project_id == pid, Variant.area_id.is_(None)).order_by(Variant.id)).all())


def active_project(db: Session, pid: int) -> Variant | None:
    return db.scalar(select(Variant).where(Variant.project_id == pid, Variant.area_id.is_(None), Variant.active == 1))


def field_variants(db: Session, pid: int, area_id: int | None = None) -> list[Variant]:
    """Varianti dei campi nella variante di progetto aperta."""
    P = active_project(db, pid)
    q = select(Variant).where(Variant.project_id == pid, Variant.area_id.is_not(None),
                              Variant.parent_id == P.id if P else Variant.parent_id.is_(None))
    if area_id is not None:
        q = q.where(Variant.area_id == area_id)
    return list(db.scalars(q.order_by(Variant.id)).all())


def key_of(db: Session, pid: int, root: int | None) -> str:
    """Cambia quando si apre un'altra variante: una finestra rimasta indietro non può scrivere nella variante sbagliata."""
    P = active_project(db, pid)
    act = [v for v in field_variants(db, pid) if v.active]
    if root is not None:
        act = [v for v in act if v.area_id == root]
    return f"{P.id if P else 0}." + "-".join(str(v.id) for v in act)


def check_key(db: Session, pid: int, root: int | None, key: str | None) -> None:
    if key is not None and key != key_of(db, pid, root):
        raise HTTPException(409, "Un’altra finestra ha aperto un’altra variante di questo progetto.")


def _ids(c: dict) -> str:
    return "," + ",".join(str(a["id"]) for a in c["areas"]) + ","


def referenced(db: Session, pid: int, area_id: int) -> bool:
    return db.scalar(select(Variant.id).where(Variant.project_id == pid, (Variant.area_id == area_id) | Variant.ids.like(f"%,{area_id},%")).limit(1)) is not None


def drop_area(db: Session, a: Area) -> None:
    if referenced(db, a.project_id, a.id):
        a.parked = 1
    else:
        db.delete(a)


def _stash(v: Variant, c: dict) -> None:
    raw = _dump(c)
    if len(raw) > MAX_BYTES:
        raise HTTPException(413, "Variante troppo grande")
    v.content, v.ids = raw, _ids(c)


def _live(db: Session, p: Project, root: int | None) -> dict:
    return project_content(db, p) if root is None else field_content(db, p, Scope(db, p, root))


def create(db: Session, p: Project, uid: int, root: int | None, name: str, source: str, first: str, parts: set[str] | None = None) -> Variant:
    """`parts`: elementi da portare nella nuova variante (None = tutto, insieme vuoto = solo i confini)."""
    if source == "empty":
        parts = TERRAIN
    full = parts is None or parts >= set(PARTS)
    sibs = project_variants(db, p.id) if root is None else field_variants(db, p.id, root)
    P = active_project(db, p.id)
    t = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None)
    if len(sibs) >= 30:
        raise HTTPException(400, "Troppe varianti")
    if not sibs:                                     # ciò che c'è già diventa la prima variante
        a = Variant(project_id=p.id, area_id=root, parent_id=(P.id if P and root is not None else None), name=first, active=1, chosen=1,
                    created_by_id=p.created_by_id, updated_by_id=p.updated_by_id, created_at=t, updated_at=p.updated_at or t)
        if root is not None:
            a.summary = Scope(db, p, root).root.summary_json
        db.add(a); db.flush()
        if root is None:
            for v in db.scalars(select(Variant).where(Variant.project_id == p.id, Variant.area_id.is_not(None), Variant.parent_id.is_(None))).all():
                v.parent_id = a.id
            db.flush()
        sibs = [a]
    src = next((v for v in sibs if (str(v.id) == source)), None) or next(v for v in sibs if v.active)
    c = _live(db, p, root) if src.active else json.loads(src.content or "{}")
    if not full:
        c = pick_content(c, parts)
    if src.active and root is not None:
        src.summary = Scope(db, p, root).root.summary_json
    v = Variant(project_id=p.id, area_id=root, parent_id=sibs[0].parent_id, name=name, active=0, chosen=0, created_by_id=uid, updated_by_id=uid, created_at=t, updated_at=t,
                summary=src.summary if full else None)
    _stash(v, c); db.add(v); db.flush()
    if root is None and full:           # ogni variante di progetto ha le varianti dei suoi campi
        for x in db.scalars(select(Variant).where(Variant.project_id == p.id, Variant.parent_id == src.id).order_by(Variant.id)).all():
            db.add(Variant(project_id=p.id, area_id=x.area_id, parent_id=v.id, name=x.name, active=x.active, chosen=x.chosen, content=x.content, ids=x.ids,
                           summary=x.summary, created_by_id=x.created_by_id, updated_by_id=x.updated_by_id, created_at=x.created_at, updated_at=x.updated_at))
        db.flush()
    return v


def open_variant(db: Session, p: Project, v: Variant) -> None:
    if v.active:
        return
    sibs = project_variants(db, p.id) if v.area_id is None else field_variants(db, p.id, v.area_id)
    if v.id not in {x.id for x in sibs}:
        raise HTTPException(409, "Questa variante è di un'altra variante del progetto: apri prima quella.")
    cur = next((x for x in sibs if x.active), None)
    if cur:
        _stash(cur, _live(db, p, v.area_id))
        cur.active = 0
        if v.area_id is not None:
            cur.summary = Scope(db, p, v.area_id).root.summary_json
    c = json.loads(v.content or "{}")
    if v.area_id is None:
        put_project(db, p, c)
    else:
        sc = Scope(db, p, v.area_id)
        put_field(db, p, sc, c)
        sc.root.summary_json = v.summary
    v.active, v.content = 1, None
    v.ids = _ids(c)
    db.flush()


def delete(db: Session, p: Project, v: Variant) -> None:
    sibs = [x for x in (project_variants(db, p.id) if v.area_id is None else field_variants(db, p.id, v.area_id)) if x.id != v.id]
    if v.active and sibs:
        open_variant(db, p, next((x for x in sibs if x.chosen), sibs[0]))
    kids = list(db.scalars(select(Variant).where(Variant.project_id == p.id, Variant.parent_id == v.id)).all())
    for x in kids:
        if v.area_id is None and not sibs:
            x.parent_id = None                        # tolta l'ultima: il progetto resta com'è, senza varianti
        else:
            db.delete(x)
    if v.chosen and sibs:
        next(x for x in sibs if x.active).chosen = 1
    db.delete(v); db.flush()
