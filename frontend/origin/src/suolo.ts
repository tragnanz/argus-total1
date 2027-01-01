// Suolo e clima su tutta la zona: SoilGrids (ISRIC, 250 m, mondo), iSDAsoil (30 m, Africa: nutrienti e microelementi), NASA POWER
import { fromArrayBuffer, fromUrl } from 'geotiff'
import * as C from './calc'
import { COLT, ELEM, tessitura } from './criteri'
type Box = { west: number; south: number; east: number; north: number }
export interface Strato { w: number; h: number; box: Box; v: Float32Array; merc?: boolean }
const R = 6378137, mx = (l: number) => l * Math.PI / 180 * R, my = (l: number) => Math.log(Math.tan(Math.PI / 4 + l * Math.PI / 360)) * R
const clip = (x: number) => Math.max(0, Math.min(1, x))
async function riprova<T>(f: () => Promise<T>, n = 2): Promise<T | null> { for (let i = 0; i < n; i++) { try { return await f() } catch { await new Promise((r) => setTimeout(r, 900 * (i + 1))) } } return null }

const SG: [string, string, number][] = [['clay', 'clay_5-15cm_mean', 10], ['sand', 'sand_5-15cm_mean', 10], ['ph', 'phh2o_5-15cm_mean', 10], ['soc', 'soc_5-15cm_mean', 10], ['cec', 'cec_5-15cm_mean', 10], ['n', 'nitrogen_5-15cm_mean', 100], ['st', 'cfvo_5-15cm_mean', 10], ['wrb', 'MostProbable', 1]]
async function soilgrids(b: Box) {
  const lat = (b.north + b.south) / 2, w = Math.min(700, Math.max(8, Math.round((b.east - b.west) * 111320 * Math.cos(lat * Math.PI / 180) / 250))), h = Math.min(700, Math.max(8, Math.round((b.north - b.south) * 110570 / 250))), o: Record<string, Strato> = {}
  const E = 'http://www.opengis.net/def/crs/EPSG/0/4326'
  await Promise.all(SG.map(async ([k, id, div]) => {
    const map = k === 'wrb' ? 'wrb' : id.split('_')[0]
    const s = await riprova(async () => {
      const r = await fetch(`https://maps.isric.org/mapserv?map=/map/${map}.map&SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&FORMAT=image/tiff&SUBSETTINGCRS=${E}&OUTPUTCRS=${E}&SUBSET=long(${b.west.toFixed(5)},${b.east.toFixed(5)})&SUBSET=lat(${b.south.toFixed(5)},${b.north.toFixed(5)})&COVERAGEID=${id}&SCALESIZE=long(${w}),lat(${h})`, { signal: AbortSignal.timeout(40000) })
      if (!r.ok || !/tif/.test(r.headers.get('content-type') || '')) throw new Error('SG ' + r.status)
      const im = await (await fromArrayBuffer(await r.arrayBuffer())).getImage(), q: any = (await im.readRasters())[0], v = new Float32Array(q.length)
      for (let i = 0; i < v.length; i++) v[i] = q[i] < 0 || (k !== 'wrb' && q[i] === 0) || q[i] > 30000 || (k === 'wrb' && q[i] > 29) ? NaN : q[i] / div
      return { w: im.getWidth(), h: im.getHeight(), box: b, v }
    })
    if (s) o[k] = s
  }))
  return o.clay && o.sand ? o : null
}
async function isda(b: Box) {
  if (b.east < -18 || b.west > 52 || b.north < -35 || b.south > 37.5) return null
  const q = [mx(b.west), my(b.south), mx(b.east), my(b.north)], o: Record<string, Strato> = {}
  await Promise.all(ELEM.map(async ([k, id]) => {
    const s = await riprova(async () => {
      const t = await fromUrl(`https://isdasoil.s3.amazonaws.com/soil_data/${id}_extractable/${id}_extractable.tif`, {}, AbortSignal.timeout(45000) as any), im0 = await t.getImage(0), bb = im0.getBoundingBox()
      const lato = Math.max(q[2] - q[0], q[3] - q[1]), lv = lato / 480 < 420 ? 4 : lato / 960 < 420 ? 5 : 6   // celle di 480, 960 o 1.920 m
      const im = await t.getImage(lv), rx = (bb[2] - bb[0]) / im.getWidth(), ry = (bb[3] - bb[1]) / im.getHeight()
      const a = [Math.max(0, Math.floor((q[0] - bb[0]) / rx)), Math.max(0, Math.floor((bb[3] - q[3]) / ry)), Math.min(im.getWidth(), Math.ceil((q[2] - bb[0]) / rx)), Math.min(im.getHeight(), Math.ceil((bb[3] - q[1]) / ry))]
      if (a[2] <= a[0] || a[3] <= a[1]) return null
      const r: any = (await im.readRasters({ window: a, samples: [0] }))[0], v = new Float32Array(r.length)
      for (let i = 0; i < v.length; i++) v[i] = r[i] >= 255 || r[i] <= 0 ? NaN : Math.expm1(r[i] / 10)
      return { w: a[2] - a[0], h: a[3] - a[1], merc: true, v, box: { west: bb[0] + a[0] * rx, east: bb[0] + a[2] * rx, north: bb[3] - a[1] * ry, south: bb[3] - a[3] * ry } }
    })
    if (s && s.v.some((x) => x === x)) o[k] = s
  }))
  return Object.keys(o).length >= 4 ? o : null
}
const MK = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
export interface Nodo { lat: number; lon: number; z: number; T: number[]; tr: number[]; rh: number[]; wind: number[]; rs: number[]; rain: number[] }
async function nasa(b: Box): Promise<Nodo[] | null> {
  const mz = (a: number, c: number) => { const d = Math.max(0.7, (2.2 - (c - a)) / 2); return [a - d, c + d] }, [s, n] = mz(b.south, b.north), [w, e] = mz(b.west, b.east), N = new Map<string, any>()
  const par: [string, string][] = [['T2M', 'T'], ['T2M_RANGE', 'tr'], ['RH2M', 'rh'], ['WS2M', 'wind'], ['ALLSKY_SFC_SW_DWN', 'rs'], ['PRECTOTCORR', 'rain']]
  const ok = await Promise.all(par.map(([p, k]) => riprova(async () => {
    const r = await fetch(`https://power.larc.nasa.gov/api/temporal/climatology/regional?parameters=${p}&community=AG&latitude-min=${Math.max(-89, s).toFixed(2)}&latitude-max=${Math.min(89, n).toFixed(2)}&longitude-min=${Math.max(-180, w).toFixed(2)}&longitude-max=${Math.min(180, e).toFixed(2)}&format=JSON`, { signal: AbortSignal.timeout(40000) })
    if (!r.ok) throw new Error('NASA ' + r.status)
    const j = await r.json(), kw = /kw/i.test(j.parameters?.[p]?.units || '')
    for (const f of j.features) { const [lo, la, z] = f.geometry.coordinates, key = la.toFixed(2) + '|' + lo.toFixed(2), d = N.get(key) || { lat: la, lon: lo, z: z || 0 }; d[k] = MK.map((m, i) => +f.properties.parameter[p][m] * (k === 'rain' ? C.MDAYS[i] : k === 'rs' && kw ? 3.6 : 1)); N.set(key, d) }
    return true
  }, 3)))
  if (ok.some((x) => !x)) return null
  // ogni parametro puo' avere la sua maglia (la radiazione e' a 1°): si completa col nodo piu' vicino che lo ha
  const L = [...N.values()], F = L.filter((d) => d.T && d.T.every((v: number) => v > -90))
  for (const d of F) for (const [, k] of par) if (!d[k]) { let q: any = null, m = 1e9; for (const x of L) if (x[k]) { const r = (x.lat - d.lat) ** 2 + (x.lon - d.lon) ** 2; if (r < m) { m = r; q = x } } if (q) d[k] = q[k] }
  return F.length && F.every((d) => par.every(([, k]) => d[k])) ? F : null
}
/** Clima in un punto: media pesata dei nodi vicini, temperatura corretta con la quota (6,5 °C ogni 1.000 m) */
export function climaIn(N: Nodo[], lat: number, lon: number, z: number) {
  const q = N.map((n) => ({ n, d: (n.lat - lat) ** 2 + (n.lon - lon) ** 2 })).sort((a, b) => a.d - b.d).slice(0, 4), w = q.map((x) => 1 / (x.d + 0.01)), W = w.reduce((a, b) => a + b, 0)
  const m = (k: 'T' | 'tr' | 'rh' | 'wind' | 'rs' | 'rain') => MK.map((_, i) => q.reduce((a, x, j) => a + (x.n[k][i] + (k === 'T' ? (x.n.z - z) * 0.0065 : 0)) * w[j], 0) / W)
  const T = m('T'), tr = m('tr'), rain = m('rain'), rs = m('rs'), tmin = T.map((v, i) => v - tr[i] / 2)
  return { T, tmin, rain, rs, get eto() { return C.eto({ tmax: T.map((v, i) => v + tr[i] / 2), tmin, rh: m('rh'), wind: m('wind'), rs, rain }, z, lat) } }
}
export async function terra(b: Box) { const [sg, el, cl] = await Promise.all([soilgrids(b).catch(() => null), isda(b).catch(() => null), nasa(b).catch(() => null)]); return { sg, el, cl } }

/** Lettore cella → pixel dello strato (il piu' vicino) */
export function lettore(s: Strato, lonDi: (c: number) => number, latDi: (r: number) => number, nx: number, ny: number) {
  const X = new Int32Array(nx), Y = new Int32Array(ny), { box: b, w, h } = s, lim = (v: number, n: number) => Math.max(0, Math.min(n - 1, v))
  for (let c = 0; c < nx; c++) X[c] = lim(Math.floor(((s.merc ? mx(lonDi(c)) : lonDi(c)) - b.west) / (b.east - b.west) * w), w)
  for (let r = 0; r < ny; r++) Y[r] = lim(Math.floor((b.north - (s.merc ? my(latDi(r)) : latDi(r))) / (b.north - b.south) * h), h) * w
  return (k: number) => Y[(k / nx) | 0] + X[k % nx]
}
/** Acqua disponibile (mm/m) dalla tessitura — soilmap.taw_mm_m */
export function taw(clay: number, sand: number) {
  const s = Math.min(95, Math.max(5, sand)), c = Math.min(60, Math.max(5, clay)), A = Math.exp(-4.396 - 0.0715 * c - 4.88e-4 * s * s - 4.285e-5 * s * s * c) * 100, B = -3.14 - 0.00222 * c * c - 3.484e-5 * s * s * c
  return ((33 / A) ** (1 / B) - (1500 / A) ** (1 / B)) * 1000
}
/** Voti 0–1 per pixel: fertilita' (sostanza organica, CSC, azoto, pH per la coltura, acqua trattenuta) e tipo (tessiture preferite, scheletro) */
export function votiSuolo(g: Record<string, Strato>, coltura: string, pref: boolean[]) {
  const n = g.clay.v.length, fert = new Float32Array(n).fill(NaN), tipo = new Float32Array(n).fill(NaN), [p0, p1] = (COLT[coltura] || COLT.gen).ph, tutte = !pref.some(Boolean)
  for (let i = 0; i < n; i++) {
    const c = g.clay.v[i], s = g.sand.v[i]; if (c !== c || s !== s) continue
    const ph = g.ph?.v[i] ?? NaN, st = g.st?.v[i] ?? NaN; let a = 0, b = 0
    const add = (v: number, w: number) => { if (v === v) { a += v * w; b += w } }
    add(clip(((g.soc?.v[i] ?? NaN) - 3) / 17), 0.25); add(clip(((g.cec?.v[i] ?? NaN) - 4) / 21), 0.25); add(clip(((g.n?.v[i] ?? NaN) - 0.3) / 1.7), 0.15)
    add(ph < p0 ? clip(1 - (p0 - ph) / 1.3) : ph > p1 ? clip(1 - (ph - p1) / 1.3) : ph === ph ? 1 : NaN, 0.2); add(clip((taw(c, s) - 50) / 110), 0.15)
    fert[i] = a / b
    tipo[i] = (tutte || pref[tessitura(c, s)] ? 1 : 0.35) * (1 - 0.7 * (st === st ? clip((st - 12) / 35) : 0))
  }
  return { fert, tipo }
}
