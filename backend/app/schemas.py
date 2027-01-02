"""Schemi Pydantic v2 (I/O API)."""
from __future__ import annotations

import datetime as dt
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


# ---------- Geometria ----------
class GeoPolygon(BaseModel):
    """GeoJSON Polygon minimale (coordinate lon/lat)."""
    type: Literal["Polygon"] = "Polygon"
    coordinates: list[list[list[float]]]


# ---------- Client ----------
class ClientIn(BaseModel):
    name: str
    notes: str | None = None


class ClientPatch(BaseModel):
    name: str | None = None
    notes: str | None = None


class ClientOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    notes: str | None = None
    created_at: dt.datetime


# ---------- Project ----------
class ProjectIn(BaseModel):
    name: str
    client_id: int | None = None
    description: str | None = None
    crop: str | None = None


class ProjectPatch(BaseModel):
    name: str | None = None
    client_id: int | None = None
    description: str | None = None
    crop: str | None = None
    # Unite alle impostazioni esistenti; una chiave a null la rimuove.
    settings: dict[str, Any] | None = None


class ProjectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    uid: str | None = None
    client_id: int | None = None
    name: str
    description: str | None = None
    crop: str | None = None
    settings: dict[str, Any] = Field(default_factory=dict)
    created_at: dt.datetime
    created_by: str | None = None
    updated_at: dt.datetime | None = None
    updated_by: str | None = None


# ---------- Area ----------
class AreaIn(BaseModel):
    project_id: int
    name: str
    geojson: GeoPolygon
    area_ha: float | None = None
    parent_area_id: int | None = None   # se valorizzato, è una sotto-area
    kind: str = "field"                  # "field" | "macro"


class TreeArea(BaseModel):
    """Un campo (o sotto-area) nel salvataggio unico: `ref` è il riferimento usato dal
    frontend, `id` l'area già salvata (assente se il campo è nuovo)."""
    ref: int
    id: int | None = None
    parent_ref: int | None = None
    name: str
    geojson: GeoPolygon
    area_ha: float | None = None
    kind: str = "field"


class TreeLayer(BaseModel):
    kind: str
    name: str
    data: dict[str, Any]


class TreeIn(BaseModel):
    areas: list[TreeArea]            # i padri prima dei figli
    layers: list[TreeLayer] = []     # dentro `data`, "@ref:N" diventa l'id dell'area N
    replace_kinds: list[str] = []    # tipi di livello da sostituire
    known: list[int] = []            # aree che questa finestra conosceva: quelle non più presenti si eliminano


class TreeOut(BaseModel):
    ids: dict[int, int]              # ref → id area


class AreaPatch(BaseModel):
    name: str | None = None
    geojson: GeoPolygon | None = None
    area_ha: float | None = None


class AreaOut(BaseModel):
    id: int
    project_id: int
    parent_area_id: int | None = None
    kind: str = "field"
    name: str
    geojson: GeoPolygon
    area_ha: float | None = None
    created_at: dt.datetime


# ---------- Livelli salvati e ri-editabili (canali, pivot, …) ----------
class LayerIn(BaseModel):
    project_id: int
    kind: str
    name: str
    data: dict[str, Any]


class LayerPatch(BaseModel):
    name: str | None = None
    data: dict[str, Any] | None = None


class LayerOut(BaseModel):
    id: int
    project_id: int
    kind: str
    name: str
    data: dict[str, Any]
    created_at: dt.datetime


# ---------- Satellite ----------
class ScenesIn(BaseModel):
    geom: GeoPolygon
    months_back: int = Field(default=12, ge=1, le=60)
    max_cloud: float = Field(default=95, ge=0, le=100)


class SceneOut(BaseModel):
    date: str
    cloud: float | None = None


class PreviewIn(BaseModel):
    geom: GeoPolygon
    index: str = "ndvi"
    date: str
    normalized: bool = False


class PreviewOut(BaseModel):
    image: str                                   # data URL PNG
    bounds: list[list[float]]                     # [[S,W],[N,E]]
    meta: dict[str, Any]


class DemIn(BaseModel):
    geom: GeoPolygon
    parts: list[GeoPolygon] | None = None   # cartella di campi: statistiche solo dentro questi poligoni


# ---------- Idoneità del terreno ----------
class SuitWeights(BaseModel):
    slope: float = 0.45
    vigor: float = 0.25
    moisture: float = 0.15
    climate: float = 0.15


class SuitabilityIn(BaseModel):
    geom: GeoPolygon
    date: str
    weights: SuitWeights = Field(default_factory=SuitWeights)
    slope_ideal_pct: float = Field(default=0.5, ge=0, le=45)   # % ( = ‰/10 lato UI)
    slope_max_pct: float = Field(default=7.0, ge=0, le=60)
    ndvi_min: float = 0.20
    ndvi_good: float = 0.60
    ndmi_min: float = 0.00
    ndmi_good: float = 0.40


class SuitabilityOut(BaseModel):
    image: str
    bounds: list[list[float]]
    meta: dict[str, Any]


# ---------- Macro-aree di intervento (M6, Fase 1) ----------
class MacroAreasIn(BaseModel):
    geom: GeoPolygon
    date: str
    weights: SuitWeights = Field(default_factory=SuitWeights)
    slope_ideal_pct: float = Field(default=0.5, ge=0, le=45)
    slope_max_pct: float = Field(default=7.0, ge=0, le=60)
    min_suitability: float = Field(default=60.0, ge=0, le=100)
    min_area_ha: float = Field(default=10.0, ge=0, le=1_000_000)


class MacroArea(BaseModel):
    geojson: GeoPolygon
    area_ha: float
    mean_score: float


# ---------- Canale principale automatico (M6, Fase 2) ----------
class CanalIn(BaseModel):
    geom: GeoPolygon
    target_permille: float = Field(default=1.0, ge=0.1, le=100)
    start: list[float] | None = None  # [lon, lat] presa manuale
    end: list[float] | None = None    # [lon, lat] finale manuale
    waypoints: list[list[float]] | None = None  # punti intermedi [lon,lat] (percorso trascinabile)
    manual: list[list[float]] | None = None     # polilinea disegnata a mano [lon,lat]…
    snap: bool = False                           # aggancia il tracciato all'alveo (DEM)
    snap_buffer_m: float = Field(default=250.0, ge=30, le=2000)


class CanalOut(BaseModel):
    geojson: dict[str, Any]
    length_m: float
    drop_m: float
    mean_permille: float
    target_permille: float
    start: list[float]
    end: list[float]
    elev_start_m: float
    elev_end_m: float
    profile: list[list[float]]
    waypoints: list[list[float]] = []


# ---------- Leggibilità del terreno (rilievo + isoipse, zona a valle) ----------
class TerrainIn(BaseModel):
    geom: GeoPolygon
    vert_exag: float = Field(default=2.0, ge=0.5, le=6)
    interval_m: float = Field(default=0.0, ge=0, le=1000)  # 0 = automatico


class TerrainOut(BaseModel):
    image: str
    bounds: list[list[float]]
    contours: dict[str, Any]     # FeatureCollection di isoipse
    interval_m: float
    elev_min: float
    elev_max: float


class ReachIn(BaseModel):
    geom: GeoPolygon
    start: list[float]           # [lon, lat] presa
    tol_up_m: float = Field(default=0.5, ge=0.0, le=5.0)  # tolleranza rumore DEM


class ReachOut(BaseModel):
    polygons: list[dict[str, Any]]
    elev_start_m: float
    elev_min_m: float
    area_ha: float


# ---------- Corsi d'acqua esistenti (NDWI) ----------
class WaterIn(BaseModel):
    geom: GeoPolygon
    date: str | None = None                                 # fine del periodo (default: oggi)
    sens: int = Field(default=3, ge=1, le=5)                # sensibilità (5 = canali deboli)
    months: int = Field(default=12, ge=1, le=36)            # periodo del composito
    # corsi d'acqua OpenStreetMap letti dal browser: [{id, waterway, name, coords [[lon,lat],...], width?, intermittent?}]
    osm: list[dict[str, Any]] = Field(default_factory=list, max_length=3000)
    min_area_ha: float = Field(default=0.2, ge=0.0, le=10000)
    ndwi_thr: float = Field(default=0.20, ge=-0.5, le=0.8)  # soglia acqua (sensibilità)
    use_dem: bool = True                                    # drenaggio dal DEM (alvei asciutti)
    dem_channel_ha: float = Field(default=25.0, ge=1.0, le=100000)  # area di bacino minima
    dem_depth_m: float = Field(default=1.2, ge=0.1, le=50)  # profondità incisione min (alvei)


class WaterOut(BaseModel):
    features: list[dict[str, Any]]
    water_ha: float
    n_river: int
    n_basin: int
    n_wetland: int
    n_drainage: int = 0
    n_canal: int = 0
    n_drain: int = 0
    n_seasonal: int = 0
    n_osm: int = 0
    osm_error: bool = False
    surface: list[dict[str, Any]] = []
    dates: list[str] = []
    res_m: float = 10.0
    length_m: float = 0.0


# ---------- Pivot lungo il canale (M6, Fase 3) ----------
class GuidedIn(BaseModel):
    geom: GeoPolygon
    target_permille: float = Field(default=1.0, ge=0.1, le=100)
    radius_m: float = Field(default=400.0, ge=30, le=1000)
    gap_m: float = Field(default=0.0, ge=0, le=2000)
    safety_m: float = Field(default=20.0, ge=0, le=500)  # distanza di rispetto tra i bordi dei pivot
    clear_road_m: float = Field(default=0.0, ge=0, le=500)   # franco da strade/canali (corpi lineari)
    clear_water_m: float = Field(default=0.0, ge=0, le=500)  # franco da acqua/invasi
    per_side: int = Field(default=2, ge=1, le=4)
    conn_max_permille: float = Field(default=5.0, ge=0.1, le=100)
    fill: bool = True                                  # riempi gli spazi vuoti
    date: str | None = None                            # per esclusione acqua (NDWI)
    exclude_water: bool = True                          # niente pivot su acqua/paludi
    avoid: list[dict[str, Any]] | None = None          # corsi d'acqua confermati da evitare
    roads: list[dict[str, Any]] | None = None          # strade segnate (linee) da rispettare


class GuidedOut(BaseModel):
    geojson: dict[str, Any]
    meta: dict[str, Any]


# ---------- Profilo altimetrico su polilinea (strumento di misura) ----------
class ElevationIn(BaseModel):
    coords: list[list[float]]                          # [[lon,lat], ...]


class ElevationOut(BaseModel):
    points: list[dict[str, Any]]
    total_drop_m: float | None = None
    length_m: float = 0.0
    min_m: float | None = None
    max_m: float | None = None


# ---------- Layout pivot + dimensionamento idrico (M3) ----------
class LayoutIn(BaseModel):
    geom: GeoPolygon
    config: Literal["square", "staggered"] = "staggered"
    radius_m: float = Field(default=400.0, ge=30, le=1000)
    gap_m: float = Field(default=0.0, ge=0, le=2000)              # distanza tra i bordi
    transport: Literal["canal", "buried"] = "buried"
    slope_max_pct: float | None = Field(default=None, ge=0, le=60)  # override vincolo pendenza (%)
    slope_ideal_pct: float | None = Field(default=None, ge=0, le=45)  # pendenza ideale (%) per idoneità
    # orientamento del reticolo (rispetto al canale/campo)
    auto_orient: bool = True                                       # allinea al bordo più lungo
    canal_azimuth_deg: float | None = Field(default=None, ge=-360, le=360)
    canal_flip: bool = False                                       # canale sul bordo opposto
    # incrocio con l'idoneità (M2): posa i pivot solo su aree idonee
    only_suitable: bool = False
    min_suitability: float = Field(default=60.0, ge=0, le=100)
    date: str | None = None                                        # data indici (se only_suitable)
    overhang_pct: float = Field(default=0.0, ge=0, le=40)          # sbordo controllato
    n_phases: int = Field(default=1, ge=1, le=6)                   # fasi di sviluppo
    phase_order: Literal["canal_distance", "suitability", "rows"] = "canal_distance"
    kc_peak: float = Field(default=1.15, ge=0.3, le=1.6)
    efficiency: float = Field(default=0.85, ge=0.4, le=1.0)
    hours_per_day: float = Field(default=20.0, ge=1, le=24)
    # ostacoli lineari preesistenti (strade/canali con spessore) da evitare
    roads: list[dict[str, Any]] | None = None
    clear_road_m: float = Field(default=0.0, ge=0, le=500)
    # riempimento dei bordi con pivot più piccoli: raggio minimo come % di quello
    # pieno (100 = disattivato). Sotto 100 aggiunge pivot ridotti sui contorni.
    min_pivot_pct: float = Field(default=100.0, ge=30, le=100)
    fill_full: bool = False                                     # riempie i vuoti anche con pivot interi fuori griglia
    soft_boxes: list[list[float]] | None = Field(default=None, max_length=20000)   # ristagni [ovest, sud, est, nord]: i cerchi li evitano se possono
    free_layout: bool = False                                   # disposizione libera: niente maglia fissa
    canal_rows: int = 0                                         # canali: file di pivot per lato (2 o 3), 0 = un solo canale sul bordo
    canal_corridor_m: float = 30.0                              # larghezza del corridoio del canale (m)
    pivot_slope_max_pct: float = Field(default=0.0, ge=0, le=100)   # pendenza massima sotto il pivot (%), 0 = spento
    pivot_slope_tol_pct: float = Field(default=5.0, ge=0, le=100)   # quota del cerchio ammessa oltre il limite (%)
    # Modello del terreno e levigatura della pendenza (il Copernicus DEM è una
    # superficie con alberi ed edifici: la pendenza si calcola su base ampia).
    dem: Literal["COPERNICUS_30", "COPERNICUS_90"] = "COPERNICUS_30"
    dem_smooth_m: float = Field(default=100.0, ge=0, le=500)


class ZonesIn(BaseModel):
    """Zone rosse di un campo (dove i pivot non possono stare), senza posare i pivot."""
    geom: GeoPolygon
    slope_max_pct: float = Field(default=7.0, gt=0, le=100)
    pivot_slope_max_pct: float = Field(default=0.0, ge=0, le=100)
    dem: str = "COPERNICUS_30"
    dem_smooth_m: float = Field(default=100.0, ge=0, le=500)
    roads: list[dict[str, Any]] | None = None


class LayoutOut(BaseModel):
    geojson: dict[str, Any]
    bounds: list[list[float]]
    meta: dict[str, Any]


# ---------- Diramazioni pivot da canale (Accessori) ----------
class BranchIn(BaseModel):
    geom: GeoPolygon                                             # campo su cui posare
    canal: list[list[float]]                                     # tracciato canale [[lon,lat],…]
    radius_m: float = Field(default=360.0, ge=30, le=1000)
    gap_m: float = Field(default=10.0, ge=0, le=2000)           # distanza tra i bordi dei pivot
    clear_m: float = Field(default=0.0, ge=0, le=500)           # franco extra dal canale
    canal_width_m: float = Field(default=0.0, ge=0, le=500)     # semi-larghezza canale considerata
    max_pivots: int = Field(default=5, ge=1, le=200)            # numero massimo di pivot
    side: Literal["auto", "both", "left", "right"] = "auto"
    existing: list[dict[str, Any]] | None = None                # pivot già presenti [{lat,lng,r}]


class BranchOut(BaseModel):
    pivots: list[dict[str, Any]]
    pipes: list[list[list[float]]]
    meta: dict[str, Any]


# ---------- Scheda progetto / export (M4) ----------
class ReportIn(LayoutIn):
    project_name: str = "Progetto"
    client_name: str | None = None
    notes: str | None = None
    include_suitability: bool = True
    suit_weights: SuitWeights = Field(default_factory=SuitWeights)
    lang: str = "it"                                              # lingua della scheda PDF
    # Cosa stampare: la scheda con i dati, la tavola della planimetria, o entrambe.
    include_sheet: bool = True
    include_plan: bool = True
    # Progetto REALE disegnato dall'utente (pivot e tubazioni come stanno sulla
    # mappa). Se arriva, la planimetria disegna questo invece del layout
    # ricalcolato dal poligono.
    plan_fc: dict | None = None
    plan_canals: list[list[list[float]]] | None = None
    plan_rings: list[list[list[float]]] | None = None   # poligoni figli da disegnare
    plan_format: str = "a3"                             # formato della tavola: a3 | a4
    # Fonte d'acqua da disegnare sulla tavola: {src, line, lineKind, reservoir, points, labels}
    plan_source: dict | None = None
    # Sezioni aggiuntive della scheda, già tradotte: [{title, header?, rows, widths?}]
    extra_sections: list[dict] | None = None
    # Servono a numerare le revisioni: la storia e' per progetto e per campo.
    project_id: int | None = None
    area_id: int | None = None


class HealthOut(BaseModel):
    status: str
    provider_mode: str
    rev: str


# ---------- Autenticazione / utenti / crediti ----------
class RegisterIn(BaseModel):
    email: str
    password: str
    organization_name: str = "La mia organizzazione"
    full_name: str | None = None


class LoginIn(BaseModel):
    email: str
    password: str


class TokenOut(BaseModel):
    access_token: str
    token_type: str = "bearer"


class MeOut(BaseModel):
    id: int
    email: str
    full_name: str | None = None
    role: str
    is_admin: bool
    organization_id: int
    credits: int | None = None
    credits_used: int = 0
    credits_remaining: int | None = None
    apps: list[str] = []                  # programmi che può aprire: origin, total, campo, smart


class UsageOut(BaseModel):
    scope: Literal["org", "user"]
    requests_used: int
    requests_limit: int | None = None
    requests_remaining: int | None = None
    pct_used: float = 0.0


class AdminUserOut(BaseModel):
    id: int
    email: str
    full_name: str | None = None
    role: str
    is_active: bool
    credits: int | None = None
    credits_used: int = 0
    credits_remaining: int | None = None
    created_at: dt.datetime | None = None
    workspace: str | None = None          # nome dello spazio separato (demo), se l'utente non è nell'organizzazione
    pending: bool = False                 # invitato, non ha ancora scelto la password
    invite_url: str | None = None         # solo alla creazione o a un nuovo invito
    apps: list[str] = []
    smart_known: bool = True              # False: Argus Smart non ha risposto, lo stato è l'ultimo noto


class AdminUserCreate(BaseModel):
    email: str
    password: str | None = None           # vuota = invito: l'utente sceglie la password dal link
    full_name: str | None = None
    credits: int | None = None
    separate: bool = False                # spazio separato: non vede clienti e progetti dell'organizzazione
    apps: list[Literal["origin", "total", "campo", "smart"]] | None = None   # None = Origin, Total e Campo


class AdminUserPatch(BaseModel):
    separate: bool | None = None   # True: sposta l'utente in uno spazio separato (demo)
    join: bool | None = None       # True: riporta l'utente di uno spazio separato nello spazio principale
    credits: int | None = None
    reset_used: bool | None = None
    is_active: bool | None = None
    password: str | None = None
    full_name: str | None = None
    apps: list[Literal["origin", "total", "campo", "smart"]] | None = None
    role: str | None = None       # "member" (modifica) | "viewer" (sola lettura)
