"use client";
/**
 * Argus Origin dentro Argus Total: pagina a tutto schermo per cercare grandi terreni.
 * Il programma è la pagina statica /origin (sorgenti in frontend/origin, `npm run build:origin`);
 * qui si riceve il lotto scelto e lo si porta in un progetto.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Polygon } from "@/lib/api";
import { useI18n } from "@/lib/i18n";

export type OriginLot = { nome: string; ha: number; geo: Polygon; nota: string };

export default function OriginPage({ open, onClose, projectName, onTake }: {
  open: boolean; onClose: () => void; projectName: string | null;
  /** newProject null = nel progetto aperto */
  onTake: (lot: OriginLot, newProject: string | null) => Promise<boolean>;
}) {
  const { t, lang, fmt } = useI18n();
  const fr = useRef<HTMLIFrameElement>(null);
  const [seen, setSeen] = useState(false);
  const [lot, setLot] = useState<OriginLot | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setSeen(true); else setLot(null); }, [open]);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== fr.current?.contentWindow || e.data?.app !== "argus-origin") return;
      if (e.data.t === "chiudi") onClose();
      if (e.data.t === "lotto" && e.data.geo?.type === "Polygon") { setLot(e.data as OriginLot); setName(`Origin · ${e.data.nome}`); }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [onClose]);
  useEffect(() => {
    if (!lot) return;
    const on = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setLot(null); } };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [lot]);
  // la lingua cambia senza ricaricare la pagina: la ricerca fatta resta
  const [lang0] = useState(lang);
  const tell = useCallback(() => fr.current?.contentWindow?.postMessage({ app: "argus-total", t: "lingua", lang }, window.location.origin), [lang]);
  useEffect(() => { tell(); }, [tell, open]);
  const take = async (np: string | null) => {
    if (!lot || busy) return;
    setBusy(true);
    try { if (await onTake(lot, np)) { setLot(null); onClose(); } } finally { setBusy(false); }
  };
  if (!seen) return null;
  // chiusa resta montata (visibility, non display: la mappa tiene le misure e la ricerca non si perde)
  // nel body: il contenitore di Total è scalato (--ui-scale) e falserebbe le misure a tutto schermo
  return createPortal(
    <div data-origin-page className={"fixed inset-0 z-[3000] " + (open ? "" : "invisible pointer-events-none")} aria-hidden={!open}>
      <iframe ref={fr} src={`/origin/index.html?lang=${lang0}`} onLoad={tell} title="Argus Origin" className="w-full h-full border-0 bg-[#0d3b26]" />
      {lot && (
        <div className="absolute inset-0 bg-black/45 flex items-center justify-center p-4" onClick={() => !busy && setLot(null)}>
          <div role="dialog" aria-modal="true" className="bg-white rounded-2xl shadow-2xl w-full max-w-[400px] p-5 space-y-3 font-brand" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-brand-darker">{lot.nome} · {fmt(Math.round(lot.ha))} ha</h3>
            {projectName && (
              <button className="btn-primary w-full text-sm py-2.5" disabled={busy} data-origin-current onClick={() => take(null)}>{t("Aggiungi a «{name}»", { name: projectName })}</button>
            )}
            <form className={"space-y-2 " + (projectName ? "border-t border-black/10 pt-3" : "")} onSubmit={(e) => { e.preventDefault(); if (name.trim()) take(name.trim()); }}>
              <label className="block text-xs text-sage-dark">{t("Nome progetto")}
                <input autoFocus value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm text-brand-dark" /></label>
              <button className={(projectName ? "btn-ghost" : "btn-primary") + " w-full text-sm py-2.5"} disabled={busy || !name.trim()} data-origin-new>{t("Crea un nuovo progetto")}</button>
            </form>
            <button className="w-full text-xs text-sage-dark py-1" disabled={busy} onClick={() => setLot(null)}>{t("Annulla")}</button>
          </div>
        </div>
      )}
    </div>, document.body);
}
