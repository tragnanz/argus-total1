// Portate GEOGLOWS v2 — analysis/geoglows.py di Argus Total: indice dei tratti con bacino ≥ 1.000 km² e serie mensili pubbliche su AWS
// @ts-ignore
import Blosc from 'numcodecs/blosc'
const ZARR = 'https://geoglows-v2.s3-us-west-2.amazonaws.com/retrospective/monthly-timeseries.zarr/Q/0.'
let ix: Promise<any> | null = null
async function indice() {
  const el = document.getElementById('idx'); let u: Uint8Array<ArrayBuffer>   // file unico: indice incorporato; pagina di Total: file accanto
  if (el) { const s = atob(el.textContent!.trim()); u = new Uint8Array(s.length); for (let i = 0; i < u.length; i++) u[i] = s.charCodeAt(i) }
  else { const r = await fetch('/origin/idx.bin'); if (!r.ok) throw new Error('HTTP ' + r.status); u = new Uint8Array(await r.arrayBuffer()) }
  const b = new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()), [nt, np, nr] = new Int32Array(b.buffer, 0, 3)
  let o = 12; const i32 = (n: number) => { const a = new Int32Array(n), v = new Uint8Array(a.buffer); for (let p = 0; p < 4; p++) for (let i = 0; i < n; i++) v[i * 4 + p] = b[o + p * n + i]; o += 4 * n; return a }, u8 = (n: number) => b.subarray(o, o += n)
  const tiles = i32(nt), ts = i32(nt), la = u8(np), lo = u8(np), pr = i32(np), col = i32(nr), area = i32(nr)
  for (let i = 1; i < np; i++) pr[i] += pr[i - 1]; for (let i = 1; i < nr; i++) col[i] += col[i - 1]
  const pos = new Map<number, [number, number]>(); for (let i = 0; i < nt; i++) pos.set(tiles[i], [ts[i], i + 1 < nt ? ts[i + 1] : np])
  return { la, lo, pr, col, area, pos }
}
/** Il tratto col bacino piu' grande (fino a amax) entro km dal punto; null se il fiume non e' nell'indice */
async function tratto(lat: number, lon: number, km = 3, amax = 1e9) {
  const X = await (ix ||= indice().catch((e) => { ix = null; throw e })), kx = 111.32 * Math.cos(lat * Math.PI / 180), dl = km / 110.57, dn = km / kx; let b = -1, a = 0
  for (let i = Math.floor(lat - dl); i <= Math.floor(lat + dl); i++) for (let j = Math.floor(lon - dn); j <= Math.floor(lon + dn); j++) {
    const jj = ((j + 180) % 360 + 360) % 360, t = X.pos.get((i + 90) * 360 + jj); if (!t) continue
    for (let k = t[0]; k < t[1]; k++) if (Math.hypot((i + X.la[k] * 0.004 + 0.002 - lat) * 110.57, (j + X.lo[k] * 0.004 + 0.002 - lon) * kx) <= km && X.area[X.pr[k]] > a && X.area[X.pr[k]] <= amax) { a = X.area[X.pr[k]]; b = X.pr[k] }
  }
  return b < 0 ? null : { col: X.col[b] as number, km2: 10 ** (a / 1000) }
}
const ch = new Map<number, Promise<Float32Array>>()
function blocco(c: number) {
  if (!ch.has(c)) { if (ch.size > 60) ch.delete(ch.keys().next().value!); const p = (async () => { for (let i = 0; ; i++) { try { const r = await fetch(ZARR + c, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw 0; const d: Uint8Array = await new Blosc().decode(new Uint8Array(await r.arrayBuffer())); return new Float32Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)) } catch (e) { if (i > 1) throw e } } })(); p.catch(() => ch.delete(c)); ch.set(c, p) }
  return ch.get(c)!
}
/** `corso`: punti lungo lo stesso fiume. Un affluente vicino alla foce non deve prendere la portata del fiume grande:
 *  si accetta al massimo il doppio del bacino mediano visto lungo il suo corso. */
export async function geoglows(lat: number, lon: number, corso: [number, number][]) {
  let lim = 1e9
  if (corso.length > 2) {
    const a: number[] = []; for (const q of corso) { const t = await tratto(q[0], q[1], 2.5); a.push(t ? t.km2 : 0) }
    a.sort((p, q) => p - q); const m = a[a.length >> 1]; if (!m) return null; lim = Math.log10(m * 2) * 1000
  }
  const t = await tratto(lat, lon, 3, lim); if (!t) return null
  const a = await blocco(Math.floor(t.col / 250)), j = t.col % 250, q80: number[] = []; let s = 0
  for (let m = 0; m < 12; m++) { const v: number[] = []; for (let y = 54; y < 84; y++) { const q = a[(y * 12 + m) * 250 + j]; if (q >= 0) v.push(q) } v.sort((p, q) => p - q); s += v.reduce((p, c) => p + c, 0) / v.length / 12; const h = (v.length - 1) * 0.2, i = Math.floor(h); q80.push(v[i] + (v[i + 1] - v[i]) * (h - i)) }
  return { media: s, q80, min: Math.min(...q80), km2: t.km2, mod: 'GEOGLOWS' }
}
