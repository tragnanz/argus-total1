// Falda (WHYMAP + modelli mondiali), salinita' (ISRIC), diritti sulla terra (LandMark, Land Matrix) e prezzi (Eurostat)
import { fromUrl } from 'geotiff'
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { mercY, type Griglia } from '../../src/lib/drenaggio/griglia'
import type { Strato } from './suolo'
type Box = { west: number; south: number; east: number; north: number }
export interface Dati { falda: Uint8Array | null; terre: number[][] | null }   // preparati da dati/prepara.py, passati dall'interfaccia
const T = (ms: number) => AbortSignal.timeout(ms)
async function riprova<A>(f: () => Promise<A>, n = 2): Promise<A | null> { for (let i = 0; i < n; i++) { try { return await f() } catch { await new Promise((r) => setTimeout(r, 900 * (i + 1))) } } return null }

// ---------- falda
const FX = 4320, FY = 1669, FW = -180.00113, FN = 83.13834, FD = 0.0833338564815, FE = 0.0833549610545
let gr: Uint8Array | null = null
const apri = async (z: Uint8Array) => (gr ||= new Uint8Array(await new Response(new Blob([z as any]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()))
/** Profondita' media della falda e scarto fra i modelli (m), maglia 5' raffittita a 1' con interpolazione bilineare */
async function profonda(b: Box, z: Uint8Array | null): Promise<{ d: Strato; s: Strato } | null> {
  if (!z) return null
  const gr = await apri(z)
  const w = Math.max(2, Math.round((b.east - b.west) * 60)), h = Math.max(2, Math.round((b.north - b.south) * 60)), d = new Float32Array(w * h).fill(NaN), s = new Float32Array(w * h).fill(NaN); let n = 0
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const fx = (b.west + (c + 0.5) * (b.east - b.west) / w - FW) / FD - 0.5, fy = (FN - b.north + (r + 0.5) * (b.north - b.south) / h) / FE - 0.5, x = Math.floor(fx), y = Math.floor(fy); let a = 0, u = 0, p = 0
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) { const X = (x + i + FX) % FX, Y = y + j; if (Y < 0 || Y >= FY) continue; const q = gr[Y * FX + X]; if (q === 255) continue; const m = Math.abs(1 - i - fx + x) * Math.abs(1 - j - fy + y); a += m * q / 16; u += m * gr[FX * FY + Y * FX + X] / 3; p += m }
    if (p > 0.05) { d[r * w + c] = Math.expm1(a / p); s[r * w + c] = Math.expm1(u / p); n++ }
  }
  return n ? { d: { w, h, box: b, v: d }, s: { w, h, box: b, v: s } } : null
}
/** Classi WHYMAP: struttura (0 bacino principale, 1 complessa, 2 locale), ricarica indicativa (mm/anno), voto */
export const ACQ: [number, string, number, number][] = [[0, '> 300', 400, 1], [0, '100–300', 200, 0.9], [0, '20–100', 60, 0.75], [0, '2–20', 10, 0.45], [0, '< 2', 1, 0.25], [1, '> 300', 400, 0.8], [1, '100–300', 200, 0.7], [1, '20–100', 60, 0.5], [1, '< 20', 10, 0.3], [2, '> 100', 200, 0.45], [2, '< 100', 40, 0.25]]
const ACQC = [[30, 135, 204], [76, 166, 217], [115, 191, 242], [153, 227, 255], [204, 242, 255], [95, 155, 120], [129, 179, 143], [166, 209, 163], [204, 242, 204], [186, 168, 125], [244, 225, 173]]
async function whymap(b: Box): Promise<{ c: Strato; sal: Strato } | null> {
  const kx = Math.cos((b.north + b.south) / 2 * Math.PI / 180), l = Math.max((b.east - b.west) * kx, b.north - b.south), w = Math.max(64, Math.round(400 * (b.east - b.west) * kx / l)), h = Math.max(64, Math.round(400 * (b.north - b.south) / l))
  const img = (n: number) => riprova(async () => {
    const r = await fetch(`https://services.bgr.de/wms/grundwasser/whymap_gwr/?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&CRS=CRS:84&STYLES=&FORMAT=image/png&TRANSPARENT=true&LAYERS=${n}&BBOX=${b.west},${b.south},${b.east},${b.north}&WIDTH=${w}&HEIGHT=${h}`, { signal: T(40000) })
    if (!r.ok || !/png/.test(r.headers.get('content-type') || '')) throw new Error('BGR ' + r.status)
    const c = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!; c.drawImage(await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), 0, 0); return c.getImageData(0, 0, w, h).data
  })
  const [a, s] = await Promise.all([img(0), img(1)]); if (!a) return null
  const c = new Float32Array(w * h).fill(NaN), sal = new Float32Array(w * h); let n = 0
  for (let k = 0; k < c.length; k++) { if (a[k * 4 + 3] < 200) continue; let m = 200; for (let i = 0; i < 11; i++) { const q = (a[k * 4] - ACQC[i][0]) ** 2 + (a[k * 4 + 1] - ACQC[i][1]) ** 2 + (a[k * 4 + 2] - ACQC[i][2]) ** 2; if (q < m) { m = q; c[k] = i; } } if (c[k] === c[k]) n++ }
  // la falda salata e' un tratteggio a righe orizzontali ogni 4 pixel: dentro se c'e' una riga sia sopra sia sotto
  if (s) { const su = (k: number, p: number) => { for (let j = 0; j < 5; j++) { const q = k + j * p; if (q < 0 || q >= c.length) return true; if (s[q * 4 + 3] > 100) return true } return false }; for (let k = 0; k < c.length; k++) if (su(k, w) && su(k, -w)) sal[k] = 1 }
  return n ? { c: { w, h, box: b, v: c }, sal: { w, h, box: b, v: sal } } : null
}
export interface Falda { d: Strato | null; s: Strato | null; c: Strato | null; sal: Strato | null }
async function falda(b: Box, z: Uint8Array | null): Promise<Falda | null> { const [p, w] = await Promise.all([profonda(b, z).catch(() => null), whymap(b)]); return p || w ? { d: p?.d || null, s: p?.s || null, c: w?.c || null, sal: w?.sal || null } : null }
/** Voto 0–1: meta' profondita' (pieno fino a 5 m, zero a 200 m), meta' tipo di acquifero e ricarica; l'acqua salata azzera quasi tutto */
export function votoFalda(d: number, c: number, sal: number) {
  let a = 0, n = 0; if (d === d) { a += Math.max(0, Math.min(1, 1 - Math.log(Math.max(d, 5) / 5) / Math.log(40))); n++ } if (c === c) { a += ACQ[c][3]; n++ }
  return n ? a / n * (sal ? 0.15 : 1) : NaN
}

// ---------- salinita': classi 0–4 (< 2, 2–4, 4–8, 8–16, > 16 dS/m), 250 m, 2016
const PX = 2.2457882102988043e-3, SW = -180.00217084365943, SN = 87.949557891721753
export const EC = [1, 3, 6, 12, 20]
async function salinita(b: Box, cell: number): Promise<Strato | null> {
  const lv = Math.max(0, Math.min(5, Math.floor(Math.log2(cell / 250 + 1e-6)))), f = 2 ** lv, x0 = Math.floor((b.west - SW) / PX / f), x1 = Math.ceil((b.east - SW) / PX / f), y0 = Math.max(0, Math.floor((SN - b.north) / PX / f)), y1 = Math.ceil((SN - b.south) / PX / f), w = x1 - x0, h = y1 - y0, q = 32768 / f, v = new Float32Array(w * h).fill(NaN)
  const jobs: [number, number][] = []; for (let i = Math.floor(y0 / q); i <= Math.floor((y1 - 1) / q); i++) for (let j = Math.floor(Math.max(0, x0) / q); j <= Math.floor((x1 - 1) / q); j++) if (i < 3 && j < 5) jobs.push([i, j])
  const ok = await Promise.all(jobs.map(([i, j]) => riprova(async () => {
    const t = await fromUrl(`https://files.isric.org/public/global_soil_salinity/salmap2016/salMap2016-${String(i * 32768).padStart(10, '0')}-${String(j * 32768).padStart(10, '0')}.tif`, {}, T(60000) as any), im = await t.getImage(lv)
    const a = Math.max(0, x0 - j * q), c = Math.max(0, y0 - i * q), d = Math.min(im.getWidth(), x1 - j * q), e = Math.min(im.getHeight(), y1 - i * q); if (d <= a || e <= c) return true
    const r: any = (await im.readRasters({ window: [a, c, d, e] }))[0], rw = d - a
    for (let k = 0; k < r.length; k++) v[((k / rw | 0) + c + i * q - y0) * w + (k % rw) + a + j * q - x0] = r[k] >= 0 && r[k] < 5 ? r[k] : NaN
    return true
  })))
  return ok.some(Boolean) ? { w, h, v, box: { west: SW + x0 * f * PX, east: SW + x1 * f * PX, north: SN - y0 * f * PX, south: SN - y1 * f * PX } } : null
}

// ---------- poligoni sulla griglia
const X = (lon: number, z: number) => (lon + 180) / 360 * 2 ** z, Y = (lat: number, z: number) => (1 - mercY(lat) / Math.PI) / 2 * 2 ** z
/** Celle col centro dentro gli anelli (pari-dispari), entro il riquadro c = [x0,y0,x1,y1] */
function riempi(rings: [number, number][][], c: number[], nx: number, fn: (k: number) => void) {
  const y0 = Math.max(0, Math.ceil(c[1] - 0.5)), y1 = Math.ceil(c[3] - 0.5), R = new Map<number, number[]>()
  for (const p of rings) for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    let [ax, ay] = p[j], [bx, by] = p[i]; if (ay === by) continue; if (ay > by) { [ax, ay, bx, by] = [bx, by, ax, ay] }
    for (let r = Math.max(y0, Math.ceil(ay - 0.5)); r < Math.min(y1, by - 0.5 + 1e-9) && r + 0.5 < by; r++) { const x = ax + (bx - ax) * (r + 0.5 - ay) / (by - ay); R.has(r) ? R.get(r)!.push(x) : R.set(r, [x]) }
  }
  const xa = Math.max(0, Math.ceil(c[0] - 0.5)), xb = Math.ceil(c[2] - 0.5)
  for (const [r, x] of R) { x.sort((a, b) => a - b); for (let i = 0; i + 1 < x.length; i += 2) for (let q = Math.max(xa, Math.ceil(x[i] - 0.5)); q < Math.min(xb, x[i + 1] - 0.5 + 1e-9) && q + 0.5 <= x[i + 1]; q++) fn(r * nx + q) }
}

// ---------- diritti sulla terra
export interface Diritto { nome: string; cat: string; ric: boolean }   // ric: riconosciuto dallo Stato o documentato; altrimenti stima
export interface Diritti { id: Uint16Array; el: Diritto[]; contratti: number[][]; coperto: (lat: number, lon: number) => boolean }
async function diritti(g: Griglia, terre: number[][] | null, z0: Uint8Array | null): Promise<Diritti | null> {
  const { nx, ny } = g; let z = 9, x0 = 0, x1 = 0, y0 = 0, y1 = 0
  for (; z > 2; z--) { x0 = Math.floor(X(g.west, z)); x1 = Math.floor(X(g.east, z) - 1e-9); y0 = Math.floor(Y(g.north, z)); y1 = Math.floor(Y(g.south, z) - 1e-9); if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 12) break }
  const wx = X(g.west, z), wy = Y(g.north, z), kx = nx / (X(g.east, z) - wx), ky = ny / (Y(g.south, z) - wy), id = new Uint16Array(nx * ny), el: Diritto[] = [], noti = new Map<string, number>(), jobs: [number, number][] = []; let arr = 0
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push([x, y])
  await Promise.all(jobs.map(([x, y]) => riprova(async () => {
    const r = await fetch(`https://tiles.globalforestwatch.org/landmark_ip_lc_and_indicative_poly/latest/default/${z}/${x}/${y}.pbf`, { signal: T(40000) }); if (r.status === 404 || r.status === 204) { arr++; return } if (!r.ok) throw new Error('LM ' + r.status)
    const u = new Uint8Array(await r.arrayBuffer()); arr++; if (!u.length) return
    const vt: any = new VectorTile(new PbfReader(u) as any)
    for (const n in vt.layers) { const l = vt.layers[n]; for (let i = 0; i < l.length; i++) {
      const f = l.feature(i), p = f.properties; if (f.type !== 3) continue
      const ric = p.layer !== 'Indicative' && !/indicative/i.test(p.category || ''), ch = p.landmark_id || p.name; let m = noti.get(ch); if (m === undefined) { if (el.length > 65000) continue; el.push({ nome: ric ? String(p.name || '').trim() : '', cat: String(p.category || '').trim(), ric }); m = el.length; noti.set(ch, m) }
      riempi(f.loadGeometry().map((q: any) => q.map((v: any) => [(x + v.x / l.extent - wx) * kx, (y + v.y / l.extent - wy) * ky])), [(x - wx) * kx, (y - wy) * ky, (x + 1 - wx) * kx, (y + 1 - wy) * ky].map((v, j) => (j > 1 ? Math.min(j === 2 ? nx : ny, v) : v)), nx, (k) => { if (!id[k] || (ric && !el[id[k] - 1].ric)) id[k] = m! })
    } }
  })))
  const m = 0.3, contratti = (terre || []).filter((t) => t[1] > g.south - m && t[1] < g.north + m && t[2] > g.west - m && t[2] < g.east + m)
  const B = z0 ? await apri(z0) : null, O = 2 * FX * FY, coperto = (lat: number, lon: number) => { if (!B || arr < jobs.length) return false; const q = Math.max(0, Math.min(3599, Math.floor((90 - lat) * 20))) * 7200 + (Math.floor((lon + 180) * 20) + 7200) % 7200; return (B[O + (q >> 3)] >> (7 - (q & 7)) & 1) === 1 }
  const la = (g.north + g.south) / 2, lo = (g.east + g.west) / 2, qualche = [[la, lo], [g.north, g.west], [g.north, g.east], [g.south, g.west], [g.south, g.east]].some(([a, o]) => coperto(a, o))
  return el.length || contratti.length || qualche ? { id, el, contratti, coperto } : null
}

// ---------- prezzi della terra (Unione Europea, regioni NUTS 2)
export interface Regione { cod: string; nome: string; sem: number | null; irr: number | null; pra: number | null; anno: string; media: boolean }
let EU: Promise<any> | null = null
async function prezzi(g: Griglia): Promise<{ id: Uint8Array; R: Regione[] } | null> {
  if (g.east < -32 || g.west > 35 || g.south > 71 || g.north < 27) return null
  const J = (u: string) => riprova(async () => { const r = await fetch(u, { signal: T(40000) }); if (!r.ok) throw new Error('EU ' + r.status); return r.json() })
  EU ||= Promise.all([J('https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/apri_lprc?format=JSON&lang=en&unit=EUR_HA&sinceTimePeriod=2017'), J('https://gisco-services.ec.europa.eu/distribution/v2/nuts/geojson/NUTS_RG_20M_2024_4326_LEVL_2.geojson')])
  const [d, n] = await EU; if (!d || !n) { EU = null; return null }
  const ids: string[] = d.id, ix: any = {}; for (const k of ids) ix[k] = d.dimension[k].category.index
  const val = (agriprod: string, geo: string): [number, string] | null => { if (ix.geo[geo] == null) return null; for (const time of Object.keys(ix.time).sort().reverse()) { let q = 0; const o: any = { agriprod, geo, time }; ids.forEach((k, i) => { q = q * d.size[i] + (o[k] ? ix[k][o[k]] : 0) }); const v = d.value[q]; if (v > 0) return [v, time] } return null }
  const { nx, ny } = g, id = new Uint8Array(nx * ny), R: Regione[] = [], kx = nx / (X(g.east, 0) - X(g.west, 0)), ky = ny / (Y(g.south, 0) - Y(g.north, 0))
  for (const f of n.features) {
    const P: number[][][][] = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates; let t = false
    for (const p of P) { let a = 999, b = -999, c = 99, e = -99; for (const [lo, la] of p[0]) { if (lo < a) a = lo; if (lo > b) b = lo; if (la < c) c = la; if (la > e) e = la } if (a > g.east || b < g.west || c > g.north || e < g.south) continue
      if (!t) { t = true; const q = f.properties.NUTS_ID as string, cod = [q, q.slice(0, 3), q.slice(0, 2)].find((k) => val('ARA', k)); const v = (k: string) => (cod ? val(k, cod) : null), s = v('ARA'); R.push({ cod: q, nome: f.properties.NAME_LATN || q, sem: s?.[0] ?? null, irr: v('ARA_IB')?.[0] ?? null, pra: v('J0000')?.[0] ?? null, anno: s?.[1] || '', media: cod !== q }) }
      riempi(p.map((r) => r.map(([lo, la]) => [(X(lo, 0) - X(g.west, 0)) * kx, (Y(la, 0) - Y(g.north, 0)) * ky] as [number, number])), [0, 0, nx, ny], nx, (k) => { id[k] = R.length }) }
  }
  return R.some((r) => r.sem) ? { id, R } : null
}

export async function fonti(g: Griglia, D: Dati) {
  const b = { west: g.west, east: g.east, south: g.south, north: g.north }
  const [fa, sa, di, pr] = await Promise.all([falda(b, D.falda).catch(() => null), salinita(b, g.cell).catch(() => null), diritti(g, D.terre, D.falda).catch(() => null), prezzi(g).catch(() => null)])
  return { fa, sa, di, pr }
}
