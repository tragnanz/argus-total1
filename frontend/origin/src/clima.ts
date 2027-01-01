// Dati climatici da scaricare: 30 anni mese per mese (NASA POWER) in un punto, e cosa vogliono dire per ogni coltura
import * as C from './calc'
import { COLT, SALE, stagione, bisogno } from './criteri'
import { excel, type Cella, type Foglio } from './excel'
const VAR = ['T2M', 'T2M_RANGE', 'RH2M', 'WS2M', 'ALLSKY_SFC_SW_DWN', 'PRECTOTCORR']
export interface Serie { anni: number[]; q: number; T: number[][]; tmin: number[][]; tmax: number[][]; rh: number[][]; vento: number[][]; rs: number[][]; pioggia: number[][]; eto: number[][] }
export async function serie(lat: number, lon: number): Promise<Serie> {
  const u = (fine: number) => `https://power.larc.nasa.gov/api/temporal/monthly/point?parameters=${VAR}&community=AG&latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&start=${fine - 30}&end=${fine}&format=JSON`
  let j: any = null; const y = new Date().getFullYear() - 1   // l'ultimo anno intero arriva con qualche mese di ritardo
  for (const f of [y, y, y - 1]) { try { const r = await fetch(u(f), { signal: AbortSignal.timeout(60000) }); if (r.ok) { j = await r.json(); break } } catch { /* riprova */ } await new Promise((k) => setTimeout(k, 1200)) }
  if (!j) throw new Error('NASA')
  const p = j.properties.parameter, kw = /kw/i.test(j.parameters?.ALLSKY_SFC_SW_DWN?.units || ''), q = j.geometry?.coordinates?.[2] ?? 0
  const o: Serie = { anni: [], q, T: [], tmin: [], tmax: [], rh: [], vento: [], rs: [], pioggia: [], eto: [] }
  for (const a of [...new Set(Object.keys(p.T2M).map((k) => +k.slice(0, 4)))].sort()) {
    const m = (v: string) => Array.from({ length: 12 }, (_, i) => +(p[v]?.[`${a}${String(i + 1).padStart(2, '0')}`] ?? -999)), d = VAR.map(m); if (d.some((v) => v.some((x) => x <= -900))) continue
    const [T, R, rh, vento, rs0, pg] = d, rs = rs0.map((v) => (kw ? v * 3.6 : v)), pioggia = pg.map((v, i) => v * C.MDAYS[i]), tmin = T.map((v, i) => v - R[i] / 2), tmax = T.map((v, i) => v + R[i] / 2)
    o.anni.push(a); o.T.push(T); o.tmin.push(tmin); o.tmax.push(tmax); o.rh.push(rh); o.vento.push(vento); o.rs.push(rs); o.pioggia.push(pioggia); o.eto.push(C.eto({ tmax, tmin, rh, wind: vento, rs, rain: pioggia }, q, lat))
  }
  if (o.anni.length > 30) for (const k in o) { const v = (o as any)[k]; if (Array.isArray(v)) v.splice(0, v.length - 30) }
  if (o.anni.length < 10) throw new Error('NASA')
  return o
}
const som = (a: number[]) => a.reduce((x, y) => x + y, 0), med = (L: number[][]) => Array.from({ length: 12 }, (_, i) => som(L.map((a) => a[i])) / L.length)
/** Quantile con interpolazione */
const quant = (a: number[], f: number) => { const s = [...a].sort((x, y) => x - y), p = f * (s.length - 1), i = Math.floor(p); return s[i] + ((s[i + 1] ?? s[i]) - s[i]) * (p - i) }
export const medie = (s: Serie) => ({ T: med(s.T), tmin: med(s.tmin), tmax: med(s.tmax), rh: med(s.rh), vento: med(s.vento), rs: med(s.rs), pioggia: med(s.pioggia), eto: med(s.eto) })
export const annoSecco = (a: number[]) => quant(a, 0.2)
/** Una riga per coltura: idoneita', stagione e fabbisogno dell'anno medio e di quello secco (superato un anno su cinque) */
export function colture(s: Serie, eff: number, scelta: string, kcScelta: number) {
  const T = med(s.T), tmin = med(s.tmin), et = med(s.eto), pg = med(s.pioggia)
  return Object.entries(COLT).map(([k, c]) => {
    const st = stagione(T, tmin, k, pg), kc = k === scelta ? kcScelta : c.kc, mesi = bisogno(et, pg, st, kc, eff), anni = s.anni.map((_, i) => som(bisogno(s.eto[i], s.pioggia[i], st, kc, eff)))
    return { k, c, st, kc, mesi, medio: som(anni) / anni.length * 10, secco: quant(anni, 0.8) * 10 }
  })
}
export async function fileClima(s: Serie, o: { t: (s: string) => string; loc: string; rtl: boolean; titolo: string; lat: number; lon: number; eff: number; coltura: string; kc: number; lotti: Cella[][] | null; testaLotti: string[] }) {
  const { t } = o, M = Array.from({ length: 12 }, (_, i) => new Date(2023, i, 1).toLocaleDateString(o.loc, { month: 'long' })), Mb = Array.from({ length: 12 }, (_, i) => new Date(2023, i, 1).toLocaleDateString(o.loc, { month: 'short' }))
  const sopra = [o.titolo, `${t('Punto')}: ${o.lat.toFixed(4)}, ${o.lon.toFixed(4)} · ${t('Quota')} ${Math.round(s.q)} m · ${s.anni[0]}–${s.anni[s.anni.length - 1]} · NASA POWER`, '']
  const m = [s.T, s.tmin, s.tmax, s.rh, s.vento, s.rs, s.pioggia, s.eto].map(med), r: Cella[][] = M.map((n, i) => [n, ...m.map((v) => v[i]), m[6][i] - m[7][i], quant(s.pioggia.map((a) => a[i]), 0.2)])
  const pa = s.pioggia.map(som), ea = s.eto.map(som), a12 = (v: number[]) => som(v) / 12; r.push([t('Anno'), ...m.slice(0, 6).map(a12), som(m[6]), som(m[7]), som(m[6]) - som(m[7]), quant(pa, 0.2)])
  const ko = colture(s, o.eff, o.coltura, o.kc), fogli: Foglio[] = [
    { nome: t('Clima'), sopra, testa: [t('Mese'), `${t('Temperatura media')} (°C)`, `${t('Temperatura minima')} (°C)`, `${t('Temperatura massima')} (°C)`, `${t('Umidità relativa')} (%)`, `${t('Vento a 2 m')} (m/s)`, `${t('Radiazione solare')} (MJ/m²)`, `${t('Pioggia')} (mm)`, 'ET₀ (mm)', `${t('Pioggia meno ET₀')} (mm)`, `${t('Pioggia dell’anno secco (1 su 5)')} (mm)`], righe: r, dec: [0, 1, 1, 1, 0, 1, 1, 0, 0, 0, 0], larghe: [18, ...Array(10).fill(15)], forti: [12] },
    { nome: t('Colture'), sopra, testa: [t('Coltura'), `${t('Idoneità del clima')} (0–100)`, t('Inizio stagione'), t('Fine stagione'), t('Mesi di ciclo'), t('Kc di punta'), `${t('Temperatura ottimale')} (°C)`, t('pH ottimale'), `${t('Tolleranza al sale')} (dS/m)`, `${t('Fabbisogno anno medio')} (m³/ha)`, `${t('Fabbisogno anno secco (1 su 5)')} (m³/ha)`, ...Mb.map((x) => `${x} (mm)`)],
      righe: ko.map(({ k, c, st, kc, mesi, medio, secco }) => [t(c.n), st.s * 100, st.da < 0 ? t('tutto l’anno') : M[st.da], st.da < 0 ? '' : M[(st.da + st.mesi - 1) % 12], st.mesi, kc, `${c.t[1]}–${c.t[2]}`, `${c.ph[0].toLocaleString(o.loc)}–${c.ph[1].toLocaleString(o.loc)}`, SALE[k][0], medio, secco, ...mesi]), dec: [0, 0, 0, 0, 0, 2, 0, 0, 1, 0, 0], larghe: [20, 12, 14, 14, 10, 10, 13, 11, 12, 15, 17, ...Array(12).fill(9)], forti: [ko.findIndex((x) => x.k === o.coltura)] },
    { nome: t('Anni'), sopra, testa: [t('Anno'), ...Mb.map((x) => `${x} (mm)`), `${t('Pioggia')} (mm)`, 'ET₀ (mm)', `${t('Temperatura media')} (°C)`], righe: s.anni.map((a, i) => [String(a), ...s.pioggia[i], pa[i], ea[i], a12(s.T[i])]), dec: [...Array(15).fill(0), 1], larghe: [10, ...Array(12).fill(9), 12, 12, 14] },
    ...(o.lotti?.length ? [{ nome: t('Lotti'), sopra: [o.titolo, t(COLT[o.coltura].n), ''], testa: o.testaLotti, righe: o.lotti, dec: [0, 0, 2, 2, 1, 0, 0, 0, 2], larghe: [20, ...Array(8).fill(15)] } as Foglio] : []),
    { nome: t('Note'), larghe: [110], righe: [[t('Medie di 30 anni da satellite e modelli (NASA POWER, celle di circa 50 km): per il progetto confrontale con una stazione vicina.')], [t('ET₀ col metodo Penman-Monteith FAO-56. Fabbisogno lordo: ET₀ × Kc meno il 75% della pioggia, diviso l’efficienza dell’impianto.') + ` (${Math.round(o.eff * 100)}%)`], [t('Kc, temperature, pH e tolleranza al sale sono valori indicativi FAO: varietà e date di semina li cambiano.')], ['Argus Origin · Nabu']] },
  ]
  return excel(fogli, o.rtl)
}
