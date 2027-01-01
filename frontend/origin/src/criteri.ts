// Criteri ordinabili per importanza e colture di riferimento: usati sia dal motore (worker) sia dall'interfaccia
import { MDAYS } from './calc'
/** chiave, nome. «lotto»: si calcola sul lotto intero, non cella per cella */
export const CRIT: [string, string][] = [
  ['pend', 'Terreno pianeggiante'], ['fiumi', 'Acqua da fiumi, canali e laghi'], ['impl', 'Acqua da impluvi'], ['quant', 'Quantità d’acqua sufficiente'], ['fert', 'Fertilità del suolo'],
  ['tipo', 'Tipo di suolo'], ['micro', 'Nutrienti e microelementi'], ['clima', 'Clima adatto alla coltura'], ['piene', 'Sicurezza dalle piene'], ['forma', 'Superficie e forma'],
  ['falda', 'Acqua di falda'], ['sale', 'Suolo senza sale'], ['prop', 'Terra libera da diritti noti'], ['prezzo', 'Prezzo della terra'],
  ['strade', 'Strade e centri vicini'], ['prep', 'Facilità di messa a coltura'], ['sole', 'Sole per il pompaggio'],
]
export const ORD1 = ['pend', 'fiumi', 'quant', 'fert', 'clima', 'piene', 'impl', 'tipo', 'micro', 'forma', 'strade']   // ordine di partenza fino alla v0.6.421
export const ORD0 = ['pend', 'fiumi', 'quant', 'fert', 'clima', 'falda', 'piene', 'sale', 'impl', 'prop', 'tipo', 'micro', 'prezzo', 'forma', 'strade']
export const DI_LOTTO = ['quant', 'forma', 'prezzo']
/** Tolleranza al sale: conducibilita' (ECe, dS/m) fino a cui la resa e' piena e perdita % per ogni dS/m oltre — FAO-29 (Maas e Hoffman); ananas e generica indicativi */
export const SALE: Record<string, [number, number]> = { gen: [2.5, 9], mais: [1.7, 12], grano: [6, 7.1], soia: [5, 20], riso: [3, 12], cotone: [7.7, 5.2], canna: [1.7, 5.9], medica: [2, 7.3], bieto: [7, 5.9], patata: [1.7, 12], pomo: [2.5, 9.9], ananas: [2, 12], agrumi: [1.7, 16], vite: [1.5, 9.6], olivo: [2.7, 10], guscio: [1.5, 19] }
export const resaSale = (ec: number, col: string) => { const [a, b] = SALE[col] || SALE.gen; return Math.max(0, Math.min(1, 1 - Math.max(0, ec - a) * b / 100)) }
/** Peso per posizione: con n criteri il primo vale n, l'ultimo 1 (somma 1) */
export const pesi = (ord: string[]) => { const n = ord.length, s = n * (n + 1) / 2; return Object.fromEntries(ord.map((k, i) => [k, (n - i) / s])) as Record<string, number> }
/** Media pesata dei soli criteri che hanno un dato */
export function punteggio(s: Record<string, number | null>, w: Record<string, number>) { let a = 0, b = 0; for (const k in w) { const v = s[k]; if (v != null && v === v) { a += v * w[k]; b += w[k] } } return b ? a / b * 100 : 0 }

/** mesi di ciclo (12 = perenne), Kc di punta, T media ottimale min/max, T media limite min/max, pH ottimale — ordini di grandezza FAO-56 / Ecocrop */
export const COLT: Record<string, { n: string; mesi: number; kc: number; t: [number, number, number, number]; ph: [number, number] }> = {
  gen: { n: 'Generica', mesi: 5, kc: 1.15, t: [8, 18, 30, 38], ph: [5.8, 7.5] }, mais: { n: 'Mais', mesi: 5, kc: 1.2, t: [10, 18, 32, 40], ph: [5.5, 7.5] },
  grano: { n: 'Grano', mesi: 6, kc: 1.15, t: [3, 10, 22, 28], ph: [6, 7.8] }, soia: { n: 'Soia', mesi: 4, kc: 1.15, t: [10, 20, 31, 38], ph: [5.5, 7.2] },
  riso: { n: 'Riso', mesi: 5, kc: 1.2, t: [12, 20, 32, 37], ph: [5, 7] }, cotone: { n: 'Cotone', mesi: 6, kc: 1.18, t: [15, 22, 33, 40], ph: [5.8, 8] },
  canna: { n: 'Canna da zucchero', mesi: 12, kc: 1.25, t: [15, 22, 34, 40], ph: [5, 8] }, medica: { n: 'Erba medica', mesi: 12, kc: 1.05, t: [4, 15, 28, 37], ph: [6.5, 8] },
  bieto: { n: 'Barbabietola', mesi: 6, kc: 1.2, t: [5, 13, 24, 31], ph: [6.3, 8] }, patata: { n: 'Patata', mesi: 4, kc: 1.15, t: [6, 13, 22, 29], ph: [5, 6.8] },
  pomo: { n: 'Pomodoro', mesi: 4, kc: 1.15, t: [9, 18, 27, 33], ph: [5.5, 7.2] }, ananas: { n: 'Ananas', mesi: 12, kc: 0.5, t: [14, 21, 30, 36], ph: [4.5, 6.5] },
  agrumi: { n: 'Agrumi', mesi: 12, kc: 0.7, t: [9, 17, 29, 36], ph: [5.5, 7.8] }, vite: { n: 'Vite', mesi: 7, kc: 0.7, t: [7, 15, 27, 35], ph: [5.5, 8] },
  olivo: { n: 'Olivo', mesi: 12, kc: 0.65, t: [6, 15, 28, 36], ph: [5.8, 8.5] }, guscio: { n: 'Frutta a guscio', mesi: 8, kc: 1, t: [6, 14, 27, 35], ph: [6, 8] },
}
const tra = (v: number, [a, b, c, d]: number[]) => (v <= a || v >= d ? 0 : v < b ? (v - a) / (b - a) : v > c ? (d - v) / (d - c) : 1)
/** Finestra di coltivazione col clima migliore: voto 0–1 e mese d'inizio (-1 se perenne). Fra finestre quasi pari (5 punti) vince la piu' piovosa: serve meno irrigazione */
export function stagione(T: ArrayLike<number>, tmin: ArrayLike<number>, col: string, pioggia?: ArrayLike<number>) {
  const c = COLT[col] || COLT.gen, m = Array.from({ length: 12 }, (_, i) => tra(T[i], c.t) * (tmin[i] < 0 ? 0.3 : tmin[i] < 2 ? 0.7 : 1))
  if (c.mesi >= 12) return { s: 0.5 * Math.min(...m) + 0.5 * m.reduce((a, b) => a + b, 0) / 12, da: -1, mesi: 12 }
  const q = m.map((_, i) => { let s = 0, lo = 1; for (let j = 0; j < c.mesi; j++) { const v = m[(i + j) % 12]; s += v; if (v < lo) lo = v } return 0.7 * s / c.mesi + 0.3 * lo }), top = Math.max(...q)
  const piove = (i: number) => { let s = 0; for (let j = 0; j < c.mesi; j++) s += pioggia?.[(i + j) % 12] ?? 0; return s }
  let da = -1; for (let i = 0; i < 12; i++) if (q[i] >= top - (pioggia && top > 0 ? 0.05 : 0.0001) && (da < 0 || piove(i) > piove(da) + 1)) da = i
  return { s: q[da], da, mesi: c.mesi }
}
/** Fabbisogno irriguo lordo mese per mese (mm), solo nella stagione: Kc che sale e scende attorno alla punta */
export function bisogno(eto: number[], rain: number[], st: { da: number; mesi: number }, kc: number, eff: number, imposto = 0) {
  const o = new Array(12).fill(0), n = st.mesi
  for (let j = 0; j < n; j++) { const i = st.da < 0 ? j : (st.da + j) % 12, k = st.da < 0 ? kc : kc * (j === 0 ? 0.5 : j === n - 1 ? 0.75 : 1); o[i] = Math.max(0, eto[i] * k - 0.75 * rain[i]) / Math.max(0.3, eff) }
  if (imposto > 0) { const s = o.reduce((a, b) => a + b, 0); for (let j = 0; j < n; j++) { const i = st.da < 0 ? j : (st.da + j) % 12; o[i] = s > 1 ? o[i] * imposto / 10 / s : imposto / 10 * MDAYS[i] / (n * 30.4) } }
  return o as number[]
}
/** Classe tessiturale semplificata: 0 sabbioso, 1 medio impasto, 2 limoso, 3 argilloso */
export const TESS = ['Sabbioso', 'Medio impasto', 'Limoso', 'Argilloso']
export const tessitura = (arg: number, sab: number) => (arg >= 35 ? 3 : (100 - sab - arg) + 1.5 * arg < 30 ? 0 : 100 - sab - arg >= 50 ? 2 : 1)
/** Elementi estraibili (Mehlich-3, mg/kg) e soglia indicativa sotto la quale di solito serve concimare */
export const ELEM: [string, string, string, number][] = [['P', 'phosphorous', 'Fosforo', 20], ['K', 'potassium', 'Potassio', 100], ['S', 'sulphur', 'Zolfo', 10], ['Ca', 'calcium', 'Calcio', 400], ['Mg', 'magnesium', 'Magnesio', 60], ['Zn', 'zinc', 'Zinco', 1.5], ['Fe', 'iron', 'Ferro', 50]]
export const WRB = ['Acrisols', 'Albeluvisols', 'Alisols', 'Andosols', 'Arenosols', 'Calcisols', 'Cambisols', 'Chernozems', 'Cryosols', 'Durisols', 'Ferralsols', 'Fluvisols', 'Gleysols', 'Gypsisols', 'Histosols', 'Kastanozems', 'Leptosols', 'Lixisols', 'Luvisols', 'Nitisols', 'Phaeozems', 'Planosols', 'Plinthosols', 'Podzols', 'Regosols', 'Solonchaks', 'Solonetz', 'Stagnosols', 'Umbrisols', 'Vertisols']
