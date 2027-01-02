"use client";
// Argus Campo › Tracciatura: picchetti del progetto e lungo le linee, guida sulla traccia, percorso posato, scostamenti.
// Portata da Ceres 80.44 (CantiereView). Tutto resta sul telefono, anche senza rete; in ufficio arriva nei Commenti.
import { useEffect, useMemo, useRef, useState } from "react";
import type * as Leaflet from "leaflet";
import NumInput from "@/components/NumInput";
import { deliver } from "@/lib/fieldExchange";
import { fs, type FieldProject } from "@/lib/fieldstore";
import { asbCsv, asbGpx, bear, deviations, dist, lineLen, onLine, stakeData, stakes, thin, type Asb, type Fix4, type LL, type StakeLn, type StakePt, type Target } from "@/lib/stake";

export type StakeFix = { lat: number; lng: number; acc: number; at: number; alt?: number | null; hdg?: number | null };
type T = (k: string, v?: Record<string, string | number>) => string;
type OrientEvent = DeviceOrientationEvent & { webkitCompassHeading?: number };
type Ask = { requestPermission?: () => Promise<string> };
const buzz = (v: number | number[]) => { try { navigator.vibrate?.(v); } catch { /* */ } };
const r8 = (x: number) => +x.toFixed(8);
const GO = "#1f9d55", WARN = "#ffd43b";

export default function CampoStake({ p, map, L, fix, gpsErr, follow, setFollow, rings, send, sendLabel, flash, onClose, t, fmt }: {
  p: FieldProject; map: Leaflet.Map | null; L: typeof Leaflet | null; fix: StakeFix | null; gpsErr: string; follow: boolean; setFollow: (v: boolean) => void; rings: { name: string; ring: number[][] }[];
  send: ((notes: Record<string, unknown>[]) => Promise<void>) | null; sendLabel: string; flash: (m: string) => void; onClose: () => void; t: T; fmt: (n: number, o?: Intl.NumberFormatOptions) => string;
}) {
  const [asb, setAsb] = useState<Asb | null>(null);
  const [tab, setTab] = useState<"stake" | "path" | "list">("stake"), [fold, setFold] = useState(false);
  const [alSel, setAlSel] = useState(""), [sel, setSel] = useState(""), [free, setFree] = useState<LL | null>(null), [lnSel, setLnSel] = useState(""), [mode, setMode] = useState<"pt" | "cont">("cont");
  const [cmp, setCmp] = useState<number | null>(null), [ask, setAsk] = useState(() => typeof DeviceOrientationEvent !== "undefined" && typeof (DeviceOrientationEvent as unknown as Ask).requestPermission === "function");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null), lay = useRef<Leaflet.LayerGroup | null>(null), posLay = useRef<Leaflet.LayerGroup | null>(null), was = useRef(false), fit = useRef(false);
  const tol = asb?.tol ?? 0.5, step = asb?.step ?? 5, every = asb?.sk ?? 20, trk = asb?.trk ?? null;
  const up = (f: (a: Asb) => Asb) => setAsb((a) => (a ? f(a) : a));

  // ---- archivio sul telefono: anche un percorso a metà si ritrova (in pausa) se l'app si chiude
  useEffect(() => { let on = true;
    (async () => { const k = [p.id, ...(p.was != null ? [p.was] : [])]; let a: Asb = {}; for (const i of k) { const m = await fs.getMeta<{ asb?: Asb }>(`asb:${i}`).catch(() => undefined); if (m?.asb) { a = m.asb; break; } }
      if (!on) return; setAsb(a.trk ? { ...a, trk: { ...a.trk, pause: true } } : a); if (a.trk) { setTab("path"); setLnSel(a.trk.k); setMode(a.trk.mode); } })();
    return () => { on = false; }; // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (asb) fs.setMeta(`asb:${p.id}`, { asb }).catch(() => flash(t("Spazio sul telefono non disponibile"))); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asb, p.id]);

  const D = useMemo(() => stakeData(p, t, rings), [p, t, rings]), lays = useMemo(() => D.L.filter((l) => l.lay), [D]);
  const al = D.L.find((l) => l.k === alSel) ?? null, TG = useMemo<Target[]>(() => (al ? stakes(al, every) : D.T), [al, every, D]);
  const done = useMemo(() => new Set((asb?.pts ?? []).map((r) => r.k)), [asb?.pts]), nDone = TG.filter((x) => done.has(x.k)).length;
  const tg: Target | null = sel === "free" ? (free ? { k: "free", lab: "P", type: t("Punto sulla mappa"), pt: free } : null) : TG.find((x) => x.k === sel) ?? null;
  const me = useMemo<LL | null>(() => (fix ? [fix.lat, fix.lng] : null), [fix]);
  const hdg = cmp ?? fix?.hdg ?? null, d = me && tg ? dist(me, tg.pt) : null, az = me && tg ? bear(me, tg.pt) : null, inTol = d != null && d <= tol;
  const ln = D.L.find((l) => l.k === lnSel) ?? null, on = tab === "path" && ln && me ? onLine(me, ln.pts, fix?.hdg ?? null) : null, onOk = !!on && on.d <= tol;
  const devs = useMemo(() => deviations(asb ?? {}), [asb]), unsent = devs.filter((x) => !x.r.sent).length;
  const n2 = (v: number) => fmt(v, { maximumFractionDigits: 2, minimumFractionDigits: 2 }), m = (v: number) => `${v < 10 ? n2(v) : fmt(v, { maximumFractionDigits: v < 100 ? 1 : 0 })} m`, m0 = (v: number) => `${fmt(Math.round(v))} m`;

  useEffect(() => { const ok = tab === "path" ? onOk : inTol; if (ok && !was.current) buzz([80, 60, 80]); was.current = ok; }, [inTol, onOk, tab]);
  // schermo acceso finché si lavora
  useEffect(() => {
    let off = false, w: { release: () => Promise<void> } | null = null; const wl = (navigator as unknown as { wakeLock?: { request: (k: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    const go = async () => { try { if (wl && document.visibilityState === "visible") { const x = await wl.request("screen"); if (off) x.release().catch(() => {}); else w = x; } } catch { /* */ } };
    go(); document.addEventListener("visibilitychange", go); return () => { off = true; document.removeEventListener("visibilitychange", go); w?.release().catch(() => {}); };
  }, []);
  // bussola: la freccia punta verso il picchetto mentre si gira il telefono
  useEffect(() => {
    let last = 0; const h = (ev: Event) => { const e = ev as OrientEvent; let a: number | null = null; if (e.webkitCompassHeading != null) a = e.webkitCompassHeading; else if ((e.absolute || e.type === "deviceorientationabsolute") && e.alpha != null) a = 360 - e.alpha; if (a == null || !Number.isFinite(a)) return;
      const n = Date.now(); if (n - last < 120) return; last = n; setCmp(Math.round((a + (window.screen?.orientation?.angle ?? 0) + 360) % 360)); };
    window.addEventListener("deviceorientationabsolute", h); window.addEventListener("deviceorientation", h);
    return () => { window.removeEventListener("deviceorientationabsolute", h); window.removeEventListener("deviceorientation", h); };
  }, [ask]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key !== "Escape") return; if (sel || free) { setSel(""); setFree(null); } else if (!trk) onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [sel, free, trk, onClose]);

  // percorso continuo: un punto ogni «passo» metri
  const q4 = (f: StakeFix): Fix4 => [r8(f.lat), r8(f.lng), +f.acc.toFixed(2), f.alt ?? null];
  useEffect(() => { if (!fix || !trk || trk.mode !== "cont" || trk.pause) return; const z = trk.pts[trk.pts.length - 1];
    if (!z || dist([z[0], z[1]], [fix.lat, fix.lng]) >= step) up((a) => (a.trk ? { ...a, trk: { ...a.trk, pts: [...a.trk.pts, q4(fix)] } } : a)); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fix]);

  // ---- mappa
  useEffect(() => { if (!L || !map) return; lay.current = L.layerGroup().addTo(map); posLay.current = L.layerGroup().addTo(map); map.closePopup();
    return () => { lay.current?.remove(); posLay.current?.remove(); lay.current = posLay.current = null; }; }, [L, map]);
  useEffect(() => { if (!map || tab !== "stake") return; const h = (e: Leaflet.LeafletMouseEvent) => { setFree([e.latlng.lat, e.latlng.lng]); setSel("free"); }; map.on("click", h); return () => { map.off("click", h); }; }, [map, tab]);
  useEffect(() => { const g = lay.current; if (!L || !g) return; g.clearLayers();
    const sl = tab === "stake" ? al : tab === "path" ? ln : null; if (sl) L.polyline(sl.pts, { color: "#2ee0a0", weight: 5, opacity: 0.95, interactive: false }).addTo(g);
    for (const r of asb?.ln ?? []) L.polyline(r.p.map((q) => [q[0], q[1]] as LL), { color: "#ff7a00", weight: 4, interactive: false }).addTo(g);
    if (tab !== "path") { const many = TG.length > 60; if (tab === "stake") for (const x of TG) { const s = x.k === sel, dn = done.has(x.k), c = L.circleMarker(x.pt, { radius: s ? 10 : many ? 5 : 7, color: "#fff", weight: 2, fillColor: s ? "#2ee0a0" : dn ? "#16a34a" : "#1769ff", fillOpacity: 1, bubblingMouseEvents: false });
      if (s || !many) c.bindTooltip(`${dn ? "✓ " : ""}${x.lab}`, { permanent: true, direction: "right", offset: [6, 0], className: "campo-lbl" }); c.on("click", () => { setSel(x.k); setFold(false); }).addTo(g); }
      for (const r of asb?.pts ?? []) L.circleMarker(r.p, { radius: 5, color: "#ff7a00", weight: 3, fill: false, interactive: false }).addTo(g); }
    if (free && sel === "free") L.circleMarker(free, { radius: 8, color: "#fff", weight: 2, fillColor: "#f59f00", fillOpacity: 1, interactive: false }).addTo(g);
    if (trk && trk.pts.length > 1) L.polyline(trk.pts.map((q) => [q[0], q[1]] as LL), { color: WARN, weight: 4, dashArray: "4 4", interactive: false }).addTo(g);
  }, [L, map, TG, sel, free, asb, tab, al, ln, done, trk]);
  // posizione in alto, sopra il pannello
  const showAt = (q: LL, z: number) => { if (!map) return; const h = (box.current?.offsetHeight ?? 0) / 2, c = map.project(q, z).add([0, h]); map.setView(map.unproject(c, z), z, { animate: false }); };
  useEffect(() => { const g = posLay.current; if (!L || !g || !map) return; g.clearLayers(); if (!me) return;
    if (hdg != null) L.marker(me, { interactive: false, icon: L.divIcon({ className: "", iconSize: [44, 44], iconAnchor: [22, 22], html: `<svg width="44" height="44" viewBox="-22 -22 44 44" style="transform:rotate(${hdg}deg)"><path d="M0 -21 L7 -9 L-7 -9 Z" fill="#2563eb" stroke="#fff" stroke-width="1.5"/></svg>` }) }).addTo(g);
    const to = tab === "stake" ? tg?.pt : on?.pt, good = tab === "stake" ? inTol : onOk; if (to) L.polyline([me, to], { color: good ? "#2ee0a0" : WARN, weight: 3, interactive: false }).addTo(g);
    if (!fit.current) { fit.current = true; showAt(me, Math.max(map.getZoom(), 18)); } else if (follow) showAt(me, map.getZoom()); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [L, map, me, tg?.k, free, inTol, onOk, hdg, lnSel, tab, follow, fold]);
  const pickTarget = (k: string) => { setSel(k); const x = TG.find((q) => q.k === k); if (x && !me) { setFollow(false); showAt(x.pt, Math.max(map?.getZoom() ?? 18, 18)); } };
  const pickLine = (k: string, set: (k: string) => void) => { set(k); setSel(""); const l = D.L.find((x) => x.k === k); if (l && map) { setFollow(false); map.fitBounds(l.pts, { paddingTopLeft: [30, 80], paddingBottomRight: [60, (box.current?.offsetHeight ?? 0) + 20], maxZoom: 19 }); } };

  // ---- registrazione
  const nearest = (skip: string | null, extra?: string) => { const c = TG.filter((x) => !done.has(x.k) && x.k !== skip && x.k !== extra); if (!c.length) return null; if (!me) return c[0]; return c.map((x) => ({ x, q: dist(me, x.pt) })).sort((a, b) => a.q - b.q)[0].x; };
  const rec = () => { if (!fix || !asb) return; const fr = !tg || tg.k === "free", lab = fr ? `P${(asb.pts ?? []).filter((r) => r.k === "free").length + 1}` : tg.lab;
    const r: StakePt = { k: fr ? "free" : tg.k, r: lab, ty: tg?.type ?? "", d: tg ? [r8(tg.pt[0]), r8(tg.pt[1])] : null, p: [r8(fix.lat), r8(fix.lng)], a: +fix.acc.toFixed(2), z: fix.alt != null ? +fix.alt.toFixed(2) : null, t: new Date(fix.at || Date.now()).toISOString(), ...(al && !fr ? { on: al.lab } : {}) };
    up((a) => ({ ...a, pts: [...(a.pts ?? []).filter((x) => x.k === "free" || x.k !== r.k), r] })); buzz(40);
    flash(tg ? t("Registrato {s}: scostamento {d} m", { s: lab, d: n2(dist(r.p, tg.pt)) }) : t("Punto «{s}» salvato", { s: lab }));
    if (al && !fr) { const nx = nearest(tg.k); setSel(nx?.k ?? tg.k); } else if (fr) { setSel(""); setFree(null); } };   // lungo una linea si passa da soli al picchetto successivo
  const setTrk = (f: (x: NonNullable<Asb["trk"]>) => Asb["trk"]) => up((a) => (a.trk ? { ...a, trk: f(a.trk) } : a));
  const start = () => { if (!ln) return; setFollow(true); up((a) => ({ ...a, trk: { k: ln.k, lab: ln.lab, type: ln.type, mode, pts: fix && mode === "cont" ? [q4(fix)] : [] } })); };
  const stop = () => { if (!trk) return; const ok = trk.pts.length > 1; if (!ok && trk.pts.length && !window.confirm(t("Servono almeno 2 punti: scartare il percorso?"))) return;
    const l = D.L.find((x) => x.k === trk.k), r: StakeLn = { k: trk.k, r: trk.lab, ty: trk.type, d: l ? l.pts.map((q) => [r8(q[0]), r8(q[1])] as LL) : null, p: trk.pts, t: new Date().toISOString() };
    up((a) => ({ ...a, trk: null, ...(ok ? { ln: [...(a.ln ?? []).filter((x) => x.k !== r.k), r] } : {}) })); if (ok) flash(t("Percorso {s} registrato: {n} punti", { s: r.r, n: trk.pts.length })); };
  const drop = (r: StakePt | StakeLn) => { if (window.confirm(t("Eliminare questa registrazione?"))) up((a) => ({ ...a, pts: (a.pts ?? []).filter((x) => x !== r), ln: (a.ln ?? []).filter((x) => x !== r) })); };

  // ---- verso l'ufficio: un commento per percorso, uno per ogni linea picchettata, uno per ogni altro punto
  const toOffice = async () => { if (!send || !asb) return; setBusy(true);
    const out: Record<string, unknown>[] = [], dv = devs.filter((x) => !x.r.sent), stat = (v: (number | null)[]) => { const q = v.filter((x): x is number => x != null); return q.length ? t("Scostamento massimo {a} m, medio {b} m", { a: n2(Math.max(...q)), b: n2(q.reduce((a, b) => a + b, 0) / q.length) }) : ""; };
    const note = (...x: (string | false | undefined)[]) => x.filter(Boolean).join("\n"), acc = (v: number | null) => (v != null ? t("Precisione GPS ±{a} m", { a: fmt(v, { maximumFractionDigits: 1 }) }) : "");
    for (const x of dv.filter((q) => q.kind === "ln")) { const r = x.r as StakeLn, w = thin(r.p.map((q) => [q[0], q[1]] as LL)), c = w[w.length >> 1];
      out.push({ lat: c[0], lng: c[1], acc: x.acc, color: "#ea580c", title: t("Percorso posato {s}", { s: r.r }), path: w.map((q) => [+q[1].toFixed(7), +q[0].toFixed(7)]), note: note(r.ty, x.Ld != null ? t("Lunghezza posata {a} m, di progetto {b} m", { a: fmt(Math.round(x.La!)), b: fmt(Math.round(x.Ld)) }) : m0(x.La!), x.dev != null && t("Scostamento massimo {a} m, medio {b} m", { a: n2(x.dev), b: n2(x.mean!) }), acc(x.acc)) }); }
    const P = dv.filter((q) => q.kind === "pt"), by = new Map<string, typeof P>(); for (const x of P) { const k = (x.r as StakePt).on; if (k) by.set(k, [...(by.get(k) ?? []), x]); }
    for (const [k, v] of by) { const r = v[0].r as StakePt; out.push({ lat: r.p[0], lng: r.p[1], acc: r.a, color: "#16a34a", title: t("Picchetti {s}", { s: k }), note: note(r.ty, t("{n} picchetti registrati", { n: fmt(v.length) }), stat(v.map((x) => x.dev)), acc(Math.max(...v.map((x) => x.acc ?? 0))), ...v.slice(0, 60).map((x) => `${x.lab}: ${x.dev != null ? n2(x.dev) + " m" : "—"}`)) }); }
    for (const x of P) { const r = x.r as StakePt; if (!r.on) out.push({ lat: r.p[0], lng: r.p[1], acc: r.a, color: "#16a34a", title: r.r, note: note(r.ty, x.dev != null && `${t("Scostamento")}: ${n2(x.dev)} m`, acc(r.a)) }); }
    try { await send(out); const now = new Date().toISOString(), S = new Set<unknown>(dv.map((x) => x.r)); up((a) => ({ ...a, pts: (a.pts ?? []).map((r) => (S.has(r) ? { ...r, sent: now } : r)), ln: (a.ln ?? []).map((r) => (S.has(r) ? { ...r, sent: now } : r)) })); } finally { setBusy(false); } };
  const file = async (gpx: boolean) => { if (!asb) return; try { await deliver(`${p.name} - ${t("come costruito")}`, gpx ? asbGpx(asb, p.name) : "\ufeff" + asbCsv(asb), gpx ? "application/gpx+xml" : "text/csv"); } catch { flash(t("File non creato: riprova")); } };

  const num = (lab: string, v: number, k: "tol" | "step" | "sk", min: number) => (<label className="flex items-center gap-2 text-[13px]"><span className="flex-1">{lab}</span>
    <NumInput type="number" data-stake-num={k} value={v} min={min} className="campo-in !w-24 !py-2 text-right" onChange={(e) => { const x = Number(e.target.value); if (x >= min) up((a) => ({ ...a, [k]: x })); }} /><span>m</span></label>);
  const arrow = (<svg width="68" height="68" viewBox="-34 -34 68 68" className="shrink-0"><circle r="31" fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="2" /><g transform={`rotate(${hdg != null ? -hdg : 0})`}><text y="-20" textAnchor="middle" fontSize="10" fontWeight="700" fill="currentColor" opacity=".7">N</text></g>
    {az != null && <g data-stake-arrow={Math.round((az - (hdg ?? 0) + 360) % 360)} transform={`rotate(${(az - (hdg ?? 0)).toFixed(1)})`}><path d="M0 -25 L10 7 L0 0 L-10 7 Z" fill={inTol ? "#fff" : WARN} /></g>}</svg>);
  const read = "flex items-center gap-3 rounded-2xl px-3 py-2.5 text-nabu-cream transition-colors", big = "btn-primary w-full !min-h-[50px] text-[16px] font-bold";
  const sels = "campo-in !py-3 text-[15px]", weak = fix && fix.acc > tol;
  return (
    <div ref={box} data-stake className="absolute inset-x-0 bottom-0 z-[700] max-h-[60dvh] overflow-y-auto rounded-t-[26px] bg-nabu-panel px-4 pt-2.5 shadow-cluster" style={{ paddingBottom: "max(14px, env(safe-area-inset-bottom))" }}>
      <div className="flex items-center gap-2">
        <div className="flex-1 font-brand text-[17px] font-extrabold">{t("Tracciatura")}</div>
        {fix && <span data-stake-gps className={"text-[12px] font-semibold " + (weak ? "text-[#a16207]" : "text-[#15803d]")}>GPS ±{fmt(fix.acc, { maximumFractionDigits: 1 })} m</span>}
        <button type="button" data-stake-fold onClick={() => setFold((f) => !f)} aria-label={t("Riduci o apri il pannello")} className="grid h-9 w-9 place-items-center rounded-full bg-panel"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" style={{ transform: fold ? "rotate(180deg)" : undefined }}><path d="M6 9l6 6 6-6" /></svg></button>
        <button type="button" data-stake-close onClick={onClose} aria-label={t("Chiudi")} className="grid h-9 w-9 place-items-center rounded-full bg-panel text-[18px]">×</button>
      </div>
      {!fold && <div className="mt-2 grid grid-cols-3 gap-1 rounded-xl bg-panel p-1">{([["stake", t("Picchetta")], ["path", t("Percorso")], ["list", `${t("Registrati")}${devs.length ? ` · ${fmt(devs.length)}` : ""}`]] as const).map(([k, l]) => (
        <button key={k} type="button" data-stake-tab={k} disabled={!!trk && k !== "path"} onClick={() => setTab(k)} className={`min-h-[40px] rounded-lg px-1 text-[13px] font-semibold disabled:opacity-40 ${tab === k ? "bg-nabu-green text-nabu-cream" : "text-sage-dark"}`}>{l}</button>))}</div>}

      {tab === "stake" && <div className="mt-2.5 space-y-2.5">
        {!fold && <select data-stake-along value={alSel} onChange={(e) => pickLine(e.target.value, setAlSel)} className={sels} aria-label={t("Lungo")}>
          <option value="">{t("Tutti i punti del progetto")}</option>{D.L.map((l) => <option key={l.k} value={l.k}>{t("Lungo")} {l.lab} · {l.type} · {m0(lineLen(l.pts))}</option>)}</select>}
        {!fold && al && num(t("Un picchetto ogni"), every, "sk", 0.5)}
        {!fold && <div className="flex gap-2"><select data-stake-target value={sel} onChange={(e) => pickTarget(e.target.value)} className={sels + " min-w-0 flex-1"} aria-label={t("Scegli il punto da picchettare")}>
          <option value="">{t("Scegli il punto da picchettare")}</option>{TG.map((x) => <option key={x.k} value={x.k}>{x.lab} · {x.type}{done.has(x.k) ? " ✓" : ""}</option>)}{free && <option value="free">{t("Punto toccato sulla mappa")}</option>}</select>
          <button type="button" data-stake-near disabled={nDone === TG.length} className="btn-ghost shrink-0 !px-3 text-[13px]" onClick={() => { const n = nearest(null); if (n) pickTarget(n.k); }}>{t("Il più vicino")}</button></div>}
        <div data-stake-read={inTol ? "1" : "0"} className={read} style={{ background: inTol ? GO : "#123524" }}>{arrow}
          <div className="min-w-0 flex-1"><div data-stake-dist className="text-[32px] font-extrabold leading-none tabular-nums">{d != null ? m(d) : "—"}</div>
            <div className="mt-1 text-[12.5px] leading-snug opacity-90">{az != null ? <>{tg!.lab} · {t("Direzione {a}° (dal nord)", { a: Math.round(az) })}</> : tg ? gpsErr || t("In attesa del GPS…") : t("Scegli un punto o tocca la mappa")}{inTol ? ` · ${t("dentro la tolleranza")}` : ""}</div></div>
          {TG.length > 0 && <div data-stake-prog className="shrink-0 text-center text-[11px] leading-tight opacity-90"><b className="text-[15px] tabular-nums">{nDone}/{TG.length}</b><br />{t("fatti")}</div>}</div>
        {TG.length > 0 && <div className="h-1.5 overflow-hidden rounded-full bg-panel"><div className="h-full rounded-full bg-nabu-accent transition-all" style={{ width: `${(100 * nDone) / TG.length}%` }} /></div>}
        <button type="button" data-stake-rec disabled={!fix || !asb} className={big} onClick={rec}>{t("Registra qui")}</button>
        {!fold && weak && <p data-stake-weak className="text-justify text-[12px] leading-snug text-[#a16207]">{t("Precisione attuale ±{a} m, tolleranza {t} m: con il GPS del telefono il picchetto è indicativo. Per il centimetro serve un ricevitore RTK.", { a: fmt(fix.acc, { maximumFractionDigits: 1 }), t: fmt(tol) })}</p>}
        {!fold && num(t("Tolleranza"), tol, "tol", 0.01)}
        {!fold && ask && cmp == null && <button type="button" data-stake-compass className="btn-ghost w-full" onClick={() => (DeviceOrientationEvent as unknown as Required<Ask>).requestPermission().then((r) => { setAsk(false); if (r !== "granted") flash(t("Bussola non consentita: la freccia è riferita al nord")); }).catch(() => setAsk(false))}>{t("Attiva la bussola")}</button>}
      </div>}

      {tab === "path" && <div className="mt-2.5 space-y-2.5">
        {!fold && <select data-stake-line value={lnSel} disabled={!!trk} onChange={(e) => pickLine(e.target.value, setLnSel)} className={sels} aria-label={t("Scegli la linea da seguire")}>
          <option value="">{t("Scegli la linea da seguire")}</option>{[...lays, ...D.L.filter((l) => !l.lay)].map((l) => <option key={l.k} value={l.k}>{l.lab} · {l.type} · {m0(lineLen(l.pts))}</option>)}</select>}
        {ln && <div data-stake-follow={onOk ? "1" : "0"} className={read} style={{ background: onOk ? GO : "#123524" }}>
          <svg width="52" height="52" viewBox="-26 -26 52 52" className="shrink-0">{on && (onOk ? <path d="M-14 1 L-4 11 L15 -10" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" /> : <path transform={on.right ? "scale(-1,1)" : undefined} d="M-16 0 H14 M3 -12 L16 0 L3 12" fill="none" stroke={WARN} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />)}</svg>
          <div className="min-w-0"><div data-stake-offs className="text-[19px] font-extrabold leading-tight">{on ? (onOk ? t("Sei sulla traccia") : on.right ? t("Spostati a sinistra di {d}", { d: m(on.d) }) : t("Spostati a destra di {d}", { d: m(on.d) })) : gpsErr || t("In attesa del GPS…")}</div>
            {on && <div data-stake-chain className="text-[13px] opacity-90">{t("{s} dall'inizio, su {l}", { s: m0(on.s), l: m0(on.L) })}</div>}</div></div>}
        {ln && !fold && <p className="text-[11.5px] leading-snug text-sage-dark">{fix?.hdg == null ? t("Da fermo, destra e sinistra valgono guardando dall'inizio verso la fine della linea.") : ""}</p>}
        {!fold && !trk && <div className="grid grid-cols-2 gap-1 rounded-xl bg-panel p-1">{([["cont", t("Continuo")], ["pt", t("Punto per punto")]] as const).map(([k, l]) => <button key={k} type="button" data-stake-mode={k} onClick={() => setMode(k)} className={`min-h-[40px] rounded-lg text-[13px] font-semibold ${mode === k ? "bg-nabu-green text-nabu-cream" : "text-sage-dark"}`}>{l}</button>)}</div>}
        {!fold && mode === "cont" && !trk && num(t("Un punto ogni"), step, "step", 0.5)}
        {!trk ? <button type="button" data-stake-start disabled={!ln || !asb} className={big} onClick={start}>{t("Inizia il percorso posato")}</button> : <div className="grid grid-cols-2 gap-2">
          {trk.mode === "pt" ? <button type="button" data-stake-add disabled={!fix} className="btn-primary !min-h-[46px]" onClick={() => { if (fix) { setTrk((x) => ({ ...x, pts: [...x.pts, q4(fix)] })); buzz(40); } }}>{t("Aggiungi punto")}</button>
            : <button type="button" data-stake-pause className="btn-ghost !min-h-[46px]" onClick={() => setTrk((x) => ({ ...x, pause: !x.pause }))}>{trk.pause ? t("Riprendi") : t("Pausa")}</button>}
          <button type="button" disabled={!trk.pts.length} className="btn-ghost !min-h-[46px]" onClick={() => setTrk((x) => ({ ...x, pts: x.pts.slice(0, -1) }))}>{t("Annulla ultimo")}</button>
          <button type="button" data-stake-stop className="col-span-2 min-h-[50px] rounded-lg bg-[#ea580c] text-[16px] font-bold text-white" onClick={stop}>{t("Fine percorso ({n} punti)", { n: fmt(trk.pts.length) })}</button></div>}
      </div>}

      {tab === "list" && !fold && <div className="mt-2.5 space-y-2.5">
        {!devs.length ? <p className="text-[13px] text-sage-dark">{t("Ancora niente di registrato.")}</p> : <ul data-stake-list className="max-h-[30dvh] divide-y divide-black/5 overflow-y-auto rounded-xl bg-white px-3">{[...devs].sort((a, b) => b.r.t.localeCompare(a.r.t)).map((x) => (
          <li key={x.r.k + x.r.t + x.lab} data-stake-row={x.lab} className="flex items-center gap-2 py-2"><div className="min-w-0 flex-1"><div className="truncate text-[13.5px] font-bold">{x.lab}{x.r.sent ? <span className="ml-1.5 text-[11px] font-semibold text-[#15803d]">✓ {t("Inviato")}</span> : null}</div>
            <div className="truncate text-[11.5px] text-sage-dark">{x.type}{x.kind === "ln" ? ` · ${m0(x.La!)}${x.mean != null ? ` · ${t("medio {b} m", { b: n2(x.mean) })}` : ""}` : ""}{x.acc != null ? ` · ±${fmt(x.acc, { maximumFractionDigits: 1 })} m` : ""}</div></div>
            <b data-stake-dev className={"shrink-0 text-[14px] tabular-nums " + (x.dev == null ? "text-sage" : x.dev > tol ? "text-[#b45309]" : "text-[#15803d]")}>{x.dev != null ? `${n2(x.dev)} m` : "—"}</b>
            <button type="button" aria-label={t("Elimina")} className="h-9 w-7 shrink-0 text-[18px] text-sage" onClick={() => drop(x.r)}>×</button></li>))}</ul>}
        {devs.length > 0 && <p className="text-justify text-[11.5px] leading-snug text-sage-dark">{t("Scostamento: distanza dal punto di progetto o, per i percorsi, distanza massima dal tracciato di progetto.")}</p>}
        {send && <button type="button" data-stake-send disabled={!unsent || busy} className={big} onClick={toOffice}>{sendLabel}{unsent ? ` · ${fmt(unsent)}` : ""}</button>}
        <div className="grid grid-cols-2 gap-2"><button type="button" data-stake-csv disabled={!devs.length} className="btn-ghost !min-h-[46px]" onClick={() => file(false)}>CSV</button><button type="button" data-stake-gpx disabled={!devs.length} className="btn-ghost !min-h-[46px]" onClick={() => file(true)}>GPX</button></div>
      </div>}
    </div>
  );
}
