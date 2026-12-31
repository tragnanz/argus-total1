// Edifici del centro aziendale: dimensionamento di massima da colture, superfici e rese.
// Valori tipici e modificabili. Riferimenti usati:
//  · granaglie in sacchi: volume specifico FAO (mais 1,80 · frumento 1,60 · soia 2,00 m³/t), pile da 5 m;
//    con corsie il magazzino d'esempio FAO da 1.000 t di mais è di 578 m² (0,58 m²/t) → coefficiente 1,6 sulla pila
//  · celle: capacità lorda ~0,25 t/m³ (bins impilati), altezza utile 6 m
//  · area del centro: ingombro della disposizione con 15 m fra gli edifici; deposito gasolio ad almeno 15 m dagli altri edifici (FAO)
import type { YieldCfg } from "@/lib/yields";
export type StoreKind = "grain" | "hay" | "fresh" | "dry" | "shed" | "none";
export type CropInfra = { y: number; store: StoreKind; days: number; keep: number; sv?: number; dens?: number; perm: number; seas: number; haTr: number; fert: number };
const C = (y: number, store: StoreKind, days: number, keep: number, perm: number, seas: number, haTr: number, fert: number, sv?: number, dens?: number): CropInfra => ({ y, store, days, keep, perm, seas, haTr, fert, sv, dens });
// resa t/ha·anno · conservazione · giorni di raccolta · giorni in cella · lavoratori fissi/ha · stagionali di punta/ha · ettari per trattore · concimi kg/ha·anno
export const CROP_INFRA: Record<string, CropInfra> = {
  canna: C(100, "none", 150, 0, 0.02, 0.05, 100, 600),
  mais: C(9, "grain", 30, 0, 0.01, 0.01, 120, 600, 1.8, 0.72),
  medica: C(15, "hay", 90, 0, 0.01, 0.01, 100, 250),
  soia: C(3, "grain", 25, 0, 0.01, 0.01, 120, 250, 2.0, 0.75),
  frumento: C(5, "grain", 25, 0, 0.01, 0.01, 120, 450, 1.6, 0.76),
  orzo: C(4.5, "grain", 25, 0, 0.01, 0.01, 120, 400, 1.7, 0.65),
  riso: C(6, "grain", 30, 0, 0.02, 0.05, 60, 400, 2.0, 0.58),
  sorgo: C(4.5, "grain", 25, 0, 0.01, 0.01, 120, 350, 1.8, 0.72),
  miglio: C(2, "grain", 25, 0, 0.01, 0.02, 120, 200, 1.7, 0.75),
  cereali: C(5, "grain", 25, 0, 0.01, 0.01, 120, 450, 1.6, 0.76),
  pomodoro_ind: C(75, "none", 45, 0, 0.03, 0.1, 40, 700),   // va diretto allo stabilimento: niente magazzino
  pomodoro_tav: C(50, "fresh", 70, 3, 0.15, 0.9, 25, 900),
  ortive: C(40, "fresh", 90, 3, 0.15, 0.8, 25, 900),
  vite_vino: C(10, "none", 25, 0, 0.05, 0.25, 20, 300),
  vite_tavola: C(25, "fresh", 60, 10, 0.2, 0.8, 15, 500),
  olivo: C(5, "shed", 45, 0, 0.03, 0.15, 40, 300),
  olivo_int: C(9, "shed", 45, 0, 0.03, 0.12, 40, 400),
  olivo_sint: C(10, "shed", 30, 0, 0.03, 0.05, 40, 400),
  mandorlo: C(2.5, "dry", 30, 0, 0.03, 0.06, 40, 500, undefined, 0.45),
  nocciolo: C(2.5, "dry", 30, 0, 0.03, 0.06, 40, 400, undefined, 0.45),
  noce: C(4, "dry", 30, 0, 0.03, 0.06, 40, 500, undefined, 0.35),
  pistacchio: C(2, "dry", 25, 0, 0.03, 0.06, 40, 400, undefined, 0.5),
  melo: C(45, "fresh", 45, 5, 0.1, 0.5, 20, 500),
  pero: C(30, "fresh", 40, 5, 0.1, 0.4, 20, 500),
  pesco: C(25, "fresh", 60, 4, 0.1, 0.5, 20, 500),
  albicocco: C(15, "fresh", 40, 4, 0.1, 0.5, 20, 450),
  ciliegio: C(10, "fresh", 30, 4, 0.1, 0.8, 20, 400),
  susino: C(20, "fresh", 50, 5, 0.1, 0.5, 20, 450),
  agrumi: C(30, "fresh", 120, 5, 0.08, 0.35, 30, 700),
  actinidia: C(25, "fresh", 30, 5, 0.1, 0.5, 20, 450),
  avocado: C(10, "fresh", 90, 4, 0.06, 0.25, 40, 500),
  banano: C(35, "fresh", 300, 2, 0.2, 0.3, 40, 900),
  mango: C(12, "fresh", 60, 5, 0.06, 0.25, 40, 500),
  ananas: C(60, "fresh", 200, 4, 0.2, 0.4, 30, 1200),
  // cotone in bioccoli, arachidi in guscio, cacao, caffè, anacardi e datteri: magazzino asciutto; manioca, igname e palma da olio: tettoia
  cotone: C(2.5, "dry", 40, 0, 0.01, 0.1, 100, 350, undefined, 0.15),
  arachide: C(2, "grain", 30, 0, 0.01, 0.05, 100, 150, 3.5, 0.28),
  girasole: C(2.5, "grain", 25, 0, 0.01, 0.01, 120, 250, 2.9, 0.4),
  barbabietola: C(60, "none", 90, 0, 0.01, 0.01, 100, 500),
  colza: C(3, "grain", 20, 0, 0.01, 0.01, 120, 400, 1.8, 0.65),
  patata: C(30, "fresh", 45, 5, 0.04, 0.2, 50, 700),
  cipolla: C(35, "fresh", 45, 5, 0.06, 0.4, 50, 500),
  manioca: C(20, "shed", 120, 0, 0.04, 0.1, 60, 300),
  igname: C(12, "shed", 60, 0, 0.08, 0.3, 60, 300),
  melograno: C(18, "fresh", 45, 5, 0.08, 0.4, 25, 450),
  fico: C(8, "fresh", 45, 2, 0.08, 0.5, 30, 350),
  palma_dattero: C(8, "dry", 60, 0, 0.08, 0.25, 40, 500, undefined, 0.6),
  anacardio: C(1, "dry", 60, 0, 0.02, 0.1, 60, 250, undefined, 0.5),
  papaya: C(40, "fresh", 250, 2, 0.15, 0.3, 40, 900),
  palma_olio: C(15, "shed", 300, 0, 0.08, 0.05, 80, 600),
  cacao: C(0.7, "dry", 120, 0, 0.15, 0.2, 80, 300, undefined, 0.55),
  caffe: C(1.2, "dry", 90, 0, 0.12, 0.5, 60, 500, undefined, 0.6),
  altro: C(10, "fresh", 60, 3, 0.08, 0.3, 40, 400),
};
export type BKind = "grain" | "hay" | "dry" | "shed" | "pack" | "cold" | "box" | "fert" | "chem" | "mach" | "shop" | "fuel" | "office" | "staff" | "gate" | "extra";
export const B_LABEL: Record<BKind, string> = {
  grain: "Magazzino granaglie", hay: "Fienile", dry: "Magazzino prodotti secchi", shed: "Tettoia di ricevimento", pack: "Centro di lavorazione e confezionamento",
  cold: "Celle frigorifere", box: "Magazzino imballaggi", fert: "Magazzino concimi", chem: "Deposito fitofarmaci", mach: "Ricovero macchine", shop: "Officina e ricambi",
  fuel: "Deposito gasolio", office: "Uffici", staff: "Spogliatoi e mensa", gate: "Guardiania", extra: "Altro edificio" };
export const B_COLOR: Record<BKind, string> = {
  grain: "#d97706", hay: "#ca8a04", dry: "#b45309", shed: "#a16207", pack: "#7c3aed", cold: "#0284c7", box: "#8b5cf6", fert: "#65a30d", chem: "#dc2626",
  mach: "#475569", shop: "#64748b", fuel: "#ea580c", office: "#0f766e", staff: "#0d9488", gate: "#334155", extra: "#6b7280" };
// proc = lavorazione e confezionamento in azienda (di base no: il fresco si raccoglie, si raffredda e si carica)
export type InfraPrm = { proc?: boolean; keepPct: number; bag: boolean; peak: number; fertPct: number; perm?: number; seas?: number; tract?: number; clerks?: number };
export const PRM_DEF: InfraPrm = { keepPct: 100, bag: false, peak: 1.5, fertPct: 40 };
export type CropRow = { key: string; ha: number; y: number; days: number; keep: number; cyc?: number };   // cyc: raccolti l'anno (y è la resa di tutto l'anno)
export type Building = { off?: boolean; w?: number; l?: number; lat?: number; lng?: number; az?: number; name?: string };
export type InfraState = { yc?: YieldCfg; all?: boolean; crops: Record<string, Partial<Omit<CropRow, "key">>>; add: string[]; prm: InfraPrm; az: number; b: Record<string, Building> };
export const INFRA_DEF: InfraState = { crops: {}, add: [], prm: PRM_DEF, az: 0, b: {} };
export const kindOf = (id: string): BKind => (id.startsWith("extra") ? "extra" : (id as BKind));

export const PROC_ONLY = ["pack", "box"];   // edifici che esistono solo con la lavorazione
export type Need = { id: BKind; m2: number; crops: string[];   // colture che lo richiedono (vuoto: servizio comune)
  why: { k: "store" | "peak" | "mach" | "ppl" | "tank" | "area" | "fertil"; a: number; b?: number } };
const up = (v: number, s: number) => Math.ceil(v / s) * s;
// arrotonda per eccesso a misure da costruire
const rnd = (v: number) => (v <= 0 ? 0 : v < 100 ? up(v, 5) : v < 500 ? up(v, 10) : v < 2000 ? up(v, 50) : up(v, 100));
export function dims(m2: number): { w: number; l: number } {
  const w = m2 >= 4000 ? 40 : m2 >= 1800 ? 30 : m2 >= 700 ? 20 : m2 >= 250 ? 12 : m2 >= 90 ? 8 : m2 >= 30 ? 5 : 3;
  return { w, l: Math.max(w, Math.ceil(m2 / w)) };
}

export function sizeInfra(rows: CropRow[], p: InfraPrm) {
  const R = rows.filter((r) => r.ha > 0).map((r) => ({ ...r, c: CROP_INFRA[r.key] ?? CROP_INFRA.altro, prod: r.ha * r.y, lot: (r.ha * r.y) / Math.max(1, r.cyc ?? 1) }));   // lot: un raccolto alla volta in magazzino
  const ha = R.reduce((a, r) => a + r.ha, 0), sum = (f: (r: (typeof R)[number]) => number) => R.reduce((a, r) => a + f(r), 0);
  const of = (k: StoreKind) => R.filter((r) => r.c.store === k);
  const keep = Math.max(0, Math.min(100, p.keepPct)) / 100;
  const need: Need[] = [];
  const BY: Partial<Record<BKind, StoreKind[]>> = { grain: ["grain"], hay: ["hay"], dry: ["dry"], shed: p.proc ? ["shed"] : ["shed", "fresh"], pack: ["fresh"], cold: ["fresh"], box: ["fresh"] };
  const put = (id: BKind, m2: number, why: Need["why"]) => {
    if (m2 > 0) need.push({ id, m2: rnd(m2), why, crops: BY[id] ? R.filter((r) => BY[id]!.includes(r.c.store) && r.prod > 0 && (id !== "cold" || r.keep > 0)).map((r) => r.key) : [] }); };
  // granaglie: sacchi in pile da 5 m con corsie (×1,6) oppure sfuse in cumulo medio di 3,5 m (×1,2)
  const gT = of("grain").reduce((a, r) => a + r.lot * keep, 0);
  put("grain", of("grain").reduce((a, r) => a + r.lot * keep * (p.bag ? ((r.c.sv ?? 1.8) / 5) * 1.6 : 1.2 / ((r.c.dens ?? 0.72) * 3.5)), 0), { k: "store", a: gT });
  const hT = of("hay").reduce((a, r) => a + r.prod * keep, 0);            // balloni ~0,18 t/m³ su 5 m, corsie 25%
  put("hay", (hT / (0.18 * 5)) * 1.25, { k: "store", a: hT });
  const dT = of("dry").reduce((a, r) => a + r.prod * keep, 0);            // bins o big-bag su 3,5 m, corsie 50%
  put("dry", of("dry").reduce((a, r) => a + ((r.prod * keep) / ((r.c.dens ?? 0.45) * 3.5)) * 1.5, 0), { k: "store", a: dT });
  const day = (r: (typeof R)[number]) => (r.lot / Math.max(1, r.days)) * Math.max(1, p.peak);
  const sD = of("shed").reduce((a, r) => a + day(r), 0);
  // con lavorazione: linee, ricevimento e spedizione ~25 m² per t/giorno nel picco; celle 0,25 t/m³ su 6 m
  const fD = of("fresh").reduce((a, r) => a + day(r), 0);
  // senza lavorazione il fresco passa da una tettoia (arrivo, cassette, carico): ~10 m² per t/giorno; olive 5
  const sA = sD * 5 + (p.proc ? 0 : fD * 10), sT = sD + (p.proc ? 0 : fD);
  if (sT) put("shed", Math.max(80, sA), { k: "peak", a: sT });
  if (fD) {
    const pk = Math.max(150, fD * 25);
    if (p.proc) put("pack", pk, { k: "peak", a: fD });
    const cT = of("fresh").reduce((a, r) => a + day(r) * Math.max(0, r.keep), 0);
    if (cT > 0) put("cold", Math.max(40, cT / (0.25 * 6)), { k: "store", a: cT });
    if (p.proc) put("box", pk * 0.3, { k: "area", a: pk });
  }
  if (ha > 0) {
    const fT = (sum((r) => r.ha * r.c.fert * (r.cyc ?? 1)) / 1000) * (Math.max(0, p.fertPct) / 100);
    if (p.fertPct > 0) put("fert", Math.max(30, fT / 0.9), { k: "fertil", a: fT });
    put("chem", Math.max(15, sum((r) => r.ha * (r.c.haTr <= 40 ? 0.12 : 0.05))), { k: "area", a: ha });
    const nT = Math.max(1, Math.round(p.tract ?? Math.ceil(sum((r) => r.ha / r.c.haTr)))), nH = Math.ceil(of("grain").reduce((a, r) => a + r.ha, 0) / 500);
    const mM = nT * 60 + nH * 90;                                         // trattore con i suoi attrezzi 60 m², mietitrebbia 90 m²
    put("mach", mM, { k: "mach", a: nT, b: nH });
    put("shop", Math.max(80, mM * 0.15), { k: "area", a: mM });
    const tank = Math.max(1, Math.ceil((sum((r) => r.ha * (r.c.haTr <= 40 ? 180 : 100)) / 1000 / 12)));   // gasolio: un mese di scorta
    put("fuel", 20 + tank * 2, { k: "tank", a: tank });
    const perm = Math.round(p.perm ?? Math.max(2, Math.ceil(sum((r) => r.ha * r.c.perm)))), seas = Math.round(p.seas ?? Math.ceil(sum((r) => r.ha * r.c.seas)));
    const cl = Math.round(p.clerks ?? 2 + Math.floor(perm / 12));
    put("office", Math.max(40, cl * 20), { k: "ppl", a: cl });            // 20 m² a persona con sala riunioni, archivio e servizi
    put("staff", Math.max(30, (perm + seas) * 1.8), { k: "ppl", a: perm + seas });
    put("gate", 15, { k: "area", a: 1 });
    return { need, ha, prod: sum((r) => r.prod), auto: { perm, seas, tract: nT, clerks: cl } };
  }
  return { need, ha: 0, prod: 0, auto: { perm: 0, seas: 0, tract: 0, clerks: 0 } };
}

// rettangolo sul terreno: lato lungo lungo l'azimut az
export function rectRing(b: { lat: number; lng: number; w: number; l: number; az: number }, pad = 0): number[][] {
  const kx = 111320 * Math.cos((b.lat * Math.PI) / 180), ky = 110574, a = (b.az * Math.PI) / 180, s = Math.sin(a), c = Math.cos(a), L = b.l / 2 + pad, W = b.w / 2 + pad;
  const q = [[-L, -W], [L, -W], [L, W], [-L, W], [-L, -W]].map(([u, v]) => [b.lng + (u * s + v * c) / kx, b.lat + (u * c - v * s) / ky]);
  return q;
}
// centro aziendale: edifici in file parallele con 15 m fra l'uno e l'altro; gasolio in un angolo, lontano dagli altri
export function arrange(items: { id: string; w: number; l: number }[], lat: number, lng: number, az: number, gap = 15) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110574, a = (az * Math.PI) / 180, s = Math.sin(a), c = Math.cos(a);
  const S = [...items].sort((x, y) => (x.id === "fuel" ? 1 : 0) - (y.id === "fuel" ? 1 : 0) || y.w - x.w || y.l - x.l);
  const area = S.reduce((t, x) => t + (x.w + gap) * (x.l + gap), 0), max = Math.max(...S.map((x) => x.l), Math.sqrt(area * 1.6));
  const rows: { h: number; len: number; it: { id: string; u: number; w: number; l: number }[] }[] = [];
  for (const x of S) {
    let r = rows[rows.length - 1];
    if (!r || r.len + x.l > max + 0.01) { r = { h: 0, len: 0, it: [] }; rows.push(r); }
    r.it.push({ id: x.id, u: r.len + x.l / 2, w: x.w, l: x.l }); r.len += x.l + gap; r.h = Math.max(r.h, x.w);
  }
  const H = rows.reduce((t, r) => t + r.h + gap, -gap), Lm = Math.max(...rows.map((r) => r.len - gap));
  const out: Record<string, { lat: number; lng: number; az: number }> = {};
  let v = -H / 2;
  for (const r of rows) {
    for (const x of r.it) { const u = x.u - Lm / 2, q = v + x.w / 2; out[x.id] = { lng: lng + (u * s + q * c) / kx, lat: lat + (u * c - q * s) / ky, az }; }
    v += r.h + gap;
  }
  return out;
}
// area da riservare (m²): ingombro della disposizione con 10 m di margine, almeno 2,2 volte il coperto
export function siteArea(items: { id: string; w: number; l: number }[]) {
  if (!items.length) return 0;
  const P = arrange(items, 0, 0, 0), kx = 111320, ky = 110574;
  let x0 = 0, x1 = 0, y0 = 0, y1 = 0;
  for (const b of items) { const x = P[b.id].lng * kx, y = P[b.id].lat * ky; x0 = Math.min(x0, x - b.w / 2); x1 = Math.max(x1, x + b.w / 2); y0 = Math.min(y0, y - b.l / 2); y1 = Math.max(y1, y + b.l / 2); }
  return Math.max((x1 - x0 + 20) * (y1 - y0 + 20), 2.2 * items.reduce((t, b) => t + b.w * b.l, 0));
}
