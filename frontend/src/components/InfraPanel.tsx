"use client";
// Infrastrutture › Edifici: colture e superfici del progetto → metri quadrati di ogni edificio, da mettere sulla mappa.
import { Fragment, useState } from "react";
import NumInput from "@/components/NumInput";
import { groupCrops } from "@/lib/cropGroups";
import YieldPanel from "@/components/YieldPanel";
import { YIELD_DEF, type YieldClim } from "@/lib/yields";
import { B_COLOR, B_LABEL, CROP_INFRA, dims, kindOf, type Building, type InfraState, type Need } from "@/lib/infra";

type Fmt = (n: number, o?: Intl.NumberFormatOptions) => string;
type T = (k: string, v?: Record<string, string | number>) => string;
export type InfraRow = { key: string; label: string; ha: number; y: number; days: number; keep: number; cyc?: number; auto: number; prod: number };
export type InfraItem = { id: string; b: Building; need?: Need; w: number; l: number; under: string[] };

export function whyText(n: Need | undefined, t: T, fmt: Fmt): string {
  if (!n) return "";
  const a = fmt(n.why.a, { maximumFractionDigits: n.why.a < 10 ? 1 : 0 });
  switch (n.why.k) {
    case "store": return t("{t} t da conservare", { t: a });
    case "fertil": return t("{t} t di concimi in scorta", { t: a });
    case "peak": return t("{t} t al giorno nel picco di raccolta", { t: a });
    case "mach": return `${t("Trattori")}: ${a}` + (n.why.b ? ` · ${t("Mietitrebbie")}: ${n.why.b}` : "");
    case "ppl": return t("{n} persone", { n: a });
    case "tank": return t("serbatoio da {v} m³ (un mese)", { v: a });
    default: return "";
  }
}

export default function InfraPanel({ cal, info, awc, at, lang, climFallback, cropName, st, set, rows, items, sel, onSel, onPlace, onPlaceAll, auto, cropList, t, fmt, tot }: {
  cal: Record<string, { sow: number; days: number }>; info: (k: string) => string; awc: number; at: [number, number] | null; lang: string; climFallback: () => Promise<YieldClim | null>; cropName: (k: string) => string; st: InfraState; set: (f: (s: InfraState) => InfraState) => void; rows: InfraRow[]; items: InfraItem[]; sel: string | null; onSel: (id: string | null) => void;
  onPlace: (id: string) => void; onPlaceAll: () => void; auto: { perm: number; seas: number; tract: number; clerks: number };
  cropList: { key: string; label: string }[]; t: T; fmt: Fmt; tot: { cov: number; yard: number; placed: number };
}) {
  const [openY, setOpenY] = useState(false), [openP, setOpenP] = useState(false), [openC, setOpenC] = useState<string | null>(null);
  const n0 = (v: number) => fmt(Math.round(v)), n1 = (v: number) => fmt(v, { maximumFractionDigits: 1 });
  const setCrop = (k: string, p: Record<string, number | undefined>) => set((s) => ({ ...s, crops: { ...s.crops, [k]: { ...s.crops[k], ...p } } }));
  const setB = (id: string, p: Partial<Building>) => set((s) => ({ ...s, b: { ...s.b, [id]: { ...s.b[id], ...p } } }));
  const prm = (p: Partial<InfraState["prm"]>) => set((s) => ({ ...s, prm: { ...s.prm, ...p } }));
  const val = (e: { target: { value: string } }) => (e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)));
  const fld = "field-input py-0.5 px-1.5 text-[12px] text-right tabular-nums";
  const on = items.filter((x) => !x.b.off);
  const num = (label: string, v: number, f: (x: number | undefined) => void, mark?: string, mod = false) => (
    <label className="text-[11px] text-sage-dark">{label}
      <NumInput type="number" min={0} value={v} onChange={(e) => f(val(e))} className={fld + " mt-0.5 w-full" + (mod ? " font-semibold" : "")} data-infra-prm={mark} /></label>);
  return (
    <div className="space-y-3" data-infra>
      <div className="bg-panel rounded-lg p-2">
        <div className="text-xs font-semibold text-brand-darker mb-1">{t("Colture e superfici")}</div>
        {!rows.length ? <p className="text-[11px] text-sage-dark">{t("Nessuna superficie da servire: disegna un campo o aggiungi una coltura.")}</p> : (
          <table className="w-full text-[11px] tabular-nums" data-infra-crops>
            <thead><tr className="text-sage-dark text-right border-b border-black/10"><th className="font-medium text-left py-0.5">{t("Coltura")}</th><th className="font-medium">ha</th><th className="font-medium">t/ha</th><th className="font-medium">{t("t/anno")}</th><th /></tr></thead>
            <tbody>{rows.map((r) => <Fragment key={r.key}>{cropRow(r)}</Fragment>)}</tbody>
          </table>)}
        <div className="flex items-center gap-2 mt-2">
          <select className="field-input py-1 text-[12px] flex-1 min-w-0" value="" data-infra-addcrop onChange={(e) => { const k = e.target.value; if (k) set((s) => ({ ...s, add: [...new Set([...s.add, k])], crops: { ...s.crops, [k]: { ...s.crops[k], ha: s.crops[k]?.ha ?? 10 } } })); }}>
            <option value="">+ {t("Aggiungi coltura")}</option>
            {groupCrops(cropList.filter((c) => !rows.some((r) => r.key === c.key))).map(([g, L]) => <optgroup key={g} label={t(g)}>{L.map((c) => <option key={c.key} value={c.key}>{t(c.label)} · {info(c.key)}</option>)}</optgroup>)}
          </select>
        </div>
        {rows.length > 0 && <button className={"w-full mt-2 flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-[12.5px] font-semibold border transition-colors " + (openY ? "bg-brand text-white border-brand" : "bg-white text-brand-darker border-brand/50 hover:bg-brand/10")} data-yield-open onClick={() => setOpenY(!openY)}>
          <span className="flex items-center gap-2"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 21V9" /><path d="M12 13c-4 0-6-2-6-6 4 0 6 2 6 6Z" /><path d="M12 10c0-4 2-6 6-6 0 4-2 6-6 6Z" /><path d="M5 21h14" /></svg>{t("Resa per ettaro")}</span>
          <span className="text-[11px] font-normal">{t("senza e con irrigazione")} {openY ? "▾" : "▸"}</span></button>}
        {openY && rows.length > 0 && <YieldPanel cal={cal} awc={awc} rows={rows} cfg={{ ...YIELD_DEF, ...st.yc }} set={(p) => set((s) => ({ ...s, yc: { ...YIELD_DEF, ...s.yc, ...p } }))} at={at} fallback={climFallback} lang={lang} t={t} fmt={fmt}
          onApply={(y, used) => set((s) => ({ ...s, yc: { ...YIELD_DEF, ...s.yc, used }, prm: { ...s.prm, fertPct: used.fert ? s.prm.fertPct || 40 : 0 },
            crops: Object.fromEntries([...new Set([...Object.keys(s.crops), ...Object.keys(y)])].map((k) => [k, y[k] != null ? { ...s.crops[k], y: y[k], cyc: used.irr && used.cyc[k] > 1 ? used.cyc[k] : undefined } : s.crops[k]])) }))} />}
        <label className="flex items-start gap-2 text-[11px] text-sage-dark mt-2"><input type="checkbox" className="mt-0.5" checked={!!st.all} data-infra-all onChange={(e) => set((s) => ({ ...s, all: e.target.checked }))} />{t("Conta anche i campi senza impianto")}</label>
        <p className="text-[10px] text-sage-dark mt-1 leading-snug">{t("Se un campo ha più colture la superficie è divisa in parti uguali. Ettari e rese si correggono a mano.")}</p>
      </div>

      <div className="bg-panel rounded-lg p-2">
        <button className="w-full flex items-center justify-between text-xs font-semibold text-brand-darker" onClick={() => setOpenP(!openP)} data-infra-prm-open><span>{t("Parametri del dimensionamento")}</span><span>{openP ? "▾" : "▸"}</span></button>
        {openP && (<div className="mt-2 space-y-2">
          <div className="seg"><div className="seg-item" data-active={!st.prm.bag} onClick={() => prm({ bag: false })}>{t("Granaglie sfuse")}</div><div className="seg-item" data-active={st.prm.bag} data-infra-bag onClick={() => prm({ bag: true })}>{t("Granaglie in sacchi")}</div></div>
          <label className="flex items-start gap-2 text-[11px] text-sage-dark"><input type="checkbox" className="mt-0.5" checked={!!st.prm.proc} data-infra-proc onChange={(e) => prm({ proc: e.target.checked })} />{t("Prevedi lavorazione e confezionamento in azienda")}</label>
          <div className="grid grid-cols-2 gap-2">
            {num(t("Raccolto conservato in azienda (%)"), st.prm.keepPct, (x) => prm({ keepPct: Math.min(100, x ?? 100) }), "keep")}
            {num(t("Concimi in scorta (% dell'anno)"), st.prm.fertPct, (x) => prm({ fertPct: Math.min(100, x ?? 40) }), "fert")}
            {num(t("Lavoratori fissi"), auto.perm, (x) => prm({ perm: x }), "perm", st.prm.perm != null)}
            {num(t("Stagionali nel picco"), auto.seas, (x) => prm({ seas: x }), "seas", st.prm.seas != null)}
            {num(t("Trattori"), auto.tract, (x) => prm({ tract: x }), "tract", st.prm.tract != null)}
            {num(t("Impiegati in ufficio"), auto.clerks, (x) => prm({ clerks: x }), "clerks", st.prm.clerks != null)}
          </div>
          <button className="btn-ghost w-full text-[11px]" onClick={() => set((s) => ({ ...s, yc: s.yc && { ...s.yc, used: undefined }, crops: Object.fromEntries(Object.entries(s.crops).filter(([k]) => s.add.includes(k)).map(([k, v]) => [k, { ha: v.ha }])), prm: { keepPct: 100, bag: s.prm.bag, proc: s.prm.proc, peak: 1.5, fertPct: 40 } }))}>{t("Torna ai valori consigliati")}</button>
        </div>)}
      </div>

      {items.length > 0 && (<div className="bg-panel rounded-lg p-2" data-infra-list>
        <div className="flex items-baseline justify-between mb-1"><span className="text-xs font-semibold text-brand-darker">{t("Edifici")} · {on.length}</span><span className="text-[11px] text-sage-dark">{t("larghezza × lunghezza (m)")}</span></div>
        {([["c", t("Per le colture"), items.filter((x) => x.need?.crops.length)], ["s", t("Servizi comuni"), items.filter((x) => !x.need?.crops.length)]] as [string, string, InfraItem[]][]).filter((g) => g[2].length).map(([gk, gl, list]) => (<div key={gk} data-infra-group={gk}>
        <div className="text-[10.5px] uppercase tracking-wide text-sage-dark mt-2 mb-1">{gl}</div>
        <ul className="space-y-1">{list.map((x) => {
          const k = kindOf(x.id), pl = x.b.lat != null, m2 = x.w * x.l, low = x.need && m2 < x.need.m2 * 0.95, d0 = x.need ? dims(x.need.m2) : null, diff = d0 && (Math.abs(x.w - d0.w) > 0.5 || Math.abs(x.l - d0.l) > 0.5);
          return (<li key={x.id} data-infra-b={x.id} className={"rounded-lg px-1.5 py-1.5 bg-white/70 border " + (sel === x.id ? "border-brand ring-1 ring-brand/40" : "border-transparent") + (x.b.off ? " opacity-50" : "")}>
            <div className="flex items-center gap-1.5">
              <input type="checkbox" checked={!x.b.off} onChange={(e) => setB(x.id, e.target.checked ? { off: false } : { off: true, lat: undefined, lng: undefined })} />
              <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: B_COLOR[k] }} />
              {k === "extra" ? <input className="field-input py-0.5 px-1.5 text-[12px] flex-1 min-w-0" value={x.b.name ?? ""} placeholder={t("Altro edificio")} onChange={(e) => setB(x.id, { name: e.target.value })} />
                : <button className="text-[12px] font-medium text-brand-darker text-left flex-1 min-w-0" onClick={() => onSel(sel === x.id ? null : x.id)}>{t(B_LABEL[k])}</button>}
              {!x.b.off && <button className={"text-[11px] shrink-0 rounded px-1.5 py-0.5 " + (pl ? "text-danger" : "bg-brand text-white")} data-infra-place={x.id}
                onClick={() => (pl ? setB(x.id, { lat: undefined, lng: undefined }) : onPlace(x.id))}>{pl ? t("Togli dalla mappa") : t("Posiziona")}</button>}
              {k === "extra" && <button className="text-danger text-[12px] shrink-0" title={t("Rimuovi")} onClick={() => set((s) => { const b = { ...s.b }; delete b[x.id]; return { ...s, b }; })}>✕</button>}
            </div>
            {!x.b.off && (<div className="flex items-center gap-1.5 mt-1 pl-5 text-[11px] text-sage-dark">
              <span className="flex-1 min-w-0 leading-tight">{!!x.need?.crops.length && <b className="block font-medium text-brand-mid" data-infra-for>{x.need.crops.map(cropName).join(", ")}</b>}{whyText(x.need, t, fmt)}</span>
              <NumInput type="number" min={2} value={x.w} onChange={(e) => { const v = val(e); setB(x.id, { w: v ? Math.max(2, v) : undefined, l: x.l }); }} className={fld + " w-12 shrink-0"} />×
              <NumInput type="number" min={2} value={x.l} onChange={(e) => { const v = val(e); setB(x.id, { l: v ? Math.max(2, v) : undefined, w: x.w }); }} className={fld + " w-14 shrink-0"} />
              <b className="w-[62px] text-right shrink-0 tabular-nums text-brand-darker">{n0(m2)} m²</b>
            </div>)}
            {!x.b.off && x.need && (low || diff) && <div className={"pl-5 mt-0.5 text-[10.5px] flex gap-2 " + (low ? "text-danger" : "text-sage-dark")}><span>{t("consigliati {a} m²", { a: n0(x.need.m2) })}</span><button className="underline" onClick={() => setB(x.id, { w: undefined, l: undefined })}>{t("usa")}</button></div>}
            {pl && sel === x.id && (<label className="flex items-center gap-2 pl-5 mt-1 text-[11px] text-sage-dark"><span className="flex-1">{t("Orientamento del lato lungo (°)")}</span>
              <button className="btn-ghost px-2 py-0.5" onClick={() => setB(x.id, { az: ((x.b.az ?? 0) + 165) % 180 })}>−15</button>
              <NumInput type="number" min={0} max={179} value={Math.round(x.b.az ?? 0)} onChange={(e) => setB(x.id, { az: (val(e) ?? 0) % 180 })} className={fld + " w-14"} data-infra-az />
              <button className="btn-ghost px-2 py-0.5" onClick={() => setB(x.id, { az: ((x.b.az ?? 0) + 15) % 180 })}>+15</button></label>)}
            {x.under.length > 0 && <div className="pl-5 mt-0.5 text-[10.5px] text-danger" data-infra-under>{t("Si sovrappone ai pivot: {l}", { l: x.under.join(", ") })}</div>}
          </li>);
        })}</ul></div>))}
        <button className="btn-ghost w-full mt-2 text-[12px]" data-infra-extra onClick={() => set((s) => { let i = 1; while (s.b[`extra${i}`]) i++; return { ...s, b: { ...s.b, [`extra${i}`]: { w: 10, l: 20 } } }; })}>+ {t("Altro edificio")}</button>
      </div>)}

      {on.length > 0 && (<div className="bg-panel rounded-lg p-2" data-infra-tot>
        {[[t("Superficie coperta"), `${n0(tot.cov)} m²`], [t("Piazzali e aree di manovra"), `${n0(tot.yard)} m²`], [t("Area da riservare"), `${n1((tot.cov + tot.yard) / 1e4)} ha`]].map(([a, b], i) => (
          <div key={a} className={"flex justify-between text-[12px] " + (i === 2 ? "font-semibold text-brand-darker border-t border-black/10 mt-1 pt-1" : "text-sage-dark")}><span>{a}</span><b className="tabular-nums">{b}</b></div>))}
        <div className="flex items-end gap-2 mt-2">
          <label className="text-[11px] text-sage-dark w-24">{t("Orientamento (°)")}<NumInput type="number" min={0} max={179} value={st.az} onChange={(e) => set((s) => ({ ...s, az: (val(e) ?? 0) % 180 }))} className={fld + " mt-0.5 w-full"} /></label>
          <button className="btn-primary flex-1" onClick={onPlaceAll} data-infra-placeall>{tot.placed ? t("Riposiziona tutti") : t("Posiziona tutti sulla mappa")}</button>
        </div>
        <p className="text-[10px] text-sage-dark mt-2 leading-snug">{t("Dimensioni di massima, da verificare con le norme locali e il progettista. Il deposito gasolio va tenuto ad almeno 15 m dagli altri edifici.")}</p>
      </div>)}
    </div>
  );


  function cropRow(r: InfraRow) {
    const c = CROP_INFRA[r.key] ?? CROP_INFRA.altro, own = st.crops[r.key] ?? {}, fresh = c.store === "fresh" || c.store === "shed";
    return (<>
      <tr><td className="py-0.5 pr-1"><button className={"text-left text-brand-darker " + (fresh ? "" : "cursor-default")} onClick={() => fresh && setOpenC(openC === r.key ? null : r.key)}>{fresh ? (openC === r.key ? "▾ " : "▸ ") : ""}{r.label}</button></td>
        <td><NumInput type="number" min={0} value={Math.round(r.ha * 10) / 10} onChange={(e) => setCrop(r.key, { ha: val(e) })} className={fld + " w-16" + (own.ha != null ? " font-semibold" : "")} data-infra-ha={r.key} /></td>
        <td><NumInput type="number" min={0} value={r.y} onChange={(e) => setCrop(r.key, { y: val(e), cyc: undefined })} className={fld + " w-12" + (own.y != null ? " font-semibold" : "")} data-infra-y={r.key} /></td>
        <td className="text-right text-brand-darker font-medium">{n0(r.prod)}</td>
        <td className="text-right pl-1">{st.add.includes(r.key) && !r.auto ? <button className="text-danger" title={t("Rimuovi")} onClick={() => set((s) => { const cr = { ...s.crops }; delete cr[r.key]; return { ...s, add: s.add.filter((k) => k !== r.key), crops: cr }; })}>✕</button>
          : own.ha != null && <button className="text-brand-mid" title={t("Torna ai valori consigliati")} onClick={() => setCrop(r.key, { ha: undefined })}>↺</button>}</td></tr>
      {fresh && openC === r.key && <tr><td colSpan={5} className="pb-1"><div className="grid grid-cols-2 gap-2 bg-white/70 rounded-lg p-1.5">
        {num(t("Giorni di raccolta"), r.days, (x) => setCrop(r.key, { days: x ? Math.max(1, x) : undefined }), "days")}
        {c.store === "fresh" && num(t("Giorni in cella"), r.keep, (x) => setCrop(r.key, { keep: x }), "cold")}
      </div></td></tr>}
    </>);
  }
}

