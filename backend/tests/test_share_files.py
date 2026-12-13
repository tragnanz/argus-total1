"""Documenti allegati al link di sola lettura: caricamento, elenco nel link, lettura pubblica, revoca."""
from fastapi.testclient import TestClient

from app.main import app

c = TestClient(app)


def _login():
    import uuid
    e = f"sf-{uuid.uuid4().hex[:8]}@argus.test"
    r = c.post("/api/auth/register", json={"email": e, "password": "Password123!", "organization_name": "SF"})
    if r.status_code != 200:
        return None
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_share_files_roundtrip():
    h = _login()
    if h is None:                                   # registrazione chiusa dopo il primo utente
        import pytest
        pytest.skip("registrazione chiusa")
    cl = c.post("/api/clients", json={"name": "C"}, headers=h).json()
    p = c.post("/api/projects", json={"name": "P", "client_id": cl["id"]}, headers=h).json()
    sv = c.post(f"/api/projects/{p['id']}/shares", json={"name": "V", "config": {}}, headers=h).json()
    tk = sv["token"]
    pdf = b"%PDF-1.4\n%fake\n"
    r = c.put(f"/api/shares/{tk}/files/tavole?name=Tavole.pdf&pages=3", content=pdf, headers=h)
    assert r.status_code == 200 and r.json()["size"] == len(pdf)
    assert c.put(f"/api/shares/{tk}/files/tavole", content=b"nope", headers=h).status_code == 422
    assert c.put(f"/api/shares/{tk}/files/virus", content=pdf, headers=h).status_code == 422
    assert c.put(f"/api/shares/{tk}/files/tavole", content=pdf).status_code in (401, 403)
    j = c.put(f"/api/shares/{tk}/files/map", content=b'{"features":[]}', headers=h)
    assert j.status_code == 200
    d = c.get(f"/api/share/{tk}").json()
    kinds = {f["kind"]: f for f in d["files"]}
    assert kinds["tavole"]["pages"] == 3 and "map" in kinds
    g = c.get(f"/api/share/{tk}/files/tavole")
    assert g.status_code == 200 and g.content == pdf and "inline" in g.headers["content-disposition"]
    assert "attachment" in c.get(f"/api/share/{tk}/files/tavole?download=1").headers["content-disposition"]
    assert c.get(f"/api/projects/{p['id']}/shares", headers=h).json()[0]["files"]
    c.delete(f"/api/shares/{tk}", headers=h)
    assert c.get(f"/api/share/{tk}/files/tavole").status_code == 404
