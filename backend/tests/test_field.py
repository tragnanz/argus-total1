"""App da campo: foto e rilievi inviati più volte non si duplicano e finiscono nel progetto."""
import uuid

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.routers.field import ring_area_ha

c = TestClient(app)


def _login():
    """Utente nuovo in un'organizzazione nuova, creato direttamente nel database (la registrazione è chiusa)."""
    from app.db import SessionLocal
    from app.models import Organization, User
    from app.security import create_token, hash_password
    with SessionLocal() as db:
        org = Organization(name=f"FD {uuid.uuid4().hex[:6]}"); db.add(org); db.flush()
        u = User(email=f"fd-{uuid.uuid4().hex[:8]}@argus.test", password_hash=hash_password("Password123!"), organization_id=org.id)
        db.add(u); db.commit(); db.refresh(u)
        return {"Authorization": f"Bearer {create_token(u.id)}"}


def test_ring_area():
    # quadrato di ~1 km all'equatore ≈ 100 ha
    d = 1000 / 111_195
    assert abs(ring_area_ha([[0, 0], [d, 0], [d, d], [0, d]]) - 100) < 0.5


def test_field_sync_idempotent_and_merge():
    h = _login()
    p = c.post("/api/projects", json={"name": "Campo"}, headers=h).json()
    pid = p["id"]
    st = {"soil_study": {"a1": {"gk": "x", "samples": [{"id": "Z1-1", "zone": 1, "lon": 2.6, "lat": 9.3}], "dose": {}, "pm": "olsen"}}, "map_notes": []}
    c.patch(f"/api/projects/{pid}", json={"settings": st}, headers=h)
    ph = uuid.uuid4().hex
    assert c.put(f"/api/projects/{pid}/field/photos/{ph}", content=b"\xff\xd8jpeg", headers={**h, "Content-Type": "image/jpeg"}).status_code == 200
    assert c.put(f"/api/projects/{pid}/field/photos/{ph}", content=b"\xff\xd8jpeg", headers={**h, "Content-Type": "image/jpeg"}).json()["dup"]
    assert c.get(f"/api/projects/{pid}/field/photos/{ph}", headers=h).content == b"\xff\xd8jpeg"
    d = 500 / 111_195
    recs = [
        {"uid": uuid.uuid4().hex, "kind": "note", "data": {"lat": 9.3, "lng": 2.6, "title": "Pozzo", "note": "acqua a 12 m", "photos": [ph], "color": "#16a34a"}},
        {"uid": uuid.uuid4().hex, "kind": "sample", "data": {"key": "a1", "sample_id": "Z1-1", "lat": 9.3001, "lon": 2.6001, "depth_cm": 30, "texture": "franco", "ph": 6.4}},
        {"uid": uuid.uuid4().hex, "kind": "sample", "data": {"sample_id": "NUOVO", "lat": 9.31, "lon": 2.61, "texture": "sabbioso"}},
        {"uid": uuid.uuid4().hex, "kind": "boundary", "data": {"name": "Bordo", "ring": [[2.6, 9.3], [2.6 + d, 9.3], [2.6 + d, 9.3 + d], [2.6, 9.3 + d]]}},
        {"uid": uuid.uuid4().hex, "kind": "boundary", "data": {"ring": [[2.6, 9.3]]}},
    ]
    r1 = c.post(f"/api/projects/{pid}/field/records", json={"records": recs}, headers=h).json()["results"]
    assert [x["ok"] for x in r1] == [True, True, True, True, False]
    import math
    assert abs(r1[3]["area_ha"] - 25 * math.cos(math.radians(9.3))) < 0.1   # i gradi di longitudine si stringono con la latitudine
    r2 = c.post(f"/api/projects/{pid}/field/records", json={"records": recs[:4]}, headers=h).json()["results"]
    assert all(x.get("dup") for x in r2)
    s = c.get(f"/api/projects/{pid}", headers=h).json()["settings"]
    # progetto arrivato da Total: il confine è un commento con la sua forma, i campi non cambiano
    assert len(s["map_notes"]) == 3 and s["map_notes"][0]["photos"] == [ph]
    bd = s["map_notes"][2]
    assert bd["title"] == "Bordo" and len(bd["ring"]) == 4 and abs(bd["ha"] - r1[3]["area_ha"]) < 1e-6 and bd["fuid"] == recs[3]["uid"]
    assert 2.6 < bd["lng"] < 2.6 + d and 9.3 < bd["lat"] < 9.3 + d
    assert s["soil_study"]["a1"]["samples"][0]["field"]["ph"] == 6.4
    assert c.get(f"/api/projects/{pid}/areas", headers=h).json() == []
    # il programma principale salva note e studio vecchi: i dati di campo restano
    c.patch(f"/api/projects/{pid}", json={"settings": st}, headers=h)
    s = c.get(f"/api/projects/{pid}", headers=h).json()["settings"]
    assert len(s["map_notes"]) == 3 and s["map_notes"][2]["ring"] == bd["ring"] and s["soil_study"]["a1"]["samples"][0]["field"]["texture"] == "franco"
    # una nota di campo eliminata apposta non torna
    gone = s["map_notes"][0]["fuid"]
    c.patch(f"/api/projects/{pid}", json={"settings": {"map_notes": s["map_notes"][1:2], "field_removed": [gone, bd["fuid"]]}}, headers=h)
    s = c.get(f"/api/projects/{pid}", headers=h).json()["settings"]
    assert [n["fuid"] for n in s["map_notes"]] == [s["map_notes"][0]["fuid"]] and s["map_notes"][0]["fuid"] != gone
    # altro utente: niente accesso
    h2 = _login()
    assert c.get(f"/api/projects/{pid}/field/photos/{ph}", headers=h2).status_code == 404


def test_project_created_in_the_field():
    h = _login(); other = _login()
    uid = uuid.uuid4().hex
    b = {"uid": uid, "name": "Rilievo Parakou", "client_name": "Coop Nord"}
    a = c.post("/api/field/projects", json=b, headers=h).json()
    assert a["client"] == "Coop Nord" and not a["dup"]
    r = c.post("/api/field/projects", json=b, headers=h).json()                 # invio ripetuto
    assert r["id"] == a["id"] and r["dup"]
    assert len(c.get("/api/projects", headers=h).json()) == 1 and len(c.get("/api/clients", headers=h).json()) == 1
    assert c.post("/api/field/projects", json=b, headers=other).status_code in (403, 404)
    # cliente per nome senza doppioni; cliente eliminato o di altri → vale il nome
    d = c.post("/api/field/projects", json={"uid": uuid.uuid4().hex, "name": "B", "client_id": 999999, "client_name": "coop nord"}, headers=h).json()
    assert d["client_id"] == a["client_id"]
    e = c.post("/api/field/projects", json={"uid": uuid.uuid4().hex, "name": "C", "client_id": a["client_id"], "client_name": "Altro"}, headers=other).json()
    assert e["client"] == "Altro" and e["client_id"] != a["client_id"]
    assert c.post("/api/field/projects", json={"uid": uuid.uuid4().hex, "name": "D"}, headers=h).status_code == 400
    assert c.post("/api/field/projects", json=b).status_code == 401
    # i rilievi entrano nel progetto appena nato
    d2 = 0.004
    rec = {"uid": uuid.uuid4().hex, "kind": "boundary", "data": {"name": "N", "ring": [[2.6, 9.3], [2.6 + d2, 9.3], [2.6 + d2, 9.3 + d2]]}}
    assert c.post(f"/api/projects/{a['id']}/field/records", json={"records": [rec]}, headers=h).json()["results"][0]["ok"]
    assert len(c.get(f"/api/projects/{a['id']}/areas", headers=h).json()) == 1


def test_intervention_area_holds_the_traced_fields():
    h = _login()
    pid = c.post("/api/field/projects", json={"uid": uuid.uuid4().hex, "name": "Z", "client_name": "C"}, headers=h).json()["id"]
    sq = lambda x, y, d: [[x, y], [x + d, y], [x + d, y + d], [x, y + d]]
    rec = lambda k, n, ring: {"uid": uuid.uuid4().hex, "kind": k, "data": {"name": n, "ring": ring}}
    # il campo arriva prima dell'area nello stesso invio: finisce comunque dentro
    r = c.post(f"/api/projects/{pid}/field/records", json={"records": [rec("boundary", "Dentro", sq(2.605, 9.305, .004)), rec("zone", "Area", sq(2.6, 9.3, .02)), rec("boundary", "Fuori", sq(2.7, 9.3, .004))]}, headers=h)
    assert all(x["ok"] for x in r.json()["results"]), r.text
    a = {x["name"]: x for x in c.get(f"/api/projects/{pid}/areas", headers=h).json()}
    assert a["Area"]["parent_area_id"] is None and a["Dentro"]["parent_area_id"] == a["Area"]["id"] and a["Dentro"]["kind"] == "field-child"
    assert a["Fuori"]["parent_area_id"] is None


def test_origin_lot_with_hole_holds_the_traced_fields():
    h = _login()
    pid = c.post("/api/field/projects", json={"uid": uuid.uuid4().hex, "name": "O", "client_name": "C"}, headers=h).json()["id"]
    sq = lambda x, y, d: [[x, y], [x + d, y], [x + d, y + d], [x, y + d]]
    rec = lambda k, n, ring, **kw: {"uid": uuid.uuid4().hex, "kind": k, "data": {"name": n, "ring": ring, **kw}}
    post = lambda *r: c.post(f"/api/projects/{pid}/field/records", json={"records": list(r)}, headers=h).json()["results"]
    full, cut = post(rec("boundary", "Pieno", sq(3, 9, .02)), rec("boundary", "Isola", sq(3, 9, .02), holes=[sq(3.005, 9.005, .01), "x"]))
    assert abs(cut["area_ha"] / full["area_ha"] - .75) < .01
    # lotto portato da Argus Origin dentro Total: il confine tracciato dal telefono ne diventa un campo
    c.patch(f"/api/projects/{pid}", json={"settings": {"origin": {"areas": [full["area_id"]]}}}, headers=h)
    post(rec("boundary", "Dentro", sq(3.002, 9.002, .004)))
    a = {x["name"]: x for x in c.get(f"/api/projects/{pid}/areas", headers=h).json()}
    assert a["Dentro"]["parent_area_id"] == full["area_id"] and len(a["Isola"]["geojson"]["coordinates"]) == 2
