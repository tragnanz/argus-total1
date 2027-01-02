"""Registro comune di clienti e progetti: unione per nome, permesso di Smart, eliminazioni che non toccano il lavoro altrui."""
import os
import tempfile

os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(tempfile.mkdtemp(), "registry.db")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import apps  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.main import app  # noqa: E402
from app.models import User  # noqa: E402

SQ = {"type": "Polygon", "coordinates": [[[11.0, 45.0], [11.01, 45.0], [11.01, 45.01], [11.0, 45.0]]]}


def test_registry():
    c = TestClient(app)
    r = c.post("/api/auth/register", json={"email": "capo@r.it", "password": "Password123!", "organization_name": "R"})
    if r.status_code != 200:
        pytest.skip("base dati già in uso")
    H = {"Authorization": "Bearer " + r.json()["access_token"]}
    with SessionLocal() as db:
        u = db.query(User).one(); u.smart = 1; db.commit(); tk = apps.make_ticket(u)
    v = c.post("/api/auth/ticket/verify", json={"ticket": tk}).json()
    assert v["main"] is True and len(v["org"]) == 36
    S = {"Authorization": "Bearer " + v["link"]}
    # il permesso di Smart vale solo per il registro
    assert c.get("/api/projects", headers=S).status_code == 401 and c.get("/api/auth/me", headers=S).status_code == 401
    assert c.get("/api/registry").status_code == 401 and c.post("/api/registry/sync", json={}, headers=H).status_code == 403

    cl = c.post("/api/clients", json={"name": "Rossi"}, headers=H).json()
    p = c.post("/api/projects", json={"name": "Nord", "client_id": cl["id"]}, headers=H).json()
    a = c.post("/api/areas", json={"project_id": p["id"], "name": "A1", "geojson": SQ, "area_ha": 50}, headers=H).json()
    cu = c.post("/api/registry/clients", json={"name": " rossi "}, headers=S).json()["uid"]
    assert cu == c.get("/api/registry", headers=H).json()["clients"][0]["uid"]
    assert c.post("/api/registry/projects", json={"name": "NORD", "client_uid": cu}, headers=S).json()["uid"] == p["uid"]
    assert c.post("/api/registry/projects", json={"name": "Nord", "client_uid": cu, "fresh": True}, headers=S).json()["uid"] != p["uid"]
    e = c.post("/api/registry/projects", json={"name": "Esistente", "client_uid": cu}, headers=S).json()
    assert [x["name"] for x in c.get(f"/api/registry/projects/{p['uid']}/fields", headers=S).json()] == ["A1"]

    reg = c.post("/api/registry/sync", json={"usage": [{"uid": e["uid"], "fields": 2, "ha": 10, "analyses": 1}]}, headers=S).json()
    P = {x["uid"]: x for x in reg["projects"]}
    assert P[e["uid"]]["smart"]["fields"] == 2 and P[p["uid"]]["total"] == {"fields": 1, "ha": 50.0} and P[p["uid"]]["smart"] == {}
    # Total non cancella il lavoro di Smart, Smart non cancella quello di Total
    assert c.delete(f"/api/projects/{e['id']}", headers=H).status_code == 409 and c.delete(f"/api/clients/{cl['id']}", headers=H).status_code == 409
    assert c.delete(f"/api/registry/projects/{e['uid']}", headers=H).json() == {"removed": False}
    assert c.delete(f"/api/registry/projects/{p['uid']}", headers=S).json() == {"removed": False}
    assert c.delete(f"/api/registry/projects/{e['uid']}", headers=S).json() == {"removed": True}
    assert c.patch(f"/api/registry/projects/{p['uid']}", json={"name": "Nord 2"}, headers=S).json()["name"] == "Nord 2"
    # ricerche di Origin attaccate al progetto
    s = c.post("/api/origin/searches?name=R1", content=b"\x1f\x8b123", headers=H).json()
    assert s["project_id"] is None and c.patch(f"/api/origin/searches/{s['id']}", json={"project": p["uid"]}, headers=H).json()["project_id"] == p["id"]
    assert [x["name"] for x in next(x for x in c.get("/api/registry", headers=H).json()["projects"] if x["uid"] == p["uid"])["origin"]] == ["R1"]
    assert c.delete(f"/api/areas/{a['id']}", headers=H).status_code == 204
    assert c.delete(f"/api/registry/projects/{p['uid']}", headers=H).json() == {"removed": False}
    assert c.delete(f"/api/projects/{p['id']}", headers=H).status_code == 204
    assert c.get("/api/origin/searches", headers=H).json()[0]["project_id"] is None
    assert c.delete(f"/api/registry/clients/{cu}", headers=H).json() == {"removed": True} and c.get("/api/registry", headers=H).json() == {"clients": [], "projects": []}
