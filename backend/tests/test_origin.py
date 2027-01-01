"""Archivio delle ricerche di Argus Origin: salva, riapre, aggiorna, rinomina, cancella; isolato per organizzazione."""
import gzip
import json

from fastapi.testclient import TestClient

from app.main import app
from tests.test_field import _login
from tests.test_push import _mate

c = TestClient(app)
U = "/api/origin/searches"


def _save(h, name="Parakou", body=b"{}", method="post", sid=""):
    return getattr(c, method)(f"{U}{sid and f'/{sid}'}", headers=h, params={"name": name, "info": json.dumps({"n": 5})}, content=gzip.compress(body))


def test_archive_cycle():
    h = _login(); r = _save(h); assert r.status_code == 201, r.text
    s = r.json(); assert s["name"] == "Parakou" and s["info"] == {"n": 5} and s["updated_at"].endswith("+00:00")
    assert gzip.decompress(c.get(f"{U}/{s['id']}/data", headers=h).content) == b"{}"
    assert _save(h, "Nuovo", b"[1]", "put", s["id"]).json()["name"] == "Nuovo"
    assert gzip.decompress(c.get(f"{U}/{s['id']}/data", headers=h).content) == b"[1]"
    assert c.patch(f"{U}/{s['id']}", headers=h, json={"name": "Terzo"}).json()["name"] == "Terzo"
    assert [x["name"] for x in c.get(U, headers=_mate(h)).json()] == ["Terzo"]      # lo vede anche il collega
    assert c.delete(f"{U}/{s['id']}", headers=h).status_code == 204 and c.get(U, headers=h).json() == []


def test_archive_isolation_and_limits():
    a, b = _login(), _login(); sid = _save(a).json()["id"]
    assert c.get(U, headers=b).json() == []
    assert c.get(f"{U}/{sid}/data", headers=b).status_code == 404 and c.delete(f"{U}/{sid}", headers=b).status_code == 404
    assert _save(b, "x", b"{}", "put", sid).status_code == 404 and c.patch(f"{U}/{sid}", headers=b, json={"name": "x"}).status_code == 404
    assert c.get(U).status_code == 401
    assert c.post(U, headers=a, params={"name": "x"}, content=b"testo").status_code == 422
    assert c.post(U, headers=a, params={"name": "x", "info": "[]"}, content=gzip.compress(b"{}")).status_code == 422
