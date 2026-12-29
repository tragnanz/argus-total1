// «Modella»: vasca arginata su un'area disegnata. Dal terreno (griglia con distanza dal bordo) e dai dati
// della vasca calcola acqua invasata, scavo, riporto degli argini (faccia interna ed esterna) e il bilancio
// fra scavo e riporto. Tutto nel browser: i numeri cambiano subito muovendo profondità, argini e scarpe.
import type { ModelGround, DamModelParams, DamModelShape } from "./api";

export const BANK = 1.15;   // m³ in banco per m³ compattato

export type PondResult = {
  zBottom: number; wl: number; crest: number;
  water: number; wetM2: number; cut: number; fillIn: number; fillOut: number; fill: number;
  footOut: number; embMax: number; embMean: number; embLen: number; balance: number;   // balance > 0: terra in avanzo
};

export function pond(G: ModelGround, P: DamModelParams, zBottom: number): PondResult {
  const wl = zBottom + P.hw, crest = wl + P.fb;
  const cell = G.cell_m2;
  let water = 0, wet = 0, cut = 0, fillIn = 0;
  for (let i = 0; i < G.z.length; i++) {
    const zg = G.z[i];
    let zb = crest - G.dist[i] / P.sin;               // faccia interna dell'argine, dal coronamento al fondo
    const slope = zb > zBottom;
    if (!slope) zb = zBottom;
    let bot: number;
    if (zg > zb) { cut += (zg - zb) * cell; bot = zb; }
    else if (slope) { fillIn += (zb - zg) * cell; bot = zb; }   // faccia interna in rilevato
    else bot = zg;                                              // fondo naturale più basso: si lascia
    if (wl > bot) { water += (wl - bot) * cell; wet += cell; }
  }
  let fillOut = 0, foot = 0, hMax = 0, hSum = 0, len = 0;
  for (const zp of G.perim_z) {
    const hh = crest - zp;
    if (hh <= 0) continue;
    fillOut += (P.b * hh + (P.sout * hh * hh) / 2) * G.perim_ds;  // coronamento fuori dal bordo + scarpa esterna
    foot += (P.b + P.sout * hh) * G.perim_ds;
    hMax = Math.max(hMax, hh); hSum += hh * G.perim_ds; len += G.perim_ds;
  }
  const fill = fillIn + fillOut;
  return { zBottom, wl, crest, water, wetM2: wet, cut, fillIn, fillOut, fill, footOut: foot, embMax: hMax, embMean: len ? hSum / len : 0, embLen: len, balance: cut - fill * BANK };
}

// fondo della vasca: in pareggio (lo scavo dà la terra degli argini) o a una profondità scelta sotto il punto più basso
export function solve(G: ModelGround, P: DamModelParams): PondResult {
  if (P.mode === "cut") return pond(G, P, G.z_min - Math.max(0, P.cut));
  let lo = G.z_min - 20, hi = G.z_max + 2;
  for (let k = 0; k < 28; k++) {
    const mid = (lo + hi) / 2;
    if (pond(G, P, mid).balance > 0) lo = mid; else hi = mid;
  }
  return pond(G, P, (lo + hi) / 2);
}

// rettangolo: centro [lon, lat], lunghezza e larghezza (m), rotazione (gradi dal nord, in senso orario, del lato lungo)
export function rectRing(c: number[], L: number, W: number, rot: number): number[][] {
  const k = (rot * Math.PI) / 180, mx = 111_320 * Math.cos((c[1] * Math.PI) / 180), my = 110_574;
  const ux = Math.sin(k), uy = Math.cos(k), vx = Math.cos(k), vy = -Math.sin(k);   // u lungo, v largo
  const pts = [[-L / 2, -W / 2], [L / 2, -W / 2], [L / 2, W / 2], [-L / 2, W / 2]].map(([a, b]) => [c[0] + (a * ux + b * vx) / mx, c[1] + (a * uy + b * vy) / my]);
  return [...pts, pts[0]];
}
export function shapeRing(s: DamModelShape): number[][] { return s.kind === "rect" ? rectRing(s.c, s.L, s.W, s.rot) : s.ring; }
// asse tracciato (due punti) → rettangolo con quell'asse lungo
export function rectFromAxis(a: number[], b: number[], W?: number): DamModelShape {
  const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const mx = 111_320 * Math.cos((c[1] * Math.PI) / 180), my = 110_574;
  const dx = (b[0] - a[0]) * mx, dy = (b[1] - a[1]) * my;
  const L = Math.max(20, Math.hypot(dx, dy));
  const rot = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 180;
  return { kind: "rect", c, L: Math.round(L), W: Math.round(W ?? Math.max(20, L / 2)), rot: Math.round(rot) };
}
