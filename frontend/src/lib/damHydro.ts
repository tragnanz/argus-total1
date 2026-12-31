// Troppo pieno (portata, scolo) e piccolo idroelettrico di una diga in terra: calcoli di massima.
import type * as api from "@/lib/api";

const G = 9.81;
/** Portata della soglia (m³/s) con l'acqua a 30 cm dal coronamento: soglia larga in terra protetta, Q = 1,7·L·h^1,5. */
export const sillQ = (w: number, fb: number) => 1.7 * w * Math.pow(Math.max(0, fb - 0.3), 1.5);

/** Scolo a trapezio (scarpe 1,5:1, pietrame n = 0,035): tirante, velocità e protezione del fondo per la portata della soglia. */
export function chute(q: number, bw: number, slopePct: number) {
  const s = Math.max(0.003, slopePct / 100), n = 0.035; let lo = 0.01, hi = 6;
  for (let i = 0; i < 50; i++) { const y = (lo + hi) / 2, A = (bw + 1.5 * y) * y, P = bw + 2 * y * Math.sqrt(3.25); if ((A * Math.pow(A / P, 2 / 3) * Math.sqrt(s)) / n < q) lo = y; else hi = y; }
  const y = (lo + hi) / 2, v = q / Math.max(0.01, (bw + 1.5 * y) * y);
  return { y, v, lining: v < 1.2 ? "grass" : v < 3 ? "riprap" : v < 5 ? "gabion" : "steps" } as { y: number; v: number; lining: "grass" | "riprap" | "gabion" | "steps" };
}
export const LINING: Record<string, string> = { grass: "fondo inerbito", riprap: "fondo in pietrame", gabion: "gabbioni o pietrame cementato", steps: "gradoni in gabbioni o calcestruzzo, con vasca di smorzamento al piede" };
export const SPILL_NAME: Record<string, string> = { L: "Sponda sinistra", R: "Sponda destra", S: "Sella lontana dalla diga", M: "Punto scelto da te" };
export const chuteW = (w: number) => Math.max(3, 0.4 * w);
/** Scavo di soglia (20 m nel senso della corrente) e scolo con la larghezza scelta, m³. */
export const spillVol = (o: api.SpillOpt, w: number, zFsl: number) => w * 20 * (Math.max(0, o.zs - zFsl) + 0.5) + chuteW(w) * o.s1 + 1.5 * o.s2;
export const spillOf = (sp: api.DamSpill | undefined): api.SpillOpt | null => sp?.opts.find((o) => o.k === sp.k) ?? null;

const SEC = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31].map((d) => d * 86400);
const ETA = 0.65;            // turbina, generatore e perdite in condotta di un piccolo impianto
export type HydroRes = { ok: "good" | "small" | "no"; head: number; q: number; kW: number; kWh: number; hours: number; month: number[]; turbine: "screw" | "prop" | "banki" | "pat"; fromIrr: number };
/** Energia mese per mese dall'acqua che sfiora e, se scende a gravità, da quella che va a irrigare. */
export function hydro(h: number, vmax: number, store: number[], spill: number[], draw: number[] | null, useDraw: boolean): HydroRes {
  const lev = (v: number) => h * Math.cbrt(Math.max(0, Math.min(1, v / Math.max(1, vmax))));      // altezza dell'acqua alla diga
  const H = store.map((v, i) => (lev(v) + lev(store[(i + 11) % 12])) / 2);
  const V = store.map((_, i) => (spill[i] ?? 0) + (useDraw ? draw?.[i] ?? 0 : 0));
  const en = (q: number) => V.map((v, i) => (H[i] >= 1.5 ? (Math.min(v, q * SEC[i]) * H[i] * G * ETA) / 3600 : 0));   // kWh
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0), full = sum(en(1e9));
  let q = 0; const qm = Math.max(...V.map((v, i) => v / SEC[i]), 0);
  for (let k = 1; k <= 60; k++) { q = (qm * k) / 60; if (sum(en(q)) >= 0.75 * full) break; }       // turbina che raccoglie il 75%: più grande lavorerebbe poche settimane
  const month = en(q), kWh = sum(month), w = sum(V.map((v, i) => (H[i] >= 1.5 ? Math.min(v, q * SEC[i]) : 0)));
  const head = w > 0 ? kWh / ((w * G * ETA) / 3600) : 0, kW = G * ETA * q * head;
  return { ok: h >= 4 && kW >= 5 ? "good" : h >= 2.5 && kW >= 1 ? "small" : "no", head, q, kW, kWh, hours: kW > 0 ? kWh / kW : 0, month,
    turbine: q < 0.05 ? "pat" : head < 3.5 ? "screw" : q > 0.8 ? "prop" : "banki", fromIrr: sum(V) > 0 && useDraw ? sum(draw ?? []) / sum(V) : 0 };
}
export const TURBINE: Record<HydroRes["turbine"], string> = { screw: "coclea idraulica", prop: "turbina a elica (Kaplan semplice)", banki: "turbina a flusso incrociato (Banki)", pat: "pompa usata come turbina" };
