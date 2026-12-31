// Calendario colturale: durata del ciclo, mese di semina (o ripresa vegetativa) e mesi di raccolta.
//  · annuali: durata delle fasi FAO-56 (tab. 11), più corta ai tropici; semina dal clima del luogo, raccolta = semina + ciclo;
//  · perenni: mesi tipici dell'emisfero nord, spostati di sei mesi a sud; ai tropici i mesi dell'Africa occidentale dove cambiano;
//  · ananas: dipende dalla temperatura del luogo, a somma termica: 540 giorni a 27,3 °C (Benin, 15–19 mesi) e 790 a 23 °C (Hawaii, FAO-56) → base 13,7 °C, 7.340 °C·giorno.
// Tutto si può correggere a mano nel menu delle colture.
import { CLIMATE_CROPS, climateCropOf } from "@/components/ClimatePanel";
export type Curve = { sow: number; L: [number, number, number, number]; kc: [number, number, number]; root: number };
export type CalEdit = { sow?: number; days?: number; h1?: number; h2?: number };          // mesi 1–12
export type CropCalInfo = { kind: "ann" | "per" | "all"; sow: number; days: number; h1: number; h2: number; edited: boolean };
export const isTropic = (lat: number) => Math.abs(lat) < 23.5;
// fasi ai tropici: mais 125 giorni (FAO-56, Nigeria), soia 110, frumento e orzo 150 (Africa orientale)
const TROP_L: Record<string, Curve["L"]> = { mais: [20, 35, 40, 30], soia: [20, 25, 45, 20], frumento: [15, 30, 65, 40], orzo: [15, 30, 65, 40], cereali: [15, 30, 65, 40], pomodoro_ind: [30, 40, 40, 25], pomodoro_tav: [30, 40, 40, 25] };
// perenni: [ripresa, inizio raccolta, fine raccolta] a nord; il secondo valore è ai tropici. [r, 0, 0] = raccolta tutto l'anno
const PER: Record<string, [number, number, number] | [[number, number, number], [number, number, number]]> = {
  medica: [[3, 5, 10], [1, 0, 0]], vite_vino: [4, 9, 10], vite_tavola: [4, 7, 10], olivo: [3, 10, 12], olivo_int: [3, 10, 11], olivo_sint: [3, 10, 11], mandorlo: [2, 8, 9], nocciolo: [3, 8, 9], noce: [4, 9, 10], pistacchio: [4, 9, 9],
  melo: [3, 8, 10], pero: [3, 8, 9], pesco: [3, 6, 9], albicocco: [3, 6, 7], ciliegio: [3, 5, 6], susino: [3, 7, 9], actinidia: [4, 10, 11], agrumi: [[3, 11, 4], [3, 10, 2]], melograno: [4, 10, 11], fico: [4, 7, 9], palma_dattero: [[2, 9, 11], [1, 6, 9]],
  avocado: [[4, 11, 4], [1, 5, 9]], banano: [1, 0, 0], papaya: [1, 0, 0], palma_olio: [1, 0, 0], cacao: [4, 10, 3], caffe: [4, 11, 2], anacardio: [11, 2, 5], mango: [[4, 8, 10], [12, 4, 7]] };
export const isPerennial = (k: string) => !!PER[k];
// ai tropici queste si seminano a stagione avviata, per raccogliere all'asciutto (mese a nord dell'equatore)
const TROP_SOW: Record<string, number> = { cotone: 6, soia: 6, sorgo: 6, miglio: 6 };
const mod = (m: number) => ((Math.round(m) - 1 + 1200) % 12) + 1;
export function curveOf(k: string, lat: number, days?: number): Curve {
  const c = CLIMATE_CROPS[climateCropOf(k)], L = (isTropic(lat) && TROP_L[k]) || c.L, tot = L.reduce((a, b) => a + b, 0);
  if (!days || isPerennial(k) || k === "ananas" || days === tot) return { ...c, L };
  const f = days / tot; return { ...c, L: L.map((x) => Math.max(1, Math.round(x * f))) as Curve["L"] };
}
const CUM = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
export const addDays = (m: number, days: number) => { const d = (CUM[m - 1] + 14 + days) % 365; let i = 11; while (i > 0 && CUM[i] > d) i--; return i + 1; };   // da metà mese
const pineDays = (t: number | null, lat: number) => { const T = t ?? (isTropic(lat) ? 26.5 : 22); return Math.round(Math.max(420, Math.min(900, 7340 / Math.max(1, T - 13.7))) / 15) * 15; };
export function calendarOf(k: string, lat: number, sowSite: number | null, e: CalEdit = {}, tMean: number | null = null): CropCalInfo {
  const edited = Object.values(e).some((x) => x != null), z = isTropic(lat), sh = lat < 0 ? 6 : 0;
  const p = PER[k];
  if (p) {
    const q = (Array.isArray(p[0]) ? (z ? p[1] : p[0]) : p) as [number, number, number], all = q[1] === 0 && e.h1 == null;
    return { kind: all ? "all" : "per", sow: e.sow ?? mod(q[0] + sh), days: 365, h1: all ? 0 : e.h1 ?? mod(q[1] + sh), h2: all ? 0 : e.h2 ?? e.h1 ?? mod(q[2] + sh), edited };
  }
  const L = curveOf(k, lat).L, days = Math.max(30, Math.min(900, Math.round(e.days ?? (k === "ananas" ? pineDays(tMean, lat) : L.reduce((a, b) => a + b, 0)))));
  const sow = e.sow ?? (z && TROP_SOW[k] ? mod(TROP_SOW[k] + sh) : null) ?? sowSite ?? mod(CLIMATE_CROPS[climateCropOf(k)].sow + sh + (k === "ananas" ? 3 : 0)), h = addDays(sow, days);
  return { kind: "ann", sow, days, h1: h, h2: h, edited };
}
type T = (k: string, v?: Record<string, string | number>) => string;
// nomi dei mesi in memoria: toLocaleString è lento e i menu ne chiedono centinaia a ogni ridisegno
const MN = new Map<string, string>();
export const monName = (m: number, lang: string, f: "short" | "long" = "short") => { const k = `${lang}|${f}|${m}`; let v = MN.get(k);
  if (v == null) { try { v = new Date(2001, m - 1, 1).toLocaleString(lang, { month: f }); } catch { v = String(m); } MN.set(k, v); } return v; };
export const cycleText = (days: number, t: T) => (days > 365 ? t("{n} mesi", { n: Math.round(days / 30) }) : t("{n} giorni", { n: days }));
// riga breve per i menu a tendina: «125 giorni · giu → ott», «raccolta ago–ott»
export function calShort(c: CropCalInfo | undefined, lang: string, t: T): string {
  if (!c) return "";
  if (c.kind === "all") return t("raccolta tutto l'anno");
  const m = (x: number) => monName(x, lang);
  return c.kind === "per" ? t("raccolta {b}", { b: c.h1 === c.h2 ? m(c.h1) : `${m(c.h1)}–${m(c.h2)}` }) : `${cycleText(c.days, t)} · ${m(c.sow)} → ${m(c.h1)}`;
}
