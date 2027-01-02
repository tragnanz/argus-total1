// Il progetto di Argus Total sulla mappa del telefono: pivot, tubazioni, invasi e dighe, corsi d'acqua, canali, strade,
// aree escluse, fonte d'acqua, edifici ed energia. Gli elementi spenti in ufficio restano spenti.
import type { FieldProject } from "./fieldstore";
import type { CeresItem } from "./ceres";
import { B_LABEL, INFRA_DEF, kindOf } from "./infra";

type LL = [number, number];
export type DesignItem = { k: string; shape: "poly" | "line" | "pt"; ll: LL[] | LL[][]; color: string; weight: number; fill?: number; dash?: string; title: string; info: string[] };
type T = (k: string, v?: Record<string, string | number>) => string;
type Any = Record<string, unknown>;
const ok = (c: unknown): c is number[] => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]);
const flip = (cs: unknown): LL[] => (Array.isArray(cs) ? cs.filter(ok).map((c) => [c[1], c[0]] as LL) : []);

/** Dove stanno fonte, energia ed edifici: nel progetto o, se è diviso per campo, in ogni campo. */
export const sitesOf = (p: FieldProject): Any[] => (Array.isArray(p.settings.sites) && p.settings.sites.length ? (p.settings.sites as Any[]) : [p.settings]);

export function designOf(p: FieldProject, t: T, fmt: (n: number) => string): DesignItem[] {
  const out: DesignItem[] = [], n1 = (v: number) => fmt(Math.round(v * 10) / 10);
  const items = (k: string) => p.layers.filter((l) => l.kind === k).flatMap((l) => ((l.data as { items?: Any[] })?.items ?? [])).filter((x) => x && !x.hidden);
  for (const l of p.layers) if (l.kind === "ceres") out.push(...ceresDesign(((l.data as { items?: CeresItem[] }).items ?? []), t, n1));
  const styles = p.layers.find((l) => l.kind === "styles")?.data as { excl?: Record<string, { name?: string; geom?: { coordinates?: number[][][] } }[]>; hiddenPivots?: Record<string, boolean>; hiddenPipes?: Record<string, boolean> } | undefined;
  // acqua: prima le superfici, così ciò che si progetta sta sopra
  for (const w of items("waters")) {
    const g = w.geojson as { type?: string; coordinates?: unknown } | undefined, own = w.role === "lake" || w.role === "pond", river = w.kind === "river";
    const title = String(w.name || (w.dam ? `${t("Invaso")} D${w.dam}` : own || w.kind === "basin" ? t("Invaso") : w.kind === "canal" ? t("Canale") : t("Corso d'acqua")));
    const info = [Number(w.area_ha) > 0 && g?.type === "Polygon" ? `${n1(Number(w.area_ha))} ha` : "", own && Number(w.depth_m) > 0 ? `${t("Profondità media")}: ${n1(Number(w.depth_m))} m` : ""].filter(Boolean);
    if (g?.type === "Polygon") { const ll = ((g.coordinates as unknown[]) ?? []).map(flip).filter((r) => r.length > 2); if (ll.length) out.push({ k: own ? "invaso" : "acqua", shape: "poly", ll, color: "#1d9bf0", weight: own ? 2.5 : 1.2, fill: own ? 0.4 : 0.25, title, info }); }
    else if (g?.type === "LineString") { const ll = flip(g.coordinates); if (ll.length > 1) out.push({ k: "acqua", shape: "line", ll, color: "#3b9cff", weight: river ? 3 : 2, title, info }); }
  }
  for (const list of Object.values(styles?.excl ?? {})) for (const e of list ?? []) { const ll = (e.geom?.coordinates ?? []).map(flip).filter((r) => r.length > 2); if (ll.length) out.push({ k: "escluso", shape: "poly", ll, color: "#dc2626", weight: 1.6, fill: 0.12, dash: "4,4", title: e.name || t("Area esclusa"), info: [] }); }
  for (const r of items("roads")) { const ll = flip(r.coords); if (ll.length > 1) out.push({ k: "strada", shape: "line", ll, color: "#f5e6c8", weight: 3, title: t("Strada"), info: Number(r.width_m) > 0 ? [`${t("Larghezza")}: ${n1(Number(r.width_m))} m`] : [] }); }
  for (const c of [...items("canals"), ...p.layers.filter((l) => l.kind === "canal").map((l) => l.data as Any)]) { const ll = flip((c.geojson as { coordinates?: unknown } | undefined)?.coordinates); if (ll.length > 1) out.push({ k: "canale", shape: "line", ll, color: "#22d3ee", weight: 3.5, title: t("Canale"), info: Number(c.length_m) > 0 ? [`${fmt(Math.round(Number(c.length_m)))} m`] : [] }); }
  for (const l of p.layers.filter((x) => x.kind === "pivots")) for (const f of ((l.data as { geojson?: { features?: { geometry?: { type: string; coordinates: unknown }; properties?: Any }[] } })?.geojson?.features ?? [])) {
    const q = f.properties ?? {}, g = f.geometry; if (!g) continue;
    if (g.type === "Polygon") {
      if (q.kind === "pivot" && styles?.hiddenPivots?.[String(q.field)]) continue;
      const ll = (g.coordinates as unknown[]).map(flip).filter((r) => r.length > 2); if (!ll.length) continue;
      const r = Number(q.r), info = [r > 0 ? `${t("Raggio")}: ${fmt(Math.round(r))} m` : "", Number(q.q_ls) > 0 ? `${n1(Number(q.q_ls))} l/s` : ""].filter(Boolean);
      out.push({ k: "pivot", shape: "poly", ll, color: "#7dd3fc", weight: 1.8, fill: 0.08, title: "Pivot", info });
      if (q.kind === "pivot" && ok(q.center)) out.push({ k: "centro", shape: "pt", ll: [[q.center[1], q.center[0]]], color: "#7dd3fc", weight: 4, title: t("Centro del pivot"), info });
    } else if (g.type === "LineString") { if (q.kind === "pipe" && styles?.hiddenPipes?.[String(q.field)]) continue; const ll = flip(g.coordinates); if (ll.length > 1) out.push({ k: "tubo", shape: "line", ll, color: "#38bdf8", weight: 2.5, title: t("Tubazione"), info: [] }); }
  }
  for (const st of sitesOf(p)) {
  const fo = st.fonte as { pt?: unknown; name?: string } | undefined;
  if (ok(fo?.pt)) out.push({ k: "fonte", shape: "pt", ll: [flip([fo!.pt])[0]], color: "#2563eb", weight: 8, title: fo?.name || t("Fonte d'acqua"), info: [] });
  const pw = st.power as { pts?: { pt?: unknown; level?: string }[] } | undefined;
  for (const q of pw?.pts ?? []) if (ok(q?.pt)) out.push({ k: "energia", shape: "pt", ll: [flip([q.pt])[0]], color: "#facc15", weight: 7, title: `${t("Energia")} ${q.level ?? ""}`.trim(), info: [] });
  const inf = { ...INFRA_DEF, ...((st.infra as object | undefined) ?? {}) };
  for (const [id, b] of Object.entries(inf.b ?? {})) if (b && !b.off && Number.isFinite(b.lat) && Number.isFinite(b.lng)) out.push({ k: "edificio", shape: "pt", ll: [[b.lat!, b.lng!]], color: "#a16207", weight: 7, title: b.name || t(B_LABEL[kindOf(id)] ?? "Edificio"), info: b.w && b.l ? [`${n1(b.w)} × ${n1(b.l)} m`] : [] });
  }
  // campi nati da una copia: fonte, energia ed edifici nello stesso punto si disegnano una volta sola
  const seen = new Set<string>();
  return out.filter((d) => { if (!["fonte", "energia", "edificio"].includes(d.k)) return true; const k = d.k + JSON.stringify(d.ll); return seen.has(k) ? false : !!seen.add(k); });
}

// ---- progetti di Ceres
const MACH: Record<string, string> = { circle: "Pivot", linear: "Lineare", hippo: "Ippodromo", spray: "Ala piovana", reel: "Rotolone", drip: "Goccia" };
const KIND: Record<string, [label: string, color: string, weight: number, dash?: string]> = {
  pipe_u: ["Tubazione interrata", "#38bdf8", 3], pipe_e: ["Tubazione esterna", "#7dd3fc", 3, "7,5"], pipe_s: ["Tubazione liquame", "#a16207", 3], canal: ["Canale", "#22d3ee", 4], elec_u: ["Cavo elettrico", "#facc15", 2, "4,5"], xing: ["Attraversamento", "#f97316", 5], umb: ["Manichetta", "#a16207", 2.5, "6,5"],
  lateral: ["Dreno", "#86efac", 1.5], collector: ["Collettore", "#22c55e", 3], ditch: ["Fosso", "#b45309", 4], swale: ["Scolina", "#d6a36a", 2, "5,5"],
  pump: ["Pompa", "#2563eb", 8], esrc: ["Energia", "#facc15", 7], trafo: ["Trasformatore", "#eab308", 7], tank: ["Vasca", "#0e7490", 7], resv: ["Invaso", "#1d9bf0", 7], spump: ["Pompa liquame", "#12796b", 7], hydrant: ["Idrante", "#dc2626", 6], filter: ["Filtro", "#0d9488", 7], fert: ["Fertirrigazione", "#7c3aed", 7], gate: ["Paratoia", "#0891b2", 7], sump: ["Pozzetto", "#475569", 6], work: ["Opera", "#a16207", 7] };
const WORK: Record<string, string> = { pivotSet: "Basamento del pivot", vpump: "Pompa", station: "Stazione di pompaggio", pad: "Platea", moto: "Motopompa", gen: "Gruppo elettrogeno", filter: "Filtro", reservoir: "Invaso" };
function ceresDesign(items: CeresItem[], t: T, n1: (v: number) => string): DesignItem[] {
  return items.map((it): DesignItem => {
    const p = it.p, v = (k: string) => Number(p[k] ?? 0), ll = it.g === "poly" ? [it.ll] : it.ll, row = (l: string, x: number, u: string) => (x > 0 ? `${t(l)}: ${n1(x)} ${u}` : ""), info: string[] = [];
    if (it.k === "machine" || it.k === "track" || it.k === "center") {
      const ty = String(p.type), nm = `${p.code} · ${t(MACH[ty] ?? "Pivot")}`;
      info.push(row(ty === "circle" || ty === "hippo" || ty === "linear" ? "Lunghezza della macchina" : "Raggio", v("r"), "m"), row("Percorso", v("len"), "m"), row("Settore", v("deg"), "°"));
      const c = { title: it.k === "center" && ty === "circle" ? `${p.code} · ${t("Centro del pivot")}` : nm, info: info.filter(Boolean) };
      return it.k === "machine" ? { k: "pivot", shape: "poly", ll, color: "#7dd3fc", weight: 1.8, fill: 0.1, ...c } : it.k === "track" ? { k: "percorso", shape: "line", ll, color: "#e0f2fe", weight: 2.5, dash: "8,6", ...c } : { k: "centro", shape: "pt", ll, color: "#7dd3fc", weight: 4, ...c };
    }
    if (it.k === "exist") return { k: "esistente", shape: "poly", ll, color: "#cbd5e1", weight: 1.6, fill: 0.08, dash: "5,5", title: t("Macchina esistente"), info: [row("Raggio", v("r"), "m")].filter(Boolean) };
    if (it.k === "excl" || it.k === "avoid") return { k: "escluso", shape: "poly", ll, color: "#dc2626", weight: 1.6, fill: 0.14, dash: "4,4", title: String(p.name || t("Area esclusa")), info: [] };
    const [label, color, weight, dash] = KIND[it.k] ?? [it.g === "line" ? "Linea" : "Punto", "#94a3b8", it.g === "line" ? 2.5 : 6], drain = it.k === "lateral" || it.k === "collector";
    let title = it.k === "work" ? String(p.name || t(WORK[String(p.type)] ?? label)) : t(label) + (v("n") > 1 || it.k === "hydrant" ? ` ${v("n")}` : ""); if (v("ex")) title += ` (${t("esistente")})`;
    if (it.g === "line") { let d = 0; for (let i = 1; i < it.ll.length; i++) { const [a, b] = [it.ll[i - 1], it.ll[i]]; d += Math.hypot((b[0] - a[0]) * 111320, (b[1] - a[1]) * 111320 * Math.cos((a[0] * Math.PI) / 180)); } info.push(row("Lunghezza", Math.round(d), "m")); }
    if (v("dia")) info.push(`Ø ${n1(v("dia"))} mm${[p.mat, p.pn].filter(Boolean).length ? ` · ${[p.mat, p.pn].filter(Boolean).join(" ")}` : ""}`);
    info.push(row("Sezione", v("sez"), "mm²"), row("Profondità", v("depth"), "m"), drain ? row("Pendenza", v("slope"), "%") : "", row("Portata", v("q"), "m³/h"), row("Prevalenza", v("head"), "m"), v("kva") ? `${n1(v("kva"))} kVA` : "", String(p.note ?? ""));
    return { k: it.k, shape: it.g, ll, color, weight: it.g === "poly" ? 2 : weight, fill: it.g === "poly" ? 0.3 : undefined, dash, title, info: info.filter(Boolean) };
  });
}
