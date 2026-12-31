"use client";
// Infrastrutture › Edifici › Resa per ettaro: per ogni coltura quanto rende senza e con irrigazione, con o senza concimi, nel luogo del progetto.
import { useEffect, useMemo, useState } from "react";
import { countryAt, hasYield, yieldClimate, yieldCountries, yieldsFor, type YieldCfg, type YieldClim } from "@/lib/yields";

type Fmt = (n: number, o?: Intl.NumberFormatOptions) => string;
type T = (k: string, v?: Record<string, string | number>) => string;

export default function YieldPanel({ cal, awc, rows, cfg, set, at, fallback, onApply, lang, t, fmt }: {
  cal: Record<string, { sow: number; days: number }>; awc: number; rows: { key: string; label: string; ha: number; y: number }[]; cfg: YieldCfg; set: (p: Partial<YieldCfg>) => void; at: [number, number] | null;
  fallback: () => Promise<YieldClim | null>; onApply: (y: Record<string, number>, used: NonNullable<YieldCfg["used"]>) => void; lang: string; t: T; fmt: Fmt;
}) {
  const [clim, setClim] = useState<YieldClim | null>(null), [busy, setBusy] = useState(false), [open, setOpen] = useState<string | null>(null), [tick, setTick] = useState(0);
  const spot = at ? `${at[0].toFixed(1)},${at[1].toFixed(1)}` : "";
  useEffect(() => {
    if (!at) return; let live = true; setBusy(true);
    (async () => {
      const [c, iso] = await Promise.all([yieldClimate(at[0], at[1]).then((x) => x ?? fallback()), cfg.auto && cfg.at === spot ? Promise.resolve(cfg.auto) : countryAt(at[0], at[1])]);
      if (!live) return; setClim(c); setBusy(false);
      if (iso && (iso !== cfg.auto || cfg.at !== spot)) set({ auto: iso, at: spot });
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot, tick]);
  const iso = cfg.iso ?? cfg.auto ?? "";
  const names = useMemo(() => { let d: Intl.DisplayNames | null = null; try { d = new Intl.DisplayNames([lang], { type: "region" }); } catch { /* sigla */ }
    const nm = (c: string) => { try { return d?.of(c) ?? c; } catch { return c; } };
    return [...new Set([...yieldCountries(), ...(cfg.auto ? [cfg.auto] : [])])].map((c) => [c, nm(c)] as const).sort((a, b) => a[1].localeCompare(b[1], lang)); }, [lang, cfg.auto]);
  const Y = useMemo(() => (clim && at ? yieldsFor(rows.map((r) => r.key), clim, at[0], iso, cfg, awc, cal) : []), [clim, spot, iso, awc, cal, cfg.fert, cfg.two, cfg.lvl, rows]);   // eslint-disable-line react-hooks/exhaustive-deps
  const v1 = (x: number) => fmt(x, { maximumFractionDigits: x < 20 ? 1 : 0 }), n0 = (x: number) => fmt(Math.round(x));
  const R = Y.map((y) => ({ ...y, row: rows.find((r) => r.key === y.key)! })), skip = rows.filter((r) => !hasYield(r.key));
  const tot = (k: "dry" | "wet") => R.reduce((a, x) => a + x[k] * x.perY * x.row.ha, 0), r1 = (v: number) => (v >= 20 ? Math.round(v) : Math.round(v * 10) / 10), pick = (x: { dry: number; wet: number; perY: number }) => r1((cfg.irr ? x.wet : x.dry) * x.perY);
  const same = R.length > 0 && R.every((x) => Math.abs(x.row.y - pick(x)) < 0.06);
  const mon = (m: number) => { try { return new Date(2001, m, 1).toLocaleString(lang, { month: "long" }); } catch { return String(m + 1); } };
  const Sw = ({ on, label, k }: { on: boolean; label: string; k: "irr" | "fert" | "two" }) => (
    <button type="button" role="switch" aria-checked={on} data-yield-sw={k} onClick={() => set({ [k]: !on })} className={"flex-1 flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[12px] border transition-colors " + (on ? "bg-brand/10 border-brand text-brand-darker font-semibold" : "bg-white border-black/10 text-sage-dark")}>
      <span>{label}</span><span className={"relative w-8 h-[18px] rounded-full transition-colors shrink-0 " + (on ? "bg-brand" : "bg-black/20")}><span className={"absolute top-[2px] w-[14px] h-[14px] rounded-full bg-white shadow transition-all " + (on ? "left-[16px]" : "left-[2px]")} /></span></button>);
  if (!at) return <p className="text-[11px] text-sage-dark mt-2">{t("Disegna un campo per calcolare il clima dell'area.")}</p>;
  const hd = (on: boolean) => "font-medium px-1 py-1 text-right leading-tight " + (on ? "text-brand-darker bg-brand/10 rounded-t-md" : "");
  const td = (on: boolean) => "px-1 py-1 text-right tabular-nums " + (on ? "bg-brand/10 font-bold text-brand-darker" : "text-sage-dark");
  return (
    <div className="mt-2 rounded-xl bg-white border border-black/10 p-2 space-y-2" data-yield>
      <label className="flex items-center gap-2 text-[11px] text-sage-dark"><span className="shrink-0">{t("Paese")}</span>
        <select className="field-input py-1 text-[12px] flex-1 min-w-0" value={iso} data-yield-country onChange={(e) => set({ iso: e.target.value === cfg.auto ? undefined : e.target.value })}>
          {!iso && <option value="">—</option>}{names.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></label>
      <div className="seg">{([["avg", t("Media del Paese")], ["good", t("Buona tecnica")]] as const).map(([k, l]) => <div key={k} className="seg-item" data-active={cfg.lvl === k} data-yield-lvl={k} onClick={() => set({ lvl: k })}>{l}</div>)}</div>
      <div className="flex gap-2"><Sw k="irr" on={cfg.irr} label={t("Irrigazione")} /><Sw k="fert" on={cfg.fert} label={t("Concimi")} /></div>
      {Y.some((y) => y.sow2 != null) && <div className="flex"><Sw k="two" on={cfg.two} label={t("Secondo raccolto irriguo in stagione secca")} /></div>}
      {!busy && !iso && <p className="text-[11px] text-amber-700" data-yield-noiso>{t("Paese non riconosciuto: sceglilo dall'elenco per usare le sue rese medie.")}</p>}
      {busy && !clim && <p className="text-[11px] text-sage-dark">{t("Carico dieci anni di pioggia del luogo…")}</p>}
      {!busy && !clim && <p className="text-[11px] text-danger">{t("Dati climatici non disponibili (connessione?).")} <button className="underline" onClick={() => setTick(tick + 1)}>{t("Riprova")}</button></p>}
      {clim && R.length > 0 && (<>
        <table className="w-full text-[11.5px]" data-yield-table>
          <thead><tr className="text-sage-dark align-bottom"><th className="font-medium text-left">{t("Coltura")}<span className="block text-[10px] font-normal">t/ha</span></th><th className={hd(!cfg.irr)}>{t("Senza irrigazione")}</th><th className={hd(cfg.irr)}>{t("Con irrigazione")}</th><th className="font-medium px-1 text-right">{t("Aumento")}<span className="block text-[10px] font-normal">{t("per raccolto")}</span></th></tr></thead>
          <tbody>{R.map((x) => { const up = (w: number) => { const p = x.dry > 0 ? Math.round((w / x.dry - 1) * 100) : 0; return p > 300 ? `×${v1(w / x.dry)}` : `+${p}%`; }, op = open === x.key; return [
            <tr key={x.key} className="border-t border-black/5 cursor-pointer" data-yield-row={x.key} onClick={() => setOpen(op ? null : x.key)}>
              <td className="py-1 text-brand-darker"><span className="text-sage-dark">{op ? "▾" : "▸"}</span> {x.row.label}{x.warn && <span className="text-amber-600" title={x.warn === "cold" ? t("Clima troppo freddo per questa coltura") : t("Inverno troppo caldo per questa coltura")}> ⚠</span>}</td>
              <td className={td(!cfg.irr)} data-yield-dry>{v1(x.dry)}</td><td className={td(cfg.irr)} ><span data-yield-wet>{v1(x.wet)}</span>{(x.cyc > 1 || x.months > 12) && <span className="block text-[9.5px] font-normal text-sage-dark leading-none whitespace-nowrap">{x.cyc > 1 ? `2 × ${v1(x.wet1)}` : t("ogni {n} mesi", { n: x.months })}</span>}</td>
              <td className="px-1 text-right tabular-nums whitespace-nowrap text-brand-mid font-medium"><span data-yield-up>{up(x.wet1)}</span>{x.cyc > 1 && <span className="block text-[9.5px] font-normal text-sage-dark leading-none">{t("{p} l'anno", { p: up(x.wet) })}</span>}</td></tr>,
            op && <tr key={x.key + "d"}><td colSpan={4} className="pb-1.5"><div className="bg-panel rounded-lg px-2 py-1.5 text-[11px] text-sage-dark leading-snug space-y-0.5" data-yield-detail>
              <div>{t("La pioggia copre il {p}% del fabbisogno: mancano in media {m} mm.", { p: x.rainPct, m: n0(x.defMm) })}</div>
              {!x.local && <div>{t("Contano anche i brevi periodi secchi nelle fasi delicate, come la fioritura: effetto tarato su prove di mais a Parakou, in Benin (+27% con l'irrigazione, a parità di ciclo).")}</div>}
              {x.worst != null && <div>{t("Senza irrigazione, nell'anno più secco: {y} t/ha.", { y: v1(x.worst) })}</div>}
              {x.months > 12 && <div>{t("Resa per raccolto, uno ogni {n} mesi: all'anno {a} t/ha senza irrigazione e {b} con.", { n: x.months, a: v1(x.dry * x.perY), b: v1(x.wet * x.perY) })}</div>}
              {x.local && <div>{t("Tarata sul Benin: rese dell'ananas in asciutto rilevate nel Paese e prove irrigue in Ghana e Cina (da nessun aumento a +46%).")}</div>}
              {x.sow != null && <div>{t("Semina considerata: {m} (si cambia nel calendario della coltura).", { m: mon(x.sow) })}</div>}
              {x.sow2 != null && <div>{t("Con l'irrigazione c'è posto per un secondo ciclo, da {m}.", { m: mon(x.sow2) })}</div>}
              <div>{x.src === "nat" ? t("Resa media rilevata nel Paese (FAOSTAT): {y} t/ha.", { y: v1(x.nat ?? 0) }) : x.src === "zone" ? t("Nel Paese il dato non c'è: uso la media dei Paesi con clima simile.") : t("Coltura non rilevata da FAOSTAT: valore tipico.")}</div>
              {x.sorghum && <div>{t("Per i cereali qui valgono sorgo e miglio.")}</div>}
              {x.warn && <div className="text-amber-700">{x.warn === "cold" ? t("Clima troppo freddo per questa coltura") : t("Inverno troppo caldo per questa coltura")}</div>}
            </div></td></tr>]; })}</tbody>
          <tfoot><tr className="border-t border-black/20 font-semibold text-brand-darker" data-yield-tot><td className="py-1">{t("t/anno")}</td><td className={td(!cfg.irr)}>{n0(tot("dry"))}</td><td className={td(cfg.irr)}>{n0(tot("wet"))}</td><td className="px-1 text-right tabular-nums text-brand-mid">+{n0(tot("wet") - tot("dry"))}</td></tr></tfoot>
        </table>
        <button className="btn-primary w-full" disabled={same} data-yield-apply onClick={() => onApply(Object.fromEntries(R.map((x) => [x.key, pick(x)])), { irr: cfg.irr, fert: cfg.fert, lvl: cfg.lvl, iso, v: Object.fromEntries(R.map((x) => [x.key, [r1(x.dry * x.perY), r1(x.wet * x.perY)]])), cyc: Object.fromEntries(R.map((x) => [x.key, x.cyc])) })}>
          {same ? t("Rese in uso ✓") : cfg.irr ? t("Usa le rese con irrigazione") : t("Usa le rese senza irrigazione")}</button>
        {skip.length > 0 && <p className="text-[10.5px] text-sage-dark">{t("Senza proposta: {l}.", { l: skip.map((r) => r.label).join(", ") })}</p>}
      </>)}
      {clim && !clim.days && <p className="text-[10.5px] text-amber-700">{t("Pioggia giornaliera non disponibile: uso le medie mensili, che nascondono i periodi secchi.")} <button className="underline" onClick={() => setTick(tick + 1)}>{t("Riprova")}</button></p>}
      <p className="text-[10px] text-sage-dark leading-snug">{t("Stima di massima, t/ha l'anno. Base: rese medie nazionali FAOSTAT 2020–2024; effetto dell'acqua con il metodo FAO su dieci anni di clima del luogo; effetto dei concimi da valori tipici. «Buona tecnica» è il livello dei Paesi migliori con clima simile.")}</p>
    </div>);
}
