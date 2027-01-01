// Da un gruppo di punti rilevati in campo a un contorno o a una linea (coordinate lon/lat).
export type P2 = number[];
export type PtOrder = "auto" | "time" | "hull";
const local = (pts: P2[]) => { const k = Math.cos((pts.reduce((a, p) => a + p[1], 0) / pts.length) * Math.PI / 180); return pts.map((p) => [p[0] * k * 111320, p[1] * 110540]); };
const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cross = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const meet = (a: P2, b: P2, c: P2, d: P2) => cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
/** Il contorno chiuso non si incrocia. */
export function isSimple(ring: P2[]): boolean {
  const q = local(ring), n = q.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) if (!(i === 0 && j === n - 1) && meet(q[i], q[i + 1], q[j], q[(j + 1) % n])) return false;
  return true;
}
const len = (q: P2[], o: number[], closed: boolean) => o.reduce((a, x, i) => a + (i ? dist(q[o[i - 1]], q[x]) : closed ? dist(q[o[o.length - 1]], q[x]) : 0), 0);
// percorso più corto: dal punto più vicino, poi si sciolgono gli incroci (2-opt)
function shortest(q: P2[], closed: boolean): number[] {
  const n = q.length; let best: number[] = [], bl = Infinity;
  const starts = closed || n > 60 ? [0] : q.map((_, i) => i);
  for (const s of starts) {
    const left = new Set(q.map((_, i) => i)), o = [s]; left.delete(s);
    while (left.size) { const c = q[o[o.length - 1]]; let m = -1, md = Infinity; for (const i of left) { const d = dist(c, q[i]); if (d < md) { md = d; m = i; } } o.push(m); left.delete(m); }
    for (let pass = 0, up = true; up && pass < 60; pass++) { up = false;
      for (let i = closed ? 1 : 0; i < n - 1; i++) for (let j = i + 1; j < n; j++) {
        const a = i ? q[o[i - 1]] : null, d = j < n - 1 ? q[o[j + 1]] : closed ? q[o[0]] : null, b = q[o[i]], c = q[o[j]];
        if ((a ? dist(a, c) - dist(a, b) : 0) + (d ? dist(b, d) - dist(c, d) : 0) < -1e-6) { o.splice(i, j - i + 1, ...o.slice(i, j + 1).reverse()); up = true; }
      } }
    const l = len(q, o, closed); if (l < bl) { bl = l; best = o; }
  }
  return best;
}
function hull(q: P2[]): number[] {
  const s = q.map((_, i) => i).sort((a, b) => q[a][0] - q[b][0] || q[a][1] - q[b][1]);
  const half = (l: number[]) => { const h: number[] = []; for (const i of l) { while (h.length > 1 && cross(q[h[h.length - 2]], q[h[h.length - 1]], q[i]) <= 0) h.pop(); h.push(i); } h.pop(); return h; };
  return [...half(s), ...half([...s].reverse())];
}
/** Punti in ordine di rilievo → vertici del contorno (closed) o della linea. Automatico: l'ordine di rilievo se dà una forma sensata, altrimenti il giro più corto. */
export function orderPoints(pts: P2[], mode: PtOrder, closed: boolean): P2[] {
  const u = pts.filter((p, i) => pts.findIndex((x) => x[0] === p[0] && x[1] === p[1]) === i); if (u.length < 3) return u;
  const q = local(u), by = (o: number[]) => o.map((i) => u[i]);
  if (mode === "hull" && closed) return by(hull(q));
  if (mode === "time") return u;
  if (closed) return isSimple(u) ? u : by(shortest(q, true));
  const s = shortest(q, false); return len(q, u.map((_, i) => i), false) > 1.3 * len(q, s, false) ? by(s) : u;
}
export function circleAround(p: P2, r: number, n = 48): P2[] {
  const kx = 111320 * Math.cos((p[1] * Math.PI) / 180);
  return Array.from({ length: n }, (_, i) => { const a = (2 * Math.PI * i) / n; return [+(p[0] + (r * Math.cos(a)) / kx).toFixed(7), +(p[1] + (r * Math.sin(a)) / 110540).toFixed(7)]; });
}
export const lineM = (l: P2[]) => { const q = local(l); return q.reduce((a, p, i) => a + (i ? dist(q[i - 1], p) : 0), 0); };
