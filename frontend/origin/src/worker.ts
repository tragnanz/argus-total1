// Argus Origin — motore: gira in un Web Worker
import { caricaDEM } from '../../src/lib/drenaggio/dem'
import { analizzaIdrologia } from '../../src/lib/drenaggio/idrologia'
import { cellaDi, latlngDi, mercY, R_TERRA, type Griglia, type Limiti } from '../../src/lib/drenaggio/griglia'
import { colorePendenza } from '../../src/lib/drenaggio/resa'
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import * as C from './calc'
import { terra, climaIn, lettore, votiSuolo, taw } from './suolo'
import { pesi, punteggio, stagione, tessitura, resaSale, ELEM, WRB, DI_LOTTO } from './criteri'
import { fonti, votoFalda, ACQ, EC, type Dati } from './fonti'
const W: any = self
// i moduli di Argus Total creano i canvas dal documento: nel worker si usa OffscreenCanvas
W.document = { createElement: () => new OffscreenCanvas(256, 256) }
const post = (m: any, tr: any[] = []) => W.postMessage(m, tr)
const fase = (testo: string, p: number) => post({ t: 'fase', testo, p })
const clip = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x))

let TPL = ''
async function pool<T>(jobs: T[], n: number, fn: (j: T) => Promise<void>) { let i = 0; await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => { while (i < jobs.length) await fn(jobs[i++]) })) }
async function presa(url: string, ms = 45000, prove = 3): Promise<Response> {
  let e: any
  for (let i = 0; i < prove; i++) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(ms) }); if (r.ok || r.status === 404) return r; e = new Error('HTTP ' + r.status) } catch (x) { e = x }
    await new Promise((r) => setTimeout(r, 700 * (i + 1)))
  }
  throw e
}

interface Corso { cls: string; name: string; inter: boolean; pts: [number, number][] }

/** Tasselli vettoriali (osm_tiles.py): corsi d'acqua, laghi, abitati, zone umide, aree protette sulla griglia. */
async function cartografia(g: Griglia, maxT: number, avanza: (f: number) => void) {
  const { nx, ny } = g
  const X = (lon: number, z: number) => (lon + 180) / 360 * 2 ** z, Y = (lat: number, z: number) => (1 - mercY(lat) / Math.PI) / 2 * 2 ** z
  let z = 14, x0 = 0, x1 = 0, y0 = 0, y1 = 0
  for (; z > 6; z--) { x0 = Math.floor(X(g.west, z)); x1 = Math.floor(X(g.east, z) - 1e-9); y0 = Math.floor(Y(g.north, z)); y1 = Math.floor(Y(g.south, z) - 1e-9); if ((x1 - x0 + 1) * (y1 - y0 + 1) <= maxT) break }
  if (!TPL) TPL = (await (await presa('https://tiles.openfreemap.org/planet')).json()).tiles[0]
  const nomi = ['acqua', 'fiume', 'lago', 'abitato', 'umida', 'protetta'], cv: Record<string, OffscreenCanvasRenderingContext2D> = {}
  for (const n of nomi) { cv[n] = new OffscreenCanvas(nx, ny).getContext('2d', { willReadFrequently: true })!; cv[n].fillStyle = '#000' }
  const corsi: Corso[] = [], jobs: [number, number][] = [], strade: [number, number][][] = [], centri: { x: number; y: number; nome: string }[] = []
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push([x, y])
  const wx0 = X(g.west, z), wy0 = Y(g.north, z), kx = nx / (X(g.east, z) - wx0), ky = ny / (Y(g.south, z) - wy0)
  let fatte = 0, perse = 0
  await pool(jobs, 10, async ([x, y]) => {
    try {
      const r = await presa(TPL.replace('{z}', '' + z).replace('{x}', '' + x).replace('{y}', '' + y), 30000)
      if (r.ok && r.status !== 204) {
        const buf = new Uint8Array(await r.arrayBuffer())
        if (buf.length) {
          const vt: any = new VectorTile(new PbfReader(buf) as any)
          const px = (e: number, v: any): [number, number] => [(x + v.x / e - wx0) * kx, (y + v.y / e - wy0) * ky]
          const poly = (f: any, e: number, cs: string[]) => {
            const rings = f.loadGeometry()
            for (const n of cs) {
              const c = cv[n]; c.save()
              c.beginPath(); c.rect((x - wx0) * kx, (y - wy0) * ky, kx, ky); c.clip()
              c.beginPath(); for (const rg of rings) rg.forEach((p: any, i: number) => { const q = px(e, p); i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1]) })
              c.fill('evenodd'); c.restore()
            }
          }
          const each = (n: string, fn: (f: any, e: number) => void) => { const l = vt.layers[n]; if (l) for (let i = 0; i < l.length; i++) fn(l.feature(i), l.extent) }
          each('water', (f, e) => { const c = f.properties.class; poly(f, e, ['acqua', ...(c === 'river' ? ['fiume'] : c === 'ocean' || c === 'swimming_pool' ? [] : ['lago'])]) })
          each('landuse', (f, e) => { if (['residential', 'suburb', 'neighbourhood', 'industrial', 'commercial', 'retail', 'military', 'quarry', 'cemetery', 'hospital', 'school', 'university'].includes(f.properties.class)) poly(f, e, ['abitato']) })
          each('landcover', (f, e) => { if (f.properties.class === 'wetland') poly(f, e, ['umida']) })
          each('transportation', (f, e) => { if (/^(motorway|trunk|primary|secondary|tertiary)$/.test(f.properties.class)) for (const ln of f.loadGeometry()) strade.push(ln.map((q: any) => px(e, q))) })
          each('place', (f, e) => { if (/^(city|town)$/.test(f.properties.class)) { const q = px(e, f.loadGeometry()[0][0]); centri.push({ x: q[0], y: q[1], nome: f.properties['name:latin'] || f.properties.name || '' }) } })
          each('park', (f, e) => { if (f.type === 3) poly(f, e, ['protetta']) })
          each('waterway', (f, e) => {
            const p = f.properties; if (!['river', 'stream', 'canal', 'drain', 'ditch'].includes(p.class)) return
            for (const ln of f.loadGeometry()) corsi.push({ cls: p.class, name: p.name || p['name:latin'] || '', inter: !!+p.intermittent, pts: ln.map((q: any) => px(e, q)) })
          })
        }
      }
    } catch { perse++ }
    avanza(++fatte / jobs.length)
  })
  if (perse === jobs.length) throw new Error('RETE')
  const M: Record<string, Uint8Array> = {}
  for (const n of nomi) { const d = cv[n].getImageData(0, 0, nx, ny).data, m = new Uint8Array(nx * ny); for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] > 110 ? 1 : 0; M[n] = m }
  return { M, corsi, strade, centri, z, perse, tot: jobs.length }
}

const LC: [number, number, number, number][] = [[1, 26, 91, 171], [2, 53, 130, 33], [4, 135, 209, 158], [5, 255, 219, 92], [7, 237, 2, 42], [8, 237, 233, 228], [9, 242, 250, 255], [10, 200, 200, 200], [11, 239, 207, 168]]
/** Uso del suolo Sentinel-2 10 m (Impact Observatory / Esri), sulla stessa griglia */
async function usoSuolo(g: Griglia) {
  const mx = (lon: number) => lon * Math.PI / 180 * R_TERRA, my = (lat: number) => mercY(lat) * R_TERRA
  const bb = [mx(g.west), my(g.south), mx(g.east), my(g.north)].map((v) => v.toFixed(2)).join(',')
  for (const anno of [2025, 2024, 2023]) {
    try {
      const r = await presa(`https://ic.imagery1.arcgis.com/arcgis/rest/services/Sentinel2_10m_LandCover/ImageServer/exportImage?bbox=${bb}&bboxSR=3857&imageSR=3857&size=${g.nx},${g.ny}&time=${Date.UTC(anno, 0, 2)},${Date.UTC(anno, 11, 30)}&format=png&f=image&interpolation=RSP_NearestNeighbor`, 90000, 2)
      if (!r.ok || !(r.headers.get('content-type') || '').includes('png')) continue
      const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
      if (bmp.width !== g.nx || bmp.height !== g.ny) continue
      const c = new OffscreenCanvas(g.nx, g.ny).getContext('2d', { willReadFrequently: true })!; c.drawImage(bmp, 0, 0)
      const d = c.getImageData(0, 0, g.nx, g.ny).data, N = g.nx * g.ny, raw = new Uint8Array(N), memo = new Map<number, number>(); let ok = 0
      for (let i = 0; i < N; i++) {
        const R = d[i * 4], G = d[i * 4 + 1], B = d[i * 4 + 2], key = R << 16 | G << 8 | B
        let v = memo.get(key)
        if (v === undefined) { v = 0; let b = 900; if (key && d[i * 4 + 3] > 200) for (const [id, r1, g1, b1] of LC) { const q = (R - r1) ** 2 + (G - g1) ** 2 + (B - b1) ** 2; if (q < b) { b = q; v = id } } memo.set(key, v) }
        raw[i] = v; if (v && v !== 10) ok++
      }
      if (ok < N * 0.3) continue
      // maggioranza 3×3: un pixel isolato da 10 m non decide una cella
      const o = new Uint8Array(N), h = new Uint8Array(12)
      for (let r2 = 0; r2 < g.ny; r2++) for (let c2 = 0; c2 < g.nx; c2++) {
        h.fill(0); const k = r2 * g.nx + c2; let b = raw[k]; h[b] = 1
        for (let j = 0; j < 8; j++) { const a = r2 + C.DY[j], e = c2 + C.DX[j]; if (a < 0 || e < 0 || a >= g.ny || e >= g.nx) continue; const v = raw[a * g.nx + e]; if (++h[v] > h[b]) b = v }
        o[k] = b
      }
      return { lc: o, anno }
    } catch { /* anno successivo */ }
  }
  return null
}

function tracciaLinea(p: [number, number][], nx: number, ny: number, fn: (k: number) => void) {
  for (let i = 1; i < p.length; i++) {
    const [ax, ay] = p[i - 1], [bx, by] = p[i], n = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 1.5))
    for (let j = 0; j <= n; j++) { const c = Math.floor(ax + (bx - ax) * j / n), r = Math.floor(ay + (by - ay) * j / n); if (r >= 0 && c >= 0 && r < ny && c < nx) fn(r * nx + c) }
  }
}
const llv = (g: Griglia, x: number, y: number): [number, number] => { const [la, lo] = latlngDi(g, x - 0.5, y - 0.5); return [+lo.toFixed(6), +la.toFixed(6)] }

function immagine(g: Griglia, col: (k: number) => [number, number, number, number] | null) {
  const c = new OffscreenCanvas(g.nx, g.ny).getContext('2d')!, im = c.createImageData(g.nx, g.ny)
  for (let k = 0; k < g.nx * g.ny; k++) { const v = col(k); if (v) { im.data[k * 4] = v[0]; im.data[k * 4 + 1] = v[1]; im.data[k * 4 + 2] = v[2]; im.data[k * 4 + 3] = v[3] } }
  c.putImageData(im, 0, 0)
  return (c.canvas as OffscreenCanvas).convertToBlob({ type: 'image/png' })
}

// file preparati (falda, grandi contratti): li manda l'interfaccia all'avvio; senza, i criteri restano senza dato
let arrivati: (d: Dati) => void = () => {}
const datiP = new Promise<Dati>((r) => { arrivati = r })
const dati0 = () => Promise.race([datiP, new Promise<Dati>((r) => setTimeout(() => r({ falda: null, terre: null }), 30000))])
let base: any = null     // strati scaricati: cambiando i criteri non si riscarica nulla

async function strati(b: Limiti, dett: number, margKm: number, maxT: number) {
  const chiave = JSON.stringify([b, dett, margKm, maxT])
  if (base?.chiave === chiave) return base
  base = null
  const lat = (b.north + b.south) / 2, kx = 111.32 * Math.cos(lat * Math.PI / 180), ml = margKm / 110.57
  const e: Limiti = { west: b.west - margKm / kx, east: b.east + margKm / kx, south: Math.max(-84, b.south - ml), north: Math.min(84, b.north + ml) }
  fase('Quote del terreno', 0.02)
  const g = await caricaDEM(e, { maxLato: dett, zoomMax: 12, onAvanzamento: (a, n) => fase('Quote del terreno', 0.02 + 0.28 * a / Math.max(1, n)) })
  for (let i = 0; i < g.z.length; i++) if (g.z[i] < -500) g.z[i] = NaN
  fase('Fiumi, abitati e aree protette', 0.3)
  const [car, us, te, fo] = await Promise.all([cartografia(g, maxT, (f) => fase('Fiumi, abitati e aree protette', 0.3 + 0.25 * f)), usoSuolo(g), terra({ west: g.west, east: g.east, south: g.south, north: g.north }), dati0().then((d) => fonti(g, d))])
  fase('Pendenze', 0.58)
  const { nx, ny } = g, pend = C.pendenza(g.z, nx, ny, g.cell, 100)
  fase('Impluvi e bacini', 0.64)
  const zs = C.gauss(g.z, nx, ny, 0.8)
  const idro = analizzaIdrologia({ ...g, z: zs }), ord = C.ordine(idro.ricevente), tronco = new Uint8Array(nx * ny)
  for (let i = 0; i < ord.length; i++) {
    const k = ord[i], r = (k / nx) | 0, c = k - r * nx
    if (r < 2 || c < 2 || r > ny - 3 || c > nx - 3) tronco[k] = 1
    const n = idro.ricevente[k]; if (n >= 0 && tronco[k]) tronco[n] = 1
  }
  return (base = { chiave, g, car, us, te, fo, pend, zs, idro, tronco, b })
}

async function cerca(b: Limiti, p: any) {
  const t0 = performance.now()
  const B = await strati(b, p.dettaglio, p.margine, p.torrenti || p.canali ? 400 : 144)
  const g: Griglia = B.g, { nx, ny, cell } = g, N = nx * ny, M = B.car.M, corsi: Corso[] = B.car.corsi, lc: Uint8Array | null = B.us?.lc || null
  const ha = cell * cell / 1e4
  fase('Distanza e dislivello dall’acqua', 0.72)
  // --- fonti d'acqua
  const tipo = (c: Corso) => c.cls === 'river' ? p.fiumi : c.cls === 'canal' ? p.canali : p.torrenti
  const fonte = new Int32Array(N).fill(-1), scelti: Corso[] = []
  for (const c of corsi) { if (!tipo(c) || (p.noStagionali && c.inter)) continue; const id = scelti.push(c) - 1; tracciaLinea(c.pts, nx, ny, (k) => { if (fonte[k] < 0 || (c.name && !scelti[fonte[k]].name)) fonte[k] = id }) }
  const anyLine = scelti.length > 0
  // laghi: solo quelli abbastanza grandi da essere una fonte (i laghetti aziendali non contano)
  const lago = new Uint8Array(N)
  if (p.laghi) for (const cs of C.etichette(M.lago, nx, ny, true).comp) if (cs.length * ha >= p.lagoMin) for (const k of cs) lago[k] = 1
  const src = (k: number) => fonte[k] >= 0 || (p.fiumi && M.fiume[k] === 1) || lago[k] === 1
  const dA = C.edt(src, nx, ny), dL = anyLine ? C.edt((k) => fonte[k] >= 0, nx, ny) : null
  const zAcqua = (k: number) => { const r = (k / nx) | 0, c = k - r * nx; let m = g.z[k]; for (let d = 0; d < 8; d++) { const a = r + C.DY[d], e = c + C.DX[d]; if (a >= 0 && e >= 0 && a < ny && e < nx && g.z[a * nx + e] < m) m = g.z[a * nx + e] } return m }
  // --- impluvi: celle con bacino nell'intervallo scelto
  const acc: Float32Array = B.idro.accumulo, km2 = cell * cell / 1e6
  const minC = p.bacinoMin, maxC = p.bacinoMax
  const isImp = (k: number) => { const a = acc[k] * km2; return a >= minC && a <= maxC && !M.acqua[k] }
  const dI = C.edt(isImp, nx, ny)
  // --- esclusioni e punteggio
  fase('Idoneità', 0.8)
  const usa = (k: number) => { // 1 ammesso
    if (M.acqua[k]) return 0
    if (p.noProtette && M.protetta[k]) return 0
    if (p.noUmide && M.umida[k]) return 0
    if (p.noAbitati && M.abitato[k]) return 0
    if (lc) { const v = lc[k]; if (v === 1 || v === 9) return 0; if (v === 7 && p.noAbitati) return 0; if (v === 4 && p.noUmide) return 0; if (v === 2 && !p.boschi) return 0; if (v === 5 && !p.colture) return 0; if (v === 11 && !p.pascoli) return 0; if (v === 8 && !p.nudo) return 0 }
    return 1
  }
  const pMax = p.pendMax, pId = Math.min(p.pendIdeale, pMax - 0.5)
  // --- voti 0–1 dei criteri che valgono cella per cella
  const w = pesi(p.ord), attivo = (k: string) => w[k] > 0, wc = Object.fromEntries(Object.entries(w).filter(([k]) => !DI_LOTTO.includes(k))) as Record<string, number>
  const te = B.te, sg = te.sg, lonDi = (c: number) => latlngDi(g, c, 0)[1], latDi = (r: number) => latlngDi(g, 0, r)[0]
  const qSg = sg ? lettore(sg.clay, lonDi, latDi, nx, ny) : null, vs = sg ? votiSuolo(sg, p.coltura, p.tess) : null
  const qEl: [string, (k: number) => number, Float32Array, number][] = te.el ? ELEM.filter(([k]) => te.el![k]).map(([k, , , so]) => [k, lettore(te.el![k], lonDi, latDi, nx, ny), te.el![k].v, so]) : []
  const vMicro = (k: number) => { let a = 0, n = 0; for (const [, q, v, so] of qEl) { const x = v[q(k)]; if (x === x) { a += clip(x / so); n++ } } return n ? a / n : NaN }
  // falda, salinita', diritti sulla terra
  const { fa, sa, di: dr, pr } = B.fo, rd = (s: any) => { if (!s) return () => NaN; const q = lettore(s, lonDi, latDi, nx, ny); return (k: number) => s.v[q(k)] as number }
  const fD = rd(fa?.d), fS = rd(fa?.s), fC = rd(fa?.c), fN = rd(fa?.sal), sC = rd(sa), vFalda = (k: number) => votoFalda(fD(k), fC(k), fN(k))
  const sodio = (k: number) => { if (!sg || !qSg) return 1; const q = qSg(k), w = sg.wrb ? WRB[sg.wrb.v[q]] : '', ph = sg.ph?.v[q] ?? NaN; return (w === 'Solonchaks' ? 0.3 : w === 'Solonetz' ? 0.4 : 1) * (ph > 8.5 ? 1 - 0.6 * clip(ph - 8.5) : 1) }
  const vSale = (k: number) => { const c = sC(k); return c === c ? resaSale(EC[c], p.coltura) * sodio(k) : NaN }
  // contratti con posizione precisa: cerchio con la superficie del contratto attorno al punto
  const occ = new Uint8Array(dr ? N : 0)
  if (dr) for (const q of dr.contratti) if (q[6]) { const o = cellaDi(g, q[1], q[2]), R = Math.min(25000, Math.sqrt(q[3] * 1e4 / Math.PI)) / cell; for (let r = Math.max(0, Math.ceil(o.fy - R)); r <= Math.min(ny - 1, o.fy + R); r++) for (let c = Math.max(0, Math.ceil(o.fx - R)); c <= Math.min(nx - 1, o.fx + R); c++) if ((r - o.fy) ** 2 + (c - o.fx) ** 2 <= R * R) occ[r * nx + c] = 1 }
  const ricon = (k: number) => !!dr && dr.id[k] > 0 && dr.el[dr.id[k] - 1].ric, vProp = (k: number) => (!dr ? NaN : occ[k] || dr.id[k] ? Math.min(dr.id[k] ? (ricon(k) ? 0.1 : 0.5) : 1, occ[k] ? 0.2 : 1) : dr.coperto(latDi((k / nx) | 0), lonDi(k % nx)) ? 1 : NaN)   // paese senza mappe: nessun dato, non «libera»
  // clima a blocchi di 8 celle: cambia piano, e la quota corregge la temperatura
  const BL = 8, bx = Math.ceil(nx / BL), by = Math.ceil(ny / BL), vCl = new Float32Array(bx * by).fill(NaN), vSo = new Float32Array(bx * by).fill(NaN)
  if (te.cl && (attivo('clima') || attivo('sole'))) for (let r = 0; r < by; r++) for (let c = 0; c < bx; c++) { const rr = Math.min(ny - 1, r * BL + 4), cc = Math.min(nx - 1, c * BL + 4), z = g.z[rr * nx + cc]; if (z !== z) continue; const q = climaIn(te.cl, latDi(rr), lonDi(cc), z); vCl[r * bx + c] = stagione(q.T, q.tmin, p.coltura).s; vSo[r * bx + c] = clip((q.rs.reduce((a, v) => a + v, 0) / 12 - 10) / 11) }
  const blo = (k: number) => (((k / nx) | 0) >> 3) * bx + ((k % nx) >> 3)
  const mS = new Uint8Array(N); for (const l of B.car.strade) tracciaLinea(l, nx, ny, (k) => { mS[k] = 1 })
  const cen = new Map<number, string>(); for (const c of B.car.centri) { const x = Math.round(c.x), y = Math.round(c.y); if (x >= 0 && y >= 0 && x < nx && y < ny) cen.set(y * nx + x, c.nome) }
  const haS = B.car.strade.length > 0, dS = haS ? C.edt((k) => mS[k] === 1, nx, ny).d : null, dC = cen.size ? C.edt((k) => cen.has(k), nx, ny) : null
  const vStr = (k: number) => 0.7 * (dS ? clip(1 - dS[k] * cell / 20000) : 0) + 0.3 * (dC ? clip(1 - dC.d[k] * cell / 60000) : 0)
  const PREP: Record<number, number> = { 5: 1, 8: 0.85, 11: 0.8, 4: 0.3, 2: 0.25, 7: 0.1 }
  const voti = (k: number): Record<string, number> => {
    const s = B.pend[k], da = dA.d[k] * cell, di = dI.d[k] * cell, l = alz[k], q = qSg ? qSg(k) : 0
    return {
      pend: clip((pMax - s) / (pMax - pId)),
      fiumi: l === l ? 0.6 * clip(1 - da / (p.distAcqua * 1000)) + 0.4 * clip((p.alzMax - l) / Math.max(1, p.alzMax - 5)) : 0,
      impl: di < 1e8 ? clip(1 - di / (p.distImpluvi * 1000)) * (0.5 + 0.5 * clip((Math.log(acc[dI.idx[k]] * km2) - lgMin) / (lgMax - lgMin))) : 0,
      fert: vs ? vs.fert[q] : NaN, tipo: vs ? vs.tipo[q] : NaN, micro: attivo('micro') ? vMicro(k) : NaN, clima: vCl[blo(k)], sole: vSo[blo(k)],
      piene: l !== l ? 1 : l < 2 && da < 3000 ? 0.1 : l < 5 && da < 1500 ? 0.6 : 1, strade: vStr(k), falda: vFalda(k), sale: vSale(k), prop: vProp(k), prep: lc ? PREP[lc[k]] ?? NaN : NaN,
    }
  }
  const score = new Float32Array(N), alz = new Float32Array(N).fill(NaN), m = new Uint8Array(N)
  const c0 = cellaDi(g, b.north, b.west), c1 = cellaDi(g, b.south, b.east)
  const rA = Math.max(0, Math.round(c0.fy)), rB = Math.min(ny - 1, Math.round(c1.fy)), cA = Math.max(0, Math.round(c0.fx)), cB = Math.min(nx - 1, Math.round(c1.fx))
  const mot = new Uint8Array(N)   // criterio che scarta la cella: 1 pendenza, 2 uso, 3 acqua lontana, 4 dislivello, 5 impluvi, 6 fertilita', 7 sale, 8 falda, 9 diritti
  const perso = { pend: 0, uso: 0, acqua: 0, alz: 0, impl: 0, fert: 0, sale: 0, falda: 0, prop: 0, tot: 0 }
  const lgMin = Math.log(Math.max(0.1, minC)), lgMax = Math.log(Math.max(minC * 10, 1))
  for (let r = rA; r <= rB; r++) for (let c = cA; c <= cB; c++) {
    const k = r * nx + c
    if (g.z[k] !== g.z[k]) continue
    perso.tot++
    const s = B.pend[k], da = dA.d[k] * cell, di = dI.d[k] * cell
    let l = NaN; if (dA.idx[k] >= 0 && da < 1e8) { l = g.z[k] - zAcqua(dA.idx[k]); alz[k] = l }
    let q = 0.35   // scartata da un limite: sotto la soglia qualunque sia l'ordine dei criteri
    if (s > pMax) { perso.pend++; mot[k] = 1 }
    else if (!usa(k)) { perso.uso++; mot[k] = 2; q = 0.05 }
    else if (p.acqua === 'si' && !(da <= p.distAcqua * 1000)) { perso.acqua++; mot[k] = 3 }
    else if (p.acqua !== 'no' && ((p.acqua === 'si' && l > p.alzMax) || (p.francoFiume > 0 && l < p.francoFiume && da < 3000) || da < p.rispetto)) { perso.alz++; mot[k] = 4 }
    else if (p.fertMin > 0 && vs && vs.fert[qSg!(k)] * 100 < p.fertMin) { perso.fert++; mot[k] = 6 }
    else if (p.saleMax > 0 && EC[sC(k)] > p.saleMax) { perso.sale++; mot[k] = 7 }
    else if (p.faldaMax > 0 && fa && !(fD(k) <= p.faldaMax && !fN(k))) { perso.falda++; mot[k] = 8 }
    else if (p.noComun && ricon(k)) { perso.prop++; mot[k] = 9 }
    else if (p.impluvi === 'si' && !(di <= p.distImpluvi * 1000)) { perso.impl++; mot[k] = 5 }
    else { q = punteggio(voti(k), wc) / 100; if (q * 100 >= p.idoneita) m[k] = 1 }
    score[k] = q * 100
  }
  // --- pulizia e larghezza minima: apertura morfologica col cerchio di raggio larghezza/2
  fase('Appezzamenti', 0.87)
  { // chiusura dei buchi isolati, come binary_closing di Total, ma senza riempire celle escluse
    const t = m.slice()
    for (let r = 1; r < ny - 1; r++) for (let c = 1; c < nx - 1; c++) { const k = r * nx + c; if (!m[k] && score[k] > 5.01 && B.pend[k] <= pMax * 1.3) { let n = 0; for (let d = 0; d < 8; d++) n += m[k + C.DY[d] * nx + C.DX[d]]; if (n >= 7) t[k] = 1 } }
    m.set(t)
  }
  const rad = Math.max(1, p.larghezza / 2 / cell)
  const inn = C.edt((k) => !m[k], nx, ny).d, haFuori = inn.some((x) => x < 1e8)
  const nuc = (k: number) => m[k] === 1 && (!haFuori || inn[k] >= rad)
  const dil = C.edt(nuc, nx, ny).d, op = new Uint8Array(N)
  for (let k = 0; k < N; k++) if (m[k] && dil[k] <= rad) op[k] = 1
  const { comp } = C.etichette(op, nx, ny)
  const lotti: number[][] = [], dati: any[] = []
  // terreni gia' rilevati (Argus Campo, Total o un file): si valutano cosi' come sono, anche fuori dai criteri
  if (p.campi) for (const f of p.campi) { const cs = celleDi(g, f.geo).filter((k) => g.z[k] === g.z[k]); if (cs.length) { lotti.push(cs); dati.push(f) } }
  else for (const cs of comp) {
    if (cs.length * ha < p.areaMin) continue
    if (p.areaMax > p.areaMin && cs.length * ha > p.areaMax * 1.15) for (const q of dividi(cs, nx, ny, Math.ceil(cs.length * ha / p.areaMax))) { if (q.length * ha >= p.areaMin) lotti.push(q) }
    else lotti.push(cs)
  }
  // --- schede
  fase('Classifica', 0.93)
  const lab = new Int32Array(N).fill(-1); lotti.forEach((cs, i) => { for (const k of cs) lab[k] = i })
  const imp: { k: number; a: number; d: number }[] = lotti.map(() => ({ k: -1, a: 0, d: 1e9 }))
  if (lotti.length && p.impluvi !== 'no') {
    const dLot = C.edt((k) => lab[k] >= 0, nx, ny), D = p.distImpluvi * 1000 / cell
    for (let k = 0; k < N; k++) if (isImp(k) && dLot.d[k] <= D && dLot.idx[k] >= 0) { const o = imp[lab[dLot.idx[k]]]; if (acc[k] > o.a) { o.a = acc[k]; o.k = k; o.d = dLot.d[k] } }
    lotti.forEach((cs, i) => { for (const k of cs) { const j = dI.idx[k]; if (j >= 0 && dI.d[k] <= D) { const o = imp[i]; if (acc[j] > o.a) { o.a = acc[j]; o.k = j; o.d = dI.d[k] } else if (j === o.k && dI.d[k] < o.d) o.d = dI.d[k] } } })
  }
  const out: any[] = []
  lotti.forEach((cs, i) => {
    let s = 0, q = 0, zm = Infinity, zM = -Infinity, sx = 0, sy = 0, dm = 1e9, dk = -1, pg = 0; const u: Record<string, number> = {}, zv: number[] = [], lf: number[] = []
    for (const k of cs) {
      s += score[k]; q += B.pend[k]; const z = g.z[k]; if (z < zm) zm = z; if (z > zM) zM = z; zv.push(z); const r = (k / nx) | 0; sx += k - r * nx; sy += r
      if (dA.d[k] < dm) { dm = dA.d[k]; dk = k } if (B.pend[k] <= pId) pg++
      if (lc) u[lc[k]] = (u[lc[k]] || 0) + 1
      if (alz[k] === alz[k]) lf.push(alz[k])
    }
    const n = cs.length; zv.sort((a, c) => a - c); lf.sort((a, c) => a - c)
    const piv = pivot(cs, nx, cell, p.raggio, p.franco)
    let fiume: any = null
    if (dk >= 0 && dm < 1e8) {
      const sk = dA.idx[dk]; let nome = '', cls = lago[sk] && fonte[sk] < 0 ? 'lake' : 'river', st = false
      const f = fonte[sk] >= 0 ? fonte[sk] : dL && dL.idx[sk] >= 0 && dL.d[sk] * cell < 1500 ? fonte[dL.idx[sk]] : -1
      if (f >= 0 && cls !== 'lake') { nome = scelti[f].name; cls = scelti[f].cls; st = scelti[f].inter }
      const [la, lo] = latlngDi(g, sk % nx, (sk / nx) | 0), kk = dL && f >= 0 && fonte[sk] < 0 ? dL.idx[sk] : sk, [la2, lo2] = latlngDi(g, kk % nx, (kk / nx) | 0)
      fiume = { nome, cls, stag: st, dist: Math.round(dm < 1.5 ? 0 : dm * cell), lat: la, lon: lo, glat: la2, glon: lo2, alzMed: lf.length ? lf[lf.length >> 1] : null, alzMax: lf.length ? lf[Math.floor(lf.length * 0.95)] : null, basso: lf.length ? lf.filter((v) => v < 2).length / n * 100 : 0 }
    }
    const I = imp[i], [ila, ilo] = I.k >= 0 ? latlngDi(g, I.k % nx, (I.k / nx) | 0) : [0, 0]
    const F = dati[i], area = F ? F.ha : n * ha, sup = clip(Math.log(area / p.areaMin) / Math.log(Math.max(2, p.areaMax / p.areaMin))), comp2 = clip(piv.ha / area / 0.7)
    const pas = Math.max(1, Math.floor(n / 1500)), som: Record<string, [number, number]> = {}
    for (let j = 0; j < n; j += pas) { const v = voti(cs[j]); for (const k in v) if (v[k] === v[k]) { const o = (som[k] ||= [0, 0]); o[0] += v[k]; o[1]++ } }
    const voto: Record<string, number | null> = Object.fromEntries(Object.entries(som).map(([k, [a, b]]) => [k, a / b])); if ((som.prop?.[1] || 0) < Math.ceil(n / pas) / 2) voto.prop = null   // quasi tutto il lotto in un paese senza mappe dei diritti
    voto.forma = 0.5 * sup + 0.5 * comp2
    // medie del suolo e degli elementi sul lotto, clima al centro
    const med = (v: Float32Array | undefined, q: (k: number) => number) => { if (!v) return null; let a = 0, b = 0; for (let j = 0; j < n; j += pas) { const x = v[q(cs[j])]; if (x === x) { a += x; b++ } } return b ? a / b : null }
    let su: any = null
    if (sg && qSg) { const m = (k: string) => med(sg[k]?.v, qSg), clay = m('clay'), sand = m('sand'); if (clay != null && sand != null) { const h: Record<number, number> = {}; if (sg.wrb) for (let j = 0; j < n; j += pas) { const x = sg.wrb.v[qSg(cs[j])]; if (x === x) h[x] = (h[x] || 0) + 1 } const wr = Object.entries(h).sort((a, b) => b[1] - a[1])[0]; su = { clay, sand, ph: m('ph'), st: m('st'), soc: m('soc'), n: m('n'), cec: m('cec'), taw: taw(clay, sand), tess: tessitura(clay, sand), wrb: wr ? WRB[+wr[0]] : '', fert: voto.fert == null ? null : voto.fert * 100, el: qEl.length ? Object.fromEntries(qEl.map(([k, q, v]) => [k, med(v, q)])) : null } } }
    const mf = (f: (k: number) => number) => { let a = 0, b = 0; for (let j = 0; j < n; j += pas) { const x = f(cs[j]); if (x === x) { a += x; b++ } } return b ? a / b : null }
    const piu = (f: (k: number) => number) => { const h = new Map<number, number>(); let t = 0; for (let j = 0; j < n; j += pas) { const x = f(cs[j]); t++; if (x === x) h.set(x, (h.get(x) || 0) + 1) } return [...h].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v / t * 100]) }
    const cq = piu(fC)[0]?.[0], fal = fa ? { d: mf(fD), s: mf(fS), c: cq ?? null, mm: cq == null ? null : ACQ[cq][2], sal: (mf(fN) ?? 0) * 100 } : null
    const sal = sa ? { ec: mf((k) => EC[sC(k)] ?? NaN), alto: piu(sC).filter((q) => q[0] >= 2).reduce((a, q) => a + q[1], 0), resa: mf((k) => resaSale(EC[sC(k)] ?? NaN, p.coltura)) } : null
    let pro: any = null, ter: any = null
    if (dr) { const m = new Map<string, any>(); for (const [k, v] of piu((k) => dr.id[k] || NaN)) { const e = dr.el[k - 1], c = e.nome + '|' + e.cat, o = m.get(c); o ? (o.pct += v) : m.set(c, { ...e, pct: v }) } pro = { dir: [...m.values()].sort((a, b) => b.pct - a.pct).slice(0, 4), con: [], noto: voto.prop != null } }
    if (pr) { const q = piu((k) => pr.id[k] || NaN)[0]; if (q) { const pa = (u[11] || 0) / Math.max(1, (u[11] || 0) + (u[5] || 0)); ter = { ...pr.R[q[0] - 1], pa } } }
    // il centro indicato e' la cella piu' interna, non il baricentro (che puo' cadere fuori)
    const [cla, clo] = latlngDi(g, piv.ck % nx, (piv.ck / nx) | 0)
    const zc = zv[n >> 1], cm = te.cl ? climaIn(te.cl, cla, clo, zc) : null, cl = cm ? { rain: cm.rain, eto: cm.eto, T: cm.T, tmin: cm.tmin, rs: cm.rs } : undefined
    if (pro) pro.con = dr!.contratti.map((q: number[]) => ({ id: q[0], ha: q[3], anno: q[4], fatto: q[5], esatto: q[6], uso: q[7], km: Math.hypot((q[1] - cla) * 110.57, (q[2] - clo) * 111.32 * Math.cos(cla * Math.PI / 180)) })).filter((q: any) => q.km < 40).sort((a: any, b: any) => a.km - b.km).filter((q: any, i: number, a: any[]) => a.findIndex((z) => z.id === q.id) === i).slice(0, 4)
    let sd = Infinity; if (dS) for (const k of cs) if (dS[k] < sd) sd = dS[k]
    const ce = dC && dC.idx[piv.ck] >= 0 ? { nome: cen.get(dC.idx[piv.ck]) || '', dist: Math.round(dC.d[piv.ck] * cell) } : null
    out.push({
      cs, voto, su, cl, fal, sal, pro, ter, strada: sd < 1e8 ? Math.round(sd < 1.5 ? 0 : sd * cell) : null, centro: ce, ha: area, score: punteggio(voto, w), terreno: s / n, pend: q / n, piano: pg / n * 100, zMin: zm, zMax: zM, zMed: zv[n >> 1],
      uso: Object.fromEntries(Object.entries(u).map(([a, v]) => [a, v / n * 100])), fiume,
      impluvio: I.k >= 0 ? { km2: I.a * km2, dist: Math.round(I.d < 1.5 ? 0 : I.d * cell), lat: ila, lon: ilo, tronco: !!B.tronco[I.k] } : null,
      pivot: piv.c.map(([x, y]) => llv(g, x, y)), pivotHa: piv.ha, lat: cla, lon: clo,
      ...(F ? { nome: F.nome, fuori: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((v) => cs.reduce((a, k) => a + (mot[k] === v ? 1 : 0), 0) / n * 100) } : {}),
      geo: F ? F.geo : { type: 'Polygon', coordinates: C.contorni(cs, nx, 0.9, Math.max(4, 10 / ha)).map((r) => r.map(([x, y]) => llv(g, x, y))) },
    })
  })
  out.sort((a, c) => c.score - a.score)
  const trovati = out.length, haTot = out.reduce((a, x) => a + x.ha, 0)
  out.length = Math.min(out.length, p.campi ? 300 : p.quanti)
  // --- tutti i corsi d'acqua entro la distanza massima, uno per nome: la scelta della fonte guarda poi le portate
  if (p.acqua !== 'no') for (const x of out) {
    const D = Math.ceil(p.distAcqua * 1000 / cell), cs: number[] = x.cs, vicini = new Map<string, any>()
    let a = nx, b2 = 0, c = ny, d = 0; for (const k of cs) { const r = (k / nx) | 0, q = k - r * nx; if (q < a) a = q; if (q > b2) b2 = q; if (r < c) c = r; if (r > d) d = r }
    a = Math.max(0, a - D); b2 = Math.min(nx - 1, b2 + D); c = Math.max(0, c - D); d = Math.min(ny - 1, d + D)
    const w = b2 - a + 1, h = d - c + 1, m2 = new Uint8Array(w * h); for (const k of cs) { const r = (k / nx) | 0; m2[(r - c) * w + (k - r * nx) - a] = 1 }
    const E = C.edt((k) => m2[k] === 1, w, h).d
    for (let k = 0; k < E.length; k++) {
      if (E[k] > D) continue
      const K = (((k / w) | 0) + c) * nx + (k % w) + a, f = fonte[K]; if (f < 0) continue
      const n = scelti[f].name || scelti[f].cls, o = vicini.get(n); if (!o || E[k] < o.d) vicini.set(n, { d: E[k], K, f })
    }
    x.fonti = [...vicini.values()].sort((q, v) => q.d - v.d).slice(0, 5).map((o) => { const [la, lo] = latlngDi(g, o.K % nx, (o.K / nx) | 0); return { nome: scelti[o.f].name, cls: scelti[o.f].cls, stag: scelti[o.f].inter, dist: Math.round(o.d < 1.5 ? 0 : o.d * cell), glat: la, glon: lo, alz: x.zMed - zAcqua(o.K) } })
  }
  for (const x of out) delete x.cs
  // --- linee per la mappa
  const linee = scelti.filter((c) => c.cls !== 'drain' && c.cls !== 'ditch').slice(0, 20000).map((c) => ({ c: c.cls, n: c.name, s: c.inter, p: c.pts.map(([x, y]) => { const q = llv(g, x, y); return [q[1], q[0]] }) }))
  const ril: any[] = []
  if (p.impluvi !== 'no') {
    const visto = new Uint8Array(N), su = new Uint8Array(N); for (let k = 0; k < N; k++) if (isImp(k) && B.idro.ricevente[k] >= 0) su[B.idro.ricevente[k]] = 1
    for (let h = 0; h < N && ril.length < 6000; h++) {
      if (!isImp(h) || su[h] || visto[h]) continue
      const path = [h]; let k = h; visto[h] = 1
      for (;;) { const j = B.idro.ricevente[k]; if (j < 0 || !isImp(j)) break; path.push(j); if (visto[j]) break; visto[j] = 1; k = j }
      if (path.length > 2) ril.push({ a: acc[path[path.length - 1]] * km2, p: path.filter((_, i) => i % 2 === 0 || i === path.length - 1).map((q) => { const [la, lo] = latlngDi(g, q % nx, (q / nx) | 0); return [+la.toFixed(5), +lo.toFixed(5)] }) })
    }
  }
  fase('Mappe', 0.97)
  const dentro = (k: number) => { const r = (k / nx) | 0, c = k - r * nx; return r >= rA && r <= rB && c >= cA && c <= cB }
  const CL: [number, number[]][] = [[40, [215, 48, 39]], [60, [254, 224, 139]], [80, [102, 189, 99]], [101, [26, 152, 80]]]
  const im = {
    idoneita: await immagine(g, (k) => { if (!dentro(k) || g.z[k] !== g.z[k]) return null; const c = CL.find((q) => score[k] < q[0])![1]; return [c[0], c[1], c[2], 190] }),
    pendenze: await immagine(g, (k) => { if (!dentro(k) || B.pend[k] !== B.pend[k]) return null; const c = colorePendenza(B.pend[k]) as any; return [c[0], c[1], c[2], 190] }),
    fertilita: vs && qSg ? await immagine(g, (k) => { const v = dentro(k) ? vs.fert[qSg(k)] * 100 : NaN; if (v !== v) return null; const c = CL.find((q) => v * 1.25 < q[0])?.[1] || CL[3][1]; return [c[0], c[1], c[2], 190] }) : null,
    falda: fa ? await immagine(g, (k) => { const v = dentro(k) ? vFalda(k) * 100 : NaN; if (v !== v) return null; const c = (CL.find((q) => v * 1.1 < q[0]) || CL[3])[1]; return [c[0], c[1], c[2], 190] }) : null,
    sale: sa ? await immagine(g, (k) => { const v = dentro(k) && !M.acqua[k] ? sC(k) : NaN; if (v !== v) return null; const c = [[26, 152, 80], [217, 239, 139], [254, 224, 139], [244, 109, 67], [165, 0, 38]][v]; return [c[0], c[1], c[2], 190] }) : null,
    diritti: dr ? await immagine(g, (k) => (!dentro(k) ? null : ricon(k) ? [177, 64, 200, 190] : occ[k] ? [230, 97, 1, 190] : dr.id[k] ? [222, 183, 232, 170] : null)) : null,
    uso: lc ? await immagine(g, (k) => { const q = dentro(k) && LC.find((x) => x[0] === lc[k]); return q ? [q[1], q[2], q[3], 190] : null }) : null,
  }
  post({
    t: 'fine', campi: !!p.campi, lotti: out, trovati, haTot, linee, impluvi: ril, im, bounds: [[g.south, g.west], [g.north, g.east]], cell, ms: Math.round(performance.now() - t0), perso, haSuolo: !!sg, haElem: !!te.el, haClima: !!te.cl, haFalda: !!fa, haSale: !!sa, haProp: !!dr, haPrezzi: !!pr,
    zoomCarta: B.car.z, perse: B.car.perse, tasselli: B.car.tot, annoUso: B.us?.anno || null, buchi: Array.from({ length: 1 }, () => { let n = 0; for (let k = 0; k < N; k++) if (g.z[k] !== g.z[k]) n++; return n / N })[0],
  })
}

/** Celle della griglia dentro un poligono; un terreno piu' piccolo di una cella prende quella del suo centro. */
function celleDi(g: Griglia, geo: any): number[] {
  const P = geo.coordinates.map((r: number[][]) => r.map((q) => { const { fx, fy } = cellaDi(g, q[1], q[0]); return [fx + 0.5, fy + 0.5] })), xs = P[0].map((q: number[]) => q[0]), ys = P[0].map((q: number[]) => q[1])
  const a = Math.max(0, Math.floor(Math.min(...xs))), b = Math.min(g.nx - 1, Math.ceil(Math.max(...xs))), c = Math.max(0, Math.floor(Math.min(...ys))), d = Math.min(g.ny - 1, Math.ceil(Math.max(...ys))), w = b - a + 1, h = d - c + 1
  if (w < 1 || h < 1) return []
  const cv = new OffscreenCanvas(w, h).getContext('2d')!; cv.beginPath(); for (const r of P) r.forEach((q: number[], i: number) => (i ? cv.lineTo(q[0] - a, q[1] - c) : cv.moveTo(q[0] - a, q[1] - c))); cv.fill('evenodd')
  const m = cv.getImageData(0, 0, w, h).data, o: number[] = []; for (let k = 0; k < w * h; k++) if (m[k * 4 + 3] > 127) o.push((((k / w) | 0) + c) * g.nx + (k % w) + a)
  if (!o.length) { const x = Math.floor(xs.reduce((s: number, v: number) => s + v, 0) / xs.length), y = Math.floor(ys.reduce((s: number, v: number) => s + v, 0) / ys.length); if (x >= 0 && y >= 0 && x < g.nx && y < g.ny) o.push(y * g.nx + x) }
  return o
}

/** Divide un'area troppo grande in lotti compatti di superficie simile (Lloyd), poi tiene la parte connessa. */
function dividi(cs: number[], nx: number, ny: number, n: number) {
  n = Math.min(n, 400)
  const passo = Math.max(1, Math.floor(cs.length / 40000)), cam = cs.filter((_, i) => i % passo === 0)
  const sx: number[] = [], sy: number[] = []
  for (let i = 0; i < n; i++) { const k = cam[Math.floor((i + 0.5) * cam.length / n)]; sx.push(k % nx); sy.push((k / nx) | 0) }
  const vic = (x: number, y: number) => { let b = 1e18, j = 0; for (let i = 0; i < n; i++) { const d = (x - sx[i]) ** 2 + (y - sy[i]) ** 2; if (d < b) { b = d; j = i } } return j }
  for (let it = 0; it < 14; it++) {
    const a = new Float64Array(n), b = new Float64Array(n), w = new Float64Array(n)
    for (const k of cam) { const x = k % nx, y = (k / nx) | 0, j = vic(x, y); a[j] += x; b[j] += y; w[j]++ }
    for (let i = 0; i < n; i++) if (w[i]) { sx[i] = a[i] / w[i]; sy[i] = b[i] / w[i] }
  }
  const g: number[][] = Array.from({ length: n }, () => [])
  for (const k of cs) g[vic(k % nx, (k / nx) | 0)].push(k)
  const out: number[][] = []
  for (const q of g) {
    if (!q.length) continue
    const S = new Set(q); let best: number[] = []
    while (S.size) { const k0 = S.values().next().value as number, st = [k0], c: number[] = []; S.delete(k0); while (st.length) { const k = st.pop()!; c.push(k); const x = k % nx; for (const e of [x > 0 ? k - 1 : -1, x < nx - 1 ? k + 1 : -1, k - nx, k + nx]) if (S.delete(e)) st.push(e) } if (c.length > best.length) best = c }
    out.push(best)
  }
  return out
}

/** Pivot interi che entrano nel lotto: reticolo a quinconce o quadrato, origine e orientamento migliori. */
function pivot(cs: number[], nx: number, cell: number, R: number, franco: number) {
  let a = 1e9, b = -1, c = 1e9, d = -1
  for (const k of cs) { const r = (k / nx) | 0, x = k - r * nx; if (x < a) a = x; if (x > b) b = x; if (r < c) c = r; if (r > d) d = r }
  const w = b - a + 3, h = d - c + 3, m = new Uint8Array(w * h); for (const k of cs) { const r = (k / nx) | 0; m[(r - c + 1) * w + (k - r * nx) - a + 1] = 1 }
  const D = C.edt((k) => !m[k], w, h).d; let mx = 0, mk = 0; for (let k = 0; k < D.length; k++) if (D[k] > mx) { mx = D[k]; mk = k }
  const ck = ((mk / w | 0) + c - 1) * nx + (mk % w) + a - 1, rc = R / cell, s = (2 * R + franco) / cell
  let best: [number, number][] = []
  if (mx >= rc) for (const quin of [1, 0]) for (const rot of [0, Math.PI / 6, Math.PI / 4]) for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    const dy = quin ? s * Math.sqrt(3) / 2 : s, L = Math.ceil(Math.hypot(w, h) / s) + 1, p: [number, number][] = [], co = Math.cos(rot), si = Math.sin(rot)
    for (let v = -L; v <= L; v++) for (let u = -L; u <= L; u++) {
      const x0 = (u + i / 4 + (quin && v & 1 ? 0.5 : 0)) * s, y0 = (v + j / 4) * dy, x = w / 2 + x0 * co - y0 * si, y = h / 2 + x0 * si + y0 * co
      if (x < 0 || y < 0 || x >= w || y >= h) continue
      if (D[(y | 0) * w + (x | 0)] - 0.5 >= rc) p.push([x + a - 1, y + c - 1])
    }
    if (p.length > best.length) best = p
  }
  return { c: best, ha: best.length * Math.PI * R * R / 1e4, ck, rmax: mx * cell }
}

/** Siti per dighe in terra attorno a un lotto — dams.find_dam_sites di Argus Total (diga dentro o fuori, dove conviene). */
async function dighe(geo: any, p: any) {
  const pts = geo.coordinates[0] as number[][], lat0 = pts.reduce((s, q) => s + q[1], 0) / pts.length
  const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110570, R = p.raggioM, mg = R + Math.max(1500, R * 0.6)
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1])
  const g = await caricaDEM({ west: Math.min(...xs) - mg / kx, east: Math.max(...xs) + mg / kx, south: Math.min(...ys) - mg / ky, north: Math.max(...ys) + mg / ky }, { maxLato: 900, zoomMax: 12, onAvanzamento: (a, n) => fase('Quote attorno al lotto', a / n * 0.4) })
  const { nx, ny, cell: res } = g, N = nx * ny, cA = res * res
  const z = C.gauss(g.z, nx, ny, 0.8); for (let i = 0; i < N; i++) if (z[i] !== z[i]) z[i] = 0
  const cv = new OffscreenCanvas(nx, ny).getContext('2d')!; cv.beginPath()
  for (const rg of geo.coordinates) rg.forEach((q: number[], i: number) => { const { fx, fy } = cellaDi(g, q[1], q[0]); i ? cv.lineTo(fx + 0.5, fy + 0.5) : cv.moveTo(fx + 0.5, fy + 0.5) }); cv.fill('evenodd')
  const dt = cv.getImageData(0, 0, nx, ny).data, fm = new Uint8Array(N); let fN = 0, fMax = -1e9, fMin = 1e9
  for (let k = 0; k < N; k++) if (dt[k * 4 + 3] > 127) { fm[k] = 1; fN++; fMax = Math.max(fMax, z[k]); fMin = Math.min(fMin, z[k]) }
  const fd = C.edt((k) => fm[k] === 1, nx, ny).d
  fase('Impluvi e bacini', 0.5)
  const id = analizzaIdrologia({ ...g, z }), rec = id.ricevente, acc = id.accumulo, ord = C.ordine(rec), slope = C.pendenza(z, nx, ny, res, 0)
  const sacc = new Float64Array(slope), up = new Int32Array(N).fill(-1), upa = new Float32Array(N), edge = new Uint8Array(N)
  for (let i = 0; i < ord.length; i++) { const k = ord[i], r = (k / nx) | 0, c = k % nx; if (r < 2 || c < 2 || r > ny - 3 || c > nx - 3) edge[k] = 1; const j = rec[k]; if (j >= 0) { sacc[j] += sacc[k]; if (edge[k]) edge[j] = 1; if (acc[k] > upa[j]) { upa[j] = acc[k]; up[j] = k } } }
  const walk = (i: number, n: number, nxt: Int32Array) => { while (n-- > 0 && nxt[i] >= 0) i = nxt[i]; return i }
  const hs: number[] = []; for (let h = 2; h <= p.hMax; h++) hs.push(h)
  const passo = 0.3, nS = Math.floor(p.lungMax / (res * passo)) + 2, prof = new Map<number, any>(), L = new Map<number, Map<number, number>>(hs.map((h) => [h, new Map()]))
  fase('Strette per lo sbarramento', 0.6)
  for (let i = 0; i < N; i++) {
    const cha = acc[i] * cA / 1e4
    if (cha < p.bacMinHa || cha > p.bacMaxKm2 * 100 || fd[i] * res > R || rec[i] < 0 || up[i] < 0) continue
    const r = (i / nx) | 0, c = i % nx, u = walk(i, 3, up), d = walk(i, 3, rec), vx = d % nx - u % nx, vy = ((d / nx) | 0) - ((u / nx) | 0), nv = Math.hypot(vx, vy); if (!nv) continue
    const px = -vy / nv, py = vx / nv, z0 = z[i], lati = [1, -1].map((s) => { const a = new Float64Array(nS); for (let q = 0; q < nS; q++) { const t = (q + 1) * passo * s, v = C.bil(z, nx, ny, r + py * t, c + px * t); a[q] = v === v ? v : -1e9 } return a })
    let ok = false
    for (const h of hs) { const cr = z0 + h + (h <= 6 ? 1 : 1.5); let t = 0; for (const a of lati) { const q = a.findIndex((v) => v >= cr); if (q < 0) { t = Infinity; break } t += (q + 1) * passo * res } if (t <= p.lungMax) { L.get(h)!.set(i, t); ok = true } }
    if (ok) prof.set(i, { z0, lati, px, py })
  }
  const ev: [number, number][] = []
  for (const h of hs) { const m = L.get(h)!; for (const [i, l] of m) { let a = i, b = i, ok = true; for (let q = 0; q < 2; q++) { a = a >= 0 ? rec[a] : -1; b = b >= 0 ? up[b] : -1; if ((a >= 0 && m.has(a) && m.get(a)! < l) || (b >= 0 && m.has(b) && m.get(b)! < l)) ok = false } if (ok) ev.push([h, i]) } }
  fase('Volumi e bilancio dell’acqua', 0.75)
  const W2 = 90, rain: number[] = p.pioggia, et: number[] = p.eto, rY = rain.reduce((a, b) => a + b, 0), found: any[] = [], memo = new Map<number, number[]>()
  const lab = new Int32Array(N); let giro = 0
  // La finestra attorno al lotto taglia i bacini grandi: il bacino vero si legge sulla griglia della ricerca.
  // Un sito su un fiume cartografato con bacino non misurabile, o oltre il massimo, non e' posto da diga in terra.
  const G: Griglia | null = base?.g || null, suFiume = new Uint8Array(G ? G.nx * G.ny : 0)
  if (G) for (const c of base.car.corsi) if (c.cls === 'river') tracciaLinea(c.pts, G.nx, G.ny, (k) => { suFiume[k] = 1 })
  const vero = (i: number) => {
    const loc = acc[i] * cA / 1e4; if (!G || !edge[i]) return { ha: loc, tr: !!edge[i], no: false }
    const [la, lo] = latlngDi(g, i % nx, (i / nx) | 0), { fx, fy } = cellaDi(G, la, lo), x = Math.round(fx), y = Math.round(fy); let m = loc, tr = false, fi = false
    for (let b = y - 2; b <= y + 2; b++) for (let a = x - 2; a <= x + 2; a++) { if (a < 0 || b < 0 || a >= G.nx || b >= G.ny) continue; const k = b * G.nx + a, h = base.idro.accumulo[k] * G.cell * G.cell / 1e4; if (h > m) m = h; if (base.tronco[k] && h >= loc * 0.8) tr = true }
    const R5 = Math.ceil(500 / G.cell); for (let b = Math.max(0, y - R5); b <= Math.min(G.ny - 1, y + R5); b++) for (let a = Math.max(0, x - R5); a <= Math.min(G.nx - 1, x + R5); a++) if (suFiume[b * G.nx + a]) fi = true
    return { ha: m, tr, no: m > p.bacMaxKm2 * 100 || (tr && fi) }
  }
  for (const [h, i] of ev) {
    const { z0, lati, px, py } = prof.get(i), r = (i / nx) | 0, c = i % nx, fsl = z0 + h, cr = fsl + (h <= 6 ? 1 : 1.5), bar = new Set<number>([i]); let fill = 0; const capi: [number, number][] = [], lungo: [number, number][] = []
    lati.forEach((a: Float64Array, s: number) => { const e = a.findIndex((v) => v >= cr), sg = s ? -1 : 1, b0 = h < 6 ? 3 : 4; for (let q = 0; q <= e; q++) { const hh = Math.max(0, cr - a[q]), t = (q + 1) * passo * sg; fill += (b0 * hh + 2.75 * hh * hh) * passo * res; const rr = Math.round(r + py * t), cc = Math.round(c + px * t); if (rr >= 0 && cc >= 0 && rr < ny && cc < nx) bar.add(rr * nx + cc) } const t = (e + 1) * passo * sg; capi.push([c + px * t, r + py * t])
      // asse per Total: prosegue sul versante fino al punto piu' alto entro 250 m, perche' li' la griglia e' un'altra e la spalla deve reggere
      let m = e; for (let q = e; q < Math.min(a.length, e + 250 / (passo * res)) && a[q] > z0 + 1; q++) if (a[q] > a[m]) m = q
      lungo.push([c + px * (m + 1) * passo * sg, r + py * (m + 1) * passo * sg]) })
    const bv = vero(i); if (bv.no) continue
    const su = walk(i, 2, up); if (su === i || bar.has(su) || z[su] >= fsl) continue
    // invaso: celle sotto il massimo invaso collegate a monte dell'asse
    giro++; const st = [su], cel: number[] = []; lab[su] = giro; let fuori = false, vol = 0, fl = 0
    while (st.length) { const k = st.pop()!; cel.push(k); vol += (fsl - z[k]) * cA; if (fm[k]) fl++; const rr = (k / nx) | 0, cc = k - rr * nx; if (Math.abs(rr - r) >= W2 || Math.abs(cc - c) >= W2 || rr < 1 || cc < 1 || rr > ny - 2 || cc > nx - 2) { fuori = true; break } for (const e of [k - 1, k + 1, k - nx, k + nx]) if (lab[e] !== giro && z[e] < fsl && !bar.has(e)) { lab[e] = giro; st.push(e) } }
    if (fuori || lab[walk(i, 2, rec)] === giro || vol < 2000) continue
    const area = cel.length * cA, cha = bv.ha, sl = sacc[i] / acc[i], cn = Math.round(C.cnSlope(p.cn2, sl / 100) * 10) / 10
    let q = memo.get(cn); if (!q) memo.set(cn, q = rain.map((x) => C.deflussoMese(x, cn)))
    const inf = q.map((x) => x * cha * 10), sim = C.invasoAnno(vol, area, inf, rain, et), net = Math.max(0, Math.max(...sim.store) - 0.1 * vol), ratio = net / Math.max(fill, 1)
    const grav = z0 - 2 >= fMax ? 2 : z0 - 2 > fMin ? 1 : 0, dist = fd[i] * res, flHa = fl * cA / 1e4
    found.push({ i, h, fsl, len: L.get(h)!.get(i), fill, vol, area, cha, cn, inf, inflow: inf.reduce((a, b) => a + b, 0), evap: sim.evap, spill: sim.spill, net, ratio, grav, dist, flHa, capi, lungo, cel, tr: bv.tr, score: ratio / (1 + 5 * flHa / Math.max(fN * cA / 1e4, 1)) * [1, 1.15, 1.35][grav] / (1 + dist / 4000) })
  }
  // «per volume» quando servono invasi grandi: a parita' di resa conta quanta acqua danno
  found.sort((a, b) => (p.perVolume ? b.net * Math.min(1, b.ratio / 5) - a.net * Math.min(1, a.ratio / 5) : b.score - a.score))
  const used = new Uint8Array(N), siti: any[] = []
  for (const d of found) {
    if (d.net < 3000 || d.ratio < 0.5 || d.cel.some((k: number) => used[k])) continue
    if (siti.some((s) => Math.hypot(s.r - ((d.i / nx) | 0), s.c - d.i % nx) * res < 250)) continue
    for (const k of d.cel) used[k] = 1
    const [la, lo] = latlngDi(g, d.i % nx, (d.i / nx) | 0)
    siti.push({ afflusso: d.inf, m2: d.area, r: (d.i / nx) | 0, c: d.i % nx, lat: la, lon: lo, h: d.h, len: d.len, fill: d.fill, vol: d.vol, ha: d.area / 1e4, km2: d.cha / 100, tr: d.tr, cn: d.cn, inflow: d.inflow, evap: d.evap, spill: d.spill, net: d.net, ratio: d.ratio, grav: d.grav, dist: d.dist, flHa: d.flHa, fsl: d.fsl,
      asse: d.capi.map(([x, y]: number[]) => llv(g, x + 0.5, y + 0.5)), asseL: d.lungo.map(([x, y]: number[]) => llv(g, x + 0.5, y + 0.5)), lago: C.contorni(d.cel, nx, 0.8, 1e9)[0].map(([x, y]) => llv(g, x, y)) })
    if (siti.length >= 6) break
  }
  post({ t: 'dighe', siti, cell: res, valutati: ev.length, pioggia: rY })
}

let coda = Promise.resolve()
W.onmessage = (e: MessageEvent) => {
  const m = e.data
  if (m.t === 'dati') return arrivati(m.d)   // fuori dalla coda: la ricerca li aspetta
  coda = coda.then(async () => { try { if (m.t === 'cerca') await cerca(m.b, m.p); else if (m.t === 'dighe') await dighe(m.geo, m.p) } catch (x: any) { post({ t: 'errore', op: m.t, msg: String(x?.message || x) }) } })
}
