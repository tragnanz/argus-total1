// TAVOLE COSTRUTTIVE DEI SINGOLI ELEMENTI (clic sulla mappa → PDF): pivot, diga, invaso o lago, edificio, sesto d'impianto.
// Ogni funzione restituisce una «tavola» nel formato del motore di Ceres (ceres-wk: viste quotate in metri, note, quantità, computo),
// che la impagina in A3 con il cartiglio. Stazioni, vasche in terra e piazzole usano direttamente i disegni di Ceres.
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { BKind } from "@/lib/infra";
export type WkSheet = { views: { title: string; items: any[]; inset?: number }[]; notes: string[]; qty: [string, string, string][]; bom: any; dec: string; pcs: string };
type Tx = (k: string, v?: Record<string, string | number>) => string;
type P2 = [number, number];
const R = (x: number, y: number, w: number, h: number, s = "k") => ({ t: "r", x, y, w, h, s });
const Lg = (pts: P2[], s = "k") => ({ t: "l", pts, s });
const C = (x: number, y: number, r: number, s = "k") => ({ t: "c", x, y, r, s });
const Tt = (x: number, y: number, s: string, h = 2.6, al = "c") => ({ t: "x", x, y, s, h, al });
const Ld = (a: P2, b: P2, s: string) => ({ t: "ld", a, b, s });
const Pg = (pts: P2[], f: number[] | number | null, s = "t") => ({ t: "pg", pts, f, s });
const G = (x0: number, x1: number, y = 0) => ({ t: "g", x0, x1, y });
const W = (x0: number, x1: number, y: number) => ({ t: "w", x0, x1, y });
const Cut = (pts: P2[], lab = "A") => ({ t: "cut", pts, lab, sg: 1 });
const n0 = (v: number) => String(Math.round(v)), r1 = (v: number) => Math.round(v * 10) / 10, r2 = (v: number) => Math.round(v * 100) / 100;
const EARTH = [222, 203, 170], CLAY = [196, 164, 120], WATER = [205, 230, 246];

export function mkKit(tx: Tx, TT: (k: string) => string, dec: string) {
  const M = (v: number, d = 2) => v.toFixed(d).replace(".", dec) + " m";
  const D = (a: P2, b: P2, o: number, txt?: string) => ({ t: "d", a, b, o, ...(txt ? { txt } : {}) });
  const rows: { cat: string; desc: string; qty: number; u: string }[] = [];
  const add = (cat: "mach" | "pipe" | "valv" | "civ", desc: string, qty: number, u: string) => { if (qty > 0) rows.push({ cat, desc, qty: Math.round(qty * 100) / 100, u }); };
  const out = (views: WkSheet["views"], notes: string[], qty: [string, string, string][]): WkSheet => ({ views, notes, qty, dec, pcs: TT("wk_uPcs"),
    bom: { rows, kits: [], T: { pcs: TT("wk_uPcs"), more: TT("wk_notesMore"), notesC: TT("wk_notesCont"), title: TT("wk_bmTitle"), cats: { mach: tx("Elementi e forniture"), pipe: TT("wk_bmCPipe"), valv: TT("wk_bmCValv"), kit: TT("wk_bmCKit"), civ: TT("wk_bmCCiv") },
      cols: [], kc: [], kn: "", kw: "", tot: "", note: tx("Quantità indicative ricavate dal disegno, da verificare prima dell'ordine.") } } });
  return { M, D, add, out };
}

// ---- PIVOT: composizione dal centro alla punta, campata tipo e torre
export function pivotSheet(o: { code: string; r: number; spans: { len: number; mm: number; name: string }[]; oh: number; gun: number; riser: number; q: number; bar: number; kw: number; solar?: string }, tx: Tx, TT: (k: string) => string, dec: string): WkSheet {
  const K = mkKit(tx, TT, dec), { M, D } = K, S = o.spans.length ? o.spans : [{ len: Math.max(10, o.r - o.oh), mm: 168, name: "6\"5/8" }], n = S.length;
  // 1 · composizione in prospetto: scala verticale ampliata per leggere torri e tubo
  const ex = Math.max(1, Math.round(o.r / 70)), hT = 3.6 * ex, A: any[] = [G(-o.r * 0.03, o.r + o.gun * 0.6 + o.r * 0.02)];
  A.push(Lg([[-1.6 * ex * 0.5, 0], [0, hT + 0.6 * ex], [1.6 * ex * 0.5, 0]]), Tt(0, hT + 1.6 * ex, tx("Centro"), 2.6));
  let x = 0;
  S.forEach((s, i) => { const x1 = x + s.len, m = (x + x1) / 2;
    A.push(Lg([[x, hT], [m, hT + 0.35 * ex], [x1, hT]]), Lg([[x, hT], [x + s.len * 0.3, hT - 0.7 * ex], [x + s.len * 0.7, hT - 0.7 * ex], [x1, hT]], "t"));
    A.push(Lg([[x1 - 0.9 * ex, 0.6 * ex], [x1, hT], [x1 + 0.9 * ex, 0.6 * ex]]), C(x1 - 0.9 * ex, 0.6 * ex, 0.6 * ex), C(x1 + 0.9 * ex, 0.6 * ex, 0.6 * ex), Tt(x1, hT + 1.3 * ex, `T${i + 1}`, 2.3));
    A.push(D([x, 0], [x1, 0], -1.8 * ex, M(s.len, 1)), Tt(m, hT + 1.3 * ex, s.name, 2.3)); x = x1; });
  if (o.oh > 0) { A.push(Lg([[x, hT], [x + o.oh, hT]]), Lg([[x, hT + 0.9 * ex], [x + o.oh, hT]], "t"), D([x, 0], [x + o.oh, 0], -1.8 * ex, M(o.oh, 1))); x += o.oh; }
  if (o.gun > 0) A.push(Lg([[x, hT], [x + Math.min(o.gun, o.r * 0.06), hT + 1.2 * ex]], "h"), Tt(x, hT + 2.4 * ex, `${tx("Irrigatore finale")} +${M(o.gun, 0)}`, 2.3, "r"));
  A.push(D([0, 0], [x, 0], -4.2 * ex, `R ${M(x, 1)}`));
  // 2 · campata tipo (la più lunga)
  const T = S.reduce((a, s) => (s.len > a.len ? s : a), S[0]), L = T.len, h0 = 3.9, B: any[] = [G(-3, L + 3)], arch = Math.min(1, L * 0.013), nb = Math.max(4, Math.round(L / 6.5));
  const yP = (u: number) => h0 + arch * 4 * u * (1 - u), tr = 1.35;
  const top: P2[] = Array.from({ length: 25 }, (_, i) => [(L * i) / 24, yP(i / 24)] as P2);
  B.push(Lg(top), Lg(top.map(([a, b]) => [a, b - T.mm / 1000] as P2)));
  const low: P2[] = []; for (let i = 1; i < nb; i++) { const u = i / nb; low.push([L * u, yP(u) - tr]); B.push(Lg([[L * u, yP(u) - T.mm / 1000], [L * u, yP(u) - tr]], "t")); }
  B.push(Lg([[0.4, yP(0)], ...low, [L - 0.4, yP(1)]], "m"));
  for (let d = 1.5; d < L - 1; d += 3) B.push(Lg([[d, yP(d / L)], [d, 1.6]], "a"), Lg([[d - 0.15, 1.6], [d + 0.15, 1.6]], "m"));
  for (const xt of [0, L]) B.push(Lg([[xt - 1.9, 0.62], [xt, h0], [xt + 1.9, 0.62]]), Lg([[xt - 1.9, 0.62], [xt + 1.9, 0.62]], "m"), C(xt - 1.9, 0.62, 0.62), C(xt + 1.9, 0.62, 0.62));
  B.push(D([0, 0], [L, 0], -1.4, M(L, 1)), D([L / 2, 0], [L / 2, yP(0.5) - tr], 0, M(yP(0.5) - tr, 1)), Ld([L * 0.72, yP(0.72)], [L * 0.8, yP(0.5) + 1.6], `Ø ${T.mm} mm · ${T.name}`), Ld([L * 0.28, yP(0.28) - tr], [L * 0.2, 1.1], tx("Tiranti")));
  // 3 · torre tipo, di fronte
  const Tw: any[] = [G(-3.2, 3.2), Lg([[-2, 0.62], [-0.1, h0]]), Lg([[2, 0.62], [0.1, h0]]), Lg([[-2.2, 0.62], [2.2, 0.62]]), Lg([[-1.25, 1.95], [1.25, 1.95]], "t"), C(-2, 0.62, 0.62), C(2, 0.62, 0.62), C(-2, 0.62, 0.28, "t"), C(2, 0.62, 0.28, "t"), C(0, h0, T.mm / 2000),
    R(-0.25, 0.68, 0.5, 0.35, "eq"), Ld([0.25, 0.85], [2.7, 1.8], tx("Motoriduttore")), D([-2, 0], [2, 0], -0.7), D([-2.62, 0], [-2.62, h0], 0.5)];
  S.forEach((s) => { const k = `${tx("Campata")} ${String(r1(s.len)).replace(".", dec)} m · Ø ${s.mm} mm (${s.name})`; const e = (K as any)._m ?? ((K as any)._m = new Map<string, number>()); e.set(k, (e.get(k) ?? 0) + 1); });
  for (const [k, c] of (K as any)._m as Map<string, number>) K.add("mach", k, c, TT("wk_uPcs"));
  K.add("mach", tx("Torre con due ruote motrici"), n, TT("wk_uPcs")); K.add("mach", tx("Torre centrale (punto pivot)"), 1, TT("wk_uPcs"));
  if (o.oh > 0) K.add("mach", `${tx("Sbalzo finale")} ${String(r1(o.oh)).replace(".", dec)} m`, 1, TT("wk_uPcs"));
  if (o.gun > 0) K.add("mach", tx("Irrigatore finale"), 1, TT("wk_uPcs"));
  return K.out([{ title: `${tx("Composizione delle campate")}${ex > 1 ? ` · ${tx("altezze ×{k}", { k: ex })}` : ""}`, items: A }, { title: tx("Campata tipo"), items: B }, { title: tx("Torre tipo"), items: Tw }],
    [tx("Schema tipo: carpenteria, tubi, tiranti e altezza libera secondo i disegni del costruttore del pivot."), tx("La piazzola di fondazione del centro è nella tavola seguente."), ...(o.solar ? [o.solar] : [])],
    [[tx("Raggio"), String(r1(o.r)), "m"], [tx("Torri"), String(n), ""], [tx("Portata"), String(r1(o.q)), "m³/h"], [tx("Pressione al centro"), String(r1(o.bar)), "bar"], [tx("Colonna montante"), `DN ${o.riser}`, ""], [tx("Potenza"), String(r1(o.kw)), "kW"]]);
}

// ---- DIGA IN TERRA: sezione maestra, sezione lungo l'asse, pianta del corpo
export type DamDraw = { name: string; zBed: number; zFsl: number; zCrest: number; b: number; up: number; dn: number; profile: number[][] | null; lenM: number; trD: number; trW: number; spW: number; spL: number; stripM: number;
  vol: number; areaHa: number; embank: number; strip: number; trench: number; spill: number; dig: number; borrow: number; foot: number; days: number; sp?: { end: 0 | 1 | null; prof: number[][]; L: number; bw: number; y: number; name: string; lining: string; q: number } };
export function damSheet(o: DamDraw, notes: string[], tx: Tx, TT: (k: string) => string, dec: string): WkSheet[] {
  const K = mkKit(tx, TT, dec), { M, D } = K, H = o.zCrest - o.zBed, hw = o.zFsl - o.zBed, fb = o.zCrest - o.zFsl, z = (v: number) => String(r1(v)).replace(".", dec), sl = (v: number) => `1:${String(r1(v)).replace(".", dec)}`;
  const xu = -o.b / 2 - o.up * H, xd = o.b / 2 + o.dn * H, tw = o.trW / 2, m = Math.max(4, H);
  // sezione maestra: monte a sinistra
  const A: any[] = [Pg([[xu, 0], [-o.b / 2, H], [o.b / 2, H], [xd, 0], [xd, -o.stripM], [xu, -o.stripM]], EARTH, "k"), Pg([[-tw - o.trD * 0.5, -o.stripM], [tw + o.trD * 0.5, -o.stripM], [tw, -o.stripM - o.trD], [-tw, -o.stripM - o.trD]], CLAY, "k"),
    G(xu - m * 1.2, xu), G(xd, xd + m * 1.2), W(xu - m * 1.2, -o.b / 2 - o.up * fb, hw), Lg([[xu, 0], [xd, 0]], "h"),
    D([-o.b / 2, H], [o.b / 2, H], Math.max(0.5, H * 0.12), M(o.b, 1)), D([xu, -o.stripM - o.trD], [xd, -o.stripM - o.trD], -Math.max(0.6, H * 0.16), M(xd - xu, 1)),
    D([xd + m * 0.35, 0], [xd + m * 0.35, H], 0.01, `H ${M(H, 1)}`), D([xu - m * 0.7, 0], [xu - m * 0.7, hw], 0.01, M(hw, 1)), D([-o.b / 2 - o.up * fb - m * 0.12, hw], [-o.b / 2 - o.up * fb - m * 0.12, H], 0.01, " "), Tt(-o.b / 2 - o.up * fb - m * 0.18, hw + fb * 0.5 - H * 0.02, `${TT("wk_fb")} ${M(fb, 1)}`, 2.4, "r"),
    D([-tw - o.trD * 0.5 - 0.4, -o.stripM - o.trD], [-tw - o.trD * 0.5 - 0.4, -o.stripM], 0.01, M(o.trD, 1)), D([-tw, -o.stripM - o.trD], [tw, -o.stripM - o.trD], -0.25, M(o.trW, 1)),
    Tt((xu - o.b / 2) / 2 - 0.5, H / 2 + 0.6, sl(o.up), 3, "r"), Tt((xd + o.b / 2) / 2 + 0.5, H / 2 + 0.6, sl(o.dn), 3, "l"),
    Ld([0, -o.stripM - o.trD / 2], [xd * 0.55, -o.stripM - o.trD * 0.8], tx("Taglione")), Tt(0, H * 0.3, tx("Rilevato compattato"), 2.8), Tt(o.b / 2 + 0.4, H + 0.5, `${z(o.zCrest)} ${tx("m s.l.m.")}`, 2.4, "l"), Tt(xu - m * 1.15, hw + 0.4, `${z(o.zFsl)}`, 2.4, "l")];
  // lungo l'asse: solo il tratto dove serve la diga, con un margine
  const P0 = (o.profile ?? []).filter((p) => p.length >= 2), B: any[] = []; let prof: P2[] = [];
  if (P0.length > 2) { const i0 = P0.findIndex((p) => p[1] < o.zCrest), i1 = P0.length - 1 - [...P0].reverse().findIndex((p) => p[1] < o.zCrest); prof = P0.slice(Math.max(0, i0 - 1), Math.min(P0.length, i1 + 2)).map((p) => [p[0], p[1]] as P2); }
  if (prof.length > 2) {
    const x0 = prof[0][0], Lx = prof[prof.length - 1][0] - x0, ex = Math.max(1, Math.min(10, Math.round(Lx / (H * 5)))), q = prof.map(([a, b]) => [a - x0, Math.min(b, o.zCrest + 2) - o.zBed] as P2), Y = (v: number) => v * ex, body = q.filter((p) => p[1] <= H);
    const xa = body[0][0], xb = body[body.length - 1][0], side = o.sp ? o.sp.end : 1, xs = side === 0 ? xa - 5 - o.spW : xb + 5, xe = xs + o.spW;   // troppo pieno sempre oltre il coronamento, mai sul rilevato
    B.push(Pg([...body.map((p) => [p[0], Y(p[1])] as P2), [xb, Y(H)], [xa, Y(H)]], EARTH, "k"), Pg([...body.map((p) => [p[0], Y(p[1])] as P2), ...body.slice().reverse().map((p) => [p[0], Y(p[1] - o.trD)] as P2)], CLAY, "t"),
      Lg(q.map((p) => [p[0], Y(p[1])] as P2)), W(xa + (xb - xa) * 0.06, xb - (xb - xa) * 0.06, Y(hw)), D([xa, Y(H)], [xb, Y(H)], Y(H) * 0.14 + 0.5, M(xb - xa, 0)), D([q.reduce((a, p) => (p[1] < a[1] ? p : a), q[0])[0], Y(Math.min(...q.map((p) => p[1])))], [q.reduce((a, p) => (p[1] < a[1] ? p : a), q[0])[0], Y(H)], 0.01, `H ${M(H, 1)}`));
    if (side != null) B.push(Lg([[xs, Y(H)], [xs, Y(hw)], [xe, Y(hw)], [xe, Y(H)]], "h"), Ld([(xs + xe) / 2, Y(hw)], [side === 0 ? xs - Lx * 0.02 : xe + Lx * 0.02, Y(H) * 1.25 + 1], `${tx("Sfioratore")} ${M(o.spW, 0)}`));
    // la pianta segue l'altezza vera del rilevato in ogni punto
    const half = (h: number, s: number) => o.b / 2 + s * Math.max(0, H - h);
    const upS = body.map((p) => [p[0], half(p[1], o.up)] as P2), dnS = body.map((p) => [p[0], -half(p[1], o.dn)] as P2), Pn: any[] = [Pg([...upS, ...dnS.slice().reverse()], [240, 232, 214], "k"), R(xa, -o.b / 2, xb - xa, o.b, "k"), Lg([[xa - Lx * 0.03, 0], [xb + Lx * 0.03, 0]], "cl")];
    for (let i = 1; i < body.length - 1; i += Math.max(1, Math.round(body.length / 18))) Pn.push(Lg([[body[i][0], o.b / 2], [body[i][0], upS[i][1]]], "t"), Lg([[body[i][0], -o.b / 2], [body[i][0], dnS[i][1]]], "t"));
    const yU = Math.max(...upS.map((p) => p[1])), yD = Math.min(...dnS.map((p) => p[1])), xm = body.reduce((a, p) => (p[1] < a[1] ? p : a), body[0])[0];
    const lS = Math.min(o.spL, Math.max(40, (yU - yD) * 1.2));
    if (side != null) Pn.push(R(xs, -o.b / 2 - lS, xe - xs, o.b + lS, "h"), Tt((xs + xe) / 2, -o.b / 2 - lS - 1.5, tx("Sfioratore"), 2.4), D([xs, -o.b / 2 - lS], [xe, -o.b / 2 - lS], -Math.max(3, lS * 0.12)));
    Pn.push(Tt((xa + xb) / 2, yU + 2, tx("Monte (acqua)"), 2.8), Tt((xa + xb) / 2, yD - 2.5, tx("Valle"), 2.8), D([xa - Lx * 0.05, yD], [xa - Lx * 0.05, yU], 0.01, M(yU - yD, 1)), Cut([[xm - Lx * 0.08, yU + 4], [xm - Lx * 0.08, yD - 4]]));
    const views = [{ title: `${tx("Sezione maestra")} A-A`, items: A }, { title: `${tx("Sezione lungo l'asse")}${ex > 1 ? ` · ${tx("altezze ×{k}", { k: ex })}` : ""}`, items: B }, { title: tx("Pianta del corpo diga"), items: Pn }];
    if (o.sp) {   // scolo: profilo dal rilievo e sezione tipo
      const p = o.sp.prof, L = p[p.length - 1][0], lo = p[p.length - 1][2], dz = Math.max(...p.map((a) => a[1])) - lo, k = Math.max(1, Math.min(10, Math.round(L / (dz * 6)))), T = (v: number) => (v - lo) * k;
      const gr = p.map((a) => [a[0], T(a[1])] as P2), bd = p.map((a) => [a[0], T(a[2])] as P2), y = o.sp.y, hc = y + 0.5, w = o.sp.bw / 2;
      views.push({ title: `${tx("Profilo dello scolo")}${k > 1 ? ` · ${tx("altezze ×{k}", { k })}` : ""}`, items: [Pg([...gr, ...bd.slice().reverse()], EARTH, "t"), Lg(gr, "t"), Lg(bd), D([0, 0], [L, 0], -Math.max(2, dz * k * 0.14), M(L, 0)), D([L, T(lo)], [L, T(p[0][2])], -0.01 - L * 0.03, M(p[0][2] - lo, 1)), Tt(0, T(p[0][2]) + dz * k * 0.12 + 1, `${z(p[0][2])} ${tx("m s.l.m.")}`, 2.4, "l")] },
        { title: tx("Sezione tipo dello scolo"), items: [Pg([[-w - 1.5 * y, y], [w + 1.5 * y, y], [w, 0], [-w, 0]], WATER, "t"), Lg([[-w - 1.5 * hc - 1.5, hc], [-w - 1.5 * hc, hc], [-w, 0], [w, 0], [w + 1.5 * hc, hc], [w + 1.5 * hc + 1.5, hc]]), D([-w, 0], [w, 0], -0.5, M(2 * w, 1)), D([0, 0], [0, y], 0.01, M(y, 1)), Tt(w + 0.75 * hc + 0.4, hc * 0.35, "1:1" + dec + "5", 2.6, "l"), Tt(0, hc + 0.5, o.sp.lining, 2.4)] });
      notes = [...notes, `${tx("Troppo pieno e scolo")}: ${o.sp.name.toLowerCase()}, ${tx("portata")} ${String(r1(o.sp.q)).replace(".", dec)} m³/s.`];
    }
    return fin(views);
  }
  return fin([{ title: tx("Sezione maestra"), items: A }]);
  function fin(views: WkSheet["views"]): WkSheet[] {
    K.add("civ", tx("Scotico"), Math.round(o.strip), "m³"); K.add("civ", `${tx("Taglione")} · ${tx("scavo e riempimento in terra argillosa compattata")}`, Math.round(o.trench), "m³"); K.add("civ", tx("Rilevato compattato"), Math.round(o.embank), "m³"); K.add("civ", `${tx("Sfioratore")} · ${tx("Scavo").toLowerCase()}`, Math.round(o.spill), "m³");
    K.add("civ", tx("Scavo dentro l'invaso"), Math.round(o.dig), "m³"); K.add("civ", tx("Terra da cava, in banco"), Math.round(o.borrow), "m³"); K.add("civ", tx("Protezione del paramento di monte in pietrame (0,30 m)"), Math.round(o.lenM * Math.sqrt(1 + o.up * o.up) * H * 0.55 * 0.3), "m³");
    const qty: [string, string, string][] = [[tx("Invaso"), n0(o.vol), "m³"], [tx("Specchio"), String(r2(o.areaHa)), "ha"], [tx("Coronamento"), z(o.zCrest), tx("m s.l.m.")], [tx("Massimo invaso"), z(o.zFsl), tx("m s.l.m.")], [tx("Lunghezza"), n0(o.lenM), "m"], [tx("Rilevato compattato"), n0(o.embank), "m³"], [tx("Corpo della diga"), n0(o.foot), "m²"]], s1 = K.out(views.slice(0, 2), notes, qty);
    // la pianta ha una tavola sua (corpo lungo e stretto); il computo resta con la prima
    return views.length > 2 ? [s1, { ...s1, views: views.slice(2), bom: { ...s1.bom, rows: [] } }] : [s1];
  }
}

// ---- INVASO O LAGO DISEGNATO: forma vera in pianta, sezione sul lato lungo
export function pondSheet(o: { ring: P2[]; areaM2: number; depth: number; natural: boolean; name: string }, tx: Tx, TT: (k: string) => string, dec: string): WkSheet {
  const K = mkKit(tx, TT, dec), { M, D } = K, s = 2.5, fb = 0.5;
  // asse lungo per componenti principali: la forma si ruota per stare in orizzontale
  const cx = o.ring.reduce((a, p) => a + p[0], 0) / o.ring.length, cy = o.ring.reduce((a, p) => a + p[1], 0) / o.ring.length; let xx = 0, yy = 0, xy = 0;
  for (const p of o.ring) { const a = p[0] - cx, b = p[1] - cy; xx += a * a; yy += b * b; xy += a * b; }
  const th = 0.5 * Math.atan2(2 * xy, xx - yy), c = Math.cos(-th), sn = Math.sin(-th), q = o.ring.map((p) => [(p[0] - cx) * c - (p[1] - cy) * sn, (p[0] - cx) * sn + (p[1] - cy) * c] as P2);
  const x0 = Math.min(...q.map((p) => p[0])), x1 = Math.max(...q.map((p) => p[0])), y0 = Math.min(...q.map((p) => p[1])), y1 = Math.max(...q.map((p) => p[1])), Lx = x1 - x0, Ly = y1 - y0;
  let per = 0; for (let i = 0; i < q.length; i++) { const b = q[(i + 1) % q.length]; per += Math.hypot(b[0] - q[i][0], b[1] - q[i][1]); }
  // taglio alla mezzeria: tratto d'acqua più lungo sulla retta y = ym
  const ym = (y0 + y1) / 2, xs: number[] = []; for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length]; if ((a[1] - ym) * (b[1] - ym) < 0) xs.push(a[0] + ((ym - a[1]) / (b[1] - a[1])) * (b[0] - a[0])); }
  xs.sort((a, b) => a - b); let sa = x0, sb = x1; if (xs.length >= 2) { let bst = -1; for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > bst) { bst = xs[i + 1] - xs[i]; sa = xs[i]; sb = xs[i + 1]; } }
  // profondità massima che dà quella media con sponde 1:2,5
  let dm = o.depth || 1; const mean = (d: number) => d - (per * s * d * d) / (2 * o.areaM2) + (Math.PI * s * s * d ** 3) / (3 * o.areaM2); for (let k = 0; k < 60 && mean(dm) < (o.depth || 1) && dm < 12; k++) dm += 0.1; dm = r1(dm);
  const Lc = sb - sa, inset = Math.min(Lc * 0.4, s * dm), pl: any[] = [Pg(q, WATER, "k")];
  const mx = q.reduce((a, p) => a + p[0], 0) / q.length, k1 = Math.max(0.2, 1 - (2 * s * dm) / Math.max(1, Math.min(Lx, Ly)));
  if (!o.natural) pl.push(Pg(q.map((p) => [mx + (p[0] - mx) * k1, ym + (p[1] - ym) * k1] as P2), null, "h"));
  pl.push(D([x0, y0], [x1, y0], -Math.max(2, Ly * 0.08), M(Lx, 1)), D([x0, y0], [x0, y1], Math.max(2, Lx * 0.03), M(Ly, 1)), Cut([[sa - Lx * 0.03, ym], [sb + Lx * 0.03, ym]]), Tt(mx, ym + Ly * 0.12, `${String(r2(o.areaM2 / 1e4)).replace(".", dec)} ha`, 3.2));
  const ex = Math.max(1, Math.min(20, Math.round(Lc / (dm * 12)))), Y = (v: number) => v * ex, sec: any[] = [Pg([[0, 0], [Lc, 0], [Lc - inset, -Y(dm)], [inset, -Y(dm)]], WATER, "k"), W(0, Lc, 0), D([Lc / 2, -Y(dm)], [Lc / 2, 0], 0.01, M(dm, 1)), D([0, 0], [Lc, 0], Y(dm) * 0.5 + 1, M(Lc, 1))];
  if (!o.natural) { const cr = 3, f = Y(fb); sec.push(Pg([[-cr - 2 * fb * s, 0], [-cr - fb * s, f], [-fb * s, f], [0, 0]], EARTH, "k"), Pg([[Lc + cr + 2 * fb * s, 0], [Lc + cr + fb * s, f], [Lc + fb * s, f], [Lc, 0]], EARTH, "k"), G(-cr - 2 * fb * s - Lc * 0.04, -cr - 2 * fb * s), G(Lc + cr + 2 * fb * s, Lc + cr + 2 * fb * s + Lc * 0.04), Tt(inset * 0.4, -Y(dm) * 0.55, `1:${String(s).replace(".", dec)}`, 2.6, "l"), Ld([Lc + fb * s + 1, f], [Lc + cr, f + Y(dm) * 0.5], `${TT("wk_fb")} ${M(fb)}`)); }
  else sec.push(G(-Lc * 0.05, 0), G(Lc, Lc * 1.05));
  const vol = o.areaM2 * (o.depth || 0), liner = Math.round(o.areaM2 * (1 + 0.02) + per * (fb * s + 1.5));
  if (!o.natural) { K.add("civ", tx("Scavo"), Math.round(vol), "m³"); K.add("civ", TT("res_liner"), liner, "m²"); K.add("civ", TT("wk_bmGeotex"), liner, "m²"); K.add("civ", tx("Argine perimetrale"), Math.round(per * (3 * fb + 2 * s * fb * fb)), "m³"); }
  return K.out([{ title: tx("Pianta"), items: pl }, { title: `${tx("Sezione")} A-A${ex > 1 ? ` · ${tx("altezze ×{k}", { k: ex })}` : ""}`, items: sec }],
    [o.natural ? tx("Specchio d'acqua esistente: forma dal contorno disegnato, fondo schematico dalla profondità media.") : tx("Vasca in scavo con sponde 1:2,5, argine perimetrale di 0,5 m e telo impermeabile: profondità massima ricavata da quella media."), tx("Prima dello scavo servono rilievo topografico e prove sul terreno.")],
    [[tx("Superficie"), String(r2(o.areaM2 / 1e4)), "ha"], [tx("Perimetro"), n0(per), "m"], [tx("Profondità media"), String(r1(o.depth)), "m"], [tx("Profondità massima"), String(dm), "m"], [tx("Volume"), n0(vol), "m³"]]);
}

// ---- EDIFICIO: pianta con assi e pilastri, sezione trasversale, prospetto lungo
type BSpec = { h: number; sys: "steel" | "wall" | "open"; door: number; note?: string };
const B_SPEC: Record<BKind, BSpec> = { grain: { h: 6, sys: "steel", door: 5, note: "Pavimento rialzato di 0,30 m e barriera al vapore: il grano va tenuto asciutto e ventilato." }, hay: { h: 6, sys: "open", door: 0, note: "Lati aperti per la ventilazione; distanza dagli altri edifici per il rischio d'incendio." }, dry: { h: 5, sys: "steel", door: 4 }, shed: { h: 5, sys: "open", door: 0 },
  pack: { h: 6, sys: "steel", door: 4 }, cold: { h: 5, sys: "steel", door: 3, note: "Pareti e copertura in pannelli isolanti da 100–120 mm, porte frigorifere e pavimento isolato." }, box: { h: 5, sys: "steel", door: 4 }, fert: { h: 5, sys: "steel", door: 4, note: "Concimi in sacchi su pedane, lontano dall'umidità e separati da gasolio e fitofarmaci." },
  chem: { h: 3, sys: "wall", door: 1.2, note: "Pavimento a tenuta con soglia di contenimento, aerazione, armadi chiusi a chiave, doccia e lavaocchi vicini." }, mach: { h: 5, sys: "open", door: 0 }, shop: { h: 5, sys: "steel", door: 4 }, fuel: { h: 4, sys: "open", door: 0, note: "Serbatoio in vasca di contenimento a tenuta pari almeno al suo volume, a 15 m dagli altri edifici, con estintori." },
  office: { h: 3, sys: "wall", door: 1 }, staff: { h: 3, sys: "wall", door: 1 }, gate: { h: 3, sys: "wall", door: 0.9 }, extra: { h: 4, sys: "steel", door: 3 } };
export function buildingSheet(o: { kind: BKind; name: string; w: number; l: number; why?: string }, tx: Tx, TT: (k: string) => string, dec: string): WkSheet {
  const K = mkKit(tx, TT, dec), { M, D } = K, S = B_SPEC[o.kind] ?? B_SPEC.extra, w = o.w, L = o.l, H = S.h, wall = S.sys === "wall", nB = Math.max(1, Math.round(L / (wall ? 4 : 6))), bay = L / nB, nW = w > 22 ? Math.ceil(w / 20) : 1, slope = 0.12, hR = H + (w / 2) * slope, t = wall ? 0.3 : 0.12, pl = wall ? 0.6 : r1(Math.max(1, Math.min(2.4, 0.7 + (w / nW) * 0.05))), hp = wall ? 0.4 : 0.5;
  const dW = Math.min(S.door || 0, w * 0.6), Ax = (i: number) => i * bay, A: any[] = [];
  // pianta: lato lungo in orizzontale
  if (S.sys === "open") A.push(R(0, 0, L, w, "h")); else A.push(R(0, 0, L, w), R(t, t, L - 2 * t, w - 2 * t, "t"));
  const cols: P2[] = []; for (let i = 0; i <= nB; i++) for (let j = 0; j <= nW; j++) if (j === 0 || j === nW || !wall) cols.push([Ax(i), (w * j) / nW]);
  if (!wall) cols.forEach(([a, b]) => A.push(R(a - pl / 2, b - pl / 2, pl, pl, "h"), R(a - 0.15, b - 0.15, 0.3, 0.3, "eq"))); else A.push(R(-0.15, -0.15, L + 0.3, w + 0.3, "h"));
  for (let i = 0; i <= nB; i++) { A.push(Lg([[Ax(i), -Math.max(1.2, w * 0.08)], [Ax(i), w + Math.max(1.2, w * 0.08)]], "cl"), Tt(Ax(i), w + Math.max(1.8, w * 0.12), String(i + 1), 2.8)); }
  [0, w].forEach((y, j) => A.push(Lg([[-Math.max(1.2, w * 0.08), y], [L + Math.max(1.2, w * 0.08), y]], "cl"), Tt(-Math.max(1.8, w * 0.12), y, j ? "B" : "A", 2.8)));
  if (dW > 0) A.push(R(L - t - 0.02, w / 2 - dW / 2, t + 0.04, dW, "wh"), Lg([[L, w / 2 - dW / 2], [L + (wall ? dW : 0.4), w / 2 - dW / 2]], "t"), Tt(L + 0.5, w / 2, `${String(r1(dW)).replace(".", dec)} m`, 2.4, "l"));
  if (nB > 1) A.push(D([0, 0], [bay, 0], -Math.max(1.2, w * 0.09), M(bay)));
  A.push(D([0, 0], [L, 0], -Math.max(2, w * 0.16), M(L)), D([0, 0], [0, w], Math.max(2.4, w * 0.2), M(w)), Tt(L / 2, w / 2, `${n0(w * L)} m²`, 3.4), Cut([[L * 0.3, w + Math.max(2.4, w * 0.18)], [L * 0.3, -Math.max(2.6, w * 0.22)]]));
  // sezione trasversale
  const zF = o.kind === "grain" ? 0.3 : 0.15, sl0 = 0.2, B: any[] = [G(-w * 0.15 - 1.5, 0), G(w, w * 1.15 + 1.5), R(0, zF - sl0, w, sl0, "conc"), R(0, zF - sl0 - 0.2, w, 0.2, "lean")];
  for (let j = 0; j <= nW; j++) { const xc = (w * j) / nW; B.push(R(xc - pl / 2, -1 - (wall ? 0 : 0.0), pl, hp, "conc"), R(xc - (wall ? 0.15 : 0.2), -1 + hp, wall ? 0.3 : 0.4, 1 - hp + zF - sl0 + 0.001, "conc")); if (wall) { if (j === 0) B.push(R(0, zF, t, H - zF, "conc")); if (j === nW) B.push(R(w - t, zF, t, H - zF, "conc")); } else { const top = H + Math.min(xc, w - xc) * slope; B.push(R(xc - 0.15, zF, 0.3, top - zF, "eq")); } }
  const ov = wall ? 0.5 : 0.6; B.push(Lg([[-ov, H - ov * slope], [w / 2, hR], [w + ov, H - ov * slope]]), Lg([[-ov, H - ov * slope + 0.15], [w / 2, hR + 0.15], [w + ov, H - ov * slope + 0.15]]));
  if (!wall) B.push(Lg([[0, H - 0.45], [w / nW / 2, H - 0.45 + (nW === 1 ? (w / 2) * slope : (w / nW / 2) * slope)]], "t"), Lg([[w, H - 0.45], [w - w / nW / 2, H - 0.45 + (nW === 1 ? (w / 2) * slope : (w / nW / 2) * slope)]], "t"));
  B.push(D([w + ov + 1.4, 0], [w + ov + 1.4, H], 0.01, M(H)), D([-ov - 0.6, 0], [-ov - 0.6, hR], 0.01, M(hR)), D([0, -1], [w, -1], -0.9, M(w)), D([-pl / 2, -1], [pl / 2, -1], -0.3, M(pl)), D([w + pl / 2 + 1.4, -1], [w + pl / 2 + 1.4, 0], 0.01, M(1, 1)), Tt(w * 0.72, H + w * 0.28 * slope + 0.55, `${n0(slope * 100)}%`, 2.6), ...(w >= 12 ? [Ld([w * 0.35, zF - 0.1], [w * 0.42, zF + Math.min(H * 0.3, w * 0.25)], tx("Pavimento in calcestruzzo {s} cm", { s: 20 }))] : []));
  // prospetto sul lato lungo
  const C2: any[] = [G(-2, L + 2), R(0, 0, L, H, S.sys === "open" ? "h" : "k"), R(-0.6, H, L + 1.2, hR - H + 0.15)];
  for (let i = 0; i <= nB; i++) C2.push(wall ? Lg([[Ax(i), 0], [Ax(i), 0.01]], "t") : R(Ax(i) - 0.15, 0, 0.3, H, "eq"));
  if (S.sys !== "open") for (let i = 0; i < nB; i++) C2.push(wall ? R(Ax(i) + bay / 2 - 0.6, 1, 1.2, 1.2, "m") : R(Ax(i) + bay * 0.25, H - 1.3, bay * 0.5, 0.8, "m"));
  C2.push(D([0, 0], [L, 0], -1, M(L)), D([L + 2, 0], [L + 2, H], 0.01, M(H)));
  const nC = cols.length, per = 2 * (w + L), fc = wall ? per * 0.6 * 0.4 + per * 0.3 * 0.6 : nC * (pl * pl * hp + 0.4 * 0.4 * (1 - hp)), slab = w * L * sl0, roof = Math.round((L + 1.2) * (w + 2 * ov) * Math.sqrt(1 + slope * slope)), walls = S.sys === "open" ? 0 : Math.round(per * H + w * (hR - H) - dW * Math.min(H * 0.8, 4));
  K.add("civ", tx("Scavo delle fondazioni"), r1(fc * 2.2), "m³"); K.add("civ", TT("wk_qLean"), r1(wall ? per * 0.8 * 0.1 : nC * (pl + 0.2) ** 2 * 0.1), "m³"); K.add("civ", `${TT("wk_qConc")} · ${wall ? tx("cordoli di fondazione") : tx("plinti e colletti")}`, r1(fc), "m³"); K.add("civ", `${TT("wk_qConc")} · ${tx("pavimento")}`, r1(slab), "m³"); K.add("civ", TT("wk_qSteel"), Math.round(fc * 80 + slab * 35), "kg"); K.add("civ", tx("Sottofondo in ghiaia 20 cm"), r1(w * L * 0.2), "m³");
  if (!wall) K.add("mach", tx("Carpenteria metallica"), Math.round(w * L * (w > 22 ? 32 : 26)), "kg"); K.add("mach", tx("Copertura in pannelli"), roof, "m²"); if (walls > 0) K.add(wall ? "civ" : "mach", wall ? tx("Muratura") : tx("Pareti in pannelli"), walls, "m²"); if (dW > 0) K.add("mach", `${wall ? tx("Porta") : tx("Portone")} ${String(r1(dW)).replace(".", dec)} m`, 1, TT("wk_uPcs")); if (wall) K.add("mach", tx("Finestre"), nB * 2, TT("wk_uPcs"));
  return K.out([{ title: tx("Pianta"), items: A }, { title: `${tx("Sezione")} A-A`, items: B }, { title: tx("Prospetto"), items: C2 }],
    [tx("Schema tipo per ingombri, fondazioni e quantità: struttura, plinti e armature vanno calcolati da un tecnico abilitato con vento, sisma e prove sul terreno."), ...(S.note ? [tx(S.note)] : []), ...(o.why ? [o.why] : [])],
    [[tx("Superficie coperta"), n0(w * L), "m²"], [tx("Altezza alla gronda"), String(H), "m"], [tx("Altezza al colmo"), String(r2(hR)), "m"], [wall ? tx("Campate") : tx("Pilastri"), String(wall ? nB : nC), ""], [TT("wk_qConc"), String(r1(fc + slab)), "m³"], [tx("Copertura in pannelli"), n0(roof), "m²"]]);
}

// ---- SESTO D'IMPIANTO di vigneti e frutteti: pianta quotata e sezione della fila con le ali gocciolanti
export function plantingSheet(o: { crop: string; rowSp: number; plantSp: number; lines: number; emSp: number; emQ: number; headland: number; plants: number; rows: number; rowLen: number; ha: number }, tx: Tx, TT: (k: string) => string, dec: string): WkSheet {
  const K = mkKit(tx, TT, dec), { M, D } = K, nR = 4, nP = Math.max(3, Math.min(8, Math.round((o.rowSp * 3) / o.plantSp))), Lr = nP * o.plantSp, rad = Math.min(o.rowSp * 0.32, Math.max(o.plantSp * 0.42, 0.12)), A: any[] = [], off = Math.min(0.6, o.rowSp * 0.12);
  const ly = (j: number) => (o.lines === 1 ? [j * o.rowSp] : [j * o.rowSp - off, j * o.rowSp + off]);
  for (let j = 0; j < nR; j++) { for (const y of ly(j)) { A.push(Lg([[-o.plantSp * 0.6, y], [Lr + o.plantSp * 0.45, y]], "m")); if (o.emSp * nP >= 0.3) for (let x = 0; x < Lr + o.plantSp * 0.4; x += o.emSp) A.push(C(x, y, Math.min(0.06, o.emSp * 0.15), "eq")); }
    for (let i = 0; i <= nP; i++) A.push(C(i * o.plantSp - o.plantSp * 0.0, j * o.rowSp, rad, "t"), C(i * o.plantSp, j * o.rowSp, Math.min(0.08, rad * 0.4), "k")); A.push(Tt(Lr + o.plantSp * 0.5 + rad, j * o.rowSp, String(j + 1), 2.6, "l")); }
  A.push(D([0, 0], [o.plantSp, 0], -Math.max(0.5, o.rowSp * 0.45), M(o.plantSp)), D([0, 0], [0, o.rowSp], Math.max(0.6, o.plantSp * 0.6 + rad), M(o.rowSp)), Ld([o.plantSp * 1.5, ly(2)[0]], [o.plantSp * 1.8, 2 * o.rowSp - o.rowSp * 0.5], `${o.lines} × ${tx("Ala gocciolante")} · ${String(o.emSp).replace(".", dec)} m · ${String(o.emQ).replace(".", dec)} l/h`));
  const hT = Math.max(0.6, Math.min(4, o.rowSp * 0.7)), B: any[] = [G(-o.rowSp * 0.6, o.rowSp * 2.6)];
  for (let j = 0; j < 3; j++) { const x = j * o.rowSp; B.push(Lg([[x, 0], [x, hT * 0.4]]), C(x, hT * 0.68, Math.min(o.rowSp * 0.3, hT * 0.32), "t")); (o.lines === 1 ? [x] : [x - off, x + off]).forEach((q) => B.push(C(q, 0.03, 0.03, "eq"), Pg([[q - 0.28, -0.02], [q + 0.28, -0.02], [q + 0.2, -0.42], [q - 0.2, -0.42]], WATER, "h"))); }
  B.push(D([0, 0], [o.rowSp, 0], -0.8, M(o.rowSp)), D([o.rowSp, 0], [2 * o.rowSp, 0], -0.8, M(o.rowSp)));
  const drip = Math.round(o.rowLen * o.lines);
  K.add("mach", `${tx("Piante")} · ${o.crop}`, o.plants, TT("wk_uPcs")); K.add("pipe", `${tx("Ala gocciolante")} Ø16–20 · ${String(o.emQ).replace(".", dec)} l/h · ${String(o.emSp).replace(".", dec)} m`, drip, "m"); K.add("pipe", tx("Tappi di fine linea"), o.rows * o.lines, TT("wk_uPcs"));
  return K.out([{ title: `${tx("Sesto d'impianto")} · ${o.crop}`, items: A }, { title: tx("Sezione delle file"), items: B }], [tx("Capezzagna di testata {h} m. Il sesto definitivo dipende da varietà, portinnesto e macchine.", { h: String(o.headland).replace(".", dec) })],
    [[tx("Superficie piantata"), String(r2(o.ha)), "ha"], [tx("Filari"), String(o.rows), ""], [tx("Piante"), n0(o.plants), ""], [tx("Piante per ettaro"), n0(1e4 / (o.rowSp * o.plantSp)), ""], [tx("Lunghezza dei filari"), n0(o.rowLen), "m"], [tx("Ala gocciolante"), n0(drip), "m"]]);
}

