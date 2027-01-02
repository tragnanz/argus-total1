"use client";
// Menu a tendina della testata («Archivio», «Strumenti»): lo stesso componente è in Argus Smart, src/components/TopMenus.tsx.
import { useEffect, useMemo, useRef, useState } from "react";

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Esc chiude, le frecce scorrono le voci. */
function useMenuKeys(on: boolean, close: () => void, box: React.RefObject<HTMLElement>) {
  useEffect(() => {
    if (!on) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const l = Array.from(box.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)") ?? []), i = l.indexOf(document.activeElement as HTMLElement); l[(i + (e.key === "ArrowDown" ? 1 : l.length - 1) + (i < 0 && e.key === "ArrowUp" ? 1 : 0)) % l.length]?.focus(); }
    };
    window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true);
  }, [on, close, box]);
}

export type Item = { k: string; label: string; run: () => void; off?: boolean; kb?: string; red?: boolean; on?: boolean; dot?: boolean; tip?: string } | { k: string; sep: true } | { k: string; head: string } | { k: string; rec: string; sub: string; run: () => void };
export function BarMenu({ id, label, items, onOpen, active, dot }: { id: string; label: string; items: Item[]; onOpen?: () => void; active?: boolean; dot?: boolean }) {
  const [on, setOn] = useState(false), box = useRef<HTMLDivElement>(null), close = useMemo(() => () => setOn(false), []), M = isMac();
  useMenuKeys(on, close, box);
  return (
    <div ref={box} className="relative">
      <button type="button" data-menu={id} aria-haspopup="menu" aria-expanded={on} onClick={() => { if (!on) onOpen?.(); setOn(!on); }} className={"nav-pill relative flex items-center gap-1.5 " + (on ? "bg-white/15" : active ? "nav-pill-active" : "")}>{label}{dot && <span className="absolute right-0.5 top-1 h-2 w-2 animate-pulse rounded-full bg-white" />}</button>
      {on && (<>
        <div className="fixed inset-0" onClick={close} />
        <div role="menu" data-menu-list={id} className="widget absolute start-0 top-full z-10 mt-2 w-72 p-1.5 font-sans">{items.map((x) => "sep" in x ? <div key={x.k} className="my-1 border-t border-black/5" />
          : "head" in x ? <div key={x.k} className="px-2.5 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-sage-dark">{x.head}</div>
          : "rec" in x ? <button key={x.k} type="button" role="menuitem" data-item={x.k} onClick={() => { setOn(false); x.run(); }} className="block w-full rounded-lg px-2.5 py-1 text-left outline-none transition hover:bg-brand/10 focus:bg-brand/10"><span className="block truncate text-[12.5px] text-brand-darker">{x.rec}</span><span className="block truncate text-[10.5px] text-sage-dark">{x.sub}</span></button>
          : <button key={x.k} type="button" role="menuitem" data-item={x.k} disabled={x.off} title={x.tip} onClick={() => { setOn(false); x.run(); }} className={"flex w-full items-center gap-3 rounded-lg px-2.5 py-1.5 text-left text-[13px] outline-none transition hover:bg-brand/10 focus:bg-brand/10 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent " + (x.red ? "text-danger" : x.on ? "font-semibold text-brand-dark" : "text-brand-darker")}><span className="flex-1 truncate">{x.label}</span>{x.dot && <span className="h-2 w-2 animate-pulse rounded-full bg-brand" />}{x.on && <span>✓</span>}{x.kb && <span className="text-[11px] text-sage-dark">{M ? `⌘${x.kb}` : `Ctrl+${x.kb}`}</span>}</button>)}</div>
      </>)}
    </div>);
}
