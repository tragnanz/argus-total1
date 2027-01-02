// Tracciatura in campo (portata da Ceres 80.44): punti e linee del progetto da picchettare, guida sulla traccia,
// percorsi posati e scostamenti dal progetto. Coordinate [lat, lng]; le misure sono sul piano locale.
import type { CeresItem } from "./ceres";
import { sitesOf } from "./fieldDesign";
import type { FieldProject } from "./fieldstore";
import { toUtm, utmZone } from "./dxf";
import { rectRing } from "./infra";
import { pivotCodes } from "./pivotCodes";
import { linearLayout, reelLayout, type LL as SysLL } from "./systems";

export type LL = [number, number];
export type Target = { k: string; lab: string; type: string; pt: LL; v?: boolean };            // v: vertice o fine della linea
export type Line = { k: string; lab: string; type: string; pts: LL[]; arc?: boolean; lay?: boolean };   // arc: curva (niente picchetti sui vertici) · lay: si posa (tubo, cavo…)
export type StakePt = { k: string; r: string; ty: string; d: LL | null; p: LL; a: number | null; z: number | null; t: string; on?: string; sent?: string };   // d: progetto · p: reale · on: linea su cui sta
export type Fix4 = [lat: number, lng: number, acc: number | null, alt: number | null];
export type StakeLn = { k: string; r: string; ty: string; d: LL[] | null; p: Fix4[]; t: string; sent?: string };
export type Track = { k: string; lab: string; type: string; mode: "pt" | "cont"; pts: Fix4[]; pause?: boolean };
export type Asb = { tol?: number; step?: number; sk?: number; pts?: StakePt[]; ln?: StakeLn[]; trk?: Track | null };

const R = 6378137, rad = (d: number) => (d * Math.PI) / 180;
const plane = (o: LL) => { const c = Math.cos(rad(o[0])); return { m: (q: LL): LL => [rad(q[1] - o[1]) * R * c, rad(q[0] - o[0]) * R], ll: (x: number, y: number): LL => [o[0] + (y / R) * 180 / Math.PI, o[1] + (x / (R * c)) * 180 / Math.PI] }; };
export const dist = (a: LL, b: LL) => { const q = plane(a).m(b); return Math.hypot(q[0], q[1]); };
export const bear = (a: LL, b: LL) => { const q = plane(a).m(b); return (Math.atan2(q[0], q[1]) * 180 / Math.PI + 360) % 360; };
export const lineLen = (p: LL[]) => p.reduce((a, q, i) => (i ? a + dist(p[i - 1], q) : 0), 0);
export function ptAt(p: LL[], s: number): LL {
  let acc = 0;
  for (let i = 1; i < p.length; i++) { const L = dist(p[i - 1], p[i]); if (s <= acc + L || i === p.length - 1) { const f = L > 0 ? Math.max(0, Math.min(1, (s - acc) / L)) : 0; return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * f, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * f]; } acc += L; }
  return p[p.length - 1];
}

export type OnLine = { d: number; s: number; L: number; right: boolean; az: number; pt: LL; rev: boolean };
/** Posizione rispetto a una linea: metri dall'inizio, scarto e lato (nel verso di marcia, se si conosce). */
export function onLine(P: LL, line: LL[], hdg: number | null): OnLine | null {
  let best: Omit<OnLine, "L" | "rev"> | null = null, acc = 0; const l0 = plane(P), q = line.map(l0.m);
  for (let i = 0; i < q.length - 1; i++) {
    const a = q[i], dx = q[i + 1][0] - a[0], dy = q[i + 1][1] - a[1], L = Math.hypot(dx, dy); if (L < 1e-6) continue;
    const f = Math.max(0, Math.min(1, (-a[0] * dx - a[1] * dy) / (L * L))), x = a[0] + dx * f, y = a[1] + dy * f, d = Math.hypot(x, y);
    if (!best || d < best.d - 1e-9) best = { d, s: acc + L * f, right: (dx * -a[1] + dy * a[0]) < 0, az: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360, pt: l0.ll(x, y) };
    acc += L;
  }
  if (!best) return null;
  const rev = hdg != null && Math.cos(rad(hdg - best.az)) < 0;
  return { ...best, L: acc, rev, ...(rev ? { right: !best.right, s: acc - best.s } : {}) };
}
const isLoop = (p: LL[]) => p.length > 3 && dist(p[0], p[p.length - 1]) < 0.05;
/** Picchetti lungo una linea: uno ogni «step» metri, più i vertici e la fine (al massimo circa 600). */
export function stakes(l: Line, step: number): Target[] {
  const L = lineLen(l.pts), S = new Map<number, boolean>(), loop = isLoop(l.pts); if (!(L > 0) || !(step > 0)) return [];
  const st = Math.max(step, L / 600), r1 = (x: number) => Math.round(x * 10) / 10;
  for (let s = 0; s < L - 0.05; s += st) S.set(r1(s), false);
  if (!l.arc) { let a = 0; for (let i = 1; i < l.pts.length; i++) { a += dist(l.pts[i - 1], l.pts[i]); if (!(loop && i === l.pts.length - 1)) S.set(r1(a), true); } } else if (!loop) S.set(r1(L), true);
  return [...S.keys()].sort((a, b) => a - b).map((s) => ({ k: `ps:${l.k}:${s}`, lab: `${l.lab}+${Number.isInteger(s) ? s : s.toFixed(1)}`, type: l.type, pt: ptAt(l.pts, s), v: S.get(s) }));
}

// La chiave nasce dalla posizione: se in ufficio si sposta un elemento, ciò che è già registrato resta confrontato con il progetto di allora
const key = (t: string, p: LL[]) => `${t}:${[p[0], p[p.length >> 1], p[p.length - 1]].flat().map((x) => Math.round(x * 1e6).toString(36)).join("")}${p.length > 1 ? p.length : ""}`;
type T = (k: string, v?: Record<string, string | number>) => string;
type Any = Record<string, unknown>;
const ok = (c: unknown): c is number[] => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]);
const flip = (cs: unknown): LL[] => (Array.isArray(cs) ? cs.filter(ok).map((c) => [c[1], c[0]] as LL) : []);
const close = (r: LL[]): LL[] => (r.length > 2 && dist(r[0], r[r.length - 1]) > 0.05 ? [...r, r[0]] : r);

/** Tutto ciò che si può tracciare: punti e linee del progetto, di Argus Total o di Ceres, con le stesse sigle dell'ufficio. */
export function stakeData(p: FieldProject, t: T, rings: { name: string; ring: number[][] }[] = []): { T: Target[]; L: Line[] } {
  const TT: Target[] = [], LL0: Line[] = [], cnt: Record<string, number> = {}, no = (c: string) => `${c}${(cnt[c] = (cnt[c] ?? 0) + 1)}`;
  const pt = (lab: string, type: string, q: LL) => { if (Number.isFinite(q[0]) && Number.isFinite(q[1])) TT.push({ k: key("pt", [q]) + lab, lab, type, pt: q }); };
  const line = (lab: string, type: string, pts: LL[], o: { arc?: boolean; lay?: boolean; vtx?: boolean } = {}) => {
    const q = pts.filter((x, i) => !i || dist(x, pts[i - 1]) > 0.01); if (q.length < 2) return;
    LL0.push({ k: key("ln", q) + lab, lab, type, pts: q, arc: o.arc, lay: o.lay });
    if (o.vtx) q.forEach((v, i) => pt(`${lab}.${i + 1}`, `${t("Vertice dello scavo")} ${lab}`, v));
  };
  const items = (k: string) => p.layers.filter((l) => l.kind === k).flatMap((l) => ((l.data as { items?: Any[] })?.items ?? [])).filter((x) => x && !x.hidden);
  const styles = p.layers.find((l) => l.kind === "styles")?.data as { hiddenPivots?: Any; hiddenPipes?: Any } | undefined;

  if (p.src === "ceres") {
    const PIPE: Record<string, [string, string]> = { pipe_u: ["T", "Tubazione interrata"], pipe_e: ["T", "Tubazione esterna"], pipe_s: ["T", "Tubazione liquame"], elec_u: ["C", "Cavo elettrico"], canal: ["K", "Canale"], ditch: ["FO", "Fosso"], swale: ["SC", "Scolina"], collector: ["CO", "Collettore"], lateral: ["DR", "Dreno"], umb: ["M", "Manichetta"], xing: ["X", "Attraversamento"] };
    const SPOT: Record<string, [string, string]> = { pump: ["PO", "Pompa"], esrc: ["E", "Energia"], trafo: ["TR", "Trasformatore"], tank: ["VA", "Vasca"], resv: ["IN", "Invaso"], spump: ["PL", "Pompa liquame"], hydrant: ["I", "Idrante"], filter: ["FI", "Filtro"], fert: ["FE", "Fertirrigazione"], work: ["ST", "Stazione di pompaggio"] };
    for (const it of p.layers.filter((l) => l.kind === "ceres").flatMap((l) => (l.data as { items?: CeresItem[] }).items ?? [])) {
      const code = String(it.p.code ?? ""), dia = Number(it.p.dia) > 0 ? ` · Ø ${it.p.dia}` : "";
      if (it.k === "center") { if (it.p.type === "circle") pt(code, t("Centro del pivot"), it.ll[0]); }
      else if (it.k === "track") { line(code, t("Corsa del carro"), it.ll.length > 2 && dist(it.ll[0], it.ll[2]) < 1 ? it.ll.slice(0, 2) : it.ll); pt(`${code}.A`, t("Inizio della corsa"), it.ll[0]); pt(`${code}.B`, t("Fine della corsa"), it.ll[1]); }
      else if (it.k === "machine") line(`${code}b`, t("Bordo della macchina"), close(it.ll), { arc: it.p.type === "circle" || it.p.type === "hippo" });
      else if (it.g === "line" && PIPE[it.k]) line(no(PIPE[it.k][0]), t(PIPE[it.k][1]) + dia, it.ll, { lay: true, vtx: !["pipe_e", "umb", "lateral", "swale"].includes(it.k) });
      else if (it.g === "pt") { const s = SPOT[it.k]; pt(no(s?.[0] ?? "N"), it.k === "work" && it.p.name ? String(it.p.name) : t(s?.[1] ?? "Punto"), it.ll[0]); }
    }
  } else {
    const pv: { lat: number; lng: number; r: number; ring: LL[] }[] = [], pipes: LL[][] = [];
    for (const f of p.layers.filter((x) => x.kind === "pivots").flatMap((l) => (l.data as { geojson?: { features?: { geometry?: { type: string; coordinates: unknown }; properties?: Any }[] } })?.geojson?.features ?? [])) {
      const q = f.properties ?? {}, g = f.geometry; if (!g) continue;
      if (q.kind === "pivot" && g.type === "Polygon" && ok(q.center) && !styles?.hiddenPivots?.[String(q.field)]) pv.push({ lat: q.center[1], lng: q.center[0], r: Number(q.r) || 0, ring: close(flip((g.coordinates as unknown[])[0])) });
      if (q.kind === "pipe" && g.type === "LineString" && !styles?.hiddenPipes?.[String(q.field)]) pipes.push(flip(g.coordinates));
    }
    pivotCodes(pv).forEach((c, i) => { pt(c, t("Centro del pivot"), [pv[i].lat, pv[i].lng]); if (pv[i].ring.length > 3) line(`${c}b`, t("Bordo della macchina"), pv[i].ring, { arc: true }); });
    // lineari e rotoloni: la corsa di ogni macchina
    for (const [k, d] of Object.entries((p.settings.systems as Record<string, { sys?: string; p?: Any }> | undefined) ?? {})) {
      const a = p.areas.find((x) => `a${x.id}` === k), ring = a?.geojson?.coordinates?.[0] as SysLL[] | undefined; if (!ring || !d?.p) continue;
      const num = (x: unknown, def: number) => (Number(x) > 0 ? Number(x) : def), az = d.p.az == null ? null : Number(d.p.az);
      try {
        if (d.sys === "lineari") for (const m of linearLayout(ring, { maxLen: num(d.p.maxLen, 600), minTravel: num(d.p.minTravel, 200), az }).machines) { const c = no("L"), r = flip(m.ring), A: LL = [m.start[1], m.start[0]], B: LL = [A[0] + r[3][0] - r[0][0], A[1] + r[3][1] - r[0][1]];
          line(c, t("Corsa del carro"), [A, B]); pt(`${c}.A`, t("Inizio della corsa"), A); pt(`${c}.B`, t("Fine della corsa"), B); line(`${c}b`, t("Bordo della macchina"), close(r)); }
        if (d.sys === "rotoloni") { const th = num(d.p.throw, 40); for (const r of reelLayout(ring, { spacing: (2 * th * num(d.p.spacingPct, 70)) / 100, hoseLen: num(d.p.hoseLen, 350), throw: th, az }).runs) line(no("RT"), t("Corsa del carro"), flip(r.axis)); }
      } catch { /* campo di forma non calcolabile */ }
    }
    for (const q of pipes) line(no("T"), t("Tubazione"), q, { lay: true, vtx: true });
    for (const c of [...items("canals"), ...p.layers.filter((l) => l.kind === "canal").map((l) => l.data as Any)]) line(no("K"), t("Canale"), flip((c.geojson as { coordinates?: unknown } | undefined)?.coordinates), { lay: true, vtx: true });
    for (const r of items("roads")) line(no("S"), t("Strada"), flip(r.coords), { lay: true });
    const seen = new Set<string>(), first = (...x: unknown[]) => { const k = JSON.stringify(x); return seen.has(k) ? false : !!seen.add(k); };   // campi nati da una copia: lo stesso punto una volta sola
    for (const st of sitesOf(p)) {
    const fo = st.fonte as { pt?: unknown; name?: string } | undefined; if (ok(fo?.pt) && first("fo", fo!.pt)) pt(no("FA"), fo!.name || t("Fonte d'acqua"), flip([fo!.pt])[0]);
    for (const q of (st.power as { pts?: { pt?: unknown }[] } | undefined)?.pts ?? []) if (ok(q?.pt) && first("pw", q.pt)) pt(no("E"), t("Energia"), flip([q.pt])[0]);
    for (const b of Object.values((st.infra as { b?: Record<string, Any> } | undefined)?.b ?? {})) if (b && !b.off && [b.lat, b.lng, b.w, b.l].every((x) => Number.isFinite(x)) && first("ed", b.lat, b.lng, b.w, b.l)) line(no("ED"), t("Edificio"), flip(rectRing({ lat: +b.lat!, lng: +b.lng!, w: +b.w!, l: +b.l!, az: Number(b.az) || 0 })), { vtx: false });
    }
  }
  for (const a of [...p.areas].sort((x, y) => Math.abs(x.id) - Math.abs(y.id))) if (a.kind !== "macro") line(no("F"), `${t("Confine del campo")} · ${a.name}`, close(flip(a.geojson?.coordinates?.[0])));
  for (const r of rings) line(no("F"), `${t("Confine del campo")} · ${r.name}`, close(flip(r.ring)));
  return { T: TT, L: LL0 };
}

// ---------------------------------------------------------------- registrato e scostamenti
const toLine = (P: LL, line: LL[]) => (line.length === 1 ? dist(P, line[0]) : onLine(P, line, null)?.d ?? dist(P, line[0]));
export type Dev = { kind: "pt" | "ln"; r: StakePt | StakeLn; lab: string; type: string; dev: number | null; mean?: number | null; La?: number; Ld?: number | null; acc: number | null };
/** Scostamenti: per un punto la distanza dal progetto, per un percorso la massima (e la media) dal tracciato di progetto. */
export function deviations(a: Asb): Dev[] {
  return [...(a.pts ?? []).map((r): Dev => ({ kind: "pt", r, lab: r.r, type: r.ty, dev: r.d ? dist(r.d, r.p) : null, acc: r.a })),
    ...(a.ln ?? []).filter((r) => r.p.length > 1).map((r): Dev => { const q = r.p.map((x) => [x[0], x[1]] as LL), D = r.d && r.d.length > 1 ? q.map((x) => toLine(x, r.d!)) : [];
      return { kind: "ln", r, lab: r.r, type: r.ty, dev: D.length ? Math.max(...D) : null, mean: D.length ? D.reduce((x, y) => x + y, 0) / D.length : null, La: lineLen(q), Ld: r.d ? lineLen(r.d) : null, acc: r.p.reduce((x, y) => Math.max(x, y[2] ?? 0), 0) }; })];
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export function asbCsv(a: Asb): string {   // sigla, UTM WGS84 del fuso del cantiere, quota, precisione, scostamento
  const f = (v: number | null | undefined, d: number) => (v == null || !Number.isFinite(v) ? "" : v.toFixed(d)), first = a.pts?.[0]?.p ?? a.ln?.[0]?.p[0], zone = utmZone(first?.[1] ?? 9), out = ["sigla;E;N;quota;precisione;scostamento;lat;lon;ora;sistema"];
  const row = (lab: string, p: LL, z: number | null, acc: number | null, dev: number | null, tm: string) => { const e = toUtm(p[0], p[1], zone); out.push([lab.replace(/[;\r\n]+/g, " "), f(e[0], 3), f(e[1], 3), f(z, 2), f(acc, 2), f(dev, 2), f(p[0], 8), f(p[1], 8), tm, `WGS84 / UTM ${zone}${p[0] < 0 ? "S" : "N"}`].join(";")); };
  for (const r of a.pts ?? []) row(r.r, r.p, r.z, r.a, r.d ? dist(r.d, r.p) : null, r.t);
  for (const r of a.ln ?? []) r.p.forEach((q, i) => row(`${r.r}.${i + 1}`, [q[0], q[1]], q[3], q[2], r.d && r.d.length > 1 ? toLine([q[0], q[1]], r.d) : null, r.t));
  return out.join("\r\n") + "\r\n";
}
export function asbGpx(a: Asb, name: string): string {
  const ele = (z: number | null) => (z != null && Number.isFinite(z) ? `<ele>${z.toFixed(2)}</ele>` : ""), at = (q: LL | Fix4) => `lat="${q[0].toFixed(8)}" lon="${q[1].toFixed(8)}"`;
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<gpx version="1.1" creator="Argus Campo" xmlns="http://www.topografix.com/GPX/1/1">', `<metadata><name>${esc(name)}</name></metadata>`,
    ...(a.pts ?? []).map((r) => `<wpt ${at(r.p)}>${ele(r.z)}<time>${r.t}</time><name>${esc(r.r)}</name></wpt>`),
    ...(a.ln ?? []).map((r) => `<trk><name>${esc(r.r)}</name><trkseg>${r.p.map((q) => `<trkpt ${at(q)}>${ele(q[3])}</trkpt>`).join("")}</trkseg></trk>`), "</gpx>"].join("\n") + "\n";
}

/** Percorso alleggerito per il commento (scarto massimo 10 cm, al più 1.000 punti): quello intero resta sul telefono e nei file. */
export function thin(p: LL[], tol = 0.1): LL[] {
  if (p.length < 3) return p;
  const l0 = plane(p[0]), q = p.map(l0.m), keep = new Set([0, p.length - 1]), st: [number, number][] = [[0, p.length - 1]];
  while (st.length) {
    const [a, b] = st.pop()!, dx = q[b][0] - q[a][0], dy = q[b][1] - q[a][1], L2 = dx * dx + dy * dy || 1e-9; let m = tol, k = -1;
    for (let i = a + 1; i < b; i++) { const f = Math.max(0, Math.min(1, ((q[i][0] - q[a][0]) * dx + (q[i][1] - q[a][1]) * dy) / L2)), d = Math.hypot(q[i][0] - q[a][0] - f * dx, q[i][1] - q[a][1] - f * dy); if (d > m) { m = d; k = i; } }
    if (k > 0) { keep.add(k); st.push([a, k], [k, b]); }
  }
  const o = [...keep].sort((a, b) => a - b).map((i) => p[i]); return o.length > 1000 ? thin(p, tol * 2) : o;
}
