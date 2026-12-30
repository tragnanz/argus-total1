"""Salvataggio unico del progetto: niente copie dei campi, id stabili, tutto o niente."""
from fastapi.testclient import TestClient

from app.main import app
from tests.test_field import _login

c = TestClient(app)


def _pol(x):
    return {"type": "Polygon", "coordinates": [[[x, 9], [x + .01, 9], [x + .01, 9.01], [x, 9]]]}


def _areas(pid, h):
    return c.get(f"/api/projects/{pid}/areas", headers=h).json()


def test_tree():
    h = _login()
    pid = c.post("/api/projects", json={"name": "T"}, headers=h).json()["id"]
    url = f"/api/projects/{pid}/tree"
    body = {"areas": [{"ref": 1, "name": "A", "geojson": _pol(2)}, {"ref": 2, "parent_ref": 1, "name": "A1", "geojson": _pol(2.1), "kind": "field-child"}],
            "layers": [{"kind": "styles", "name": "S", "data": {"levels": {"@ref:2": "campo", "@ref:9": "x"}, "l": [{"ownerArea": "@ref:1"}, {"ownerArea": None}]}}]}
    ids = c.put(url, json=body, headers=h).json()["ids"]
    a, b = ids["1"], ids["2"]
    d = c.get(f"/api/projects/{pid}/layers", headers=h).json()[0]["data"]
    assert d == {"levels": {str(b): "campo"}, "l": [{"ownerArea": a}, {"ownerArea": None}]}
    # stesso salvataggio con gli id: niente di nuovo, stessi id
    body["areas"][0]["id"], body["areas"][1]["id"] = a, b
    body["known"] = [a, b]
    assert c.put(url, json=body, headers=h).json()["ids"] == ids
    assert len(_areas(pid, h)) == 2 and len(c.get(f"/api/projects/{pid}/layers", headers=h).json()) == 1
    # copia lasciata da una versione precedente: sparisce; campo di un'altra finestra: resta
    c.post("/api/areas", json={"project_id": pid, "name": "A", "geojson": _pol(2)}, headers=h)
    o = c.post("/api/areas", json={"project_id": pid, "name": "Altro", "geojson": _pol(3)}, headers=h).json()["id"]
    c.put(url, json=body, headers=h)
    assert sorted(x["id"] for x in _areas(pid, h)) == [a, b, o]
    # errore a meta': non cambia niente
    bad = {**body, "areas": [{"ref": 5, "name": "N", "geojson": _pol(4)}, {"ref": 6, "parent_ref": 77, "name": "M", "geojson": _pol(5)}]}
    assert c.put(url, json=bad, headers=h).status_code == 400
    assert sorted(x["id"] for x in _areas(pid, h)) == [a, b, o]
    # campo tolto (padre): il figlio promosso resta con il suo id
    c.put(url, json={"areas": [{"ref": 2, "id": b, "name": "A1", "geojson": _pol(2.1)}], "known": [a, b]}, headers=h)
    r = {x["id"]: x["parent_area_id"] for x in _areas(pid, h)}
    assert r == {b: None, o: None}
    # altra organizzazione
    assert c.put(url, json=body, headers=_login()).status_code == 404
