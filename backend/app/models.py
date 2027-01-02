"""Modelli dati Argus Total — gerarchia Cliente → Progetto → Area di progetto.

DB dedicato a Total (nessuna condivisione con Argus Smart). La geometria è
salvata come GeoJSON (TEXT) per restare DB-agnostici: nessuna dipendenza da
PostGIS in questa fase. L'analisi spaziale gira nel motore Python.
"""
from __future__ import annotations

import datetime as dt
import uuid

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, LargeBinary, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def new_uid() -> str:
    return str(uuid.uuid4())


class Organization(Base):
    """Organizzazione (tenant). Creata alla prima registrazione; contiene gli
    utenti e i dati (clienti/progetti) condivisi dall'organizzazione."""
    __tablename__ = "organizations"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    # Spazio separato (es. accesso demo) creato da un'altra organizzazione, che ne gestisce gli utenti.
    parent_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    uid: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True, default=new_uid)   # stesso spazio in Argus Smart
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())


class User(Base):
    """Utente dell'organizzazione. Ruoli: owner (super-admin, crediti illimitati),
    admin, member (con tetto di crediti), viewer. La password è salvata solo come
    hash bcrypt. `credits` NULL = illimitati (owner/admin)."""
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    organization_id: Mapped[int] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True, nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    full_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    role: Mapped[str] = mapped_column(String(20), nullable=False, default="member")  # owner|admin|member|viewer
    is_active: Mapped[bool] = mapped_column(Integer, nullable=False, default=1)
    credits: Mapped[int | None] = mapped_column(Integer, nullable=True)          # NULL = illimitati
    credits_used: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Programmi che può aprire (vedi apps.py): NULL = Origin, Total e Campo; smart: 1 sì, 0 no, NULL da verificare
    apps: Mapped[str | None] = mapped_column(String(60), nullable=True)
    smart: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())


class Client(Base):
    __tablename__ = "clients"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    organization_id: Mapped[int | None] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=True, index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Registro comune di Argus (vedi routers/registry.py): codice valido in tutti i programmi e, quando ci sarà, quello di Mercurius.
    uid: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True, default=new_uid)
    mercurius_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())

    projects: Mapped[list["Project"]] = relationship(
        back_populates="client", cascade="all, delete-orphan")


class Project(Base):
    __tablename__ = "projects"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    client_id: Mapped[int | None] = mapped_column(
        ForeignKey("clients.id", ondelete="CASCADE"), nullable=True)
    # Organizzazione proprietaria (isolamento multi-tenant). NULL = legacy:
    # vale quella del cliente, vedi app/access.py.
    organization_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Progetto agroindustriale: contesto sintetico utile alle milestone future.
    crop: Mapped[str | None] = mapped_column(String(120), nullable=True)
    # Impostazioni di progetto del frontend (JSON): produttore dei pivot, fonte
    # d'acqua e schema d'impianto, ecc. Chiavi libere, unite a ogni PATCH.
    settings_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Registro comune di Argus (vedi routers/registry.py): codice valido in tutti i programmi e, quando ci sarà, quello di Mercurius.
    uid: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True, default=new_uid)
    mercurius_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    smart_json: Mapped[str | None] = mapped_column(Text, nullable=True)   # contenuto in Argus Smart: {fields, ha, analyses, at}
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())
    # Chi l'ha creato e chi ha fatto l'ultima modifica vera, vedi app/authorship.py (NULL = non registrato).
    created_by_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    updated_by_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    updated_at: Mapped[dt.datetime | None] = mapped_column(DateTime, nullable=True)

    client: Mapped["Client | None"] = relationship(back_populates="projects")
    areas: Mapped[list["Area"]] = relationship(
        back_populates="project", cascade="all, delete-orphan")

    @property
    def settings(self) -> dict:
        """Impostazioni di progetto come dizionario (vuoto se assenti o illeggibili)."""
        import json
        try:
            v = json.loads(self.settings_json or "{}")
            return v if isinstance(v, dict) else {}
        except ValueError:
            return {}


class Area(Base):
    __tablename__ = "areas"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    # Sotto-livelli: una macro-area è figlia del campo (poligono) in cui è
    # inscritta. parent_area_id nullo = area di primo livello (campo).
    parent_area_id: Mapped[int | None] = mapped_column(
        ForeignKey("areas.id", ondelete="CASCADE"), nullable=True, index=True)
    # "field" = poligono importato/disegnato; "macro" = sotto-area idonea.
    kind: Mapped[str] = mapped_column(String(20), nullable=False, default="field")
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    # GeoJSON Polygon (lon/lat) serializzato come stringa.
    geojson: Mapped[str] = mapped_column(Text, nullable=False)
    area_ha: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())
    # Vedi app/variants.py. parked: tolta nella variante aperta ma presente in un'altra.
    parked: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    # Solo campi di primo livello: impostazioni proprie (fonte, pompaggio, impianti…) e numeri per il confronto.
    settings_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    summary_json: Mapped[str | None] = mapped_column(Text, nullable=True)

    project: Mapped["Project"] = relationship(back_populates="areas")


class Variant(Base):
    """Variante completa e modificabile del progetto (area_id NULL) o di un campo. Quella aperta (active)
    ha il contenuto nelle tabelle del progetto; le altre in `content`. Vedi app/variants.py.
    Tabella nuova → create_all la crea senza migrazioni."""
    __tablename__ = "variants"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    area_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    parent_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)   # variante di progetto a cui appartiene
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    active: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    chosen: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    content: Mapped[str | None] = mapped_column(Text, nullable=True)
    ids: Mapped[str | None] = mapped_column(Text, nullable=True)            # ",12,13,": aree che usa
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)        # numeri e computo per il confronto
    created_by_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    updated_by_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[dt.datetime | None] = mapped_column(DateTime, nullable=True)


class ProjectLayer(Base):
    """Livello salvato e ri-editabile del progetto: canale, set di pivot o altra
    struttura disegnata. La geometria/parametri sono in `data` (JSON) per restare
    flessibili senza vincolare lo schema a un tipo specifico."""
    __tablename__ = "project_layers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)   # "canal" | "pivots" | ...
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    data: Mapped[str] = mapped_column(Text, nullable=False)         # JSON serializzato
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())


class OriginSearch(Base):
    """Ricerca di Argus Origin salvata in archivio: visibile a tutta l'organizzazione.
    `data` è il file .origin (JSON compresso gzip), opaco per il server; `info` un riassunto
    JSON per l'elenco. Tabella nuova → create_all la crea senza migrazioni."""
    __tablename__ = "origin_searches"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    organization_id: Mapped[int] = mapped_column(
        ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False, index=True)
    author: Mapped[str | None] = mapped_column(String(200), nullable=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    info: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    project_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)   # progetto del registro comune
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, deferred=True)
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())


class Share(Base):
    """Link pubblico di sola lettura per un progetto: un token opaco mappa a un
    progetto e permette la visualizzazione (mappa + informazioni) senza modifica.
    Tabella nuova → create_all la crea senza migrazioni."""
    __tablename__ = "shares"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())


class ShareView(Base):
    """Link di sola lettura CON una propria configurazione di visibilità: più link
    per lo stesso progetto, ognuno con nome e livelli mostrati/nascosti diversi.
    Tabella nuova → create_all la crea senza migrazioni."""
    __tablename__ = "share_views"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False, default="Vista")
    config: Mapped[str] = mapped_column(Text, nullable=False, default="{}")   # JSON: visibilità del link
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())
    # facoltativi: scadenza, password (bcrypt), firma e revisione del progetto quando si sono allegati i documenti
    expires_at: Mapped[dt.datetime | None] = mapped_column(DateTime, nullable=True)
    pw_hash: Mapped[str | None] = mapped_column(String(200), nullable=True)
    docs_sig: Mapped[str | None] = mapped_column(String(64), nullable=True)
    docs_rev: Mapped[str | None] = mapped_column(String(40), nullable=True)
    docs_at: Mapped[dt.datetime | None] = mapped_column(DateTime, nullable=True)


class ShareReport(Base):
    """Relazione tecnica allegata a un link di sola lettura, in tutte le lingue.

    È una «fotografia» presa quando si allega: il cliente vede la relazione di
    quella revisione anche se il progetto cambia dopo. docs = JSON {lingua: doc}
    compresso (zlib + base64). Tabella nuova → create_all la crea senza migrazioni."""
    __tablename__ = "share_reports"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    docs: Mapped[str] = mapped_column(Text, nullable=False)
    langs: Mapped[str] = mapped_column(String(200), nullable=False, default="it")
    default_lang: Mapped[str] = mapped_column(String(8), nullable=False, default="it")
    bbox: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    revision: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())


class ExportRevision(Base):
    """Revisione di una tavola esportata.

    Ogni export incrementa il numero della revisione del progetto (o del singolo
    campo), così la tavola stampata porta un «Rev. N» verificabile e in Argus
    resta la cronologia di cosa è stato consegnato e quando.
    Tabella nuova → create_all la crea senza migrazioni.
    """
    __tablename__ = "export_revisions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    # NULL = export dell'intero progetto; valorizzato = tavola di un campo.
    area_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    n: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    label: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    fmt: Mapped[str] = mapped_column(String(8), nullable=False, default="a3")
    lang: Mapped[str] = mapped_column(String(8), nullable=False, default="it")
    sections: Mapped[str] = mapped_column(String(24), nullable=False, default="")
    summary: Mapped[str] = mapped_column(Text, nullable=False, default="{}")   # JSON: pivot, ha, scala
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())


class ShareComment(Base):
    """Commento lasciato da un cliente sul link di sola lettura. Legato al
    progetto (per chi lavora nell'app) e al token del link da cui arriva (il
    cliente vede solo i commenti del proprio link). Facoltativamente fissato su
    un punto della mappa. Tabella nuova → create_all la crea senza migrazioni."""
    __tablename__ = "share_comments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    token: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    share_name: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    author: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    body: Mapped[str] = mapped_column(Text, nullable=False)
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    ref: Mapped[str | None] = mapped_column(String(200), nullable=True)      # oggetto della mappa commentato: «livello|nome»
    seen: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    resolved: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())



class ShareFile(Base):
    """Documenti allegati a un link di sola lettura: tavole di progetto, tavole degli elementi, schede
    tecniche e computo (PDF), KMZ, e il pacchetto della mappa informativa (JSON) con gli oggetti
    geolocalizzati e le loro schede. Una riga per (token, tipo); fotografia presa quando si allega.
    Tabella nuova → create_all la crea senza migrazioni."""
    __tablename__ = "share_files"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(24), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    mime: Mapped[str] = mapped_column(String(80), nullable=False, default="application/pdf")
    size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    pages: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now(), onupdate=func.now())


class ShareEvent(Base):
    """Aperture del link e download dei documenti (per sapere se e quando il cliente li ha guardati).
    Nessun dato personale: solo un'impronta troncata dell'IP per non contare due volte la stessa visita.
    Tabella nuova → create_all la crea senza migrazioni."""
    __tablename__ = "share_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    token: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)          # open | download
    what: Mapped[str] = mapped_column(String(24), nullable=False, default="")
    who: Mapped[str] = mapped_column(String(16), nullable=False, default="")
    at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now(), index=True)


class FieldPhoto(Base):
    """Foto scattata in campo con l'app da campo: legata al progetto e a un codice unico generato sul
    telefono (uid), così un invio ripetuto dopo una rete instabile non crea doppioni.
    Tabella nuova → create_all la crea senza migrazioni."""
    __tablename__ = "field_photos"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    uid: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    mime: Mapped[str] = mapped_column(String(80), nullable=False, default="image/jpeg")
    size: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())


class FieldRecord(Base):
    """Rilievo arrivato dall'app da campo (punto con nota, campione di suolo, confine GPS), registrato una
    volta sola per uid: è il registro che rende idempotente la sincronizzazione."""
    __tablename__ = "field_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    uid: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    data: Mapped[str] = mapped_column(Text, nullable=False)
    result: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())


class FieldProject(Base):
    """Progetto nato sul telefono in campo: uid → progetto creato, così un invio ripetuto non lo duplica.
    Tabella nuova → create_all la crea senza migrazioni."""
    __tablename__ = "field_projects"

    uid: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())


class AppKey(Base):
    """Chiavi generate dal server una volta sola (es. la coppia che firma le notifiche push).
    Tabella nuova → create_all la crea senza migrazioni."""
    __tablename__ = "app_keys"

    name: Mapped[str] = mapped_column(String(40), primary_key=True)
    value: Mapped[str] = mapped_column(Text, nullable=False)


class PushSub(Base):
    """Telefono o computer che riceve le notifiche. scope: «campo» = tecnico, avvisato quando cambia un
    progetto che ha scaricato; «office» = ufficio, avvisato quando arrivano rilievi dal campo.
    texts = frasi già nella lingua di chi riceve (le manda l'app). Tabella nuova → create_all la crea."""
    __tablename__ = "push_subs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    scope: Mapped[str] = mapped_column(String(10), nullable=False)
    endpoint: Mapped[str] = mapped_column(String(1000), unique=True, nullable=False)
    p256dh: Mapped[str] = mapped_column(String(200), nullable=False)
    auth: Mapped[str] = mapped_column(String(100), nullable=False)
    texts: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    projects: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, server_default=func.now())


class PushPending(Base):
    """Avvisi in attesa: un progetto si salva da solo a ogni ritocco, quindi si avvisa una volta sola
    quando chi lo modifica si ferma. Tabella nuova → create_all la crea senza migrazioni."""
    __tablename__ = "push_pending"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    kind: Mapped[str] = mapped_column(String(10), nullable=False)          # changed | field
    what: Mapped[str] = mapped_column(Text, nullable=False, default="{}")  # {voce: quanti}
    first_at: Mapped[dt.datetime] = mapped_column(DateTime, nullable=False)
    last_at: Mapped[dt.datetime] = mapped_column(DateTime, nullable=False, index=True)
