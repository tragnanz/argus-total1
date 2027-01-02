// Preparazione del terreno: da campi coltivati o non coltivati, e secondo quanto si vuole essere invasivi,
// i passaggi per arrivare alla semina. Valori di partenza indicativi, tutti modificabili.
export type Start = "colt" | "inc";
export type Veg = "erba" | "arb" | "alb";
export type StepId = "fell" | "mulch" | "rake" | "rip" | "plough" | "disc" | "rake2" | "level" | "bar" | "amend" | "finish" | "roll";
export type StepOv = { on?: boolean; n?: number; d?: number; ha?: number; rate?: number };
export type LandPrepState = { start: Start | ""; veg: Veg; lev: 1 | 2 | 3; base: "field" | "pivot"; by: Record<string, Start>; ov: Record<string, StepOv>; trac: number; hday: number };
export const PREP_DEF: LandPrepState = { start: "", veg: "arb", lev: 2, base: "field", by: {}, ov: {}, trac: 2, hday: 10 };

// u: cosa misura d (profondità in cm, terra in m³/ha, niente) · rate: ha/h per passata con trattori da 300-400 CV (m³/h per il livellamento)
export const STEPS: { id: StepId; label: string; u: "cm" | "m3" | ""; d: number; rate: number }[] = [
  { id: "fell", label: "Abbattimento ed estirpazione delle ceppaie", u: "", d: 0, rate: 0.5 },
  { id: "mulch", label: "Trinciatura di erba, arbusti e residui", u: "", d: 0, rate: 2 },
  { id: "rake", label: "Rastrellatura di rami e radici", u: "", d: 0, rate: 2 },
  { id: "rip", label: "Ripuntatura", u: "cm", d: 40, rate: 2 },
  { id: "plough", label: "Aratura", u: "cm", d: 35, rate: 1.5 },
  { id: "disc", label: "Erpice a dischi pesante", u: "cm", d: 20, rate: 3.2 },
  { id: "rake2", label: "Raccolta delle radici riportate in superficie", u: "", d: 0, rate: 2.5 },
  { id: "level", label: "Livellamento con lama laser o GPS", u: "m3", d: 60, rate: 150 },
  { id: "bar", label: "Barra livellatrice", u: "", d: 0, rate: 4 },
  { id: "amend", label: "Correzione e concimazione di fondo", u: "", d: 0, rate: 8 },
  { id: "finish", label: "Erpicatura di affinamento", u: "cm", d: 10, rate: 5 },
  { id: "roll", label: "Rullatura", u: "", d: 0, rate: 6 },
];

type P = Partial<Record<StepId, [n: number, d?: number]>>;
// passate e profondità consigliate per i tre gradi: leggero, medio, profondo
function preset(start: Start, veg: Veg, lev: 1 | 2 | 3): P {
  if (start === "colt") return ([
    { mulch: [1], disc: [1, 12], bar: [1], finish: [1, 8] },
    { mulch: [1], rip: [1, 40], disc: [1, 15], level: [1, 40], amend: [1], finish: [1, 10], roll: [1] },
    { mulch: [1], rip: [1, 60], plough: [1, 35], disc: [2, 20], level: [1, 150], amend: [1], finish: [2, 10], roll: [1] },
  ] as P[])[lev - 1];
  const wood: P = veg === "alb" ? { fell: [1], rake: [1] } : veg === "arb" ? { mulch: [1], ...(lev > 1 ? { rake: [1] } : {}) } : { mulch: [1] };
  const roots: P = veg === "erba" || lev === 1 ? {} : { rake2: [lev === 3 && veg === "alb" ? 2 : 1] };
  return { ...wood, ...roots, ...([
    { disc: [1, 15], bar: [1], finish: [1, 8] },
    { rip: [1, 40], disc: [2, 20], level: [1, 60], amend: [1], finish: [1, 10], roll: [1] },
    { rip: [1, 60], disc: [3, 25], level: [1, 200], amend: [1], finish: [2, 10], roll: [1] },
  ] as P[])[lev - 1] };
}

export type PrepField = { key: string; name: string; ha: number; wood: number | null };   // wood: ettari di alberi rilevati, null se non cercati
export type PrepRow = { id: StepId; key: string; label: string; u: "cm" | "m3" | ""; on: boolean; n: number; d: number; ha: number; rate: number; m3: number; h: number; mod: boolean };
export type PrepGroup = { start: Start; fields: PrepField[]; ha: number; rows: PrepRow[]; h: number; m3: number };

export const startOf = (s: LandPrepState, key: string): Start | "" => (s.start ? s.by[key] ?? s.start : "");

export function prepGroups(s: LandPrepState, fields: PrepField[]): PrepGroup[] {
  if (!s.start) return [];
  return (["inc", "colt"] as Start[]).map((start) => {
    const F = fields.filter((f) => startOf(s, f.key) === start), ha = F.reduce((a, f) => a + f.ha, 0), ps = preset(start, s.veg, s.lev);
    const seen = F.some((f) => f.wood != null), wood = F.reduce((a, f) => a + Math.min(f.ha, f.wood ?? f.ha), 0);
    const rows = STEPS.filter((d) => start === "inc" || !["fell", "rake", "rake2"].includes(d.id)).map((d): PrepRow => {
      const key = `${start}.${d.id}`, o = s.ov[key] ?? {}, p = ps[d.id];
      const on = o.on ?? !!p, n = d.u === "m3" ? 1 : o.n ?? p?.[0] ?? 1, dd = d.u ? o.d ?? p?.[1] ?? d.d : 0;
      // gli alberi si tolgono solo dove ci sono, se il rilevamento li ha trovati
      const a = o.ha ?? (d.id === "fell" && seen && wood > 0 ? wood : ha), rate = o.rate ?? d.rate;
      const m3 = d.u === "m3" ? a * dd : 0;
      return { id: d.id, key, label: d.label, u: d.u, on, n, d: dd, ha: a, rate, m3, h: rate > 0 ? (d.u === "m3" ? m3 : a * n) / rate : 0, mod: Object.keys(o).length > 0 };
    });
    const act = rows.filter((r) => r.on);
    return { start, fields: F, ha, rows, h: act.reduce((x, r) => x + r.h, 0), m3: act.reduce((x, r) => x + r.m3, 0) };
  }).filter((g) => g.fields.length > 0);
}
export const prepDays = (s: LandPrepState, h: number) => (s.trac > 0 && s.hday > 0 ? h / (s.trac * s.hday) : 0);

export const START_LABEL: Record<Start, string> = { colt: "Campi già coltivati", inc: "Campi non coltivati" };
export const LEV_LABEL = { 1: "Leggero", 2: "Medio", 3: "Profondo" } as const;
export const VEG_LABEL: Record<Veg, string> = { erba: "Erba", arb: "Arbusti", alb: "Alberi" };
export const LEV_TEXT: Record<1 | 2 | 3, string> = {
  1: "Si lavora solo lo strato superficiale: meno costi ed erosione, ma restano compattamento e dislivelli.",
  2: "Si rompe lo strato compatto e si tolgono i dislivelli piccoli, senza rovesciare il terreno.",
  3: "Lavorazione completa fino a 60 cm: il letto di semina è il più uniforme, ma aumentano costi, rischio di erosione e terra poco fertile riportata in superficie.",
};

/** Stato salvato → stato valido (i progetti di prima non hanno niente). */
export function readPrep(v: unknown): LandPrepState {
  const o = (v && typeof v === "object" ? v : {}) as Partial<LandPrepState>;
  return { ...PREP_DEF, ...o, start: o.start === "colt" || o.start === "inc" ? o.start : "", veg: o.veg && VEG_LABEL[o.veg] ? o.veg : "arb", lev: o.lev === 1 || o.lev === 3 ? o.lev : 2,
    base: o.base === "pivot" ? "pivot" : "field", by: o.by ?? {}, ov: o.ov ?? {} };
}
