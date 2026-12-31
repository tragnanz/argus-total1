"use client";
// Dighe › Simulazione: posizione del troppo pieno con lo scolo (consigliata o scelta) e piccolo idroelettrico.
import type * as api from "@/lib/api";
import NumInput from "@/components/NumInput";
import { chute, chuteW, hydro, LINING, sillQ, SPILL_NAME, spillOf, spillVol, TURBINE } from "@/lib/damHydro";
import { useState } from "react";

type Fmt = (n: number, o?: Intl.NumberFormatOptions) => string;
type T = (k: string, v?: Record<string, string | number>) => string;

export default function DamSpill({ sp, zFsl, w, fb, spill, busy, t, fmt, onSuggest, onPick, onChange }: {
  sp?: api.DamSpill; zFsl: number; w: number; fb: number; spill: number; busy: boolean; t: T; fmt: Fmt;
  onSuggest: () => void; onPick: () => void; onChange: (sp: api.DamSpill | undefined) => void;
}) {
  const n0 = (v: number) => fmt(Math.round(v)), n1 = (v: number) => fmt(v, { maximumFractionDigits: 1 });
  const o = spillOf(sp), best = sp?.opts.find((x) => x.best), stale = !!sp && Math.abs(sp.z - zFsl) > 0.3, q = sillQ(w, fb), c = o ? chute(q, chuteW(w), o.slope) : null;
  return (
    <section className="rounded-lg bg-panel px-2.5 py-2 space-y-2" data-dam-spill>
      <div className="text-[12px] font-semibold text-brand-darker">{t("Troppo pieno e scolo")}</div>
      {!sp && <p className="text-[11px] text-sage-dark leading-snug text-justify">{t("Argus legge il terreno attorno alla diga e consiglia dove scavare la soglia e per dove far scendere l'acqua in eccesso, lontano dal rilevato.")}</p>}
      {sp && (
        <div className="space-y-1" role="radiogroup" aria-label={t("Troppo pieno e scolo")}>
          {sp.opts.map((x) => { const on = x.k === sp.k; return (
            <button key={x.k} type="button" role="radio" aria-checked={on} data-dam-spill-opt={x.k} onClick={() => onChange({ ...sp, k: x.k })}
              className={"w-full rounded-md border px-2 py-1.5 text-left " + (on ? "border-brand-mid bg-white shadow-sm" : "border-transparent bg-white/60")}>
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-brand-darker">
                <span className={"h-3 w-3 shrink-0 rounded-full border-2 " + (on ? "border-brand-mid bg-brand-mid" : "border-sage-light")} />{t(SPILL_NAME[x.k])}
                {x.best && <span className="ml-auto rounded-full bg-brand-mid px-1.5 py-0.5 text-[10px] font-bold text-white" data-dam-spill-best>★ {t("consigliata")}</span>}
              </div>
              <div className="pl-[18px] text-[11px] text-sage-dark tabular-nums">{t("scolo {l} m · scende di {d} m · pendenza massima {s}% · scavo {v} m³", { l: n0(x.L), d: n1(x.drop), s: n1(x.smax), v: n0(spillVol(x, w, sp.z)) })}</div>
              {x.zs < sp.z - 0.3 && <div className="pl-[18px] text-[11px] text-amber-700">{t("Qui il terreno è più basso dell'acqua: servirebbe un argine di raccordo.")}</div>}
            </button>); })}
        </div>)}
      {sp && best && o && !o.best && <p className="text-[11px] text-sage-dark">{t("Rispetto alla posizione consigliata: {v} m³ di scavo e {l} m di scolo in più o in meno.", { v: ((x) => (x > 0 ? "+" : "") + n0(x))(spillVol(o, w, sp!.z) - spillVol(best, w, sp!.z)), l: (o.L - best.L > 0 ? "+" : "") + n0(o.L - best.L) })}</p>}
      {stale && <p className="text-[11px] text-amber-700" data-dam-spill-stale>{t("L'altezza dell'acqua è cambiata: ricalcola la posizione.")}</p>}
      <div className="flex gap-1.5">
        <button type="button" className={(sp && !stale ? "btn-ghost" : "btn-primary") + " flex-1 py-1.5 text-[12px]"} disabled={busy} onClick={onSuggest} data-dam-spill-run>{busy ? t("Leggo il terreno…") : sp ? t("Ricalcola") : t("Consiglia la posizione")}</button>
        <button type="button" className="btn-ghost flex-1 py-1.5 text-[12px]" disabled={busy} onClick={onPick} data-dam-spill-pick>{t("Scegli sulla mappa")}</button>
      </div>
      {sp && o && c && (<>
        <SpillProfile o={o} z={sp.z} t={t} fmt={fmt} />
        <label className="flex items-center gap-2 text-[11px] text-sage-dark"><span className="flex-1">{t("Larghezza della soglia")}</span>
          <NumInput type="number" min={3} max={100} step={1} value={w} data-dam-spill-w onChange={(e) => { const v = Number(e.target.value); if (e.target.value !== "" && Number.isFinite(v)) onChange({ ...sp, w: Math.max(3, Math.min(100, v)) }); }} className="field-input w-20 px-2 py-1 text-sm" /><span>m</span></label>
        <p className="text-[11px] text-brand-darker leading-snug text-justify" data-dam-spill-txt>{t("Con l'acqua a 30 cm dal coronamento la soglia porta {q} m³/s. Lo scolo, largo {b} m sul fondo, scorre a {v} m/s con {y} m d'acqua: {p}. Scavo: {e} m³.", { q: n1(q), b: n1(chuteW(w)), v: n1(c.v), y: n1(c.y), p: t(LINING[c.lining]), e: n0(spill) })}</p>
        <p className="text-[10px] text-sage-dark leading-snug text-justify">{t("Consiglio dal rilievo satellitare: la portata va verificata sulla piena di progetto e il terreno con prove sul posto. L'acqua non deve mai passare sul rilevato.")}</p>
      </>)}
    </section>
  );
}

function SpillProfile({ o, z, t, fmt }: { o: api.SpillOpt; z: number; t: T; fmt: Fmt }) {
  const W = 320, H = 96, l = 30, r = 6, p = o.prof, L = p[p.length - 1][0] || 1, lo = Math.min(...p.map((a) => a[2])) - 0.5, hi = Math.max(z, ...p.map((a) => a[1])) + 0.5;
  const X = (d: number) => l + (d / L) * (W - l - r), Y = (v: number) => 8 + (1 - (v - lo) / (hi - lo)) * (H - 26), g = p.map((a) => `${X(a[0]).toFixed(1)},${Y(a[1]).toFixed(1)}`), b = p.map((a) => `${X(a[0]).toFixed(1)},${Y(a[2]).toFixed(1)}`);
  return (
    <figure data-dam-spill-prof>
      <figcaption className="text-[10px] text-sage-dark">{t("Profilo dello scolo, dalla soglia al fosso a valle")}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto">
        <polygon points={`${X(0)},${H - 18} ${g.join(" ")} ${X(L)},${H - 18}`} fill="#e9dcc6" />
        <polygon points={[...g, ...b.slice().reverse()].join(" ")} fill="#fbbf24" opacity="0.6" />
        <polyline points={g.join(" ")} fill="none" stroke="#7c5a2d" strokeWidth="1.3" /><polyline points={b.join(" ")} fill="none" stroke="#2563eb" strokeWidth="1.8" />
        {[lo + 0.5, hi - 0.5].map((v) => <text key={v} x={l - 3} y={Y(v) + 3} textAnchor="end" fontSize="8" fill="#5b6b60">{fmt(Math.round(v))}</text>)}
        <text x={l} y={H - 5} fontSize="8" fill="#5b6b60">0</text><text x={W - r} y={H - 5} textAnchor="end" fontSize="8" fill="#5b6b60">{fmt(Math.round(L))} m</text>
        <text x={W / 2} y={H - 5} textAnchor="middle" fontSize="8" fill="#5b6b60">— {t("fondo dello scolo")} · ▮ {t("scavo")}</text>
      </svg>
    </figure>);
}

export function DamHydro({ h, vmax, store, spill, draw, gravity, monS, t, fmt }: { h: number; vmax: number; store: number[]; spill: number[]; draw: number[] | null; gravity: boolean; monS: (i: number) => string; t: T; fmt: Fmt }) {
  const hasDraw = !!draw && draw.some((v) => v > 0), [useDraw, setUseDraw] = useState(gravity);
  const R = hydro(h, vmax, store, spill, draw, useDraw && hasDraw), n0 = (v: number) => fmt(Math.round(v)), n1 = (v: number) => fmt(v, { maximumFractionDigits: 1 }), mx = Math.max(1, ...R.month);
  const on = R.month.filter((v) => v > 0.02 * R.kWh).length;
  return (
    <section className={"rounded-lg px-2.5 py-2 space-y-2 border " + (R.ok === "good" ? "border-brand-mid/40 bg-white" : "border-transparent bg-panel")} data-dam-hydro={R.ok}>
      <div className="flex items-center gap-2 text-[12px] font-semibold text-brand-darker">{t("Energia idroelettrica")}
        <span className={"ml-auto rounded-full px-2 py-0.5 text-[10px] font-bold " + (R.ok === "good" ? "bg-brand-mid text-white" : R.ok === "small" ? "bg-amber-100 text-amber-800" : "bg-white text-sage-dark")}>{R.ok === "good" ? `★ ${t("consigliata")}` : R.ok === "small" ? t("possibile, ma piccola") : t("non conviene")}</span></div>
      {hasDraw && <label className="flex items-start gap-2 text-[11px] text-sage-dark"><input type="checkbox" className="mt-0.5" checked={useDraw} onChange={(e) => setUseDraw(e.target.checked)} data-dam-hydro-draw />{t("L'acqua per irrigare esce a gravità dallo scarico di fondo e passa dalla turbina")}</label>}
      {R.ok === "no" ? <p className="text-[11px] text-sage-dark leading-snug text-justify" data-dam-hydro-txt>{h < 2.5 ? t("L'acqua alla diga è alta solo {h} m: il salto è troppo basso per produrre energia.", { h: n1(h) }) : t("Il salto c'è ({h} m) ma passa troppa poca acqua: la potenza sarebbe di {p} kW.", { h: n1(h), p: n1(R.kW) })}</p> : (<>
        <div className="grid grid-cols-3 gap-1.5">
          {[[t("Potenza"), `${R.kW < 10 ? n1(R.kW) : n0(R.kW)} kW`], [t("Energia l'anno"), `${n0(R.kWh)} kWh`], [t("Salto medio"), `${n1(R.head)} m`]].map(([k, v]) => (
            <div key={k} className="rounded-md bg-panel px-2 py-1.5"><div className="text-[10px] text-sage-dark">{k}</div><b className="text-[13px] text-brand-darker tabular-nums">{v}</b></div>))}
        </div>
        <div className="flex h-12 items-end gap-0.5" data-dam-hydro-months>{R.month.map((v, i) => <div key={i} className="flex flex-1 flex-col items-center justify-end" title={`${monS(i)}: ${n0(v)} kWh`}><div className="w-full rounded-t-sm bg-brand-mid/80" style={{ height: `${Math.round((v / mx) * 34)}px` }} /><span className="text-[8px] text-sage-dark">{monS(i).slice(0, 1).toUpperCase()}</span></div>)}</div>
        <p className="text-[11px] text-brand-darker leading-snug text-justify" data-dam-hydro-txt>{t("Turbina consigliata: {t}, da {q} m³/s, ai piedi della diga sullo scarico di fondo. Produce in {m} mesi su 12, per circa {o} ore l'anno a piena potenza.", { t: t(TURBINE[R.turbine]), q: fmt(R.q, { maximumFractionDigits: 2 }), m: on, o: n0(R.hours) })}{on < 12 ? " " + t("Negli altri mesi serve un'altra fonte, per esempio il fotovoltaico.") : ""}</p>
        <p className="text-[10px] text-sage-dark leading-snug text-justify">{t("Stima su un anno medio con rendimento complessivo del 65%: usa solo l'acqua che sfiora o che già esce per irrigare, quindi non toglie nulla all'irrigazione. Servono la concessione e un progetto dedicato.")}</p>
      </>)}
    </section>
  );
}
