"use client";
// Terraforming › Preparazione del terreno: da cosa si parte, quanto essere invasivi, i passaggi con superfici e ore.
import NumInput from "@/components/NumInput";
import { LEV_LABEL, LEV_TEXT, PREP_DEF, prepDays, START_LABEL, startOf, VEG_LABEL, type LandPrepState, type PrepField, type PrepGroup, type Start, type StepOv, type Veg } from "@/lib/landprep";

type T = (k: string, v?: Record<string, string | number>) => string;
type Fmt = (n: number, o?: Intl.NumberFormatOptions) => string;

export default function LandPrep({ st, set, fields, groups, pivHa, sandy, t, fmt }: {
  st: LandPrepState; set: (f: (s: LandPrepState) => LandPrepState) => void; fields: PrepField[]; groups: PrepGroup[]; pivHa: number; sandy: boolean; t: T; fmt: Fmt;
}) {
  const n1 = (v: number) => fmt(v, { maximumFractionDigits: 1 }), n0 = (v: number) => fmt(Math.round(v));
  const ov = (k: string, p: StepOv) => set((s) => ({ ...s, ov: { ...s.ov, [k]: { ...s.ov[k], ...p } } }));
  const PAD: Record<string, string> = { "×": "!pr-5", cm: "!pr-7", ha: "!pr-6", "ha/h": "!pr-9", "m³/h": "!pr-10", "m³/ha": "!pr-11" };
  // casella con l'unità dentro, così ogni passaggio sta su una riga e le colonne sono allineate
  const cell = (v: number, f: (x: number) => void, unit: string, mark: string, title: string, max = 1e6, cls = "") => (
    <label className={"relative block min-w-0 " + cls} title={title}>
      <NumInput type="number" min={0} max={max} value={Math.round(v * 10) / 10} aria-label={title} className={"field-input !pl-1 py-0.5 text-[12px] text-right tabular-nums " + PAD[unit]} data-prep-in={mark} onChange={(e) => { const x = Number(e.target.value); if (Number.isFinite(x) && x >= 0 && x <= max) f(x); }} />
      <span className="pointer-events-none absolute inset-y-0 right-1.5 flex items-center text-[10.5px] text-sage-dark">{unit}</span></label>);
  const seg = <K extends string | number>(opts: [K, string][], cur: K, f: (k: K) => void, mark: string) => (
    <div className="seg !bg-white/70">{opts.map(([k, l]) => <button key={k} className="seg-item" data-active={cur === k} {...{ [`data-prep-${mark}`]: k }} onClick={() => f(k)}>{l}</button>)}</div>);
  const H = groups.reduce((a, g) => a + g.h, 0), M = groups.reduce((a, g) => a + g.m3, 0), edited = Object.keys(st.ov).length > 0;
  return (
    <div className="bg-panel rounded-lg p-2 space-y-2.5" data-prep>
      <div>
        <div className="font-semibold text-brand-darker mb-1">{t("Da cosa si parte?")}</div>
        <div className="grid grid-cols-2 gap-1.5">
          {(["colt", "inc"] as Start[]).map((k) => (
            <button key={k} onClick={() => set((s) => ({ ...s, start: k, by: {} }))} data-prep-start={k} aria-pressed={st.start === k}
              className={"rounded-lg border px-2 py-2 text-left transition " + (st.start === k ? "bg-brand text-white border-brand" : "bg-white border-black/10 hover:border-brand/60")}>
              <span className={"block text-[12.5px] font-semibold " + (st.start === k ? "" : "text-brand-darker")}>{t(START_LABEL[k])}</span>
              <span className={"block text-[11px] leading-snug " + (st.start === k ? "text-white/85" : "text-sage-dark")}>{t(k === "colt" ? "Seminativi o pascoli già lavorati" : "Savana, boscaglia o terreni abbandonati")}</span>
            </button>))}
        </div>
      </div>
      {!st.start ? <p className="text-[11px] text-sage-dark">{t("Scegli il punto di partenza: il programma propone i passaggi per rendere coltivabile l'appezzamento.")}</p> : (<>
        {fields.length > 1 && (
          <details data-prep-fields>
            <summary className="text-[11px] text-brand-mid cursor-pointer">{t("Cambia per singolo campo")}</summary>
            <ul className="mt-1 max-h-40 overflow-auto space-y-1">{fields.map((f) => (
              <li key={f.key} className="flex items-center gap-2 text-[11px]"><span className="flex-1 min-w-0 truncate">{f.name} <span className="opacity-60">{n1(f.ha)} ha</span></span>
                <select className="field-input !w-48 !px-2 py-0.5 text-[12px]" value={startOf(st, f.key)} data-prep-by={f.key}
                  onChange={(e) => { const v = e.target.value as Start; set((s) => { const by = { ...s.by }; if (v === s.start) delete by[f.key]; else by[f.key] = v; return { ...s, by }; }); }}>
                  <option value="colt">{t(START_LABEL.colt)}</option><option value="inc">{t(START_LABEL.inc)}</option></select></li>))}</ul>
          </details>)}
        {groups.some((g) => g.start === "inc") && <div><div className="text-[11px] text-sage-dark mb-0.5">{t("Cosa c'è sul terreno non coltivato")}</div>
          {seg<Veg>([["erba", t(VEG_LABEL.erba)], ["arb", t(VEG_LABEL.arb)], ["alb", t(VEG_LABEL.alb)]], st.veg, (veg) => set((s) => ({ ...s, veg })), "veg")}</div>}
        <div><div className="text-[11px] text-sage-dark mb-0.5">{t("Quanto essere invasivi")}</div>
          {seg<1 | 2 | 3>([[1, t(LEV_LABEL[1])], [2, t(LEV_LABEL[2])], [3, t(LEV_LABEL[3])]], st.lev, (lev) => set((s) => ({ ...s, lev })), "lev")}
          <p className="text-[11px] text-sage-dark mt-1 leading-snug">{t(LEV_TEXT[st.lev])}{sandy && st.lev > 1 ? " " + t("Il suolo è sabbioso: di solito basta una lavorazione leggera.") : ""}</p></div>
        {pivHa > 0 && <div><div className="text-[11px] text-sage-dark mb-0.5">{t("Superficie da preparare")}</div>
          {seg<"field" | "pivot">([["field", t("Tutto il campo")], ["pivot", t("Solo sotto i pivot")]], st.base, (base) => set((s) => ({ ...s, base })), "base")}</div>}
        {groups.map((g) => { let i = 0; const off = g.rows.filter((r) => !r.on); return (
          <div key={g.start} className="bg-white rounded-lg p-2" data-prep-group={g.start}>
            <div className="flex items-baseline justify-between gap-2 mb-1"><span className="font-semibold text-brand-darker">{t("Passaggi")}{groups.length > 1 ? ` · ${t(START_LABEL[g.start])}` : ""}</span><span className="text-[11px] text-sage-dark">{n1(g.ha)} ha</span></div>
            <ol>{g.rows.filter((r) => r.on).map((r) => (
              <li key={r.id} className="border-t border-black/5 py-1.5" data-prep-step={r.id}>
                <div className="flex items-start gap-1.5"><span className="w-4 shrink-0 text-right font-semibold text-brand tabular-nums">{++i}</span>
                  <span className="flex-1 min-w-0 leading-snug text-brand-darker">{t(r.label)}</span>
                  <button className="shrink-0 px-1 text-sage-dark hover:text-danger" title={t("Togli")} aria-label={t("Togli")} data-prep-off={r.id} onClick={() => ov(r.key, { on: false })}>✕</button></div>
                <div className="grid grid-cols-[0.8fr_1fr_1.35fr_1.25fr_1fr] items-center gap-1 mt-1 pl-[22px]">
                  {r.u !== "m3" && cell(r.n, (n) => ov(r.key, { n }), "×", "n", t("passate"), 9)}
                  {r.u === "cm" && cell(r.d, (d) => ov(r.key, { d }), "cm", "d", t("Profondità"), 120)}
                  {r.u === "" && <span />}
                  {r.u === "m3" && cell(r.d, (d) => ov(r.key, { d }), "m³/ha", "d", t("Terra da spostare per il livellamento: {v} m³", { v: n0(r.m3) }), 5000, "col-span-2")}
                  {cell(r.ha, (ha) => ov(r.key, { ha }), "ha", "ha", t("Superficie da preparare"))}
                  {cell(r.rate, (rate) => ov(r.key, { rate }), r.u === "m3" ? "m³/h" : "ha/h", "rate", t("Resa oraria"))}
                  <span className="text-right text-[12px] font-semibold text-brand-darker tabular-nums whitespace-nowrap" data-prep-h>{n0(r.h)} h</span>
                </div>
              </li>))}</ol>
            {off.length > 0 && <div className="border-t border-black/5 pt-1.5"><div className="text-[11px] text-sage-dark mb-1">{t("Altri passaggi possibili")}</div>
              <div className="flex flex-wrap gap-1">{off.map((r) => <button key={r.id} className="rounded-full border border-dashed border-brand/50 px-2 py-0.5 text-[11px] text-brand-darker hover:bg-brand/10 text-left" data-prep-add={r.id} onClick={() => ov(r.key, { on: true })}>+ {t(r.label)}</button>)}</div></div>}
          </div>); })}
        <div className="grid grid-cols-2 gap-2">
          {([["trac", "Trattori al lavoro"], ["hday", "Ore al giorno"]] as const).map(([k, l]) => <label key={k} className="text-[11px] text-sage-dark">{t(l)}
            <NumInput type="number" min={1} max={k === "hday" ? 24 : 200} value={st[k]} className="field-input mt-0.5 py-0.5 text-[12px]" data-prep-prm={k} onChange={(e) => { const x = Number(e.target.value); if (x >= 1 && x <= (k === "hday" ? 24 : 200)) set((s) => ({ ...s, [k]: x })); }} /></label>)}
        </div>
        <div className="rounded-lg border border-brand/30 bg-brand/5 p-2" data-prep-total>
          <div className="font-semibold text-brand-darker">{t("{h} ore di macchina · {d} giorni di lavoro", { h: n0(H), d: n0(Math.ceil(prepDays(st, H))) })}</div>
          {M > 0 && <div className="text-[11px] text-sage-dark">{t("Terra da spostare per il livellamento: {v} m³", { v: n0(M) })}</div>}
          <div className="text-[11px] text-sage-dark leading-snug">{t("Stime di massima con trattori da 300-400 CV: i metri cubi si confermano con il rilievo, profondità e correzione con le analisi del suolo.")}</div>
        </div>
        {edited && <button className="btn-ghost btn-sm w-full text-[11px]" data-prep-reset onClick={() => set((s) => ({ ...s, ov: {}, trac: s.trac || PREP_DEF.trac }))}>{t("Ripristina i passaggi consigliati")}</button>}
      </>)}
    </div>
  );
}
