"""Link di sola lettura: password, scadenza, conteggio aperture e download, commenti legati a un oggetto."""
import datetime as dt

from fastapi.testclient import TestClient

from app.main import app

c = TestClient(app)


def _login():
    import uuid
    e = f"sa-{uuid.uuid4().hex[:8]}@argus.test"
    r = c.post("/api/auth/register", json={"email": e, "password": "Password123!", "organization_name": "SA"})
    if r.status_code != 200:
        return None
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_share_password_expiry_events():
    h = _login()
    if h is None:
        import pytest
        pytest.skip("registrazione chiusa")
    cl = c.post("/api/clients", json={"name": "C"}, headers=h).json()
    p = c.post("/api/projects", json={"name": "P", "client_id": cl["id"]}, headers=h).json()
    tk = c.post(f"/api/projects/{p['id']}/shares", json={"name": "V", "config": {}}, headers=h).json()["token"]
    c.put(f"/api/shares/{tk}/files/tavole?name=T.pdf&pages=1", content=b"%PDF-1.4\n", headers=h)
    # aperture: la stessa visita si conta una volta
    assert c.get(f"/api/share/{tk}").status_code == 200
    assert c.get(f"/api/share/{tk}").status_code == 200
    c.get(f"/api/share/{tk}/files/tavole"); c.get(f"/api/share/{tk}/files/tavole?download=1")
    s = [x for x in c.get(f"/api/projects/{p['id']}/shares", headers=h).json() if x["token"] == tk][0]
    assert s["opens"] == 1 and s["downloads"] == 1 and s["last_open"] and not s["has_password"]
    ev = c.get(f"/api/shares/{tk}/events", headers=h).json()
    assert {e["kind"] for e in ev} == {"open", "download"} and any(e["what"] == "tavole" for e in ev)
    # password
    assert c.patch(f"/api/shares/{tk}", json={"password": "ab"}, headers=h).status_code == 422
    r = c.patch(f"/api/shares/{tk}", json={"password": "segreta1"}, headers=h)
    assert r.status_code == 200 and r.json()["has_password"]
    assert c.patch(f"/api/shares/{tk}", json={"password": "x"}).status_code in (401, 403)
    assert c.get(f"/api/share/{tk}").status_code == 401
    assert c.get(f"/api/share/{tk}/files/tavole").status_code == 401
    assert c.post(f"/api/share/{tk}/unlock", json={"password": "sbagliata"}).status_code == 403
    k = c.post(f"/api/share/{tk}/unlock", json={"password": "segreta1"}).json()["key"]
    assert c.get(f"/api/share/{tk}", headers={"X-Share-Key": k}).status_code == 200
    assert c.get(f"/api/share/{tk}/files/tavole?k={k}").status_code == 200
    assert c.get(f"/api/share/{tk}/comments?k=nope").status_code == 401
    # commento legato a un oggetto della mappa
    cm = c.post(f"/api/share/{tk}/comments", json={"author": "A", "body": "Spostare", "lat": 16.7, "lng": 33.6, "ref": "pivot|P1"}, headers={"X-Share-Key": k})
    assert cm.status_code == 201 and cm.json()["ref"] == "pivot|P1"
    assert c.get(f"/api/projects/{p['id']}/comments", headers=h).json()[0]["ref"] == "pivot|P1"
    # togliere la password riapre il link
    c.patch(f"/api/shares/{tk}", json={"password": ""}, headers=h)
    assert c.get(f"/api/share/{tk}").status_code == 200
    # scadenza
    past = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=1)).isoformat()
    assert c.patch(f"/api/shares/{tk}", json={"expires_at": past}, headers=h).json()["expires_at"]
    assert c.get(f"/api/share/{tk}").status_code == 410
    assert c.get(f"/api/share/{tk}/files/tavole").status_code == 410
    fut = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(days=30)).isoformat()
    c.patch(f"/api/shares/{tk}", json={"expires_at": fut}, headers=h)
    assert c.get(f"/api/share/{tk}").status_code == 200
    c.patch(f"/api/shares/{tk}", json={"expires_at": None}, headers=h)
    assert c.get(f"/api/share/{tk}").json()["expires_at"] is None
    # firma dei documenti
    r = c.patch(f"/api/shares/{tk}", json={"docs_sig": "abc123", "docs_rev": "Rev 03"}, headers=h).json()
    assert r["docs_sig"] == "abc123" and r["docs_rev"] == "Rev 03" and r["docs_at"]


def test_share_report_default_lang():
    h = _login()
    if h is None:
        import pytest
        pytest.skip("registrazione chiusa")
    cl = c.post("/api/clients", json={"name": "C"}, headers=h).json()
    p = c.post("/api/projects", json={"name": "P", "client_id": cl["id"]}, headers=h).json()
    tk = c.post(f"/api/projects/{p['id']}/shares", json={"name": "V", "config": {}}, headers=h).json()["token"]
    assert c.patch(f"/api/shares/{tk}", json={"default_lang": "fr"}, headers=h).status_code == 422   # nessuna relazione
    doc = {"title": "R", "chapters": []}
    c.put(f"/api/shares/{tk}/report", json={"docs": {"it": doc, "en": doc, "fr": doc}, "default_lang": "it"}, headers=h)
    assert c.patch(f"/api/shares/{tk}", json={"default_lang": "de"}, headers=h).status_code == 422
    assert c.patch(f"/api/shares/{tk}", json={"default_lang": "fr"}, headers=h).status_code == 200
    s = [x for x in c.get(f"/api/projects/{p['id']}/shares", headers=h).json() if x["token"] == tk][0]
    assert s["report_lang"] == "fr"
    assert c.get(f"/api/share/{tk}").json()["report"]["default_lang"] == "fr"
    assert c.get(f"/api/share/{tk}/report?lang=zz").json()["lang"] == "fr"
