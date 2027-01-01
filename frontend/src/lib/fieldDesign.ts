// Il progetto di Argus Total sulla mappa del telefono: pivot, tubazioni, invasi e dighe, corsi d'acqua, canali, strade,
// aree escluse, fonte d'acqua, edifici ed energia. Gli elementi spenti in ufficio restano spenti.
import type { FieldProject } from "./fieldstore";
import { B_LABEL, INFRA_DEF, kindOf } from "./infra";

type LL = [number, number];
export type DesignItem = { k: string; shape: "poly" | "line" | "pt"; ll: LL[] | LL[][]; color: string; weight: number; fill?: number; dash?: string; title: string; info: string[] };
type T = (k: string, v?: Record<string, string | number>) => string;
type Any = Record<string, unknown>;
const ok = (c: unknown): c is number[] => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]);
const flip = (cs: unknown): LL[] => (Array.isArray(cs) ? cs.filter(ok).map((c) => [c[1], c[0]] as LL) : []);

export function designOf(p: FieldProject, t: T, fmt: (n: number) => string): DesignItem[] {
  const out: DesignItem[] = [], n1 = (v: number) => fmt(Math.round(v * 10) / 10);
  const items = (k: string) => p.layers.filter((l) => l.kind === k).flatMap((l) => ((l.data as { items?: Any[] })?.items ?? [])).filter((x) => x && !x.hidden);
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
  const fo = p.settings.fonte as { pt?: unknown; name?: string } | undefined;
  if (ok(fo?.pt)) out.push({ k: "fonte", shape: "pt", ll: [flip([fo!.pt])[0]], color: "#2563eb", weight: 8, title: fo?.name || t("Fonte d'acqua"), info: [] });
  const pw = p.settings.power as { pts?: { pt?: unknown; level?: string }[] } | undefined;
  for (const q of pw?.pts ?? []) if (ok(q?.pt)) out.push({ k: "energia", shape: "pt", ll: [flip([q.pt])[0]], color: "#facc15", weight: 7, title: `${t("Energia")} ${q.level ?? ""}`.trim(), info: [] });
  const inf = { ...INFRA_DEF, ...((p.settings.infra as object | undefined) ?? {}) };
  for (const [id, b] of Object.entries(inf.b ?? {})) if (b && !b.off && Number.isFinite(b.lat) && Number.isFinite(b.lng)) out.push({ k: "edificio", shape: "pt", ll: [[b.lat!, b.lng!]], color: "#a16207", weight: 7, title: b.name || t(B_LABEL[kindOf(id)] ?? "Edificio"), info: b.w && b.l ? [`${n1(b.w)} × ${n1(b.l)} m`] : [] });
  return out;
}
