"use client";
// Campo in cui si lavora e varianti: ogni variante è un progetto completo e modificabile.
import { useEffect, useRef, useState } from "react";
import * as api from "@/lib/api";

type T = (k: string, v?: Record<string, string | number>) => string;
export type VarLevel = "field" | "project";

export function VariantBar({ t, tree, scope, field, split, ro, busy, onField, onOpen, onNew, onMenu, onCompare }: {
  t: T; tree: api.VariantTree; scope: number | null; field: number | null; split: boolean; ro: boolean; busy: boolean;
  onField: (id: number | null) => void; onOpen: (v: api.VariantOut) => void; onNew: (l: VarLevel) => void; onMenu: (a: "rename" | "copy" | "choose" | "delete", v: api.VariantOut) => void; onCompare: (l: VarLevel | "fields") => void;
}) {
  const [menu, setMenu] = useState<number | null>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (menu == null) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setMenu(null); } }, c = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest?.("[data-var-menu]")) setMenu(null); };
    window.addEventListener("keydown", k, true); window.addEventListener("mousedown", c, true);
    return () => { window.removeEventListener("keydown", k, true); window.removeEventListener("mousedown", c, true); };
  }, [menu]);
  const multi = tree.fields.length > 1, cur = tree.fields.find((f) => f.id === field);
  const add = (l: VarLevel, lab: string) => !ro && <button type="button" data-var-new={l} disabled={busy} className="shrink-0 rounded-full border border-dashed border-brand/50 px-2.5 py-1 text-[11.5px] font-medium text-brand transition hover:bg-brand/10 disabled:opacity-50" onClick={() => onNew(l)}>+ {lab}</button>;
  const row = (l: VarLevel, title: string, vs: api.VariantOut[]) => (
    <div data-var-row={l}>
      <div className={"flex items-center gap-2 " + (vs.length ? "mb-1" : "")}><span className="flex-1 truncate text-[11px] font-semibold text-sage-dark">{title}</span>
        {vs.length > 1 && <button type="button" data-var-compare={l} className="text-[11px] font-medium text-brand hover:underline" onClick={() => onCompare(l)}>{t("Confronta")}</button>}{!vs.length && add(l, t("Crea una variante"))}</div>
      {vs.length > 0 && <div className="flex flex-wrap items-center gap-1">
        {vs.map((v) => (
          <span key={v.id} data-var={v.id} data-var-on={v.active ? "1" : undefined} className={"relative inline-flex max-w-full items-center rounded-full border text-[11.5px] transition " + (v.active ? "border-brand bg-brand text-white" : "border-brand/25 bg-white text-brand-darker hover:border-brand")}>
            <button type="button" disabled={busy || v.active} onClick={() => onOpen(v)} className="min-w-0 truncate py-1 pl-2.5 pr-1 font-medium disabled:cursor-default" title={v.active ? t("Variante aperta: le modifiche si salvano qui") : t("Apri questa variante")}>{v.chosen && <span className={v.active ? "text-amber-200" : "text-amber-500"}>★ </span>}{v.name}</button>
            {!ro && <span data-var-menu className="shrink-0"><button type="button" aria-label={t("Comandi della variante")} aria-haspopup="menu" aria-expanded={menu === v.id} className="py-1 pl-0.5 pr-2 opacity-70 hover:opacity-100" onClick={() => setMenu(menu === v.id ? null : v.id)}>⋯</button>
              {menu === v.id && <div role="menu" className="widget absolute left-0 top-full z-20 mt-1 w-52 p-1 text-brand-darker">
                {([["rename", t("Rinomina")], ["copy", t("Duplica")], ["choose", v.chosen ? t("Togli la stella") : t("Segna come scelta")], ["delete", t("Elimina")]] as const).map(([a, lab]) => (
                  <button key={a} type="button" role="menuitem" data-var-do={a} className={"block w-full rounded-md px-2.5 py-1.5 text-left text-[12.5px] hover:bg-brand/10 " + (a === "delete" ? "text-danger" : "")} onClick={() => { setMenu(null); onMenu(a, v); }}>{lab}</button>))}</div>}</span>}
          </span>))}
        {add(l, t("Variante"))}
      </div>}
    </div>);
  return (
    <section ref={box} className="space-y-2.5" data-variants>
      {multi && (
        <label className="block"><span className="mb-1 block text-[11px] font-semibold text-sage-dark">{t("Stai lavorando su")}</span>
          <select data-field-scope className="field-input" disabled={busy} value={scope ?? ""} onChange={(e) => onField(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{t("Tutto il progetto")}</option>{tree.fields.map((f) => <option key={f.id} value={f.id}>{t("Campo")}: {f.name}</option>)}
          </select></label>)}
      {cur && row("field", t("Varianti del campo «{n}»", { n: cur.name }), cur.variants)}
      {row("project", t("Varianti di tutto il progetto"), tree.project)}
      {multi && split && scope == null && <button type="button" data-var-fields className="text-[11px] font-medium text-brand hover:underline" onClick={() => onCompare("fields")}>{t("Riepilogo dei campi")}</button>}
    </section>
  );
}

/** Nome e punto di partenza di una nuova variante. */
export function NewVariant({ t, level, field, name0, from, onClose, onCreate }: {
  t: T; level: VarLevel; field: string; name0: string; from: string | null; onClose: () => void; onCreate: (name: string, empty: boolean) => void;
}) {
  const [name, setName] = useState(name0), [empty, setEmpty] = useState(false);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }; window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true); }, [onClose]);
  const opt = (v: boolean, a: string, b: string) => (
    <label className={"flex cursor-pointer gap-2.5 rounded-xl border p-3 transition " + (empty === v ? "border-brand bg-brand/5" : "border-black/10 hover:border-brand/40")}>
      <input type="radio" name="from" data-var-from={v ? "empty" : "copy"} className="mt-0.5 accent-brand" checked={empty === v} onChange={() => setEmpty(v)} /><span><span className="block text-[13px] font-semibold text-brand-darker">{a}</span><span className="block text-[12px] leading-snug text-sage-dark">{b}</span></span></label>);
  return (
    <div className="fixed inset-0 z-[3000] flex items-center justify-center bg-nabu-green/45 p-4 font-sans" data-var-dialog onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form role="dialog" aria-modal="true" className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 shadow-2xl" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onCreate(name.trim(), empty); }}>
        <h2 className="font-brand text-[17px] font-bold text-brand-darker">{level === "field" ? t("Nuova variante del campo «{n}»", { n: field }) : t("Nuova variante di tutto il progetto")}</h2>
        <label className="block"><span className="mb-1 block text-[12px] font-semibold text-sage-dark">{t("Nome della variante")}</span>
          <input autoFocus data-var-name className="field-input" maxLength={200} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} /></label>
        {from == null && <div className="space-y-2"><span className="block text-[12px] font-semibold text-sage-dark">{t("Parti da")}</span>
          {opt(false, t("Una copia di quella aperta"), t("Tutto uguale: poi cambi quello che vuoi, l'altra non si tocca."))}
          {opt(true, t("Solo il terreno"), level === "field" ? t("Confine, aree escluse, corsi d'acqua, suolo e clima: l'impianto si disegna da zero.") : t("I confini dei campi, senza sottocampi, impianti e opere."))}</div>}
        <div className="flex justify-end gap-2 pt-1"><button type="button" className="btn-ghost" onClick={onClose}>{t("Annulla")}</button><button type="submit" data-var-ok className="btn-primary" disabled={!name.trim()}>{t("Crea e apri")}</button></div>
      </form>
    </div>
  );
}
