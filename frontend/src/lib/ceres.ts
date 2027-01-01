// Progetti di Ceres sul telefono: legge un file .ceres o un link condiviso e ne tiene SOLO il disegno (campi, macchine,
// tubazioni, attrezzature, drenaggio, note). Prezzi, computo e dati del preventivo non vengono salvati.
// La geometria delle macchine è la stessa di Ceres (sfera 6378137 m, piano locale attorno alla macchina).
import polygonClipping from "polygon-clipping";

export type CLL = [number, number];   // [lat, lng]
export type CeresItem = { k: string; g: "poly" | "line" | "pt"; ll: CLL[]; p: Record<string, string | number> };
export type CeresDoc = { name: string; client: string; ref: string; fields: CLL[][]; items: CeresItem[]; notes: { lat: number; lng: number; text: string; color?: string }[] };

type Raw = Record<string, unknown>;
type XY = [number, number];
const R = 6378137, rad = (d: number) => (d * Math.PI) / 180;
const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(+v) ? +v : d);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const pt = (v: unknown): CLL | null => (Array.isArray(v) && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Math.abs(v[0]) <= 90 && Math.abs(v[1]) <= 180 ? [v[0], v[1]] : null);
const pts = (v: unknown): CLL[] => arr(v).map(pt).filter((x): x is CLL => !!x);
const local = (lat0: number, lng0: number) => { const k = Math.cos(rad(lat0)); return { m: (q: CLL): XY => [rad(q[1] - lng0) * R * k, rad(q[0] - lat0) * R], ll: (q: XY): CLL => [lat0 + (q[1] / R) * 180 / Math.PI, lng0 + (q[0] / (R * k)) * 180 / Math.PI] }; };
const dest = (q: CLL, d: number, br: number): CLL => { const k = Math.cos(rad(q[0])), b = rad(br); return [(rad(q[0]) * R + d * Math.cos(b)) / R * 180 / Math.PI, (rad(q[1]) * R * k + d * Math.sin(b)) / (R * k) * 180 / Math.PI]; };

const TYPES = ["circle", "linear", "hippo", "spray", "reel", "drip"] as const;
export const CODES: Record<string, string> = { circle: "CP", linear: "L", hippo: "IP", spray: "AP", reel: "RT", drip: "G" };
type Mach = { type: string; lat: number; lng: number; r: number; deg: number; az: number; gth: number; len: number; len2?: number; hipAng?: number; t1: number; t2: number; side: number; spans: number[]; poly?: CLL[]; bend?: { at: number; ang: number; end: number } };

function machine(g: unknown[]): Mach | null {
  const c = pt([g[0], g[1]]); if (!c) return null;
  const spans = arr(g[11]).map((x) => num((x as unknown[])?.[1]) / 10), over = num(g[10]) / 10, poly = pts(g[21]), b = Array.isArray(g[68]) ? (g[68] as unknown[]) : null;
  const turn = (v: unknown) => (v == null ? 180 : Math.max(-180, Math.min(180, num(v))));
  return { type: TYPES[num(g[7])] ?? "circle", lat: c[0], lng: c[1], r: spans.length ? Math.round((spans.reduce((a, x) => a + x, 0) + over) * 100) / 100 : num(g[2]), deg: g[3] == null ? 360 : num(g[3]), az: num(g[4]),
    gth: g[5] ? (g[6] == null ? 25 : num(g[6])) : 0, len: Math.max(0, num(g[8])), ...(g[37] ? { len2: num(g[37]) } : {}), ...(g[36] != null ? { hipAng: num(g[36]) } : {}), t1: turn(g[46]), t2: turn(g[47]), side: g[45] ? -1 : 1, spans,
    ...(poly.length >= 3 ? { poly } : {}), ...(b && !g[14] ? { bend: { at: num(b[0]), ang: num(b[1]) || 60, end: num(b[4]) } } : {}) };
}

// ---- impronta bagnata
function capsule(P: XY, Q: XY, s: number, n: number): XY[] {
  let ux = Q[0] - P[0], uy = Q[1] - P[1]; const L = Math.hypot(ux, uy) || 1e-6; ux /= L; uy /= L;
  const nx = -uy, ny = ux, o: XY[] = [], arc = (c: XY, a0: number) => { for (let i = 0; i <= n; i++) { const th = a0 - Math.PI * i / n; o.push([c[0] + Math.cos(th) * s, c[1] + Math.sin(th) * s]); } };
  arc(Q, Math.atan2(ny, nx)); arc(P, Math.atan2(-ny, -nx)); o.push(o[0]); return o;
}
// giro di testa più corto di 180°: si toglie la fetta non bagnata
function cutTurn(ring: XY[], P: XY, ux: number, uy: number, t: number, r: number): XY[] {
  const ang = Math.abs(t); if (ang >= 179.5) return ring;
  const sg = t < 0 ? -1 : 1, tau = 2 * Math.PI, a0 = sg > 0 ? Math.atan2(ux, -uy) : Math.atan2(-ux, uy), dr = sg > 0 ? -1 : 1, lim = ang * Math.PI / 180;
  const rel = (q: XY) => { const th = Math.atan2(q[1] - P[1], q[0] - P[0]); return (((dr > 0 ? th - a0 : a0 - th) % tau) + tau) % tau; };
  const V = ring.slice(0, -1), n = V.length, tol = Math.max(0.01, r * 1e-4); if (n < 4) return ring;
  const dry = V.map((q) => { const a = rel(q); return Math.abs(Math.hypot(q[0] - P[0], q[1] - P[1]) - r) <= tol && a > lim + 1e-4 && a < Math.PI - 1e-4; });
  let start = -1, runs = 0; for (let k = 0; k < n; k++) if (dry[k] && !dry[(k - 1 + n) % n]) { runs++; start = k; }
  if (runs !== 1) return ring;
  let len = 0; while (dry[(start + len) % n] && len < n) len++; if (len >= n - 2) return ring;
  const E: XY = [P[0] + Math.cos(a0 + dr * lim) * r, P[1] + Math.sin(a0 + dr * lim) * r], out: XY[] = []; for (let k = 0; k < n - len; k++) out.push(V[(start + len + k) % n]);
  if (rel(V[(start - 1 + n) % n]) >= Math.PI - 0.05) out.push([P[0], P[1]], E); else out.push(E, [P[0], P[1]]);
  out.push(out[0]); return out;
}
function freeTurn(p: XY[], at: number, seg: number, t: number, ux: number, uy: number, r: number): boolean {
  if (p.length === 2) return true;
  const sg = t < 0 ? -1 : 1, dr = sg > 0 ? -1 : 1, a0 = sg > 0 ? Math.atan2(ux, -uy) : Math.atan2(-ux, uy), ang = Math.abs(t) * Math.PI / 180, P = p[at];
  for (let k = 1; k <= 5; k++) for (const f of [0.35, 0.7, 0.98]) {
    const th = a0 + dr * (ang + (Math.PI - ang) * k / 6), x = P[0] + Math.cos(th) * r * f, y = P[1] + Math.sin(th) * r * f;
    for (let j = 0; j < p.length - 1; j++) { if (j === seg) continue; const dx = p[j + 1][0] - p[j][0], dy = p[j + 1][1] - p[j][1], u = Math.max(0, Math.min(1, ((x - p[j][0]) * dx + (y - p[j][1]) * dy) / (dx * dx + dy * dy || 1e-9))); if (Math.hypot(x - p[j][0] - dx * u, y - p[j][1] - dy * u) <= r) return false; }
  }
  return true;
}
const track = (m: Mach): CLL[] => { const A: CLL = [m.lat, m.lng], B = dest(A, m.len, m.az); if (m.type !== "hippo") return [A, B]; const l2 = m.len2 ?? m.len; return [A, B, l2 > 0 ? dest(B, l2, m.az + (m.hipAng ?? 180)) : B]; };
function band(m: Mach, s: number): CLL[] {
  const L = local(m.lat, m.lng), [a, b, c0] = track(m).map(L.m), c = c0 ?? a, n = 32;
  const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6, l2 = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1e-6, ux = (b[0] - a[0]) / l1, uy = (b[1] - a[1]) / l1, vx = (c[0] - b[0]) / l2, vy = (c[1] - b[1]) / l2, dot = ux * vx + uy * vy, cross = ux * vy - uy * vx;
  // andata e ritorno di lunghezza diversa sulla stessa linea
  const tC = (c[0] - a[0]) * ux + (c[1] - a[1]) * uy;
  if (m.type === "hippo" && l1 >= 1 && l2 >= 1 && dot <= 0 && Math.abs(cross) < 0.035 && Math.abs(tC) >= 1) {
    const sg = m.t2 < 0 ? -1 : 1, P = (t: number, w: number): XY => [a[0] + ux * t - uy * sg * w, a[1] + uy * t + ux * sg * w], low = Math.min(0, tC), wL = tC > 0 ? s : -s, oth = Math.max(0, tC), phi = Math.abs(m.t1) * Math.PI / 180, r: XY[] = [P(low, 0)];
    if (phi > 0.01) for (let i = n; i >= 0; i--) { const th = phi * i / n; r.push(P(low - s * Math.sin(th), wL * Math.cos(th))); } else r.push(P(low, wL));
    r.push(P(l1, wL)); for (let i = 1; i < n; i++) { const th = Math.PI * i / n; r.push(P(l1 + s * Math.sin(th), wL * Math.cos(th))); }
    r.push(P(l1, -wL), P(oth, -wL), P(oth, 0), r[0]); return cutTurn(r, P(l1, 0), ux, uy, m.t2, s).map(L.ll);
  }
  let line: XY[] = [a, b, c];
  if (l2 < 1 || Math.abs(cross) < 0.035) { const pr = [a, b, c].map((q) => ({ q, d: q[0] * ux + q[1] * uy })).sort((x, y) => x.d - y.d); line = [pr[0].q, pr[2].q]; }
  line = line.filter((q, i) => i === 0 || Math.hypot(q[0] - line[i - 1][0], q[1] - line[i - 1][1]) > 0.5);
  if (line.length < 2) { const o: XY[] = []; for (let i = 0; i <= 2 * n; i++) o.push([a[0] + Math.cos(Math.PI * i / n) * s, a[1] + Math.sin(Math.PI * i / n) * s]); return o.map(L.ll); }
  let ring = capsule(line[0], line[1], s, n);
  if (line.length > 2) { const u = polygonClipping.union([ring], [capsule(line[1], line[2], s, n)]); if (u[0]?.[0]) ring = u[0][0] as XY[]; }
  if (m.type === "hippo") {
    const dir = (i: number, j: number): XY => { const x = line[i][0] - line[j][0], y = line[i][1] - line[j][1], d = Math.hypot(x, y) || 1e-6; return [x / d, y / d]; }, e = line.length - 1, u = dir(0, 1), v = dir(e, e - 1);
    if (freeTurn(line, 0, 0, m.t1, u[0], u[1], s)) ring = cutTurn(ring, line[0], u[0], u[1], m.t1, s);
    if (freeTurn(line, e, e - 1, m.t2, v[0], v[1], s)) ring = cutTurn(ring, line[e], v[0], v[1], m.t2, s);
  }
  return ring.map(L.ll);
}
export function footprint(m: Mach): CLL[] {
  const c: CLL = [m.lat, m.lng], s = m.r + m.gth;
  if (m.type === "drip" && m.poly) return m.poly;
  if (m.type === "circle") {
    if (m.deg >= 360) return Array.from({ length: 72 }, (_, i) => dest(c, s, i * 5));
    const o: CLL[] = [c], n = Math.max(6, Math.round(64 * m.deg / 360)), B = m.bend, N = m.spans.length, a0 = m.az - m.deg / 2;
    // pivot a braccio snodato: le ultime campate piegano oltre il fine corsa
    const at = B && N >= 2 ? Math.max(1, Math.min(N - 1, Math.round(B.at || N - 1))) : 0, rb = m.spans.slice(0, at).reduce((a, x) => a + x, 0), lo = Math.max(0, m.r - rb) + m.gth, ang = B ? Math.max(5, Math.min(150, B.ang)) : 0, k = Math.max(8, Math.round(ang / 4));
    const fold = (e: number, sg: number) => { const q = dest(c, rb, e); return { q, a: Array.from({ length: k + 1 }, (_, i) => dest(q, lo, e + sg * ang * i / k)) }; };
    if (at && B!.end !== 0) { const f = fold(a0, -1); o.push(f.q, ...f.a.reverse()); }
    for (let i = 0; i <= n; i++) o.push(dest(c, s, a0 + m.deg * i / n));
    if (at && B!.end !== 1) { const f = fold(a0 + m.deg, 1); o.push(...f.a, f.q); }
    return o;
  }
  if (m.type === "linear" || m.type === "drip" || m.type === "reel") {
    const L = local(m.lat, m.lng), [a, b] = [L.m(c), L.m(dest(c, m.len, m.az))], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6, sd = m.type === "linear" ? m.side : 1, x = -(b[1] - a[1]) / l * sd * s, y = (b[0] - a[0]) / l * sd * s;
    if (m.type !== "reel") return ([a, b, [b[0] + x, b[1] + y], [a[0] + x, a[1] + y]] as XY[]).map(L.ll);
    const D = Math.atan2(y, x), o: XY[] = []; for (let i = 0; i <= 32; i++) { const th = D - Math.PI * i / 32; o.push([b[0] + Math.cos(th) * s, b[1] + Math.sin(th) * s]); }
    o.push([a[0] - x, a[1] - y], [a[0] + x, a[1] + y]); return o.map(L.ll);
  }
  return band(m, s);
}

// ---- lettura
const decode = (m: string): Raw | null => { try { const b = atob(decodeURIComponent(m).replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/]/g, "")); return JSON.parse(new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0)))) as Raw; } catch { return null; } };
const LINES = new Set(["pipe_u", "pipe_e", "pipe_s", "canal", "elec_u", "xing", "umb"]);
const WORKS = ["pivotSet", "vpump", "station", "pad", "moto", "gen", "filter", "set", "none", "reservoir"];

export function readDrawing(m: string, name = ""): CeresDoc | null {
  const n = decode(m); if (!n || typeof n !== "object" || !["ff", "f", "p", "s", "dr", "c"].some((k) => k in n)) return null;
  const txt = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 300) : ""), items: CeresItem[] = [], notes: CeresDoc["notes"] = [];
  const add = (k: string, g: CeresItem["g"], ll: CLL[], p: Record<string, unknown> = {}) => { if (ll.length >= (g === "poly" ? 3 : g === "line" ? 2 : 1)) items.push({ k, g, ll, p: Object.fromEntries(Object.entries(p).filter(([, v]) => (typeof v === "number" && Number.isFinite(v) && v !== 0) || (typeof v === "string" && v !== ""))) as CeresItem["p"] }); };
  const fields = (arr(n.ff).length ? arr(n.ff).map((f) => pts((f as Raw)?.v)) : [pts(n.f)]).filter((r) => r.length >= 3);
  for (const e of arr(n.de)) add("excl", "poly", pts(Array.isArray(e) ? e : (e as Raw)?.v));
  for (const e of arr(n.ex) as unknown[][]) { const c = pt([e?.[1], e?.[2]]); if (c) add("exist", "poly", footprint({ type: TYPES[num(e[0])] ?? "circle", lat: c[0], lng: c[1], r: num(e[3]), deg: e[4] == null ? 360 : num(e[4]), az: num(e[5]), gth: Math.max(0, num(e[6])), len: num(e[7]), hipAng: 180, t1: 180, t2: 180, side: e[8] === -1 ? -1 : 1, spans: [] }), { r: num(e[3]) }); }
  arr(n.p).forEach((g, i) => {
    const a = Array.isArray(g) ? machine(g) : null; if (!a) return;
    const p = { code: `${CODES[a.type]}${i + 1}`, type: a.type, r: a.type === "drip" && a.poly ? 0 : a.r, deg: a.type === "circle" && a.deg < 360 ? a.deg : 0, len: a.type === "circle" || a.poly ? 0 : a.len };
    add("machine", "poly", footprint(a), p);
    if (a.type === "linear" || a.type === "hippo") add("track", "line", track(a), p);
    if (!(a.type === "drip" && a.poly)) add("center", "pt", [[a.lat, a.lng]], p);
  });
  for (const d of arr(n.dr) as Raw[]) add(d.k === 1 ? "collector" : d.k === 2 ? "ditch" : "lateral", "line", pts(d.v), { dia: d.k === 2 ? 0 : num(d.d, 80), depth: d.k === 2 ? num(d.h, 120) / 100 : num(d.z) / 100, slope: num(d.s) / 10 });
  for (const s of arr(n.sc) as unknown[][]) { const a = pt([s?.[0], s?.[1]]), b = pt([s?.[2], s?.[3]]), mid: CLL[] = [], x = arr(s?.[9]); for (let i = 0; i + 1 < x.length; i += 2) { const q = pt([x[i], x[i + 1]]); if (q) mid.push(q); } if (a && b) add("swale", "line", [a, ...mid, b], { w: s[5] ? num(s[5]) / 10 : 1.5 }); }
  const seq: Record<string, number> = {};
  for (const g of arr(n.s) as Raw[]) {
    const k = txt(g?.k), v = pts(g?.v); if (!k || !v.length) continue;
    const p = { n: (seq[k] = (seq[k] ?? 0) + 1), dia: num(g.dia), mat: txt(g.mat), pn: txt(g.pn), sez: num(g.sez), q: num(g.q), head: num(g.head), kva: num(g.kva), note: txt(g.note), ex: g.ex ? 1 : 0 };
    if (LINES.has(k)) add(k, "line", v, p); else if (v.length >= 3) add(k, "poly", v, p); else add(k, "pt", [v[0]], p);
  }
  for (const w of arr(n.wp) as unknown[][]) { const c = pt([w?.[0], w?.[1]]), ty = WORKS[num(w?.[2])] ?? "set"; if (c) add("work", "pt", [c], { type: ty, name: txt(w[3]) }); }
  for (const g of arr(n.mk) as unknown[][]) { const c = pt([g?.[0], g?.[1]]); if (!c) continue; if (g[3] && num(g[4]) > 0) add("avoid", "poly", Array.from({ length: 36 }, (_, i) => dest(c, num(g[4]) / 10, i * 10)), { name: txt(g[5]) }); notes.push({ lat: c[0], lng: c[1], text: txt(g[5]), ...(/^[0-9a-f]{6}$/i.test(String(g[6] ?? "")) ? { color: `#${g[6]}` } : {}) }); }
  for (const g of arr(n.an) as unknown[][]) { const c = pt([g?.[1], g?.[2]]); if (c && g[0] !== 1 && txt(g[5])) notes.push({ lat: c[0], lng: c[1], text: txt(g[5]) }); }
  for (const g of arr(n.dz) as Raw[]) { const v = pts(g?.v); if (v.length && txt(g.t)) notes.push({ lat: v.reduce((a, q) => a + q[0], 0) / v.length, lng: v.reduce((a, q) => a + q[1], 0) / v.length, text: txt(g.t) }); }
  if (!fields.length && !items.length && !notes.length) return null;
  const client = txt(n.c), ref = txt(n.r) || txt(n.ds);
  return { name: [client, ref].filter(Boolean).join(" · ") || name.trim() || "Ceres", client, ref, fields, items, notes };
}

/** Il file .ceres: un JSON con il disegno codificato in «m». */
export const readCeresFile = (text: string): CeresDoc | null => { try { const j = JSON.parse(text.replace(/^\ufeff/, "")) as Raw; return j?.app === "ceres" && typeof j.m === "string" ? readDrawing(j.m, typeof j.name === "string" ? j.name : "") : null; } catch { return null; } };

const SHARE = "https://vps-38751113.vps.ovh.net/api/v1/pubblico/ceres/";
/** Codice breve o disegno dentro un link di Ceres; null se non è un link di Ceres. */
export function ceresLink(s: string): { code?: string; m?: string } | null {
  const v = s.trim(), m = /[#&?]m=([^&\s]+)/.exec(v); if (m) return { m: m[1] };
  const c = /[?#&]p=([\w-]{4,16})(?:[&#\s]|$)/.exec(v) ?? /^([A-Za-z0-9_-]{10})$/.exec(v); return c ? { code: c[1] } : null;
}
export async function readCeresLink(s: string): Promise<{ doc: CeresDoc; code?: string } | "bad" | "gone" | "net"> {
  const l = ceresLink(s); if (!l) return "bad";
  if (l.m) { const doc = readDrawing(l.m); return doc ? { doc } : "bad"; }
  try {
    const r = await fetch(SHARE + encodeURIComponent(l.code!), { credentials: "omit" }); if (r.status === 404) return "gone"; if (!r.ok) return "net";
    const j = (await r.json()) as { m?: string; titolo?: string; cliente?: string }, doc = j.m ? readDrawing(j.m, [j.cliente, j.titolo].filter(Boolean).join(" · ")) : null; return doc ? { doc, code: l.code } : "bad";
  } catch { return "net"; }
}
