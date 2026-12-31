"""Notifiche push: chi le riceve, quando partono, cosa dicono."""
import datetime as dt
import json
import uuid

import pytest
from fastapi.testclient import TestClient

from app import push
from app.db import SessionLocal
from app.main import app
from app.models import PushPending, PushSub, User
from app.security import create_token
from tests.test_field import _login
from tests.test_save_tree import _pol

c = TestClient(app)
KEYS = {"p256dh": "B" * 87, "auth": "a" * 22}


def _mate(h, name="Tecnico"):
    """Collega della stessa organizzazione."""
    from app.security import decode_token
    uid = decode_token(h["Authorization"][7:])
    uid = int(uid["sub"]) if isinstance(uid, dict) else int(uid)
    with SessionLocal() as db:
        u = User(email=f"m-{uuid.uuid4().hex[:8]}@argus.test", password_hash="x", full_name=name, organization_id=db.get(User, uid).organization_id)
        db.add(u); db.commit(); db.refresh(u)
        return {"Authorization": f"Bearer {create_token(u.id)}"}


def _sub(h, scope, projects=()):
    e = f"https://fcm.googleapis.com/fcm/send/{uuid.uuid4().hex}"
    r = c.post("/api/push/subscribe", headers=h, json={"endpoint": e, "keys": KEYS, "scope": scope, "projects": list(projects),
               "texts": {"changed": "Aggiornato da {by}: {what}", "field": "{by}: {what}", "fields": "campi", "points": "punti", "test": "prova"}})
    assert r.status_code == 200, r.text
    return e


@pytest.fixture
def sent(monkeypatch):
    out = []
    monkeypatch.setattr(push, "send", lambda db, s, p: out.append((s.endpoint, p)) or True)
    with SessionLocal() as db:
        db.query(PushPending).delete(); db.commit()
    return out


def _flush(sec):
    with SessionLocal() as db:
        return push.flush(db, push.now() + dt.timedelta(seconds=sec))


def test_endpoint_only_push_services():
    for bad in ("http://fcm.googleapis.com/x", "https://evil.test/x", "https://fcm.googleapis.com.evil.test/", "https://127.0.0.1/", "https://a@fcm.googleapis.com/x", "https://fcm.googleapis.com:8080/x"):
        assert not push.endpoint_ok(bad), bad
    assert push.endpoint_ok("https://web.push.apple.com/abc") and push.endpoint_ok("https://wns2-am3p.notify.windows.com/w/?token=1")
    h = _login()
    assert c.post("/api/push/subscribe", headers=h, json={"endpoint": "https://evil.test/x", "keys": KEYS, "scope": "campo"}).status_code == 400
    assert c.get("/api/push/key").status_code == 401
    k = c.get("/api/push/key", headers=h).json()["key"]
    assert len(k) == 87 and k == c.get("/api/push/key", headers=h).json()["key"]


def test_changed_goes_to_technicians_once(sent):
    h = _login(); m = _mate(h); other = _login()
    pid = c.post("/api/projects", json={"name": "Djidja"}, headers=h).json()["id"]
    e = _sub(m, "campo", [pid]); _sub(m, "campo", [pid + 999]); _sub(h, "campo", [pid]); _sub(other, "campo", [pid]); _sub(m, "office")
    url = f"/api/projects/{pid}/tree"
    body = {"areas": [{"ref": 1, "name": "A", "geojson": _pol(2)}], "layers": []}
    ids = c.put(url, json=body, headers=h).json()["ids"]
    assert _flush(60) == 0                                    # chi modifica sta ancora lavorando
    assert _flush(700) == 1 and sent[0][0] == e
    assert sent[0][1]["title"] == "Djidja" and sent[0][1]["body"].endswith(": campi") and sent[0][1]["url"] == f"/campo?p={pid}"
    assert _flush(9999) == 0                                  # una volta sola
    # stesso contenuto risalvato: nessun avviso
    body["areas"][0]["id"] = ids["1"]; body["known"] = [ids["1"]]
    c.put(url, json=body, headers=h)
    c.patch(f"/api/projects/{pid}", json={"settings": {"site_climate": {"x": 1}}}, headers=h)
    assert _flush(9999) == 0
    c.patch(f"/api/projects/{pid}", json={"settings": {"map_notes": [{"id": 1, "lat": 1, "lng": 1}]}}, headers=h)
    assert _flush(700) == 1 and "punti" in sent[1][1]["body"]


def test_field_records_go_to_office(sent):
    h = _login(); m = _mate(h, "Luca")
    pid = c.post("/api/projects", json={"name": "P"}, headers=h).json()["id"]
    e = _sub(h, "office"); _sub(m, "office")
    recs = [{"uid": uuid.uuid4().hex, "kind": "note", "data": {"lat": 9, "lng": 2}} for _ in range(3)]
    for _ in range(2):                                        # invio ripetuto: non si conta due volte
        assert c.post(f"/api/projects/{pid}/field/records", json={"records": recs}, headers=m).status_code == 200
    assert _flush(90) == 1 and sent[0][0] == e and sent[0][1]["body"] == "Luca: 3 punti"


def test_inactive_and_unsubscribe(sent):
    h = _login(); m = _mate(h)
    pid = c.post("/api/projects", json={"name": "P"}, headers=h).json()["id"]
    e = _sub(m, "campo", [pid])
    assert c.post("/api/push/test", json={"endpoint": e}, headers=h).status_code == 404     # non è suo
    c.post("/api/push/unsubscribe", json={"endpoint": e}, headers=h)
    with SessionLocal() as db:
        s = db.query(PushSub).filter_by(endpoint=e).one(); assert json.loads(s.projects) == [pid]
        db.get(User, s.user_id).is_active = 0; db.commit()
        p = db.get(__import__("app.models", fromlist=["Project"]).Project, pid)
        assert push.recipients(db, p, "changed", 0) == []


def test_real_encryption_and_gone(monkeypatch):
    """Cifratura e firma vere, con la rete finta: 410 = iscrizione tolta."""
    import base64

    import requests
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
    pk = ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
    b = lambda x: base64.urlsafe_b64encode(x).rstrip(b"=").decode()
    h = _login(); e = f"https://fcm.googleapis.com/fcm/send/{uuid.uuid4().hex}"
    c.post("/api/push/subscribe", headers=h, json={"endpoint": e, "keys": {"p256dh": b(pk), "auth": b(b"0" * 16)}, "scope": "campo", "texts": {"test": "prova"}})
    seen = []

    def fake(self, method, url, **kw):
        r = requests.Response(); r.status_code = 201 if len(seen) == 0 else 410; r._content = b""
        seen.append((url, kw.get("headers"), kw.get("data"))); return r
    monkeypatch.setattr(requests.Session, "request", fake)
    assert c.post("/api/push/test", json={"endpoint": e}, headers=h).json() == {"sent": True}
    assert seen[0][0] == e and b"prova" not in seen[0][2] and any(k.lower() == "authorization" for k in seen[0][1])
    assert c.post("/api/push/test", json={"endpoint": e}, headers=h).json() == {"sent": False}
    assert c.post("/api/push/test", json={"endpoint": e}, headers=h).status_code == 404
