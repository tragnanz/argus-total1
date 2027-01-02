"use client";
// Menu della persona, in alto a destra: chi è, crediti satellitari, gestione utenti, uscita. Lo stesso in Argus Total (anche per Origin) e in Argus Smart.
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

export const IcoUser = () => <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" /></svg>;
type Use = { scope?: "org" | "user"; requests_used: number; requests_limit: number | null; requests_remaining: number | null };

export default function UserMenu({ t, lang, me, usage, onClose, onUsers, onSettings, onOut }: {
  t: (k: string, v?: Record<string, string | number>) => string; lang: string; me: { email: string; full_name?: string | null } | null; usage: Use | null;
  onClose: () => void; onUsers?: () => void; /** solo in Smart: marchio dei report e chiave Gaia */ onSettings?: () => void; onOut: () => void;
}) {
  const box = useRef<HTMLDivElement>(null), n = (v: number) => v.toLocaleString(lang, { useGrouping: "always" as unknown as boolean });
  useEffect(() => {
    box.current?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true);
  }, [onClose]);
  const none = usage?.scope === "org" && !usage.requests_limit;   // quota dell'organizzazione non impostata: si dice solo quanto si è usato
  const lim = none ? null : usage?.requests_limit ?? null, left = usage && lim != null ? Math.max(0, usage.requests_remaining ?? lim - usage.requests_used) : null, pct = lim ? Math.min(100, (100 * (left ?? 0)) / lim) : 0;
  const row = "flex min-h-[40px] w-full items-center rounded-xl px-3 text-left text-[13.5px] font-medium outline-none transition hover:bg-brand/10 focus-visible:bg-brand/10";
  return createPortal(
    <div className="fixed inset-0 z-[3600]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ui-scale absolute end-4 top-[70px]"><div ref={box} tabIndex={-1} role="menu" data-user-menu aria-label={t("Il tuo account")} className="w-[min(300px,calc(100vw-2rem))] rounded-[22px] border border-black/5 bg-white p-2.5 font-sans text-brand-darker shadow-cluster outline-none">
        {me && <div className="px-3 pb-2.5 pt-1.5"><div className="truncate font-brand text-[15px] font-bold leading-tight">{me.full_name || me.email}</div>{me.full_name && <div className="truncate text-[12.5px] text-sage-dark">{me.email}</div>}</div>}
        {usage && <div data-credits className="mb-1.5 rounded-2xl bg-brand/5 px-3 py-2.5">
          <div className="flex items-baseline justify-between gap-3"><span className="text-[12.5px] text-sage-dark">{t("Crediti residui")}</span><b className={"text-[17px] tabular-nums " + (lim && pct < 20 ? "text-danger" : "")}>{none ? "—" : left == null ? t("Illimitati") : n(left)}</b></div>
          {lim != null && lim > 0 && <div className="my-1.5 h-1.5 overflow-hidden rounded-full bg-black/10"><div className={"h-full rounded-full " + (pct < 20 ? "bg-danger" : "bg-brand")} style={{ width: `${pct}%` }} /></div>}
          <div className="text-[11.5px] tabular-nums text-sage-dark">{lim == null ? t("{u} usati", { u: n(usage.requests_used) }) : t("{u} usati su {n}", { u: n(usage.requests_used), n: n(lim) })}{usage.scope === "org" ? ` · ${t("tutta l'organizzazione")}` : ""}</div>
        </div>}
        {onUsers && <button type="button" role="menuitem" data-user-users onClick={() => { onClose(); onUsers(); }} className={row}>{t("Gestione utenti")}</button>}
        {onSettings && <button type="button" role="menuitem" data-user-settings onClick={() => { onClose(); onSettings(); }} className={row}>{t("Impostazioni")}</button>}
        <button type="button" role="menuitem" data-user-out onClick={onOut} className={row + " text-danger"}>{t("Esci")}</button>
      </div></div>
    </div>, document.body);
}
