"""Elenco progetti: chi ha creato, chi ha modificato per ultimo e quando."""
import time

from fastapi.testclient import TestClient

from app.main import app
from tests.test_field import _login

c = TestClient(app)
SQ = {"type": "Polygon", "coordinates": [[[2, 9], [2.01, 9], [2.01, 9.01], [2, 9]]]}


def _mate(h, name):
    """Un collega della stessa organizzazione."""
    import uuid

    from app.db import SessionLocal
    from app.models import User
    from app.security import create_token
    me = c.get("/api/auth/me", headers=h).json()
    with SessionLocal() as db:
        org = db.query(User).filter(User.email == me["email"]).one().organization_id
        u = User(email=f"m-{uuid.uuid4().hex[:8]}@argus.test", full_name=name, password_hash="x", organization_id=org)
        db.add(u); db.commit(); db.refresh(u)
        return {"Authorization": f"Bearer {create_token(u.id)}"}


def test_authors():
    h = _login(); a, b = _mate(h, "Anna"), _mate(h, "Bruno")
    p = c.post("/api/projects", json={"name": "P"}, headers=a).json(); pid = p["id"]
    url = f"/api/projects/{pid}"

    def row():
        time.sleep(0.01)
        return next(x for x in c.get("/api/projects", headers=h).json() if x["id"] == pid)
    r = row(); assert (r["created_by"], r["updated_by"]) == ("Anna", "Anna") and r["updated_at"]
    # aprire il progetto: valori predefiniti e dati scaricati non sono una modifica
    c.patch(url, json={"settings": {"fert": {"n": 1}, "frost": {}, "map_notes": [], "infra": {"on": 1}, "fonte": {"type": "river"}}}, headers=b)
    c.patch(url, json={"settings": {"fert": {"n": 1, "nuovo": 3}, "site_climate": {"key": "k"}, "comments_off": True}}, headers=b)
    c.patch(url, json={"settings": {"site_climate": {"key": "k2"}, "comments_off": False}}, headers=b)
    c.patch(url, json={"name": "P"}, headers=b)
    c.patch(url, json={"settings": {"design": {"hoursDay": 20, "infiltration": 12, "infT": False}}}, headers=b)
    c.patch(url, json={"settings": {"design": {"hoursDay": 20, "infiltration": 3.6, "infT": False}}}, headers=b)
    c.put(url + "/tree", json={"areas": []}, headers=b)
    assert row() == {**r, "settings": row()["settings"]}
    # modifiche vere, una per volta
    last = r["updated_at"]
    for who, hh, run in (
        ("Bruno", b, lambda q: c.patch(url, json={"settings": {"fert": {"n": 2, "nuovo": 3}}}, headers=q)),
        ("Anna", a, lambda q: c.patch(url, json={"settings": {"frost": {"a1": {"kind": "sopra"}}}}, headers=q)),
        ("Bruno", b, lambda q: c.patch(url, json={"settings": {"map_notes": [{"id": 1, "lat": 1, "lng": 1}]}}, headers=q)),
        ("Anna", a, lambda q: c.patch(url, json={"settings": {"design": {"hoursDay": 12, "infiltration": 3.6, "infT": False}}}, headers=q)),
        ("Bruno", b, lambda q: c.patch(url, json={"settings": {"design": {"hoursDay": 12, "infiltration": 9, "infT": True}}}, headers=q)),
        ("Anna", a, lambda q: c.patch(url, json={"name": "P2"}, headers=q)),
        ("Bruno", b, lambda q: c.put(url + "/tree", json={"areas": [{"ref": 1, "name": "A", "geojson": SQ}]}, headers=q)),
        ("Anna", a, lambda q: c.post("/api/areas", json={"project_id": pid, "name": "B", "geojson": SQ}, headers=q)),
        ("Bruno", b, lambda q: c.post("/api/layers", json={"project_id": pid, "kind": "variant", "name": "V", "data": {}}, headers=q)),
    ):
        assert run(hh).status_code < 300
        r = row(); assert r["updated_by"] == who and r["updated_at"] > last and r["created_by"] == "Anna"
        last = r["updated_at"]
    aid = c.get(url + "/areas", headers=h).json()[0]["id"]; assert c.delete(f"/api/areas/{aid}", headers=a).status_code == 204
    assert row()["updated_by"] == "Anna"


def test_field_and_backfill():
    h = _login(); a = _mate(h, "Anna")
    pid = c.post("/api/field/projects", json={"uid": "auth-" + str(time.time_ns()), "name": "F", "client_name": "C"}, headers=a).json()["id"]
    url = f"/api/projects/{pid}"
    assert c.get(url, headers=h).json()["created_by"] == "Anna"
    from app.db import SessionLocal, _backfill_updated
    from app.models import Project
    with SessionLocal() as db:
        p = db.get(Project, pid); p.created_by_id = p.updated_by_id = p.updated_at = None; db.commit()
    _backfill_updated()
    r = c.get(url, headers=h).json()
    assert r["created_by"] == "Anna" and r["updated_by"] is None and r["updated_at"]


def test_creator_backfill():
    h = _login(); a = _mate(h, "Anna"); o = _mate(h, "Titolare")
    from app.db import SessionLocal, _backfill_creator
    from app.models import Project, User
    old, new = (c.post("/api/projects", json={"name": n}, headers=a).json() for n in ("Vecchio", "Nuovo"))
    with SessionLocal() as db:
        p = db.get(Project, old["id"]); p.created_by_id = p.updated_by_id = None
        db.query(User).filter(User.organization_id == p.organization_id, User.full_name == "Titolare").one().role = "owner"; db.commit()
    _backfill_creator()
    r = {x["id"]: x for x in c.get("/api/projects", headers=o).json()}
    assert r[old["id"]]["created_by"] == "Titolare" and r[old["id"]]["updated_by"] is None and r[old["id"]]["updated_at"] == old["updated_at"]
    assert r[new["id"]]["created_by"] == "Anna"
