// Archivio locale dell'app da campo (IndexedDB «argus-field»): progetti scaricati, rilievi in coda e foto.
// Lo stesso schema lo legge il service worker (public/sw.js) per inviare i rilievi.
import type { Area, Project, ProjectLayer } from "./api";

export type FieldProject = {
  id: number; name: string; crop?: string | null; client?: string;
  settings: Record<string, unknown>; areas: Area[]; layers: ProjectLayer[];
  savedAt: string;
  tiles?: { n: number; bytes: number; zmin: number; zmax: number; native: number; bbox: number[]; at: string; labels: boolean; want?: number };
  src?: "ceres"; link?: string; vid?: string;   // progetto di Ceres; link: codice del progetto condiviso; vid: variante nell'archivio
  zone?: number[][];   // area di intervento scelta per scaricare la mappa (anello lon/lat)
  // progetto nato sul telefono: finché non è in Argus ha un id negativo e «draft»; poi «was» ricorda il vecchio id
  draft?: { uid: string; client_id?: number; client_name: string; err?: string }; was?: number;
  start?: { lat: number; lng: number };
};
export type RecKind = "note" | "sample" | "boundary" | "zone";
export type FieldRec = {
  uid: string; pid: number; kind: RecKind; data: Record<string, unknown>; photos: string[];
  created: string; state: "pending" | "sent" | "error" | "local";   // local: progetto di Ceres, lo invia la pagina (ceresSync) e non il service worker
  sentAt?: string; err?: string | null; result?: Record<string, unknown>;
};
export type FieldPhoto = { uid: string; pid: number; blob: Blob; mime: string; sent?: boolean; w?: number; h?: number };

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open("argus-field", 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta", { keyPath: "k" });
      if (!d.objectStoreNames.contains("projects")) d.createObjectStore("projects", { keyPath: "id" });
      if (!d.objectStoreNames.contains("outbox")) d.createObjectStore("outbox", { keyPath: "uid" }).createIndex("pid", "pid");
      if (!d.objectStoreNames.contains("photos")) d.createObjectStore("photos", { keyPath: "uid" }).createIndex("pid", "pid");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error); };
  });
  return dbp;
}
function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<T> {
  return db().then((d) => new Promise<T>((res, rej) => {
    const t = d.transaction(store, mode);
    const q = fn(t.objectStore(store));
    t.oncomplete = () => res((q ? q.result : undefined) as T);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error ?? new Error("IndexedDB"));
  }));
}
const getAll = <T,>(s: string) => run<T[]>(s, "readonly", (o) => o.getAll());
const get = <T,>(s: string, k: IDBValidKey) => run<T | undefined>(s, "readonly", (o) => o.get(k));
const put = (s: string, v: unknown) => run<void>(s, "readwrite", (o) => { o.put(v); });
const del = (s: string, k: IDBValidKey) => run<void>(s, "readwrite", (o) => { o.delete(k); });

export const fs = {
  setAuth: (token: string, api: string) => put("meta", { k: "auth", token, api }),
  getMeta: <T,>(k: string) => get<{ k: string } & T>("meta", k),
  setMeta: (k: string, v: Record<string, unknown>) => put("meta", { k, ...v }),
  dropMeta: (k: string) => del("meta", k),
  projects: () => getAll<FieldProject>("projects"),
  project: (id: number) => get<FieldProject>("projects", id),
  saveProject: (p: FieldProject) => put("projects", p),
  dropProject: (id: number) => del("projects", id),
  recs: () => getAll<FieldRec>("outbox"),
  saveRec: (r: FieldRec) => put("outbox", r),
  dropRec: (uid: string) => del("outbox", uid),
  photo: (uid: string) => get<FieldPhoto>("photos", uid),
  savePhoto: (p: FieldPhoto) => put("photos", p),
  dropPhoto: (uid: string) => del("photos", uid),
};

export function newUid(): string {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function projectFrom(p: Project, client: string | undefined, areas: Area[], layers: ProjectLayer[], old?: FieldProject): FieldProject {
  return { id: p.id, name: p.name, crop: p.crop, client, settings: (p.settings ?? {}) as Record<string, unknown>, areas, layers, savedAt: new Date().toISOString(), tiles: old?.tiles, was: old?.was, start: old?.start, zone: old?.zone };
}

// Foto ridotta a max 1920 px (JPEG 0,82): ~300–600 kB invece dei 3–5 MB dell'originale.
export async function shrinkPhoto(file: Blob, max = 1920): Promise<{ blob: Blob; w: number; h: number }> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    cv.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, "image/jpeg", 0.82));
    return blob ? { blob, w, h } : { blob: file, w: 0, h: 0 };
  } catch {
    return { blob: file, w: 0, h: 0 };
  }
}

// ---------------------------------------------------------------- piastrelle della mappa per il campo
export function tileXY(lat: number, lng: number, z: number): [number, number] {
  const n = 2 ** z, r = (lat * Math.PI) / 180;
  return [Math.floor(((lng + 180) / 360) * n), Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n)];
}
export function tilesFor(bbox: number[], zmin: number, zmax: number): { z: number; x: number; y: number }[] {
  const [w, s, e, n] = bbox, out: { z: number; x: number; y: number }[] = [];
  for (let z = zmin; z <= zmax; z++) {
    const [x0, y0] = tileXY(n, w, z), [x1, y1] = tileXY(s, e, z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) out.push({ z, x, y });
  }
  return out;
}
/** Riquadro attorno a terreni e punti importati: è l'area di cui scaricare la mappa. I punti lontani (una fonte a qualche
 *  km) entrano solo se non tolgono dettaglio ai terreni. */
export function boxRing(rings: number[][][], pts: { lat: number; lng: number }[] = []): number[][] {
  const of = (cs: number[][]) => { const x = cs.map((c) => c[0]), y = cs.map((c) => c[1]), m = (a: number[], f: (p: number, q: number) => number) => a.reduce((p, q) => f(p, q)), w = m(x, Math.min), e = m(x, Math.max), s = m(y, Math.min), n = m(y, Math.max); return [[w, s], [e, s], [e, n], [w, n]]; };
  const land = rings.flat(), spots = pts.map((p) => [p.lng, p.lat]);
  if (!land.length) return of(spots);
  if (!spots.length) return of(land);
  const a = of(land), b = of([...land, ...spots]), plan = (z: number[][]) => planTiles({ areas: [], settings: {}, zone: z }, 18, true)!, pa = plan(a), pb = plan(b);
  return pb.zmax >= pa.zmax && pb.count <= MAX_TILES ? b : a;
}
// riquadro dei campi del progetto con un margine (m)
export type Boxed = Pick<FieldProject, "areas" | "settings" | "start" | "zone">;
export function projectBbox(p: Boxed, marginM = 300): number[] | null {
  let w = 180, s = 90, e = -180, n = -90;
  const add = (lng: number, lat: number) => { if (!Number.isFinite(lng) || !Number.isFinite(lat)) return; w = Math.min(w, lng); e = Math.max(e, lng); s = Math.min(s, lat); n = Math.max(n, lat); };
  for (const a of p.areas) for (const ring of a.geojson?.coordinates ?? []) for (const c of ring) add(c[0], c[1]);
  for (const nt of (p.settings.map_notes as { lat: number; lng: number }[] | undefined) ?? []) add(nt.lng, nt.lat);
  for (const c of p.zone ?? []) add(c[0], c[1]);
  // progetto appena creato, ancora vuoto: 700 m attorno al punto di partenza
  if (w > e && p.start) { const k = 700 / 111_320; add(p.start.lng - k / Math.cos((p.start.lat * Math.PI) / 180), p.start.lat - k); add(p.start.lng + k / Math.cos((p.start.lat * Math.PI) / 180), p.start.lat + k); }
  if (w > e) return null;
  const dLat = marginM / 111_320, dLng = marginM / (111_320 * Math.cos((((s + n) / 2) * Math.PI) / 180));
  return [w - dLng, s - dLat, e + dLng, n + dLat];
}

// Piastrelle da scaricare: più si allarga la vista, più ampio il contorno (3 km ai livelli bassi, 800 m ai medi, 300 m al
// dettaglio). Se sono troppe si rinuncia ai livelli più fitti. onlyCount: solo il numero, per la stima.
export const MAX_TILES = 6000;
export function planTiles(p: Boxed, native: number, onlyCount = false): { zmin: number; zmax: number; count: number; list: { z: number; x: number; y: number }[] } | null {
  const bb = projectBbox(p); if (!bb) return null;
  const zmin = 12, wide = projectBbox(p, 3000) ?? bb, mid = projectBbox(p, 800) ?? bb;
  const parts = (zx: number): [number[], number, number][] => [[wide, zmin, 14], [mid, 15, Math.min(16, zx)], ...(zx >= 17 ? [[bb, 17, zx] as [number[], number, number]] : [])];
  const num = (zx: number) => parts(zx).reduce((a, [b, z0, z1]) => { for (let z = z0; z <= z1; z++) { const [x0, y0] = tileXY(b[3], b[0], z), [x1, y1] = tileXY(b[1], b[2], z); a += (x1 - x0 + 1) * (y1 - y0 + 1); } return a; }, 0);
  let zmax = Math.max(15, Math.min(18, native));
  while (zmax > 15 && num(zmax) > MAX_TILES) zmax--;
  return { zmin, zmax, count: num(zmax), list: onlyCount ? [] : parts(zmax).flatMap(([b, z0, z1]) => tilesFor(b, z0, z1)) };
}

// ---------------------------------------------------------------- geometria
export function ringAreaHa(ring: number[][]): number {
  if (ring.length < 3) return 0;
  const R = 6371008.8;
  let t = 0;
  for (let i = 0; i < ring.length; i++) {
    const [l1, p1] = ring[i], [l2, p2] = ring[(i + 1) % ring.length];
    t += ((l2 - l1) * Math.PI / 180) * (2 + Math.sin(p1 * Math.PI / 180) + Math.sin(p2 * Math.PI / 180));
  }
  return Math.abs((t * R * R) / 2) / 10_000;
}
export function distM(a: [number, number], b: [number, number]): number {
  const R = 6371008.8, r = Math.PI / 180;
  const dLat = (b[1] - a[1]) * r, dLng = (b[0] - a[0]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export function pathLenM(pts: number[][]): number {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += distM(pts[i - 1] as [number, number], pts[i] as [number, number]);
  return L;
}
