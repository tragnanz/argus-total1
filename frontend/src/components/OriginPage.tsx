"use client";
/**
 * Argus Origin dentro Argus Total e Argus Campo: pagina a tutto schermo per cercare grandi terreni.
 * Il programma è la pagina statica /origin (sorgenti in frontend/origin, `npm run build:origin`);
 * qui si riceve il lotto scelto (verso Total o Campo) e si mandano i terreni da valutare (da un progetto o da un file).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { originArchive, type Polygon } from "@/lib/api";
import { LANGS, useI18n } from "@/lib/i18n";
import { readExchange, toEvaluate, type Exchange, type Spot } from "@/lib/fieldExchange";

export type OriginLot = { nome: string; ha: number; geo: Polygon; nota: string; punti?: Spot[]; diga?: OriginDam; /** ricerca salvata da cui viene, se non ha già un progetto */ ricerca?: number };
/** diga trovata in Origin: Total la rivaluta sullo stesso asse; mesi = acqua per il lotto mese per mese (m³) */
export type OriginDam = { nome: string; asse: number[][]; punto: number[]; h: number; ha: number; kc: number; eff: number; suolo: "sand" | "loam" | "clay"; mesi: number[] };
export type OriginSource = { id: number; name: string; sub?: string };

export default function OriginPage({ open, onClose, projectName = null, onTake, onLot, sources, load, evaluate, host = "total", onApps, onUser, field = true, saved = null }: {
  /** mostra il pulsante dell'app da campo (chi non la può usare non lo vede) */
  field?: boolean;
  /** clic sulla persona: il suo menu lo mostra chi ospita la pagina */
  onUser?: () => void;
  /** clic sul logo di Origin: il menu dei programmi lo mostra chi ospita la pagina */
  onApps?: () => void;
  /** ricerca dell'archivio da riaprire al primo caricamento */
  saved?: number | null;
  open: boolean; onClose: () => void; projectName?: string | null; host?: "total" | "campo" | "solo";   // solo: chi ha Origin senza Total
  /** newProject null = nel progetto aperto */
  onTake?: (lot: OriginLot, newProject: string | null) => Promise<boolean>;
  /** in Argus Campo il lotto passa subito al modulo del progetto nuovo */
  onLot?: (lot: OriginLot) => void;
  sources: () => Promise<OriginSource[]>; load: (id: number) => Promise<Exchange>;
  /** terreni da valutare all'apertura (un oggetto nuovo = un invio) */
  evaluate?: Exchange | null;
}) {
  const { t, lang, setLang, fmt } = useI18n();
  const fr = useRef<HTMLIFrameElement>(null), file = useRef<HTMLInputElement>(null), loaded = useRef(false), sent = useRef<Exchange | null>(null);
  const [seen, setSeen] = useState(false);
  const [lot, setLot] = useState<OriginLot | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [imp, setImp] = useState<OriginSource[] | null | false>(false), [q, setQ] = useState(""), [err, setErr] = useState("");
  useEffect(() => { if (open) setSeen(true); else { setLot(null); setImp(false); } }, [open]);
  const post = useCallback((m: Record<string, unknown>) => fr.current?.contentWindow?.postMessage({ app: "argus-total", ...m }, window.location.origin), []);
  const send = useCallback((x: Exchange) => {
    const l = toEvaluate(x); if (!l.length) { setErr(t("Nessun terreno da valutare: serve almeno un confine.")); return false; }
    post({ t: "campi", nome: x.nome, campi: l.map((v, i) => ({ nome: v.nome || `${t("Campo")} ${i + 1}`, geo: v.geo, ha: v.ha })), punti: x.spots.map((s) => ({ lat: s.lat, lng: s.lng, nome: s.nome, nota: s.nota, colore: s.colore })) });
    return true;
  }, [post, t]);
  const openImport = useCallback(async () => {
    setErr(""); setQ(""); setImp(null);
    const fill = (l: OriginSource[]) => setImp((v) => (v === null ? l : v));   // se intanto la finestra è stata chiusa, resta chiusa
    try { fill(await sources()); } catch { fill([]); setErr(t("Progetti non raggiungibili: controlla la rete.")); }
  }, [sources, t]);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== fr.current?.contentWindow || e.data?.app !== "argus-origin") return;
      if (e.data.t === "chiudi") onClose();
      if (e.data.t === "programmi") onApps?.();
      if (e.data.t === "utente") onUser?.();
      if (e.data.t === "campo") window.location.href = "/campo";
      if (e.data.t === "importa") openImport();
      if (e.data.t === "lingua" && LANGS.some((l) => l.code === e.data.lang)) setLang(e.data.lang);   // scelta in Origin: vale per tutto Argus
      if (e.data.t === "archivio") originArchive(String(e.data.op), e.data).then((r) => post({ t: "archivio", n: e.data.n, r, testi: { prog: t("Progetto"), no: t("Nessun progetto") } }), () => post({ t: "archivio", n: e.data.n, ko: true }));
      if (e.data.t === "lotto" && e.data.geo?.type === "Polygon") { if (onLot) onLot(e.data as OriginLot); else { setLot(e.data as OriginLot); setName(`Origin · ${e.data.nome}`); } }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [onClose, onLot, onApps, onUser, openImport, setLang, post]);
  // la tastiera passa dalla mappa (iframe) alla finestra: così Esc la chiude subito
  const grab = useCallback((e: HTMLDivElement | null) => { if (e && !e.contains(document.activeElement)) e.focus(); }, []);
  const dialog = !!lot || imp !== false;
  useEffect(() => {
    if (!dialog) return;
    const on = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setLot(null); setImp(false); } };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [dialog]);
  // la lingua cambia senza ricaricare la pagina: la ricerca fatta resta
  const [lang0] = useState(lang);
  const tell = useCallback(() => { post({ t: "lingua", lang }); }, [post, lang]);
  useEffect(() => { tell(); }, [tell, open]);
  // ogni volta che si riapre, Origin torna alla schermata iniziale (l'ultima ricerca si può riprendere); con terreni da valutare no
  const was = useRef(open);
  useEffect(() => { if (open && !was.current && loaded.current && !(evaluate && sent.current !== evaluate)) post({ t: "apertura" }); was.current = open; }, [open, evaluate, post]);
  // ricerca scelta dal menu «Archivio» di Total con Origin già caricata
  useEffect(() => { if (open && saved && loaded.current) post({ t: "riprendi", id: saved }); }, [open, saved, post]);
  const pushEval = useCallback(() => { if (loaded.current && open && evaluate && sent.current !== evaluate) { sent.current = evaluate; send(evaluate); } }, [open, evaluate, send]);
  useEffect(() => { pushEval(); }, [pushEval]);
  const take = async (np: string | null) => {
    if (!lot || busy || !onTake) return;
    setBusy(true);
    try { if (await onTake(lot, np)) { setLot(null); onClose(); } } finally { setBusy(false); }
  };
  const fromProject = async (id: number) => {
    setBusy(true); setErr("");
    try { if (send(await load(id))) setImp(false); } catch { setErr(t("Progetti non raggiungibili: controlla la rete.")); } finally { setBusy(false); }
  };
  const fromFile = async (f?: File) => {
    if (!f) return; setBusy(true); setErr("");
    try { const x = await readExchange(f); if (!x.lands.length) setErr(t("Nessun poligono valido nel file (GeoJSON/KML/KMZ).")); else if (send(x)) setImp(false); } catch { setErr(t("Nessun poligono valido nel file (GeoJSON/KML/KMZ).")); } finally { setBusy(false); }
  };
  if (!seen) return null;
  const list = (imp || []).filter((p) => `${p.name} ${p.sub ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  // chiusa resta montata (visibility, non display: la mappa tiene le misure e l'ultima ricerca si può riprendere)
  // nel body: il contenitore di Total è scalato (--ui-scale) e falserebbe le misure a tutto schermo
  return createPortal(
    <div data-origin-page className={"fixed inset-0 z-[3000] bg-[#0b2f3a] " + (open ? "" : "invisible pointer-events-none")} style={{ paddingTop: "env(safe-area-inset-top)" }} aria-hidden={!open}>
      <iframe ref={fr} src={`/origin/index.html?lang=${lang0}${host === "total" ? "" : `&host=${host}`}${field ? "" : "&campo=0"}`} onLoad={() => { loaded.current = true; tell(); pushEval(); if (saved && !evaluate) post({ t: "riprendi", id: saved }); }} title="Argus Origin" className="w-full h-full border-0 bg-[#0b2f3a]" />
      {lot && (
        <div className="absolute inset-0 bg-black/45 flex items-center justify-center p-4" onClick={() => !busy && setLot(null)}>
          <div role="dialog" aria-modal="true" className="bg-white rounded-2xl shadow-2xl w-full max-w-[400px] p-5 space-y-3 font-brand" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-brand-darker">{lot.nome} · {fmt(Math.round(lot.ha))} ha</h3>
            {projectName && (
              <button className="btn-primary w-full text-sm" disabled={busy} data-origin-current onClick={() => take(null)}>{t("Aggiungi a «{name}»", { name: projectName })}</button>
            )}
            <form className={"space-y-2 " + (projectName ? "border-t border-black/10 pt-3" : "")} onSubmit={(e) => { e.preventDefault(); if (name.trim()) take(name.trim()); }}>
              <label className="block text-xs text-sage-dark">{t("Nome progetto")}
                <input autoFocus value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-lg border border-black/15 px-3 py-2 text-sm text-brand-dark" /></label>
              <button className={(projectName ? "btn-ghost" : "btn-primary") + " w-full text-sm"} disabled={busy || !name.trim()} data-origin-new>{t("Crea un nuovo progetto")}</button>
              <p className="text-justify text-xs text-sage-dark">{t("Il progetto nuovo arriva anche in Argus Campo, tra quelli da scaricare, con i punti da controllare sul posto: acqua, impluvio e dighe.")}</p>
            </form>
            <button className="w-full text-xs text-sage-dark py-1" disabled={busy} onClick={() => setLot(null)}>{t("Annulla")}</button>
          </div>
        </div>
      )}
      {imp !== false && (
        <div className="absolute inset-0 bg-black/45 flex items-center justify-center p-4" onClick={() => !busy && setImp(false)}>
          <div role="dialog" aria-modal="true" data-origin-import tabIndex={-1} ref={grab} className="outline-none flex max-h-[80dvh] w-full max-w-[420px] flex-col gap-3 rounded-2xl bg-white p-5 font-brand shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div>
              <h3 className="text-base font-bold text-brand-darker">{t("Terreni da valutare")}</h3>
              <p className="mt-1 text-justify text-xs text-sage-dark">{t("Pendenza, acqua vicina, impluvi e siti per invasi sui terreni rilevati.")}</p>
            </div>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Cerca un progetto")} aria-label={t("Cerca un progetto")} className="w-full rounded-lg border border-black/15 px-3 py-2 text-[16px] text-brand-dark sm:text-sm" />
            <div className="min-h-[72px] flex-1 overflow-y-auto rounded-lg border border-black/10">
              {imp === null ? <p className="p-3 text-sm text-sage-dark">{t("Caricamento…")}</p> : !list.length ? <p className="p-3 text-sm text-sage-dark">{t("Nessun progetto")}</p>
                : list.map((p) => <button key={p.id} type="button" disabled={busy} data-origin-source={p.id} onClick={() => fromProject(p.id)} className="block w-full border-b border-black/5 px-3 py-2.5 text-left last:border-0 hover:bg-nabu-panel"><span className="block truncate text-sm font-semibold text-brand-dark">{p.name}</span>{p.sub && <span className="block truncate text-xs text-sage-dark">{p.sub}</span>}</button>)}
            </div>
            {err && <p data-origin-err className="text-xs font-semibold text-rust">{err}</p>}
            <button type="button" className="btn-ghost w-full text-sm" disabled={busy} onClick={() => file.current?.click()}>{t("Importa un file")} · GeoJSON, KML, KMZ</button>
            <input ref={file} data-origin-file type="file" accept=".geojson,.json,.kml,.kmz,application/geo+json,application/json,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz" className="hidden" onChange={(e) => { fromFile(e.target.files?.[0] ?? undefined); e.target.value = ""; }} />
            <button className="w-full text-xs text-sage-dark py-1" disabled={busy} onClick={() => setImp(false)}>{t("Annulla")}</button>
          </div>
        </div>
      )}
    </div>, document.body);
}
