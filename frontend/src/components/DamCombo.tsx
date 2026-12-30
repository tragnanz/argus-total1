"use client";
// Dighe › tutte insieme: le dighe scelte lavorano come un unico sistema per l'irrigazione dei campi.
// Le dighe in cascata non contano due volte lo stesso bacino: quella a valle riceve il proprio bacino
// meno quelli a monte, più l'acqua che a monte sfiora. Ogni mese il fabbisogno si prende da tutte,
// in proporzione all'acqua utile che ciascuna ha.
import { useMemo } from "react";
import type * as api from "@/lib/api";
import { lakeAt, digVol, damBase, damEarthworks, Kpi, WaterChart, type DamEdit } from "@/components/DamSim";

type Fmt = (n: number, o?: Intl.NumberFormatOptions) => string;
type T = (k: string, v?: Record<string, string | number>) => string;
const DEAD = 0.1;

export function combine(sites: api.DamSite[], on: Set<number>, rain: number[], eto: number[], need: api.DamNeed | null | undefined,
  edits: Record<string, Partial<DamEdit>>) {
  const S = sites.filter((s) => on.has(s.id));
  const byId = new Map(sites.map((s) => [s.id, s]));
  // prima diga scelta a valle (le dighe non scelte si attraversano: l'acqua ci passa)
  const effDown = (s: api.DamSite): number | null => {
    let d = s.down_id ?? null; const seen = new Set<number>();
    while (d != null && !on.has(d) && !seen.has(d)) { seen.add(d); d = byId.get(d)?.down_id ?? null; }
    return d != null && on.has(d) ? d : null;
  };
  const down = new Map(S.map((s) => [s.id, effDown(s)]));
  const res = S.map((s) => {
    const h = edits[`D${s.id}`]?.h ?? s.h_m;
    const L0 = s.curve?.length ? lakeAt(s.curve, h) : { vol: s.vol_m3, areaM2: s.area_ha * 1e4, floods: !!s.floods_fields, floodHa: s.flooded_field_ha ?? 0 };
    const e = edits[`D${s.id}`];
    const dug = s.curve?.length ? digVol(s.curve, h, e?.ds ?? 0, e?.db ?? 0).total : 0;
    const L = { ...L0, vol: L0.vol + dug };   // scavo nell'invaso
    const ew = damEarthworks(s, { ...damBase(s), ...(e ?? {}), h } as DamEdit, s.curve, dug);   // movimenti terra come in Simulazione
    const upC = S.filter((u) => down.get(u.id) === s.id).reduce((a, u) => a + u.catch_ha, 0);
    const k = s.catch_ha > 0 ? Math.max(0, (s.catch_ha - upC) / s.catch_ha) : 1;
    const inflow = (s.inflow_month_m3 ?? Array(12).fill(0)).map((v) => v * k);
    const near = (s.curve ?? []).reduce<api.DamCurvePt | null>((a, c) => (!a || Math.abs(c.h_m - h) < Math.abs(a.h_m - h) ? c : a), null);
    return { s, h, ew, vol: L.vol, dead: DEAD * L0.vol, area: L.areaM2, floodHa: L.floods ? L.floodHa : 0, inflow, fill: near?.fill_m3 ?? s.fill_m3, V: 0 };
  }).sort((a, b) => a.s.catch_ha - b.s.catch_ha);                       // da monte a valle
  const dm = need?.month_m3 && need.month_m3.length === 12 ? need.month_m3 : null;
  let out = { store: [] as number[], inflow: [] as number[], rainLake: [] as number[], evap: [] as number[], draw: [] as number[], spill: [] as number[], short: [] as number[], delivered: 0 };
  for (let yr = 0; yr < 3; yr++) {
    const o = { store: [] as number[], inflow: [] as number[], rainLake: [] as number[], evap: [] as number[], draw: [] as number[], spill: [] as number[], short: [] as number[], delivered: 0 };
    for (let m = 0; m < 12; m++) {
      const spIn = new Map<number, number>();
      let ev = 0, sp = 0, inn = 0, rl = 0;
      for (const r of res) {
        const A = r.V > 0 && r.vol > 0 ? r.area * Math.pow(r.V / r.vol, 2 / 3) : 0;
        r.V += r.inflow[m] + (spIn.get(r.s.id) ?? 0) + (A * ((rain[m] ?? 0) - (eto[m] ?? 0) * 1.05)) / 1000;
        inn += r.inflow[m]; rl += (A * (rain[m] ?? 0)) / 1000; ev += (A * (eto[m] ?? 0) * 1.05) / 1000;
        r.V = Math.max(0, r.V);
        if (r.V > r.vol) {
          const x = r.V - r.vol; r.V = r.vol;
          const dn = down.get(r.s.id);
          if (dn != null) spIn.set(dn, (spIn.get(dn) ?? 0) + x); else sp += x;   // a valle o fuori dal sistema
        }
      }
      const want = dm ? dm[m] : 0;
      const avail = res.map((r) => Math.max(0, r.V - r.dead));   // volume morto dell'invaso senza scavo
      const tot = avail.reduce((a, v) => a + v, 0);
      const w = Math.min(want, tot);
      if (tot > 0) res.forEach((r, i) => { r.V -= w * (avail[i] / tot); });
      o.store.push(res.reduce((a, r) => a + r.V, 0)); o.inflow.push(inn); o.rainLake.push(rl); o.evap.push(ev);
      o.draw.push(w); o.spill.push(sp); o.short.push(want - w); o.delivered += w;
    }
    out = o;
  }
  const vol = res.reduce((a, r) => a + r.vol, 0);
  const net = dm ? out.delivered : Math.max(0, Math.max(...out.store) - res.reduce((a, r) => a + r.dead, 0));
  return { res, down, vol, net, area: res.reduce((a, r) => a + r.area, 0), fill: res.reduce((a, r) => a + r.ew.embank, 0),
    floodHa: res.reduce((a, r) => a + r.floodHa, 0), cover: need?.m3 ? (net / need.m3) * 100 : null, sim: out };
}

export default function DamCombo({ sites, off, onOff, rain, eto, need, edits, coverTarget, t, fmt, lang, uHa }: {
  sites: api.DamSite[]; off: number[]; onOff: (ids: number[]) => void; rain: number[]; eto: number[];
  need: api.DamNeed | null | undefined; edits: Record<string, Partial<DamEdit>>; coverTarget: number;
  t: T; fmt: Fmt; lang: string; uHa: (ha: number, dp?: number) => string;
}) {
  const on = useMemo(() => new Set(sites.map((s) => s.id).filter((id) => !off.includes(id))), [sites, off]);
  const C = useMemo(() => combine(sites, on, rain, eto, need, edits), [sites, on, rain, eto, need, edits]);
  if (sites.length < 2) return null;
  const n0 = (v: number) => fmt(Math.round(v)), m3 = (v: number) => `${n0(v)} m³`;
  const monS = (i: number) => { try { return new Date(2000, i, 1).toLocaleString(lang, { month: "short" }); } catch { return String(i + 1); } };
  const cover = C.cover != null ? Math.round(C.cover) : null;
  const sum = sites.filter((s) => on.has(s.id)).reduce((a, s) => a + s.net_m3, 0);
  const casc = [...C.down.entries()].filter(([, d]) => d != null) as [number, number][];
  const ok = cover != null && cover >= coverTarget;
  const short = C.sim.short.reduce((a, v) => a + v, 0);
  return (
    <section className={"rounded-lg border px-2.5 py-2 space-y-2 " + (ok ? "border-brand-mid/40 bg-white" : "border-amber-300 bg-amber-50/60")} data-dam-combo>
      <div className="flex items-baseline gap-2">
        <div className="flex-1 text-[12px] font-semibold text-brand-darker">{t("Tutte le dighe insieme")}</div>
        {cover != null && <div className="text-right"><span className="text-[10px] text-sage-dark">{t("coprono")} </span>
          <b className={"text-[20px] tabular-nums " + (ok ? "text-brand-mid" : "text-amber-700")} data-dam-combo-cover>{fmt(Math.min(999, cover))}%</b></div>}
      </div>
      <div className="flex flex-wrap gap-1" data-dam-combo-sel>
        {sites.map((s) => {
          const act = on.has(s.id);
          return <button key={s.id} type="button" data-dam-combo-site={s.id}
            onClick={() => onOff(act ? [...off, s.id] : off.filter((x) => x !== s.id))}
            className={"rounded-md px-2 py-0.5 text-[11px] font-bold " + (act ? "bg-[#b91c1c] text-white" : "bg-panel text-sage-dark line-through")}>D{s.id}</button>;
        })}
        <span className="self-center text-[10px] text-sage-dark">{t("tocca per togliere o rimettere una diga")}</span>
      </div>
      {on.size === 0 ? <p className="text-[11px] text-sage-dark">{t("Nessuna diga scelta.")}</p> : (<>
        <div className="grid grid-cols-2 gap-1.5" data-dam-combo-kpi>
          <Kpi k={t("Acqua invasata")} v={m3(C.vol)} s={`${uHa(C.area / 1e4, 1)} ${t("di specchi d'acqua")}`} />
          <Kpi k={t("Acqua utile in un anno")} v={m3(C.net)} s={need?.m3 ? t("su {v} di fabbisogno", { v: m3(need.m3) }) : t("senza prelievi")} accent={!ok && cover != null ? "amber" : undefined} />
          <Kpi k={t("Terra dei rilevati")} v={m3(C.fill)} s={t("{n} dighe", { n: String(on.size) })} />
          <Kpi k={t("Campo allagato")} v={uHa(C.floodHa, 1)} s={C.floodHa > 0 ? t("da togliere dalla coltivazione") : t("nessun campo allagato")} />
        </div>
        {(() => {
          const R = [...C.res].sort((a, b) => a.s.id - b.s.id);
          const sum = (f: (e: (typeof R)[number]["ew"]) => number) => R.reduce((a, r) => a + f(r.ew), 0);
          const rows: [string, (e: (typeof R)[number]["ew"]) => number, boolean?][] = [
            [t("Scotico"), (e) => e.strip], [t("Taglione"), (e) => e.trench], [t("Sfioratore"), (e) => e.spill],
            [t("Rilevato compattato"), (e) => e.embank], [t("Scavo dentro l'invaso"), (e) => e.dig],
            [t("Terra da cava, in banco"), (e) => e.borrowBank], [t("Terra in avanzo"), (e) => e.surplus],
            [t("Totale scavi e riporti"), (e) => e.totalMoved, true]];
          return (
            <div className="rounded-md bg-panel px-2 py-1.5" data-dam-combo-earth>
              <div className="text-[11px] font-semibold text-brand-darker mb-1">{t("Movimenti terra, tutte le dighe")}</div>
              <table className="w-full text-[11px] tabular-nums"><thead><tr className="text-sage-dark"><th className="text-left font-normal">m³</th>
                {R.map((r) => <th key={r.s.id} className="text-right font-normal">D{r.s.id}</th>)}<th className="text-right">{t("Totale")}</th></tr></thead>
                <tbody>{rows.filter(([, f]) => sum(f) > 0.5).map(([k, f, b]) => (
                  <tr key={k} className={b ? "border-t border-black/10 font-semibold text-brand-darker" : "text-brand-darker"}>
                    <td className="pr-1">{k}</td>{R.map((r) => <td key={r.s.id} className="text-right pl-1">{fmt(Math.round(f(r.ew)))}</td>)}
                    <td className="text-right pl-1 font-semibold" data-dam-combo-earth-tot={b ? "1" : undefined}>{fmt(Math.round(sum(f)))}</td></tr>))}
                </tbody></table>
              <p className="text-[10px] text-sage-dark mt-1">{t("Lavoro: {d} giorni di una squadra tipo · {v} viaggi di camion. Dati di ogni diga come in Simulazione.", { d: fmt(sum((e) => e.days)), v: fmt(sum((e) => e.trips)) })}</p>
              {(() => {
                const ha = (x: number) => fmt(x, { maximumFractionDigits: 1 });
                const lake = (r: (typeof R)[number]) => r.area / 1e4, body = (r: (typeof R)[number]) => r.ew.footM2 / 1e4, spl = (r: (typeof R)[number]) => (r.ew.spW * r.ew.spL) / 1e4;
                const tot = (r: (typeof R)[number]) => lake(r) + body(r) + spl(r);
                const S2 = (f: (r: (typeof R)[number]) => number) => R.reduce((a, r) => a + f(r), 0);
                const rows2: [string, (r: (typeof R)[number]) => number, boolean?][] = [
                  [t("Specchio d'acqua"), lake], [t("Corpo della diga"), body], [t("Sfioratore"), spl], [t("Superficie occupata"), tot, true],
                  [t("di cui dentro i campi"), (r) => r.floodHa]];
                return (<>
                  <div className="text-[11px] font-semibold text-brand-darker mt-2 mb-1">{t("Superficie occupata dalle dighe")}</div>
                  <table className="w-full text-[11px] tabular-nums" data-dam-combo-area><thead><tr className="text-sage-dark"><th className="text-left font-normal">ha</th>
                    {R.map((r) => <th key={r.s.id} className="text-right font-normal">D{r.s.id}</th>)}<th className="text-right">{t("Totale")}</th></tr></thead>
                    <tbody>{rows2.map(([k, f, b]) => (
                      <tr key={k} className={b ? "border-t border-black/10 font-semibold text-brand-darker" : "text-brand-darker"}>
                        <td className="pr-1">{k}</td>{R.map((r) => <td key={r.s.id} className="text-right pl-1">{ha(f(r))}</td>)}
                        <td className="text-right pl-1 font-semibold" data-dam-combo-area-tot={b ? "1" : undefined}>{ha(S2(f))}</td></tr>))}
                    </tbody></table>
                  <p className="text-[10px] text-sage-dark mt-1">{t("Specchio d'acqua a invaso pieno; corpo della diga: impronta del rilevato al piede delle scarpate.")}</p>
                </>);
              })()}
            </div>);
        })()}
        <WaterChart inflow={C.sim.inflow} rainLake={C.sim.rainLake} evap={C.sim.evap} draw={C.sim.draw} spill={C.sim.spill} store={C.sim.store} vmax={C.vol} monS={monS} t={t} fmt={fmt} />
        {cover != null && <p className="text-[12px] text-brand-darker text-justify" data-dam-combo-txt>
          {ok ? t("Insieme coprono il {c}% della stagione irrigua: la copertura richiesta ({p}%) è raggiunta.", { c: String(cover), p: String(coverTarget) })
            : t("Insieme coprono il {c}% della stagione irrigua, sotto il {p}% richiesto: mancano {v} in un anno medio.", { c: String(cover), p: String(coverTarget), v: m3(short) })}
        </p>}
        {casc.length > 0 && <p className="text-[11px] text-sage-dark text-justify" data-dam-combo-casc>
          {t("In cascata: {l}. Il bacino a valle si conta senza quello a monte e l'acqua che sfiora a monte riempie la diga a valle.", { l: casc.map(([u, d]) => `D${u} → D${d}`).join(", ") })}
          {Math.abs(sum - C.net) > 0.02 * Math.max(1, sum) ? " " + t("Sommando le dighe una per una verrebbero {v}: il conto insieme è più realistico.", { v: m3(sum) }) : ""}
        </p>}
        <p className="text-[10px] text-sage-dark leading-snug text-justify">{t("Ogni mese il fabbisogno dei campi si preleva da tutte le dighe, in proporzione all'acqua utile di ciascuna. Altezze come in Simulazione.")}</p>
      </>)}
    </section>
  );
}
