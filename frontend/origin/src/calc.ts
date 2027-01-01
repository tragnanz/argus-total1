// Funzioni di calcolo riprese da Argus Total (backend/analysis: eto, dams, macroareas, layout, river, soilmap)
import type { Griglia } from '../../src/lib/drenaggio/griglia'
import { GQ } from './gq'
export const DX = [-1, 0, 1, -1, 1, -1, 0, 1], DY = [-1, -1, -1, 0, 0, 1, 1, 1]
export const MDAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** Distanza euclidea esatta (in celle) dalla sorgente piu' vicina, con l'indice della sorgente. */
export function edt(src: (k: number) => boolean, nx: number, ny: number) {
  const N = nx * ny, INF = 1e20
  const g = new Float32Array(N).fill(1e9), gi = new Int32Array(N).fill(-1)
  for (let c = 0; c < nx; c++) {
    let last = -1
    for (let r = 0; r < ny; r++) { const k = r * nx + c; if (src(k)) last = r; if (last >= 0) { g[k] = r - last; gi[k] = last * nx + c } }
    last = -1
    for (let r = ny - 1; r >= 0; r--) { const k = r * nx + c; if (src(k)) last = r; if (last >= 0 && last - r < g[k]) { g[k] = last - r; gi[k] = last * nx + c } }
  }
  const d = new Float32Array(N).fill(1e9), idx = new Int32Array(N).fill(-1)
  const v = new Int32Array(nx), z = new Float64Array(nx + 1)
  for (let r = 0; r < ny; r++) {
    const o = r * nx; let n = -1
    const f = (q: number) => g[o + q] * g[o + q]
    for (let q = 0; q < nx; q++) {
      if (gi[o + q] < 0) continue
      let s = -INF
      while (n >= 0) { const p = v[n]; s = (f(q) + q * q - f(p) - p * p) / (2 * q - 2 * p); if (s <= z[n]) n--; else break }
      if (n < 0) s = -INF
      n++; v[n] = q; z[n] = s; z[n + 1] = INF
    }
    if (n < 0) continue
    let k = 0
    for (let q = 0; q < nx; q++) { while (k < n && z[k + 1] < q) k++; const p = v[k]; d[o + q] = Math.sqrt((q - p) * (q - p) + f(p)); idx[o + q] = gi[o + p] }
  }
  return { d, idx }
}

export function gauss(z: ArrayLike<number>, nx: number, ny: number, sig: number) {
  const R = Math.max(1, Math.ceil(sig * 4)), w = new Float64Array(2 * R + 1); let s = 0
  for (let i = -R; i <= R; i++) { w[i + R] = Math.exp(-i * i / 2 / sig / sig); s += w[i + R] }
  for (let i = 0; i < w.length; i++) w[i] /= s
  const t = new Float32Array(nx * ny), o = new Float32Array(nx * ny)
  const pass = (a: ArrayLike<number>, b: Float32Array, hor: boolean) => {
    for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) {
      let n = 0, q = 0
      for (let i = -R; i <= R; i++) {
        const k = hor ? r * nx + Math.min(nx - 1, Math.max(0, c + i)) : Math.min(ny - 1, Math.max(0, r + i)) * nx + c
        const x = a[k]; if (x === x) { n += x * w[i + R]; q += w[i + R] }
      }
      b[r * nx + c] = q > 0 ? n / q : NaN
    }
  }
  pass(z, t, true); pass(t, o, false)
  return o
}
/** layout.dem_slope: pendenza % dopo levigatura del DEM su smoothM metri */
export function pendenza(z: Float32Array, nx: number, ny: number, res: number, smoothM = 100) {
  const s = gauss(z, nx, ny, Math.max(0.5, smoothM / res / 2)), o = new Float32Array(nx * ny)
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) {
    const a = Math.max(0, c - 1), b = Math.min(nx - 1, c + 1), u = Math.max(0, r - 1), d = Math.min(ny - 1, r + 1)
    o[r * nx + c] = Math.hypot((s[r * nx + b] - s[r * nx + a]) / (b - a) / res, (s[d * nx + c] - s[u * nx + c]) / (d - u) / res) * 100
  }
  return o
}
/** Ordine da monte a valle sulla rete D8. */
export function ordine(rcv: Int32Array) {
  const N = rcv.length, ing = new Int32Array(N), q = new Int32Array(N); let a = 0, b = 0
  for (let k = 0; k < N; k++) if (rcv[k] >= 0) ing[rcv[k]]++
  for (let k = 0; k < N; k++) if (!ing[k]) q[b++] = k
  while (a < b) { const n = rcv[q[a++]]; if (n >= 0 && --ing[n] === 0) q[b++] = n }
  return q
}
export function etichette(m: Uint8Array, nx: number, ny: number, otto = false) {
  const N = nx * ny, L = new Int32Array(N), st = new Int32Array(N), comp: number[][] = []
  for (let k0 = 0; k0 < N; k0++) {
    if (!m[k0] || L[k0]) continue
    const id = comp.length + 1, cs: number[] = []; let t = 0
    st[t++] = k0; L[k0] = id
    while (t) {
      const k = st[--t]; cs.push(k)
      const r = (k / nx) | 0, c = k - r * nx
      for (let d = 0; d < 8; d++) {
        if (!otto && DX[d] && DY[d]) continue
        const rr = r + DY[d], cc = c + DX[d]
        if (rr < 0 || cc < 0 || rr >= ny || cc >= nx) continue
        const n = rr * nx + cc
        if (m[n] && !L[n]) { L[n] = id; st[t++] = n }
      }
    }
    comp.push(cs)
  }
  return { L, comp }
}

// ---------- contorni (macroareas: shapes + RDP sull'anello)
type P = [number, number]
export function contorni(cells: ArrayLike<number>, nx: number, tol: number, minHole = 12): P[][] {
  const S = new Set<number>(); for (let i = 0; i < cells.length; i++) S.add(cells[i])
  const W = nx + 2, out = new Map<number, number[]>()   // vertice → direzioni uscenti (0 E, 1 S, 2 O, 3 N)
  const add = (x: number, y: number, d: number) => { const k = y * W + x; const a = out.get(k); a ? a.push(d) : out.set(k, [d]) }
  for (let i = 0; i < cells.length; i++) {
    const k = cells[i], r = (k / nx) | 0, c = k - r * nx
    if (r === 0 || !S.has(k - nx)) add(c, r, 0)
    if (c === nx - 1 || !S.has(k + 1)) add(c + 1, r, 1)
    if (!S.has(k + nx)) add(c + 1, r + 1, 2)
    if (c === 0 || !S.has(k - 1)) add(c, r + 1, 3)
  }
  const MX = [1, 0, -1, 0], MY = [0, 1, 0, -1], rings: { p: P[]; a: number }[] = []
  for (const k0 of [...out.keys()]) {
    while (out.get(k0)?.length) {
      let k = k0, d = out.get(k0)!.pop()!; const p: P[] = []
      for (;;) {
        const y = (k / W) | 0, x = k - y * W; p.push([x, y])
        k = (y + MY[d]) * W + x + MX[d]
        if (k === k0) break
        const o = out.get(k); if (!o || !o.length) break
        let j = 0
        if (o.length > 1) { const j2 = o.indexOf((d + 1) % 4); if (j2 >= 0) j = j2 }   // sulla cella diagonale si resta sulla stessa cella
        d = o.splice(j, 1)[0]
      }
      let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1] }
      rings.push({ p, a: a / 2 })
    }
  }
  rings.sort((a, b) => b.a - a.a)
  const keep = rings.filter((r, i) => i === 0 || (r.a < 0 && -r.a >= minHole))
  return keep.map((r) => { const s = anello(r.p, tol); return [...s, s[0]] })
}
function rdp(p: P[], eps: number): P[] {
  const keep = new Uint8Array(p.length); keep[0] = keep[p.length - 1] = 1
  const st: [number, number][] = [[0, p.length - 1]]
  while (st.length) {
    const [a, b] = st.pop()!; const dx = p[b][0] - p[a][0], dy = p[b][1] - p[a][1], s = Math.hypot(dx, dy) || 1e-9
    let m = 0, j = -1
    for (let i = a + 1; i < b; i++) { const d = Math.abs(dy * (p[i][0] - p[a][0]) - dx * (p[i][1] - p[a][1])) / s; if (d > m) { m = d; j = i } }
    if (m > eps) { keep[j] = 1; st.push([a, j], [j, b]) }
  }
  return p.filter((_, i) => keep[i])
}
function anello(p: P[], eps: number): P[] {
  if (p.length < 6) return p
  let f = 0, m = 0; p.forEach((q, i) => { const d = (q[0] - p[0][0]) ** 2 + (q[1] - p[0][1]) ** 2; if (d > m) { m = d; f = i } })
  const o = [...rdp(p.slice(0, f + 1), eps).slice(0, -1), ...rdp([...p.slice(f), p[0]], eps).slice(0, -1)]
  return o.length >= 3 ? o : p
}

// ---------- clima: ET0 FAO-56 (eto.py)
const e0 = (t: number) => 0.6108 * Math.exp(17.27 * t / (t + 237.3))
const DOY = [15, 46, 74, 105, 135, 166, 196, 227, 258, 288, 319, 349]
export interface Clima { tmax: number[]; tmin: number[]; rh: number[]; wind: number[]; rs: number[]; rain: number[] }
export function eto(c: Clima, elev: number, lat: number) {
  const out: number[] = []
  for (let i = 0; i < 12; i++) {
    const tM = c.tmax[i], tm = c.tmin[i], t = (tM + tm) / 2, D = 4098 * e0(t) / (t + 237.3) ** 2
    const g = 0.000665 * 101.3 * ((293 - 0.0065 * elev) / 293) ** 5.26, es = (e0(tM) + e0(tm)) / 2, ea = Math.max(0, Math.min(es, es * c.rh[i] / 100))
    const phi = lat * Math.PI / 180, dr = 1 + 0.033 * Math.cos(2 * Math.PI * DOY[i] / 365), dec = 0.409 * Math.sin(2 * Math.PI * DOY[i] / 365 - 1.39)
    const ws = Math.acos(Math.max(-1, Math.min(1, -Math.tan(phi) * Math.tan(dec))))
    const ra = (1440 / Math.PI) * 0.082 * dr * (ws * Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.sin(ws))
    const rso = (0.75 + 2e-5 * elev) * ra, rs = rso > 0 ? Math.min(c.rs[i], rso) : c.rs[i], ratio = rso <= 0 ? 0 : Math.max(0.3, Math.min(1, rs / rso))
    const rn = 0.77 * rs - 4.903e-9 * (((tM + 273.16) ** 4 + (tm + 273.16) ** 4) / 2) * (0.34 - 0.14 * Math.sqrt(ea)) * (1.35 * ratio - 0.35)
    const u = Math.max(0.5, c.wind[i])
    out.push(Math.max(0, (0.408 * D * rn + g * 900 / (t + 273) * u * (es - ea)) / (D + g * (1 + 0.34 * u))) * MDAYS[i])
  }
  return out
}
/** Fabbisogno lordo mensile (mm): (ET0·Kc − 0,75·pioggia) / efficienza — dams.service_need */
export const fabbisogno = (e: number[], rain: number[], kc: number, eff: number) => e.map((x, i) => Math.max(0, x * kc - 0.75 * rain[i]) / Math.max(0.3, eff))

// ---------- deflusso e invaso (dams.py)
export const cnSlope = (cn2: number, s: number) => { const cn3 = cn2 * Math.exp(0.00673 * (100 - cn2)); return Math.min(98, Math.max(30, (cn3 - cn2) / 3 * (1 - 2 * Math.exp(-13.86 * s)) + cn2)) }
export function deflussoMese(rain: number, cn: number) {
  if (rain <= 0.5) return 0
  const d = 10 + rain / 25, S = 25400 / cn - 254, ia = 0.2 * S; let q = 0
  for (const g of GQ) { const P = d * g; if (P > ia) q += (P - ia) ** 2 / Math.max(P - ia + S, 1e-9) }
  return rain / d * q / GQ.length
}
/** simulate_reservoir di Total: tre anni da vuoto, si tiene il terzo; col prelievo irriguo mese per mese e il 10% di volume morto */
export function invasoAnno(vmax: number, amax: number, inflow: number[], rain: number[], et: number[], draw: number[] | null = null, dead = 0.1) {
  let V = 0, sp = 0, ev = 0, st: number[] = [], manca: number[] = []
  for (let y = 0; y < 3; y++) {
    sp = ev = 0; st = []; manca = []
    for (let m = 0; m < 12; m++) {
      const A = V > 0 ? amax * (V / vmax) ** (2 / 3) : 0
      V += inflow[m] + A * (rain[m] - et[m] * 1.05) / 1000; ev += A * et[m] * 1.05 / 1000
      V = Math.max(0, V); if (V > vmax) { sp += V - vmax; V = vmax }
      const vuole = draw?.[m] ?? 0, w = Math.min(vuole, Math.max(0, V - dead * vmax)); V -= w; manca.push(vuole - w)
      st.push(V)
    }
  }
  return { store: st, spill: sp, evap: ev, manca }
}

/** Bilineare su un campo della griglia, NaN fuori */
export function bil(z: ArrayLike<number>, nx: number, ny: number, r: number, c: number) {
  if (r < 0 || c < 0 || r > ny - 1 || c > nx - 1) return NaN
  const r0 = Math.min(ny - 2, r | 0), c0 = Math.min(nx - 2, c | 0), a = r - r0, b = c - c0, k = r0 * nx + c0
  return (z[k] * (1 - b) + z[k + 1] * b) * (1 - a) + (z[k + nx] * (1 - b) + z[k + nx + 1] * b) * a
}
export type { Griglia }
