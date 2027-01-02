"use client";
// Menu del logo: dallo stesso punto si passa a un altro programma di Argus o alla schermata iniziale.
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import AppIcon from "@/components/AppIcon";
import { APPS, type AppKey } from "@/lib/apps";

export default function AppSwitcher({ now, t, onClose, onPick, onFit, apps }: {
  apps?: string[];   // programmi abilitati (assente = tutti)
  now: AppKey; t: (k: string) => string; onClose: () => void; onPick: (k: "origin" | "total" | "smart" | "home" | "clients") => void; onFit?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true);
  }, [onClose]);
  const sub = { origin: "Cerca terreni da sviluppare", total: "Progetta l'impianto", smart: "Migliora un impianto esistente" } as const;
  const row = "flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition hover:bg-brand/10 focus:bg-brand/10 outline-none";
  return createPortal(
    <div className="fixed inset-0 z-[3600]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ui-scale absolute start-4 top-[70px]">
      <div ref={box} tabIndex={-1} role="menu" data-app-menu className="w-[min(340px,calc(100vw-2rem))] rounded-[22px] border border-black/5 bg-white p-2.5 font-sans text-brand-darker shadow-cluster outline-none">
        {(["origin", "total", "smart"] as const).filter((k) => !apps || k === now || apps.includes(k)).map((k) => (
          <button key={k} type="button" role="menuitem" data-app={k} aria-current={k === now} onClick={() => onPick(k)} className={row + (k === now ? " bg-brand/10" : "")}>
            <AppIcon k={k} size={42} />
            <span className="min-w-0 flex-1"><span className="block font-brand text-[15px] font-bold leading-tight">Argus {APPS[k].name}</span><span className="block text-[12.5px] text-sage-dark">{k === now ? t("Sei qui") : t(sub[k])}</span></span>
            {k === now ? <span className="font-bold text-brand">✓</span> : k === "smart" ? <span className="text-sage" aria-hidden>↗</span> : null}
          </button>))}
        <button type="button" role="menuitem" data-app="clients" onClick={() => onPick("clients")} className={row + " mt-1.5 border-t border-black/5 pt-3"}>
          <span className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-xl bg-brand/10 text-brand"><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7.5V19h18V7.5H12L10 5H3zM7 12h10M7 15.5h6" /></svg></span>
          <span className="min-w-0 flex-1"><span className="block font-brand text-[15px] font-bold leading-tight">{t("Clienti e progetti")}</span><span className="block text-[12.5px] text-sage-dark">{t("Un elenco solo per Origin, Total e Smart")}</span></span></button>
        <div className="mx-2 mt-2 flex items-center justify-between border-t border-black/5 pt-2">
          <button type="button" role="menuitem" data-app="home" onClick={() => onPick("home")} className="btn-h rounded-lg px-2 text-[13px] font-semibold text-brand hover:bg-brand/10">{t("Schermata iniziale")}</button>
          {onFit && <button type="button" role="menuitem" data-app="fit" onClick={onFit} className="btn-h rounded-lg px-2 text-[13px] font-medium text-sage-dark hover:bg-brand/10">{t("Inquadra tutto")}</button>}
        </div>
      </div></div>
    </div>, document.body);
}
