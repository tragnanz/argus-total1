"use client";
// Menu «File» e finestre Apri / Nuovo / Rinomina, come in un programma da ufficio.
import { useEffect, useMemo, useRef, useState } from "react";
import * as api from "@/lib/api";

type T = (k: string, v?: Record<string, string | number>) => string;
export type FileDlg = null | { k: "open" } | { k: "new" } | { k: "rename"; what: "client" | "project"; id: number; name: string };
const mac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const RK = "argus.recent";
export const recentIds = (): number[] => { try { const l = JSON.parse(localStorage.getItem(RK) || "[]"); return Array.isArray(l) ? l.filter((x) => Number.isInteger(x)) : []; } catch { return []; } };
export function noteRecent(id: number) { try { localStorage.setItem(RK, JSON.stringify([id, ...recentIds().filter((x) => x !== id)].slice(0, 8))); } catch { /* */ } }

export function FileMenu({ t, hasProject, saving, all, clients, current, onDlg, onOpen, onSave, onImport, onExport, onRename, onDelete, onClose, onPull }: {
  t: T; hasProject: boolean; saving: boolean; all: api.Project[]; clients: api.Client[]; current: number | null; onPull: () => void;
  onDlg: (d: FileDlg) => void; onOpen: (p: api.Project) => void; onSave: () => void; onImport: () => void; onExport: () => void;
  onRename: (w: "client" | "project") => void; onDelete: (w: "client" | "project") => void; onClose: () => void;
}) {
  const [on, setOn] = useState(false), box = useRef<HTMLDivElement>(null), M = mac();
  useEffect(() => {
    if (!on) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); setOn(false); }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const l = [...(box.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? [])], i = l.indexOf(document.activeElement as HTMLButtonElement); l[(i + (e.key === "ArrowDown" ? 1 : l.length - 1) + (i < 0 && e.key === "ArrowUp" ? 1 : 0)) % l.length]?.focus(); }
    };
    window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true);
  }, [on]);
  const rec = useMemo(() => (on ? recentIds().filter((i) => i !== current).map((i) => all.find((p) => p.id === i)).filter((p): p is api.Project => !!p).slice(0, 5) : []), [on, all, current]);
  const item = (key: string, label: string, run: () => void, o: { off?: boolean; kb?: string; red?: boolean } = {}) => (
    <button key={key} type="button" role="menuitem" disabled={o.off} data-file-item={key} onClick={() => { setOn(false); run(); }}
      className={"flex w-full items-center gap-4 rounded-lg px-2.5 py-1.5 text-left text-[13px] outline-none transition hover:bg-brand/10 focus:bg-brand/10 disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent " + (o.red ? "text-danger" : "text-brand-darker")}>
      <span className="flex-1 truncate">{label}</span>{o.kb && <span className="text-[11px] text-sage-dark">{M ? `⌘${o.kb}` : `Ctrl+${o.kb}`}</span>}
    </button>);
  const sep = (k: string) => <div key={k} className="my-1 border-t border-black/5" />;
  return (
    <div ref={box} className="relative">
      <button type="button" data-file aria-haspopup="menu" aria-expanded={on} onClick={() => { if (!on) onPull(); setOn(!on); }}
        className={"nav-pill flex items-center gap-1.5 text-[13px] font-semibold " + (on ? "bg-white/15" : "")}>{t("File")}<span className="text-[9px] opacity-70">▾</span></button>
      {on && (<>
        <div className="fixed inset-0" onClick={() => setOn(false)} />
        <div role="menu" data-file-menu className="widget absolute left-0 top-full z-10 mt-2 w-72 p-1.5 font-sans">
          {item("new", `${t("Nuovo progetto")}…`, () => onDlg({ k: "new" }))}
          {item("open", `${t("Apri")}…`, () => onDlg({ k: "open" }), { kb: "O" })}
          {rec.length > 0 && <div className="px-2.5 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-sage-dark">{t("Recenti")}</div>}
          {rec.map((p) => (
            <button key={p.id} type="button" role="menuitem" data-file-recent={p.id} onClick={() => { setOn(false); onOpen(p); }} className="block w-full rounded-lg px-2.5 py-1 text-left outline-none transition hover:bg-brand/10 focus:bg-brand/10">
              <span className="block truncate text-[12.5px] text-brand-darker">{p.name}</span><span className="block truncate text-[10.5px] text-sage-dark">{clients.find((c) => c.id === p.client_id)?.name ?? t("Senza cliente")}</span></button>))}
          {sep("a")}
          {item("save", saving ? t("Salvo…") : t("Salva"), onSave, { off: !hasProject || saving, kb: "S" })}
          {item("import", `${t("Importa")}…`, onImport, { off: !hasProject })}
          {item("export", `${t("Esporta")}…`, onExport, { off: !hasProject })}
          {sep("b")}
          {item("rename-project", `${t("Rinomina progetto")}…`, () => onRename("project"), { off: !hasProject })}
          {item("rename-client", `${t("Rinomina cliente")}…`, () => onRename("client"), { off: !hasProject })}
          {item("close", t("Chiudi progetto"), onClose, { off: !hasProject })}
          {sep("c")}
          {item("delete-project", `${t("Elimina progetto")}…`, () => onDelete("project"), { off: !hasProject, red: true })}
        </div>
      </>)}
    </div>
  );
}

export function FileDialog({ t, lang, dlg, all, clients, current, currentClient, onDlg, onOpen, onCreate, onRename, onDeleteClient }: {
  t: T; lang: string; dlg: NonNullable<FileDlg>; all: api.Project[] | null; clients: api.Client[]; current: number | null; currentClient: number | null; onDlg: (d: FileDlg) => void;
  onOpen: (p: api.Project) => void; onCreate: (v: { name: string; crop?: string; client_id: number | null; client_name?: string }) => Promise<void>;
  onRename: (w: "client" | "project", id: number, name: string) => Promise<void>; onDeleteClient: (id: number) => void;
}) {
  const [q, setQ] = useState(""), [cli, setCli] = useState<number | "all" | "none">("all"), [hi, setHi] = useState(0), [busy, setBusy] = useState(false);
  const [name, setName] = useState(dlg.k === "rename" ? dlg.name : ""), [crop, setCrop] = useState(""), [cid, setCid] = useState<string>(currentClient != null ? String(currentClient) : clients.length ? String(clients[0].id) : "new"), [cname, setCname] = useState("");
  const close = () => onDlg(null), list = useRef<HTMLDivElement>(null);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onDlg(null); } }; window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true); }, [onDlg]);
  const recent = useMemo(() => recentIds(), []);
  const cn = (p: api.Project) => clients.find((c) => c.id === p.client_id)?.name ?? "";
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase(), rk = (p: api.Project) => { const i = recent.indexOf(p.id); return i < 0 ? 99 : i; };
    return (all ?? []).filter((p) => (cli === "all" || (cli === "none" ? p.client_id == null : p.client_id === cli)) && (!s || `${p.name} ${cn(p)} ${p.crop ?? ""}`.toLowerCase().includes(s)))
      .sort((a, b) => rk(a) - rk(b) || b.created_at.localeCompare(a.created_at) || b.id - a.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, clients, q, cli, recent]);
  useEffect(() => { setHi(0); }, [q, cli]);
  useEffect(() => { list.current?.querySelector(`[data-row="${hi}"]`)?.scrollIntoView({ block: "nearest" }); }, [hi]);
  const keys = (e: React.KeyboardEvent) => { if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(rows.length - 1, h + 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); } else if (e.key === "Enter" && rows[hi]) { e.preventDefault(); onOpen(rows[hi]); } };
  // le date del server sono in UTC senza fuso
  const when = (d?: string | null, time = false) => { if (!d) return "—"; const x = new Date(/Z|[+-]\d\d:\d\d$/.test(d) ? d : d + "Z"), o = { day: "2-digit", month: "2-digit", year: "numeric" } as const; return time ? x.toLocaleString(lang, { ...o, hour: "2-digit", minute: "2-digit" }) : x.toLocaleDateString(lang, o); };
  const info = (k: string, cls: string, d: string, by?: string | null) => <span data-file-col={k} className={cls}><span className="block truncate text-[12.5px] text-brand-darker" title={by ?? undefined}>{by || "—"}</span><span className="block truncate text-[11.5px] tabular-nums text-sage-dark">{d}</span></span>;
  const count = (c: number | "none") => (all ?? []).filter((p) => (c === "none" ? p.client_id == null : p.client_id === c)).length;
  const title = dlg.k === "open" ? t("Apri un progetto") : dlg.k === "new" ? t("Nuovo progetto") : dlg.what === "client" ? t("Rinomina cliente") : t("Rinomina progetto");
  const valid = dlg.k === "new" ? !!name.trim() && (cid !== "new" || !!cname.trim()) : !!name.trim();
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (!valid || busy) return; setBusy(true);
    try { if (dlg.k === "new") await onCreate({ name: name.trim(), crop: crop.trim() || undefined, client_id: cid === "new" ? null : Number(cid), client_name: cid === "new" ? cname.trim() : undefined }); else if (dlg.k === "rename") await onRename(dlg.what, dlg.id, name.trim()); } finally { setBusy(false); }
  }
  const cRow = (k: number | "all" | "none", l: string, n: number) => (
    <div key={k} className={"group flex items-center rounded-lg transition " + (cli === k ? "bg-brand text-white" : "text-brand-darker hover:bg-black/5")}>
      <button type="button" data-file-client={k} onClick={() => setCli(k)} className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-left text-[13px]"><span className="min-w-0 flex-1 truncate" data-file-client-name>{l}</span><span className={"text-[11px] tabular-nums " + (cli === k ? "text-white/80" : "text-sage-dark")}>{n}</span></button>
      {typeof k === "number" && cli === k && (<>
        <button type="button" data-file-client-rename title={t("Rinomina cliente")} aria-label={t("Rinomina cliente")} className="px-1 text-[12px] opacity-80 hover:opacity-100" onClick={() => onDlg({ k: "rename", what: "client", id: k, name: l })}>✎</button>
        <button type="button" data-file-client-delete title={t("Elimina cliente")} aria-label={t("Elimina cliente")} className="pl-1 pr-2 text-[12px] opacity-80 hover:opacity-100" onClick={() => onDeleteClient(k)}>✕</button></>)}
    </div>);
  return (
    <div className="fixed inset-0 z-[3000] flex items-center justify-center bg-nabu-green/45 p-4 font-sans" data-file-dialog={dlg.k} onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className={"flex max-h-[84vh] w-full flex-col overflow-hidden rounded-2xl bg-white shadow-2xl " + (dlg.k === "open" ? "max-w-5xl" : "max-w-md")}>
        <div className="flex items-center gap-3 border-b border-black/5 px-5 py-3.5"><h2 className="flex-1 font-brand text-[17px] font-bold text-brand-darker">{title}</h2>
          <button type="button" onClick={close} aria-label={t("Chiudi")} className="grid h-8 w-8 place-items-center rounded-full text-sage-dark hover:bg-black/5">✕</button></div>
        {dlg.k === "open" ? (<>
          <div className="flex gap-2 px-5 pt-3.5"><input autoFocus data-file-q className="field-input flex-1" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={keys} placeholder={t("Cerca per nome o cliente")} />
            <button type="button" className="btn-primary shrink-0" onClick={() => onDlg({ k: "new" })} data-file-new>+ {t("Nuovo progetto")}</button></div>
          <div className="grid min-h-[320px] flex-1 grid-cols-[220px_minmax(0,1fr)] gap-3 overflow-hidden px-5 py-3.5 max-sm:grid-cols-1">
            <div className="scroll-soft space-y-0.5 overflow-auto border-r border-black/5 pr-3 max-sm:max-h-36 max-sm:border-0">
              {cRow("all", t("Tutti i clienti"), (all ?? []).length)}{clients.map((c) => cRow(c.id, c.name, count(c.id)))}{count("none") > 0 && cRow("none", t("Senza cliente"), count("none"))}</div>
            <div className="flex min-h-0 flex-col">
              <div data-file-head className="flex items-center gap-3 border-b border-black/5 px-3 pb-1.5 text-[11px] font-semibold text-sage-dark"><span className="w-2 shrink-0" /><span className="min-w-0 flex-1">{t("Progetto")}</span><span className="hidden w-[150px] shrink-0 md:block">{t("Creato da")}</span><span className="w-[170px] shrink-0 max-sm:w-[112px]">{t("Ultima modifica")}</span></div>
            <div ref={list} className="scroll-soft min-h-0 flex-1 space-y-0.5 overflow-auto pt-1">
              {all === null && <p className="p-3 text-[13px] text-sage-dark">{t("Caricamento…")}</p>}
              {all !== null && !rows.length && <p className="p-3 text-[13px] text-sage-dark">{t("Nessun progetto trovato")}</p>}
              {rows.map((p, i) => (
                <button key={p.id} type="button" data-row={i} data-file-project={p.id} onClick={() => onOpen(p)} onMouseMove={() => setHi(i)} className={"flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition " + (i === hi ? "bg-brand/10" : "")}>
                  <span className={"h-2 w-2 shrink-0 rounded-full " + (p.id === current ? "bg-brand" : "bg-black/10")} />
                  <span className="min-w-0 flex-1"><span className="block truncate text-[13.5px] font-medium text-brand-darker" data-file-project-name>{p.name}</span><span className="block truncate text-[11.5px] text-sage-dark">{[cn(p) || t("Senza cliente"), p.crop ? t(p.crop) : ""].filter(Boolean).join(" · ")}</span></span>
                  {info("created", "hidden w-[150px] shrink-0 md:block", when(p.created_at), p.created_by)}{info("updated", "w-[170px] shrink-0 max-sm:w-[112px]", when(p.updated_at, true), p.updated_by)}</button>))}
            </div>
            </div>
          </div>
        </>) : (
          <form onSubmit={submit} className="space-y-3 px-5 py-4">
            <label className="block"><span className="mb-1 block text-[12px] font-semibold text-sage-dark">{dlg.k === "rename" && dlg.what === "client" ? t("Nome cliente") : t("Nome progetto")}</span>
              <input autoFocus data-file-name className="field-input" maxLength={200} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} /></label>
            {dlg.k === "new" && (<>
              <label className="block"><span className="mb-1 block text-[12px] font-semibold text-sage-dark">{t("Cliente")}</span>
                <select data-file-cid className="field-input" value={cid} onChange={(e) => setCid(e.target.value)}><option value="new">+ {t("Nuovo cliente")}</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
              {cid === "new" && <input data-file-cname className="field-input" maxLength={200} value={cname} onChange={(e) => setCname(e.target.value)} placeholder={t("Nome cliente")} />}
              <label className="block"><span className="mb-1 block text-[12px] font-semibold text-sage-dark">{t("Coltura (opzionale)")}</span><input data-file-crop className="field-input" value={crop} onChange={(e) => setCrop(e.target.value)} /></label></>)}
            <div className="flex justify-end gap-2 pt-1"><button type="button" className="btn-ghost" onClick={close}>{t("Annulla")}</button><button type="submit" className="btn-primary" disabled={!valid || busy} data-file-ok>{dlg.k === "new" ? t("Crea") : t("Salva")}</button></div>
          </form>)}
      </div>
    </div>
  );
}
