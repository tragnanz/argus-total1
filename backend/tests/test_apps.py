"""Un solo accesso per i programmi di Argus: abilitazioni, biglietto per Smart, chi arriva da Smart."""
import os
import tempfile

os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(tempfile.mkdtemp(), "apps.db")

from fastapi.testclient import TestClient  # noqa: E402

from app import apps  # noqa: E402
from app.main import app  # noqa: E402

PW = "Password123!"


class R:
    def __init__(self, code, body):
        self.status_code, self._b, self.text = code, body, str(body)

    def json(self):
        return self._b


class FakeSmart:
    """Argus Smart in memoria: verifica il biglietto come farebbe il server vero."""
    def __init__(self, c):
        self.c, self.down, self.users = c, False, {}

    def add(self, email, role="member", pw=None, active=True):
        self.users[email] = {"id": len(self.users) + 1, "email": email, "role": role, "is_active": active, "pw": pw}

    def __call__(self, method, path, token=None, **kw):
        if self.down:
            raise apps.SmartError(502, "giù")
        if path == "/auth/sso":
            v = self.c.post("/api/auth/ticket/verify", json=kw["json"])
            if v.status_code != 200:
                return R(401, {})
            u = self.users.get(v.json()["email"])
            return R(200, {"access_token": u["email"]}) if u and u["is_active"] else R(403, {})
        if path == "/auth/login":
            u = self.users.get(kw["data"]["username"])
            return R(200, {"access_token": u["email"]}) if u and u["pw"] == kw["data"]["password"] else R(401, {})
        me = self.users[token]
        if path == "/auth/me":
            return R(200, {**me, "full_name": "Da Smart"})
        assert me["role"] == "owner"
        if method == "GET":
            return R(200, list(self.users.values()))
        if method == "POST":
            self.add(kw["json"]["email"])
            return R(200, {})
        next(u for u in self.users.values() if u["id"] == int(path.split("/")[-1])).update(kw["json"])
        return R(200, {})


def test_single_login(monkeypatch):
    c = TestClient(app)
    fs = FakeSmart(c)
    monkeypatch.setattr(apps, "_smart", fs)
    own = c.post("/api/auth/register", json={"email": "capo@a.it", "password": PW, "organization_name": "Org"})
    if own.status_code != 200:                                    # base condivisa con altre prove nello stesso processo
        import pytest
        pytest.skip("base dati già in uso")
    fs.add("capo@a.it", "owner")
    H = {"Authorization": "Bearer " + own.json()["access_token"]}
    login = lambda e, p=PW: c.post("/api/auth/login", json={"email": e, "password": p})  # noqa: E731
    tok = lambda e: {"Authorization": "Bearer " + login(e).json()["access_token"]}  # noqa: E731
    mk = lambda e, a: c.post("/api/admin/users", json={"email": e, "password": PW, "apps": a}, headers=H)  # noqa: E731

    # un solo programma ciascuno
    for e, a in (("o@a.it", ["origin"]), ("t@a.it", ["total"]), ("s@a.it", ["smart"]), ("c@a.it", ["campo"])):
        assert mk(e, a).status_code == 200
    see = {e: {"origin": c.get("/api/origin/searches", headers=tok(e)).status_code, "dati": c.get("/api/projects", headers=tok(e)).status_code,
               "smart": c.post("/api/auth/ticket", headers=tok(e)).status_code, "apps": c.get("/api/auth/apps", headers=tok(e)).json()["apps"]}
           for e in ("o@a.it", "t@a.it", "s@a.it", "c@a.it")}
    assert see["o@a.it"] == {"origin": 200, "dati": 403, "smart": 403, "apps": ["origin"]}
    assert see["t@a.it"] == {"origin": 403, "dati": 200, "smart": 403, "apps": ["total", "campo"]}
    assert see["s@a.it"] == {"origin": 403, "dati": 403, "smart": 200, "apps": ["smart"]}
    assert see["c@a.it"] == {"origin": 403, "dati": 200, "smart": 403, "apps": ["campo"]}

    # il biglietto vale una volta sola e non è una sessione
    tk = c.post("/api/auth/ticket", headers=tok("s@a.it")).json()["url"].split("#t=")[1]
    assert c.get("/api/auth/me", headers={"Authorization": "Bearer " + tk}).status_code == 401
    assert c.post("/api/auth/ticket/verify", json={"ticket": tk}).json()["email"] == "s@a.it"
    assert c.post("/api/auth/ticket/verify", json={"ticket": tk}).status_code == 401
    assert c.post("/api/auth/ticket/verify", json={"ticket": H["Authorization"][7:]}).status_code == 401

    # cambio, sospensione ed eliminazione arrivano anche su Smart
    ids = {u["email"]: u for u in c.get("/api/admin/users", headers=H).json()}
    assert ids["capo@a.it"]["apps"] == ["origin", "total", "campo", "smart"] and ids["s@a.it"]["smart_known"]
    sid = ids["s@a.it"]["id"]
    patch = lambda b: c.patch(f"/api/admin/users/{sid}", json=b, headers=H)  # noqa: E731
    assert patch({"is_active": False}).json()["apps"] == ["smart"] and not fs.users["s@a.it"]["is_active"]
    c.get("/api/admin/users", headers=H)
    assert patch({"is_active": True}).json()["apps"] == ["smart"] and fs.users["s@a.it"]["is_active"]
    assert patch({"apps": ["origin"]}).json()["apps"] == ["origin"] and not fs.users["s@a.it"]["is_active"]
    fs.down = True                                                # Smart giù: nessuna modifica a metà, l'elenco si vede lo stesso
    assert patch({"apps": ["total", "smart"]}).status_code == 502
    u = {x["email"]: x for x in c.get("/api/admin/users", headers=H).json()}["s@a.it"]
    assert u["apps"] == ["origin"] and u["smart_known"] is False
    fs.down = False
    assert c.patch(f"/api/admin/users/{ids['capo@a.it']['id']}", json={"apps": []}, headers=H).status_code == 403

    # chi aveva solo Smart entra con la sua password e trova solo Smart, in uno spazio suo
    fs.add("solo@b.it", "owner", pw="vecchiapass1")
    assert login("solo@b.it", "sbagliata").status_code == 401
    r = login("solo@b.it", "vecchiapass1"); assert r.status_code == 200
    h = {"Authorization": "Bearer " + r.json()["access_token"]}
    me = c.get("/api/auth/me", headers=h).json()
    assert me["apps"] == ["smart"] and me["organization_id"] != own.json().get("organization_id", 1) and not me["is_admin"]
    assert c.get("/api/projects", headers=h).status_code == 403
    # se qui c'è già un accesso vale solo la password di qui
    fs.add("t@a.it", pw="altra12345")
    assert login("t@a.it", "altra12345").status_code == 401

    # chi c'era prima (programmi mai scelti): Origin, Total, Campo, e Smart se ha già l'account
    from app.db import SessionLocal
    from app.models import User
    with SessionLocal() as db:
        for e in ("t@a.it", "c@a.it"):
            x = db.query(User).filter_by(email=e).one(); x.apps, x.smart = None, None; apps.forget(x.id)
        db.commit()
    assert c.get("/api/auth/apps", headers=tok("t@a.it")).json()["apps"] == ["origin", "total", "campo", "smart"]
    assert c.get("/api/auth/apps", headers=tok("c@a.it")).json()["apps"] == ["origin", "total", "campo"]
