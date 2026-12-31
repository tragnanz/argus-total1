// Rese per ettaro proposte da coltura e luogo, senza e con irrigazione, con e senza concimi.
//  · base: rese medie nazionali FAOSTAT 2020–2024 (yieldData.ts); se il Paese non ha il dato, media dei Paesi della stessa fascia climatica;
//  · acqua: bilancio idrico giornaliero su dieci anni di pioggia ed ET₀ del sito (Open-Meteo · ERA5; di riserva le medie mensili), Kc FAO-56, e funzione FAO-33/66: Y/Ym = 1 − Ky·(1 − ETa/ETm);
//  · concimi: quota di resa che resta senza concimi. Stewart et al. 2005: 40–60 % della resa di mais e frumento viene dai concimi, di più ai tropici;
//    leguminose e arboree sono valori tipici scelti da Argus;
//  · la media nazionale mescola campi irrigui e asciutti, concimati e no: si riporta a «acqua e concimi a sufficienza» con la quota irrigata e i kg/ha di concimi del Paese.
import { curveOf, type Curve } from "@/lib/cropCal";
import { INP, NAT, ZONE } from "@/lib/yieldData";

export type YieldLevel = "avg" | "good";
export type YieldCfg = { iso?: string; auto?: string; at?: string; irr: boolean; fert: boolean; two: boolean; lvl: YieldLevel; used?: { irr: boolean; fert: boolean; lvl: YieldLevel; iso: string; v: Record<string, [number, number]>; cyc: Record<string, number> } };
export const YIELD_DEF: YieldCfg = { irr: true, fert: true, two: false, lvl: "avg" };
export type YieldClim = { tmax: number[]; tmin: number[]; eto_month_mm: number[]; rain_month_mm: number[]; days?: { e: number[]; p: number[]; y1: number; y2: number } };
export type YieldOut = { key: string; dry: number; worst: number | null; wet: number; wet1: number; perY: number; months: number; local: boolean; rainPct: number; defMm: number; sow: number | null; sow2: number | null; cyc: number; nat: number | null; src: "nat" | "zone" | "typ"; sorghum: boolean; warn: "cold" | "warm" | null };

// k: voce FAOSTAT · m: moltiplicatore rispetto alla voce (sesti intensivi, uva da vino/da tavola) · ky · nf: resa senza concimi · t: limiti termici
// t = [temperatura media minima del mese più freddo, massima del mese più freddo (fabbisogno in freddo)]
type P = { k: string; m?: number; ky: number; nf: number; t?: [number, number]; av?: [number, number] };   // av: temperatura media ammessa durante il ciclo (annuali)
const PRM: Record<string, P> = {
  canna: { k: "canna", ky: 1.2, nf: 0.6, t: [10, 99] }, mais: { k: "mais", ky: 1.25, nf: 0.5 }, soia: { k: "soia", ky: 0.85, nf: 0.8 }, medica: { k: "medica", ky: 1.1, nf: 0.8 },
  frumento: { k: "frumento", ky: 1.05, nf: 0.5 }, orzo: { k: "orzo", ky: 1, nf: 0.5 }, riso: { k: "riso", ky: 1.2, nf: 0.55 }, sorgo: { k: "sorgo", ky: 0.9, nf: 0.5 }, miglio: { k: "miglio", ky: 0.9, nf: 0.55 },
  cereali: { k: "cereali", ky: 1.05, nf: 0.5 },
  // Ky FAO-66 per cotone, arachide, girasole, barbabietola, patata e cipolla; gli altri sono valori tipici
  cotone: { k: "cotone", ky: 0.85, nf: 0.6, av: [20, 99] }, arachide: { k: "arachide", ky: 0.7, nf: 0.8, av: [18, 99] }, girasole: { k: "girasole", ky: 0.95, nf: 0.65 }, barbabietola: { k: "barbabietola", ky: 1, nf: 0.6, av: [11, 24] }, colza: { k: "colza", ky: 1, nf: 0.5 },
  patata: { k: "patata", ky: 1.1, nf: 0.5, av: [11, 23] }, cipolla: { k: "cipolla", ky: 1.1, nf: 0.55, av: [11, 30] }, manioca: { k: "manioca", ky: 0.9, nf: 0.65, av: [21, 99] }, igname: { k: "igname", ky: 1, nf: 0.6, av: [22, 99] },
  melograno: { k: "melograno", ky: 0.8, nf: 0.7, t: [0, 20] }, fico: { k: "fico", ky: 0.8, nf: 0.7, t: [1, 20] }, palma_dattero: { k: "palma_dattero", ky: 0.8, nf: 0.7, t: [7, 99] },
  anacardio: { k: "anacardio", ky: 0.8, nf: 0.75, t: [16, 99] }, papaya: { k: "papaya", ky: 1.1, nf: 0.5, t: [16, 99] }, palma_olio: { k: "palma_olio", ky: 1.1, nf: 0.6, t: [20, 99] }, cacao: { k: "cacao", ky: 1, nf: 0.65, t: [19, 99] }, caffe: { k: "caffe", ky: 1, nf: 0.6, t: [12, 99] },
  pomodoro_ind: { k: "pomodoro", m: 1.15, ky: 1.05, nf: 0.5 }, pomodoro_tav: { k: "pomodoro", m: 0.9, ky: 1.05, nf: 0.5 }, ortive: { k: "ortive", ky: 1.05, nf: 0.5 },
  vite_vino: { k: "vite", m: 0.9, ky: 0.85, nf: 0.75, t: [-6, 16] }, vite_tavola: { k: "vite", m: 1.8, ky: 0.85, nf: 0.7, t: [-6, 20] },
  olivo: { k: "olivo", ky: 0.8, nf: 0.7, t: [2, 15] }, olivo_int: { k: "olivo", m: 1.8, ky: 0.8, nf: 0.65, t: [2, 15] }, olivo_sint: { k: "olivo", m: 2, ky: 0.8, nf: 0.65, t: [2, 15] },
  mandorlo: { k: "mandorlo", ky: 1, nf: 0.65, t: [-2, 14] }, nocciolo: { k: "nocciolo", ky: 1, nf: 0.65, t: [-5, 10] }, noce: { k: "noce", ky: 1, nf: 0.65, t: [-6, 12] }, pistacchio: { k: "pistacchio", ky: 0.8, nf: 0.65, t: [-6, 11] },
  melo: { k: "melo", ky: 1, nf: 0.65, t: [-10, 12] }, pero: { k: "pero", ky: 1, nf: 0.65, t: [-9, 12] }, pesco: { k: "pesco", ky: 1, nf: 0.65, t: [-6, 14] }, albicocco: { k: "albicocco", ky: 1, nf: 0.65, t: [-7, 13] },
  ciliegio: { k: "ciliegio", ky: 1, nf: 0.65, t: [-9, 11] }, susino: { k: "susino", ky: 1, nf: 0.65, t: [-9, 14] },
  agrumi: { k: "agrumi", ky: 1.15, nf: 0.6, t: [5, 99] },
  actinidia: { k: "actinidia", ky: 1.1, nf: 0.65, t: [-8, 12] }, avocado: { k: "avocado", ky: 1, nf: 0.65, t: [9, 99] }, banano: { k: "banano", ky: 1.25, nf: 0.5, t: [15, 99] },
  mango: { k: "mango", ky: 0.9, nf: 0.65, t: [13, 99] }, ananas: { k: "ananas", ky: 0.6, nf: 0.45, t: [14, 99] },
};
// ananas in Benin: coltura tutta in asciutto (INSAE, Monographie de la filière de l'ananas au Bénin, 2020): Pain de sucre 45–50 e Cayenne lisse 65 t/ha
// in media, potenziale 65 e 80; perdita del modello sull'altopiano di Allada 15 %. L'effetto dell'acqua sta fra le prove note:
// nessuna differenza a Nsawam, Ghana (Bomarts Farms), +19…+46 % irrigando la stagione secca a Zhanjiang, Cina (MD-2, 2018)
const LOCAL: Record<string, Record<string, { avg: number; good: number; loss: number }>> = { BJ: { ananas: { avg: 56, good: 72, loss: 0.15 } } };
const DRY = 0.17, IRRIG = new Set(["riso", "pomodoro", "ortive", "cipolla", "agrumi", "actinidia", "palma_dattero", "vite", "mandorlo", "pistacchio"]);
const TYP: Record<string, [number, number]> = { medica: [13, 18], melograno: [15, 22] };   // non rilevati da FAOSTAT: media e buona tecnica
const MD = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const MON: number[] = MD.flatMap((n, m) => Array(n).fill(m) as number[]);
const peff = (p: number) => (p <= 0 ? 0 : p <= 250 ? (p * (125 - 0.2 * p)) / 125 : 125 + 0.1 * p);
export const hasYield = (k: string) => !!PRM[k];
export const yieldCountries = () => Object.keys(NAT);

const SORGHUM: Curve = { sow: 5, L: [20, 35, 45, 30], kc: [0.3, 1.05, 0.55], root: 1.2 };   // FAO-56
// ETa/ETm senza irrigazione: suolo di medio impasto (145 mm/m), stress oltre metà dell'acqua disponibile; due anni di avviamento
function rainfed(c: Curve, C: YieldClim, sow0: number, awc: number) {
  const [a, b, d, e] = c.L, [k1, k2, k3] = c.kc, len = Math.min(365, a + b + d + e), taw = awc * c.root * 0.8, raw = taw * 0.5;
  const kc = (j: number) => (j < a ? k1 : j < a + b ? k1 + ((k2 - k1) * (j - a)) / b : j < a + b + d ? k2 : k2 + ((k3 - k2) * (j - a - b - d)) / e);
  // serie giornaliera vera (ruscellamento col metodo SCS, CN ≈ 78; 5 % intercettato dalla chioma); senza, tre anni uguali con le medie mensili
  const T = C.days, E = T ? T.e : [], P = T ? T.p : [];
  if (!T) { const em = C.eto_month_mm.map((x, m) => x / MD[m]), pm = C.rain_month_mm.map((x, m) => peff(x) / MD[m]); for (let y = 0; y < 3; y++) for (const m of MON) { E.push(em[m]); P.push(pm[m]); } }
  const eff = (x: number) => { if (!T || x <= 0) return x; const S = 72, q = x > 0.2 * S ? (x - 0.2 * S) ** 2 / (x + 0.8 * S) : 0; return (x - q) * 0.95; }, out: { r: number; def: number }[] = []; let D = taw * 0.5, sa = 0, sm = 0;
  for (let q = 0; q < E.length; q++) {
    const j = (((q - sow0) % 365) + 365) % 365, on = j < len, et = E[q] * (on ? kc(j) : 0.3);
    if (j === 0) { sa = 0; sm = 0; }
    const ks = D <= raw ? 1 : Math.max(0, (taw - D) / (taw - raw)), ea = et * ks;
    D = Math.max(0, Math.min(taw, D - eff(P[q]) + ea));
    if (on) { sa += ea; sm += et; }
    if (j === len - 1 && q >= len - 1 + (T ? 60 : 365) && sm > 0) out.push({ r: Math.min(1, sa / sm), def: Math.max(0, sm - sa) });   // solo cicli interi, dopo l'avviamento
  }
  const n = Math.max(1, out.length), rs = out.map((x) => x.r).sort((x, y) => x - y);
  return { r: out.reduce((x, y) => x + y.r, 0) / n, def: out.reduce((x, y) => x + y.def, 0) / n, all: rs };
}
const CUM = MD.map((_, m) => MD.slice(0, m).reduce((x, y) => x + y, 0));

export function yieldsFor(keys: string[], C: YieldClim, lat: number, iso: string, cfg: { fert: boolean; two: boolean; lvl: YieldLevel }, awc = 145, cal: Record<string, { sow: number; days: number }> = {}): YieldOut[] {
  const tm = C.tmax.map((x, i) => (x + C.tmin[i]) / 2), cold = Math.min(...tm), z = Math.abs(lat) < 23.5 ? 1 : 0;
  const [kg, ir] = INP[iso] ?? [null, null], si = Math.min(1, (ir ?? 15) / 100), sf = Math.min(1, (kg ?? 90) / 120);
  return keys.filter(hasYield).map((key) => {
    // cereali: dove il frumento non si coltiva valgono sorgo e miglio
    const sorghum = key === "cereali" && NAT[iso]?.cereali == null && (NAT[iso]?.cerealiT != null || cold > 18);
    const p = sorghum ? { ...PRM.cereali, ky: 0.9 } : PRM[key], winter = !sorghum && ["cereali", "frumento", "orzo", "colza"].includes(key);
    const c: Curve = sorghum ? SORGHUM : curveOf(key, lat, cal[key]?.days), len = c.L.reduce((x, y) => x + y, 0), annual = !p.t && key !== "medica";
    let best = { r: -1, def: 0, all: [] as number[] }, sow: number | null = null, sow2: number | null = null, warn: YieldOut["warn"] = null;
    if (annual) {   // semina nel mese in cui la pioggia aiuta di più, fra quelli con temperature adatte
      const fits = (m: number) => { const T: number[] = []; for (let j = 0; j < len; j += 15) T.push(tm[MON[(CUM[m] + j) % 365]]);
        const av = T.reduce((x, y) => x + y, 0) / T.length; return winter ? av >= 6 && av <= 21 && T[T.length - 1] >= 12 : p.av && p.av[0] < 16 ? tm[m] >= 8 && av >= p.av[0] && av <= p.av[1] : tm[m] >= 11 && av >= (p.av?.[0] ?? 16) && Math.min(...T) >= 9; };
      const all = [...Array(12).keys()].filter(fits), usual = (c.sow - 1 + (lat < 0 ? 6 : 0)) % 12;
      let ms = z ? all : all.filter((m) => Math.min((m - usual + 12) % 12, (usual - m + 12) % 12) <= 1);   // fuori dai tropici: il mese abituale, più o meno uno
      if (!ms.length) ms = all;
      if (!ms.length) { ms = [...Array(12).keys()]; if (!winter) warn = p.av && tm.every((x) => x > p.av![1]) ? "warm" : "cold"; else { if (cold > 15) warn = "warm"; else ms = [(9 + (lat < 0 ? 6 : 0)) % 12]; } }
      if (cal[key]) ms = [cal[key].sow - 1];   // mese scelto nel calendario della coltura
      for (const m of ms) { const q = rainfed(c, C, CUM[m], awc); if (q.r > best.r + 0.005) { best = q; sow = m; } }
      // con l'acqua c'è posto per un secondo ciclo? (20 giorni fra l'uno e l'altro)
      if (sow != null && !warn && cold >= 15 && all.includes(sow)) { const s1 = CUM[sow], c2 = all.filter((m) => { const g = (CUM[m] - s1 + 365) % 365; return g >= len + 20 && g + len + 20 <= 365; }); if (c2.length) sow2 = c2[0]; }
    } else {
      best = rainfed(c, C, CUM[(c.sow - 1 + (lat < 0 && len < 330 ? 6 : 0)) % 12], awc);
      if (p.t) warn = cold < p.t[0] ? "cold" : cold > p.t[1] ? "warm" : null;
    }
    // brevi periodi secchi nelle fasi critiche (fioritura): il bilancio stagionale non li vede. Perdita minima DRY·Ky, tarata sul mais in
    // stagione delle piogge a Parakou, Benin (irrigato +27 %: Yessoufou et al. 2026); si somma in quadratura alla perdita del bilancio
    const dl = DRY * p.ky, fY = (r: number) => Math.max(0.05, 1 - Math.hypot(p.ky * (1 - r), dl)), fw = C.days && best.all.length ? best.all.reduce((x, y) => x + fY(y), 0) / best.all.length : fY(best.r), cyc = sow2 != null && cfg.two ? 2 : 1, nf = Math.max(0.3, p.nf - (z && p.nf < 0.8 ? 0.1 : 0));
    const k = sorghum ? "cerealiT" : p.k, m = p.m ?? 1;
    const lo = LOCAL[iso]?.[key], months = key === "ananas" ? Math.max(12, Math.round((cal[key]?.days ?? 540) / 30)) : 12;
    let nat: number | null = null, src: YieldOut["src"] = "typ", top = 0;
    if (TYP[k]) { nat = null; top = TYP[k][cfg.lvl === "good" ? 1 : 0]; }
    else {
      const n = NAT[iso]?.[k]; src = n != null ? "nat" : "zone";
      // pomodoro: oltre 100 t/ha la media nazionale è di serra, qui si parla di pieno campo
      const base = (n != null && k === "pomodoro" ? Math.min(n, 100) : n) ?? ZONE[k][z][0] ?? ZONE[k][1 - z][0] ?? ZONE[k][z][1];
      // anche le medie dei Paesi migliori vengono in gran parte da campi asciutti, salvo le colture di norma irrigate: si riportano ad acqua sufficiente
      const good = Math.max(ZONE[k][z][1] / (1 - dl * (IRRIG.has(k) ? 0.1 : 0.7)), base);
      nat = n ?? null;   // il dato rilevato così com'è, senza il moltiplicatore
      const fwN = Math.max(fw, 0.75), F = (1 - (1 - fwN) * (1 - (n != null ? si : 0.2))) * (nf + (1 - nf) * (n != null ? sf : 0.6));
      const avg = Math.min(base / F, Math.max(good, base * 1.1));
      top = (cfg.lvl === "good" ? Math.max(good, avg) : avg) * m;
    }
    // valori locali misurati in asciutto: si riportano ad acqua sufficiente con la perdita del modello nella zona di produzione
    if (lo) top = (cfg.lvl === "good" ? lo.good : lo.avg) / (1 - lo.loss);
    const wet = top * (cfg.fert ? 1 : nf), r = (v: number) => (v >= 20 ? Math.round(v) : Math.round(v * 10) / 10);
    return { key, wet: r(wet * cyc), wet1: r(wet), perY: 12 / months, months, local: !!lo, cyc, sow2, dry: r(wet * fw), worst: C.days && best.all.length > 3 ? r(wet * fY(best.all[0])) : null, rainPct: Math.round(best.r * 100), defMm: Math.round(best.def / 10) * 10, sow, nat: nat != null ? r(nat) : null, src, sorghum, warn };
  });
}

// Paese del punto (si può sempre cambiare a mano)
export async function countryAt(lat: number, lng: number): Promise<string | null> {
  for (let k = 0; k < 3; k++) try {
    if (k) await new Promise((ok) => setTimeout(ok, 1500 * k));
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=3&lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}`);
    if (!r.ok) continue;
    const j = await r.json(); const c = String(j?.address?.country_code ?? "").toUpperCase(); return /^[A-Z]{2}$/.test(c) ? c : null;
  } catch { /* si riprova */ }
  return null;
}

// dieci anni di pioggia ed ET₀ giornaliere sul punto (365 giorni l'anno), con temperature medie mensili
const memo = new Map<string, YieldClim>();
export async function yieldClimate(lat: number, lng: number): Promise<YieldClim | null> {
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`; if (memo.has(key)) return memo.get(key)!;
  try {
    const y2 = new Date().getFullYear() - 1, y1 = y2 - 9;
    const r = await fetch(`https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&start_date=${y1}-01-01&end_date=${y2}-12-31&timezone=auto&daily=et0_fao_evapotranspiration,precipitation_sum,temperature_2m_max,temperature_2m_min`);
    if (!r.ok) return null;
    const d = (await r.json())?.daily; if (!Array.isArray(d?.time) || d.time.length < 3000) return null;
    const Z = () => Array(12).fill(0) as number[], e: number[] = [], p: number[] = [], em = Z(), pm = Z(), tx = Z(), tn = Z(), n = Z();
    d.time.forEach((ts: string, i: number) => {
      if (ts.slice(5) === "02-29") return;
      const m = +ts.slice(5, 7) - 1, a = +(d.et0_fao_evapotranspiration[i] ?? 0), b = +(d.precipitation_sum[i] ?? 0);
      e.push(a); p.push(b); em[m] += a; pm[m] += b;
      if (d.temperature_2m_max[i] != null && d.temperature_2m_min[i] != null) { tx[m] += +d.temperature_2m_max[i]; tn[m] += +d.temperature_2m_min[i]; n[m]++; }
    });
    const ny = e.length / 365, out: YieldClim = { tmax: tx.map((x, m) => x / Math.max(1, n[m])), tmin: tn.map((x, m) => x / Math.max(1, n[m])), eto_month_mm: em.map((x) => x / ny), rain_month_mm: pm.map((x) => x / ny), days: { e, p, y1, y2 } };
    memo.set(key, out); return out;
  } catch { return null; }
}
