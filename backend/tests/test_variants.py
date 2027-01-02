"""Varianti complete del progetto e del campo; impostazioni proprie di ogni campo; accessi."""
from fastapi.testclient import TestClient

from app.main import app
from tests.test_authorship import _mate
from tests.test_field import _login

c = TestClient(app)


def sq(x, d=.01):
    return {"type": "Polygon", "coordinates": [[[x, 9], [x + d, 9], [x + d, 9.01], [x, 9.01], [x, 9]]]}


def piv(x, o, r=100):
    return {"type": "Feature", "properties": {"kind": "pivot", "field": o, "r": r, "center": [x, 9.005]}, "geometry": {"type": "Polygon", "coordinates": [[[x, 9.004], [x + .001, 9.005], [x, 9.006], [x, 9.004]]]}}


def layer(kind, items, **k):
    return {"kind": kind, "name": kind, "data": {"geojson": {"type": "FeatureCollection", "features": items}, "meta": {}} if kind == "pivots" else {"items": items, **k}}


def canal(a, b, o, **k):
    return {"geojson": {"type": "LineString", "coordinates": [[a, 9.005], [b, 9.006]]}, "ownerArea": o, **k}


class P:
    def __init__(self, n=2):
        self.h = _login()
        self.pid = c.post("/api/projects", json={"name": "P"}, headers=self.h).json()["id"]
        self.u = f"/api/projects/{self.pid}"
        ar = [{"ref": i + 1, "name": f"C{i + 1}", "geojson": sq(2 + i)} for i in range(n)]
        la = [layer("pivots", [piv(2.005 + i, f"@ref:{i + 1}") for i in range(n)]), layer("canals", [canal(2.001, 2.009, "@ref:1"), canal(2.002, 2.008, None), canal(2.005, 3.005, None)]),
              {"kind": "styles", "name": "S", "data": {"levels": {f"@ref:{i + 1}": "campo" for i in range(n)}}}]
        if n > 1:                          # più campi già presenti con una fonte sola, come nei progetti di prima
            ids = [self.ok(c.post("/api/areas", json={"project_id": self.pid, "name": a["name"], "geojson": a["geojson"]}, headers=self.h))["id"] for a in ar]
            ar = [{**a, "id": i} for a, i in zip(ar, ids)]
        r = c.put(self.u + "/tree", json={"areas": ar, "layers": la, "replace_kinds": ["pivots", "canals", "styles"]}, headers=self.h).json()["ids"]
        self.ids = [r[str(i + 1)] for i in range(n)]
        a = self.ids
        self.ok(c.patch(self.u, json={"settings": {"fonte": {"type": "fiume", "qmax": 10}, "systems": {f"a{i}": {"sys": "goccia", "n": i} for i in a}, "crops": {"base": ["mais"], "fields": {str(i): ["soia"] for i in a}},
                                                   "map_notes": [{"id": 1, "lat": 1, "lng": 1}]}}, headers=self.h))

    def ok(self, r, code=None):
        assert (r.status_code == code) if code else r.status_code < 300, (r.status_code, r.text[:300])
        return r.json() if r.content else None

    def q(self, f):
        return f"?field={f}" if f else ""

    def s(self, f=None):
        return self.ok(c.get(self.u + self.q(f), headers=self.h))["settings"]

    def put(self, s, f=None, key=None, code=None):
        return self.ok(c.patch(self.u + self.q(f), json={"settings": s}, headers={**self.h, **({"X-Variant": key} if key else {})}), code)

    def areas(self, f=None):
        return {a["id"]: a for a in self.ok(c.get(self.u + "/areas" + self.q(f), headers=self.h))}

    def items(self, kind, f=None):
        d = [x["data"] for x in self.ok(c.get(self.u + "/layers" + self.q(f), headers=self.h)) if x["kind"] == kind]
        return [] if not d else d[0]["geojson"]["features"] if kind == "pivots" else d[0].get("items", d[0])

    def owners(self, f=None):
        return sorted(x["properties"]["field"] for x in self.items("pivots", f))

    def tree(self, areas, layers, f=None, key=None, code=None, known=None):
        k = [x["kind"] for x in layers]
        return self.ok(c.put(self.u + "/tree" + self.q(f), json={"areas": areas, "layers": layers, "replace_kinds": k, "known": known if known is not None else list(self.areas(f))},
                             headers={**self.h, **({"X-Variant": key} if key else {})}), code)

    def new(self, name, f=None, **k):
        return self.ok(c.post(self.u + "/variants", json={"field": f, "name": name, **k}, headers=self.h))

    def open(self, v, code=None):
        return self.ok(c.post(f"/api/variants/{v}/open", headers=self.h), code)

    def list(self):
        return self.ok(c.get(self.u + "/variants", headers=self.h))


def dump(p):
    a = p.areas()
    for x in a.values():
        x.pop("created_at")
    return a, sorted(map(str, p.items("pivots"))), sorted(map(str, p.items("canals"))), p.items("styles"), p.s()


def test_field_scope():
    p = P(); a, b = p.ids
    assert set(p.areas(a)) == {a} and p.owners(a) == [a]
    cn = p.items("canals", a)
    assert sorted(str(x["ownerArea"]) for x in cn) == sorted([str(a), str(a), "None"])      # il canale tutto dentro diventa del campo, quello che attraversa resta comune
    s = p.s(a); assert s["systems"] == {f"a{a}": {"sys": "goccia", "n": a}} and s["fonte"]["qmax"] == 10 and s["map_notes"]
    # aprire il campo e risalvare le stesse cose non lo stacca dal progetto
    p.put(s, a); assert [f["own"] for f in p.list()["fields"]] == [False, False]
    p.put({**s, "fonte": {"type": "pozzo", "qmax": 5}}, a)
    assert [f["own"] for f in p.list()["fields"]] == [True, True]
    assert p.s(a)["fonte"]["type"] == "pozzo" and p.s(b)["fonte"]["type"] == "fiume" and "fonte" not in p.s()
    # impianto cambiato nel campo: si vede anche dal progetto, e viceversa
    p.put({"systems": {f"a{a}": {"sys": "rotoloni"}}}, a); assert p.s()["systems"] == {f"a{a}": {"sys": "rotoloni"}, f"a{b}": {"sys": "goccia", "n": b}}
    p.put({"systems": {**p.s()["systems"], f"a{a}": {"sys": "lineari"}}}); assert p.s(a)["systems"] == {f"a{a}": {"sys": "lineari"}}
    p.put({"map_notes": [{"id": 1, "lat": 1, "lng": 1}, {"id": 2, "lat": 1, "lng": 1}]}, a); assert len(p.s(b)["map_notes"]) == 2
    # salvare il campo non tocca l'altro
    ar = [{"ref": 1, "id": a, "name": "C1", "geojson": sq(2)}, {"ref": 2, "parent_ref": 1, "name": "Blocco", "geojson": sq(2, .004)}]
    p.tree(ar, [layer("pivots", [piv(2.002, "@ref:2"), piv(2.006, "@ref:1")]), layer("canals", p.items("canals", a)[:1])], a)
    assert p.owners(b) == [b] and len(p.owners(a)) == 2 and len(p.areas()) == 3 and len(p.items("canals")) == 1
    assert p.items("styles")["levels"] == {str(a): "campo", str(b): "campo"}
    p.ok(c.get(p.u + "/areas?field=999999", headers=p.h), 404)


def test_field_variants():
    p = P(); a, b = p.ids
    before_b = (p.areas(b), p.items("pivots", b), p.s(b))
    r = p.new("Goccia", a, first_name="Pivot"); f = next(x for x in r["fields"] if x["id"] == a)
    assert [(v["name"], v["active"], v["chosen"]) for v in f["variants"]] == [("Pivot", False, True), ("Goccia", True, False)]
    A, B = (v["id"] for v in f["variants"])
    key = r["keys"][str(a)]
    # B: niente pivot, un sottocampo, altra fonte, altro confine
    p.tree([{"ref": 1, "id": a, "name": "C1", "geojson": sq(2, .008)}, {"ref": 2, "parent_ref": 1, "name": "Sub", "geojson": sq(2, .003)}], [layer("pivots", []), layer("canals", [])], a, key)
    p.put({"fonte": {"type": "pozzo"}, "systems": {f"a{a}": {"sys": "goccia", "x": 1}}}, a, key)
    sub = next(i for i in p.areas(a) if i != a)
    inB = (p.areas(a), p.items("pivots", a), p.s(a))
    # A: tutto come prima
    p.open(A)
    assert set(p.areas(a)) == {a} and p.areas(a)[a]["geojson"] == sq(2) and p.owners(a) == [a] and len(p.items("canals", a)) == 3
    assert p.s(a)["fonte"]["type"] == "fiume" and p.s()["systems"][f"a{a}"] == {"sys": "goccia", "n": a}
    assert (p.areas(b), p.items("pivots", b), p.s(b)) == before_b and set(p.areas()) == {a, b}
    # una finestra rimasta su B non scrive in A
    p.put({"fonte": {"type": "canale"}}, a, key, 409); p.tree([{"ref": 1, "id": a, "name": "C1", "geojson": sq(2)}], [], a, key, 409)
    # si modifica A e si torna a B, e di nuovo ad A: ognuna tiene le sue modifiche, con gli stessi id
    p.put({"fonte": {"type": "fiume", "qmax": 77}}, a)
    p.open(B); assert (p.areas(a), p.items("pivots", a), p.s(a)) == inB and sub in p.areas()
    p.open(A); assert p.s(a)["fonte"]["qmax"] == 77 and sub not in p.areas()
    # terza variante: solo il terreno
    r = p.new("Vuota", a, source="empty"); assert not p.items("pivots", a) and "systems" not in p.s(a) and "fonte" not in p.s(a) and p.owners(b) == [b]
    V = r["id"]
    c.patch(f"/api/variants/{V}", json={"name": "Solo terreno", "chosen": True}, headers=p.h)
    f = next(x for x in p.list()["fields"] if x["id"] == a); assert [(v["name"], v["chosen"]) for v in f["variants"]] == [("Pivot", False), ("Goccia", False), ("Solo terreno", True)]
    # copia di una variante chiusa, senza aprirla
    r = p.new("Goccia 2", a, source=str(B), open=False); D = r["id"]; assert not p.items("pivots", a)
    p.open(D); assert p.s(a)["fonte"]["type"] == "pozzo" and sub in p.areas()
    # eliminando quella aperta si apre la scelta
    p.ok(c.delete(f"/api/variants/{D}", headers=p.h)); f = next(x for x in p.list()["fields"] if x["id"] == a)
    assert next(v for v in f["variants"] if v["active"])["id"] == V
    for v in (V, A, B):
        p.ok(c.delete(f"/api/variants/{v}", headers=p.h))
    assert p.list()["fields"][0]["variants"] == [] and set(p.areas()) >= {a, b} and p.owners(b) == [b]


def test_undo_delete_keeps_variant():
    """Un sottocampo eliminato in una variante resta nelle altre, anche con «annulla»."""
    p = P(1); a = p.ids[0]
    p.tree([{"ref": 1, "id": a, "name": "C1", "geojson": sq(2)}, {"ref": 2, "parent_ref": 1, "name": "Sub", "geojson": sq(2, .003)}], [])
    sub = next(i for i in p.areas() if i != a)
    r = p.new("B", a); A = r["fields"][0]["variants"][0]["id"]
    p.ok(c.delete(f"/api/areas/{sub}", headers=p.h)); assert sub not in p.areas()
    p.tree([{"ref": 1, "id": a, "name": "C1", "geojson": sq(2)}, {"ref": 2, "id": sub, "parent_ref": 1, "name": "Sub", "geojson": sq(2, .003)}], []); assert sub in p.areas()
    p.tree([{"ref": 1, "id": a, "name": "C1", "geojson": sq(2)}], [], known=[a, sub]); assert sub not in p.areas()
    p.open(A); assert p.areas()[sub]["parent_area_id"] == a


def test_single_field_has_everything():
    """Un solo campo: la variante del campo contiene tutto, anche gli oggetti senza campo e la fonte."""
    p = P(1); a = p.ids[0]; d0 = dump(p)
    r = p.new("B", a); A = r["fields"][0]["variants"][0]["id"]; B = r["id"]
    assert dump(p) == d0
    p.put({"fonte": {"type": "pozzo"}}); p.tree([{"ref": 1, "id": a, "name": "Nuovo nome", "geojson": sq(2)}], [layer("canals", []), layer("pivots", [])])
    assert not p.items("canals") and not p.items("pivots")
    p.open(A); d1 = dump(p); assert d1[0][a]["name"] == "Nuovo nome" and d1[1:] == d0[1:]
    p.open(B); assert not p.items("canals") and p.s()["fonte"]["type"] == "pozzo"


def test_project_variants():
    p = P(); a, b = p.ids
    p.put({**p.s(a), "fonte": {"type": "pozzo"}}, a)
    r = p.new("Goccia", a); d0 = dump(p); own0 = p.s(a)
    r = p.new("Progetto 2", first_name="Progetto 1"); P1, P2 = (v["id"] for v in r["project"])
    assert dump(p) == d0 and p.s(a) == own0
    f2 = r["fields"][0]["variants"]; assert [v["name"] for v in f2] == ["Variante A", "Goccia"] and f2[1]["active"]
    # nel progetto 2: via il secondo campo, nuovo campo, altra variante del primo
    p.tree([{"ref": 1, "id": a, "name": "C1 bis", "geojson": sq(2)}, {"ref": 3, "name": "C3", "geojson": sq(5)}], [layer("pivots", [piv(5.005, "@ref:3")])])
    c3 = next(i for i in p.areas() if i not in (a, b)); assert b not in p.areas()
    p.open(f2[0]["id"]); p.put({"fonte": {"type": "canale"}}, a)
    p.open(P1); assert dump(p) == d0 and p.s(a) == own0 and c3 not in p.areas()
    f1 = p.list()["fields"][0]["variants"]; assert [v["active"] for v in f1] == [False, True] and {v["id"] for v in f1}.isdisjoint({v["id"] for v in f2})
    p.open(f2[1]["id"], 409)                                       # è del progetto 2
    p.open(f1[0]["id"]); p.open(f1[1]["id"]); assert p.s(a) == own0
    p.open(P2); assert set(p.areas()) == {a, c3} and p.areas()[a]["name"] == "C1 bis" and p.s(a)["fonte"]["type"] == "canale" and p.owners() == [a, c3]
    # solo terreno
    p.new("Vuoto", source="empty"); assert set(p.areas()) == {a, c3} and not p.items("pivots") and p.s()["map_notes"]
    p.open(P1); n = len(p.list()["project"]); assert n == 3
    for v in p.list()["project"]:
        p.ok(c.delete(f"/api/variants/{v['id']}", headers=p.h))
    assert p.list()["project"] == []


def test_summary_and_access():
    p = P(); a, b = p.ids
    p.ok(c.put(p.u + "/summary", json={"field": a, "summary": {"metrics": {"ha": 1}}}, headers=p.h))
    r = p.new("B", a); f = r["fields"][0]; assert all(v["summary"]["metrics"]["ha"] == 1 for v in f["variants"])
    p.ok(c.put(p.u + "/summary", json={"field": a, "summary": {"metrics": {"ha": 2}}}, headers=p.h))
    f = p.open(f["variants"][0]["id"])["fields"][0]; assert [v["summary"]["metrics"]["ha"] for v in f["variants"]] == [1, 2] and f["summary"]["metrics"]["ha"] == 1
    vid = f["variants"][1]["id"]
    # altra organizzazione: non esiste
    h2 = _login()
    for r in (c.get(p.u + "/variants", headers=h2), c.post(f"/api/variants/{vid}/open", headers=h2), c.patch(f"/api/variants/{vid}", json={"name": "x"}, headers=h2), c.delete(f"/api/variants/{vid}", headers=h2),
              c.post(p.u + "/variants", json={"name": "x"}, headers=h2), c.get(f"{p.u}/layers?field={a}", headers=h2), c.put(p.u + "/summary", json={"summary": {}}, headers=h2)):
        assert r.status_code == 404
    # campo di un altro progetto
    q = P(1); p.ok(c.get(f"{p.u}?field={q.ids[0]}", headers=p.h), 404)
    # sola lettura: vede, non cambia niente
    hv = _mate(p.h, "Vera")
    from app.db import SessionLocal
    from app.models import Client, Project, User
    with SessionLocal() as db:
        db.query(User).filter(User.full_name == "Vera").order_by(User.id.desc()).first().role = "viewer"; db.commit()
    assert c.get(p.u + "/variants", headers=hv).status_code == 200 and c.get(p.u, headers=hv).status_code == 200
    for r in (c.patch(p.u, json={"settings": {"fonte": {"type": "x"}}}, headers=hv), c.patch(p.u, json={"name": "x"}, headers=hv), c.put(p.u + "/tree", json={"areas": []}, headers=hv), c.post(f"/api/variants/{vid}/open", headers=hv),
              c.post(p.u + "/variants", json={"name": "x"}, headers=hv), c.delete(f"/api/variants/{vid}", headers=hv), c.delete(p.u, headers=hv), c.post("/api/projects", json={"name": "x"}, headers=hv),
              c.post("/api/clients", json={"name": "x"}, headers=hv), c.delete(f"/api/areas/{a}", headers=hv), c.patch(f"/api/areas/{a}", json={"name": "x"}, headers=hv)):
        assert r.status_code == 403, r.text
    # dati senza organizzazione: non li vede nessuno
    with SessionLocal() as db:
        x = Project(name="Orfano"); k = Client(name="Orfano"); db.add_all([x, k]); db.commit(); xid, kid = x.id, k.id
    assert c.get(f"/api/projects/{xid}", headers=p.h).status_code == 404 and xid not in [x["id"] for x in c.get("/api/projects", headers=p.h).json()]
    assert c.patch(f"/api/clients/{kid}", json={"name": "y"}, headers=p.h).status_code == 404
    with SessionLocal() as db:
        db.delete(db.get(Project, xid)); db.delete(db.get(Client, kid)); db.commit()


def test_split():
    """Da uno a due campi: le opere restano al primo, il nuovo parte vuoto; tornando a uno si riuniscono."""
    p = P(1); a = p.ids[0]
    p.tree([{"ref": 1, "id": a, "name": "C1", "geojson": sq(2)}, {"ref": 2, "name": "C2", "geojson": sq(4)}], [])
    b = next(i for i in p.areas() if i != a); f = p.list()["fields"]
    assert [x["own"] for x in f] == [True, True] and p.s(a)["fonte"]["type"] == "fiume" and "fonte" not in p.s(b) and "fonte" not in p.s() and p.s(b)["crops"] == {"base": ["mais"], "fields": {}}
    p.tree([{"ref": 1, "id": a, "name": "C1", "geojson": sq(2)}, {"ref": 2, "id": b, "name": "C2", "geojson": sq(4)}, {"ref": 3, "name": "C3", "geojson": sq(6)}], [])
    assert [x["own"] for x in p.list()["fields"]] == [True] * 3
    for i in set(p.areas()) - {a}:
        p.ok(c.delete(f"/api/areas/{i}", headers=p.h))
    assert p.s()["fonte"]["type"] == "fiume" and not p.list()["fields"][0]["own"]
    q = P(); q.ok(c.post(q.u + "/split", headers=q.h)); assert all(q.s(i)["fonte"]["type"] == "fiume" for i in q.ids) and "fonte" not in q.s()
    assert q.s(q.ids[0])["systems"] == {f"a{q.ids[0]}": {"sys": "goccia", "n": q.ids[0]}} and len(q.s()["systems"]) == 2


def test_pick_parts():
    """Nella nuova variante si porta niente, qualcosa o tutto; i punti e le note sono della variante."""
    p = P(1); a = p.ids[0]
    w = lambda x, **k: {"kind": "basin", "geojson": {"type": "Polygon", "coordinates": [[[x, 9.002], [x + .001, 9.002], [x, 9.003], [x, 9.002]]]}, "ownerArea": "@ref:2", **k}      # noqa: E731
    pipe = {"type": "Feature", "properties": {"kind": "pipe", "field": "@ref:2"}, "geometry": {"type": "LineString", "coordinates": [[2.001, 9.001], [2.002, 9.002]]}}
    p.tree([{"ref": 1, "id": a, "name": "C1", "geojson": sq(2)}, {"ref": 2, "parent_ref": 1, "name": "Sub", "geojson": sq(2, .004)}],
           [layer("pivots", [piv(2.002, "@ref:2"), pipe]), layer("waters", [w(2.001, source="osm"), w(2.002, source="manual", role="lake"), w(2.003, source="manual", role="pond"), w(2.004, source="manual", dam=1)]),
            layer("canals", [canal(2.001, 2.009, "@ref:1", exist=True), canal(2.002, 2.008, "@ref:1")]), layer("roads", [{"coords": [[2.001, 9.001], [2.002, 9.001]], "ownerArea": "@ref:2"}]),
            {"kind": "styles", "name": "S", "data": {"levels": {"@ref:1": "area", "@ref:2": "campo"}, "excl": {"@ref:2": [{"name": "Casa"}, {"name": "Rilevato", "dam": 1}]}}}])
    sub = next(i for i in p.areas() if i != a)
    p.put({"systems": {f"a{a}": {"s": 1}, f"a{sub}": {"s": 2}}, "dams": {"mine": [1]}, "roads_x": 1, "infra": {"on": 1}, "design": {"hoursDay": 9}, "site_climate": {"k": 1}, "soil_study": {f"a{a}": {"z": 1}}, "net_profile": {"z": 1}, "power": {"pts": [1]},
           "map_notes": [{"id": 1, "lat": 9.001, "lng": 2.001}, {"id": 2, "lat": 9.001, "lng": 2.001, "fuid": "x"}]})
    full = dump(p); A = p.new("Tutto", a)["fields"][0]["variants"][0]["id"]; assert dump(p) == full
    n = lambda k: len(p.items(k))            # noqa: E731
    st = lambda: p.items("styles")           # noqa: E731

    def new(name, parts):
        p.open(A); return p.new(name, a, source=str(A), parts=parts)
    new("Niente", []); s = p.s()
    assert set(p.areas()) == {a} and not any(n(k) for k in ("pivots", "waters", "canals", "roads")) and not st().get("excl") and set(s) - {"map_notes"} == {"site_climate"} and [x["id"] for x in s["map_notes"]] == [2]
    new("Terreno", ["excl", "water", "soil"]); s = p.s()
    assert n("waters") == 2 and n("canals") == 1 and {x["ownerArea"] for x in p.items("waters")} == {a} and st()["excl"] == {str(a): [{"name": "Casa"}]} and "soil_study" in s and "fonte" not in s and not n("pivots")
    new("Pivot", ["pivots", "source"]); s = p.s()
    assert n("pivots") == 1 and p.owners() == [a] and s["fonte"] and s["power"] and "systems" not in s and "design" not in s and "net_profile" not in s
    new("Tubi e dighe", ["pipes", "dams", "roads", "notes", "systems"]); s = p.s()
    assert [x["properties"]["kind"] for x in p.items("pivots")] == ["pipe"] and n("waters") == 2 and n("canals") == 1 and n("roads") == 1 and st()["excl"] == {str(a): [{"name": "Rilevato", "dam": 1}]} and s["systems"] == {f"a{a}": {"s": 1}} and s["dams"] and s["infra"] and len(s["map_notes"]) == 2
    new("Sottocampi", ["blocks", "systems"]); assert sub in p.areas() and len(p.s()["systems"]) == 2
    from app.variants import PARTS
    new("Tutti", list(PARTS)); assert dump(p) == full
    p.put({"map_notes": [{"id": 2, "lat": 9.001, "lng": 2.001, "fuid": "x"}, {"id": 5, "lat": 9.001, "lng": 2.001}]})
    p.open(A); assert sorted(x["id"] for x in p.s()["map_notes"]) == [1, 2] and {k: v for k, v in p.s().items() if k != "map_notes"} == {k: v for k, v in full[4].items() if k != "map_notes"}
    p.ok(c.post(p.u + "/variants", json={"name": "x", "parts": ["boh"]}, headers=p.h), 400)
    # progetto con più campi: niente = i soli confini, e le note di un campo non toccano l'altro
    q = P(); a, b = q.ids; q.ok(c.post(q.u + "/split", headers=q.h)); q.put({"map_notes": [{"id": 1, "lat": 9.005, "lng": 2.005}, {"id": 2, "lat": 9.005, "lng": 3.005}]})
    r = q.new("N", a, parts=[]); assert [x["id"] for x in q.s()["map_notes"]] == [2] and "fonte" in q.s(b) and "fonte" not in q.s(a)
    q.open(r["fields"][0]["variants"][0]["id"]); assert sorted(x["id"] for x in q.s()["map_notes"]) == [1, 2]
    r = q.new("Tutto il progetto", parts=["pivots"]); assert len(q.owners()) == 2 and "fonte" not in q.s(a) and "fonte" not in q.s(b) and all(f["own"] for f in r["fields"]) and not any(f["variants"] for f in r["fields"])


def test_land_prep_follows_field():
    """Preparazione del terreno: diviso il progetto, ogni campo tiene solo la sua scelta di partenza."""
    p = P(2); a, b = p.ids
    p.put({"terra": {"prep": {"start": "inc", "lev": 2, "by": {f"a{b}": "colt"}}}})
    p.ok(c.post(p.u + "/split", headers=p.h))
    assert p.s(a)["terra"]["prep"]["start"] == "inc" and not p.s(a)["terra"]["prep"].get("by")
    assert p.s(b)["terra"]["prep"]["by"] == {f"a{b}": "colt"}
