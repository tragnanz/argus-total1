"use client";
// Dighe › Simulazione: per un sito e un'altezza d'acqua, movimenti terra della diga in terra,
// bilancio dell'invaso mese per mese (anno medio) e giorni/mesi di scorta immagazzinati.
import { useMemo, useState } from "react";
import type * as api from "@/lib/api";
import NumInput from "@/components/NumInput";
import DamSpill, { DamHydro } from "@/components/DamSpill";
import { spillOf, spillVol } from "@/lib/damHydro";

type Fmt = (n: number, o?: Intl.NumberFormatOptions) => string;
type T = (k: string, v?: Record<string, string | number>) => string;
export type SimSite = { key: string; label: string; site: api.DamSite };

export const MDAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
export const DEAD = 0.1;               // volume morto: il 10% resta sul fondo (come nel bilancio del server)
export const STRIP_M = 0.3;            // scotico del terreno vegetale sotto il rilevato
export const BANK = 1.15;              // m³ in banco per m³ compattato (calo di volume con la compattazione)
export const LOOSE = 1.25;             // rigonfiamento: m³ sciolti (sul camion) per m³ in banco
export const TEAM_M3_DAY = 500;        // squadra tipo (escavatore, 2–3 dumper, rullo, autobotte): m³ compattati al giorno
export const TRUCK_M3 = 10;            // dumper/camion: m³ sciolti a viaggio

// ds: profondità minima a cui si scavano i bordi poco profondi (m); db: approfondimento del fondo (m)
export type DamEdit = { h: number; fb: number; b: number; up: number; dn: number; ds?: number; db?: number; sp?: api.DamSpill };

// Scavo dentro l'invaso di una diga, dalla curva superficie-quota (A(y) = superficie con l'acqua alta y alla diga):
// - bordi: dove l'acqua è più bassa di ds si scava fino a ds → ∫ (A(h) − A(y)) dy fra h−ds e h
// - fondo: dove l'acqua è almeno ds (o 0,5 m) si abbassa il fondo di db, con le scarpe dello scavo (90%)
// - la parte scavata sotto il fondo naturale alla diga sta sotto lo scarico: ∫ A(y) dy fra 0 e db, si usa pompando
export function digVol(curve: api.DamCurvePt[], h: number, ds = 0, db = 0) {
  if ((!ds && !db) || !curve.length || h <= 0) return { side: 0, bottom: 0, pump: 0, total: 0 };
  const A = (y: number) => (y <= 0 ? 0 : lakeAt(curve, Math.min(y, h)).areaM2);
  const integ = (a: number, b: number, f: (y: number) => number) => {
    if (b <= a) return 0; const n = 40, dy = (b - a) / n; let s = 0;
    for (let i = 0; i < n; i++) s += f(a + (i + 0.5) * dy) * dy; return s;
  };
  const dsc = Math.max(0, Math.min(ds, h));
  const Ah = A(h);
  const side = integ(h - dsc, h, (y) => Math.max(0, Ah - A(y)));
  const Ain = A(h - Math.max(dsc, 0.5));
  const bottom = Math.max(0, db) * Ain * 0.9;
  const pump = Math.min(bottom, integ(0, Math.min(db, h), A));
  return { side, bottom, pump, total: side + bottom };
}

// ---- calcoli locali (stesse regole del server), per qualsiasi altezza e geometria della diga
type CurvePt = api.DamCurvePt;
// volume e superficie dell'invaso a una profondità qualsiasi: legge di potenza fra le altezze valutate dal server
export function lakeAt(curve: CurvePt[], h: number): { vol: number; areaM2: number; floods: boolean; floodHa: number } {
  const pts = curve.filter((c) => c.vol_m3 > 0 && c.area_ha > 0);
  if (!pts.length) return { vol: 0, areaM2: 0, floods: false, floodHa: 0 };
  const pw = (h0: number, v0: number, h1: number, v1: number, x: number) => {
    const k = Math.log(v1 / v0) / Math.log(h1 / h0);
    return v0 * Math.pow(x / h0, Number.isFinite(k) ? k : 1);
  };
  let i = pts.findIndex((c) => c.h_m >= h);
  if (i < 0) i = pts.length - 1;
  const a = pts[Math.max(0, i - 1)], b = pts[Math.max(1, i)] ?? pts[0];
  const exact = pts.find((c) => Math.abs(c.h_m - h) < 1e-6);
  if (exact) return { vol: exact.vol_m3, areaM2: exact.area_ha * 1e4, floods: exact.floods_fields, floodHa: exact.flooded_field_ha };
  if (pts.length === 1) { const p = pts[0]; return { vol: p.vol_m3 * Math.pow(h / p.h_m, 2.5), areaM2: p.area_ha * 1e4 * Math.pow(h / p.h_m, 1.5), floods: p.floods_fields, floodHa: p.flooded_field_ha }; }
  const lo = h < pts[0].h_m ? pts[0] : a, hi = h < pts[0].h_m ? pts[1] : b;
  const fl = [...pts].reverse().find((c) => c.h_m <= h) ?? pts[0];
  return { vol: pw(lo.h_m, lo.vol_m3, hi.h_m, hi.vol_m3, h), areaM2: pw(lo.h_m, lo.area_ha, hi.h_m, hi.area_ha, h) * 1e4, floods: fl.floods_fields, floodHa: fl.flooded_field_ha };
}
// rilevato dal profilo dell'asse: sezione trapezia b·h + (m+v)/2·h², impronta (b + (m+v)·h), lunghezza dove serve
function embankment(profile: number[][] | null | undefined, crest: number, b: number, up: number, dn: number) {
  if (!profile || profile.length < 2) return null;
  const s = (up + dn) / 2;
  let fill = 0, foot = 0, len = 0;
  for (let i = 1; i < profile.length; i++) {
    const [x0, z0] = profile[i - 1], [x1, z1] = profile[i];
    const dx = x1 - x0; if (dx <= 0) continue;
    const h0 = Math.max(0, crest - z0), h1 = Math.max(0, crest - z1);
    if (h0 <= 0 && h1 <= 0) continue;
    const f = h0 > 0 && h1 > 0 ? 1 : h0 > 0 ? h0 / (h0 + (z1 - crest)) : h1 / (h1 + (z0 - crest));   // tratto in cui il terreno sta sotto
    const w = dx * Math.max(0, Math.min(1, f));
    const A = (hh: number) => (hh > 0 ? b * hh + s * hh * hh : 0), W = (hh: number) => (hh > 0 ? b + 2 * s * hh : 0);
    fill += ((A(h0) + A(h1)) / 2) * w; foot += ((W(h0) + W(h1)) / 2) * w; len += w;
  }
  const openEnds = profile[0][1] < crest || profile[profile.length - 1][1] < crest;
  return { fill, foot, len, openEnds };
}
// bilancio mensile, 3 anni partendo vuoto (si tiene il terzo): come simulate_reservoir del server
export function simulate(vmax: number, amax: number, inflow: number[], rain: number[], eto: number[], draw: number[] | null, dead = 0.1) {
  let V = 0;
  let out = { store: [] as number[], evap: [] as number[], draw: [] as number[], spill: [] as number[], rainLake: [] as number[], short: [] as number[], delivered: 0, spillT: 0, evapT: 0 };
  for (let yr = 0; yr < 3; yr++) {
    const o = { store: [] as number[], evap: [] as number[], draw: [] as number[], spill: [] as number[], rainLake: [] as number[], short: [] as number[], delivered: 0, spillT: 0, evapT: 0 };
    for (let m = 0; m < 12; m++) {
      const A = V > 0 && vmax > 0 ? amax * Math.pow(V / vmax, 2 / 3) : 0;
      V += (inflow[m] ?? 0) + (A * ((rain[m] ?? 0) - (eto[m] ?? 0) * 1.05)) / 1000;
      const e = (A * (eto[m] ?? 0) * 1.05) / 1000;
      V = Math.max(0, V);
      let sp = 0; if (V > vmax) { sp = V - vmax; V = vmax; }
      const want = draw ? draw[m] ?? 0 : 0;
      const w = Math.min(want, Math.max(0, V - dead * vmax));
      V -= w;
      o.store.push(V); o.evap.push(e); o.draw.push(w); o.spill.push(sp); o.rainLake.push((A * (rain[m] ?? 0)) / 1000); o.short.push(want - w);
      o.delivered += w; o.spillT += sp; o.evapT += e;
    }
    out = o;
  }
  return out;
}

// Movimenti terra di una diga in terra con i dati (eventualmente modificati) e lo scavo nell'invaso, in m³:
// scotico, taglione, sfioratore, rilevato, terra in banco/da cava/in avanzo, giorni di lavoro e viaggi di camion.
export function damBase(d: api.DamSite): DamEdit { return { h: d.h_m, fb: +(d.z_crest - d.z_fsl).toFixed(2), b: d.h_m < 6 ? 3 : 4, up: 3, dn: 2.5 }; }
// larghezza di massima della soglia: ~3 m per km² fino a 40 m, poi cresce con la piena, che sale meno del bacino (A^0,7); nessun tetto nascosto
export const spillW = (d: api.DamSite) => { const km2 = d.catch_ha / 100, w = km2 * 3; return Math.max(5, Math.min(400, Math.round(w <= 40 ? w : 40 * Math.pow(w / 40, 0.7)))); };
export const BIG_CATCH = 3000;         // ha: oltre, la soglia va calcolata sulla piena di progetto
export function damEarthworks(d: api.DamSite, E: DamEdit, curveIn: api.DamCurvePt[] | null | undefined, digTotal = 0) {
  const curve = (curveIn ?? []).filter((c) => c.vol_m3 > 0).sort((a, b) => a.h_m - b.h_m);
  const zFsl = d.z_bed + E.h, zCrest = zFsl + E.fb, hDam = zCrest - d.z_bed;
  const emb = embankment(d.profile, zCrest, E.b, E.up, E.dn);
  // il profilo è campionato più largo del rilievo usato nella ricerca: lo si tara sull'altezza valutata più vicina,
  // così con i dati di Argus i numeri coincidono con quelli della ricerca e le modifiche restano coerenti
  const near = curve.reduce<CurvePt | null>((a, c) => (!a || Math.abs(c.h_m - E.h) < Math.abs(a.h_m - E.h) ? c : a), null);
  const cal = (() => {
    if (!emb || !near) return { f: 1, a: 1, l: 1 };
    const ref = embankment(d.profile, near.z_crest, near.h_m < 6 ? 3 : 4, 3, 2.5);
    if (!ref || ref.fill <= 0) return { f: 1, a: 1, l: 1 };
    const r = (x: number, y: number) => (y > 0 && x > 0 ? Math.max(0.6, Math.min(1.6, x / y)) : 1);
    return { f: r(near.fill_m3, ref.fill), a: r(near.foot_m2, ref.foot), l: r(near.len_m, ref.len) };
  })();
  const embank = emb ? emb.fill * cal.f : near?.fill_m3 ?? d.fill_m3;
  const footM2 = emb ? emb.foot * cal.a : near?.foot_m2 ?? d.foot_m2 ?? 0;
  const lenM = emb ? emb.len * cal.l : near?.len_m ?? d.len_m;

  // ---- movimenti terra
  const strip = footM2 * STRIP_M;
  const trD = Math.max(1.5, Math.min(3, hDam / 3)), trW = 3;
  const trench = lenM * trW * trD;
  // troppo pieno: con la posizione scelta lo scavo viene dal profilo vero dello scolo, altrimenti è una stima
  const spO = spillOf(E.sp);
  const spW = E.sp?.w ?? spillW(d);
  const spL = spO ? spO.L + 20 : Math.max(30, Math.round(hDam * 6));
  const spill = spO ? spillVol(spO, spW, zFsl) : spW * spL * (E.fb + 0.5);
  const needBank = (embank + trench) * BANK;                 // terra in banco che serve al rilevato e al taglione
  const dig = digTotal;                                       // scavo nell'invaso (bordi e fondo), in banco
  const reuse = Math.min(dig, needBank);                      // si riusa nel rilevato
  const borrowBank = needBank - reuse;                        // resta da prendere in cava
  const surplus = dig - reuse;                                // terra scavata in avanzo
  const borrowLoose = (borrowBank + surplus) * LOOSE;
  const totalMoved = strip + trench + spill + needBank + surplus;
  const days = Math.ceil((embank + trench + surplus) / TEAM_M3_DAY);
  const trips = Math.ceil(borrowLoose / TRUCK_M3);
  return { emb, embank, strip, trench, spill, spW, spL, trD, trW, hDam, zFsl, zCrest, lenM, footM2, near, cal, needBank, dig, reuse, borrowBank, surplus, borrowLoose, totalMoved, days, trips };
}

export default function DamSim({ sites, need, rain, eto, t, fmt, lang, uM, uHa, initial, coverTarget, onCoverTarget, edits, onEdit, onSpill, spillBusy }: {
  sites: SimSite[]; need: api.DamNeed | null | undefined; rain: number[]; eto: number[];
  t: T; fmt: Fmt; lang: string; uM: (m: number, dp?: number) => string; uHa: (ha: number, dp?: number) => string; initial?: string | null;
  coverTarget: number; onCoverTarget: (p: number) => void; edits: Record<string, DamEdit>; onEdit: (key: string, e: DamEdit | null) => void;
  onSpill: (key: string, site: api.DamSite, e: DamEdit, pick: boolean) => void; spillBusy: boolean;
}) {
  const [key, setKey] = useState<string>(initial && sites.some((s) => s.key === initial) ? initial : sites[0]?.key ?? "");
  const cur = sites.find((s) => s.key === key) ?? sites[0];
  const curve = useMemo(() => (cur?.site.curve ?? []).filter((c) => c.vol_m3 > 0).sort((a, b) => a.h_m - b.h_m), [cur]);
  if (!cur) return <p className="text-[12px] text-sage-dark bg-panel rounded-lg px-3 py-3 text-center" data-dam-sim-empty>{t("Prima cerca i siti (o valuta un sito tuo): la simulazione parte da una diga trovata.")}</p>;
  const d = cur.site;
  const n0 = (v: number) => fmt(Math.round(v)), n1 = (v: number) => fmt(v, { maximumFractionDigits: 1 });
  const m3 = (v: number) => `${n0(v)} m³`;
  const monS = (i: number) => { try { return new Date(2000, i, 1).toLocaleString(lang, { month: "short" }); } catch { return String(i + 1); } };
  const monL = (i: number) => { try { return new Date(2000, i, 1).toLocaleString(lang, { month: "long" }); } catch { return String(i + 1); } };

  // ---- dati della diga: quelli di Argus o quelli modificati
  const base: DamEdit = damBase(d);
  const E: DamEdit = { ...base, ...(edits[cur.key] ?? {}) };
  const edited = !!edits[cur.key] && ((["h", "fb", "b", "up", "dn"] as const).some((k) => Math.abs(E[k] - base[k]) > 1e-9) || (E.ds ?? 0) > 0 || (E.db ?? 0) > 0 || !!E.sp);
  const hMax = curve.length ? curve[curve.length - 1].h_m : d.h_m;
  const hMin = Math.min(0.5, d.h_m);
  const setE = (patch: Partial<DamEdit>) => onEdit(cur.key, { ...E, ...patch });

  const dm = need?.month_m3 && need.month_m3.length === 12 ? need.month_m3 : null;
  const inflow = d.inflow_month_m3 ?? Array(12).fill(0);
  const calc = (h: number) => {
    const L0 = curve.length ? lakeAt(curve, h) : { vol: d.vol_m3, areaM2: d.area_ha * 1e4, floods: !!d.floods_fields, floodHa: d.flooded_field_ha ?? 0 };
    const dig = digVol(curve, h, E.ds ?? 0, E.db ?? 0);
    const L = { ...L0, vol: L0.vol + dig.total };                       // lo scavo aggiunge volume, la superficie resta quella
    // volume morto: il 10% dell'invaso senza scavo (l'acqua scavata sotto lo scarico si prende pompando)
    const S = simulate(L.vol, L.areaM2, inflow, rain, eto, dm, L.vol > 0 ? (DEAD * L0.vol) / L.vol : DEAD);
    const net = dm ? S.delivered : Math.max(0, Math.max(...S.store) - DEAD * L0.vol);
    return { ...L, vol0: L0.vol, dig, S, net, cover: need?.m3 ? (net / need.m3) * 100 : null };
  };
  const C = calc(E.h);
  // altezza più bassa che copre la percentuale richiesta (passi di 10 cm fino all'altezza massima valutata)
  const hFor = (() => {
    if (!need?.m3 || !dm) return null;
    for (let h = Math.max(0.5, hMin); h <= hMax + 1e-9; h = Math.round((h + 0.1) * 10) / 10) {
      const c = calc(h).cover ?? 0;
      if (Math.round(c) >= coverTarget) return h;
    }
    return -1;
  })();

  const EW = damEarthworks(d, E, curve, C.dig.total);
  const { emb, embank, strip, trench, spill, spW, spL, trD, trW, hDam, zFsl, zCrest, lenM, footM2, needBank, reuse, borrowBank, surplus, borrowLoose, totalMoved, days, trips } = EW;
  const dig = C.dig.total;
  const lakeM2 = C.areaM2;
  const borrowDepth = lakeM2 > 0 ? needBank / (lakeM2 * 0.5) : 0;              // presa nella metà più bassa dell'invaso

  // ---- acqua e scorta
  const H = { vol_m3: C.vol, store_m3: C.S.store, evap_m: C.S.evap, draw_m: C.S.draw, spill_m: C.S.spill, rain_lake_m: C.S.rainLake, short_m: C.S.short };
  const irrDays = dm ? dm.reduce((a, v, i) => a + (v > 0 ? MDAYS[i] : 0), 0) : 0;
  const dayAvg = dm && irrDays ? dm.reduce((a, v) => a + v, 0) / irrDays : need?.m3 && need.weeks ? need.m3 / (need.weeks * 7) : 0;
  const dayPeak = dm ? Math.max(...dm.map((v, i) => v / MDAYS[i])) : need?.peak_mm_day && need.ha ? need.peak_mm_day * 10 * need.ha : dayAvg;
  const usable = (v: number) => Math.max(0, v - DEAD * H.vol_m3);
  const stDays = H.store_m3.map((v) => (dayAvg > 0 ? usable(v) / dayAvg : null));
  const mMax = H.store_m3.indexOf(Math.max(...H.store_m3));
  const best = usable(H.store_m3[mMax] ?? 0);
  const bestDays = dayAvg > 0 ? best / dayAvg : null, bestPeak = dayPeak > 0 ? best / dayPeak : null;
  const short = H.short_m.reduce((a, v) => a + v, 0);
  const cover = C.cover != null ? Math.min(999, Math.round(C.cover)) : null;   // intero, come nella ricerca
  const autonomy = (() => {
    if (!dm || best <= 0) return null;
    let V = H.store_m3[mMax], n = 0;
    for (let k = 1; k <= 24 && n < 730; k++) {
      const m = (mMax + k) % 12;
      for (let g = 0; g < MDAYS[m]; g++) {
        const A = lakeM2 * Math.pow(Math.max(0, V) / Math.max(1, H.vol_m3), 2 / 3);
        V -= dm[m] / MDAYS[m] + (A * (eto[m] ?? 0) * 1.05) / 1000 / MDAYS[m];
        if (V <= DEAD * H.vol_m3) return { days: n, until: m };
        n++;
      }
    }
    return { days: n, until: -1 };
  })();
  const dTxt = (v: number | null) => (v == null ? "–" : v >= 365 ? `${n1(v / 30.4)} ${t("mesi")}` : `${n0(v)} ${t("giorni")}`);
  const ok = cover != null && cover >= coverTarget;
  const num = (k: Exclude<keyof DamEdit, "sp">, lab: string, min: number, max: number, step: number, unit: string) => (
    <label className="text-[11px] text-sage-dark">{lab}
      <div className="mt-0.5 flex items-center gap-1">
        <NumInput type="number" min={min} max={max} step={step} value={+(E[k] ?? 0).toFixed(2)} data-dam-edit={k}
          onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && e.target.value !== "") setE({ [k]: Math.max(min, Math.min(max, v)) } as Partial<DamEdit>); }}
          className="field-input px-2 py-1.5 text-sm" />
        <span className="shrink-0 text-[11px]">{unit}</span>
      </div>
    </label>);

  return (
    <div className="space-y-3" data-dam-sim>
      {/* scelta del sito */}
      <div className="flex flex-wrap gap-1" data-dam-sim-sites>
        {sites.map((s) => (
          <button key={s.key} type="button" onClick={() => setKey(s.key)} data-dam-sim-site={s.key}
            className={"rounded-md px-2.5 py-1 text-[11px] font-bold " + (s.key === cur.key ? "bg-[#b91c1c] text-white" : "bg-panel text-brand-darker")}>{s.label}{edits[s.key] ? " ✎" : ""}</button>))}
      </div>

      {(d.catch_truncated || d.catch_ha > BIG_CATCH) && <p className="rounded-lg px-2.5 py-2 text-[11.5px] font-semibold leading-snug text-justify" style={{ background: "#fff1c9", color: "#7a4a00" }} role="note" data-dam-sim-catch>{d.catch_truncated
        ? t("Il bacino a monte è almeno {a}, ma non è misurato per intero: acqua in arrivo e piena possono essere maggiori. Lo sfioratore va calcolato sulla piena di progetto.", { a: uHa(d.catch_ha) })
        : t("Bacino a monte grande ({a}): la larghezza dello sfioratore è solo indicativa, va calcolata sulla piena di progetto.", { a: uHa(d.catch_ha) })}</p>}

      {/* dati della diga, modificabili */}
      <section className="rounded-lg bg-panel px-2.5 py-2 space-y-2" data-dam-sim-edit>
        <div className="flex items-baseline gap-2">
          <div className="flex-1 text-[12px] font-semibold text-brand-darker">{t("Dati della diga")}</div>
          {edited && <button type="button" className="text-[11px] text-brand-mid" onClick={() => onEdit(cur.key, null)} data-dam-edit-reset>↺ {t("Valori di Argus")}</button>}
        </div>
        <div>
          <div className="flex items-center justify-between text-[11px] text-sage-dark"><span>{t("Profondità dell'acqua alla diga")}</span>
            <b className="text-brand-darker tabular-nums" data-dam-sim-hval>{uM(E.h, 1)}{Math.abs(E.h - d.h_m) < 0.05 ? " ★" : ""}</b></div>
          <input type="range" min={hMin} max={hMax} step={0.1} value={E.h} onChange={(e) => setE({ h: Number(e.target.value) })} className="w-full accent-[#123524]" data-dam-sim-range />
          <div className="flex justify-between text-[10px] text-sage-dark"><span>{uM(hMin, 1)}</span><span>★ {t("Argus: {h}", { h: uM(d.h_m, 1) })}</span><span>{uM(hMax, 1)}</span></div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {num("h", t("Profondità dell'acqua"), hMin, hMax, 0.1, "m")}
          {num("fb", t("Franco sopra l'acqua"), 0.5, 2.5, 0.1, "m")}
          {num("b", t("Larghezza del coronamento"), 2, 8, 0.5, "m")}
          <div className="grid grid-cols-2 gap-1">
            {num("up", t("Scarpa di monte"), 2, 4, 0.1, "1:x")}
            {num("dn", t("Scarpa di valle"), 1.5, 3.5, 0.1, "1:x")}
          </div>
        </div>
        <div className="rounded-md bg-white px-2 py-1.5 space-y-1.5" data-dam-sim-dig>
          <div className="text-[11px] font-semibold text-brand-darker">⛏ {t("Scavo dentro l'invaso")}</div>
          <div className="grid grid-cols-2 gap-2">
            {num("ds", t("Bordi: profondità minima"), 0, 5, 0.1, "m")}
            {num("db", t("Fondo: approfondimento"), 0, 5, 0.1, "m")}
          </div>
          {C.dig.total > 0 ? <p className="text-[11px] text-brand-darker" data-dam-sim-dig-txt>{t("Lo scavo aggiunge {v} all'invaso ({a} → {b}).", { v: m3(C.dig.total), a: m3(C.vol0), b: m3(C.vol) })}
            {C.dig.pump > 1 ? " " + t("{p} stanno sotto lo scarico di fondo della diga: si usano pompando.", { p: m3(C.dig.pump) }) : ""}</p>
            : <p className="text-[10px] text-sage-dark leading-snug">{t("Più capacità senza alzare la diga: si scavano i bordi poco profondi e si abbassa il fondo, così sulla stessa superficie (e con la stessa evaporazione) sta più acqua. La terra serve per il rilevato.")}</p>}
          {C.dig.total > 0 && C.S.spillT < 0.02 * C.vol && Math.max(...C.S.store) < 0.95 * C.vol && (
            <p className="text-[11px] text-amber-700 leading-snug text-justify" data-dam-sim-dig-nofill>{t("Lo scavo aumenta la capacità ma non l'acqua utile: in un anno medio dal bacino arrivano solo {i} e l'invaso si riempie al massimo al {p}%. Scavare serve quando la diga sfiora; qui conviene un bacino a monte più grande o riempire l'invaso pompando da un'altra fonte.", { i: m3(inflow.reduce((a, x) => a + x, 0)), p: String(Math.round((Math.max(...C.S.store) / Math.max(1, C.vol)) * 100)) })}</p>)}
        </div>
        <p className="text-[10px] text-sage-dark leading-snug text-justify">{t("Profondità fino a {h}: più in alto il sito non regge (spalle troppo basse o invaso troppo esteso) oppure si supera l'«Altezza d'acqua massima» della ricerca. Volume e superficie fra un'altezza valutata e l'altra sono interpolati.", { h: uM(hMax, 1) })}</p>
        {emb?.openEnds && <p className="text-[11px] text-amber-700">{t("Con questo coronamento la diga supera il terreno misurato ai lati: le spalle vanno verificate, la terra è sottostimata.")}</p>}
      </section>

      {/* copertura richiesta della stagione irrigua */}
      {need?.m3 ? (
        <section className={"rounded-lg px-2.5 py-2 space-y-1.5 border " + (ok ? "border-brand-mid/40 bg-white" : "border-amber-300 bg-amber-50")} data-dam-sim-cover>
          <div className="grid grid-cols-[1fr_auto] items-end gap-2">
            <label className="text-[11px] text-sage-dark">{t("Copertura richiesta della stagione irrigua")}
              <div className="mt-0.5 flex items-center gap-1">
                <NumInput type="number" min={5} max={100} step={5} value={coverTarget} data-dam-cover-target
                  onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && e.target.value !== "") onCoverTarget(Math.max(5, Math.min(100, Math.round(v)))); }}
                  className="field-input px-2 py-1.5 text-sm w-24" /><span className="text-[11px]">%</span>
              </div></label>
            <div className="text-right"><div className="text-[10px] text-sage-dark">{t("Copertura con questa diga")}</div>
              <b className={"text-[18px] tabular-nums " + (ok ? "text-brand-mid" : "text-amber-700")} data-dam-sim-cover-val>{cover == null ? "–" : `${fmt(cover)}%`}</b></div>
          </div>
          <p className="text-[12px] text-brand-darker" data-dam-sim-cover-txt>
            {hFor == null ? null : hFor < 0
              ? t("Neanche a {h} si arriva al {p}%: serve un secondo invaso o meno ettari.", { h: uM(hMax, 1), p: String(coverTarget) })
              : t("Per coprire il {p}% della stagione basta l'acqua a {h} ({v} di invaso).", { p: String(coverTarget), h: uM(hFor, 1), v: m3(calc(hFor).vol) })}
            {hFor != null && hFor > 0 && Math.abs(hFor - E.h) >= 0.05 && (
              <button type="button" className="ml-2 rounded-md bg-brand-darker px-2 py-0.5 text-[11px] font-semibold text-white" onClick={() => setE({ h: hFor })} data-dam-sim-use-h>{t("Usa {h}", { h: uM(hFor, 1) })}</button>)}
          </p>
          <p className="text-[10px] text-sage-dark">{t("Fabbisogno della stagione {v}: il {p}% sono {q}.", { v: m3(need.m3), p: String(coverTarget), q: m3((need.m3 * coverTarget) / 100) })}</p>
        </section>
      ) : null}

      {/* numeri principali */}
      <div className="grid grid-cols-2 gap-1.5" data-dam-sim-kpi>
        <Kpi k={t("Acqua invasata")} v={m3(C.vol)} s={`${uHa(C.areaM2 / 1e4, 1)} · ${t("profondità media {d}", { d: uM(C.vol / Math.max(1, lakeM2), 1) })}`} />
        <Kpi k={t("Acqua utile in un anno")} v={m3(C.net)} s={cover != null ? (cover >= 100 ? t("copre il fabbisogno") : t("copre il {p}%", { p: String(cover) })) : t("senza prelievi")} accent={cover != null && !ok ? "amber" : undefined} />
        <Kpi k={t("Terra da muovere")} v={m3(totalMoved)} s={t("{r} m³ d'acqua per m³ di rilevato", { r: n1(C.vol / Math.max(1, embank)) })} />
        <Kpi k={t("Scorta a fine {m}", { m: monL(mMax) })} v={dTxt(bestDays)} s={bestPeak != null ? t("{d} al consumo di punta", { d: dTxt(bestPeak) }) : m3(best)} data="reserve" />
      </div>

      <DamSpill sp={E.sp} zFsl={zFsl} w={spW} fb={E.fb} spill={spill} busy={spillBusy} t={t} fmt={fmt} onSuggest={() => onSpill(cur.key, d, E, false)} onPick={() => onSpill(cur.key, d, E, true)} onChange={(sp) => setE({ sp })} />
      <DamHydro key={cur.key} h={E.h} vmax={H.vol_m3} store={H.store_m3} spill={H.spill_m} draw={dm ? H.draw_m : null} gravity={d.gravity !== "no"} monS={monS} t={t} fmt={fmt} />

      {/* ---------------- movimenti terra */}
      <section className="rounded-lg bg-panel px-2.5 py-2 space-y-2" data-dam-sim-earth>
        <div className="text-[12px] font-semibold text-brand-darker">{t("Movimenti terra")}</div>
        {d.profile && d.profile.length > 3 && <AxisProfile pts={d.profile} zFsl={zFsl} zCrest={zCrest} t={t} fmt={fmt} />}
        <DamSection H={hDam} hw={E.h} b={E.b} up={E.up} dn={E.dn} trD={trD} t={t} fmt={fmt} />
        <table className="w-full text-[11px] tabular-nums" data-dam-sim-earth-table>
          <tbody>
            <Row k={t("Lunghezza della diga al coronamento")} v={`${n0(lenM)} m`} />
            <Row k={t("Scotico del terreno vegetale ({c} cm sotto il rilevato, {a})", { c: String(STRIP_M * 100), a: `${n0(footM2)} m²` })} v={m3(strip)} />
            <Row k={t("Scavo del taglione ({w} × {d} m lungo l'asse)", { w: String(trW), d: n1(trD) })} v={m3(trench)} />
            <Row k={E.sp ? t("Scavo del troppo pieno e dello scolo (soglia {w} m, lungo {l} m)", { w: n1(spW), l: n0(spL) }) : t("Scavo dello sfioratore laterale (soglia {w} m, lungo {l} m, stima di massima)", { w: String(spW), l: String(spL) })} v={m3(spill)} />
            <Row k={t("Rilevato compattato (corpo diga)")} v={m3(embank)} b />
            <Row k={t("Riempimento del taglione con terra argillosa compattata")} v={m3(trench)} />
            {dig > 0 && (<>
              <Row k={t("Scavo dei bordi dell'invaso (profondità minima {d})", { d: uM(E.ds ?? 0, 1) })} v={m3(C.dig.side)} />
              <Row k={t("Approfondimento del fondo ({d})", { d: uM(E.db ?? 0, 1) })} v={m3(C.dig.bottom)} />
              <Row k={t("Terra dello scavo riusata nel rilevato")} v={m3(reuse)} />
              {surplus > 1 && <Row k={t("Terra scavata in avanzo da sistemare")} v={m3(surplus)} />}
            </>)}
            <Row k={dig > 0 ? t("Terra da cava fuori dall'invaso, in banco") : t("Terra da cava, in banco (calo di compattazione {p}%)", { p: String(Math.round((BANK - 1) * 100)) })} v={m3(borrowBank)} />
            <Row k={t("Terra da trasportare, sciolta (rigonfiamento {p}%)", { p: String(Math.round((LOOSE - 1) * 100)) })} v={m3(borrowLoose)} />
            <Row k={t("Totale scavi e riporti")} v={m3(totalMoved)} b />
          </tbody>
        </table>
        <div className="grid grid-cols-2 gap-1.5 text-[11px]">
          <div className="rounded-md bg-white px-2 py-1.5"><div className="text-sage-dark text-[10px]">{t("Tempo di lavoro")}</div><b className="text-brand-darker" data-dam-sim-days>{t("{n} giorni", { n: n0(days) })}</b><div className="text-[10px] text-sage-dark">{t("una squadra tipo, {v} m³ compattati al giorno", { v: n0(TEAM_M3_DAY) })}</div></div>
          <div className="rounded-md bg-white px-2 py-1.5"><div className="text-sage-dark text-[10px]">{t("Viaggi di camion")}</div><b className="text-brand-darker">{n0(trips)}</b><div className="text-[10px] text-sage-dark">{t("da {v} m³ sciolti", { v: String(TRUCK_M3) })}</div></div>
        </div>
        {lakeM2 > 0 && dig <= 0 && <p className="text-[11px] text-brand-darker">{t("Se la terra si prende dentro l'invaso, nella metà più bassa, il fondo scende di circa {d} e l'invaso guadagna {v}.", { d: uM(borrowDepth, 1), v: m3(needBank) })}</p>}
        <p className="text-[10px] text-sage-dark leading-snug text-justify">{t("Diga omogenea in terra: coronamento {b} m, scarpa di monte 1:{u}, di valle 1:{v}, franco {f} sopra l'acqua. Sfioratore laterale su terreno naturale dimensionato a stima sul bacino: va verificato sulla piena di progetto.", { b: n1(E.b), u: n1(E.up), v: n1(E.dn), f: uM(E.fb, 1) })}</p>
      </section>

      {/* ---------------- acqua mese per mese */}
      <section className="rounded-lg bg-panel px-2.5 py-2 space-y-2" data-dam-sim-water>
        <div className="text-[12px] font-semibold text-brand-darker">{t("Volumi d'acqua mese per mese (anno medio)")}</div>
        <WaterChart inflow={inflow} rainLake={H.rain_lake_m} evap={H.evap_m} draw={H.draw_m} spill={H.spill_m} store={H.store_m3} vmax={H.vol_m3} monS={monS} t={t} fmt={fmt} />
        <div className="overflow-x-auto">
          <table className="w-full text-[10px] tabular-nums" data-dam-sim-month-table>
            <thead><tr className="text-sage-dark">
              <th className="text-left font-normal">{t("Mese")}</th><th className="text-right font-normal">{t("Entra")}</th><th className="text-right font-normal">{t("Evapora")}</th>
              <th className="text-right font-normal">{t("Irriga")}</th><th className="text-right font-normal">{t("Sfiora")}</th><th className="text-right font-normal">{t("Invaso")}</th><th className="text-right font-normal">{t("Scorta")}</th></tr></thead>
            <tbody>
              {H.store_m3.map((v, i) => (
                <tr key={i} className={"border-t border-black/5 " + (i === mMax ? "font-semibold text-brand-darker" : "")}>
                  <td className="capitalize">{monS(i)}</td>
                  <td className="text-right">{n0((inflow[i] ?? 0) + (H.rain_lake_m[i] ?? 0))}</td>
                  <td className="text-right">{n0(H.evap_m[i] ?? 0)}</td>
                  <td className={"text-right " + ((H.short_m[i] ?? 0) > 1 ? "text-amber-700" : "")}>{n0(H.draw_m[i] ?? 0)}{(H.short_m[i] ?? 0) > 1 ? "*" : ""}</td>
                  <td className="text-right">{n0(H.spill_m[i] ?? 0)}</td>
                  <td className="text-right">{fmt(Math.round((v / Math.max(1, H.vol_m3)) * 100))}%</td>
                  <td className="text-right" data-dam-sim-days-month={i}>{stDays[i] == null ? "–" : stDays[i]! >= 365 ? `${n1(stDays[i]! / 30.4)} ${t("mesi")}` : `${n0(stDays[i]!)} g`}</td>
                </tr>))}
            </tbody>
          </table>
        </div>
        <p className="text-[10px] text-sage-dark leading-snug text-justify">{t("Volumi in m³. Entra: deflusso del bacino e pioggia sullo specchio. Scorta: acqua utile a fine mese (senza il 10% sul fondo) divisa per il consumo medio dei giorni d'irrigazione, {v} al giorno.", { v: m3(dayAvg) })}{short > 1 ? " " + t("* mese in cui l'acqua non basta: mancano {v} nell'anno.", { v: m3(short) }) : ""}</p>
      </section>

      {/* ---------------- scorta */}
      <section className="rounded-lg bg-white border border-black/5 px-2.5 py-2 space-y-1 text-[12px]" data-dam-sim-reserve>
        <div className="text-[12px] font-semibold text-brand-darker">{t("Scorta immagazzinata")}</div>
        {dayAvg > 0 ? (<>
          <p className="text-brand-darker text-justify" data-dam-sim-reserve-txt>{t("A fine {m} l'invaso contiene {v} utili: {d} di irrigazione al consumo medio ({a}/giorno), {p} al consumo di punta ({q}/giorno).",
            { m: monL(mMax), v: m3(best), d: dTxt(bestDays), a: m3(dayAvg), p: dTxt(bestPeak), q: m3(dayPeak) })}</p>
          {autonomy && <p className="text-sage-dark text-justify">{autonomy.until >= 0
            ? t("Senza altre piogge, con i prelievi della stagione e l'evaporazione, la scorta dura {n} giorni: si esaurisce a {m}.", { n: n0(autonomy.days), m: monL(autonomy.until) })
            : t("Senza altre piogge, con i prelievi della stagione e l'evaporazione, la scorta dura più di due anni.")}</p>}
          <p className="text-sage-dark">{t("Fabbisogno della stagione: {v} · acqua consegnata in un anno medio: {n}", { v: m3(need?.m3 ?? 0), n: m3(C.net) })}</p>
        </>) : <p className="text-sage-dark">{t("Imposta coltura, ettari e settimane in «Dimensionamento dell'invaso» per calcolare i giorni di scorta.")}</p>}
        {C.floods && <p className="text-amber-700">{t("Con questa altezza l'invaso allaga {a} di campo.", { a: uHa(C.floodHa, 1) })}</p>}
      </section>
      <p className="text-[10px] text-sage-dark leading-snug text-justify">{t("Simulazione di massima dal rilievo satellitare: per il progetto servono rilievo topografico, prove geotecniche della terra di cava e della fondazione, e il calcolo dello sfioratore sulla piena.")}</p>
    </div>
  );
}

export function Kpi({ k, v, s, accent, data }: { k: string; v: string; s: string; accent?: "amber"; data?: string }) {
  return (
    <div className="rounded-lg bg-white border border-black/5 px-2.5 py-2" data-dam-sim-kpi-item={data}>
      <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-sage-dark">{k}</div>
      <div className="text-[15px] font-extrabold text-brand-darker tabular-nums leading-tight">{v}</div>
      <div className={"text-[10px] leading-tight " + (accent === "amber" ? "text-amber-700" : "text-sage-dark")}>{s}</div>
    </div>
  );
}
export function Row({ k, v, b }: { k: string; v: string; b?: boolean }) {
  return <tr className={"border-t border-black/5 " + (b ? "font-semibold text-brand-darker" : "text-sage-dark")}><td className="py-0.5 pr-2">{k}</td><td className="py-0.5 text-right whitespace-nowrap">{v}</td></tr>;
}

// Profilo del terreno lungo l'asse con l'acqua e il coronamento: la parte in marrone scuro è il rilevato.
function AxisProfile({ pts, zFsl, zCrest, t, fmt }: { pts: number[][]; zFsl: number; zCrest: number; t: T; fmt: Fmt }) {
  const W = 320, Hh = 124, pl = 30, pr = 6, pt = 12, pb = 18;
  const x0 = pts[0][0], x1 = pts[pts.length - 1][0];
  const zmin = Math.min(...pts.map((p) => p[1])), zmax = Math.max(zCrest + 1, Math.max(...pts.map((p) => p[1])));
  const X = (x: number) => pl + ((x - x0) / Math.max(1, x1 - x0)) * (W - pl - pr);
  const Y = (z: number) => pt + (1 - (z - zmin + 0.5) / Math.max(1, zmax - zmin + 0.5)) * (Hh - pt - pb);
  const ground = pts.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(" ");
  // rilevato: tra terreno e coronamento dove il terreno sta sotto
  const dam = pts.filter((p) => p[1] < zCrest);
  const damPoly = dam.length > 1 ? [`${X(dam[0][0])},${Y(zCrest)}`, ...dam.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`), `${X(dam[dam.length - 1][0])},${Y(zCrest)}`].join(" ") : "";
  const wet = pts.filter((p) => p[1] < zFsl);
  const wetPoly = wet.length > 1 ? [`${X(wet[0][0])},${Y(zFsl)}`, ...wet.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`), `${X(wet[wet.length - 1][0])},${Y(zFsl)}`].join(" ") : "";
  const ticks = [zmin, (zmin + zmax) / 2, zmax].map((z) => Math.round(z));
  return (
    <figure data-dam-sim-profile>
      <figcaption className="text-[10px] text-sage-dark">{t("Profilo lungo l'asse della diga (da spalla a spalla, {l} m)", { l: fmt(Math.round(x1 - x0)) })}</figcaption>
      <svg viewBox={`0 0 ${W} ${Hh}`} className="w-full h-auto">
        <polygon points={`${X(x0)},${Hh - pb} ${ground} ${X(x1)},${Hh - pb}`} fill="#e9dcc6" />
        {wetPoly && <polygon points={wetPoly} fill="#93c5fd" opacity="0.55" />}
        {damPoly && <polygon points={damPoly} fill="#a16207" opacity="0.85" />}
        <polyline points={ground} fill="none" stroke="#7c5a2d" strokeWidth="1.4" />
        <line x1={pl} x2={W - pr} y1={Y(zCrest)} y2={Y(zCrest)} stroke="#7c2d12" strokeWidth="1" strokeDasharray="4 3" />
        <line x1={pl} x2={W - pr} y1={Y(zFsl)} y2={Y(zFsl)} stroke="#2563eb" strokeWidth="1" />
        <text x={W - pr} y={Y(zCrest) - 2} textAnchor="end" fontSize="8" fill="#7c2d12">{t("coronamento")} {fmt(zCrest, { maximumFractionDigits: 1 })} m</text>
        <text x={W - pr} y={Y(zFsl) + 9} textAnchor="end" fontSize="8" fill="#1d4ed8">{t("acqua")} {fmt(zFsl, { maximumFractionDigits: 1 })} m</text>
        {ticks.map((z) => <text key={z} x={pl - 3} y={Y(z) + 3} textAnchor="end" fontSize="8" fill="#5b6b60">{fmt(z)}</text>)}
        <text x={pl} y={Hh - 4} fontSize="8" fill="#5b6b60">0</text>
        <text x={W - pr} y={Hh - 4} textAnchor="end" fontSize="8" fill="#5b6b60">{fmt(Math.round(x1 - x0))} m</text>
      </svg>
    </figure>
  );
}

// Sezione tipo del rilevato nel punto più alto, con le quote.
function DamSection({ H, hw, b, up, dn, trD, t, fmt }: { H: number; hw: number; b: number; up: number; dn: number; trD: number; t: T; fmt: Fmt }) {
  const base = b + (up + dn) * H;
  const W = 320, Hh = 96, pad = 14;
  const k = Math.min((W - 2 * pad) / base, (Hh - 22) / Math.max(H + trD, 1));
  const gx = (x: number) => W / 2 + (x - base / 2) * k;   // x in metri dal piede di monte
  const gy = (z: number) => Hh - 6 - Math.max(trD, 0) * k - z * k;
  const p = [[0, 0], [up * H, H], [up * H + b, H], [base, 0]];
  const wx = up * (H - hw > 0 ? hw : H);
  const f1 = (v: number) => fmt(v, { maximumFractionDigits: 1 });
  return (
    <figure data-dam-sim-section>
      <figcaption className="text-[10px] text-sage-dark">{t("Sezione tipo nel punto più alto")} · {t("base {b} m · altezza {h} m · taglione {d} m", { b: f1(base), h: f1(H), d: f1(trD) })}</figcaption>
      <svg viewBox={`0 0 ${W} ${Hh}`} className="w-full h-auto">
        <line x1={0} x2={W} y1={gy(0)} y2={gy(0)} stroke="#7c5a2d" strokeWidth="1.2" />
        <rect x={gx(up * H + b / 2) - (3 * k) / 2} y={gy(0)} width={3 * k} height={trD * k} fill="#78350f" opacity="0.75" />
        <polygon points={`${gx(0)},${gy(0)} ${gx(wx)},${gy(Math.min(hw, H))} ${gx(0) - 20},${gy(Math.min(hw, H))} ${gx(0) - 20},${gy(0)}`} fill="#93c5fd" opacity="0.6" />
        <polygon points={p.map(([x, z]) => `${gx(x).toFixed(1)},${gy(z).toFixed(1)}`).join(" ")} fill="#a16207" opacity="0.85" stroke="#713f12" strokeWidth="1" />
        <text x={gx(up * H + b / 2)} y={gy(H) - 3} textAnchor="middle" fontSize="8" fill="#713f12">{t("coronamento")} {fmt(b, { maximumFractionDigits: 1 })} m</text>
        <text x={gx(up * H * 0.45)} y={gy(H * 0.45) - 4} textAnchor="end" fontSize="8" fill="#1e3a8a">1:{fmt(up, { maximumFractionDigits: 1 })}</text>
        <text x={gx(up * H + b + dn * H * 0.55)} y={gy(H * 0.45) - 4} fontSize="8" fill="#713f12">1:{fmt(dn)}</text>
      </svg>
    </figure>
  );
}

// Barre: sopra l'acqua che entra, sotto quella che esce; linea: acqua nell'invaso a fine mese.
export function WaterChart({ inflow, rainLake, evap, draw, spill, store, vmax, monS, t, fmt }: {
  inflow: number[]; rainLake: number[]; evap: number[]; draw: number[]; spill: number[]; store: number[]; vmax: number; monS: (i: number) => string; t: T; fmt: Fmt;
}) {
  const W = 320, Hh = 150, pl = 6, pr = 6, mid = 78, top = 10, bot = 18;
  const inn = inflow.map((v, i) => v + (rainLake[i] ?? 0));
  const out = evap.map((v, i) => v + (draw[i] ?? 0) + (spill[i] ?? 0));
  const mx = Math.max(1, ...inn, ...out);
  const up = mid - top, dn = Hh - bot - mid;
  const bw = (W - pl - pr) / 12;
  const sY = (v: number) => top + (1 - v / Math.max(1, vmax)) * (Hh - bot - top);
  const line = store.map((v, i) => `${(pl + bw * (i + 0.5)).toFixed(1)},${sY(v).toFixed(1)}`).join(" ");
  const kk = (v: number) => (v >= 1e6 ? `${fmt(+(v / 1e6).toFixed(1))} M` : v >= 1e3 ? `${fmt(Math.round(v / 1e3))} k` : fmt(Math.round(v)));
  return (
    <figure data-dam-sim-chart>
      <svg viewBox={`0 0 ${W} ${Hh}`} className="w-full h-auto">
        {inn.map((v, i) => {
          const x = pl + bw * i + bw * 0.15, w = bw * 0.7;
          const hi = (inflow[i] / mx) * up, hr = ((rainLake[i] ?? 0) / mx) * up;
          const he = (evap[i] / mx) * dn, hd = ((draw[i] ?? 0) / mx) * dn, hs = ((spill[i] ?? 0) / mx) * dn;
          return (
            <g key={i}>
              <title>{`${monS(i)}: +${fmt(Math.round(v))} m³ / −${fmt(Math.round(out[i]))} m³`}</title>
              <rect x={x} y={mid - hi} width={w} height={hi} fill="#3b82f6" />
              <rect x={x} y={mid - hi - hr} width={w} height={hr} fill="#93c5fd" />
              <rect x={x} y={mid} width={w} height={hd} fill="#16a34a" />
              <rect x={x} y={mid + hd} width={w} height={he} fill="#f59e0b" />
              <rect x={x} y={mid + hd + he} width={w} height={hs} fill="#94a3b8" />
              <text x={x + w / 2} y={Hh - 5} textAnchor="middle" fontSize="8" fill="#5b6b60">{monS(i).slice(0, 3)}</text>
            </g>);
        })}
        <line x1={pl} x2={W - pr} y1={mid} y2={mid} stroke="#94a3b8" strokeWidth="0.6" />
        <polyline points={line} fill="none" stroke="#1e3a8a" strokeWidth="1.8" />
        {store.map((v, i) => <circle key={i} cx={pl + bw * (i + 0.5)} cy={sY(v)} r="1.8" fill="#1e3a8a" />)}
        <text x={pl} y={top - 2} fontSize="8" fill="#5b6b60">{t("entra")} ↑ {kk(mx)} m³</text>
        <text x={W - pr} y={top - 2} textAnchor="end" fontSize="8" fill="#1e3a8a">— {t("invaso")} ({t("pieno")} {kk(vmax)} m³)</text>
      </svg>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-sage-dark">
        <Leg c="#3b82f6" l={t("deflusso dal bacino")} /><Leg c="#93c5fd" l={t("pioggia sullo specchio")} /><Leg c="#16a34a" l={t("prelievo per irrigare")} />
        <Leg c="#f59e0b" l={t("evaporazione")} /><Leg c="#94a3b8" l={t("sfioro")} />
      </div>
    </figure>
  );
}
const Leg = ({ c, l }: { c: string; l: string }) => <span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm" style={{ background: c }} />{l}</span>;
