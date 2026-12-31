"use client";
// Pagina Clima: clima della zona dagli ultimi 10 anni (Open-Meteo · ERA5), come «Avanzate › Clima e fabbisogno» di Ceres.
// Dati climatici mensili, vento e temporali, rischi e irrigatori consigliati, fabbisogno colturale con curva Kc FAO-56,
// picco settimanale per il dimensionamento e calendario irriguo col suolo. Niente prezzi.
import { useMemo, useState } from "react";
import { useI18n } from "@/lib/i18n";
import NumInput from "@/components/NumInput";
import { groupCrops } from "@/lib/cropGroups";

export type ZoneClimate = {
  lat: number; lng: number; y1: number; y2: number; years: number; fetched: string;
  et0: number[]; rain: number[]; tmean: (number | null)[]; tmax: (number | null)[]; tmin: (number | null)[]; rad: (number | null)[];
  wind: (number | null)[]; gust: (number | null)[]; dir: (number | null)[]; storm: number[]; rainMax: (number | null)[];
  et0Daily: (number | null)[]; rainDaily: (number | null)[];
};
export type ClimateCfg = { crop?: string; sow?: number; soil?: string; root?: number; mad?: number };

const MD = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const CUM = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const monthOfDoy = (d: number) => { for (let m = 0; m < 12; m++) if (d < CUM[m] + MD[m]) return m; return 11; };

// Curve colturali FAO-56: durata delle fasi (iniziale, sviluppo, metà stagione, finale) e Kc ini/mid/end; radici in m
export type Curve = { label: string; sow: number; L: [number, number, number, number]; kc: [number, number, number]; root: number };
export const CLIMATE_CROPS: Record<string, Curve> = {
  mais: { label: "Mais", sow: 4, L: [30, 40, 50, 30], kc: [0.3, 1.2, 0.35], root: 1.0 },
  frumento: { label: "Frumento", sow: 11, L: [30, 140, 40, 30], kc: [0.4, 1.15, 0.3], root: 1.4 },
  orzo: { label: "Orzo", sow: 11, L: [40, 60, 60, 40], kc: [0.3, 1.15, 0.25], root: 1.2 },
  riso: { label: "Riso", sow: 5, L: [30, 30, 60, 30], kc: [1.05, 1.2, 0.75], root: 0.6 },
  sorgo: { label: "Sorgo", sow: 5, L: [20, 35, 45, 30], kc: [0.3, 1.05, 0.55], root: 1.2 },
  miglio: { label: "Miglio", sow: 5, L: [15, 25, 40, 25], kc: [0.3, 1.0, 0.3], root: 1.2 },
  cereali: { label: "Altri cereali", sow: 10, L: [30, 140, 40, 30], kc: [0.4, 1.15, 0.4], root: 1.2 },
  soia: { label: "Soia", sow: 4, L: [20, 30, 60, 25], kc: [0.4, 1.15, 0.5], root: 1.0 },
  medica: { label: "Erba medica", sow: 4, L: [10, 20, 160, 20], kc: [0.4, 1.15, 1.05], root: 1.5 },
  cotone: { label: "Cotone", sow: 4, L: [30, 50, 60, 55], kc: [0.35, 1.15, 0.6], root: 1.2 },
  arachide: { label: "Arachide", sow: 5, L: [25, 35, 45, 25], kc: [0.4, 1.15, 0.6], root: 0.8 },
  girasole: { label: "Girasole", sow: 4, L: [25, 35, 45, 25], kc: [0.35, 1.1, 0.35], root: 1.2 },
  barbabietola: { label: "Barbabietola da zucchero", sow: 3, L: [30, 45, 90, 15], kc: [0.35, 1.2, 0.7], root: 1 },
  colza: { label: "Colza", sow: 10, L: [30, 120, 50, 30], kc: [0.35, 1.1, 0.35], root: 1.2 },
  pomodoro_ind: { label: "Pomodoro da industria", sow: 4, L: [30, 40, 45, 30], kc: [0.6, 1.15, 0.7], root: 1.0 },
  pomodoro_tav: { label: "Pomodoro da tavola", sow: 4, L: [30, 40, 45, 30], kc: [0.6, 1.2, 0.9], root: 1.0 },
  patata: { label: "Patata", sow: 3, L: [25, 30, 45, 30], kc: [0.5, 1.15, 0.75], root: 0.5 },
  cipolla: { label: "Cipolla", sow: 3, L: [15, 25, 70, 40], kc: [0.7, 1.05, 0.75], root: 0.5 },
  manioca: { label: "Manioca", sow: 5, L: [20, 40, 90, 60], kc: [0.3, 0.8, 0.3], root: 0.8 },
  igname: { label: "Igname", sow: 4, L: [30, 60, 90, 60], kc: [0.4, 1.1, 0.6], root: 0.8 },
  ortive: { label: "Altre ortive", sow: 5, L: [30, 40, 45, 30], kc: [0.6, 1.15, 0.8], root: 0.8 },
  canna: { label: "Canna da zucchero", sow: 3, L: [30, 50, 180, 105], kc: [0.4, 1.25, 0.75], root: 1.2 },
  vite_vino: { label: "Vite da vino (spalliera)", sow: 4, L: [20, 50, 75, 60], kc: [0.3, 0.7, 0.45], root: 1.2 },
  vite_tavola: { label: "Vite da tavola (tendone)", sow: 4, L: [20, 50, 75, 60], kc: [0.3, 0.85, 0.45], root: 1.2 },
  olivo: { label: "Olivo tradizionale", sow: 3, L: [30, 90, 60, 90], kc: [0.65, 0.7, 0.7], root: 1.2 },
  olivo_int: { label: "Olivo intensivo", sow: 3, L: [30, 90, 60, 90], kc: [0.65, 0.7, 0.7], root: 1.2 },
  olivo_sint: { label: "Olivo superintensivo", sow: 3, L: [30, 90, 60, 90], kc: [0.65, 0.7, 0.7], root: 1.2 },
  mandorlo: { label: "Mandorlo", sow: 3, L: [20, 70, 120, 60], kc: [0.4, 0.9, 0.65], root: 1.0 },
  nocciolo: { label: "Nocciolo", sow: 3, L: [20, 70, 120, 60], kc: [0.4, 0.9, 0.65], root: 1.0 },
  noce: { label: "Noce", sow: 4, L: [20, 10, 130, 30], kc: [0.5, 1.1, 0.65], root: 1.5 },
  pistacchio: { label: "Pistacchio", sow: 3, L: [20, 60, 30, 40], kc: [0.4, 1.1, 0.45], root: 1.2 },
  melo: { label: "Melo", sow: 3, L: [20, 70, 120, 60], kc: [0.45, 0.95, 0.7], root: 1.0 },
  pero: { label: "Pero", sow: 3, L: [20, 70, 120, 60], kc: [0.45, 0.95, 0.7], root: 1.0 },
  pesco: { label: "Pesco", sow: 3, L: [20, 70, 120, 60], kc: [0.45, 0.9, 0.65], root: 1.0 },
  albicocco: { label: "Albicocco", sow: 3, L: [20, 70, 120, 60], kc: [0.45, 0.9, 0.65], root: 1.0 },
  ciliegio: { label: "Ciliegio", sow: 3, L: [20, 70, 120, 60], kc: [0.45, 0.95, 0.7], root: 1.0 },
  susino: { label: "Susino", sow: 3, L: [20, 70, 120, 60], kc: [0.45, 0.9, 0.65], root: 1.0 },
  actinidia: { label: "Actinidia (kiwi)", sow: 4, L: [20, 70, 120, 60], kc: [0.4, 1.05, 1.05], root: 1.0 },
  agrumi: { label: "Agrumi", sow: 1, L: [60, 90, 120, 95], kc: [0.7, 0.65, 0.7], root: 1.0 },
  melograno: { label: "Melograno", sow: 4, L: [20, 60, 100, 50], kc: [0.3, 1.05, 0.6], root: 1 },
  fico: { label: "Fico", sow: 4, L: [20, 60, 100, 50], kc: [0.4, 0.85, 0.6], root: 1.2 },
  palma_dattero: { label: "Palma da dattero", sow: 1, L: [60, 90, 120, 95], kc: [0.9, 0.95, 0.95], root: 1.8 },
  anacardio: { label: "Anacardio", sow: 1, L: [60, 90, 120, 95], kc: [0.5, 0.9, 0.7], root: 1.8 },
  papaya: { label: "Papaya", sow: 1, L: [60, 90, 120, 95], kc: [0.6, 1.05, 0.9], root: 0.7 },
  palma_olio: { label: "Palma da olio", sow: 1, L: [60, 90, 120, 95], kc: [0.95, 1, 1], root: 1 },
  cacao: { label: "Cacao", sow: 1, L: [60, 90, 120, 95], kc: [1, 1.05, 1.05], root: 0.9 },
  caffe: { label: "Caffè", sow: 1, L: [60, 90, 120, 95], kc: [0.9, 0.95, 0.95], root: 1.2 },
  avocado: { label: "Avocado", sow: 1, L: [60, 90, 120, 95], kc: [0.6, 0.85, 0.75], root: 0.9 },
  ananas: { label: "Ananas", sow: 1, L: [30, 60, 245, 30], kc: [0.5, 0.3, 0.3], root: 0.4 },
  mango: { label: "Mango", sow: 1, L: [60, 90, 150, 65], kc: [0.6, 0.85, 0.7], root: 1.5 },
  banano: { label: "Banana", sow: 1, L: [120, 90, 120, 35], kc: [0.5, 1.1, 1.0], root: 0.6 },
  altro: { label: "Altro", sow: 4, L: [30, 40, 50, 30], kc: [0.5, 1.1, 0.6], root: 0.8 },
};
// la curva di una coltura di Argus; «pomacee» e «drupacee» sono i vecchi gruppi salvati nei progetti
export const climateCropOf = (k: string) => CLIMATE_CROPS[k] ? k : k === "pomacee" ? "melo" : k === "drupacee" ? "pesco" : "altro";
const SOILS: [string, string, number][] = [["sand", "Sabbioso", 70], ["loam", "Medio impasto", 145], ["silt", "Limoso", 155], ["clay", "Argilloso", 135]];
const peff = (p: number) => (p <= 0 ? 0 : p <= 250 ? p * (125 - 0.2 * p) / 125 : 125 + 0.1 * p);   // USDA-SCS mensile

export async function fetchZoneClimate(lat: number, lng: number): Promise<ZoneClimate> {
  const y2 = new Date().getFullYear() - 1, y1 = y2 - 9;
  const daily = "et0_fao_evapotranspiration,precipitation_sum,temperature_2m_mean,temperature_2m_max,temperature_2m_min,shortwave_radiation_sum,wind_speed_10m_mean,wind_gusts_10m_max,wind_direction_10m_dominant,weather_code";
  const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&start_date=${y1}-01-01&end_date=${y2}-12-31&timezone=auto&wind_speed_unit=ms&daily=${daily}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
  const j = await r.json();
  const d = j.daily as Record<string, (number | null)[]> & { time: string[] };
  if (!d || !Array.isArray(d.time)) throw new Error("Open-Meteo: nessun dato");
  const Z = () => Array(12).fill(0) as number[];
  const et0 = Z(), rain = Z(), sT = Z(), nT = Z(), sX = Z(), nX = Z(), sN = Z(), nN = Z(), sR = Z(), nR = Z(), sW = Z(), nW = Z(), ds = Z(), dc = Z(), st = Z();
  const gust: (number | null)[] = Array(12).fill(null), rmax: (number | null)[] = Array(12).fill(null);
  const e365 = Array(365).fill(0), r365 = Array(365).fill(0), c365 = Array(365).fill(0);
  const yrs = new Set<string>();
  for (let i = 0; i < d.time.length; i++) {
    const ts = d.time[i], m = +ts.slice(5, 7) - 1, dd = +ts.slice(8, 10);
    yrs.add(ts.slice(0, 4));
    const v = (k: string) => { const x = d[k]?.[i]; return x == null ? null : +x; };
    const e = v("et0_fao_evapotranspiration"), p = v("precipitation_sum");
    if (e != null) et0[m] += e;
    if (p != null) { rain[m] += p; if (rmax[m] == null || p > (rmax[m] as number)) rmax[m] = p; }
    const add = (k: string, s: number[], n: number[]) => { const x = v(k); if (x != null) { s[m] += x; n[m]++; } };
    add("temperature_2m_mean", sT, nT); add("temperature_2m_max", sX, nX); add("temperature_2m_min", sN, nN);
    add("shortwave_radiation_sum", sR, nR); add("wind_speed_10m_mean", sW, nW);
    const g = v("wind_gusts_10m_max"); if (g != null && (gust[m] == null || g > (gust[m] as number))) gust[m] = g;
    const wd = v("wind_direction_10m_dominant"); if (wd != null) { ds[m] += Math.sin(wd * Math.PI / 180); dc[m] += Math.cos(wd * Math.PI / 180); }
    const wc = v("weather_code"); if (wc != null && wc >= 95) st[m]++;
    if (!(m === 1 && dd === 29)) { const k = CUM[m] + dd - 1; if (k >= 0 && k < 365) { e365[k] += e ?? 0; r365[k] += p ?? 0; c365[k]++; } }
  }
  const ny = Math.max(1, yrs.size);
  const avg = (s: number[], n: number[]) => s.map((x, i) => (n[i] > 0 ? x / n[i] : null));
  const r1 = (x: number | null, k = 1) => (x == null ? null : Math.round(x * 10 ** k) / 10 ** k);
  return {
    lat, lng, y1, y2, years: ny, fetched: new Date().toISOString(),
    et0: et0.map((x) => r1(x / ny, 1) as number), rain: rain.map((x) => r1(x / ny, 1) as number),
    tmean: avg(sT, nT).map((x) => r1(x)), tmax: avg(sX, nX).map((x) => r1(x)), tmin: avg(sN, nN).map((x) => r1(x)),
    rad: avg(sR, nR).map((x) => r1(x)), wind: avg(sW, nW).map((x) => r1(x)), gust: gust.map((x) => r1(x)),
    dir: ds.map((s, i) => (s || dc[i] ? Math.round((Math.atan2(s, dc[i]) * 180 / Math.PI + 360) % 360) : null)),
    storm: st.map((x) => r1(x / ny, 2) as number), rainMax: rmax.map((x) => r1(x)),
    et0Daily: e365.map((x, i) => (c365[i] ? r1(x / c365[i], 2) : null)), rainDaily: r365.map((x, i) => (c365[i] ? r1(x / c365[i], 2) : null)),
  };
}

type Props = {
  cal: (k: string) => { sow: number } | undefined; curve: (k: string) => Curve; info: (k: string) => string;
  lat: number | null; lng: number | null; zoneName?: string; data: ZoneClimate | null; onData: (d: ZoneClimate | null) => void;
  cfg: ClimateCfg; onCfg: (c: ClimateCfg) => void; defaultCrop: string; effPct: number;
};

export default function ClimatePanel({ cal, curve, info, lat, lng, zoneName, data, onData, cfg, onCfg, defaultCrop, effPct }: Props) {
  const { t, fmt, lang } = useI18n();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const monL = (i: number, f: "short" | "long" | "narrow" = "short") => { try { return new Date(2000, i, 1).toLocaleString(lang, { month: f }); } catch { return String(i + 1); } };
  const V = (x: number | null | undefined, k = 1) => (x == null || !isFinite(x) ? "—" : fmt(x, { minimumFractionDigits: k, maximumFractionDigits: k }));
  const N0 = (x: number | null | undefined) => V(x, 0);
  const far = data && lat != null && lng != null && Math.hypot((data.lat - lat) * 111, (data.lng - lng) * 111 * Math.cos(lat * Math.PI / 180)) > 5;

  async function load() {
    if (lat == null || lng == null) return;
    setBusy(true); setErr(null);
    try { onData(await fetchZoneClimate(lat, lng)); }
    catch { setErr(t("Dati climatici non disponibili (connessione?).")); }
    finally { setBusy(false); }
  }

  const cropK = climateCropOf(cfg.crop || defaultCrop);
  const C = curve(cropK);
  const south = (lat ?? 0) < 0;
  const sowDef = C.L.reduce((a, b) => a + b, 0) >= 330 ? C.sow : ((C.sow - 1 + (south ? 6 : 0)) % 12) + 1;
  const sow = cfg.sow && cfg.sow >= 1 && cfg.sow <= 12 ? cfg.sow : cal(cropK)?.sow ?? sowDef;

  const calc = useMemo(() => {
    if (!data) return null;
    const [l1, l2, l3, l4] = C.L, [ki, km, ke] = C.kc, tot = Math.min(365, l1 + l2 + l3 + l4);
    const kcDay = (j: number) => (j < l1 ? ki : j < l1 + l2 ? ki + (km - ki) * (j - l1) / l2 : j < l1 + l2 + l3 ? km : km + (ke - km) * (j - (l1 + l2 + l3)) / l4);
    const s0 = CUM[sow - 1];
    const kcSum = Array(12).fill(0) as number[];
    for (let j = 0; j < tot; j++) kcSum[monthOfDoy((s0 + j) % 365)] += kcDay(j);
    const rows = Array.from({ length: 12 }, (_, m) => {
      const kc = kcSum[m] / MD[m], etc = data.et0[m] * kc, pe = peff(data.rain[m]);
      return { m, et0: data.et0[m], kc, etc, rain: data.rain[m], pe, net: Math.max(0, etc - pe), inSeason: kcSum[m] > 0 };
    });
    const S = (k: "et0" | "etc" | "rain" | "pe" | "net") => rows.reduce((a, r) => a + r[k], 0);
    // picco settimanale: finestra mobile di 7 giorni sulla climatologia giornaliera
    let wk: { etcWk: number; netWk: number; etcDay: number; netDay: number; mEtc: number; mNet: number } | null = null;
    if (data.et0Daily?.some((x) => x != null)) {
      const peR = data.rain.map((p) => (p > 0 ? peff(p) / p : 0));
      const E: number[] = [], P: number[] = [];
      for (let j = 0; j < tot; j++) { const dd = (s0 + j) % 365; E.push((data.et0Daily[dd] ?? 0) * kcDay(j)); P.push((data.rainDaily[dd] ?? 0) * peR[monthOfDoy(dd)]); }
      const H = Math.min(7, tot);
      let bE = 0, bN = 0, iE = 0, iN = 0;
      for (let j = 0; j + H <= tot; j++) { let a = 0, b = 0; for (let k = 0; k < H; k++) { a += E[j + k]; b += P[j + k]; } if (a > bE) { bE = a; iE = j; } const n = Math.max(0, a - b); if (n > bN) { bN = n; iN = j; } }
      wk = { etcWk: bE * 7 / H, netWk: bN * 7 / H, etcDay: bE / H, netDay: bN / H, mEtc: monthOfDoy((s0 + iE + 3) % 365), mNet: monthOfDoy((s0 + iN + 3) % 365) };
    }
    return { rows, sET0: S("et0"), sETc: S("etc"), sRain: S("rain"), sPe: S("pe"), sNet: S("net"), days: tot, wk };
  }, [data, C, sow]);

  const card = "bg-white rounded-xl border border-black/5 shadow-sm px-3 py-2.5";
  const H = ({ children, note }: { children: React.ReactNode; note?: string }) => (
    <div className="mt-1 mb-1.5"><div className="text-[12px] font-bold text-brand-darker">{children}</div>{note && <div className="text-[10px] text-sage-dark leading-snug mt-0.5">{note}</div>}</div>);
  const Stat = ({ v, u, l, c }: { v: string; u?: string; l: string; c?: string }) => (
    <div className="bg-panel rounded-lg px-2 py-1.5 min-w-0"><div className="text-[15px] font-bold leading-tight tabular-nums" style={{ color: c ?? "#123524" }}>{v}{u && <small className="text-[10px] font-semibold text-sage-dark"> {u}</small>}</div><div className="text-[10px] text-sage-dark leading-tight">{l}</div></div>);
  const th = "px-1 py-1 text-right font-semibold text-sage-dark whitespace-nowrap", td = "px-1 py-0.5 text-right tabular-nums";

  if (lat == null || lng == null) return <p className="text-[12px] text-sage-dark bg-panel rounded-lg px-3 py-3 text-center" data-climate>{t("Disegna un campo per calcolare il clima dell'area.")}</p>;
  if (!data) return (
    <div className="space-y-2" data-climate>
      <p className="text-[11px] text-sage-dark leading-snug">{t("Clima della zona dagli ultimi 10 anni (Open-Meteo · ERA5) sul centro dei campi: temperature, pioggia, evapotraspirazione, vento e temporali, fabbisogno della coltura e calendario irriguo.")}</p>
      <button className="btn-primary w-full" onClick={load} disabled={busy} data-climate-load>{busy ? t("Scaricamento climatologia (10 anni)…") : t("Carica il clima della zona")}</button>
      {err && <p className="text-[11px] text-red-700">{err}</p>}
    </div>);

  const D = data, cl = calc!;
  const wA = (a: (number | null)[]) => { let s = 0, n = 0; a.forEach((x, i) => { if (x != null) { s += x * MD[i]; n += MD[i]; } }); return n ? s / n : null; };
  const mx = (a: (number | null)[]) => a.reduce<number | null>((b, x) => (x != null && (b == null || x > b) ? x : b), null);
  const tY = wA(D.tmean), tnY = wA(D.tmin), txY = wA(D.tmax), radY = wA(D.rad), windY = wA(D.wind), gustY = mx(D.gust), rainMaxY = mx(D.rainMax);
  const stormY = D.storm.reduce((a, b) => a + b, 0);
  let sx = 0, cx = 0; D.dir.forEach((x, i) => { if (x != null) { sx += Math.sin(x * Math.PI / 180) * MD[i]; cx += Math.cos(x * Math.PI / 180) * MD[i]; } });
  const dirY = sx || cx ? (Math.atan2(sx, cx) * 180 / Math.PI + 360) % 360 : null;
  const CARD = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const dirL = (x: number | null) => (x == null ? "—" : t(CARD[Math.round(x / 45) % 8]));
  // rischi (stesse soglie di Ceres): temporali, ribaltamento a macchina ferma (soglia generica sulle raffiche), irrigatori dal vento in stagione
  let storm = stormY < 8 ? 0 : stormY < 18 ? 1 : stormY < 30 ? 2 : 3;
  if (gustY != null && gustY > 32) storm = Math.min(3, storm + 1);
  if (rainMaxY != null && rainMaxY > 60) storm = Math.min(3, storm + 1);
  const tip = gustY == null || gustY < 25 ? 0 : gustY < 32 ? 1 : gustY < 39 ? 2 : 3;
  let wSeason: number | null = null;
  cl.rows.forEach((r) => { const w = D.wind[r.m]; if (r.inSeason && w != null && (wSeason == null || w > wSeason)) wSeason = w; });
  const wS = wSeason ?? windY;
  const spr = wS == null || wS < 2.5 ? 0 : wS < 4 ? 1 : wS < 5.5 ? 2 : 3;
  const SEV = ["Basso", "Moderato", "Alto", "Severo"], SEVC = ["#1f7a4d", "#9a6a00", "#b23b1e", "#8f1d0e"];
  const SPR = [
    "Vento debole: qualsiasi pacchetto irriguo va bene. Irrigatori a impatto o rotanti a media pressione, anche montati in alto, con deriva trascurabile.",
    "Vento moderato: preferire rotatori/spinner a bassa pressione con gocce grandi, su calate 1,5–2 m sopra la coltura. Limitare gli irrigatori a impatto ad alta gittata.",
    "Vento forte: irrigatori a bassa deriva (spray/rotator) su calate vicino alla coltura (LESA), gocce grosse e bassa pressione. Evitare il cannone finale con vento e ridurre la gittata.",
    "Vento molto forte: applicazione a livello coltura (LESA/LEPA) o bubbler/calze trascinate, cannone finale sconsigliato, irrigare nelle ore più calme. Con irrigatori alti deriva ed evaporazione elevate."];
  const Risk = ({ title, lv, info, note }: { title: string; lv: number; info: string; note: string }) => (
    <div className="pl-2 py-1" style={{ borderLeft: `3px solid ${SEVC[lv]}` }}>
      <div className="flex flex-wrap items-baseline gap-2"><b className="text-[12px] text-brand-darker">{title}</b><span className="text-[10px] font-bold uppercase" style={{ color: SEVC[lv] }}>{t(SEV[lv])}</span><span className="text-[10px] text-sage-dark">{info}</span></div>
      <div className="text-[10px] text-sage-dark leading-snug">{note}</div></div>);
  // calendario irriguo col suolo
  const soil = SOILS.find((s) => s[0] === (cfg.soil ?? "loam")) ?? SOILS[1];
  const root = cfg.root && cfg.root > 0 ? cfg.root : C.root;
  const mad = Math.max(10, Math.min(80, cfg.mad ?? 50)) / 100;
  const eff = Math.max(0.3, Math.min(1, effPct / 100));
  const TAW = soil[2] * root, RAW = mad * TAW, doseL = RAW / eff;
  const netPk = cl.wk ? cl.wk.netDay : Math.max(...cl.rows.map((r) => r.net / MD[r.m]));
  const turnoPk = netPk > 0 ? RAW / netPk : 0;
  const calRows = cl.rows.filter((r) => r.inSeason && r.net > 0);
  const nTurni = calRows.reduce((a, r) => { const nd = r.net / MD[r.m]; const tu = nd > 0 ? RAW / nd : 0; return a + (tu > 0 ? MD[r.m] / tu : 0); }, 0);
  // grafico pioggia (barre) ed ET0 (linea)
  const gMax = Math.max(...D.rain, ...D.et0, 1) * 1.1, W = 330, Hh = 120, bw = W / 12;
  const y = (v: number) => Hh - (v / gMax) * Hh;
  const etPath = D.et0.map((v, i) => `${i ? "L" : "M"}${(i + 0.5) * bw},${y(v)}`).join(" ");

  return (
    <div className="space-y-2.5" data-climate>
      <div className="flex items-center gap-2 text-[11px] text-sage-dark">
        <span className="flex-1 min-w-0" data-climate-where>{zoneName ? `${zoneName} · ` : ""}{D.lat.toFixed(4)}, {D.lng.toFixed(4)} · {D.y1}–{D.y2} · Open-Meteo (ERA5)</span>
        <button className="text-brand-mid hover:underline shrink-0" onClick={load} disabled={busy} data-climate-reload>{busy ? "…" : `↻ ${t("Aggiorna")}`}</button>
      </div>
      {far && <p className="text-[11px] text-amber-700">{t("Il clima salvato è di un altro punto: aggiornalo per i campi di questa zona.")}</p>}
      {err && <p className="text-[11px] text-red-700">{err}</p>}

      <div className={card}>
        <H note={t("Medie degli ultimi 10 anni sul centro dei campi. Pioggia in barre, ET₀ (FAO-56) in linea.")}>{t("Dati climatici mensili")}</H>
        <div className="grid grid-cols-4 gap-1.5 mb-2" data-climate-stats>
          <Stat v={V(tY)} u="°C" l={t("T media annua")} />
          <Stat v={N0(cl.sRain)} u="mm" l={t("Pioggia annua")} c="#1d4ed8" />
          <Stat v={N0(cl.sET0)} u="mm" l={t("ET₀ annua")} c="#b45309" />
          <Stat v={V(radY)} u="MJ/m²" l={t("Radiazione media")} />
        </div>
        <svg viewBox={`0 0 ${W} ${Hh + 16}`} className="w-full" data-climate-chart>
          {D.rain.map((v, i) => <rect key={i} x={i * bw + 3} y={y(v)} width={bw - 6} height={Hh - y(v)} rx={2} fill="#60a5fa"><title>{`${monL(i, "long")}: ${N0(v)} mm`}</title></rect>)}
          <path d={etPath} fill="none" stroke="#d97706" strokeWidth={2.2} strokeLinejoin="round" />
          {D.et0.map((v, i) => <circle key={i} cx={(i + 0.5) * bw} cy={y(v)} r={2.4} fill="#d97706"><title>{`ET₀ ${monL(i, "long")}: ${N0(v)} mm`}</title></circle>)}
          {D.rain.map((_, i) => <text key={i} x={(i + 0.5) * bw} y={Hh + 12} textAnchor="middle" fontSize={9} fill="#5b6b62">{monL(i, "narrow")}</text>)}
        </svg>
        <div className="overflow-x-auto"><table className="w-full text-[11px]" data-climate-table>
          <thead><tr><th className="px-1 py-1 text-left font-semibold text-sage-dark">{t("Mese")}</th><th className={th}>{t("T min")} °C</th><th className={th}>{t("T media")} °C</th><th className={th}>{t("T max")} °C</th><th className={th}>{t("Pioggia")} mm</th><th className={th}>ET₀ mm</th><th className={th}>{t("Radiazione")}</th></tr></thead>
          <tbody>{Array.from({ length: 12 }, (_, m) => (
            <tr key={m} className="border-t border-black/5"><td className="px-1 py-0.5 capitalize">{monL(m)}</td><td className={td}>{V(D.tmin[m])}</td><td className={td + " font-semibold"}>{V(D.tmean[m])}</td><td className={td}>{V(D.tmax[m])}</td><td className={td}>{N0(D.rain[m])}</td><td className={td}>{N0(D.et0[m])}</td><td className={td}>{V(D.rad[m])}</td></tr>))}
            <tr className="border-t border-black/20 font-semibold"><td className="px-1 py-0.5">{t("Anno")}</td><td className={td}>{V(tnY)}</td><td className={td}>{V(tY)}</td><td className={td}>{V(txY)}</td><td className={td}>{N0(cl.sRain)}</td><td className={td}>{N0(cl.sET0)}</td><td className={td}>{V(radY)}</td></tr>
          </tbody></table></div>
      </div>

      <div className={card} data-climate-wind>
        <H note={t("Vento medio a 10 m e direzione dominante (media vettoriale) dai dati giornalieri; raffica massima del decennio. Giorni di temporale: media annua dei giorni con codice meteo WMO 95–99. Pioggia max/g: la pioggia giornaliera più intensa del decennio.")}>{t("Vento e temporali")}</H>
        <div className="grid grid-cols-4 gap-1.5 mb-2">
          <Stat v={V(windY)} u="m/s" l={t("Vento medio annuo")} />
          <Stat v={dirL(dirY)} l={t("Direzione dominante")} />
          <Stat v={V(gustY)} u="m/s" l={t("Raffica massima")} />
          <Stat v={V(stormY)} u={t("giorni")} l={t("Giorni di temporale/anno")} />
        </div>
        <div className="overflow-x-auto"><table className="w-full text-[11px]">
          <thead><tr><th className="px-1 py-1 text-left font-semibold text-sage-dark">{t("Mese")}</th><th className={th}>{t("Vento medio")} m/s</th><th className={th}>{t("Direz.")}</th><th className={th}>{t("Raffica max")} m/s</th><th className={th}>{t("Gg temporale")}</th><th className={th}>{t("Pioggia max/g")} mm</th></tr></thead>
          <tbody>{Array.from({ length: 12 }, (_, m) => (
            <tr key={m} className="border-t border-black/5"><td className="px-1 py-0.5 capitalize">{monL(m)}</td><td className={td + " font-semibold"}>{V(D.wind[m])}</td><td className={td}>{dirL(D.dir[m])}</td><td className={td}>{V(D.gust[m])}</td><td className={td}>{D.storm[m] > 0 ? V(D.storm[m]) : "—"}</td><td className={td}>{N0(D.rainMax[m])}</td></tr>))}
          </tbody></table></div>
      </div>

      <div className={card + " space-y-1.5"} data-climate-risk>
        <H note={t("Valutazioni indicative dai dati climatici decennali, non sostituiscono la verifica di un tecnico qualificato.")}>{t("Valutazione rischi e irrigatori consigliati")}</H>
        <Risk title={t("Rischio temporali")} lv={storm} info={`${V(stormY)} ${t("giorni")}/${t("anno")} · ${t("Raffica max")} ${N0(gustY != null ? gustY * 3.6 : null)} km/h · ${t("Pioggia max/g")} ${N0(rainMaxY)} mm`}
          note={t("Temporali forti comportano fermi macchina, rischio fulmini (proteggere quadro e messa a terra) e ruscellamento da pioggia battente.")} />
        <Risk title={t("Rischio ribaltamento del pivot")} lv={tip} info={`${t("Raffica max")} ${N0(gustY != null ? gustY * 3.6 : null)} km/h`}
          note={t("Dalla raffica massima del decennio, a macchina scarica e ferma. In caso di temporale parcheggiare il pivot allineato al vento dominante.")} />
        <Risk title={t("Irrigatori consigliati")} lv={spr} info={`${t("Vento in stagione")} ${V(wS)} m/s`} note={t(SPR[spr])} />
      </div>

      <div className={card} data-climate-demand>
        <H note={t("ETc = ET₀ × Kc con la curva colturale FAO-56 dalla semina; pioggia efficace col metodo USDA-SCS; fabbisogno netto = ETc − pioggia efficace.")}>{t("Fabbisogno irriguo colturale")}</H>
        <div className="grid grid-cols-2 gap-2 mb-2">
          <label className="text-[11px] text-sage-dark">{t("Coltura")}
            <select className="field-input mt-0.5 py-1 text-sm" value={cropK} onChange={(e) => onCfg({ ...cfg, crop: e.target.value, root: undefined })} data-climate-crop>
              {groupCrops(Object.entries(CLIMATE_CROPS).map(([key, c]) => ({ key, label: c.label }))).map(([g, L]) => <optgroup key={g} label={t(g)}>{L.map((c) => <option key={c.key} value={c.key}>{t(c.label)} · {info(c.key)}</option>)}</optgroup>)}
            </select></label>
          <label className="text-[11px] text-sage-dark">{t("Semina o ripresa vegetativa")}
            <select className="field-input mt-0.5 py-1 text-sm" value={sow} onChange={(e) => onCfg({ ...cfg, sow: Number(e.target.value) })} data-climate-sow>
              {Array.from({ length: 12 }, (_, m) => <option key={m} value={m + 1}>{monL(m, "long").replace(/^./, (c) => c.toUpperCase())}</option>)}
            </select></label>
        </div>
        <div className="grid grid-cols-4 gap-1.5 mb-2" data-climate-demand-stats>
          <Stat v={N0(cl.sET0)} u="mm" l={t("ET₀ annua")} />
          <Stat v={N0(cl.sETc)} u="mm" l={t("ETc stagionale")} />
          <Stat v={N0(cl.sRain)} u="mm" l={t("Pioggia annua")} c="#1d4ed8" />
          <Stat v={N0(cl.sNet)} u="mm" l={t("Fabbisogno netto stag.")} c="#b23b1e" />
        </div>
        <div className="overflow-x-auto"><table className="w-full text-[11px]" data-climate-demand-table>
          <thead><tr><th className="px-1 py-1 text-left font-semibold text-sage-dark">{t("Mese")}</th><th className={th}>ET₀</th><th className={th}>Kc</th><th className={th}>ETc</th><th className={th}>{t("Pioggia")}</th><th className={th}>{t("P. eff.")}</th><th className={th}>{t("Fabbisogno")}</th></tr></thead>
          <tbody>{cl.rows.map((r) => (
            <tr key={r.m} className={"border-t border-black/5 " + (r.inSeason ? "" : "text-sage-dark/60")}><td className="px-1 py-0.5 capitalize">{monL(r.m)}</td><td className={td}>{N0(r.et0)}</td><td className={td}>{r.kc > 0 ? V(r.kc, 2) : "—"}</td><td className={td}>{r.etc > 0 ? N0(r.etc) : "—"}</td><td className={td}>{N0(r.rain)}</td><td className={td}>{N0(r.pe)}</td><td className={td + " font-semibold"} style={{ color: r.net > 0 ? "#b23b1e" : undefined }}>{r.net > 0 ? N0(r.net) : "—"}</td></tr>))}
            <tr className="border-t border-black/20 font-semibold"><td className="px-1 py-0.5">{t("Totale")}</td><td className={td}>{N0(cl.sET0)}</td><td className={td}></td><td className={td}>{N0(cl.sETc)}</td><td className={td}>{N0(cl.sRain)}</td><td className={td}>{N0(cl.sPe)}</td><td className={td}>{N0(cl.sNet)}</td></tr>
          </tbody></table></div>
        <div className="text-[10px] text-sage-dark mt-1">{t("Stagione di {d} giorni · fabbisogno netto {v} m³/ha", { d: String(cl.days), v: N0(cl.sNet * 10) })}</div>
      </div>

      {cl.wk && (
        <div className={card} data-climate-peak>
          <H note={t("Picco su finestra mobile di 7 giorni dalla climatologia giornaliera: è il valore che dimensiona la portata dell'impianto, perché la media mensile sottostima la settimana più critica. Moltiplica i mm/g × 10 per i m³/ha al giorno.")}>{t("Dimensionamento · picco settimanale")}</H>
          <div className="grid grid-cols-2 gap-1.5">
            <Stat v={`${N0(cl.wk.etcWk)} mm`} u={`/ ${t("settimana")}`} l={`${t("ETc di picco")} · ≈ ${V(cl.wk.etcDay)} mm/g · ${monL(cl.wk.mEtc, "long")}`} />
            <Stat v={`${N0(cl.wk.netWk)} mm`} u={`/ ${t("settimana")}`} l={`${t("Fabbisogno netto di picco")} · ≈ ${V(cl.wk.netDay)} mm/g · ${monL(cl.wk.mNet, "long")}`} c="#b23b1e" />
          </div>
        </div>)}

      <div className={card} data-climate-cal>
        <H note={t("Bilancio idrico col suolo: TAW = acqua disponibile × profondità radici; RAW = MAD × TAW (acqua utilizzabile senza stress). Turno = RAW ÷ consumo netto giornaliero; dose netta = RAW, dose lorda = RAW ÷ efficienza.")}>{t("Calendario di irrigazione")}</H>
        <div className="grid grid-cols-3 gap-2 mb-2">
          <label className="text-[11px] text-sage-dark">{t("Suolo")}
            <select className="field-input mt-0.5 py-1 text-sm" value={soil[0]} onChange={(e) => onCfg({ ...cfg, soil: e.target.value })} data-climate-soil>
              {SOILS.map(([k, l, a]) => <option key={k} value={k}>{t(l)} · {a} mm/m</option>)}
            </select></label>
          <label className="text-[11px] text-sage-dark">{t("Profondità radici")} (m)
            <NumInput type="number" min={0.1} max={4} step={0.1} value={root} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v > 0) onCfg({ ...cfg, root: v }); }} className="field-input mt-0.5 py-1 text-sm" data-climate-root /></label>
          <label className="text-[11px] text-sage-dark">{t("Esaurimento MAD")} (%)
            <NumInput type="number" min={10} max={80} step={5} value={Math.round(mad * 100)} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onCfg({ ...cfg, mad: v }); }} className="field-input mt-0.5 py-1 text-sm" data-climate-mad /></label>
        </div>
        <div className="grid grid-cols-4 gap-1.5 mb-2" data-climate-cal-stats>
          <Stat v={N0(TAW)} u="mm" l={`${t("Acqua disponibile (TAW)")} · ${V(root)} m`} />
          <Stat v={N0(RAW)} u="mm" l={`${t("Prontamente disp. (RAW)")} · MAD ${N0(mad * 100)}%`} />
          <Stat v={turnoPk > 0 ? V(turnoPk) : "—"} u={t("giorni")} l={t("Turno di punta")} c="#1f7a4d" />
          <Stat v={`${N0(RAW)} · ${N0(doseL)}`} u="mm" l={`${t("Dose netta · lorda/turno")} (${t("efficienza")} ${N0(eff * 100)}%)`} />
        </div>
        {calRows.length > 0 && <div className="overflow-x-auto"><table className="w-full text-[11px]" data-climate-cal-table>
          <thead><tr><th className="px-1 py-1 text-left font-semibold text-sage-dark">{t("Mese")}</th><th className={th}>ETc mm/g</th><th className={th}>{t("Fabbisogno")} mm/g</th><th className={th}>{t("Turno")} ({t("giorni")})</th><th className={th}>{t("n° turni")}</th></tr></thead>
          <tbody>{calRows.map((r) => { const nd = r.net / MD[r.m], tu = nd > 0 ? RAW / nd : 0; return (
            <tr key={r.m} className="border-t border-black/5"><td className="px-1 py-0.5 capitalize">{monL(r.m)}</td><td className={td}>{V(r.etc / MD[r.m])}</td><td className={td}>{V(nd)}</td><td className={td + " font-semibold"}>{tu > 0 ? V(tu) : "—"}</td><td className={td}>{tu > 0 ? V(MD[r.m] / tu) : "—"}</td></tr>); })}
            <tr className="border-t border-black/20 font-semibold"><td className="px-1 py-0.5">{t("Stagione")}</td><td className={td}></td><td className={td}></td><td className={td}></td><td className={td}>{V(nTurni)}</td></tr>
          </tbody></table></div>}
      </div>
      <p className="text-[10px] text-sage-dark leading-snug">{t("ET₀ di riferimento (FAO-56) e pioggia: media degli ultimi 10 anni (Open-Meteo · ERA5) sul centro dei campi della zona. Valori indicativi per la progettazione.")}</p>
    </div>);
}
