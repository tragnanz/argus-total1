"use client";
import { drawPivotStruct, plainSpans, PIVOT_GREEN, PIVOT_DARK, type PivotStruct } from "@/lib/pivotStruct";
import { WATER_COL } from "@/lib/water";
import { useEffect, useRef, type MutableRefObject } from "react";
import L from "leaflet";
import { esriMaxNative } from "@/lib/esri";
import { useI18n } from "@/lib/i18n";
import "@geoman-io/leaflet-geoman-free";
import type { Polygon, GeoJSONFC } from "@/lib/api";

export type OverlayKey = "index" | "dem" | "suitability" | "soil" | "zones" | "soilmap";
export type FieldStyle = { color?: string; fillColor?: string; fillOpacity?: number; weight?: number };
export type FieldGeom = { id: number; name: string; geom: Polygon; style?: FieldStyle; level?: "area" | "campo" };
// Modello pivot interattivo (gerarchia gruppo → singolo)
export type PivotItem = { lat: number; lng: number; r: number; conn?: string; field?: number; unconn?: boolean; label?: string;
  q?: number; p?: number;     // portata (l/s) e pressione (bar) richieste dal pivot
  deg?: number;               // gradi irrigati (assente o 360 = cerchio intero)
  az?: number;                // inizio del settore, azimut da nord in senso orario
  gun?: number;               // gittata dell'irrigatore finale (m); assente o 0 = senza
  phase?: number;             // fase di realizzazione (1, 2, …)
  phaseColor?: boolean;       // colora per fase sulla mappa
  struct?: { spans: number[]; over: number; txt?: string[]; overTxt?: string };   // campate e sbraccio da disegnare
  solar?: boolean;            // pivot alimentato da pannelli solari vicino al centro
  solarPolys?: [number, number][][];    // moduli FV da disegnare ([lat, lng] per modulo)
  solarTaraR?: number;                  // raggio (m) del cerchio di tara non irriguo attorno al perno
  solarTag?: { lat: number; lng: number; text: string } };   // etichetta del campo FV, visibile a ogni zoom
// Settore (o cerchio) come anello [lat, lng] per Leaflet.
function sectorLatLngs(lat: number, lng: number, r: number, deg = 360, az = 0): [number, number][] {
  const dLat = r / 111320, dLng = r / (111320 * Math.cos((lat * Math.PI) / 180) || 1e-9);
  const full = deg >= 359.5, steps = Math.max(8, Math.round((full ? 360 : deg) / 4));
  const out: [number, number][] = full ? [] : [[lat, lng]];
  for (let i = 0; i <= steps; i++) {
    const a = ((az + ((full ? 360 : deg) * i) / steps) * Math.PI) / 180;
    out.push([lat + dLat * Math.cos(a), lng + dLng * Math.sin(a)]);
  }
  return out;
}
export type PivotModel = { pivots: PivotItem[]; lines: { kind: string; coords: number[][]; dn?: number[]; qs?: number[]; tip?: string }[] };
// fid = campo del gruppo selezionato (assente: tutti i pivot); members = indici evidenziati sulla mappa
export type PivotSel = { mode: "none" | "group" | "single"; idx: number; fid?: number; hit?: number; members?: Set<number> };
// Stato dello strumento «cerchi»: cerchi fissati (n, ettari totali) e cerchio in corso (r, ha).
export type CircleInfo = { n: number; totHa: number; r: number | null; ha: number | null };
export type PivotCbs = {
  onClick: (idx: number) => void;
  onMove: (idx: number, lat: number, lng: number) => void;
  onResize?: (idx: number, r: number) => void;  // maniglie sul bordo del pivot selezionato
  onSector?: (idx: number, az: number, deg: number) => void;   // maniglie dei lati del settore
  onGun?: (idx: number, gun: number) => void;                  // maniglia della gittata dell'irrigatore finale (0 = tolto)
  onBackground: () => void;
  onLineClick?: (idx: number) => void;   // clic su una tubazione (per modificarla)
  onCanalClick?: (idx: number) => void;  // clic su un canale (scheda del componente)
  onTapClick?: (lng: number, lat: number) => void;   // clic su una presa (stazione di pompaggio sul corso)
  onTapMove?: (lng0: number, lat0: number, lng: number, lat: number) => void;   // presa trascinata
  tapTip?: (lng: number, lat: number) => string;     // descrizione della presa nel tooltip
};
// colori dei corsi d'acqua per tipo
// colori per tipo: fiumi blu, canali verdi, dreni viola (lib/water.ts)
// stessa geometria (a meno di arrotondamenti): serve a sapere se l'utente ha spostato i vertici
function sameCoords(a: number[][], b: number[][]): boolean {
  if (!Array.isArray(a) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i][0] - b[i][0]) > 1e-7 || Math.abs(a[i][1] - b[i][1]) > 1e-7) return false;
  return true;
}
export type MapHandle = {
  draw: () => void;
  setFields: (fields: FieldGeom[], activeId: number | null, hidden?: number[]) => void;
  setLayerVisible: (key: "fields" | "macro" | "canal" | "layout" | "water" | "strade", on: boolean) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  // sel: "on" evidenziato (tipo o tratto selezionato), "dim" attenuato, "single" il tratto scelto.
  // onPick(idx): clic su un corso; onClear: clic sulla mappa fuori dai corsi
  showWater: (items: { geom: { type: string; coordinates: any }; kind: string; label?: string; width_m?: number; dash?: boolean; idx?: number; sel?: "on" | "dim" | "single" }[],
    cbs?: { onPick?: (idx: number) => void; onClear?: () => void }) => void;
  clearWater: () => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  previewWater: (items: { geom: { type: string; coordinates: any }; kind: string; props?: any; label?: string }[]) => void;
  waterDraw: (kind: "river" | "canal" | "basin") => void;
  waterRemoveMode: (on: boolean) => void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  confirmWater: () => { kind: string; geom: { type: string; coordinates: any }; props?: any; edited?: boolean }[];
  cancelWater: () => void;
  // modifica di UN corso d'acqua confermato: punti trascinabili; modo «add» = clic sulla linea per
  // inserire un punto, clic altrove per prolungare dall'estremo più vicino; «del» = clic su un punto per
  // toglierlo (doppio clic o tasto destro lo tolgono in ogni modo). snapLines: gli altri corsi, a cui
  // i punti si agganciano (così si collegano). null = fine modifica
  editWater: (coords: number[][] | null, opts?: { color?: string; snapLines?: number[][][]; onChange?: (c: number[][]) => void }) => void;
  waterEditMode: (m: "move" | "add" | "del") => void;
  // tipi di corso nascosti nell'anteprima (river, canal, drain, drainage, basin, wetland): si guarda il satellite sotto
  waterPreviewHide: (kinds: string[]) => void;
  // termitai (terraforming): punti marroni; mode «add» = clic sulla mappa per aggiungerne, «del» = clic su un termitaio per toglierlo
  showGround: (imgs: { url: string; bounds: [[number, number], [number, number]] }[] | null) => void;
  showMounds: (list: { lon: number; lat: number; d: number; man?: boolean; keep?: boolean; inPivot?: boolean }[] | null, opts?: { mode?: "" | "add" | "del"; onAdd?: (lon: number, lat: number) => void; onRemove?: (i: number) => void; tip?: (i: number) => string }) => void;
  // metri per pixel al centro della vista (tolleranza dei clic)
  mPerPx: () => number;
  clearAll: () => void;
  fitAll: () => void;
  fitCoords: (coords: number[][]) => void;
  flyTo: (lat: number, lon: number, zoom?: number) => void;
  showOverlay: (key: OverlayKey, url: string, bounds: [[number, number], [number, number]]) => void;
  clearOverlay: (key: OverlayKey) => void;
  showLayouts: (items: { id: number; fc: GeoJSONFC }[], opts?: { measures?: boolean }) => void;
  clearLayout: () => void;
  setExcluded: (fcs: GeoJSONFC[]) => void;
  lastMouse?: () => number[] | null;   // ultima posizione del mouse sulla mappa (lon, lat)
  showPivots: (model: PivotModel, sel: PivotSel, cbs: PivotCbs, pipeSel?: PivotSel, waterLines?: number[][][]) => void;
  // jointN: solo le prime jointN linee di snapLines (acqua) creano i giunti automatici agli incroci;
  // le altre (es. altre tubazioni) servono solo all'aggancio, così un incrocio fra tubi non diventa un nodo
  editPipe: (coords: number[][], cb: (coords: number[][]) => void, snap?: number[][], snapLines?: number[][][],
    labels?: { pivot: string; canal: string; free: string }, jointN?: number, depth?: number) => void;
  endPipeEdit: () => void;
  clearPivots: () => void;
  showDrops?: (pts: { ll: number[]; label: string }[]) => void;      // salti di quota dei canali
  // rete elettrica: punti di consegna (AT/MT/BT), cabine, linee MT e BT; ingressi delle strade sul confine
  showPower?: (d: { pts: { ll: number[]; level: string; label: string; onRemove?: () => void }[]; cabins: { ll: number[]; label: string }[];
    mt: number[][][]; lv: number[][][]; gates: { ll: number[]; onRemove?: () => void }[] } | null) => void;
  showRoads: (roads: { coords: number[][]; width_m?: number; kind?: string }[], onRemove?: (i: number) => void) => void;
  drawRoadManual: (cb: (coords: number[][]) => void) => void;
  clearRoads: () => void;
  // idrologia: contorno del bacino a monte della presa e fossi di scolo dei campi ([lng, lat])
  setHydro: (d: { basin?: number[][] | null; basinLabel?: string; ditches?: { ring: number[][]; outlet?: number[] | null; label?: string }[];
    river?: { pt?: number[] | null; label?: string; stations?: { pt: number[]; path?: number[][]; label: string }[] } | null }) => void;
  showMacroareas: (items: { geom: Polygon; label: string }[]) => void;
  clearMacroareas: () => void;
  showCanals: (canals: { coords: number[][]; start: number[]; end: number[]; width_m?: number }[], startLabel: string, endLabel: string, fit?: boolean) => void;
  showPending: (start: number[] | null, end: number[] | null, startLabel: string, endLabel: string) => void;
  clearCanal: () => void;
  showContours: (fc: GeoJSONFC) => void;
  clearContours: () => void;
  showReachable: (polys: { type: "Polygon"; coordinates: number[][][] }[], label: string) => void;
  clearReachable: () => void;
  locate: () => void;
  // Commenti: scelta di un punto con un clic (Esc annulla) e segnaposto numerati.
  pickPoint: (cb: ((lat: number, lng: number) => void) | null) => void;
  setCommentPins: (pins: { lat: number; lng: number; n: number; text: string; done?: boolean }[]) => void;
  // Punti di campionamento del suolo (trascinabili): etichetta, colore della zona, analisi già inserita.
  // Mappa informativa del link per il cliente: oggetti con la loro scheda (popup al clic) e carte in sovrapposizione
  setInfoLayer: (pack: { features: { geometry: any; properties: { layer: string; title: string; rows?: [string, string][]; color?: string; kind?: string; r?: number } }[];
    overlays: { layer: string; image: string; bounds: [[number, number], [number, number]] }[] } | null, visible: Record<string, boolean>, tr: (s: string) => string,
    onComment?: (o: { layer: string; title: string; lat: number; lng: number }) => void) => void;
  showSamples: (pts: { lat: number; lng: number; label: string; color: string; done?: boolean; tip?: string }[] | null, onMove?: (i: number, lat: number, lng: number) => void) => void;
  // Fonte d'acqua e schema d'impianto (presa, adduttrice, vasca): solo disegno.
  setSourceScheme: (d: { src: number[] | null; line?: number[][] | null; lineKind?: "pipe" | "canal"; branches?: { coords: number[][]; kind: "pipe" | "canal"; label?: string }[];
    reservoir?: { center: number[]; r: number } | null; points?: { pt: number[]; label: string; tip?: string }[]; labels?: { src: string; res: string; line: string };
    onPick?: () => void; picked?: boolean } | null) => void;
  setDesign: (d: { polys: { ring: number[][]; color: string; label?: string; dashed?: boolean }[];
    // parts: più tratti in un'unica linea (es. i filari di un vigneto); opacity: trasparenza del tratto
    lines: { coords: number[][]; parts?: number[][][]; color: string; dashed?: boolean; weight?: number; opacity?: number }[] } | null) => void;
  startMeasure: (cb: (text: string) => void) => void;
  stopMeasure: () => void;
  // Cerchi dal centro: simulazione rapida di pivot (non crea macchine, solo misura).
  startCircles: (cb: (info: CircleInfo) => void) => void;
  stopCircles: () => void;
  clearCircles: () => void;
  startElevation: (cb: (coords: number[][]) => void) => void;
  stopElevation: () => void;
  setElevationLabels: (labels: string[]) => void;
  setUnits: (imperial: boolean) => void;
  editCanal: (coords: number[][], start: number[], end: number[], waypoints: number[][],
    cb: (start: number[], end: number[], waypoints: number[][]) => void) => void;
  endCanalEdit: () => void;
  drawCanalManual: (cb: (coords: number[][]) => void) => void;
  drawPipeManual: (cb: (coords: number[][]) => void, snap?: number[][], snapLines?: number[][][]) => void;
  // disegno generico: un poligono o una linea, restituiti alla callback (aree escluse, tagli dei campi)
  drawShape: (kind: "Polygon" | "Line", cb: (coords: number[][]) => void) => void;
  // aree escluse dei campi (tratteggio rosso, non cliccabili)
  setExclusions: (polys: { ring: number[][]; label?: string; dam?: number; sel?: boolean }[], onDam?: (id: number) => void) => void;
  // punti e note sulla mappa: segnaposto trascinabili con titolo e testo
  // blocchi del frutteto del campo attivo: si cliccano per selezionarne uno, che mostra larghezza e lunghezza
  setBlocks?: (blocks: { key: string; ring: number[][]; wAt: number[]; lAt: number[]; c: number[]; wTxt: string; lTxt: string; label: string }[], sel: string | null, onClick: (key: string) => void) => void;
  // segnaposto della ricerca per coordinate o indirizzo (null = togli)
  setGhosts: (gs: { name: string; geom: { coordinates: number[][][] } }[]) => void;   // confini degli altri campi, solo da vedere
  setSearchPin: (pin: { lat: number; lng: number; label: string } | null) => void;
  fitBox: (b: [[number, number], [number, number]]) => void;
  // edifici del centro aziendale: clic = seleziona, il pallino al centro si trascina
  setBuildings: (items: { id: string; ring: number[][]; lat: number; lng: number; label: string; color: string; sel?: boolean }[], cbs?: { onMove?: (id: string, lat: number, lng: number) => void; onClick?: (id: string) => void }, groupLabel?: string) => void;
  setNotes: (notes: { id: number; lat: number; lng: number; title: string; note: string; color: string; ring?: number[][]; holes?: number[][][]; ha?: number; path?: number[][] }[],
    cbs?: { onMove?: (id: number, lat: number, lng: number) => void; onClick?: (id: number) => void }, draft?: { sel: number[]; rings: number[][][]; lines: number[][][] } | null) => void;
  // siti consigliati per dighe: invaso (azzurro), asse della diga (rosso) e impluvi (tratteggio)
  setDams: (sites: { id: number; axis: number[][]; lake: number[][]; label: string; spill?: { line: number[][]; tip: string } }[], streams: number[][][], sel: number | null,
    onClick?: (id: number) => void) => void;
  // link del cliente: toccando il terreno o un oggetto, link per guidare fino al punto (Google Maps, Mappe di Apple)
  enableNav: () => void;
  // link del cliente: pulsante per scegliere la mappa di base e le etichette dei luoghi
  addLayerSwitch: () => void;
  // selezione trascinando: rettangolo, quadrato o mano libera tratteggiati; un clic senza trascinare dà onTap (raggio in gradi di 16 px)
  marquee: (kind: "rect" | "square" | "free" | null, onShape?: (ring: number[][], remove: boolean) => void, onTap?: (lon: number, lat: number, tol: number) => void) => void;
  drawUndo: () => void;      // rimuove l'ultimo punto tracciato
  drawFinish: () => void;    // chiude/conclude il tracciato in corso
  drawCancel: () => void;    // annulla e chiude la modalità disegno
  armPick: (cb: (lon: number, lat: number) => void) => void;
  disarmPick: () => void;
  getCenter: () => [number, number] | null;                  // centro vista [lng, lat]
  setBasemap: (kind: "sat" | "street" | "topo") => void;   // mappa di base
  setMapLabels: (on: boolean) => void;                      // etichette (confini e nomi)
  getMap: () => L.Map | null;                               // mappa Leaflet (per il pannello Drenaggio)
};

const ESRI =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
// Mappe di base alternative + strato di sole etichette (confini e nomi) da
// sovrapporre al satellite, che di suo non ne ha.
const BASEMAPS: Record<string, { url: string; attr: string; max: number }> = {
  sat: { url: ESRI, attr: "Imagery © Esri, Maxar, Earthstar", max: 20 },
  street: { url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", attr: "© OpenStreetMap", max: 19 },
  topo: { url: "https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", attr: "© OpenTopoMap, © OpenStreetMap", max: 17 },
};
// Esri non ha immagini allo stesso dettaglio ovunque (es. Mauritania fino allo zoom 17): oltre il suo
// livello risponde con la piastrella «Map data not yet available». Si chiede al servizio tilemap fin dove
// arrivano le immagini attorno al centro della mappa e oltre si ingrandisce l'ultima disponibile.
const LABELS_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";
// Campo attivo (in modifica): azzurro pieno. Campi inattivi: verde tratteggiato.
const ACTIVE_STYLE = { color: "#20aae2", weight: 3, fillColor: "#20aae2", fillOpacity: 0.15 };
const IDLE_STYLE = { color: "#03a047", weight: 3, fillColor: "#038037", fillOpacity: 0.14, dashArray: "6,4" };
// Stili predefiniti per LIVELLO della piramide: AREA (utente, ambra tratteggiata,
// è il contenitore) vs CAMPO (generato dal sistema, verde pieno, è l'operativo).
const AREA_STYLE = { color: "#e8973d", weight: 3, fillColor: "#e8973d", fillOpacity: 0.08, dashArray: "6,5" };
const CAMPO_STYLE = { color: "#03a047", weight: 3, fillColor: "#038037", fillOpacity: 0.16 };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function resolveFieldStyle(f: FieldGeom): any {
  const base = f.level === "campo" ? CAMPO_STYLE : AREA_STYLE;
  return { ...base, ...(f.style || {}) };
}
const PHASE = ["#038037", "#20aae2", "#87bf59", "#f0b429", "#b23b1e", "#6b21a8"];

const toLatLng = (ring: number[][]) => ring.map((p) => [p[1], p[0]] as [number, number]);
// Rettangoli (per-segmento) che rappresentano lo SPESSORE reale di una polilinea
// [lon,lat] larga width_m: la banda scala con lo zoom come ogni poligono.
function _bandRects(coords: number[][], widthM: number): [number, number][][] {
  const rects: [number, number][][] = [];
  if (!(widthM > 0) || coords.length < 2) return rects;
  const hw = widthM / 2;
  for (let i = 1; i < coords.length; i++) {
    const [lo0, la0] = coords[i - 1], [lo1, la1] = coords[i];
    const latm = (la0 + la1) / 2;
    const mLat = 111320, mLng = 111320 * Math.cos((latm * Math.PI) / 180) || 1e-9;
    const vx = (lo1 - lo0) * mLng, vy = (la1 - la0) * mLat;
    const L2 = Math.hypot(vx, vy) || 1e-9;
    const px = -vy / L2, py = vx / L2;                 // perpendicolare (metri)
    const oLng = (px * hw) / mLng, oLat = (py * hw) / mLat;
    rects.push([
      [la0 + oLat, lo0 + oLng], [la1 + oLat, lo1 + oLng],
      [la1 - oLat, lo1 - oLng], [la0 - oLat, lo0 - oLng],
    ]);
  }
  return rects;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function layerToPolygon(layer: any): Polygon | null {
  const gj = layer.toGeoJSON();
  const g = gj?.geometry;
  if (g?.type === "Polygon") return g as Polygon;
  if (g?.type === "MultiPolygon") return { type: "Polygon", coordinates: g.coordinates[0] };
  return null;
}

type Props = {
  onCreate?: (geom: Polygon) => void;
  onEditActive?: (geom: Polygon) => void;
  onSelect?: (id: number) => void;
  onCanalProfile?: (index: number) => void;
  onDrawChange?: (active: boolean) => void;   // disegno geoman avviato/terminato → mostra il pannellino
  apiRef?: MutableRefObject<MapHandle | null>;
};

// Maniglia "+" a metà di un tratto (aggiunge un punto al tracciato)
const midIcon = () => L.divIcon({ className: "", iconSize: [14, 14], iconAnchor: [7, 7],
  html: '<div style="width:14px;height:14px;border-radius:50%;background:rgba(255,255,255,.85);border:1.5px solid #0d3b26;color:#0d3b26;font:700 12px/11px Inter,system-ui,sans-serif;text-align:center;cursor:copy">+</div>' });

export default function MapCanvas({ onCreate, onEditActive, onSelect, onCanalProfile, onDrawChange, apiRef }: Props) {
  // Testi della mappa (tooltip, popup, suggerimenti di disegno) nella lingua scelta.
  const { t, lang } = useI18n();
  const geoWatchRef = useRef<number | null>(null);
  const locToggleRef = useRef<(() => void) | null>(null);
  const navInitRef = useRef(false);
  const laySwRef = useRef(false);
  const tRef = useRef(t);
  tRef.current = t;
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const editLayerRef = useRef<any>(null);           // campo attivo (modificabile)
  const fieldsGroupRef = useRef<L.LayerGroup | null>(null); // campi inattivi
  const overlaysRef = useRef<Record<OverlayKey, L.ImageOverlay | null>>(
    { index: null, dem: null, suitability: null, soil: null, zones: null, soilmap: null });
  const layoutRef = useRef<L.LayerGroup | null>(null);
  const pickRef = useRef<((lat: number, lng: number) => void) | null>(null);
  const commentsRef = useRef<L.LayerGroup | null>(null);
  const samplesRef = useRef<L.LayerGroup | null>(null);
  const infoRef = useRef<L.LayerGroup | null>(null);
  const sourceRef = useRef<L.LayerGroup | null>(null);
  const designRef = useRef<L.LayerGroup | null>(null);   // lineari, rotoloni, goccia
  // Etichette dei pivot (superficie · portata): visibili solo se il cerchio a
  // schermo è abbastanza grande da contenerle, altrimenti si sovrappongono.
  const pvLabelsRef = useRef<{ tt: L.Tooltip; r: number; lat: number }[]>([]);
  // stesse regole per le etichette delle misure (link di sola lettura)
  const measureLabelsRef = useRef<{ tt: L.Tooltip; r: number; lat: number }[]>([]);
  // braccio, campate e tracce delle torri: un gruppo per pivot, ridisegnato a ogni zoom
  const structsRef = useRef<{ g: L.LayerGroup; p: PivotStruct }[]>([]);
  const viewStructsRef = useRef<{ g: L.LayerGroup; p: PivotStruct }[]>([]);
  const drawStructs = (list: { g: L.LayerGroup; p: PivotStruct }[]) => {
    const map = mapRef.current; if (!map) return;
    for (const it of list) drawPivotStruct(L, map, it.g, it.p, list.length > 150);
  };
  const updatePvLabels = () => {
    const map = mapRef.current; if (!map) return;
    const z = map.getZoom();
    for (const it of [...pvLabelsRef.current, ...measureLabelsRef.current]) {
      const mpp = (156543.03392 * Math.cos((it.lat * Math.PI) / 180)) / Math.pow(2, z);
      const el = it.tt.getElement();
      if (el) el.style.display = it.r / mpp >= 30 ? "" : "none";
    }
  };
  // Zone escluse dal layout (pendenza oltre il massimo): tratteggio rosso su un
  // renderer SVG proprio, che ospita il <pattern> del tratteggio.
  const exclRef = useRef<L.LayerGroup | null>(null);
  const exclRendererRef = useRef<L.SVG | null>(null);
  const pivotsRef = useRef<L.LayerGroup | null>(null);
  const pivotBgRef = useRef<(() => void) | null>(null);
  const macroRef = useRef<L.LayerGroup | null>(null);
  const canalRef = useRef<L.LayerGroup | null>(null);
  const pendingRef = useRef<L.LayerGroup | null>(null);
  const contourRef = useRef<L.LayerGroup | null>(null);
  const reachRef = useRef<L.LayerGroup | null>(null);
  const canalEditRef = useRef<L.LayerGroup | null>(null);
  const waterRef = useRef<L.LayerGroup | null>(null);
  const waterClearRef = useRef<(() => void) | null>(null);
  const waterPreviewRef = useRef<L.FeatureGroup | null>(null);
  const drawModeRef = useRef<"river" | "canal" | "basin" | "canal-manual" | "road-manual" | "pipe-manual" | "shape" | null>(null);
  const roadsRef = useRef<L.LayerGroup | null>(null);
  const dropsRef = useRef<L.LayerGroup | null>(null);
  const powerRef = useRef<L.LayerGroup | null>(null);
  const hydroRef = useRef<L.LayerGroup | null>(null);
  const roadManualCbRef = useRef<((coords: number[][]) => void) | null>(null);
  const waterRemoveRef = useRef(false);
  const waterEditRef = useRef<L.LayerGroup | null>(null);
  const previewHideRef = useRef<Set<string>>(new Set());
  const moundRef = useRef<L.LayerGroup | null>(null);
  const groundRef = useRef<L.LayerGroup | null>(null);
  const moundAddRef = useRef<((lon: number, lat: number) => void) | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function _applyPreviewHide() {
    const g = waterPreviewRef.current; if (!g) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    g.eachLayer((ly: any) => {
      const hide = previewHideRef.current.has(ly._wcKind);
      const el = ly.getElement?.() as HTMLElement | undefined;
      if (el) { el.style.display = hide ? "none" : ""; }
      if (hide) { try { ly.pm?.disable(); } catch { /* */ } }
    });
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const weRef = useRef<{ pts: number[][]; mode: "move" | "add" | "del"; opts: any; render: () => void } | null>(null);
  const canalManualCbRef = useRef<((coords: number[][]) => void) | null>(null);
  const shapeCbRef = useRef<((coords: number[][]) => void) | null>(null);
  const userExclRef = useRef<L.LayerGroup | null>(null);
  const notesRef = useRef<L.LayerGroup | null>(null);
  const buildRef = useRef<L.LayerGroup | null>(null);
  const buildZoom = useRef<(() => void) | null>(null);
  const searchPinRef = useRef<L.LayerGroup | null>(null);
  const ghostsRef = useRef<L.LayerGroup | null>(null);
  const blocksRef = useRef<L.LayerGroup | null>(null);
  const damsRef = useRef<L.LayerGroup | null>(null);
  const pipeManualCbRef = useRef<((coords: number[][]) => void) | null>(null);
  const pipeSnapRef = useRef<{ pts: number[][]; lines: number[][][] }>({ pts: [], lines: [] });
  const pickCbRef = useRef<((lon: number, lat: number) => void) | null>(null);
  const measureRef = useRef<L.LayerGroup | null>(null);
  const measuringRef = useRef(false);
  const mptsRef = useRef<L.LatLng[]>([]);
  const mcbRef = useRef<((text: string) => void) | null>(null);
  const circlesRef = useRef<L.LayerGroup | null>(null);
  const circlingRef = useRef(false);
  const lastMouseRef = useRef<number[] | null>(null);
  const ccenterRef = useRef<L.LatLng | null>(null);
  const chovRef = useRef<L.LatLng | null>(null);
  const cdoneRef = useRef<{ c: L.LatLng; r: number }[]>([]);
  const ccbRef = useRef<((info: CircleInfo) => void) | null>(null);
  const elevRef = useRef<L.LayerGroup | null>(null);
  const elevingRef = useRef(false);
  const eptsRef = useRef<L.LatLng[]>([]);
  const ecbRef = useRef<((coords: number[][]) => void) | null>(null);
  const elabelsRef = useRef<string[]>([]);
  const imperialRef = useRef(false);

  // un comando della mappa in corso (scelta di un punto, misura, cerchi, profilo, disegno)
  const marqueeOffRef = useRef<(() => void) | null>(null);   // spegne la selezione trascinando
  function _mapBusy(): boolean {
    return !!(pickRef.current || pickCbRef.current || measuringRef.current || circlingRef.current || elevingRef.current || drawModeRef.current);
  }
  // ---- modifica di un corso d'acqua confermato ----
  // proiezione in pixel di p sul segmento a-b: [distanza, t, punto]
  function _projPx(p: L.Point, a: L.Point, b: L.Point): [number, number, L.Point] {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1e-9;
    const tt = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    const q = L.point(a.x + dx * tt, a.y + dy * tt);
    return [Math.hypot(q.x - p.x, q.y - p.y), tt, q];
  }
  // aggancio agli altri corsi d'acqua (entro 14 px): restituisce [lon, lat]
  function _waterSnap(ll: L.LatLng): number[] {
    const map = mapRef.current, we = weRef.current;
    if (!map || !we) return [ll.lng, ll.lat];
    const here = map.latLngToContainerPoint(ll);
    const view = map.getBounds().pad(0.2);
    let best: number[] = [ll.lng, ll.lat], bd = 14;
    for (const ln of (we.opts?.snapLines ?? []) as number[][][]) {
      for (let i = 0; i < ln.length - 1; i++) {
        if (!view.contains([ln[i][1], ln[i][0]]) && !view.contains([ln[i + 1][1], ln[i + 1][0]])) continue;
        const a = map.latLngToContainerPoint([ln[i][1], ln[i][0]]), b = map.latLngToContainerPoint([ln[i + 1][1], ln[i + 1][0]]);
        const [d, , q] = _projPx(here, a, b);
        if (d < bd) { bd = d; const r = map.containerPointToLatLng(q); best = [r.lng, r.lat]; }
      }
    }
    return best;
  }
  function _waterEditFire() { const we = weRef.current; we?.opts?.onChange?.(we.pts.map((q) => [...q])); }
  // clic in modo «aggiungi»: sulla linea inserisce un punto, altrove prolunga dall'estremo più vicino
  function _waterEditAdd(ll: L.LatLng) {
    const map = mapRef.current, we = weRef.current;
    if (!map || !we) return;
    const here = map.latLngToContainerPoint(ll);
    const P = we.pts.map((q) => map.latLngToContainerPoint([q[1], q[0]]));
    let bi = -1, bd = 10;
    for (let i = 0; i < P.length - 1; i++) { const [d] = _projPx(here, P[i], P[i + 1]); if (d < bd) { bd = d; bi = i; } }
    if (bi >= 0) we.pts.splice(bi + 1, 0, [ll.lng, ll.lat]);
    else {
      const q = _waterSnap(ll);
      const d0 = here.distanceTo(P[0]), d1 = here.distanceTo(P[P.length - 1]);
      if (d0 < d1) we.pts.unshift(q); else we.pts.push(q);
    }
    _waterEditFire(); we.render();
  }
  function _waterEditRender() {
    const map = mapRef.current, g = waterEditRef.current, we = weRef.current;
    if (!map || !g) return;
    g.clearLayers();
    if (!we) return;
    const pts = we.pts;
    const ll = () => pts.map((p) => [p[1], p[0]] as [number, number]);
    g.addLayer(L.polyline(ll(), { color: "#ffffff", weight: 11, opacity: 0.85, interactive: false }));
    const line = L.polyline(ll(), { color: we.opts?.color ?? "#1d4ed8", weight: 5, opacity: 1, interactive: false });
    g.addLayer(line);
    // maniglie solo per i punti nella vista (un fiume lungo ne ha centinaia)
    const view = map.getBounds().pad(0.1);
    const vis: number[] = [];
    pts.forEach((p, i) => { if (i === 0 || i === pts.length - 1 || view.contains([p[1], p[0]])) vis.push(i); });
    const many = vis.length > 600;
    const dot = (end: boolean) => L.divIcon({ className: "", iconSize: end ? [16, 16] : [11, 11], iconAnchor: end ? [8, 8] : [5.5, 5.5],
      html: `<div data-we-vertex="${end ? "end" : "mid"}" style="width:${end ? 16 : 11}px;height:${end ? 16 : 11}px;border-radius:50%;background:${end ? "#f0b429" : "#ffffff"};border:2px solid ${we.opts?.color ?? "#1d4ed8"};box-shadow:0 0 0 1px rgba(0,0,0,.35);cursor:${we.mode === "del" ? "not-allowed" : "grab"}"></div>` });
    for (const i of vis) {
      const end = i === 0 || i === pts.length - 1;
      if (many && !end) continue;
      const m = L.marker([pts[i][1], pts[i][0]], { draggable: we.mode !== "del", zIndexOffset: end ? 1300 : 1200, icon: dot(end) });
      m.bindTooltip(end ? tRef.current("Estremo: trascinalo su un altro corso per collegarli") : tRef.current("Trascina per spostare; doppio clic per togliere"), { direction: "top", offset: [0, -8] });
      m.on("drag", (e) => {
        const p2 = (e.target as L.Marker).getLatLng();
        pts[i] = end ? _waterSnap(p2) : [p2.lng, p2.lat];
        line.setLatLngs(ll());
      });
      m.on("dragend", () => { _waterEditFire(); _waterEditRender(); });
      const kill = (e: L.LeafletMouseEvent) => {
        L.DomEvent.stop(e);
        if (pts.length <= 2) return;
        pts.splice(i, 1); _waterEditFire(); _waterEditRender();
      };
      m.on("dblclick", kill); m.on("contextmenu", kill);
      m.on("click", (e: L.LeafletMouseEvent) => { if (weRef.current?.mode === "del") kill(e); else L.DomEvent.stop(e); });
      g.addLayer(m);
    }
  }
  // Callback sempre aggiornate (la mappa viene creata una sola volta).
  const baseRef = useRef<L.TileLayer | null>(null);
  const baseKindRef = useRef<string>("sat");
  const fitNativeRef = useRef<(() => void) | null>(null);
  const labelsRef = useRef<L.TileLayer | null>(null);
  // Suggerimenti di Geoman durante il disegno: traduzioni dell'app per ogni lingua
  // (Geoman di suo non conosce kazako, arabo, bulgaro, afrikaans, malese, vietnamita).
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pm = (mapRef.current as any)?.pm; if (!pm?.setLang) return;
    try {
      pm.setLang(`argus-${lang}`, {
        tooltips: {
          placeMarker: t("Clicca per posizionare il punto"),
          firstVertex: t("Clicca per posizionare il primo vertice"),
          continueLine: t("Clicca per continuare a disegnare"),
          finishLine: t("Clicca sull'ultimo punto per terminare"),
          finishPoly: t("Clicca sul primo punto per chiudere"),
          finishRect: t("Clicca per terminare"),
        },
        actions: { finish: t("Fine"), cancel: t("Annulla"), removeLastVertex: t("Ultimo punto"), reset: t("Azzera"), clear: t("Svuota") },
      }, "en");
    } catch { /* traduzioni non essenziali */ }
  }, [lang, t]);
  const cbRef = useRef({ onCreate, onEditActive, onSelect, onCanalProfile, onDrawChange });
  useEffect(() => { cbRef.current = { onCreate, onEditActive, onSelect, onCanalProfile, onDrawChange }; });

  useEffect(() => {
    if (!elRef.current || mapRef.current) return;
    const map = L.map(elRef.current, { zoomControl: false, attributionControl: true, keyboard: false })
      .setView([44.6646, 10.4736], 12);
    (window as unknown as { __argusMap?: L.Map }).__argusMap = map;   // per i controlli automatici
    baseRef.current = L.tileLayer(BASEMAPS.sat.url, { maxZoom: BASEMAPS.sat.max, attribution: BASEMAPS.sat.attr }).addTo(map);
    baseKindRef.current = "sat";
    // livello massimo delle immagini Esri nella zona: oltre si ingrandisce l'ultimo disponibile
    let nativeSeq = 0;
    const fitNative = () => {
      if (baseKindRef.current !== "sat" || map.getZoom() < 15) return;
      const c = map.getCenter(), seq = ++nativeSeq;
      esriMaxNative(c.lat, c.lng).then((nz) => {
        const cur = baseRef.current; if (seq !== nativeSeq || !cur || baseKindRef.current !== "sat") return;
        const want = nz >= BASEMAPS.sat.max ? undefined : nz;
        if (cur.options.maxNativeZoom === want) return;
        const nl = L.tileLayer(BASEMAPS.sat.url, { maxZoom: BASEMAPS.sat.max, maxNativeZoom: want, attribution: BASEMAPS.sat.attr });
        nl.addTo(map); nl.bringToBack(); baseRef.current = nl;
        nl.once("load", () => { try { map.removeLayer(cur); } catch { /* */ } });
        window.setTimeout(() => { try { if (map.hasLayer(cur) && baseRef.current !== cur) map.removeLayer(cur); } catch { /* */ } }, 4000);
      });
    };
    map.on("moveend", fitNative); fitNativeRef.current = fitNative;
    L.control.zoom({ position: "bottomleft" }).addTo(map);
    // posizione GPS dell'utente: punto blu con cerchio di precisione, seguita mentre ci si muove
    {
      const meG = L.layerGroup().addTo(map);
      let dot: L.CircleMarker | null = null, acc: L.Circle | null = null, last: L.LatLng | null = null;
      const tt = (k: string, v?: Record<string, string>) => tRef.current(k, v);
      const stop = (b: HTMLElement) => {
        if (geoWatchRef.current != null) navigator.geolocation?.clearWatch(geoWatchRef.current);
        geoWatchRef.current = null; meG.clearLayers(); dot = acc = null; last = null;
        b.classList.remove("on", "wait"); b.title = tt("La mia posizione");
      };
      const Loc = L.Control.extend({
        onAdd() {
          const b = L.DomUtil.create("button", "argus-locate leaflet-bar") as HTMLButtonElement;
          b.type = "button"; b.title = tt("La mia posizione"); b.setAttribute("data-locate", "");
          b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="8"/></svg>';
          L.DomEvent.disableClickPropagation(b);
          locToggleRef.current = () => b.click();
          b.onclick = () => {
            if (geoWatchRef.current != null) {
              // già attiva: se il punto è fuori vista centra, altrimenti spegne
              if (last && !map.getBounds().contains(last)) { map.setView(last, Math.max(map.getZoom(), 16)); return; }
              stop(b); return;
            }
            if (!navigator.geolocation) { b.title = tt("Posizione non disponibile su questo dispositivo"); b.classList.add("err"); return; }
            b.classList.remove("err"); b.classList.add("wait");
            let first = true;
            geoWatchRef.current = navigator.geolocation.watchPosition((pos) => {
              const ll = L.latLng(pos.coords.latitude, pos.coords.longitude), r = Math.max(1, pos.coords.accuracy || 0);
              last = ll; b.classList.remove("wait"); b.classList.add("on");
              const lab = tt("La mia posizione (±{a} m)", { a: String(Math.round(r)) });
              b.title = lab;
              if (!dot) {
                acc = L.circle(ll, { radius: r, color: "#2563eb", weight: 1, fillColor: "#3b82f6", fillOpacity: 0.12, interactive: false, className: "argus-me-acc" }).addTo(meG);
                dot = L.circleMarker(ll, { radius: 7, color: "#fff", weight: 2.5, fillColor: "#2563eb", fillOpacity: 1, className: "argus-me" }).addTo(meG);
              } else { dot.setLatLng(ll); acc?.setLatLng(ll); acc?.setRadius(r); }
              dot.unbindTooltip().bindTooltip(`${lab}<br>${ll.lat.toFixed(6)}, ${ll.lng.toFixed(6)}`, { direction: "top", offset: [0, -8] });
              if (first) { first = false; map.setView(ll, Math.max(map.getZoom(), 16)); }
            }, (err) => {
              // un timeout o un segnale perso a posizione già trovata non spegne il tracciamento
              if (err.code !== 1 && last) return;
              if (err.code === 3) return;
              stop(b); b.classList.add("err");
              b.title = err.code === 1 ? tt("Posizione non disponibile: consenti l'accesso alla posizione nel browser") : tt("Posizione non disponibile su questo dispositivo");
              window.alert(b.title);
            }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
          };
          return b;
        },
      });
      new Loc({ position: "bottomleft" }).addTo(map);
    }
    fieldsGroupRef.current = L.layerGroup().addTo(map);
    macroRef.current = L.layerGroup().addTo(map);
    waterRef.current = L.layerGroup().addTo(map);
    waterPreviewRef.current = L.featureGroup().addTo(map);
    contourRef.current = L.layerGroup().addTo(map);
    reachRef.current = L.layerGroup().addTo(map);
    canalRef.current = L.layerGroup().addTo(map);
    canalEditRef.current = L.layerGroup().addTo(map);
    waterEditRef.current = L.layerGroup().addTo(map);
    groundRef.current = L.layerGroup().addTo(map);
    moundRef.current = L.layerGroup().addTo(map);
    pendingRef.current = L.layerGroup().addTo(map);
    // pannello sotto gli overlay (400): il tratteggio sta sotto campi e pivot e
    // non intercetta i clic
    // fascia di clic delle tubazioni sopra i cerchi dei pivot: passando su un tubo si prende il tubo, non il pivot
    const pipePane = map.createPane("argusPipeHit"); pipePane.style.zIndex = "450";
    map.createPane("argusBuild").style.zIndex = "440";   // edifici sopra campi e pivot
    const exclPane = map.createPane("argusExcluded");
    exclPane.style.zIndex = "405";   // sopra i cerchi dei pivot: una zona rossa coperta si deve vedere
    exclPane.style.pointerEvents = "none";
    exclRendererRef.current = L.svg({ padding: 0.5, pane: "argusExcluded" });
    exclRef.current = L.layerGroup().addTo(map);
    layoutRef.current = L.layerGroup().addTo(map);
    roadsRef.current = L.layerGroup().addTo(map);
    hydroRef.current = L.layerGroup().addTo(map);
    pivotsRef.current = L.layerGroup().addTo(map);
    measureRef.current = L.layerGroup().addTo(map);
    circlesRef.current = L.layerGroup().addTo(map);
    elevRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    map.on("zoomend", updatePvLabels);
    map.on("zoomend", () => { drawStructs(structsRef.current); drawStructs(viewStructsRef.current); });
    // etichette fisse (campi, aree escluse, dighe, punti…): si nascondono quelle di oggetti troppo piccoli sullo
    // schermo e quelle che si sovrappongono a un'etichetta più importante (oggetto più grande); ricalcolo a ogni zoom
    let dcl = 0;
    const declutter = () => {
      dcl = 0;
      const items: { el: HTMLElement; pri: number; small: boolean }[] = [];
      map.eachLayer((ly) => {
        const tt = (ly as L.Layer & { getTooltip?: () => L.Tooltip | undefined }).getTooltip?.();
        if (!tt || !tt.options.permanent) return;
        const el = tt.getElement(); if (!el || el.style.display === "none") return;
        let pri = 1e4, small = false;
        const b = (ly as L.Polygon).getBounds?.();
        if (b && b.isValid()) {
          const p1 = map.latLngToContainerPoint(b.getSouthWest()), p2 = map.latLngToContainerPoint(b.getNorthEast());
          const w = Math.abs(p2.x - p1.x), h = Math.abs(p2.y - p1.y);
          pri = w * h; small = w < 36 && h < 36;
        }
        if (el.classList.contains("argus-dam-label") || el.classList.contains("argus-note-label")) pri = Math.max(pri, 5e5);   // dighe e punti prima
        if (el.classList.contains("field-label")) pri = -1 + Math.min(0.99, pri / 1e9);   // nomi delle aree sotto a tutto: cedono il posto agli altri
        items.push({ el, pri, small });
      });
      items.sort((a, b) => b.pri - a.pri);
      const shown: DOMRect[] = [];
      for (const it of items) {
        it.el.style.visibility = "";
        if (it.small) { it.el.style.visibility = "hidden"; continue; }
        if (it.pri < 0) continue;   // nome di un'area: resta, ma sotto alle altre etichette (z-index più basso)
        const r = it.el.getBoundingClientRect();
        if (shown.some((q) => r.left < q.right - 2 && r.right > q.left + 2 && r.top < q.bottom - 1 && r.bottom > q.top + 1)) { it.el.style.visibility = "hidden"; continue; }
        shown.push(r);
      }
    };
    const declutterSoon = () => { if (!dcl) dcl = window.setTimeout(declutter, 60); };
    map.on("zoomend moveend layeradd", declutterSoon);
    map.on("moveend", () => { weRef.current?.render(); });
    commentsRef.current = L.layerGroup().addTo(map);
    samplesRef.current = L.layerGroup().addTo(map);
    infoRef.current = L.layerGroup().addTo(map);
    userExclRef.current = L.layerGroup().addTo(map);
    notesRef.current = L.layerGroup().addTo(map);
    buildRef.current = L.layerGroup().addTo(map);
    searchPinRef.current = L.layerGroup().addTo(map);
    blocksRef.current = L.layerGroup().addTo(map);
    damsRef.current = L.layerGroup().addTo(map);
    // mappa informativa del link: centri e nomi dei pivot solo da vicino (da lontano si sovrappongono)
    const infoZoom = () => map.getContainer().classList.toggle("argus-zlow", map.getZoom() < 15);
    map.on("zoomend", infoZoom); infoZoom();
    sourceRef.current = L.layerGroup().addTo(map);

    // Clic sulla mappa: misura (se attiva) oppure selezione punto (presa/finale).
    map.on("click", (e: L.LeafletMouseEvent) => {
      const we = weRef.current;
      if (we && we.mode === "add") { _waterEditAdd(e.latlng); return; }
      if (moundAddRef.current) { moundAddRef.current(e.latlng.lng, e.latlng.lat); return; }   // aggiunta di punti / prolungamento
      if (!we && !_mapBusy()) waterClearRef.current?.();   // clic fuori dai corsi d'acqua: selezione annullata
      if (pickRef.current) {
        const cb = pickRef.current; pickRef.current = null;
        map.getContainer().style.cursor = "";
        cb(e.latlng.lat, e.latlng.lng);
        return;
      }
      if (circlingRef.current) {
        // Primo clic: centro. Secondo clic: fissa il raggio e riparte da capo.
        if (!ccenterRef.current) { ccenterRef.current = e.latlng; chovRef.current = e.latlng; }
        else {
          const r = map.distance(ccenterRef.current, e.latlng);
          if (r >= 1) cdoneRef.current.push({ c: ccenterRef.current, r });
          ccenterRef.current = null; chovRef.current = null;
        }
        _redrawCircles();
        return;
      }
      if (measuringRef.current) { mptsRef.current.push(e.latlng); _redrawMeasure(); return; }
      if (elevingRef.current) {
        eptsRef.current.push(e.latlng);
        elabelsRef.current = [];
        _redrawElev();
        ecbRef.current?.(eptsRef.current.map((p) => [p.lng, p.lat]));
        return;
      }
      const cb = pickCbRef.current;
      if (!cb) {
        // Clic sullo sfondo: deseleziona il gruppo/pivot corrente.
        if (pivotBgRef.current) pivotBgRef.current();
        return;
      }
      pickCbRef.current = null;
      try { map.getContainer().style.cursor = ""; } catch { /* */ }
      cb(e.latlng.lng, e.latlng.lat);
    });

    // Anteprima del cerchio mentre si cerca il raggio.
    map.on("mousemove", (e: L.LeafletMouseEvent) => {
      lastMouseRef.current = [e.latlng.lng, e.latlng.lat];
      if (circlingRef.current && ccenterRef.current) { chovRef.current = e.latlng; _redrawCircles(); }
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (map as any).pm?.setGlobalOptions({
      snappable: true, snapDistance: 22, snapSegment: true, allowSelfIntersection: false,
      templineStyle: ACTIVE_STYLE, hintlineStyle: { color: "#20aae2", dashArray: "5,5" },
      pathOptions: ACTIVE_STYLE,
    });
    // Segnala alla pagina l'inizio/fine di un disegno geoman (per il pannellino).
    map.on("pm:drawstart", () => { try { cbRef.current.onDrawChange?.(true); } catch { /* */ } });
    map.on("pm:drawend", () => { try { cbRef.current.onDrawChange?.(false); } catch { /* */ } });
    // Nuovo poligono disegnato: estraggo la geometria e lascio che la pagina
    // lo aggiunga come nuovo campo (poi ridisegna via setFields).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    map.on("pm:create", (e: any) => {
      const layer = e.layer;
      const dm = drawModeRef.current;
      if (dm === "shape") {                             // disegno generico (aree escluse, tagli)
        let lls = (layer.getLatLngs?.() || []) as any[];
        if (Array.isArray(lls[0])) lls = lls[0];
        const coords = lls.map((p: any) => [p.lng, p.lat]);
        try { map.removeLayer(layer); } catch { /* */ }
        drawModeRef.current = null;
        try { (map as any).pm.disableDraw(); } catch { /* */ }
        const cb = shapeCbRef.current; shapeCbRef.current = null;
        if (coords.length >= 2) cb?.(coords);
        return;
      }
      if (dm === "canal-manual") {                     // canale tracciato a mano
        const lls = (layer.getLatLngs?.() || []) as any[];
        const coords = lls.map((p: any) => [p.lng, p.lat]);
        try { map.removeLayer(layer); } catch { /* */ }
        drawModeRef.current = null;
        try { (map as any).pm.disableDraw(); } catch { /* */ }
        const cb = canalManualCbRef.current; canalManualCbRef.current = null;
        if (coords.length >= 2) cb?.(coords);
        return;
      }
      if (dm === "pipe-manual") {                       // tubazione tracciata a mano
        const lls = (layer.getLatLngs?.() || []) as any[];
        // I punti cliccati si agganciano ai centri dei pivot e al canale, come
        // in modifica: una tubazione disegnata a mano nasce già collegata.
        const snapOne = (lng: number, lat: number): [number, number] => {
          const here = map.latLngToContainerPoint([lat, lng]);
          let best: [number, number] = [lng, lat], bd = 22, kind = 0;
          for (const q of pipeSnapRef.current.pts) {
            const c = map.latLngToContainerPoint([q[1], q[0]]);
            const d = Math.hypot(c.x - here.x, c.y - here.y);
            if (d < bd) { bd = d; best = [q[0], q[1]]; kind = 1; }
          }
          if (kind === 1) return best;
          for (const ln of pipeSnapRef.current.lines) {
            for (let i = 0; i < ln.length - 1; i++) {
              const a = map.latLngToContainerPoint([ln[i][1], ln[i][0]]);
              const b = map.latLngToContainerPoint([ln[i + 1][1], ln[i + 1][0]]);
              const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1e-9;
              let t = ((here.x - a.x) * dx + (here.y - a.y) * dy) / l2; t = Math.max(0, Math.min(1, t));
              const qx = a.x + dx * t, qy = a.y + dy * t;
              const d = Math.hypot(qx - here.x, qy - here.y);
              if (d < bd) { bd = d; const ll = map.containerPointToLatLng([qx, qy] as unknown as L.PointExpression); best = [ll.lng, ll.lat]; }
            }
          }
          return best;
        };
        const coords = lls.map((p: any) => snapOne(p.lng, p.lat));
        try { map.removeLayer(layer); } catch { /* */ }
        drawModeRef.current = null;
        try { (map as any).pm.disableDraw(); } catch { /* */ }
        const cb = pipeManualCbRef.current; pipeManualCbRef.current = null;
        if (coords.length >= 2) cb?.(coords);
        return;
      }
      if (dm === "road-manual") {                       // strada tracciata a mano
        const lls = (layer.getLatLngs?.() || []) as any[];
        const coords = lls.map((p: any) => [p.lng, p.lat]);
        try { map.removeLayer(layer); } catch { /* */ }
        drawModeRef.current = null;
        try { (map as any).pm.disableDraw(); } catch { /* */ }
        const cb = roadManualCbRef.current; roadManualCbRef.current = null;
        if (coords.length >= 2) cb?.(coords);
        return;
      }
      if (dm === "river" || dm === "canal" || dm === "basin") {   // nuovo corso d'acqua (anteprima)
        (layer as any)._wcKind = dm;
        try { layer.setStyle?.({ color: "#0369a1", weight: 3, dashArray: "4,3", fillOpacity: 0.2 }); } catch { /* */ }
        layer.on("click", () => { if (waterRemoveRef.current) waterPreviewRef.current?.removeLayer(layer); });
        waterPreviewRef.current?.addLayer(layer);
        try { (layer as any).pm?.enable({ allowSelfIntersection: false }); } catch { /* */ }
        drawModeRef.current = null;
        try { (map as any).pm.disableDraw(); } catch { /* */ }
        return;
      }
      const poly = layerToPolygon(layer);
      try { map.removeLayer(layer); } catch { /* */ }
      if (poly) cbRef.current.onCreate?.(poly);
    });

    setTimeout(() => map.invalidateSize(), 50);
    return () => { if (geoWatchRef.current != null) navigator.geolocation?.clearWatch(geoWatchRef.current); geoWatchRef.current = null; map.remove(); mapRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function bindEdit(layer: any) {
    const sync = () => cbRef.current.onEditActive?.(layerToPolygon(layer)!);
    layer.on("pm:markerdragend", sync);
    layer.on("pm:vertexadded", sync);
    layer.on("pm:vertexremoved", sync);
    layer.on("pm:edit", sync);
  }
  function clearActive() {
    const map = mapRef.current;
    if (map && editLayerRef.current) {
      try { editLayerRef.current.pm?.disable(); } catch { /* */ }
      try { map.removeLayer(editLayerRef.current); } catch { /* */ }
    }
    editLayerRef.current = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    try { (map as any)?.pm?.disableDraw(); } catch { /* */ }
  }
  // Un vertice registrato due volte di fila fa credere all'editor che il confine si incroci (bordo rosso): se ne tiene uno.
  const dedupRing = (r: number[][]) => {
    const o = r.filter((p, i) => i === 0 || Math.abs(p[0] - r[i - 1][0]) > 1e-7 || Math.abs(p[1] - r[i - 1][1]) > 1e-7);
    return o.length >= 4 ? o : r;
  };
  function placeActive(f: FieldGeom) {
    const map = mapRef.current; if (!map) return;
    // Selezionato: mantiene il colore del livello/personalizzato, con perimetro più marcato.
    const st = resolveFieldStyle(f);
    const layer = L.polygon(toLatLng(dedupRing(f.geom.coordinates[0])), { ...st, weight: (st.weight || 3) + 2, fillOpacity: Math.min(0.4, (st.fillOpacity ?? 0.14) + 0.08) }).addTo(map);
    if (f.name) layer.bindTooltip(f.name, { permanent: true, direction: "center", className: "field-label" });
    editLayerRef.current = layer;
    layer.pm?.enable({ allowSelfIntersection: false });
    bindEdit(layer);
  }
  // ---- misura distanze/aree ----
  function _fmtLen(m: number): string {
    if (imperialRef.current) {
      const ft = m * 3.28084;
      return ft >= 5280 ? `${(ft / 5280).toFixed(2)} mi` : `${Math.round(ft)} ft`;
    }
    return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;
  }
  function _fmtArea(ha: number): string {
    return imperialRef.current ? `${(ha * 2.47105).toFixed(1)} ac` : `${ha.toFixed(1)} ha`;
  }
  function _areaHa(pts: L.LatLng[]): number {
    const R = 6378137, n = pts.length;
    if (n < 3) return 0;
    let a = 0;
    for (let i = 0; i < n; i++) {
      const p1 = pts[i], p2 = pts[(i + 1) % n];
      a += ((p2.lng - p1.lng) * Math.PI / 180) *
        (2 + Math.sin(p1.lat * Math.PI / 180) + Math.sin(p2.lat * Math.PI / 180));
    }
    return Math.abs((a * R * R) / 2) / 10000;
  }
  function _redrawMeasure() {
    const map = mapRef.current, g = measureRef.current;
    if (!map || !g) return;
    g.clearLayers();
    const pts = mptsRef.current;
    if (pts.length) {
      L.polyline(pts, { color: "#f0b429", weight: 3, dashArray: "6,4" }).addTo(g);
      pts.forEach((p) => L.circleMarker(p, { radius: 4, color: "#08341c", weight: 1.5, fillColor: "#f0b429", fillOpacity: 1 }).addTo(g));
    }
    let dist = 0;
    for (let i = 1; i < pts.length; i++) dist += map.distance(pts[i - 1], pts[i]);
    let text = pts.length < 2 ? "" : _fmtLen(dist);
    if (pts.length >= 3) text += ` · ${_fmtArea(_areaHa(pts))}`;
    if (text && pts.length) {
      L.marker(pts[pts.length - 1], { opacity: 0, interactive: false })
        .bindTooltip(text, { permanent: true, direction: "top", className: "field-label" })
        .addTo(g).openTooltip();
    }
    mcbRef.current?.(text);
  }

  // ---- cerchi dal centro (simulazione pivot) ----
  function _fmtRadius(m: number): string {
    return imperialRef.current ? `${Math.round(m * 3.28084)} ft` : `${Math.round(m)} m`;
  }
  function _circleHa(r: number): number { return (Math.PI * r * r) / 10000; }
  function _redrawCircles() {
    const map = mapRef.current, g = circlesRef.current;
    if (!map || !g) return;
    g.clearLayers();
    const dot = (c: L.LatLng) =>
      L.circleMarker(c, { radius: 4, color: "#08341c", weight: 1.5, fillColor: "#20aae2", fillOpacity: 1 }).addTo(g);
    const draw = (c: L.LatLng, r: number, live: boolean) => {
      L.circle(c, {
        radius: r, color: "#20aae2", weight: 2, ...(live ? { dashArray: "6,4" } : {}),
        fillColor: "#20aae2", fillOpacity: live ? 0.08 : 0.15,
      }).addTo(g);
      if (live && chovRef.current) {
        L.polyline([c, chovRef.current], { color: "#20aae2", weight: 1.5, dashArray: "4,4" }).addTo(g);
      }
      dot(c);
      L.marker(c, { opacity: 0, interactive: false })
        .bindTooltip(`R ${_fmtRadius(r)} \u00b7 ${_fmtArea(_circleHa(r))}`,
          { permanent: true, direction: "center", className: "pivot-measure" })
        .addTo(g).openTooltip();
    };
    cdoneRef.current.forEach((x) => draw(x.c, x.r, false));
    const c = ccenterRef.current, h = chovRef.current;
    let r: number | null = null;
    if (c) {
      const d = h ? map.distance(c, h) : 0;
      if (d >= 1) { draw(c, d, true); r = d; } else dot(c);
    }
    ccbRef.current?.({
      n: cdoneRef.current.length,
      totHa: cdoneRef.current.reduce((s, x) => s + _circleHa(x.r), 0),
      r, ha: r == null ? null : _circleHa(r),
    });
  }

  function _redrawElev() {
    const g = elevRef.current; if (!g) return;
    g.clearLayers();
    const pts = eptsRef.current;
    if (pts.length >= 2) L.polyline(pts, { color: "#b23b1e", weight: 3 }).addTo(g);
    pts.forEach((p, i) => {
      L.circleMarker(p, { radius: 5, color: "#ffffff", weight: 2, fillColor: "#b23b1e", fillOpacity: 1 }).addTo(g);
      const lbl = elabelsRef.current[i];
      L.marker(p, { opacity: 0, interactive: false })
        .bindTooltip(lbl || `${i + 1}`, { permanent: true, direction: "top", className: "field-label" })
        .addTo(g).openTooltip();
    });
  }

  function allBounds(): L.LatLngBounds | null {
    let b: L.LatLngBounds | null = null;
    const add = (ly: L.Layer) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const gb = (ly as any).getBounds?.();
      if (gb && gb.isValid()) b = b ? b.extend(gb) : L.latLngBounds(gb.getSouthWest(), gb.getNorthEast());
    };
    fieldsGroupRef.current?.eachLayer(add);
    if (editLayerRef.current) add(editLayerRef.current);
    return b;
  }

  useEffect(() => {
    if (!apiRef) return;
    apiRef.current = {
      draw() {
        const map = mapRef.current; if (!map) return;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (map as any).pm.enableDraw("Polygon", { allowSelfIntersection: false });
      },
      marquee(kind, onShape, onTap) {
        const map = mapRef.current; if (!map) return;
        marqueeOffRef.current?.(); marqueeOffRef.current = null;
        if (!kind) return;
        const el = map.getContainer(), pan = map.dragging.enabled(), box = map.boxZoom.enabled(); map.dragging.disable(); map.boxZoom.disable();
        el.classList.add("argus-marquee");
        let id: number | null = null, a: L.Point | null = null, pts: L.Point[] = [], ly: L.Polygon | null = null;
        const ll = (p: L.Point) => map.containerPointToLatLng(p), ctl = (e: Event) => !!(e.target as HTMLElement | null)?.closest?.(".leaflet-control");
        const stop = (e: Event) => { if (!ctl(e)) { e.stopPropagation(); if (e.cancelable && e.type !== "touchstart") e.preventDefault(); } };
        const clear = () => { ly?.remove(); ly = null; id = null; a = null; pts = []; };
        const shape = (b: L.Point): L.Point[] => {
          if (kind === "free") return pts;
          let dx = b.x - a!.x, dy = b.y - a!.y;
          if (kind === "square") { const s = Math.max(Math.abs(dx), Math.abs(dy)); dx = (dx < 0 ? -1 : 1) * s; dy = (dy < 0 ? -1 : 1) * s; }
          return [a!, L.point(a!.x + dx, a!.y), L.point(a!.x + dx, a!.y + dy), L.point(a!.x, a!.y + dy)];
        };
        const down = (e: PointerEvent) => { if (ctl(e) || e.button !== 0) return; stop(e); if (id != null) return; id = e.pointerId; a = map.mouseEventToContainerPoint(e as unknown as MouseEvent); pts = [a]; };
        const move = (e: PointerEvent) => {
          if (e.pointerId !== id || !a) return; e.stopPropagation();
          const b = map.mouseEventToContainerPoint(e as unknown as MouseEvent); if (kind === "free" && b.distanceTo(pts[pts.length - 1]) >= 4) pts.push(b);
          if (!ly && b.distanceTo(a) < 6) return;
          const q = shape(b).map(ll); if (!ly) ly = L.polygon(q, { color: "#facc15", weight: 2.5, dashArray: "7 6", fillColor: "#facc15", fillOpacity: 0.14, interactive: false, className: "argus-marquee-shape" }).addTo(map); else ly.setLatLngs(q);
        };
        const up = (e: PointerEvent) => {
          if (e.pointerId !== id || !a) return; e.stopPropagation();
          const b = map.mouseEventToContainerPoint(e as unknown as MouseEvent), drawn = !!ly, q = shape(b), s = a; clear();
          if (!drawn) { const c = ll(s), d = ll(L.point(s.x + 16, s.y)); onTap?.(c.lng, c.lat, Math.abs(d.lng - c.lng)); return; }
          if (q.length >= 3) onShape?.(q.map((p) => { const c = ll(p); return [c.lng, c.lat]; }), e.altKey);
        };
        const early = ["mousedown", "touchstart", "click", "dblclick"];
        el.addEventListener("pointerdown", down, true); early.forEach((t) => el.addEventListener(t, stop, { capture: true, passive: false }));
        window.addEventListener("pointermove", move, true); window.addEventListener("pointerup", up, true); window.addEventListener("pointercancel", clear, true);
        marqueeOffRef.current = () => {
          clear(); el.classList.remove("argus-marquee");
          el.removeEventListener("pointerdown", down, true); early.forEach((t) => el.removeEventListener(t, stop, true));
          window.removeEventListener("pointermove", move, true); window.removeEventListener("pointerup", up, true); window.removeEventListener("pointercancel", clear, true);
          if (pan) map.dragging.enable(); if (box) map.boxZoom.enable();
        };
      },
      drawShape(kind, cb) {
        const map = mapRef.current; if (!map) return;
        drawModeRef.current = "shape"; shapeCbRef.current = cb;
        try { (map as any).pm.enableDraw(kind, { allowSelfIntersection: false }); } catch { /* */ }
      },
      setBlocks(blocks, sel, onClick) {
        const g = blocksRef.current; if (!g) return;
        g.clearLayers();
        for (const b of blocks) {
          const on = b.key === sel;
          const ly = L.polygon(toLatLng(b.ring), on
            ? { color: "#ffffff", weight: 3, fillColor: "#ffffff", fillOpacity: 0.18, className: "argus-block argus-block-sel" }
            : { color: "#ffffff", weight: 0, opacity: 0, fillColor: "#ffffff", fillOpacity: 0.01, className: "argus-block" });
          ly.on("click", (e: L.LeafletMouseEvent) => { if (_mapBusy()) return; L.DomEvent.stop(e); onClick(b.key); });
          ly.on("mouseover", () => { if (!on) ly.setStyle({ weight: 1.5, opacity: 0.8 }); });
          ly.on("mouseout", () => { if (!on) ly.setStyle({ weight: 0, opacity: 0 }); });
          g.addLayer(ly);
          if (on) {
            const tip = (at: number[], txt: string, cls: string) => g.addLayer(L.marker([at[1], at[0]], { icon: L.divIcon({ className: "", html: `<div class="argus-block-dim ${cls}">${txt}</div>`, iconSize: [0, 0] }), interactive: false, keyboard: false }));
            tip(b.wAt, b.wTxt, "argus-block-dim-w"); tip(b.lAt, b.lTxt, "argus-block-dim-l"); tip(b.c, b.label, "argus-block-dim-c");
          }
        }
      },
      setGhosts(gs) {
        ghostsRef.current?.remove(); ghostsRef.current = null;
        if (!gs.length || !mapRef.current) return;
        ghostsRef.current = L.layerGroup(gs.map((g) => L.polygon(g.geom.coordinates.map((r) => r.map((q) => [q[1], q[0]] as [number, number])), { color: "#fff", weight: 1.5, opacity: 0.75, dashArray: "4 5", fill: false, interactive: false, pmIgnore: true } as L.PolylineOptions)
          .bindTooltip(Object.assign(document.createElement("span"), { textContent: g.name }), { permanent: true, direction: "center", className: "field-label", opacity: 0.7 }))).addTo(mapRef.current);
      },
      setSearchPin(pin) {
        const g = searchPinRef.current; if (!g) return;
        g.clearLayers();
        if (!pin) return;
        const icon = L.divIcon({ className: "argus-note-icon", iconSize: [22, 30], iconAnchor: [11, 29],
          html: `<div class="argus-note-pin argus-search-pin" style="background:#dc2626"><span></span></div>` });
        const m = L.marker([pin.lat, pin.lng], { icon, keyboard: false, interactive: false, zIndexOffset: 1000 });
        const esc = (x: string) => x.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
        m.bindTooltip(esc(pin.label), { permanent: true, direction: "right", offset: [10, -16], className: "argus-note-label" });
        g.addLayer(m);
      },
      fitBox(b) { mapRef.current?.fitBounds(b, { maxZoom: 18, paddingTopLeft: [360, 80], paddingBottomRight: [420, 60] }); },
      setBuildings(items, cbs, groupLabel) {
        const g = buildRef.current, map = mapRef.current; if (!g || !map) return;
        g.clearLayers();
        // da lontano gli edifici sono puntini: un'etichetta sola, il clic li inquadra
        if (buildZoom.current) { map.off("zoomend", buildZoom.current); buildZoom.current = null; }
        if (items.length && groupLabel) {
          const all = L.latLngBounds(items.flatMap((b) => b.ring.map((c) => [c[1], c[0]] as [number, number])));
          const tag = L.marker(all.getCenter(), { keyboard: false, zIndexOffset: 1200, icon: L.divIcon({ className: "", iconSize: [0, 0], html: `<div class="argus-build-tag">${groupLabel.replace(/</g, "&lt;")}</div>` }) });
          tag.on("click", (e) => { L.DomEvent.stop(e); map.fitBounds(all.pad(0.6), { maxZoom: 18 }); });
          const upd = () => { const far = map.getZoom() < 16; if (far && !g.hasLayer(tag)) g.addLayer(tag); else if (!far && g.hasLayer(tag)) g.removeLayer(tag); };
          buildZoom.current = upd; map.on("zoomend", upd); upd();
        }
        const esc = (x: string) => x.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
        for (const b of items) {
          const ly = L.polygon(toLatLng(b.ring), { pane: "argusBuild", color: "#ffffff", weight: b.sel ? 3 : 1, fillColor: b.color, fillOpacity: b.sel ? 0.95 : 0.82, className: "argus-build" });
          if (cbs?.onClick) ly.on("click", (e: L.LeafletMouseEvent) => { if (_mapBusy() || weRef.current) return; L.DomEvent.stop(e); cbs.onClick!(b.id); });
          const lab = esc(b.label);
          ly.bindTooltip(lab, b.sel ? { permanent: true, direction: "top", className: "argus-build-label" } : { sticky: true, className: "argus-build-label" });
          g.addLayer(ly);
          if (b.sel && cbs?.onMove) {
            const m = L.marker([b.lat, b.lng], { draggable: true, keyboard: false, zIndexOffset: 1500, icon: L.divIcon({ className: "argus-build-grip", iconSize: [18, 18], iconAnchor: [9, 9] }) });
            m.on("drag", () => { const q = m.getLatLng(); ly.setLatLngs(b.ring.map((c) => [c[1] + q.lat - b.lat, c[0] + q.lng - b.lng] as [number, number])); });
            m.on("dragend", () => { const q = m.getLatLng(); cbs.onMove!(b.id, q.lat, q.lng); });
            g.addLayer(m);
          }
        }
      },
      setNotes(notes, cbs, draft) {
        const g = notesRef.current; if (!g) return;
        g.clearLayers();
        const esc = (x: string) => x.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
        // anteprima della conversione: il contorno o la linea che nascerà dai punti scelti
        for (const r of draft?.rings ?? []) g.addLayer(L.polygon(r.map((c) => [c[1], c[0]] as [number, number]), { color: "#facc15", weight: 3.5, fillColor: "#facc15", fillOpacity: 0.22, interactive: false, className: "argus-conv-shape" }));
        for (const r of draft?.lines ?? []) g.addLayer(L.polyline(r.map((c) => [c[1], c[0]] as [number, number]), { color: "#facc15", weight: 4.5, interactive: false, className: "argus-conv-shape" }));
        for (const n of notes) if (draft?.sel.includes(n.id) && !n.ring) g.addLayer(L.circleMarker([n.lat, n.lng], { radius: 9, color: "#facc15", weight: 3, fillColor: "#fff", fillOpacity: 0.9, interactive: false }));
        for (const n of notes) {
          // commento con una forma (confine rilevato in campo): poligono tratteggiato, il nome al centro
          if (n.ring) {
            const pl = L.polygon([n.ring, ...(n.holes ?? [])].map((r) => r.map((c) => [c[1], c[0]] as [number, number])), { color: n.color, weight: 2.5, dashArray: "3 6", fillColor: n.color, fillOpacity: 0.1, className: "argus-comment-shape" });
            pl.bindTooltip(`<b>${esc(n.title)}</b>${n.ha ? `<br>${n.ha.toLocaleString(document.documentElement.lang || undefined, { maximumFractionDigits: 2 })} ha` : ""}`, { permanent: true, direction: "center", className: "argus-note-label" });
            if (cbs?.onClick) pl.on("click", (e) => { if (_mapBusy()) return; L.DomEvent.stopPropagation(e); cbs.onClick!(n.id); });
            g.addLayer(pl); continue;
          }
          if (n.path && n.path.length > 1) {   // percorso posato, rilevato in campo
            const pl = L.polyline(n.path.map((c) => [c[1], c[0]] as [number, number]), { color: "#ff7a00", weight: 4, className: "argus-posed" });
            if (cbs?.onClick) pl.on("click", (e) => { if (_mapBusy()) return; L.DomEvent.stopPropagation(e); cbs.onClick!(n.id); });
            g.addLayer(pl);
          }
          const icon = L.divIcon({ className: "argus-note-icon", iconSize: [22, 30], iconAnchor: [11, 29],
            html: `<div class="argus-note-pin" style="background:${n.color}"><span></span></div>` });
          const m = L.marker([n.lat, n.lng], { icon, draggable: !!cbs?.onMove, keyboard: false, riseOnHover: true });
          const short = n.note.length > 80 ? n.note.slice(0, 78) + "…" : n.note;
          m.bindTooltip(`<b>${esc(n.title)}</b>${short ? `<br>${esc(short).replace(/\n/g, "<br>")}` : ""}`, { permanent: true, direction: "right", offset: [10, -16], className: "argus-note-label" });
          if (cbs?.onMove) m.on("dragend", () => { const ll = m.getLatLng(); cbs.onMove!(n.id, ll.lat, ll.lng); });
          if (cbs?.onClick) m.on("click", () => { if (!_mapBusy()) cbs.onClick!(n.id); });
          g.addLayer(m);
        }
      },
      setDams(sites, streams, sel, onClick) {
        const g = damsRef.current; if (!g) return;
        g.clearLayers();
        for (const ln of streams) if (ln.length > 1) g.addLayer(L.polyline(ln.map((c) => [c[1], c[0]] as [number, number]), { color: "#0891b2", weight: 1.6, opacity: 0.85, dashArray: "4 4", interactive: false, className: "argus-dam-stream" }));
        for (const d of sites) {
          const on = d.id === sel;
          const lake = L.polygon(toLatLng(d.lake), { color: "#1d4ed8", weight: on ? 3 : 1.5, fillColor: "#3b82f6", fillOpacity: on ? 0.5 : 0.32, className: "argus-dam-lake" });
          if (onClick) lake.on("click", () => onClick(d.id));
          g.addLayer(lake);
          if (d.axis.length >= 2) {
            const ax = L.polyline(d.axis.map((c) => [c[1], c[0]] as [number, number]), { color: "#b91c1c", weight: on ? 7 : 5, opacity: 0.95, lineCap: "round", className: "argus-dam-axis" });
            if (d.label) ax.bindTooltip(d.label, { permanent: true, direction: "top", offset: [0, -6], className: "argus-dam-label" });
            if (onClick) ax.on("click", () => onClick(d.id));
            g.addLayer(ax);
          } else if (d.label) lake.bindTooltip(d.label, { permanent: true, direction: "center", className: "argus-dam-label" });
          // troppo pieno: soglia (quadrato) e scolo con la freccia verso valle
          if (d.spill && d.spill.line.length > 1) {
            const ll = d.spill.line.map((c) => [c[1], c[0]] as [number, number]);
            g.addLayer(L.polyline(ll, { color: "#fff", weight: 7, opacity: 0.9, interactive: false }));
            g.addLayer(L.polyline(ll, { color: "#f59e0b", weight: 4, className: "argus-dam-spill" }).bindTooltip(d.spill.tip, { sticky: true }).on("click", () => onClick?.(d.id)));
            const a = ll[ll.length - 2], b = ll[ll.length - 1], ang = (Math.atan2((b[1] - a[1]) * Math.cos((b[0] * Math.PI) / 180), b[0] - a[0]) * 180) / Math.PI;
            g.addLayer(L.marker(b, { interactive: false, icon: L.divIcon({ className: "", iconSize: [18, 18], iconAnchor: [9, 9], html: `<svg width="18" height="18" viewBox="0 0 18 18" style="transform:rotate(${ang.toFixed(0)}deg)"><path d="M9 1 16 15 9 11 2 15Z" fill="#f59e0b" stroke="#fff" stroke-width="1.5"/></svg>` }) }));
            g.addLayer(L.marker(ll[0], { interactive: false, icon: L.divIcon({ className: "", iconSize: [14, 14], iconAnchor: [7, 7], html: '<div style="width:14px;height:14px;border-radius:3px;background:#f59e0b;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.4)"></div>' }) }));
          }
        }
      },
      setExclusions(polys, onDam) {
        const g = userExclRef.current; if (!g) return;
        g.clearLayers();
        for (const p of polys) {
          if (p.ring.length < 3) continue;
          // il corpo di una diga salvata: color terra (è un'opera, non una parte da non usare)
          const col = p.dam != null ? "#92400e" : "#dc2626";
          const ly = L.polygon(toLatLng(p.ring), { color: col, weight: p.sel ? 4 : 2, dashArray: p.dam != null ? undefined : "6 4", fillColor: p.dam != null ? "#b45309" : "#dc2626", fillOpacity: p.dam != null ? (p.sel ? 0.75 : 0.45) : 0.22, interactive: p.dam != null && !!onDam, className: p.dam != null ? "argus-excl argus-excl-dam" : "argus-excl" });
          if (p.label) ly.bindTooltip(p.label, { permanent: true, direction: "center", className: p.dam != null ? "argus-excl-label argus-dam-body-label" : "argus-excl-label" });
          // clic sul corpo: si seleziona la diga, non il campo sotto (con un disegno in corso il clic resta alla mappa)
          if (p.dam != null && onDam) ly.on("click", (e: L.LeafletMouseEvent) => { if (_mapBusy() || weRef.current) return; L.DomEvent.stop(e); onDam(p.dam!); });
          g.addLayer(ly);
        }
      },
      setFields(fields, activeId, hidden = []) {
        const map = mapRef.current, grp = fieldsGroupRef.current;
        if (!map || !grp) return;
        const hide = new Set(hidden);
        clearActive(); grp.clearLayers();
        const drawn: L.Polygon[] = [];
        for (const f of fields) {
          if (hide.has(f.id)) continue;                 // campo spento: non disegnare
          if (f.id === activeId) { placeActive(f); if (editLayerRef.current) drawn.push(editLayerRef.current as unknown as L.Polygon); continue; }
          const ly = L.polygon(toLatLng(f.geom.coordinates[0]), resolveFieldStyle(f));
          ly.on("click", () => { if (!_mapBusy()) cbRef.current.onSelect?.(f.id); });   // disegnando, il clic va al disegno
          if (f.name) ly.bindTooltip(f.name, { permanent: true, direction: "center", className: "field-label" });
          grp.addLayer(ly); drawn.push(ly);
        }
        // i campi stanno sotto a tutto (nel loro ordine): selezionarne uno non copre dighe, laghi e pivot che contiene
        if (map.hasLayer(grp)) for (const ly of drawn.reverse()) ly.bringToBack();
      },
      setLayerVisible(key, on) {
        const map = mapRef.current; if (!map) return;
        const groups: Record<string, (L.LayerGroup | null)[]> = {
          fields: [fieldsGroupRef.current],
          macro: [macroRef.current],
          canal: [canalRef.current, pendingRef.current, canalEditRef.current],
          layout: [layoutRef.current, pivotsRef.current],
          water: [waterRef.current, waterPreviewRef.current, waterEditRef.current],
          strade: [roadsRef.current],
        };
        for (const g of groups[key] || []) {
          if (!g) continue;
          if (on) { if (!map.hasLayer(g)) g.addTo(map); }
          else { if (map.hasLayer(g)) map.removeLayer(g); }
        }
        if (key === "water" && on) _applyPreviewHide();   // gli elementi SVG rinascono: il nascondi per tipo va riapplicato
      },
      clearAll() { clearActive(); fieldsGroupRef.current?.clearLayers(); pivotsRef.current?.clearLayers(); pivotBgRef.current = null; },
      fitAll() {
        const b = allBounds();
        if (b) mapRef.current?.fitBounds(b, { padding: [60, 60], maxZoom: 15 });
      },
      flyTo(lat, lon, zoom = 13) { mapRef.current?.flyTo([lat, lon], zoom, { duration: 0.8 }); },
      showOverlay(key, url, bounds) {
        const map = mapRef.current; if (!map) return;
        const prev = overlaysRef.current[key];
        if (prev) { map.removeLayer(prev); }
        const b = L.latLngBounds(bounds);
        const ov = L.imageOverlay(url, b, { opacity: 0.82, interactive: false }).addTo(map);
        overlaysRef.current[key] = ov;
        if (b.isValid()) map.fitBounds(b, { padding: [40, 40] });
      },
      clearOverlay(key) {
        const map = mapRef.current; const ov = overlaysRef.current[key];
        if (map && ov) { map.removeLayer(ov); overlaysRef.current[key] = null; }
      },
      showLayouts(items, opts) {
        const map = mapRef.current; const g = layoutRef.current;
        if (!map || !g) return;
        g.clearLayers();
        measureLabelsRef.current = [];
        const vs: { g: L.LayerGroup; p: PivotStruct }[] = [];
        const measures = !!opts?.measures;
        let lb: L.LatLngBounds | null = null;
        for (const it of items) {
          const gj = L.geoJSON(it.fc as never, {
            filter: (f) => f?.properties?.kind !== "excluded",
            style: (f) => {
              const k = f?.properties?.kind;
              if (k === "pivot") {
                const ph = Number(f?.properties?.phase ?? 1);
                const col = ph > 1 ? PHASE[(ph - 1) % PHASE.length] : PIVOT_GREEN;
                return { color: col, weight: 2, fillColor: col, fillOpacity: 0.22 };
              }
              if (k === "pipe") return { color: "#20aae2", weight: 2 };
              if (k === "header") return { color: "#b23b1e", weight: 3 };
              if (k === "canal") return { color: "#0284c7", weight: 3, dashArray: "6,4" };
              return {};
            },
            pointToLayer: (f, latlng) =>
              L.circleMarker(latlng, { radius: 4, color: "#08341c", weight: 1.5, fillColor: "#ffffff", fillOpacity: 1 }),
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            onEachFeature: measures ? (feat: any, layer: any) => {
              if (feat?.properties?.kind !== "pivot") return;
              try {
                const ring = feat.geometry?.coordinates?.[0] || [];
                const pts = ring.slice(0, -1);
                if (pts.length < 3) return;
                let sx = 0, sy = 0; for (const p of pts) { sx += p[0]; sy += p[1]; }
                const lon = sx / pts.length, lat = sy / pts.length;
                const mLat = 111320, mLng = 111320 * Math.cos((lat * Math.PI) / 180) || 1e-9;
                let sr = 0; for (const p of pts) { const dx = (p[0] - lon) * mLng, dy = (p[1] - lat) * mLat; sr += Math.hypot(dx, dy); }
                const r = Math.round(sr / pts.length);
                const ha = Math.PI * r * r / 10000;
                // raggio, superficie e portata su tre righe; visibili solo da vicino
                const q = Number(feat.properties?.q_ls ?? feat.properties?.q);
                const txt = `R ${r} m<br>${ha.toFixed(1)} ha${Number.isFinite(q) && q > 0 ? `<br>${Math.round(q)} l/s` : ""}`;
                layer.bindTooltip(txt, { permanent: true, direction: "center", className: "pivot-measure pivot-label" });
                const tt = layer.getTooltip();
                if (tt) measureLabelsRef.current.push({ tt, r, lat });
                // struttura della macchina: campate salvate col progetto, altrimenti uguali
                const pr = feat.properties ?? {}, c0 = Array.isArray(pr.center) ? pr.center : [lon, lat], R0 = Number(pr.r) || r;
                const st = pr.struct && Array.isArray(pr.struct.spans) ? pr.struct as { spans: number[]; over: number } : null;
                const n1 = (v: number) => v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
                vs.push({ g: L.layerGroup(), p: { lat: c0[1], lng: c0[0], r: R0, deg: pr.deg, az: pr.az, ...(st ? { spans: st.spans, over: st.over || 0, txt: st.spans.map(n1), overTxt: st.over > 0 ? n1(st.over) : undefined } : { spans: plainSpans(R0), over: 0 }) } });
              } catch { /* */ }
            } : undefined,
          });
          g.addLayer(gj);
          try { const gb = gj.getBounds(); if (gb.isValid()) lb = lb ? lb.extend(gb) : L.latLngBounds(gb.getSouthWest(), gb.getNorthEast()); } catch { /* */ }
        }
        if (lb && lb.isValid()) map.fitBounds(lb, { padding: [40, 40] });
        for (const x of vs) g.addLayer(x.g);
        viewStructsRef.current = vs;
        setTimeout(() => { updatePvLabels(); drawStructs(vs); }, 0);   // dopo l'inquadratura
      },
      setExcluded(fcs) {
        const map = mapRef.current; const g = exclRef.current; const rnd = exclRendererRef.current;
        if (!map || !g || !rnd) return;
        g.clearLayers();
        for (const fc of fcs) {
          g.addLayer(L.geoJSON(fc as never, {
            renderer: rnd, interactive: false, pane: "argusExcluded",
            style: () => ({ color: "#d92d20", weight: 1.2, opacity: 0.85, dashArray: "5 4", fillColor: "url(#argus-hatch-red)", fillOpacity: 1 }),
          } as L.GeoJSONOptions));
        }
        // Il contenitore SVG del renderer esiste solo dopo il primo poligono:
        // il pattern del tratteggio si aggiunge lì, una volta sola.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const svg: SVGSVGElement | undefined = (rnd as any)._container;
        if (svg && !svg.querySelector("#argus-hatch-red")) {
          const NS = "http://www.w3.org/2000/svg";
          const defs = document.createElementNS(NS, "defs");
          const pat = document.createElementNS(NS, "pattern");
          pat.setAttribute("id", "argus-hatch-red"); pat.setAttribute("patternUnits", "userSpaceOnUse");
          pat.setAttribute("width", "7"); pat.setAttribute("height", "7"); pat.setAttribute("patternTransform", "rotate(45)");
          const bg = document.createElementNS(NS, "rect");
          bg.setAttribute("width", "7"); bg.setAttribute("height", "7"); bg.setAttribute("fill", "#d92d20"); bg.setAttribute("fill-opacity", "0.14");
          const ln = document.createElementNS(NS, "line");
          ln.setAttribute("x1", "0"); ln.setAttribute("y1", "0"); ln.setAttribute("x2", "0"); ln.setAttribute("y2", "7");
          ln.setAttribute("stroke", "#d92d20"); ln.setAttribute("stroke-width", "1.8"); ln.setAttribute("stroke-opacity", "0.75");
          pat.appendChild(bg); pat.appendChild(ln); defs.appendChild(pat); svg.insertBefore(defs, svg.firstChild);
        }
      },
      clearLayout() { viewStructsRef.current = []; structsRef.current = []; layoutRef.current?.clearLayers(); pivotsRef.current?.clearLayers(); pivotBgRef.current = null; },
      lastMouse() { return lastMouseRef.current; },
      showPivots(model, sel, cbs, pipeSel, waterLines) {
        const map = mapRef.current; const g = pivotsRef.current;
        if (!map || !g) return;
        g.clearLayers();
        pivotBgRef.current = cbs.onBackground;
        // Adduzione: le TUBAZIONI sono cliccabili (si possono modificare una per
        // una); le altre linee restano di sfondo, non interattive.
        // Tubazioni: selezione a due tempi come i pivot — primo clic = gruppo
        // (tutte evidenziate), secondo clic = la singola, che entra in modifica.
        const pipeGroup = pipeSel && (pipeSel.mode === "group" || pipeSel.mode === "single");

        // ---- Chi è ALIMENTATO ----------------------------------------------
        // Una tubazione ha acqua se tocca il canale OPPURE se tocca un'altra
        // tubazione che ce l'ha: l'alimentazione si propaga lungo la rete. Il
        // calcolo è in METRI, così non dipende dallo zoom.
        const lat0 = model.pivots.length ? model.pivots[0].lat : (model.lines[0]?.coords[0]?.[1] ?? 0);
        const mLat = 111320, mLng = 111320 * Math.cos((lat0 * Math.PI) / 180) || 1e-9;
        const toM = (q: number[]): [number, number] => [q[0] * mLng, q[1] * mLat];
        const TOUCH = 15;   // metri
        const dPtSeg = (p: [number, number], a: [number, number], b: [number, number]) => {
          const vx = b[0] - a[0], vy = b[1] - a[1]; const l2 = vx * vx + vy * vy || 1e-9;
          let t = ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2; t = Math.max(0, Math.min(1, t));
          return Math.hypot(p[0] - (a[0] + vx * t), p[1] - (a[1] + vy * t));
        };
        const waterM = (waterLines ?? []).map((ln2) => ln2.map(toM));
        const tapDone = new Set<string>();      // una presa sola dove più tubazioni partono dallo stesso punto
        model.lines.forEach((ln, li) => {
          const latlngs = ln.coords.map((p) => [p[1], p[0]] as [number, number]);
          const isSinglePipe = ln.kind === "pipe" && pipeSel?.mode === "single" && pipeSel.idx === li;
          const st = ln.kind === "pipe"
            ? (isSinglePipe ? { color: "#f0b429", weight: 5, opacity: 0.95 }
              : pipeGroup ? { color: "#20aae2", weight: 4, opacity: 1 }
                : { color: "#20aae2", weight: 2 })
            : ln.kind === "header" ? { color: "#b23b1e", weight: 3 }
              : { color: "#0284c7", weight: 3, dashArray: "6,4" };
          if (ln.kind === "pipe" && cbs.onLineClick) {
            const pl = L.polyline(latlngs, { ...st, interactive: false, weight: (st.weight ?? 2) + 1 });
            g.addLayer(pl);
            // Fascia di presa INVISIBILE sopra la linea: il tubo è sottile, ma il
            // clic viene raccolto entro ~9 px per lato, così non serve centrarlo.
            const hit = L.polyline(latlngs, { color: "#000", weight: 22, opacity: 0, interactive: true, pane: "argusPipeHit" });
            hit.on("click", (e) => { if (_mapBusy()) return; L.DomEvent.stop(e); cbs.onLineClick?.(li); });   // disegnando, il clic va al disegno
            // al passaggio il tubo si ingrossa: si vede che il clic andrà a lui
            hit.on("mouseover", () => { const w = (pl.options.weight ?? 3); pl.setStyle({ weight: w + 3, color: isSinglePipe ? "#f0b429" : "#0e7fb0" }); });
            hit.on("mouseout", () => { const w = (pl.options.weight ?? 6); pl.setStyle({ weight: Math.max(2, w - 3), color: st.color }); });
            const dnMax = ln.dn && ln.dn.length ? Math.max(...ln.dn.filter((x) => x)) : 0;
            const qMax = ln.qs && ln.qs.length ? Math.max(...ln.qs.filter((x) => x)) : 0;
            hit.bindTooltip(dnMax ? `${li + 1} · DN ${dnMax}${qMax ? ` · ${qMax} l/s` : ""}` : String(li + 1),
              { direction: "top", sticky: true });
            // con i diametri calcolati lo spessore del tratto li rispecchia
            if (dnMax) pl.setStyle({ weight: Math.max(2, Math.min(9, 1 + dnMax / 90)) });
            g.addLayer(hit);
            // Simbolo della PRESA: si mette dove la tubazione TOCCA DAVVERO il
            // canale, non sul primo punto per convenzione. Se sposti l'attacco
            // su un pivot, il quadratino si sposta o sparisce di conseguenza.
            const onWater = (q: number[]) => {
              if (!waterM.length) return false;
              const a0 = toM(q);
              for (const w of waterM) for (let i = 0; i < w.length - 1; i++) if (dPtSeg(a0, w[i], w[i + 1]) < TOUCH) return true;
              return false;
            };
            // solo le estremità della tubazione che toccano l'acqua (non i pivot di passaggio vicino a un canale)
            const ends = ln.coords.length ? [ln.coords[0], ln.coords[ln.coords.length - 1]] : [];
            const taps = waterM.length ? ends.filter(onWater) : (ln.coords[0] ? [ln.coords[0]] : []);
            const size = isSinglePipe || pipeGroup ? 13 : 11;
            for (const q of taps) {
              const tk = `${q[0].toFixed(6)},${q[1].toFixed(6)}`; if (tapDone.has(tk)) continue; tapDone.add(tk);
              const mk = L.marker([q[1], q[0]], {
                interactive: !!cbs.onTapClick, draggable: !!cbs.onTapMove, zIndexOffset: 900,
                icon: L.divIcon({ className: "", iconSize: [size, size], iconAnchor: [size / 2, size / 2],
                  html: '<div data-tap style="width:' + size + 'px;height:' + size + 'px;background:#b23b1e;border:2px solid #fff;cursor:pointer;'
                    + 'box-shadow:0 0 0 1px rgba(13,59,38,.5);border-radius:2px"></div>' }),
              });
              if (cbs.onTapClick) {
                mk.on("click", (e) => { L.DomEvent.stop(e); cbs.onTapClick!(q[0], q[1]); });
                if (cbs.onTapMove) mk.on("dragend", (e) => { const ll = (e.target as L.Marker).getLatLng(); cbs.onTapMove!(q[0], q[1], ll.lng, ll.lat); });
                const tip = cbs.tapTip?.(q[0], q[1]); if (tip) mk.bindTooltip(tip, { direction: "top", offset: [0, -6] });
              }
              g.addLayer(mk);
            }
          } else {
            g.addLayer(L.polyline(latlngs, { ...st, interactive: false }));
            if (ln.kind === "canal" && cbs.onCanalClick) {
              const hit = L.polyline(latlngs, { color: "#000", weight: 16, opacity: 0, interactive: true });
              hit.on("click", (e) => { if (_mapBusy()) return; L.DomEvent.stop(e); cbs.onCanalClick?.(li); });
              hit.bindTooltip(ln.tip ?? tRef.current("Canale"), { direction: "top", sticky: true });
              g.addLayer(hit);
            }
          }
        });
        const pvLabels: { tt: L.Tooltip; r: number; lat: number }[] = [];
        const structs: { g: L.LayerGroup; p: PivotStruct }[] = [];
        model.pivots.forEach((pv, i) => {
          const isSingle = sel.mode === "single" && sel.idx === i;
          const groupSel = (sel.mode === "group" || sel.mode === "single") && (!sel.members || sel.members.has(i));
          const PH = ["#4CAF4F", "#20aae2", "#f0b429", "#a855f7", "#ef4444", "#0f766e"];
          const base = pv.phaseColor ? PH[((pv.phase ?? 1) - 1) % PH.length] : PIVOT_GREEN;
          const style = isSingle
            ? { color: "#b23b1e", weight: 3, fillColor: "#f0b429", fillOpacity: 0.40 }
            : groupSel
              ? { color: "#00d0ff", weight: 3, fillColor: base, fillOpacity: 0.30 }
              : { color: base, weight: 2, fillColor: base, fillOpacity: 0.22 };
          const deg = Math.max(1, Math.min(360, pv.deg ?? 360)), az = pv.az ?? 0;
          const c: L.Circle | L.Polygon = deg >= 359.5
            ? L.circle([pv.lat, pv.lng], { radius: pv.r, ...style })
            : L.polygon(sectorLatLngs(pv.lat, pv.lng, pv.r, deg, az), style);
          // Irrigatore finale: fascia tratteggiata oltre l'ultima torre.
          if (pv.gun && pv.gun > 0) {
            const R2 = pv.r + pv.gun;
            g.addLayer(deg >= 359.5
              ? L.circle([pv.lat, pv.lng], { radius: R2, color: base, weight: 1, dashArray: "4,4", fillColor: base, fillOpacity: 0.08, interactive: false })
              : L.polygon(sectorLatLngs(pv.lat, pv.lng, R2, deg, az), { color: base, weight: 1, dashArray: "4,4", fillColor: base, fillOpacity: 0.08, interactive: false }));
          }
          // Punto del CENTRO: è il punto da alimentare, utile come riferimento
          // per le tubazioni (e come aggancio quando si modificano).
          // Centro del pivot. In ROSSO se non è alimentato da nessuna tubazione:
          // si individua a colpo d'occhio quale va ancora collegato.
          // Pivot solare: i moduli fotovoltaici accanto al centro, come sul campo
          if (pv.solarTaraR) g.addLayer(L.circle([pv.lat, pv.lng], { radius: pv.solarTaraR, className: "solar-tara", color: "#b45309", weight: 1.2, dashArray: "4 3", fillColor: "#d9c9a3", fillOpacity: 0.55, interactive: false }));
          if (pv.solarPolys?.length) {
            for (const ring of pv.solarPolys) g.addLayer(L.polygon(ring, { className: "solar-mod", color: "#e5edf7", weight: 0.6, fillColor: "#1e3a8a", fillOpacity: 0.92, interactive: false }));
          }
          if (pv.solarTag) {
            g.addLayer(L.marker([pv.solarTag.lat, pv.solarTag.lng], { interactive: false, keyboard: false,
              icon: L.divIcon({ className: "", iconSize: [0, 0], iconAnchor: [0, 0],
                html: `<div class="solar-tag"><svg viewBox="0 0 16 16" width="11" height="11"><rect x="1" y="5" width="14" height="9" rx="1" fill="#1e3a8a" stroke="#e5edf7" stroke-width="1"/><path d="M1 9.5h14M5.7 5v9M10.3 5v9" stroke="#e5edf7" stroke-width=".8"/><circle cx="12.5" cy="2.6" r="1.8" fill="#f0b429"/></svg>${pv.solarTag.text}</div>` }) }));
          }
          c.on("click", (e) => {
            // aggiunta di termitai o scelta di un punto: il clic sul cerchio va alla mappa
            if (moundAddRef.current) { L.DomEvent.stop(e); moundAddRef.current(e.latlng.lng, e.latlng.lat); return; }
            if (_mapBusy()) return;
            L.DomEvent.stop(e); cbs.onClick(i);
          });
          c.bindTooltip(`#${i + 1}${pv.phase && pv.phaseColor ? ` · F${pv.phase}` : ""} · r ${Math.round(pv.r)} m${deg < 359.5 ? ` · ${Math.round(deg)}°` : ""}${pv.gun ? ` · +${Math.round(pv.gun)} m` : ""}${pv.solar ? " · ☀ FV" : ""}`, { direction: "top", sticky: true });
          g.addLayer(c);
          // struttura della macchina (come in Ceres) e centro del pivot
          const sg = L.layerGroup(); g.addLayer(sg);
          structs.push({ g: sg, p: { lat: pv.lat, lng: pv.lng, r: pv.r, deg, az, ...(pv.struct ?? { spans: plainSpans(pv.r), over: 0 }) } });
          g.addLayer(L.circleMarker([pv.lat, pv.lng], {
            radius: 4.5, color: pv.unconn ? "#b23b1e" : PIVOT_DARK, weight: 2,
            fillColor: pv.unconn ? "#fff" : base, fillOpacity: 1, interactive: false,
          }));
          if (!isSingle && !groupSel) {
            c.on("mouseover", () => c.setStyle({ weight: 3, fillOpacity: 0.32 }));
            c.on("mouseout", () => c.setStyle({ weight: 2, fillOpacity: 0.22 }));
          }
          // Etichetta fissa sotto il centro (superficie · portata), se richiesta.
          if (pv.label) {
            const tt = L.tooltip({ permanent: true, direction: "bottom", offset: [0, 4], className: "pivot-measure pivot-label", interactive: false })
              .setLatLng([pv.lat, pv.lng]).setContent(pv.label);
            g.addLayer(tt);
            pvLabels.push({ tt, r: pv.r, lat: pv.lat });
          }
          if (isSingle) {
            const handle = L.marker([pv.lat, pv.lng], {
              draggable: true,
              icon: L.divIcon({ className: "", iconSize: [16, 16], iconAnchor: [8, 8],
                html: '<div style="width:16px;height:16px;border-radius:50%;background:#f0b429;border:2px solid #b23b1e;box-shadow:0 0 0 2px #fff"></div>' }),
            });
            handle.on("dragstart", () => sg.clearLayers());   // la struttura si ridisegna al rilascio
            handle.on("drag", (e) => { const ll = (e.target as L.Marker).getLatLng(); if (c instanceof L.Circle) c.setLatLng(ll); });
            handle.on("dragend", (e) => { const ll = (e.target as L.Marker).getLatLng(); cbs.onMove(i, ll.lat, ll.lng); });
            g.addLayer(handle);
            // maniglie del raggio: quattro quadratini sul bordo (N, E, S, O); trascinandone uno cambia il raggio
            if (cbs.onResize) {
              const kx = 111320 * Math.cos((pv.lat * Math.PI) / 180), ky = 110540;
              const dirs = [[0, 1], [1, 0], [0, -1], [-1, 0]];
              const at = (r: number, d: number[]) => L.latLng(pv.lat + (d[1] * r) / ky, pv.lng + (d[0] * r) / kx);
              const hs: L.Marker[] = [];
              dirs.forEach((d) => {
                const h = L.marker(at(pv.r, d), {
                  draggable: true, zIndexOffset: 1400,
                  icon: L.divIcon({ className: "", iconSize: [12, 12], iconAnchor: [6, 6],
                    html: '<div style="width:12px;height:12px;background:#fff;border:2px solid #b23b1e;box-shadow:0 0 0 1px rgba(0,0,0,.25);cursor:nwse-resize"></div>' }),
                });
                h.bindTooltip(`r ${Math.round(pv.r)} m`, { direction: "top", offset: [0, -8] });
                const rOf = (ll: L.LatLng) => Math.max(20, Math.round(Math.hypot((ll.lng - pv.lng) * kx, (ll.lat - pv.lat) * ky) * 10) / 10);
                h.on("dragstart", () => sg.clearLayers());
                h.on("drag", (e) => {
                  const r = rOf((e.target as L.Marker).getLatLng());
                  if (c instanceof L.Circle) c.setRadius(r);
                  hs.forEach((o, k) => { if (o !== h) o.setLatLng(at(r, dirs[k])); });
                  h.setTooltipContent(`r ${r.toLocaleString(undefined, { maximumFractionDigits: 1 })} m`); h.openTooltip();
                });
                h.on("dragend", (e) => { cbs.onResize!(i, rOf((e.target as L.Marker).getLatLng())); });
                hs.push(h); g.addLayer(h);
              });
            }
            const kx2 = 111320 * Math.cos((pv.lat * Math.PI) / 180), ky2 = 110540;
            const atAz = (dist: number, azDeg: number) => { const a = (azDeg * Math.PI) / 180; return L.latLng(pv.lat + (Math.cos(a) * dist) / ky2, pv.lng + (Math.sin(a) * dist) / kx2); };
            const azOf = (ll: L.LatLng) => ((Math.atan2((ll.lng - pv.lng) * kx2, (ll.lat - pv.lat) * ky2) * 180) / Math.PI + 360) % 360;
            const distOf = (ll: L.LatLng) => Math.hypot((ll.lng - pv.lng) * kx2, (ll.lat - pv.lat) * ky2);
            // lati del settore: due rombi a 0,6 r, sull'inizio e sulla fine dell'arco irrigato
            if (cbs.onSector && deg < 359.5) {
              let a0 = az, a1 = (az + deg) % 360;
              const dia = (col: string) => L.divIcon({ className: "", iconSize: [14, 14], iconAnchor: [7, 7],
                html: `<div data-sector-h style="width:11px;height:11px;transform:rotate(45deg);background:${col};border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.35);cursor:grab"></div>` });
              const mkS = (which: 0 | 1) => {
                const h = L.marker(atAz(pv.r * 0.6, which ? a1 : a0), { draggable: true, zIndexOffset: 1450, icon: dia(which ? "#b23b1e" : "#0d3b26") });
                h.bindTooltip(which ? tRef.current("fine settore") : tRef.current("inizio settore"), { direction: "top", offset: [0, -8] });
                h.on("drag", (e) => {
                  const a = Math.round(azOf((e.target as L.Marker).getLatLng()));
                  if (which) a1 = a; else a0 = a;
                  const d = ((a1 - a0) % 360 + 360) % 360 || 360;
                  if (c instanceof L.Polygon) c.setLatLngs(sectorLatLngs(pv.lat, pv.lng, pv.r, d, a0));
                  h.setLatLng(atAz(pv.r * 0.6, a));
                  h.setTooltipContent(`${Math.round(d)}° · ${Math.round(a0)}°→${Math.round(a1)}°`); h.openTooltip();
                });
                h.on("dragend", () => { const d = ((a1 - a0) % 360 + 360) % 360 || 360; cbs.onSector!(i, a0, Math.max(10, d)); });
                g.addLayer(h);
              };
              mkS(0); mkS(1);
            }
            // gittata dell'irrigatore finale: triangolo oltre il bordo, a metà dell'arco irrigato
            if (cbs.onGun) {
              const mid = deg < 359.5 ? az + deg / 2 : 45;
              const gun0 = pv.gun ?? 0;
              const ring = L.circle([pv.lat, pv.lng], { radius: pv.r + Math.max(gun0, 0.01), color: "#b45309", weight: 1.5, dashArray: "3 4", fill: false, interactive: false, opacity: gun0 ? 0.9 : 0 });
              g.addLayer(ring);
              const h = L.marker(atAz(pv.r + (gun0 || 18), mid), { draggable: true, zIndexOffset: 1450,
                icon: L.divIcon({ className: "", iconSize: [16, 16], iconAnchor: [8, 8],
                  html: `<div data-gun-h style="width:0;height:0;border-left:7px solid transparent;border-right:7px solid transparent;border-bottom:13px solid ${gun0 ? "#b45309" : "#d6c7a8"};filter:drop-shadow(0 0 1px #fff);cursor:grab"></div>` }) });
              h.bindTooltip(gun0 ? `${tRef.current("Irrigatore finale")} ${Math.round(gun0)} m` : `+ ${tRef.current("Irrigatore finale")}`, { direction: "top", offset: [0, -8] });
              const gunOf = (ll: L.LatLng) => { const x = distOf(ll) - pv.r; return x < 5 ? 0 : Math.min(60, Math.round(x)); };
              h.on("drag", (e) => {
                const ll = (e.target as L.Marker).getLatLng(), gv = gunOf(ll);
                ring.setRadius(pv.r + Math.max(gv, 0.01)); ring.setStyle({ opacity: gv ? 0.9 : 0 });
                h.setLatLng(atAz(Math.max(pv.r + 2, distOf(ll)), mid));
                h.setTooltipContent(gv ? `${tRef.current("Irrigatore finale")} ${gv} m` : "—"); h.openTooltip();
              });
              h.on("dragend", (e) => cbs.onGun!(i, gunOf((e.target as L.Marker).getLatLng())));
              g.addLayer(h);
            }
          }
        });
        pvLabelsRef.current = pvLabels;
        structsRef.current = structs; drawStructs(structs);
        updatePvLabels();
      },
      pickPoint(cb) {
        const map = mapRef.current; if (!map) return;
        pickRef.current = cb;
        map.getContainer().style.cursor = cb ? "crosshair" : "";
      },
      setSourceScheme(d) {
        const g = sourceRef.current; if (!g) return;
        g.clearLayers();
        if (!d) return;
        if (d.line && d.line.length >= 2) {
          const ll = d.line.map((p) => [p[1], p[0]] as [number, number]);
          // selezionata: alone più largo; clic: selezione (⌫ la elimina)
          g.addLayer(L.polyline(ll, { color: d.picked ? "#fde047" : "#ffffff", weight: d.picked ? 10 : 6, opacity: d.picked ? 0.95 : 0.85, interactive: false }));
          const ln = L.polyline(ll, d.lineKind === "canal"
            ? { color: "#0284c7", weight: 3.5, dashArray: "8,5" }
            : { color: "#1d4ed8", weight: 3.5 }).bindTooltip(d.labels?.line ?? "", { sticky: true });
          if (d.onPick) {
            ln.on("click", (e) => { L.DomEvent.stop(e); d.onPick?.(); });
            // bersaglio di clic più largo della linea visibile
            const hit = L.polyline(ll, { color: "#000", weight: 16, opacity: 0 });
            hit.on("click", (e) => { if (_mapBusy()) return; L.DomEvent.stop(e); d.onPick?.(); });
            g.addLayer(hit);
          }
          g.addLayer(ln);
        }
        for (const b of d.branches ?? []) {
          const ll = b.coords.map((p) => [p[1], p[0]] as [number, number]);
          g.addLayer(L.polyline(ll, { color: "#ffffff", weight: 6, opacity: 0.8, interactive: false }));
          g.addLayer(L.polyline(ll, b.kind === "canal" ? { color: "#0284c7", weight: 3.5, dashArray: "8,5" } : { color: "#1d4ed8", weight: 3.5 })
            .bindTooltip(b.label ?? "", { sticky: true }));
        }
        if (d.reservoir) {
          g.addLayer(L.circle([d.reservoir.center[1], d.reservoir.center[0]], { radius: d.reservoir.r,
            color: d.picked ? "#ca8a04" : "#1d4ed8", weight: d.picked ? 3 : 2, fillColor: "#38bdf8", fillOpacity: 0.45 }).bindTooltip(d.labels?.res ?? "", { sticky: true })
            .on("click", (e) => { if (d.onPick) { L.DomEvent.stop(e); d.onPick(); } }));
        }
        for (const p of d.points ?? []) {
          const esc = (x: string) => x.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[ch] as string));
          g.addLayer(L.marker([p.pt[1], p.pt[0]], {
            icon: L.divIcon({ className: "stn-badge", iconSize: [30, 20], iconAnchor: [15, 10],
              html: `<div style="min-width:30px;height:20px;padding:0 5px;border-radius:10px;background:#1d4ed8;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35);color:#fff;font:700 11px Inter,system-ui,sans-serif;display:grid;place-items:center">${esc(p.label)}</div>` }),
            zIndexOffset: 1100,
          }).bindTooltip(p.tip ?? p.label, { direction: "top", offset: [0, -10] }));
        }
        if (d.src) {
          g.addLayer(L.marker([d.src[1], d.src[0]], {
            icon: L.divIcon({ className: "", iconSize: [26, 32], iconAnchor: [13, 32],
              html: '<div style="width:26px;height:26px;border-radius:13px 13px 13px 0;transform:rotate(-45deg);background:#1d4ed8;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35);display:grid;place-items:center"><span style="transform:rotate(45deg);color:#fff;font:700 13px Inter,system-ui,sans-serif">≈</span></div>' }),
            zIndexOffset: 1200,
          }).bindTooltip(d.labels?.src ?? "", { direction: "top", offset: [0, -30] })
            .on("click", (e) => { if (d.onPick) { L.DomEvent.stop(e); d.onPick(); } }));
        }
      },
      setDesign(d) {
        const map = mapRef.current; if (!map) return;
        if (!designRef.current) designRef.current = L.layerGroup().addTo(map);
        const g = designRef.current; g.clearLayers();
        if (!d) return;
        for (const p of d.polys) {
          const ly = L.polygon(p.ring.map((q) => [q[1], q[0]] as [number, number]),
            { color: p.color, weight: 1.5, fillColor: p.color, fillOpacity: p.dashed ? 0.12 : 0.22, dashArray: p.dashed ? "6,4" : undefined });
          if (p.label) ly.bindTooltip(p.label, { sticky: true });
          g.addLayer(ly);
        }
        for (const l of d.lines) {
          const ll = l.parts ? l.parts.map((pp) => pp.map((q) => [q[1], q[0]] as [number, number])) : l.coords.map((q) => [q[1], q[0]] as [number, number]);
          g.addLayer(L.polyline(ll, { color: l.color, weight: l.weight ?? 2, opacity: l.opacity ?? 1, dashArray: l.dashed ? "6,4" : undefined, interactive: false }));
        }
      },
      addLayerSwitch() {
        const map = mapRef.current; if (!map || laySwRef.current) return;
        laySwRef.current = true;
        const tt = (k: string) => tRef.current(k);
        const api = this;
        let kind: "sat" | "street" | "topo" = "sat", lab = false;
        try { const v = JSON.parse(localStorage.getItem("argus.view.map") || "{}"); if (v.k === "street" || v.k === "topo") kind = v.k; lab = !!v.l; } catch { /* */ }
        if (kind !== "sat") api.setBasemap(kind);
        if (lab) api.setMapLabels(true);
        const save = () => { try { localStorage.setItem("argus.view.map", JSON.stringify({ k: kind, l: lab })); } catch { /* */ } };
        const Sw = L.Control.extend({
          onAdd() {
            const w = L.DomUtil.create("div", "argus-layers");
            L.DomEvent.disableClickPropagation(w); L.DomEvent.disableScrollPropagation(w);
            const b = L.DomUtil.create("button", "argus-locate leaflet-bar", w) as HTMLButtonElement;
            b.type = "button"; b.title = tt("Tipo di mappa"); b.setAttribute("data-layer-switch", "");
            b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3 2 8l10 5 10-5-10-5Z"/><path d="m2 13 10 5 10-5"/><path d="m2 17.5 10 5 10-5" opacity=".5"/></svg>';
            const pnl = L.DomUtil.create("div", "argus-layers-pnl", w);
            pnl.style.display = "none";
            // costruito una volta sola: rifare l'HTML al clic staccherebbe il bersaglio e il tocco passerebbe alla mappa
            const opt = ([["sat", "Satellite"], ["street", "Stradale"], ["topo", "Topografica"]] as const).map(([k, l]) =>
              `<button type="button" data-base="${k}">${tt(l)}</button>`).join("");
            pnl.innerHTML = `<div class="hd">${tt("Mappa di base")}</div><div class="opts">${opt}</div>`
              + `<label><input type="checkbox" data-map-labels /> <span>${tt("Etichette (confini e nomi)")}</span></label>`;
            const cb = pnl.querySelector<HTMLInputElement>("[data-map-labels]")!;
            const draw = () => {
              pnl.querySelectorAll<HTMLButtonElement>("[data-base]").forEach((x) => x.classList.toggle("on", x.dataset.base === kind));
              cb.checked = lab;
            };
            pnl.querySelectorAll<HTMLButtonElement>("[data-base]").forEach((x) => { x.onclick = () => { kind = x.dataset.base as typeof kind; api.setBasemap(kind); save(); draw(); }; });
            cb.onchange = () => { lab = cb.checked; api.setMapLabels(lab); save(); };
            b.onclick = () => { const open = pnl.style.display === "none"; if (open) draw(); pnl.style.display = open ? "block" : "none"; b.classList.toggle("on", open); };
            map.on("click", () => { pnl.style.display = "none"; b.classList.remove("on"); });
            return w;
          },
        });
        new Sw({ position: "bottomleft" }).addTo(map);
      },
      enableNav() {
        const esc = (x: string) => String(x).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[ch] as string));
        // navigazione verso il punto toccato: Google Maps e Mappe di Apple (link del cliente)
        const navHtml = (lat: number, lng: number) => {
          const q = `${lat.toFixed(6)},${lng.toFixed(6)}`;
          const b = "flex:1;display:block;text-align:center;border-radius:8px;padding:5px 6px;font:600 11px Inter,system-ui,sans-serif;text-decoration:none;white-space:nowrap";
          return `<div data-nav style="margin-top:6px;border-top:1px solid #e3ebe5;padding-top:6px"><div style="font:11px Inter,system-ui,sans-serif;color:#5b6b60;margin-bottom:4px">${esc(tRef.current("Portami qui"))} · ${q}</div>`
            + `<div style="display:flex;gap:6px"><a data-nav-google href="https://www.google.com/maps/dir/?api=1&destination=${q}&travelmode=driving" target="_blank" rel="noopener" style="${b};background:#123524;color:#fff">Google Maps</a>`
            + `<a data-nav-apple href="https://maps.apple.com/?daddr=${q}&dirflg=d" target="_blank" rel="noopener" style="${b};background:#f3f7f4;color:#123524;border:1px solid #c9d6cd">${esc(tRef.current("Mappe di Apple"))}</a></div></div>`;
        };
        const m0 = mapRef.current;
        if (m0 && !navInitRef.current) {
          navInitRef.current = true;
          // scheda di un oggetto: in fondo i link per arrivare al punto toccato
          m0.on("popupopen", (e: L.PopupEvent) => {
            const src = (e.popup as unknown as { _source?: L.Layer })._source;
            if (!src || !infoRef.current?.hasLayer(src)) return;
            const el = e.popup.getElement()?.querySelector(".leaflet-popup-content");
            const ll = e.popup.getLatLng();
            if (!el || !ll || el.querySelector("[data-nav]")) return;
            el.insertAdjacentHTML("beforeend", navHtml(ll.lat, ll.lng));
            e.popup.update();
          });
          // tocco sul terreno libero: coordinate e navigazione
          m0.on("click", (e: L.LeafletMouseEvent) => {
            if (pickRef.current || drawModeRef.current) return;
            const tg = e.originalEvent?.target as HTMLElement | null;
            if (tg && tg.closest && tg.closest(".leaflet-popup, .leaflet-control")) return;
            // se il tocco ha aperto la scheda di un oggetto, i link sono già lì
            let opened = false; const onOpen = () => { opened = true; };
            m0.once("popupopen", onOpen);
            setTimeout(() => { m0.off("popupopen", onOpen); if (opened) return;
            L.popup({ maxWidth: 260, className: "argus-nav-popup" }).setLatLng(e.latlng)
              .setContent(`<div style="min-width:230px">${navHtml(e.latlng.lat, e.latlng.lng).replace("margin-top:6px;border-top:1px solid #e3ebe5;padding-top:6px", "")}</div>`).openOn(m0); }, 40);
          });
        }
      },
      setInfoLayer(pack, visible, tr, onComment) {
        const g = infoRef.current; if (!g) return;
        g.clearLayers();
        if (!pack) return;
        const esc = (x: string) => String(x).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[ch] as string));
        const html = (pr: { title: string; rows?: [string, string][] }) => `<div style="font:12px Inter,system-ui,sans-serif;min-width:170px"><div style="font-weight:700;color:#123524;margin-bottom:4px">${esc(pr.title)}</div>`
          + (pr.rows?.length ? `<table style="border-collapse:collapse;width:100%">${pr.rows.map(([k, v]) => `<tr><td style="color:#5b6b60;padding:1px 8px 1px 0;white-space:nowrap">${esc(tr(k))}</td><td style="text-align:right;font-weight:600;color:#123524">${esc(v)}</td></tr>`).join("")}</table>` : "")
          + (onComment ? `<button data-info-comment style="margin-top:6px;width:100%;border:1px solid #c9d6cd;border-radius:8px;background:#f3f7f4;color:#123524;font:600 11px Inter,system-ui,sans-serif;padding:4px 6px;cursor:pointer">💬 ${esc(tr("Commenta questo oggetto"))}</button>` : "") + "</div>";
        const hook = (ly: L.Layer, pr: { layer: string; title: string }, at?: [number, number]) => {
          if (!onComment) return;
          ly.on("popupopen", (e: L.PopupEvent) => {
            const b = e.popup.getElement()?.querySelector("[data-info-comment]") as HTMLButtonElement | null;
            if (!b) return;
            b.onclick = (ev) => { ev.stopPropagation(); const ll = e.popup.getLatLng(); map0()?.closePopup();
              onComment({ layer: pr.layer, title: pr.title, lat: at ? at[0] : ll?.lat ?? 0, lng: at ? at[1] : ll?.lng ?? 0 }); };
          });
        };
        const map0 = () => mapRef.current;
        for (const o of pack.overlays) if (visible[o.layer] && o.layer !== "suolo") g.addLayer(L.imageOverlay(o.image, o.bounds as L.LatLngBoundsExpression, { opacity: 0.75, interactive: false }));
        for (const f of pack.features) {
          const pr = f.properties; if (!visible[pr.layer]) continue;
          const col = pr.color || "#1f2d24", gm = f.geometry;
          let ly: L.Layer | null = null;
          if (gm.type === "Point" && pr.kind === "pivot" && pr.r && pr.r > 0) {
            // pivot: si clicca su tutto il cerchio; centro e nome compaiono solo da vicino
            const [x, y] = gm.coordinates;
            const c = L.circle([y, x], { radius: pr.r, color: col, weight: 0, opacity: 0, fillColor: col, fillOpacity: 0.001, className: `argus-info-${pr.layer}` });
            if (pr.title || pr.rows?.length) c.bindPopup(html(pr), { maxWidth: 300 });
            hook(c, pr, [y, x]);
            g.addLayer(c);
            const m = L.circleMarker([y, x], { radius: 4, color: "#fff", weight: 1.5, fillColor: col, fillOpacity: 0.95, interactive: false, className: "argus-info-pcentre" });
            if (pr.title) m.bindTooltip(esc(pr.title), { permanent: true, direction: "top", offset: [0, -4], className: "argus-info-plabel" });
            g.addLayer(m);
            continue;
          } else if (gm.type === "Point") {
            const [x, y] = gm.coordinates;
            const r = pr.kind === "field" ? 7 : pr.kind === "sample" ? 5 : pr.kind === "station" || pr.kind === "source" ? 8 : 6;
            ly = L.circleMarker([y, x], { radius: r, color: "#fff", weight: 2, fillColor: col, fillOpacity: 0.95, className: `argus-info-${pr.layer}` });
          } else if (gm.type === "LineString" || gm.type === "MultiLineString") {
            const ll = gm.type === "LineString" ? [gm.coordinates.map((c: number[]) => [c[1], c[0]])] : gm.coordinates.map((p: number[][]) => p.map((c) => [c[1], c[0]]));
            ly = pr.kind === "dam" ? L.polyline(ll, { color: col, weight: 6, opacity: 0.95, lineCap: "round", className: `argus-info-${pr.layer}` })
              : pr.kind === "sysline" ? L.polyline(ll, { color: col, weight: 1.5, opacity: 0.9, interactive: false, className: `argus-info-${pr.layer}` })
              : L.polyline(ll, { color: col, weight: 9, opacity: 0.001, className: `argus-info-${pr.layer}` });             // linea già disegnata: qui solo la scheda al clic
          } else if (gm.type === "Polygon" || gm.type === "MultiPolygon") {
            const polys = gm.type === "Polygon" ? [gm.coordinates] : gm.coordinates;
            ly = L.polygon(polys.map((p: number[][][]) => p.map((r) => r.map((c) => [c[1], c[0]]))), { color: pr.kind === "zone" ? "#1f2d24" : col, weight: pr.kind === "zone" ? 0.6 : 1.2, fillColor: col, fillOpacity: pr.kind === "zone" ? 0.5 : 0.22, className: `argus-info-${pr.layer}` });
          }
          if (!ly) continue;
          if (pr.title || pr.rows?.length) { (ly as L.Path).bindPopup(html(pr), { maxWidth: 300 }); if (pr.title) hook(ly, pr, gm.type === "Point" ? [gm.coordinates[1], gm.coordinates[0]] : undefined); }
          if (pr.kind === "field" || pr.kind === "sample" || pr.kind === "station") (ly as L.Path).bindTooltip(esc(pr.title), { direction: "top", offset: [0, -6] });
          g.addLayer(ly);
        }
      },
      showSamples(pts, onMove) {
        const g = samplesRef.current; if (!g) return;
        g.clearLayers();
        const esc = (x: string) => x.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[ch] as string));
        (pts ?? []).forEach((p, i) => {
          const m = L.marker([p.lat, p.lng], {
            draggable: !!onMove, zIndexOffset: 900,
            icon: L.divIcon({ className: "", iconSize: [40, 22], iconAnchor: [20, 11],
              html: `<div data-sample-pin="${esc(p.label)}" style="display:flex;align-items:center;gap:3px;padding:2px 5px;border-radius:11px;background:#fff;border:2px solid ${p.color};box-shadow:0 1px 4px rgba(0,0,0,.35);font:700 10px Inter,system-ui,sans-serif;color:#1f2d24;white-space:nowrap"><span style="width:8px;height:8px;border-radius:4px;background:${p.done ? "#1f7a3f" : p.color};border:1px solid #333"></span>${esc(p.label)}</div>` }),
          });
          if (p.tip) m.bindTooltip(esc(p.tip), { direction: "top", offset: [0, -10] });
          if (onMove) m.on("dragend", () => { const ll = m.getLatLng(); onMove(i, ll.lat, ll.lng); });
          g.addLayer(m);
        });
      },
      setCommentPins(pins) {
        const g = commentsRef.current; if (!g) return;
        g.clearLayers();
        for (const p of pins) {
          const bg = p.done ? "#7a8c81" : "#b23b1e";
          const m = L.marker([p.lat, p.lng], {
            icon: L.divIcon({ className: "", iconSize: [24, 30], iconAnchor: [12, 30],
              html: `<div style="width:24px;height:24px;border-radius:12px 12px 12px 0;transform:rotate(-45deg);background:${bg};border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35);display:grid;place-items:center"><span style="transform:rotate(45deg);color:#fff;font:700 11px Inter,system-ui,sans-serif">${p.n}</span></div>` }),
            zIndexOffset: 1000,
          });
          const esc = (x: string) => x.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[ch] as string));
          m.bindTooltip(`<b>#${p.n}</b> ${esc(p.text).slice(0, 160)}`, { direction: "top", offset: [0, -28] });
          g.addLayer(m);
        }
      },
      clearPivots() { pivotsRef.current?.clearLayers(); structsRef.current = []; pivotBgRef.current = null; pvLabelsRef.current = []; },
      showRoads(roads, onRemove) {
        const g = roadsRef.current; if (!g) return;
        g.clearLayers();
        roads.forEach((rd, i) => {
          const latlngs = rd.coords.map((p) => [p[1], p[0]] as [number, number]);
          // Banda di spessore reale (footprint), scala con lo zoom.
          for (const rect of _bandRects(rd.coords, rd.width_m ?? 0)) {
            g.addLayer(L.polygon(rect, { color: "#374151", weight: 0, fillColor: "#374151", fillOpacity: 0.35, interactive: false }));
          }
          // Casing bianco + asse grigio scuro: leggibile sul satellitare.
          g.addLayer(L.polyline(latlngs, { color: "#ffffff", weight: 4, opacity: 0.9, interactive: false }));
          // viabilità di servizio (generata per i pivot): asse ambra tratteggiato
          const svc = rd.kind === "service";
          const ly = L.polyline(latlngs, svc ? { color: "#b7791f", weight: 2.5, opacity: 0.95, dashArray: "6,4" }
            : { color: "#374151", weight: 2, opacity: 0.95 });
          ly.bindTooltip(`${tRef.current("Strada")} ${i + 1}${rd.width_m ? ` · ${Math.round(rd.width_m)} m` : ""}`, { direction: "top", sticky: true });
          if (onRemove) ly.on("click", (e) => { L.DomEvent.stop(e); onRemove(i); });   // la pagina decide: seleziona e modifica
          g.addLayer(ly);
        });
      },
      drawRoadManual(cb) {
        const map = mapRef.current; if (!map) return;
        roadManualCbRef.current = cb;
        drawModeRef.current = "road-manual";
        try { (map as any).pm.enableDraw("Line", { allowSelfIntersection: true }); } catch { /* */ }
      },
      clearRoads() { roadsRef.current?.clearLayers(); },
      showPower(d) {
        const map = mapRef.current; if (!map) return;
        if (!powerRef.current) powerRef.current = L.layerGroup().addTo(map);
        const g = powerRef.current; g.clearLayers();
        if (!d) return;
        const LL = (c: number[][]) => c.map((q) => [q[1], q[0]] as [number, number]);
        for (const c of d.lv) g.addLayer(L.polyline(LL(c), { color: "#f59e0b", weight: 2, opacity: 0.9, interactive: false, className: "pw-lv" }));
        for (const c of d.mt) g.addLayer(L.polyline(LL(c), { color: "#dc2626", weight: 3.5, opacity: 0.95, dashArray: "10 6", interactive: false, className: "pw-mt" }));
        const col: Record<string, string> = { AT: "#7c2d12", MT: "#dc2626", BT: "#f59e0b" };
        for (const p of d.pts) {
          const m = L.marker([p.ll[1], p.ll[0]], { zIndexOffset: 900, icon: L.divIcon({ className: "", iconSize: [26, 26], iconAnchor: [13, 13],
            html: `<div data-pw-pt style="width:26px;height:26px;border-radius:50%;background:${col[p.level] ?? "#dc2626"};border:2px solid #fff;color:#fff;font:700 9px/22px system-ui;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.5)">⚡${p.level}</div>` }) })
            .bindTooltip(p.label, { direction: "top" });
          if (p.onRemove) m.on("contextmenu", () => p.onRemove!());
          g.addLayer(m);
        }
        for (const c of d.cabins) g.addLayer(L.marker([c.ll[1], c.ll[0]], { zIndexOffset: 850, icon: L.divIcon({ className: "", iconSize: [16, 16], iconAnchor: [8, 8],
          html: '<div data-pw-cab style="width:16px;height:16px;background:#fff;border:3px solid #dc2626;box-shadow:0 1px 3px rgba(0,0,0,.5)"></div>' }) }).bindTooltip(c.label, { direction: "top" }));
        for (const q of d.gates) {
          const m = L.marker([q.ll[1], q.ll[0]], { zIndexOffset: 880, icon: L.divIcon({ className: "", iconSize: [16, 16], iconAnchor: [8, 8],
            html: '<div data-road-gate style="width:16px;height:16px;transform:rotate(45deg);background:#57534e;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.5)"></div>' }) });
          if (q.onRemove) m.on("contextmenu", () => q.onRemove!());
          g.addLayer(m);
        }
      },
      showDrops(pts) {
        const map = mapRef.current; if (!map) return;
        if (!dropsRef.current) dropsRef.current = L.layerGroup().addTo(map);
        const g = dropsRef.current; g.clearLayers();
        for (const p of pts) g.addLayer(L.marker([p.ll[1], p.ll[0]], { zIndexOffset: 800,
          icon: L.divIcon({ className: "", iconSize: [12, 12], iconAnchor: [6, 6],
            html: '<div style="width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-top:10px solid #dc2626;filter:drop-shadow(0 0 1px #fff)"></div>' }) })
          .bindTooltip(p.label, { direction: "top" }));
      },
      setHydro(d) {
        const g = hydroRef.current; if (!g) return;
        g.clearLayers();
        const LLs = (r: number[][]) => r.map((p) => [p[1], p[0]] as [number, number]);
        if (d.basin && d.basin.length >= 4) {
          const pg = L.polygon(LLs(d.basin), { className: "hy-basin", color: "#1d4ed8", weight: 1.6, dashArray: "6 4", fillColor: "#38bdf8", fillOpacity: 0.08, interactive: true });
          if (d.basinLabel) pg.bindTooltip(d.basinLabel, { sticky: true });
          g.addLayer(pg);
        }
        for (const dt of d.ditches ?? []) {
          if (dt.ring.length < 2) continue;
          const pl = L.polyline(LLs(dt.ring), { className: "hy-ditch", color: "#8a6d3b", weight: 2.2, dashArray: "5 3", opacity: 0.95, interactive: true });
          if (dt.label) pl.bindTooltip(dt.label, { sticky: true });
          g.addLayer(pl);
          if (dt.outlet) g.addLayer(L.circleMarker([dt.outlet[1], dt.outlet[0]], { className: "hy-ditch", radius: 5, color: "#fff", weight: 2, fillColor: "#8a6d3b", fillOpacity: 1, interactive: false }));
        }
        // fiume scelto e stazioni misurate usate per correggere la portata, col tracciato lungo la rete
        const rv = d.river;
        if (rv) {
          for (const st of rv.stations ?? []) {
            if (st.path && st.path.length >= 2) g.addLayer(L.polyline(LLs(st.path), { className: "hy-basin hy-river", color: "#0369a1", weight: 3, opacity: 0.75, dashArray: "2 6", lineCap: "round", interactive: false }));
            const m = L.circleMarker([st.pt[1], st.pt[0]], { className: "hy-basin hy-station", radius: 7, color: "#fff", weight: 2, fillColor: "#0369a1", fillOpacity: 1 });
            m.bindTooltip(st.label, { permanent: true, direction: "right", className: "field-label" });
            g.addLayer(m);
          }
          if (rv.pt) {
            const m = L.circleMarker([rv.pt[1], rv.pt[0]], { className: "hy-basin hy-river", radius: 6, color: "#0369a1", weight: 2.5, fillColor: "#e0f2fe", fillOpacity: 1 });
            if (rv.label) m.bindTooltip(rv.label, { sticky: true });
            g.addLayer(m);
          }
        }
      },
      showMacroareas(items) {
        const map = mapRef.current, g = macroRef.current;
        if (!map || !g) return;
        g.clearLayers();
        let b: L.LatLngBounds | null = null;
        for (const it of items) {
          const ly = L.polygon(toLatLng(it.geom.coordinates[0]),
            { color: "#f0b429", weight: 2, fillColor: "#f0b429", fillOpacity: 0.18, dashArray: "6,4" });
          if (it.label) ly.bindTooltip(it.label, { permanent: true, direction: "center", className: "field-label" });
          g.addLayer(ly);
          const gb = ly.getBounds();
          if (gb.isValid()) b = b ? b.extend(gb) : L.latLngBounds(gb.getSouthWest(), gb.getNorthEast());
        }
        if (b && b.isValid()) map.fitBounds(b, { padding: [40, 40] });
      },
      fitCoords(coords) {
        const map = mapRef.current; if (!map || !coords.length) return;
        const b = L.latLngBounds(coords.map((p) => [p[1], p[0]] as [number, number]));
        if (b.isValid()) map.fitBounds(b, { padding: [50, 50] });
      },
      clearMacroareas() { macroRef.current?.clearLayers(); },
      showWater(items, cbs) {
        const map = mapRef.current, g = waterRef.current;
        if (!map || !g) return;
        g.clearLayers();
        waterClearRef.current = cbs?.onClear ?? null;
        const singles: L.Polyline[] = [];
        for (const it of items) {
          if (it.geom.type === "LineString") {           // asse fiume/canale/impluvio
            const latlngs = (it.geom.coordinates as number[][]).map((p) => [p[1], p[0]] as [number, number]);
            const col = WATER_COL[it.kind] ?? "#0369a1";
            // spessore proporzionale alla larghezza misurata (3..9 px)
            let wpx = it.width_m ? Math.max(3, Math.min(9, 2 + Math.log2(1 + it.width_m / 4))) : 3;
            if (it.sel === "on") wpx += 2;
            if (it.sel === "single") wpx += 4;
            // tratteggio: impluvi dal DEM e corsi non perenni (stagionali, fiumare)
            const ly = L.polyline(latlngs, { color: col, weight: wpx, opacity: it.sel === "dim" ? 0.25 : 0.95,
              dashArray: it.kind === "drainage" ? "6,4" : it.dash ? "10,6" : undefined });
            ly.bindTooltip(it.label || tRef.current("Fiume/canale"), { direction: "center", sticky: true });
            if (cbs?.onPick && it.idx != null) {
              // fascia invisibile più larga: il clic prende anche le linee sottili
              const hit = L.polyline(latlngs, { color: "#000", weight: Math.max(14, wpx + 8), opacity: 0 });
              // con un comando in corso (presa, misura, aggiunta di punti…) il clic passa alla mappa
              const pick = (e: L.LeafletMouseEvent) => { if (_mapBusy() || weRef.current) return; L.DomEvent.stop(e); cbs.onPick?.(it.idx!); };
              hit.on("click", pick); ly.on("click", pick);
              hit.bindTooltip(it.label || tRef.current("Fiume/canale"), { direction: "center", sticky: true });
              g.addLayer(hit);
            }
            if (it.sel === "single") {
              // contorno bianco sotto il tratto scelto
              g.addLayer(L.polyline(latlngs, { color: "#ffffff", weight: wpx + 5, opacity: 0.9, interactive: false }));
              singles.push(ly);
            }
            g.addLayer(ly);
            continue;
          }
          const isBasin = it.kind === "basin";
          const ly = L.polygon(toLatLng((it.geom.coordinates as number[][][])[0]), {
            color: isBasin ? "#0369a1" : "#0891b2",
            weight: 2, fillColor: isBasin ? "#0ea5e9" : "#22d3ee",
            fillOpacity: isBasin ? 0.45 : 0.3, dashArray: isBasin ? undefined : "5,4",
          });
          ly.bindTooltip(it.label || (isBasin ? tRef.current("Bacino/lago") : tRef.current("Palude")), { direction: "center" });
          if (cbs?.onPick && it.idx != null) ly.on("click", (e: L.LeafletMouseEvent) => { if (_mapBusy() || weRef.current) return; L.DomEvent.stop(e); cbs.onPick?.(it.idx!); });
          if (it.sel === "dim") ly.setStyle({ opacity: 0.25, fillOpacity: 0.1 });
          if (it.sel === "single") ly.setStyle({ color: "#1e3a8a", weight: 5, fillOpacity: 0.6, className: "argus-water-sel" });
          g.addLayer(ly);
        }
        singles.forEach((l) => l.bringToFront());
      },
      clearWater() { waterRef.current?.clearLayers(); },
      previewWater(items) {
        const map = mapRef.current, g = waterPreviewRef.current;
        if (!map || !g) return;
        waterRef.current?.clearLayers();          // nasconde i confermati durante l'anteprima
        g.clearLayers();
        waterRemoveRef.current = false; drawModeRef.current = null;
        for (const it of items) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          let layer: any;
          if (it.geom.type === "LineString") {
            layer = L.polyline((it.geom.coordinates as number[][]).map((p) => [p[1], p[0]] as [number, number]),
              { color: WATER_COL[it.kind] ?? "#0369a1", weight: 4, opacity: 0.95, dashArray: it.kind === "drainage" ? "6,4" : undefined });
            if (it.label) layer.bindTooltip(it.label, { direction: "center" });
          } else {
            const isBasin = it.kind === "basin";
            layer = L.polygon((it.geom.coordinates as number[][][])[0].map((p) => [p[1], p[0]] as [number, number]),
              { color: isBasin ? "#0369a1" : "#0891b2", weight: 2, fillColor: isBasin ? "#0ea5e9" : "#22d3ee", fillOpacity: 0.25, dashArray: "4,3" });
          }
          (layer as any)._wcKind = it.kind;
          (layer as any)._wcProps = it.props;
          (layer as any)._wcSig = JSON.stringify(it.geom.coordinates);
          // vertici modificabili solo sull'elemento cliccato: con centinaia di corsi i
          // pallini dei vertici coprirebbero tutta la mappa
          layer.on("click", () => {
            if (waterRemoveRef.current) { g.removeLayer(layer); return; }
            g.eachLayer((o: any) => { if (o !== layer) { try { o.pm?.disable(); } catch { /* */ } } });   // eslint-disable-line @typescript-eslint/no-explicit-any
            try { (layer as any).pm?.enable({ allowSelfIntersection: false }); } catch { /* */ }
          });
          g.addLayer(layer);
        }
        _applyPreviewHide();
        try { const b = g.getBounds(); if (b.isValid()) map.fitBounds(b, { padding: [50, 50] }); } catch { /* */ }
      },
      showGround(imgs) {
        const g = groundRef.current; if (!g) return;
        g.clearLayers();
        (imgs ?? []).forEach((im) => g.addLayer(L.imageOverlay(im.url, im.bounds, { opacity: 0.75, interactive: false })));
      },
      showMounds(list, opts) {
        const map = mapRef.current, g = moundRef.current; if (!map || !g) return;
        g.clearLayers();
        moundAddRef.current = opts?.mode === "add" && opts.onAdd ? opts.onAdd : null;
        try { map.getContainer().style.cursor = opts?.mode === "add" ? "crosshair" : ""; } catch { /* */ }
        if (!list) return;
        list.forEach((m, i) => {
          const col = m.keep ? "#15803d" : m.inPivot ? "#b91c1c" : "#92400e";
          // cerchio vero (diametro del termitaio) + punto di dimensione fissa, visibile a ogni zoom
          g.addLayer(L.circle([m.lat, m.lon], { radius: m.d / 2, color: col, weight: 1, fillColor: m.keep ? "#22c55e" : "#d97706", fillOpacity: 0.35, interactive: false }));
          const dot = L.circleMarker([m.lat, m.lon], { radius: 3.5, color: "#fff", weight: 1, fillColor: col, fillOpacity: 1, bubblingMouseEvents: false });
          if (opts?.tip) dot.bindTooltip(opts.tip(i), { direction: "top" });
          dot.on("click", (e: L.LeafletMouseEvent) => {
            L.DomEvent.stop(e);
            if (opts?.mode === "del") opts.onRemove?.(i);
            else if (opts?.mode === "add") opts.onAdd?.(e.latlng.lng, e.latlng.lat);   // aggiunta anche sopra un termitaio vicino
          });
          g.addLayer(dot);
        });
      },
      mPerPx() {
        const map = mapRef.current; if (!map) return 10;
        return 40075016.686 * Math.cos((map.getCenter().lat * Math.PI) / 180) / Math.pow(2, map.getZoom() + 8);
      },
      waterPreviewHide(kinds) { previewHideRef.current = new Set(kinds); _applyPreviewHide(); },
      waterDraw(kind) {
        const map = mapRef.current; if (!map) return;
        drawModeRef.current = kind;
        try { (map as any).pm.enableDraw(kind === "basin" ? "Polygon" : "Line", { allowSelfIntersection: false }); } catch { /* */ }
      },
      waterRemoveMode(on) {
        waterRemoveRef.current = on;
        const map = mapRef.current;
        try { if (map) map.getContainer().style.cursor = on ? "not-allowed" : ""; } catch { /* */ }
      },
      confirmWater() {
        const map = mapRef.current, g = waterPreviewRef.current;
        const out: { kind: string; geom: { type: string; coordinates: any }; props?: any; edited?: boolean }[] = [];  // eslint-disable-line @typescript-eslint/no-explicit-any
        if (g) {
          g.eachLayer((layer: any) => {
            const kind = layer._wcKind || "basin";
            const isPolygon = layer instanceof L.Polygon;   // Polygon estende Polyline
            if (!isPolygon) {
              const lls = layer.getLatLngs() as any[];
              const coords = lls.map((p: any) => [p.lng, p.lat]);
              if (coords.length >= 2) out.push({ kind, geom: { type: "LineString", coordinates: coords }, props: layer._wcProps,
                edited: !!layer._wcSig && !sameCoords(JSON.parse(layer._wcSig), coords) });
            } else {
              let ring = layer.getLatLngs() as any;
              if (Array.isArray(ring[0])) ring = ring[0];
              const coords = ring.map((p: any) => [p.lng, p.lat]);
              if (coords.length >= 3) { coords.push(coords[0]); out.push({ kind, geom: { type: "Polygon", coordinates: [coords] }, props: (layer as any)._wcProps }); }
            }
          });
        }
        g?.clearLayers();
        drawModeRef.current = null; waterRemoveRef.current = false;
        try { if (map) { (map as any).pm.disableDraw(); map.getContainer().style.cursor = ""; } } catch { /* */ }
        return out;
      },
      editWater(coords, opts) {
        const map = mapRef.current;
        if (!coords || coords.length < 2) {
          weRef.current = null; waterEditRef.current?.clearLayers();
          try { if (map) map.getContainer().style.cursor = ""; } catch { /* */ }
          return;
        }
        const mode = weRef.current?.mode ?? "move";
        weRef.current = { pts: coords.map((p) => [...p]), mode, opts: opts ?? {}, render: _waterEditRender };
        try { if (map) map.getContainer().style.cursor = mode === "add" ? "copy" : ""; } catch { /* */ }
        _waterEditRender();
      },
      waterEditMode(m) {
        const we = weRef.current; if (!we) return;
        we.mode = m;
        try { const map = mapRef.current; if (map) map.getContainer().style.cursor = m === "add" ? "copy" : ""; } catch { /* */ }
        _waterEditRender();
      },
      cancelWater() {
        const map = mapRef.current;
        waterPreviewRef.current?.clearLayers();
        drawModeRef.current = null; waterRemoveRef.current = false;
        try { if (map) { (map as any).pm.disableDraw(); map.getContainer().style.cursor = ""; } } catch { /* */ }
      },
      showCanals(canals, startLabel, endLabel, fit = false) {
        const map = mapRef.current, g = canalRef.current;
        if (!map || !g) return;
        g.clearLayers();
        let b: L.LatLngBounds | null = null;
        const mk = (p: number[], color: string, label: string) =>
          L.circleMarker([p[1], p[0]], { radius: 6, color: "#08341c", weight: 2, fillColor: color, fillOpacity: 1 })
            .bindTooltip(label, { permanent: true, direction: "top", className: "field-label" });
        for (let i = 0; i < canals.length; i++) {
          const cc = canals[i];
          const latlngs = cc.coords.map((p) => [p[1], p[0]] as [number, number]);
          for (const rect of _bandRects(cc.coords, cc.width_m ?? 0)) {
            g.addLayer(L.polygon(rect, { color: "#0284c7", weight: 0, fillColor: "#0284c7", fillOpacity: 0.30, interactive: false }));
          }
          const line = L.polyline(latlngs, { color: "#0284c7", weight: 4, opacity: 0.9 });
          line.bindTooltip(`${startLabel.charAt(0)}${i + 1}`, { permanent: false, direction: "center" });
          // clic sul canale → finestrella con il tasto per il profilo altimetrico
          const box = L.DomUtil.create("div");
          box.style.cssText = "min-width:150px";
          const ttl = L.DomUtil.create("div", "", box);
          ttl.textContent = `${tRef.current("Canale")} ${i + 1}`;
          ttl.style.cssText = "font-weight:600;margin-bottom:6px;color:#08341c";
          const btn = L.DomUtil.create("button", "", box);
          btn.textContent = `📈 ${tRef.current("Vedi profilo elevazione")}`;
          btn.style.cssText = "background:#038037;color:#fff;border:none;border-radius:8px;padding:6px 10px;cursor:pointer;font-size:12px;width:100%";
          L.DomEvent.on(btn, "click", (e) => { L.DomEvent.stop(e); cbRef.current.onCanalProfile?.(i); });
          line.bindPopup(box);
          g.addLayer(line);
          g.addLayer(mk(cc.start, "#038037", `${startLabel} ${i + 1}`));  // presa (alto)
          g.addLayer(mk(cc.end, "#b23b1e", `${endLabel} ${i + 1}`));      // sbocco (basso)
          try { const lb = line.getBounds(); if (lb.isValid()) b = b ? b.extend(lb) : L.latLngBounds(lb.getSouthWest(), lb.getNorthEast()); } catch { /* */ }
        }
        if (fit && b && b.isValid()) map.fitBounds(b, { padding: [50, 50] });
      },
      showPending(start, end, startLabel, endLabel) {
        const g = pendingRef.current;
        if (!g) return;
        g.clearLayers();
        const mk = (p: number[], color: string, label: string) =>
          L.marker([p[1], p[0]], {
            icon: L.divIcon({
              className: "canal-pin",
              html: `<div style="background:${color};border:2px solid #fff;border-radius:50%;width:16px;height:16px;box-shadow:0 0 0 2px ${color}"></div>`,
              iconSize: [16, 16], iconAnchor: [8, 8],
            }),
          }).bindTooltip(label, { permanent: true, direction: "top", className: "field-label" });
        if (start) g.addLayer(mk(start, "#038037", startLabel));
        if (end) g.addLayer(mk(end, "#b23b1e", endLabel));
      },
      clearCanal() { canalRef.current?.clearLayers(); pendingRef.current?.clearLayers(); },
      showContours(fc) {
        const g = contourRef.current; if (!g) return;
        g.clearLayers();
        const gj = L.geoJSON(fc as never, {
          style: (f) => {
            const p = f?.properties?.principal;
            return { color: "#b5502a", weight: p ? 2 : 1, opacity: p ? 1 : 0.75 };
          },
          onEachFeature: (f, layer) => {
            // niente riquadri fissi: la quota compare solo al passaggio del mouse
            layer.bindTooltip(`${f?.properties?.elev} m`, { sticky: true, direction: "top", opacity: 0.9 });
          },
        });
        g.addLayer(gj);
      },
      clearContours() { contourRef.current?.clearLayers(); },
      showReachable(polys, label) {
        const map = mapRef.current, g = reachRef.current;
        if (!map || !g) return;
        g.clearLayers();
        let b: L.LatLngBounds | null = null;
        for (let i = 0; i < polys.length; i++) {
          const ly = L.polygon(toLatLng(polys[i].coordinates[0]),
            { color: "#0a7d34", weight: 2, fillColor: "#22c55e", fillOpacity: 0.28, dashArray: "5,4" });
          if (i === 0 && label) ly.bindTooltip(label, { permanent: true, direction: "center", className: "field-label" });
          g.addLayer(ly);
          const gb = ly.getBounds();
          if (gb.isValid()) b = b ? b.extend(gb) : L.latLngBounds(gb.getSouthWest(), gb.getNorthEast());
        }
        if (b && b.isValid()) map.fitBounds(b, { padding: [50, 50] });
      },
      clearReachable() { reachRef.current?.clearLayers(); },
      locate() { locToggleRef.current?.(); },
      startMeasure(cb) {
        const map = mapRef.current; if (!map) return;
        mcbRef.current = cb;
        measuringRef.current = true;
        mptsRef.current = [];
        measureRef.current?.clearLayers();
        try { map.getContainer().style.cursor = "crosshair"; } catch { /* */ }
      },
      setUnits(imp) {
        imperialRef.current = imp;
        if (measuringRef.current) _redrawMeasure();
        if (circlingRef.current) _redrawCircles();
      },
      startCircles(cb) {
        const map = mapRef.current; if (!map) return;
        ccbRef.current = cb;
        circlingRef.current = true;
        ccenterRef.current = null; chovRef.current = null;
        cdoneRef.current = [];
        circlesRef.current?.clearLayers();
        try { map.getContainer().style.cursor = "crosshair"; } catch { /* */ }
      },
      stopCircles() {
        const map = mapRef.current;
        circlingRef.current = false;
        ccenterRef.current = null; chovRef.current = null;
        cdoneRef.current = [];
        ccbRef.current = null;
        circlesRef.current?.clearLayers();
        try { if (map) map.getContainer().style.cursor = ""; } catch { /* */ }
      },
      clearCircles() {
        cdoneRef.current = [];
        ccenterRef.current = null; chovRef.current = null;
        _redrawCircles();
      },
      stopMeasure() {
        const map = mapRef.current;
        measuringRef.current = false;
        mptsRef.current = [];
        mcbRef.current = null;
        measureRef.current?.clearLayers();
        try { if (map) map.getContainer().style.cursor = ""; } catch { /* */ }
      },
      startElevation(cb) {
        const map = mapRef.current; if (!map) return;
        ecbRef.current = cb;
        elevingRef.current = true;
        eptsRef.current = [];
        elabelsRef.current = [];
        elevRef.current?.clearLayers();
        try { map.getContainer().style.cursor = "crosshair"; } catch { /* */ }
      },
      stopElevation() {
        const map = mapRef.current;
        elevingRef.current = false;
        eptsRef.current = [];
        ecbRef.current = null;
        elabelsRef.current = [];
        elevRef.current?.clearLayers();
        try { if (map) map.getContainer().style.cursor = ""; } catch { /* */ }
      },
      setElevationLabels(labels) { elabelsRef.current = labels; _redrawElev(); },
      editCanal(coords, start, end, waypoints, cb) {
        const map = mapRef.current, g = canalEditRef.current;
        if (!map || !g) return;
        g.clearLayers();
        let s = [...start], e = [...end];
        const wps = waypoints.map((w) => [...w]);
        const fire = () => cb([...s], [...e], wps.map((w) => [...w]));
        // linea di riferimento (percorso attuale) + clic per inserire un punto
        const line = L.polyline(coords.map((p) => [p[1], p[0]] as [number, number]),
          { color: "#0284c7", weight: 4, opacity: 0.55, dashArray: "5,5" });
        g.addLayer(line);
        const pin = (color: string) => L.divIcon({
          className: "canal-handle",
          html: `<div style="background:${color};border:2px solid #fff;border-radius:50%;width:16px;height:16px;box-shadow:0 0 0 2px ${color},0 1px 3px rgba(0,0,0,.4);cursor:grab"></div>`,
          iconSize: [16, 16], iconAnchor: [8, 8],
        });
        const handle = (pt: number[], color: string, label: string, onDrag: (p: number[]) => void) => {
          const m = L.marker([pt[1], pt[0]], { draggable: true, icon: pin(color), zIndexOffset: 1000 });
          m.bindTooltip(label, { permanent: false, direction: "top" });
          m.on("dragend", () => { const ll = m.getLatLng(); onDrag([ll.lng, ll.lat]); fire(); });
          g.addLayer(m);
        };
        handle(s, "#038037", "Presa", (p) => { s = p; });
        handle(e, "#b23b1e", "Finale", (p) => { e = p; });
        wps.forEach((w, i) => handle(w, "#f0b429", `Waypoint ${i + 1}`, (p) => { wps[i] = p; }));
        // "+" a metà tra due punti di controllo: trascinalo per aggiungere un waypoint
        const ctrl0 = [s, ...wps, e];
        for (let i = 0; i < ctrl0.length - 1; i++) {
          const mid = [(ctrl0[i][0] + ctrl0[i + 1][0]) / 2, (ctrl0[i][1] + ctrl0[i + 1][1]) / 2];
          const mm = L.marker([mid[1], mid[0]], { draggable: true, zIndexOffset: 900, icon: midIcon() });
          mm.bindTooltip(tRef.current("Trascina per aggiungere un punto"), { direction: "top", offset: [0, -8] });
          mm.on("dragend", () => { const ll = mm.getLatLng(); wps.splice(i, 0, [ll.lng, ll.lat]); fire(); });
          mm.on("click", (ev2) => { L.DomEvent.stop(ev2); wps.splice(i, 0, mid); fire(); });
          g.addLayer(mm);
        }
        // clic sulla linea: inserisci un waypoint mantenendo l'ordine presa→finale
        line.on("click", (ev: L.LeafletMouseEvent) => {
          const cl = ev.latlng;
          const ctrl = [s, ...wps, e];
          let best = 0, bestD = Infinity;
          for (let i = 0; i < ctrl.length - 1; i++) {
            const a = L.latLng(ctrl[i][1], ctrl[i][0]);
            const b = L.latLng(ctrl[i + 1][1], ctrl[i + 1][0]);
            // distanza punto-segmento in gradi (area piccola: sufficiente)
            const ax = a.lng, ay = a.lat, bx = b.lng, by = b.lat, px = cl.lng, py = cl.lat;
            const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-12;
            let tt = ((px - ax) * dx + (py - ay) * dy) / L2; tt = Math.max(0, Math.min(1, tt));
            const qx = ax + tt * dx, qy = ay + tt * dy;
            const d = (px - qx) ** 2 + (py - qy) ** 2;
            if (d < bestD) { bestD = d; best = i; }
          }
          wps.splice(best, 0, [cl.lng, cl.lat]);
          fire();
        });
      },
      endCanalEdit() { canalEditRef.current?.clearLayers(); },
      // Modifica di UNA tubazione: maniglie trascinabili su ogni vertice, clic
      // sulla linea per inserire un punto, doppio clic su una maniglia per
      // toglierlo. Ogni modifica richiama cb con il nuovo tracciato.
      editPipe(coords, cb, snap, snapLines, labels, jointN, depth = 0) {
        const map = mapRef.current, g = canalEditRef.current;
        if (!map || !g) return;
        g.clearLayers();
        let pts = coords.map((p) => [...p]);
        const redraw = (d = 0) => { this.editPipe(pts, cb, snap, snapLines, labels, jointN, d); };
        const jointLines = (snapLines || []).slice(0, jointN ?? Infinity);
        const SNAP_PX = 22;     // distanza di aggancio
        const ON_PX = 7;        // "sta già sopra": crea il vertice automaticamente
        const px = (lng: number, lat: number) => map.latLngToContainerPoint([lat, lng]);
        // Aggancio: prima i CENTRI dei pivot (bersaglio esatto), poi il canale o
        // il fiume (punto qualsiasi lungo la linea, non solo i suoi vertici).
        const snapTo = (lng: number, lat: number): { p: [number, number]; kind: "free" | "pivot" | "canal" } => {
          const here = px(lng, lat);
          let bestP: [number, number] = [lng, lat], bd = SNAP_PX, kind: "free" | "pivot" | "canal" = "free";
          for (const s of snap || []) {
            const q = px(s[0], s[1]);
            const d = Math.hypot(q.x - here.x, q.y - here.y);
            if (d < bd) { bd = d; bestP = [s[0], s[1]]; kind = "pivot"; }
          }
          if (kind === "pivot") return { p: bestP, kind };
          for (const ln of snapLines || []) {
            for (let i = 0; i < ln.length - 1; i++) {
              const a = px(ln[i][0], ln[i][1]), b = px(ln[i + 1][0], ln[i + 1][1]);
              const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1e-9;
              let tt = ((here.x - a.x) * dx + (here.y - a.y) * dy) / l2; tt = Math.max(0, Math.min(1, tt));
              const qx = a.x + dx * tt, qy = a.y + dy * tt;
              const d = Math.hypot(qx - here.x, qy - here.y);
              if (d < bd) {
                bd = d; kind = "canal";
                const ll = map.containerPointToLatLng([qx, qy] as unknown as L.PointExpression);
                bestP = [ll.lng, ll.lat];
              }
            }
          }
          return { p: bestP, kind };
        };
        // Che cosa c'è sotto un vertice: serve solo a colorare la maniglia.
        const kindOf = (p: number[]): "free" | "pivot" | "canal" => {
          const here = px(p[0], p[1]);
          for (const s of snap || []) { const q = px(s[0], s[1]); if (Math.hypot(q.x - here.x, q.y - here.y) < 3) return "pivot"; }
          for (const ln of snapLines || []) for (let i = 0; i < ln.length - 1; i++) {
            const a = px(ln[i][0], ln[i][1]), b = px(ln[i + 1][0], ln[i + 1][1]);
            const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1e-9;
            let tt = ((here.x - a.x) * dx + (here.y - a.y) * dy) / l2; tt = Math.max(0, Math.min(1, tt));
            if (Math.hypot(a.x + dx * tt - here.x, a.y + dy * tt - here.y) < 3) return "canal";
          }
          return "free";
        };
        // Dove la tubazione PASSA su un centro pivot o incrocia il canale senza
        // avere lì un vertice, il vertice viene creato: così ogni aggancio è un
        // estremo di segmento, spostabile ed eliminabile da solo.
        const addJoints = () => {
          const out: number[][] = [];
          for (let i = 0; i < pts.length - 1; i++) {
            const A = pts[i], B = pts[i + 1];
            const a = px(A[0], A[1]), b = px(B[0], B[1]);
            const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1e-9;
            const mid: { t: number; p: number[] }[] = [];
            for (const s of snap || []) {
              const q = px(s[0], s[1]);
              let tt = ((q.x - a.x) * dx + (q.y - a.y) * dy) / l2;
              if (tt <= 0.02 || tt >= 0.98) continue;
              if (Math.hypot(a.x + dx * tt - q.x, a.y + dy * tt - q.y) > ON_PX) continue;
              mid.push({ t: tt, p: [s[0], s[1]] });
            }
            for (const ln of jointLines) for (let k = 0; k < ln.length - 1; k++) {
              const c = px(ln[k][0], ln[k][1]), d = px(ln[k + 1][0], ln[k + 1][1]);
              const rx = dx, ry = dy, sx = d.x - c.x, sy = d.y - c.y;
              const den = rx * sy - ry * sx; if (Math.abs(den) < 1e-9) continue;
              const tt = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
              const uu = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
              if (tt <= 0.02 || tt >= 0.98 || uu < 0 || uu > 1) continue;
              const ll = map.containerPointToLatLng([a.x + rx * tt, a.y + ry * tt] as unknown as L.PointExpression);
              mid.push({ t: tt, p: [ll.lng, ll.lat] });
            }
            mid.sort((x, y) => x.t - y.t);
            out.push(A);
            let last = -1;
            for (const m2 of mid) { if (m2.t - last < 0.02) continue; last = m2.t; out.push(m2.p); }
          }
          out.push(pts[pts.length - 1]);
          const changed = out.length !== pts.length;
          pts = out;
          return changed;
        };
        const fire = () => cb(pts.map((q) => [...q]));
        const line = L.polyline(pts.map((p) => [p[1], p[0]] as [number, number]),
          { color: "#f0b429", weight: 5, opacity: 0.85 });
        g.addLayer(line);
        const dot = (kind: "free" | "pivot" | "canal") => {
          const bg = kind === "pivot" ? "#0d3b26" : kind === "canal" ? "#2f6fd0" : "#f0b429";
          const shape = kind === "canal" ? "border-radius:3px" : "border-radius:50%";
          return '<div style="width:14px;height:14px;' + shape + ';background:' + bg +
            ';border:2px solid #fff;box-shadow:0 0 0 2px rgba(13,59,38,.55);cursor:grab"></div>';
        };
        pts.forEach((pt, i) => {
          const k0 = kindOf(pt);
          const m = L.marker([pt[1], pt[0]], {
            draggable: true, zIndexOffset: 1200,
            icon: L.divIcon({ className: "", iconSize: [14, 14], iconAnchor: [7, 7], html: dot(k0) }),
          });
          const lab = labels || { pivot: tRef.current("Agganciato al centro del pivot"), canal: tRef.current("Agganciato al canale"), free: tRef.current("Punto libero") };
          m.bindTooltip(k0 === "pivot" ? lab.pivot : k0 === "canal" ? lab.canal : lab.free,
            { direction: "top", offset: [0, -10] });
          m.on("drag", (e) => {
            const ll = (e.target as L.Marker).getLatLng();
            pts[i] = snapTo(ll.lng, ll.lat).p;
            line.setLatLngs(pts.map((q) => [q[1], q[0]] as [number, number]));
          });
          m.on("dragend", (e) => {
            const ll = (e.target as L.Marker).getLatLng();
            const r = snapTo(ll.lng, ll.lat);
            pts[i] = r.p;
            (e.target as L.Marker).setLatLng([r.p[1], r.p[0]]);
            addJoints(); fire(); redraw();
          });
          // Doppio clic o tasto destro: elimina il punto (restano almeno 2 punti).
          const kill = (e: L.LeafletMouseEvent) => {
            L.DomEvent.stop(e);
            if (pts.length <= 2) return;
            pts.splice(i, 1); fire(); redraw();
          };
          m.on("dblclick", kill);
          m.on("contextmenu", kill);
          g.addLayer(m);
        });
        // "+" a metà di ogni tratto: trascinalo (o cliccalo) per aggiungere un punto in mezzo
        for (let i = 0; i < pts.length - 1; i++) {
          const mid = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2];
          const mm = L.marker([mid[1], mid[0]], { draggable: true, zIndexOffset: 1100, icon: midIcon() });
          mm.bindTooltip(tRef.current("Trascina per aggiungere un punto"), { direction: "top", offset: [0, -8] });
          mm.on("drag", (e) => {
            const ll = (e.target as L.Marker).getLatLng();
            line.setLatLngs([...pts.slice(0, i + 1), [ll.lng, ll.lat], ...pts.slice(i + 1)].map((q) => [q[1], q[0]] as [number, number]));
          });
          mm.on("dragend", (e) => {
            const ll = (e.target as L.Marker).getLatLng();
            pts.splice(i + 1, 0, snapTo(ll.lng, ll.lat).p); addJoints(); fire(); redraw();
          });
          mm.on("click", (e) => { L.DomEvent.stop(e); pts.splice(i + 1, 0, mid); fire(); redraw(); });
          g.addLayer(mm);
        }
        line.on("click", (ev: L.LeafletMouseEvent) => {
          const cl = ev.latlng; let best = 0, bd = Infinity;
          for (let i = 0; i < pts.length - 1; i++) {
            const ax = pts[i][0], ay = pts[i][1], bx = pts[i + 1][0], by = pts[i + 1][1];
            const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-12;
            let tt = ((cl.lng - ax) * dx + (cl.lat - ay) * dy) / L2; tt = Math.max(0, Math.min(1, tt));
            const d = (cl.lng - (ax + tt * dx)) ** 2 + (cl.lat - (ay + tt * dy)) ** 2;
            if (d < bd) { bd = d; best = i; }
          }
          pts.splice(best + 1, 0, snapTo(cl.lng, cl.lat).p); fire(); redraw();
        });
        // All'apertura: crea subito i vertici sugli agganci già esistenti.
        // al massimo due passate: linee quasi sovrapposte non devono generare giunti all'infinito
        if (depth < 2 && addJoints()) { fire(); redraw(depth + 1); }
      },
      endPipeEdit() { canalEditRef.current?.clearLayers(); },
      drawCanalManual(cb) {
        const map = mapRef.current; if (!map) return;
        canalManualCbRef.current = cb;
        drawModeRef.current = "canal-manual";
        try { (map as any).pm.enableDraw("Line", { allowSelfIntersection: true }); } catch { /* */ }
      },
      drawPipeManual(cb, snap, snapLines) {
        const map = mapRef.current; if (!map) return;
        pipeManualCbRef.current = cb;
        pipeSnapRef.current = { pts: snap ?? [], lines: snapLines ?? [] };
        drawModeRef.current = "pipe-manual";
        try { (map as any).pm.enableDraw("Line", { allowSelfIntersection: true }); } catch { /* */ }
      },
      drawUndo() {
        const map = mapRef.current; if (!map) return;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const d = (map as any).pm?.Draw;
        for (const name of ["Line", "Polygon", "Rectangle"]) {
          const inst = d?.[name];
          if (inst?._enabled) { try { inst._removeLastVertex?.(); } catch { /* */ } return; }
        }
      },
      drawFinish() {
        const map = mapRef.current; if (!map) return;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const d = (map as any).pm?.Draw;
        for (const name of ["Line", "Polygon", "Rectangle"]) {
          const inst = d?.[name];
          if (inst?._enabled) { try { inst._finishShape?.(); } catch { /* */ } return; }
        }
      },
      drawCancel() {
        const map = mapRef.current; if (!map) return;
        drawModeRef.current = null;
        canalManualCbRef.current = null; roadManualCbRef.current = null; pipeManualCbRef.current = null;
        try { (map as any).pm.disableDraw(); } catch { /* */ }
        try { map.getContainer().style.cursor = ""; } catch { /* */ }
      },
      armPick(cb) {
        pickCbRef.current = cb;
        try { if (mapRef.current) mapRef.current.getContainer().style.cursor = "crosshair"; } catch { /* */ }
      },
      disarmPick() {
        pickCbRef.current = null;
        try { if (mapRef.current) mapRef.current.getContainer().style.cursor = ""; } catch { /* */ }
      },
      getMap() { return mapRef.current; },
      getCenter() {
        const map = mapRef.current; if (!map) return null;
        const c = map.getCenter(); return [c.lng, c.lat];
      },
      setBasemap(kind) {
        const map = mapRef.current; if (!map) return;
        const cfg = BASEMAPS[kind] || BASEMAPS.sat;
        try { if (baseRef.current) map.removeLayer(baseRef.current); } catch { /* */ }
        baseKindRef.current = BASEMAPS[kind] ? kind : "sat";
        baseRef.current = L.tileLayer(cfg.url, { maxZoom: cfg.max, attribution: cfg.attr }).addTo(map);
        try { baseRef.current.bringToBack(); } catch { /* */ }
        fitNativeRef.current?.();
      },
      setMapLabels(on) {
        const map = mapRef.current; if (!map) return;
        if (on && !labelsRef.current) {
          labelsRef.current = L.tileLayer(LABELS_URL, { maxZoom: 20, opacity: 0.9 }).addTo(map);
        } else if (!on && labelsRef.current) {
          try { map.removeLayer(labelsRef.current); } catch { /* */ }
          labelsRef.current = null;
        }
      },
    };
  });

  return <div ref={elRef} className="map-root" aria-label={t("Mappa satellitare")} />;
}
