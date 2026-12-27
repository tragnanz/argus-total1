// Divisione di un campo (poligono semplice [lng, lat]) in sottocampi: taglio con una linea retta
// e divisione in parti di uguale superficie (righe × colonne lungo il lato lungo del campo).
// Calcoli in metri su una proiezione locale equirettangolare (errore trascurabile a scala di campo).
import { frameOf } from "./systems";

export type LL = [number, number];
type P = [number, number];

function proj(ring: LL[]) {
  const pts = openRing(ring);
  const lat0 = pts.reduce((a, p) => a + p[1], 0) / pts.length, lng0 = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110540;
  return { to: (p: LL): P => [(p[0] - lng0) * kx, (p[1] - lat0) * ky], from: (q: P): LL => [q[0] / kx + lng0, q[1] / ky + lat0] };
}
export function openRing(ring: LL[]): LL[] {
  const n = ring.length;
  return n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1] ? ring.slice(0, n - 1) : ring.slice();
}
const close = (r: LL[]): LL[] => (r.length ? [...r, r[0]] : r);
function areaP(pts: P[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(a) / 2;
}
export function ringAreaM2(ring: LL[]): number { const pr = proj(ring); return areaP(openRing(ring).map(pr.to)); }
export function ringCentroid(ring: LL[]): LL {
  const pr = proj(ring), pts = openRing(ring).map(pr.to);
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length], c = p[0] * q[1] - q[0] * p[1];
    a += c; cx += (p[0] + q[0]) * c; cy += (p[1] + q[1]) * c;
  }
  if (Math.abs(a) < 1e-9) return openRing(ring)[0];
  return pr.from([cx / (3 * a), cy / (3 * a)]);
}
export function pointInRing(pt: LL, ring: LL[]): boolean {
  const r = openRing(ring); let ins = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}

// Taglia il poligono con la retta per A e B (in coordinate locali). Con «segment» tiene solo le corde
// interne al tratto A–B (il taglio disegnato non deve tagliare altre parti di un campo concavo).
function splitP(pts: P[], A: P, B: P, segment: boolean): P[][] {
  const L = Math.hypot(B[0] - A[0], B[1] - A[1]); if (L < 1e-6) return [pts];
  const d: P = [(B[0] - A[0]) / L, (B[1] - A[1]) / L], nrm: P = [-d[1], d[0]];
  const side = (p: P) => { const s = (p[0] - A[0]) * nrm[0] + (p[1] - A[1]) * nrm[1]; return Math.abs(s) < 1e-7 ? 1e-7 : s; };
  type Node = { p: P; x: boolean; u: number };
  const nodes: Node[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length], sp = side(p), sq = side(q);
    nodes.push({ p, x: false, u: 0 });
    if ((sp < 0) !== (sq < 0)) {
      const t = sp / (sp - sq), x: P = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      nodes.push({ p: x, x: true, u: (x[0] - A[0]) * d[0] + (x[1] - A[1]) * d[1] });
    }
  }
  const xi = nodes.map((n, i) => (n.x ? i : -1)).filter((i) => i >= 0).sort((a, b) => nodes[a].u - nodes[b].u);
  const partner = new Map<number, number>();
  for (let k = 0; k + 1 < xi.length; k += 2) {
    const a = xi[k], b = xi[k + 1], mid = (nodes[a].u + nodes[b].u) / 2;
    if (segment && (mid < -1 || mid > L + 1)) continue;
    partner.set(a, b); partner.set(b, a);
  }
  if (!partner.size) return [pts];
  const N = nodes.length, used = new Array(N).fill(false), out: P[][] = [];
  for (let s = 0; s < N; s++) {
    if (used[s] || partner.has(s)) continue;
    const piece: P[] = []; let cur = s, jumped = false, guard = 0;
    do {
      piece.push(nodes[cur].p); if (!partner.has(cur)) used[cur] = true;
      if (partner.has(cur) && !jumped) { cur = partner.get(cur)!; jumped = true; continue; }
      cur = (cur + 1) % N; jumped = false;
    } while (cur !== s && ++guard < 4 * N);
    if (piece.length >= 3 && areaP(piece) > 1) out.push(piece);
  }
  return out.length ? out : [pts];
}

// Taglio con la linea disegnata (dal primo all'ultimo punto): restituisce gli anelli chiusi dei pezzi.
export function splitByLine(ring: LL[], line: LL[]): LL[][] {
  if (line.length < 2) return [ring];
  const pr = proj(ring);
  const pieces = splitP(openRing(ring).map(pr.to), pr.to(line[0]), pr.to(line[line.length - 1]), true);
  return pieces.map((pc) => close(pc.map(pr.from)));
}

// Superficie della parte con coordinata v < c lungo la direzione dir (Sutherland–Hodgman su un semipiano).
function areaBelow(pts: P[], dir: P, c: number): number {
  const v = (p: P) => p[0] * dir[0] + p[1] * dir[1] - c;
  const out: P[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length], vp = v(p), vq = v(q);
    if (vp <= 0) out.push(p);
    if ((vp < 0) !== (vq < 0) && vp !== vq) { const t = vp / (vp - vq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out.length >= 3 ? areaP(out) : 0;
}
function equalCuts(pts: P[], dir: P, n: number): number[] {
  const vs = pts.map((p) => p[0] * dir[0] + p[1] * dir[1]);
  const lo0 = Math.min(...vs), hi0 = Math.max(...vs), tot = areaP(pts), cuts: number[] = [];
  for (let k = 1; k < n; k++) {
    let lo = lo0, hi = hi0;
    for (let it = 0; it < 50; it++) { const m = (lo + hi) / 2; if (areaBelow(pts, dir, m) < (tot * k) / n) lo = m; else hi = m; }
    cuts.push((lo + hi) / 2);
  }
  return cuts;
}

// Divide in «along» parti lungo il lato lungo e «across» parti di traverso, di uguale superficie.
// Restituisce gli anelli chiusi, ordinati lungo il lato lungo e poi di traverso, e una funzione che taglia
// un altro anello (un'area esclusa) con gli stessi tagli, per assegnarne i pezzi ai sottocampi giusti.
export function splitEqualPlan(ring: LL[], along: number, across: number): { pieces: LL[][]; cutOther: (r: LL[]) => LL[][] } {
  const pr = proj(ring), pts = openRing(ring).map(pr.to);
  const az = (frameOf(ring as [number, number][], null).az * Math.PI) / 180;
  const dA: P = [Math.sin(az), Math.cos(az)], dX: P = [Math.cos(az), -Math.sin(az)];   // lato lungo, traverso
  const big = 1e6;
  const cutWith = (polys: P[][], dir: P, cs: number[]) => {
    let cur = polys;
    for (const c of cs) {
      const A: P = [dir[0] * c - dir[1] * big, dir[1] * c + dir[0] * big], B: P = [dir[0] * c + dir[1] * big, dir[1] * c - dir[0] * big];
      cur = cur.flatMap((pc) => splitP(pc, A, B, false));
    }
    return cur;
  };
  const cen = (pc: P[]) => pc.reduce((a, p) => [a[0] + p[0] / pc.length, a[1] + p[1] / pc.length] as P, [0, 0] as P);
  const vA = (p: P) => p[0] * dA[0] + p[1] * dA[1];
  const cA = along > 1 ? equalCuts(pts, dA, along) : [];
  const strips = cutWith([pts], dA, cA);
  // tagli di traverso propri di ogni striscia, indicizzati per posizione lungo il lato lungo
  const band = (p: P) => { const v = vA(p); let i = 0; while (i < cA.length && v > cA[i]) i++; return i; };
  const cX = new Map<number, number[]>();
  let pieces: P[][] = [];
  for (const st of strips) {
    const cs = across > 1 ? equalCuts(st, dX, across) : [];
    const b = band(cen(st)); if (!cX.has(b)) cX.set(b, cs);
    pieces.push(...cutWith([st], dX, cs));
  }
  const key = (pc: P[]) => { const c = cen(pc); return [vA(c), c[0] * dX[0] + c[1] * dX[1]]; };
  const tol = Math.sqrt(areaP(pts)) / Math.max(2, along) / 4;
  pieces.sort((a, b) => { const ka = key(a), kb = key(b); return Math.abs(ka[0] - kb[0]) > tol ? ka[0] - kb[0] : ka[1] - kb[1]; });
  const cutOther = (r: LL[]): LL[][] => {
    const o = cutWith([openRing(r).map(pr.to)], dA, cA);
    return o.flatMap((pc) => cutWith([pc], dX, cX.get(band(cen(pc))) ?? [])).map((pc) => close(pc.map(pr.from)));
  };
  return { pieces: pieces.map((pc) => close(pc.map(pr.from))), cutOther };
}
export function splitEqual(ring: LL[], along: number, across: number): LL[][] { return splitEqualPlan(ring, along, across).pieces; }
