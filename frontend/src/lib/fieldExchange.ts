// Scambio fra Argus Campo, Argus Total e Argus Origin: gli stessi terreni e punti, in memoria o in un file
// (GeoJSON o KML). Nel file ogni elemento dice da dove viene, così Total rimette campi, famiglie e punti al loro posto.
import type { Area, Polygon } from "./api";
import { kml as kmlToGeojson } from "@tmcw/togeojson";
import JSZip from "jszip";
import { ringAreaHa, type FieldProject, type FieldRec } from "./fieldstore";

export type Land = { nome: string; geo: Polygon; ha: number; key?: string; dentro?: string; tipo?: "area" | "campo" | "commento" };
export type Spot = { lat: number; lng: number; nome: string; nota: string; colore?: string; tipo?: "punto" | "campione"; fuid?: string };
export type Exchange = { nome: string; lands: Land[]; spots: Spot[] };

export const polyHa = (g: Polygon) => Math.max(0, g.coordinates.reduce((a, r, i) => a + (i ? -1 : 1) * ringAreaHa(r), 0));
type Note = { lat: number; lng: number; title?: string; note?: string; color?: string; fuid?: string; ring?: number[][]; holes?: number[][][]; ha?: number };
type Smp = { id: string | number; lat: number; lon: number; field?: Record<string, unknown> };
const obsText = (o: Record<string, unknown>, t: (k: string) => string) => [o.depth_cm != null && o.depth_cm !== "" ? `${o.depth_cm} cm` : "", o.texture ? t(String(o.texture)) : "", o.moist ? t(String(o.moist)) : "", o.ph != null && o.ph !== "" ? `pH ${o.ph}` : "", o.note].filter(Boolean).join(" · ");

/** Terreni e punti di un progetto, compresi i rilievi ancora sul telefono. */
export function collect(p: { name: string; areas: Area[]; settings?: Record<string, unknown>; savedAt?: string; id?: number; was?: number; src?: string }, recs: FieldRec[], t: (k: string) => string): Exchange {
  const lands: Land[] = [], spots: Spot[] = [], st = p.settings ?? {};
  const parents = new Set(p.areas.map((a) => a.parent_area_id).filter((x) => x != null)), zones = new Set(recs.filter((r) => r.kind === "zone").map((r) => Number(r.result?.area_id)));
  for (const a of p.areas) if (a.kind !== "macro" && a.geojson?.coordinates?.[0]?.length > 3)
    lands.push({ nome: a.name, geo: a.geojson, ha: a.area_ha ?? polyHa(a.geojson), key: `a${a.id}`, ...(a.parent_area_id != null ? { dentro: `a${a.parent_area_id}` } : {}), tipo: parents.has(a.id) || zones.has(a.id) ? "area" : "campo" });
  const closeR = (r: number[][]) => [...r, r[0]];
  // commenti con una forma: confini rilevati su un progetto arrivato dall'ufficio
  for (const n of (st.map_notes as Note[] | undefined) ?? []) if (n.ring && n.ring.length >= 3) { const geo: Polygon = { type: "Polygon", coordinates: [n.ring, ...(n.holes ?? [])].map(closeR) };
    lands.push({ nome: n.title || t("Campo rilevato"), geo, ha: n.ha ?? polyHa(geo), key: n.fuid, tipo: "commento" }); }
  const own = p.src !== "ceres" && (p.was != null || (p.id ?? 0) < 0);   // nato su questo telefono: i confini sono i suoi campi
  for (const n of (st.map_notes as Note[] | undefined) ?? []) if (!n.ring && Number.isFinite(n.lat) && Number.isFinite(n.lng)) spots.push({ lat: n.lat, lng: n.lng, nome: n.title || t("Punto"), nota: n.note ?? "", colore: n.color, tipo: "punto", fuid: n.fuid });
  for (const v of Object.values((st.soil_study as Record<string, { samples?: Smp[] }> | undefined) ?? {})) for (const s of v?.samples ?? [])
    if (s.field && Number.isFinite(s.lat) && Number.isFinite(s.lon)) spots.push({ lat: Number(s.field.lat ?? s.lat), lng: Number(s.field.lon ?? s.lon), nome: `${t("Campione")} ${s.id}`, nota: obsText(s.field, t), colore: "#ca8a04", tipo: "campione", fuid: String(s.field.fuid ?? "") || undefined });
  const haveA = new Set(p.areas.map((a) => a.id)), haveF = new Set([...spots.map((s) => s.fuid), ...lands.map((l) => l.key)].filter(Boolean));
  for (const r of recs) {
    if (r.kind === "zone" || r.kind === "boundary") {
      if (haveF.has(r.uid) || r.state === "sent" && (haveA.has(Number(r.result?.area_id)) || (r.sentAt && p.savedAt && r.sentAt < p.savedAt))) continue;   // già nel progetto, o tolto in ufficio
      const ring = (r.data.ring as number[][] | undefined) ?? []; if (ring.length < 3) continue;
      const geo: Polygon = { type: "Polygon", coordinates: [[...ring, ring[0]], ...((r.data.holes as number[][][] | undefined) ?? []).map((h) => [...h, h[0]])] };
      lands.push({ nome: String(r.data.name || t(r.kind === "zone" ? "Area di intervento" : "Campo rilevato")), geo, ha: polyHa(geo), key: r.uid, tipo: r.kind === "zone" ? "area" : own ? "campo" : "commento" });
    } else {
      if (haveF.has(r.uid) || (r.state === "sent" && r.sentAt && p.savedAt && r.sentAt < p.savedAt)) continue;
      const lat = Number(r.data.lat), lng = Number(r.kind === "note" ? r.data.lng : r.data.lon); if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      spots.push({ lat, lng, nome: String(r.data.title || t("Punto")), nota: r.kind === "note" ? String(r.data.note ?? "") : obsText(r.data, t), colore: r.kind === "note" ? String(r.data.color || "#2563eb") : "#ca8a04", tipo: r.kind === "note" ? "punto" : "campione", fuid: r.uid });
    }
  }
  return { nome: p.name, lands, spots };
}
export const exchangeOf = (p: FieldProject, recs: FieldRec[], t: (k: string) => string) => collect(p, recs, t);
/** I terreni da valutare: i campi; se non ce ne sono, le aree che dovrebbero contenerli. */
export const toEvaluate = (x: Exchange): Land[] => { const c = x.lands.filter((l) => l.tipo !== "area"); return c.length ? c : x.lands; };

const landProps = (l: Land) => ({ name: l.nome, ettari: +l.ha.toFixed(2), argus: "campo", tipo: l.tipo ?? "campo", key: l.key ?? "", ...(l.dentro ? { dentro: l.dentro } : {}) });
const spotProps = (s: Spot) => ({ name: s.nome, nota: s.nota, argus: "campo", tipo: s.tipo ?? "punto", colore: s.colore ?? "", ...(s.fuid ? { fuid: s.fuid } : {}) });
export function toGeoJSON(x: Exchange): string {
  return JSON.stringify({ type: "FeatureCollection", name: x.nome, features: [
    ...x.lands.map((l) => ({ type: "Feature", properties: landProps(l), geometry: l.geo })),
    ...x.spots.map((s) => ({ type: "Feature", properties: spotProps(s), geometry: { type: "Point", coordinates: [s.lng, s.lat] } }))] });
}
/** KMZ con le foto dei rilievi: si vedono toccando il punto in Google Earth. */
export async function toKMZ(x: Exchange, photos: Record<string, { name: string; blob: Blob }[]>): Promise<Blob> {
  const z = new JSZip(); z.file("doc.kml", toKML(x, photos));
  for (const f of Object.values(photos).flat()) z.file(`foto/${f.name}`, f.blob);
  return z.generateAsync({ type: "blob", mimeType: "application/vnd.google-earth.kmz" });
}
export function toKML(x: Exchange, photos: Record<string, { name: string }[]> = {}): string {
  // eslint-disable-next-line no-control-regex
  const e = (s: unknown) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c] as string));
  const ring = (r: number[][]) => `<LinearRing><coordinates>${r.map((c) => `${c[0]},${c[1]}`).join(" ")}</coordinates></LinearRing>`;
  const ext = (o: Record<string, unknown>) => `<ExtendedData>${Object.entries(o).filter(([k]) => k !== "name").map(([k, v]) => `<Data name="${k}"><value>${e(v)}</value></Data>`).join("")}</ExtendedData>`;
  return `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${e(x.nome)}</name><Style id="c"><LineStyle><color>ff8ad946</color><width>3</width></LineStyle><PolyStyle><color>4046d98a</color></PolyStyle></Style><Style id="z"><LineStyle><color>ff3d97e8</color><width>3</width></LineStyle><PolyStyle><fill>0</fill></PolyStyle></Style>`
    + x.lands.map((l) => `<Placemark><name>${e(l.nome)}</name><styleUrl>#${l.tipo === "area" ? "z" : "c"}</styleUrl>${ext(landProps(l))}<Polygon>${l.geo.coordinates.map((r, i) => (i ? `<innerBoundaryIs>${ring(r)}</innerBoundaryIs>` : `<outerBoundaryIs>${ring(r)}</outerBoundaryIs>`)).join("")}</Polygon></Placemark>`).join("")
    + x.spots.map((s) => `<Placemark><name>${e(s.nome)}</name><description>${e(s.nota + (photos[s.fuid ?? ""] ?? []).map((f) => `<br><img src="foto/${f.name}" width="480">`).join(""))}</description>${ext(spotProps(s))}<Point><coordinates>${s.lng},${s.lat}</coordinates></Point></Placemark>`).join("") + "</Document></kml>";
}

/** Legge un GeoJSON, KML o KMZ: di Argus Campo, di Argus Origin o di un altro programma. */
export async function readExchange(file: File): Promise<Exchange & { from: "campo" | "origin" | "altro" }> {
  const nome = file.name.replace(/\.(geo)?json$|\.km[lz]$/i, ""), low = file.name.toLowerCase();
  let text = "";
  if (low.endsWith(".kmz")) { const z = await JSZip.loadAsync(await file.arrayBuffer()), k = Object.keys(z.files).find((n) => n.toLowerCase().endsWith(".kml")); text = k ? await z.files[k].async("text") : ""; }
  else text = await file.text();
  type F = { geometry?: { type: string; coordinates: unknown; geometries?: F["geometry"][] } | null; properties?: Record<string, unknown> | null };
  let feats: F[] = [];
  try {
    const g = (/^\s*</.test(text) ? kmlToGeojson(new DOMParser().parseFromString(text, "text/xml")) : JSON.parse(text.replace(/^\ufeff/, ""))) as { type?: string; features?: F[] } & F;
    feats = g?.type === "FeatureCollection" ? g.features ?? [] : g?.type === "Feature" ? [g] : g?.type ? [{ geometry: g as unknown as F["geometry"], properties: {} }] : [];
  } catch { /* file non leggibile */ }
  const lands: Land[] = [], spots: Spot[] = []; let campo = false, origin = /<name>Argus Origin<\/name>/.test(text);
  const ok = (c: unknown): c is number[] => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]) && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90;
  for (const f of feats) {
    const p = f.properties ?? {}, nm = String(p.name ?? p.Name ?? p.NAME ?? "").trim();
    if (p.argus === "campo") campo = true;
    if (p.punteggio != null && p.ettari != null) origin = true;
    for (const g of f.geometry?.type === "GeometryCollection" ? f.geometry.geometries ?? [] : [f.geometry]) {
      const polys = g?.type === "Polygon" ? [g.coordinates as number[][][]] : g?.type === "MultiPolygon" ? (g.coordinates as number[][][][]) : [];
      polys.forEach((rs, i) => {
        const cs = (rs ?? []).map((r) => r.filter(ok).map((c) => [c[0], c[1]])).filter((r) => r.length > 3); if (!cs.length) return;
        const geo: Polygon = { type: "Polygon", coordinates: cs };
        lands.push({ nome: (polys.length > 1 && nm ? `${nm} ${i + 1}` : nm), geo, ha: polyHa(geo), ...(p.key ? { key: String(p.key) } : {}), ...(p.dentro ? { dentro: String(p.dentro) } : {}), ...(p.tipo === "area" || p.tipo === "campo" || p.tipo === "commento" ? { tipo: p.tipo } : {}) });
      });
      if (g?.type === "Point" && ok(g.coordinates)) { const d = p.nota ?? p.description ?? ""; spots.push({ lng: g.coordinates[0], lat: g.coordinates[1], nome: nm, nota: String(typeof d === "object" ? (d as { value?: string })?.value ?? "" : d).slice(0, 2000), ...(p.colore ? { colore: String(p.colore) } : {}), ...(p.tipo === "campione" ? { tipo: "campione" as const } : {}), ...(p.fuid ? { fuid: String(p.fuid) } : {}) }); }
    }
  }
  return { nome, lands, spots, from: campo ? "campo" : origin ? "origin" : "altro" };
}

/** Consegna il file: sul telefono apre la condivisione (email, WhatsApp, Drive…), altrimenti lo scarica. */
export async function deliver(name: string, text: string | Blob, mime: string): Promise<boolean> {
  const safe = name.replace(/[^\p{L}\p{N} ._-]+/gu, " ").replace(/\s+/g, " ").trim() || "argus-campo", ext = mime.includes("csv") ? "csv" : mime.includes("gpx") ? "gpx" : mime.includes("kmz") ? "kmz" : mime.includes("kml") ? "kml" : "geojson", file = new File([text], `${safe}.${ext}`, { type: mime });
  const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
  if (/Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) {
    try { if (nav.canShare?.({ files: [file] })) { await nav.share({ files: [file], title: name }); return true; } } catch (e) { if ((e as Error).name === "AbortError") return false; }
  }
  const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = file.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  return true;
}
