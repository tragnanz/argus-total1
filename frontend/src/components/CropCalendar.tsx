"use client";
// Calendario delle colture scelte: durata del ciclo, semina e raccolta, con i dodici mesi a colpo d'occhio. Tutto modificabile.
import NumInput from "@/components/NumInput";
import { cycleText, monName, type CalEdit, type CropCalInfo } from "@/lib/cropCal";
type T = (k: string, v?: Record<string, string | number>) => string;

export default function CropCalendar({ keys, name, cal, set, lang, t }: { keys: string[]; name: (k: string) => string; cal: Record<string, CropCalInfo>; set: (k: string, e: CalEdit | null) => void; lang: string; t: T }) {
  const L = keys.filter((k) => cal[k]); if (!L.length) return null;
  const Mon = (v: number, on: (m: number) => void, mark: string, label: string) => (
    <label className="text-[10.5px] text-sage-dark min-w-0">{label}
      <select className="field-input mt-0.5 py-0.5 px-1.5 text-[12px] w-full" value={v} onChange={(e) => on(Number(e.target.value))} data-cal={mark}>{Array.from({ length: 12 }, (_, i) => <option key={i} value={i + 1}>{monName(i + 1, lang, "long")}</option>)}</select></label>);
  return (
    <div className="mt-2 space-y-1.5" data-crop-cal>
      {L.map((k) => { const c = cal[k], ann = c.kind === "ann";
        // mesi del ciclo e della raccolta
        const last = ann ? Math.min(11, Math.floor(c.days / 30.4)) : 11, inC = (m: number) => (ann ? (m - c.sow + 12) % 12 <= last : true), inH = (m: number) => c.kind === "all" || (m - c.h1 + 12) % 12 <= (c.h2 - c.h1 + 12) % 12;
        return (<div key={k} className="rounded-lg bg-white border border-black/10 px-2 py-1.5" data-cal-crop={k}>
          <div className="flex items-baseline justify-between gap-2"><b className="text-[12px] text-brand-darker">{name(k)}</b>
            <span className="text-[11px] text-sage-dark">{ann ? cycleText(c.days, t) : t("perenne")}{c.edited && <button type="button" className="ml-1.5 text-brand-mid" title={t("Torna ai valori consigliati")} onClick={() => set(k, null)} data-cal-reset>↺</button>}</span></div>
          <div className="grid gap-[2px] my-1.5" style={{ gridTemplateColumns: "repeat(12, minmax(0, 1fr))" }} data-cal-bar>
            {Array.from({ length: 12 }, (_, i) => { const m = i + 1, h = inH(m), s = m === c.sow && c.kind !== "all";
              return <div key={m} title={monName(m, lang, "long")} className="text-center text-[9px] leading-none text-sage-dark"><div className="h-2 rounded-[3px] mb-0.5" style={{ background: h ? "#d97706" : s ? "#065f2e" : inC(m) ? "#8fcf9f" : "#e8ede9" }} />{monName(m, lang).slice(0, 1).toUpperCase()}</div>; })}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {Mon(c.sow, (m) => set(k, { sow: m }), "sow", k === "ananas" ? t("Impianto") : ann ? t("Semina") : t("Ripresa"))}
            {ann ? <label className="text-[10.5px] text-sage-dark">{t("Ciclo (giorni)")}<NumInput type="number" min={30} max={900} value={c.days} data-cal="days" className="field-input mt-0.5 py-0.5 px-1.5 text-[12px] w-full text-right tabular-nums" onChange={(e) => { const v = Number(e.target.value); set(k, { days: v >= 30 ? Math.min(900, v) : undefined }); }} /></label>
              : c.kind === "per" && Mon(c.h1, (m) => set(k, { h1: m, h2: c.h2 }), "h1", t("Raccolta da"))}
            {ann ? <div className="text-[10.5px] text-sage-dark">{t("Raccolta")}<div className="mt-0.5 py-1 px-1.5 text-[12px] font-semibold text-brand-darker" data-cal="harvest">{monName(c.h1, lang, "long")}</div></div>
              : c.kind === "per" ? Mon(c.h2, (m) => set(k, { h1: c.h1, h2: m }), "h2", t("Raccolta fino a")) : <div className="col-span-2 self-end pb-1 text-[11.5px] font-semibold text-brand-darker" data-cal="harvest">{t("raccolta tutto l'anno")}</div>}
          </div></div>); })}
      <div className="flex gap-3 text-[10px] text-sage-dark">{[["#065f2e", t("Semina")], ["#8fcf9f", t("In campo")], ["#d97706", t("Raccolta")]].map(([c, l]) => <span key={c} className="flex items-center gap-1"><i className="w-2.5 h-2 rounded-[2px] inline-block" style={{ background: c }} />{l}</span>)}</div>
    </div>);
}
