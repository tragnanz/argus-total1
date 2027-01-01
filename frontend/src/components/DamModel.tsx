"use client";
// Dighe › Modella: l'utente sceglie l'area (rettangolo con misure e rotazione, o poligono libero) e modella
// una vasca arginata: profondità dell'acqua, franco, coronamento, scarpe, fondo in pareggio o scavato.
// Scavo, riporto, bilancio della terra, acqua mese per mese, scorta e copertura si aggiornano subito.
import { useMemo } from "react";
import type * as api from "@/lib/api";
import NumInput from "@/components/NumInput";
import { solve, type PondResult } from "@/lib/pondmodel";
import { simulate, Kpi, Row, WaterChart, MDAYS, DEAD, STRIP_M, BANK, LOOSE, TEAM_M3_DAY, TRUCK_M3 } from "@/components/DamSim";

type Fmt = (n: number, o?: Intl.NumberFormatOptions) => string;
type T = (k: string, v?: Record<string, string | number>) => string;

export const MODEL_DEF: api.DamModelParams = { hw: 3, fb: 0.8, b: 3, sin: 2.5, sout: 2, mode: "bal", cut: 1 };

export default function DamModel({ shape, P, G, busy, err, need, coverTarget, onCoverTarget, onShape, onParams, onDraw, onRefresh, t, fmt, lang, uM, uHa }: {
  shape: api.DamModelShape | null; P: api.DamModelParams; G: api.ModelGround | null; busy: boolean; err: string | null;
  need: api.DamNeed | null | undefined; coverTarget: number; onCoverTarget: (p: number) => void;
  onShape: (s: api.DamModelShape | null) => void; onParams: (p: api.DamModelParams) => void;
  onDraw: (k: "axis" | "poly" | "center") => void; onRefresh: () => void;
  t: T; fmt: Fmt; lang: string; uM: (m: number, dp?: number) => string; uHa: (ha: number, dp?: number) => string;
}) {
  const n0 = (v: number) => fmt(Math.round(v)), n1 = (v: number) => fmt(v, { maximumFractionDigits: 1 });
  const m3 = (v: number) => `${n0(v)} m³`;
  const monS = (i: number) => { try { return new Date(2000, i, 1).toLocaleString(lang, { month: "short" }); } catch { return String(i + 1); } };
  const monL = (i: number) => { try { return new Date(2000, i, 1).toLocaleString(lang, { month: "long" }); } catch { return String(i + 1); } };
  const setP = (patch: Partial<api.DamModelParams>) => onParams({ ...P, ...patch });
  const num = (v: number, set: (x: number) => void, min: number, max: number, step: number, data: string, unit: string, lab: string) => (
    <label className="text-[11px] text-sage-dark">{lab}
      <div className="mt-0.5 flex items-center gap-1">
        <NumInput type="number" min={min} max={max} step={step} value={+v.toFixed(2)} data-dam-model={data}
          onChange={(e) => { const x = Number(e.target.value); if (Number.isFinite(x) && e.target.value !== "") set(Math.max(min, Math.min(max, x))); }}
          className="field-input px-2 py-1.5 text-sm" />
        <span className="shrink-0 text-[11px]">{unit}</span>
      </div>
    </label>);

  const dm = need?.month_m3 && need.month_m3.length === 12 ? need.month_m3 : null;
  const R: PondResult | null = useMemo(() => (G && G.z.length ? solve(G, P) : null), [G, P]);
  const sim = useMemo(() => (G && R ? simulate(R.water, R.wetM2, G.inflow_month_m3, G.rain_m, G.eto_m, dm) : null), [G, R, dm]);
  const net = sim ? (dm ? sim.delivered : Math.max(0, Math.max(...sim.store) - 0.1 * (R?.water ?? 0))) : 0;
  const cover = need?.m3 && sim ? Math.min(999, Math.round((net / need.m3) * 100)) : null;
  // profondità dell'acqua che basta per la copertura richiesta (stessa area, stessi argini)
  const hFor = useMemo(() => {
    if (!G || !need?.m3 || !dm) return null;
    for (let h = 0.5; h <= 15 + 1e-9; h = Math.round((h + 0.25) * 100) / 100) {
      const r = solve(G, { ...P, hw: h });
      const s = simulate(r.water, r.wetM2, G.inflow_month_m3, G.rain_m, G.eto_m, dm);
      if (Math.round((s.delivered / need.m3) * 100) >= coverTarget) return h;
    }
    return -1;
  }, [G, P, need, dm, coverTarget]);

  const tools = (
    <div className="grid grid-cols-3 gap-1.5" data-dam-model-tools>
      <button type="button" className="btn-ghost text-[11px] py-1.5" onClick={() => onDraw("axis")} data-dam-model-draw="axis">▭ {t("Rettangolo sull'asse")}</button>
      <button type="button" className="btn-ghost text-[11px] py-1.5" onClick={() => onDraw("center")} data-dam-model-draw="center">⌖ {t("Rettangolo al centro")}</button>
      <button type="button" className="btn-ghost text-[11px] py-1.5" onClick={() => onDraw("poly")} data-dam-model-draw="poly">⬠ {t("Poligono libero")}</button>
    </div>);

  if (!shape) return (
    <div className="space-y-2" data-dam-model>
      <p className="text-[11px] text-sage-dark leading-snug text-justify">{t("Scegli tu dove mettere l'invaso: traccia l'asse lungo di un rettangolo (due clic), mettine uno al centro della mappa o disegna un poligono. Poi modelli la vasca arginata: profondità dell'acqua, argini, scarpe e fondo, con scavo, riporto e acqua che si aggiornano subito.")}</p>
      {tools}
    </div>);

  // ---- terra e acqua
  const strip = R && G ? (G.area_m2 + R.footOut) * STRIP_M : 0;
  const fillBank = R ? R.fill * BANK : 0;
  const excess = R ? R.cut - fillBank : 0;
  const days = R ? Math.ceil((R.fill + Math.max(0, R.cut - fillBank)) / TEAM_M3_DAY) : 0;
  const trips = R && Math.abs(excess) >= 1 ? Math.ceil((Math.abs(excess) * LOOSE) / TRUCK_M3) : 0;
  const store = sim?.store ?? [];
  const mMax = store.length ? store.indexOf(Math.max(...store)) : 0;
  const usable = (v: number) => Math.max(0, v - DEAD * (R?.water ?? 0));
  const irrDays = dm ? dm.reduce((a, v, i) => a + (v > 0 ? MDAYS[i] : 0), 0) : 0;
  const dayAvg = dm && irrDays ? dm.reduce((a, v) => a + v, 0) / irrDays : 0;
  const best = usable(store[mMax] ?? 0);
  const bestDays = dayAvg > 0 ? best / dayAvg : null;
  const dTxt = (v: number | null) => (v == null ? "–" : v >= 365 ? `${n1(v / 30.4)} ${t("mesi")}` : `${n0(v)} ${t("giorni")}`);
  const short = sim ? sim.short.reduce((a, v) => a + v, 0) : 0;
  const ok = cover != null && cover >= coverTarget;

  return (
    <div className="space-y-3" data-dam-model>
      {tools}
      {/* area */}
      <section className="rounded-lg bg-panel px-2.5 py-2 space-y-2" data-dam-model-shape>
        <div className="flex items-baseline gap-2">
          <div className="flex-1 text-[12px] font-semibold text-brand-darker">{shape.kind === "rect" ? t("Area rettangolare") : t("Area disegnata")}</div>
          <button type="button" className="text-[11px] text-sage-dark hover:underline" onClick={() => onShape(null)}>✕ {t("Togli")}</button>
        </div>
        {shape.kind === "rect" && (
          <div className="grid grid-cols-3 gap-2">
            {num(shape.L, (x) => onShape({ ...shape, L: x }), 20, 3000, 5, "L", "m", t("Lunghezza"))}
            {num(shape.W, (x) => onShape({ ...shape, W: x }), 10, 3000, 5, "W", "m", t("Larghezza"))}
            {num(shape.rot, (x) => onShape({ ...shape, rot: ((x % 180) + 180) % 180 }), 0, 179, 1, "rot", "°", t("Rotazione"))}
          </div>)}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-sage-dark">
          {G && <span data-dam-model-area>{uHa(G.area_m2 / 1e4, 2)} · {t("perimetro {p}", { p: uM(G.perim_m) })} · {t("terreno da {a} a {b}", { a: uM(G.z_min, 1), b: uM(G.z_max, 1) })}</span>}
          {shape.kind === "rect" && <button type="button" className="text-brand-mid" onClick={() => onDraw("center")}>⌖ {t("Sposta al centro della mappa")}</button>}
          {busy && <span className="text-brand-mid">{t("Leggo il terreno…")}</span>}
          {err && !busy && <span className="text-amber-700">{err} <button type="button" className="underline" onClick={onRefresh}>{t("Riprova")}</button></span>}
        </div>
      </section>

      {/* vasca */}
      <section className="rounded-lg bg-panel px-2.5 py-2 space-y-2" data-dam-model-params>
        <div className="text-[12px] font-semibold text-brand-darker">{t("Vasca arginata")}</div>
        <div className="grid grid-cols-2 gap-2">
          {num(P.hw, (x) => setP({ hw: x }), 0.5, 15, 0.1, "hw", "m", t("Profondità dell'acqua"))}
          {num(P.fb, (x) => setP({ fb: x }), 0.3, 2.5, 0.1, "fb", "m", t("Franco sopra l'acqua"))}
          {num(P.b, (x) => setP({ b: x }), 2, 8, 0.5, "b", "m", t("Larghezza del coronamento"))}
          <div className="grid grid-cols-2 gap-1">
            {num(P.sin, (x) => setP({ sin: x }), 1.5, 4, 0.1, "sin", "1:x", t("Scarpa interna"))}
            {num(P.sout, (x) => setP({ sout: x }), 1.5, 4, 0.1, "sout", "1:x", t("Scarpa esterna"))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-1" data-dam-model-mode>
          {([["bal", "Scavo e riporto in pareggio"], ["cut", "Fondo scavato a una profondità"]] as const).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setP({ mode: k })} data-dam-model-mode-opt={k}
              className={"rounded-md px-2 py-1.5 text-[11px] font-semibold leading-tight " + (P.mode === k ? "bg-brand-mid text-white" : "bg-white text-brand-darker")}>{t(l)}</button>))}
        </div>
        {P.mode === "cut" && num(P.cut, (x) => setP({ cut: x }), 0, 15, 0.1, "cut", "m", t("Fondo sotto il punto più basso del terreno"))}
        {R && <p className="text-[11px] text-brand-darker" data-dam-model-levels>{t("Fondo a {f} s.l.m. · acqua a {w} · coronamento a {c}", { f: uM(R.zBottom, 1), w: uM(R.wl, 1), c: uM(R.crest, 1) })}</p>}
      </section>

      {G && R && (<>
        {need?.m3 ? (
          <section className={"rounded-lg px-2.5 py-2 space-y-1.5 border " + (ok ? "border-brand-mid/40 bg-white" : "border-amber-300 bg-amber-50")} data-dam-model-cover>
            <div className="grid grid-cols-[1fr_auto] items-end gap-2">
              <label className="text-[11px] text-sage-dark">{t("Copertura richiesta della stagione irrigua")}
                <div className="mt-0.5 flex items-center gap-1">
                  <NumInput type="number" min={5} max={100} step={5} value={coverTarget} data-dam-model-cover-target
                    onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && e.target.value !== "") onCoverTarget(Math.max(5, Math.min(100, Math.round(v)))); }}
                    className="field-input px-2 py-1.5 text-sm w-24" /><span className="text-[11px]">%</span>
                </div></label>
              <div className="text-right"><div className="text-[10px] text-sage-dark">{t("Copertura con questa vasca")}</div>
                <b className={"text-[18px] tabular-nums " + (ok ? "text-brand-mid" : "text-amber-700")} data-dam-model-cover-val>{cover == null ? "–" : `${fmt(cover)}%`}</b></div>
            </div>
            <p className="text-[12px] text-brand-darker" data-dam-model-cover-txt>
              {hFor == null ? null : hFor < 0
                ? t("Su quest'area neanche 15 m d'acqua bastano per il {p}%: allarga l'area o aggiungi un altro invaso.", { p: String(coverTarget) })
                : t("Per coprire il {p}% della stagione su quest'area basta l'acqua a {h}.", { p: String(coverTarget), h: uM(hFor, 2) })}
              {hFor != null && hFor > 0 && Math.abs(hFor - P.hw) >= 0.05 && (
                <button type="button" className="ml-2 rounded-md bg-brand-darker px-2 py-0.5 text-[11px] font-semibold text-white" onClick={() => setP({ hw: hFor })} data-dam-model-use-h>{t("Usa {h}", { h: uM(hFor, 2) })}</button>)}
            </p>
            {cover != null && cover < coverTarget && G.catch_ha * 1e4 < G.area_m2 * 3 && <p className="text-[11px] text-sage-dark">{t("Il bacino proprio dell'area è piccolo ({c}): la vasca va riempita soprattutto pompando dalla fonte nei mesi umidi.", { c: uHa(G.catch_ha) })}</p>}
          </section>) : null}

        <div className="grid grid-cols-2 gap-1.5" data-dam-model-kpi>
          <Kpi k={t("Acqua invasata")} v={m3(R.water)} s={`${uHa(R.wetM2 / 1e4, 2)} · ${t("profondità media {d}", { d: uM(R.water / Math.max(1, R.wetM2), 1) })}`} />
          <Kpi k={t("Acqua utile in un anno")} v={m3(net)} s={cover != null ? (cover >= 100 ? t("copre il fabbisogno") : t("copre il {p}%", { p: String(cover) })) : t("senza prelievi")} accent={cover != null && !ok ? "amber" : undefined} />
          <Kpi k={t("Scavo")} v={m3(R.cut)} s={t("riporto argini {v}", { v: m3(R.fill) })} />
          <Kpi k={t("Scorta a fine {m}", { m: monL(mMax) })} v={dTxt(bestDays)} s={m3(best)} />
        </div>

        <section className="rounded-lg bg-panel px-2.5 py-2 space-y-2" data-dam-model-earth>
          <div className="text-[12px] font-semibold text-brand-darker">{t("Movimenti terra")}</div>
          <ModelSection G={G} R={R} P={P} t={t} fmt={fmt} />
          <table className="w-full text-[11px] tabular-nums" data-dam-model-earth-table>
            <tbody>
              <Row k={t("Scotico del terreno vegetale ({c} cm su vasca e argini)", { c: String(STRIP_M * 100) })} v={m3(strip)} />
              <Row k={t("Scavo dentro la vasca")} v={m3(R.cut)} b />
              <Row k={t("Riporto: faccia interna degli argini")} v={m3(R.fillIn)} />
              <Row k={t("Riporto: coronamento e scarpa esterna")} v={m3(R.fillOut)} />
              <Row k={t("Riporto compattato, totale")} v={m3(R.fill)} b />
              <Row k={t("Terra in banco che serve per i riporti (calo {p}%)", { p: String(Math.round((BANK - 1) * 100)) })} v={m3(fillBank)} />
              <Row k={excess >= 0 ? t("Terra in avanzo da sistemare") : t("Terra da portare da fuori")} v={m3(Math.abs(excess))} b />
              <Row k={t("Argini: altezza massima / media, lunghezza")} v={`${uM(R.embMax, 1)} / ${uM(R.embMean, 1)} · ${n0(R.embLen)} m`} />
            </tbody>
          </table>
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <div className="rounded-md bg-white px-2 py-1.5"><div className="text-sage-dark text-[10px]">{t("Tempo di lavoro")}</div><b className="text-brand-darker">{t("{n} giorni", { n: n0(days) })}</b><div className="text-[10px] text-sage-dark">{t("una squadra tipo, {v} m³ compattati al giorno", { v: n0(TEAM_M3_DAY) })}</div></div>
            <div className="rounded-md bg-white px-2 py-1.5"><div className="text-sage-dark text-[10px]">{t("Viaggi di camion")}</div><b className="text-brand-darker">{n0(trips)}</b><div className="text-[10px] text-sage-dark">{t("per la terra in avanzo o da portare, da {v} m³", { v: String(TRUCK_M3) })}</div></div>
          </div>
          <p className="text-[10px] text-sage-dark leading-snug text-justify">{t("Fondo piano, sponde interne 1:{i} dal coronamento, argine con coronamento di {b} m e scarpa esterna 1:{o} sul bordo dell'area. Terreno dal rilievo satellitare a {r} m: per il progetto serve il rilievo topografico.", { i: n1(P.sin), b: n1(P.b), o: n1(P.sout), r: n0(G.dem_res_m) })}</p>
        </section>

        <section className="rounded-lg bg-panel px-2.5 py-2 space-y-2" data-dam-model-water>
          <div className="text-[12px] font-semibold text-brand-darker">{t("Volumi d'acqua mese per mese (anno medio)")}</div>
          {sim && <WaterChart inflow={G.inflow_month_m3} rainLake={sim.rainLake} evap={sim.evap} draw={sim.draw} spill={sim.spill} store={sim.store} vmax={R.water} monS={monS} t={t} fmt={fmt} />}
          <p className="text-[10px] text-sage-dark leading-snug text-justify">{t("Bacino proprio dell'area {c} · deflusso {p}% della pioggia. Evaporazione dallo specchio d'acqua {e}/anno.", { c: (G.catch_truncated ? "≥ " : "") + uHa(G.catch_ha), p: fmt(Math.round(G.runoff_c * 100)), e: m3(sim?.evapT ?? 0) })}
            {short > 1 ? " " + t("Nell'anno mancano {v} per irrigare: vanno pompati dalla fonte nei mesi senza irrigazione.", { v: m3(short) }) : ""}</p>
        </section>
      </>)}
    </div>
  );
}

// Sezione lungo l'asse lungo dell'area: terreno com'è, vasca finita (scavo e argini), acqua.
function ModelSection({ G, R, P, t, fmt }: { G: api.ModelGround; R: PondResult; P: api.DamModelParams; t: T; fmt: Fmt }) {
  const W = 320, Hh = 120, pl = 30, pr = 6, pt = 12, pb = 16;
  const { t: tt, z, d } = G.axis;
  const fin = z.map((zg, i) => {
    if (d[i] >= 0) { let zb = R.crest - d[i] / P.sin; const sl = zb > R.zBottom; if (!sl) zb = R.zBottom; return zg > zb ? zb : sl ? zb : zg; }
    const o = -d[i]; const top = o <= P.b ? R.crest : R.crest - (o - P.b) / P.sout;
    return Math.max(zg, top);
  });
  const zmin = Math.min(...z, ...fin, R.zBottom) - 0.5, zmax = Math.max(...z, R.crest) + 0.8;
  const X = (x: number) => pl + (x / Math.max(1, tt[tt.length - 1])) * (W - pl - pr);
  const Y = (v: number) => pt + (1 - (v - zmin) / Math.max(0.5, zmax - zmin)) * (Hh - pt - pb);
  const poly = (a: number[], b: number[]) => [...a.map((v, i) => `${X(tt[i]).toFixed(1)},${Y(v).toFixed(1)}`), ...[...b].reverse().map((v, j) => `${X(tt[b.length - 1 - j]).toFixed(1)},${Y(v).toFixed(1)}`)].join(" ");
  const cutTop = z.map((zg, i) => Math.max(zg, fin[i])), cutBot = fin.map((f, i) => Math.min(f, z[i]));
  const water = fin.map((f, i) => (d[i] >= 0 && f < R.wl ? R.wl : f));
  const ticks = [zmin + 0.5, (zmin + zmax) / 2, zmax - 0.8].map((v) => Math.round(v));
  return (
    <figure data-dam-model-section>
      <figcaption className="text-[10px] text-sage-dark">{t("Sezione lungo il lato lungo dell'area ({l} m), altezze esagerate", { l: fmt(Math.round(tt[tt.length - 1] - 80)) })}</figcaption>
      <svg viewBox={`0 0 ${W} ${Hh}`} className="w-full h-auto">
        <polygon points={poly(fin, fin.map(() => zmin))} fill="#e9dcc6" />
        <polygon points={poly(water, fin)} fill="#93c5fd" opacity="0.7" />
        <polygon points={poly(z, cutBot)} fill="#fde68a" opacity="0.9" />
        <polygon points={poly(cutTop, z)} fill="#a16207" opacity="0.85" />
        <polyline points={z.map((v, i) => `${X(tt[i]).toFixed(1)},${Y(v).toFixed(1)}`).join(" ")} fill="none" stroke="#7c5a2d" strokeWidth="1" strokeDasharray="3 2" />
        <polyline points={fin.map((v, i) => `${X(tt[i]).toFixed(1)},${Y(v).toFixed(1)}`).join(" ")} fill="none" stroke="#3f2a12" strokeWidth="1.3" />
        <line x1={pl} x2={W - pr} y1={Y(R.wl)} y2={Y(R.wl)} stroke="#2563eb" strokeWidth="0.8" strokeDasharray="4 3" />
        {ticks.map((v) => <text key={v} x={pl - 3} y={Y(v) + 3} textAnchor="end" fontSize="8" fill="#5b6b60">{fmt(v)}</text>)}
      </svg>
      <div className="flex flex-wrap gap-x-3 text-[10px] text-sage-dark">
        <span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-[#fde68a]" />{t("scavo")}</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-[#a16207]" />{t("riporto")}</span>
        <span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm bg-[#93c5fd]" />{t("acqua")}</span>
        <span>┄ {t("terreno attuale")}</span>
      </div>
    </figure>
  );
}
