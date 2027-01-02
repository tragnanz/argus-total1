"""Console unica degli utenti: chiave di servizio e inviti con link."""
import os
import tempfile

os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(tempfile.mkdtemp(), "console.db")

from fastapi.testclient import TestClient  # noqa: E402

from app.config import settings  # noqa: E402
from app.main import app  # noqa: E402

KEY = "k" * 40


def test_console_key_and_invite(monkeypatch):
    c = TestClient(app)
    c.post("/api/auth/register", json={"email": "owner@x.it", "password": "password1", "organization_name": "Org"})
    # senza chiave configurata la console non entra
    assert c.get("/api/admin/users", headers={"X-Console-Key": KEY}).status_code == 401
    monkeypatch.setattr(settings, "console_key", KEY)
    assert c.get("/api/admin/users", headers={"X-Console-Key": "sbagliata" * 5}).status_code == 401
    H = {"X-Console-Key": KEY}
    assert c.get("/api/admin/users", headers=H).status_code == 200
    # invito: nessuna password, link d'attivazione
    r = c.post("/api/admin/users", json={"email": "inv@x.it", "full_name": "Inv", "separate": True, "credits": 5}, headers=H)
    assert r.status_code == 200, r.text
    u = r.json()
    assert u["pending"] is True and "/attiva?t=" in u["invite_url"] and u["workspace"]
    tok = u["invite_url"].split("t=", 1)[1]
    assert c.post("/api/auth/login", json={"email": "inv@x.it", "password": "x"}).status_code == 403
    assert c.get("/api/auth/invite", params={"token": tok}).json()["email"] == "inv@x.it"
    # il token d'invito non vale come sessione
    assert c.get("/api/auth/me", headers={"Authorization": f"Bearer {tok}"}).status_code == 401
    assert c.post("/api/auth/activate", json={"token": tok, "password": "nuovapass1"}).status_code == 200
    assert c.post("/api/auth/activate", json={"token": tok, "password": "altrapass1"}).status_code == 409
    assert c.post("/api/auth/login", json={"email": "inv@x.it", "password": "nuovapass1"}).status_code == 200
    users = {x["email"]: x for x in c.get("/api/admin/users", headers=H).json()}
    assert users["inv@x.it"]["pending"] is False
    # nuovo invito solo per chi è in attesa
    assert c.post(f"/api/admin/users/{u['id']}/invite", headers=H).status_code == 409
    assert c.patch(f"/api/admin/users/{u['id']}", json={"is_active": False}, headers=H).json()["is_active"] is False
    assert c.delete(f"/api/admin/users/{u['id']}", headers=H).status_code == 200


def test_move_existing_user_to_separate_space(monkeypatch):
    c = TestClient(app)
    monkeypatch.setattr(settings, "console_key", KEY)
    H = {"X-Console-Key": KEY}
    r = c.post("/api/admin/users", json={"email": "sposta@x.it", "full_name": "Sposta"}, headers=H)
    assert r.status_code == 200 and r.json()["workspace"] is None
    uid = r.json()["id"]
    r = c.patch(f"/api/admin/users/{uid}", json={"separate": True}, headers=H)
    assert r.status_code == 200 and r.json()["workspace"] == "Demo · Sposta"
    users = {x["email"]: x for x in c.get("/api/admin/users", headers=H).json()}
    assert users["sposta@x.it"]["workspace"] == "Demo · Sposta"
    # già separato: nessun nuovo spazio
    assert c.patch(f"/api/admin/users/{uid}", json={"separate": True}, headers=H).json()["workspace"] == "Demo · Sposta"
    c.delete(f"/api/admin/users/{uid}", headers=H)


def test_change_email_without_smart(monkeypatch):
    from app import apps
    c = TestClient(app)
    monkeypatch.setattr(settings, "console_key", KEY)
    H = {"X-Console-Key": KEY}

    def no_smart(admin):
        raise apps.SmartError(403, "no")
    monkeypatch.setattr(apps, "smart_users", no_smart)
    uid = c.post("/api/admin/users", json={"email": "vecchia@x.it", "apps": ["origin"]}, headers=H).json()["id"]
    c.post("/api/admin/users", json={"email": "occupata@x.it", "apps": ["origin"]}, headers=H)
    r = c.post(f"/api/admin/users/{uid}/email", json={"email": "Nuova@X.it"}, headers=H)
    assert r.status_code == 200 and r.json()["email"] == "nuova@x.it"
    assert c.post(f"/api/admin/users/{uid}/email", json={"email": "occupata@x.it"}, headers=H).status_code == 400
    users = {u["email"] for u in c.get("/api/admin/users", headers=H).json()}
    assert "nuova@x.it" in users and "vecchia@x.it" not in users
    for u in c.get("/api/admin/users", headers=H).json():
        if u["email"] in ("nuova@x.it", "occupata@x.it"):
            c.delete(f"/api/admin/users/{u['id']}", headers=H)


def test_change_email_renames_smart_account(monkeypatch):
    from app import apps
    c = TestClient(app)
    monkeypatch.setattr(settings, "console_key", KEY)
    H = {"X-Console-Key": KEY}
    calls = []
    monkeypatch.setattr(apps, "smart_users", lambda admin: ("tok", [{"id": 7, "email": "conSmart@x.it", "is_active": True}]))

    class R:
        status_code = 200
        text = "{}"
    monkeypatch.setattr(apps, "_smart", lambda m, p, tok=None, **kw: calls.append((m, p, kw.get("json"))) or R())
    uid = c.post("/api/admin/users", json={"email": "consmart@x.it", "apps": ["origin", "smart"]}, headers=H).json()["id"]
    r = c.post(f"/api/admin/users/{uid}/email", json={"email": "rinominata@x.it"}, headers=H)
    assert r.status_code == 200 and ("POST", "/admin/users/7/email", {"email": "rinominata@x.it"}) in calls
    c.delete(f"/api/admin/users/{uid}", headers=H)
