"use client";
// Clienti e progetti di Argus: un elenco solo per Origin, Total e Smart. Per ogni progetto si vede che cosa contiene in ciascun programma e lo si apre lì.
import { useCallback, useEffect, useMemo, useState } from "react";
import AppIcon from "@/components/AppIcon";
import * as api from "@/lib/api";
import { APPS, hubUrl, openSmart } from "@/lib/apps";
import { translateError, useI18n } from "@/lib/i18n";

type P = api.RegProject; type K = "origin" | "total" | "smart";
const full = (p: P, k: K) => (k === "origin" ? p.origin.length > 0 : k === "total" ? p.total.fields > 0 : !!(p.smart.fields || p.smart.analyses));
const empty = (p: P) => !full(p, "origin") && !full(p, "total") && !full(p, "smart");

export default function Clients() {
  const { t, fmt, locale } = useI18n();
  const [reg, setReg] = useState<api.Registry | null>(null), [me, setMe] = useState<api.Me | null>(null), [apps, setApps] = useState<api.AppName[]>([]), [loose, setLoose] = useState<api.OriginSaved[]>([]);
  const [q, setQ] = useState(""), [only, setOnly] = useState<K | "all">("all"), [cli, setCli] = useState<string | "all" | "none">("all"), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const [nc, setNc] = useState<string | null>(null), [np, setNp] = useState<string | null>(null), [edit, setEdit] = useState<{ uid: string; k: "clients" | "projects"; name: string } | null>(null), [pick, setPick] = useState<P | null>(null);
  const fail = useCallback((e: unknown) => setErr(translateError(t, e instanceof Error ? e.message : String(e))), [t]);
  const load = useCallback(async () => { try { const [r, s] = await Promise.all([api.registry(), api.originArchive("elenco", {}).catch(() => []) as Promise<api.OriginSaved[]>]); setReg(r); setLoose(s.filter((x) => x.project_id == null)); } catch (e) { fail(e); } }, [fail]);
  useEffect(() => {
    if (!api.getToken()) { window.location.replace("/login?next=%2Fclienti"); return; }
    api.authMe().then(setMe).catch(() => {}); api.authApps().then((r) => setApps(r.apps)).catch(() => {}); load();
    // tornando a questa scheda dai programmi i conteggi si aggiornano
    const on = () => { if (document.visibilityState === "visible") load(); }; document.addEventListener("visibilitychange", on); return () => document.removeEventListener("visibilitychange", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") { setNc(null); setNp(null); setEdit(null); setPick(null); setErr(""); } }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, []);
  const ro = me?.role === "viewer";
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(""); try { await f(); await load(); setNc(null); setNp(null); setEdit(null); } catch (e) { fail(e); } finally { setBusy(false); } };
  const shown = useMemo(() => { const s = q.trim().toLowerCase(), cn = new Map(reg?.clients.map((c) => [c.uid, c.name])); return (reg?.projects ?? []).filter((p) => (only === "all" || full(p, only)) && (cli === "all" || (cli === "none" ? !p.client_uid : p.client_uid === cli)) && (!s || `${p.name} ${cn.get(p.client_uid ?? "") ?? ""}`.toLowerCase().includes(s))); }, [reg, q, only, cli]);
  const groups = useMemo(() => { const g: { uid: string | null; name: string; ps: P[] }[] = (reg?.clients ?? []).map((c) => ({ uid: c.uid, name: c.name, ps: shown.filter((p) => p.client_uid === c.uid) })); const n = shown.filter((p) => !p.client_uid); if (n.length) g.push({ uid: null, name: t("Senza cliente"), ps: n });
    const s = q.trim().toLowerCase(); return g.filter((x) => x.ps.length || (only === "all" && (cli === "all" || cli === x.uid) && (!s || x.name.toLowerCase().includes(s)))); }, [reg, shown, q, only, cli, t]);
  const when = (s: string | null) => { if (!s) return ""; try { return new Date(s).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" }); } catch { return ""; } };
  const openIn = (p: P, k: K) => { if (k === "smart") { setBusy(true); openSmart(false, p.uid).catch((e) => { fail(e); setBusy(false); }); } else if (k === "total") window.location.href = `/total?project=${p.id}`; else if (p.origin.length === 1) window.location.href = `${apps.includes("total") ? "/total?origin=1&" : "/origine?"}search=${p.origin[0].id}`; else setPick(p); };
  const text = (p: P, k: K) => { if (!full(p, k)) return ""; const n = (v: number, one: string, many: string) => `${fmt(v)} ${t(v === 1 ? one : many)}`;
    return k === "origin" ? n(p.origin.length, "ricerca", "ricerche") : k === "total" ? `${n(p.total.fields, "campo", "campi")} · ${fmt(Math.round(p.total.ha))} ha` : [p.smart.fields ? n(p.smart.fields, "campo", "campi") : "", p.smart.analyses ? n(p.smart.analyses, "analisi", "analisi") : ""].filter(Boolean).join(" · "); };
  const sum = reg && { c: reg.clients.length, p: reg.projects.length, k: (["origin", "total", "smart"] as K[]).map((k) => [k, reg.projects.filter((p) => full(p, k)).length] as const) };
  const inp = "field-input h-9 text-[14px]", ib = "grid h-8 w-8 shrink-0 place-items-center rounded-lg text-sage-dark transition hover:bg-black/5 hover:text-brand disabled:opacity-30";
  const pen = <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z" /></svg>, bin = <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" /></svg>;
  const Name = (k: "clients" | "projects", uid: string, name: string, cls: string) => edit?.uid === uid
    ? <form className="flex min-w-0 flex-1 gap-1.5" onSubmit={(e) => { e.preventDefault(); if (edit.name.trim()) run(() => api.regEdit(k, uid, { name: edit.name })); }}><input autoFocus className={inp + " min-w-0 flex-1"} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /><button className="btn-primary px-3" disabled={busy}>{t("Salva")}</button></form>
    : <span className={"min-w-0 truncate " + cls} title={name}>{name}</span>;
  return (
    <main data-clients className="min-h-[100dvh] bg-[#eef3ef] font-sans text-brand-dark">
      <header className="sticky top-0 z-20 bg-nabu-green text-white shadow-md" style={{ paddingTop: "env(safe-area-inset-top)" }}>
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <a href={hubUrl()} className="flex items-center gap-2.5" title={t("Schermata iniziale")}><span className="grid h-10 w-10 place-items-center rounded-full bg-white"><img src="/argusmark.png" alt="" className="h-8 w-8" /></span><span><span className="block font-brand text-[18px] font-extrabold leading-tight">{t("Clienti e progetti")}</span><span className="block text-[11.5px] text-nabu-sage">{t("Un elenco solo per Origin, Total e Smart")}</span></span></a>
          <input data-cl-q value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Cerca cliente o progetto")} aria-label={t("Cerca cliente o progetto")} className="ms-auto h-9 w-full rounded-xl border-0 bg-white/15 px-3.5 text-[14px] text-white outline-none placeholder:text-white/60 focus:bg-white/25 sm:w-[280px]" />
          {!ro && <button data-cl-new className="btn-h rounded-xl bg-white px-4 text-[14px] font-semibold text-nabu-green transition hover:bg-nabu-cream" onClick={() => { setNc(""); setNp(null); }}>+ {t("Nuovo cliente")}</button>}
        </div>
      </header>
      <div className="mx-auto max-w-[1180px] px-4 py-5">
        {sum && <div className="mb-4 flex flex-wrap items-center gap-2 text-[13px]">
          <span className="me-2 text-sage-dark"><b className="text-brand-darker">{fmt(sum.c)}</b> {t("clienti")} · <b className="text-brand-darker">{fmt(sum.p)}</b> {t("progetti")}</span>
          {([["all", sum.p], ...sum.k] as [K | "all", number][]).map(([k, n]) => <button key={k} type="button" data-cl-only={k} aria-pressed={only === k} onClick={() => setOnly(k)} className={"chip-h inline-flex items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] font-semibold transition " + (only === k ? "border-brand bg-brand text-white" : "border-black/10 bg-white text-brand-darker hover:border-brand/40")}>{k !== "all" && <AppIcon k={k} size={18} />}{k === "all" ? t("Tutti") : APPS[k].name} <span className="tabular-nums opacity-70">{fmt(n)}</span></button>)}
          {cli !== "all" && <button className="chip-h rounded-full bg-brand/10 px-2.5 text-[12.5px] font-semibold text-brand" onClick={() => setCli("all")}>{t("Tutti i clienti")} ×</button>}
        </div>}
        {err && <p role="alert" data-cl-err className="mb-3 rounded-xl bg-white px-4 py-2.5 text-[14px] font-medium text-danger shadow-sm">{err}</p>}
        {nc !== null && <form className="mb-4 flex gap-2 rounded-2xl bg-white p-3 shadow-sm" onSubmit={(e) => { e.preventDefault(); if (nc.trim()) run(() => api.regAddClient(nc)); }}><input autoFocus data-cl-name className={inp + " flex-1"} placeholder={t("Nome del cliente")} value={nc} onChange={(e) => setNc(e.target.value)} /><button className="btn-primary px-4" disabled={busy || !nc.trim()}>{t("Crea")}</button><button type="button" className="btn-ghost px-3" onClick={() => setNc(null)}>{t("Annulla")}</button></form>}
        {!reg && !err && <p className="py-10 text-center text-sage-dark">{t("Caricamento…")}</p>}
        {reg && !groups.length && <p className="rounded-2xl bg-white p-8 text-center text-sage-dark shadow-sm">{t(reg.projects.length || reg.clients.length ? "Nessun risultato." : "Nessun cliente ancora: crea il primo.")}</p>}
        <div className="space-y-4">{groups.map((g) => (
          <section key={g.uid ?? "none"} data-cl={g.name} className="overflow-hidden rounded-2xl bg-white shadow-[0_2px_10px_-4px_rgba(10,40,25,.25)]">
            <div className="flex items-center gap-2 border-b border-black/5 bg-brand/[.045] px-4 py-2">
              {g.uid ? Name("clients", g.uid, g.name, "font-brand text-[15.5px] font-bold text-brand-darker") : <span className="font-brand text-[15.5px] font-bold text-sage-dark">{g.name}</span>}
              <span className="me-auto shrink-0 text-[12px] text-sage-dark">{g.ps.length ? fmt(g.ps.length) : ""}</span>
              {!ro && g.uid && edit?.uid !== g.uid && <><button className={ib} title={t("Rinomina")} aria-label={`${t("Rinomina")}: ${g.name}`} onClick={() => setEdit({ uid: g.uid!, k: "clients", name: g.name })}>{pen}</button>
                <button className={ib} disabled={busy || !reg!.projects.filter((p) => p.client_uid === g.uid).every(empty)} title={reg!.projects.filter((p) => p.client_uid === g.uid).every(empty) ? t("Elimina") : t("Si elimina solo quando i suoi progetti sono vuoti")} aria-label={`${t("Elimina")}: ${g.name}`} onClick={() => { if (confirm(t("Eliminare «{n}»?", { n: g.name }))) run(() => api.regDrop("clients", g.uid!)); }}>{bin}</button></>}
              {!ro && <button data-cl-addp className="btn-h shrink-0 whitespace-nowrap rounded-lg px-3 text-[13px] font-semibold text-brand hover:bg-brand/10" onClick={() => { setNp(""); setNc(null); setCli(g.uid ?? "none"); }}>+ {t("Progetto")}</button>}
            </div>
            {np !== null && cli === (g.uid ?? "none") && <form className="flex gap-2 border-b border-black/5 p-3" onSubmit={(e) => { e.preventDefault(); if (np.trim()) run(async () => { await api.regAddProject(np, g.uid); setCli("all"); }); }}><input autoFocus data-cl-pname className={inp + " flex-1"} placeholder={t("Nome progetto")} value={np} onChange={(e) => setNp(e.target.value)} /><button className="btn-primary px-4" disabled={busy || !np.trim()}>{t("Crea")}</button><button type="button" className="btn-ghost px-3" onClick={() => { setNp(null); setCli("all"); }}>{t("Annulla")}</button></form>}
            {g.ps.map((p) => (
              <div key={p.uid} data-cl-p={p.name} className="grid items-center gap-x-3 gap-y-2 border-b border-black/5 px-4 py-2.5 last:border-0 md:grid-cols-[minmax(0,1fr)_152px_176px_190px_72px]">
                <div className="flex min-w-0 items-center gap-2">{Name("projects", p.uid, p.name, "text-[14.5px] font-semibold text-brand-darker")}{edit?.uid !== p.uid && <span className="shrink-0 text-[11.5px] text-sage">{when(p.updated_at)}</span>}</div>
                {(["origin", "total", "smart"] as K[]).map((k) => { const s = text(p, k), can = apps.includes(k) && (k !== "origin" || !!s); return (
                  <button key={k} type="button" data-cl-open={k} disabled={!can || busy} onClick={() => openIn(p, k)} title={s ? t("Apri in {n}", { n: APPS[k].name }) : k === "origin" ? t("In Origin: salva una ricerca e scegli questo progetto") : t("Inizia in {n}", { n: APPS[k].name })}
                    className={(k === "origin" && !s ? "max-md:hidden " : "") + "flex min-h-[36px] min-w-0 items-center gap-2 rounded-xl border px-2 text-start text-[12.5px] transition " + (s ? "border-black/10 bg-white font-semibold text-brand-darker enabled:hover:border-brand enabled:hover:bg-brand/5" : "border-dashed border-black/10 text-sage enabled:hover:border-brand/50 enabled:hover:text-brand")}>
                    <AppIcon k={k} size={22} className={s ? "" : "opacity-35 grayscale"} /><span className="truncate">{s || (can ? `${t("Inizia in {n}", { n: APPS[k].name })}` : "—")}</span></button>); })}
                <div className="flex justify-end">{!ro && edit?.uid !== p.uid && <><button className={ib} title={t("Rinomina")} aria-label={`${t("Rinomina")}: ${p.name}`} onClick={() => setEdit({ uid: p.uid, k: "projects", name: p.name })}>{pen}</button>
                  <button className={ib} data-cl-del disabled={busy || !empty(p)} title={empty(p) ? t("Elimina") : t("Ha contenuto: eliminalo prima nei programmi")} aria-label={`${t("Elimina")}: ${p.name}`} onClick={() => { if (confirm(t("Eliminare «{n}»?", { n: p.name }))) run(() => api.regDrop("projects", p.uid)); }}>{bin}</button></>}</div>
              </div>))}
            {!g.ps.length && <p className="px-4 py-3 text-[13px] text-sage">{t("Nessun progetto")}</p>}
          </section>))}</div>
        {loose.length > 0 && only !== "total" && only !== "smart" && cli === "all" && !q && <section data-cl-loose className="mt-4 rounded-2xl border border-dashed border-black/15 p-4">
          <div className="mb-2 flex items-center gap-2 text-[13.5px] font-semibold text-brand-darker"><AppIcon k="origin" size={22} />{t("Ricerche di Origin senza progetto")}</div>
          <div className="space-y-1.5">{loose.map((s) => <div key={s.id} className="flex flex-wrap items-center gap-2 text-[13.5px]"><span className="min-w-[160px] flex-1 truncate">{s.name}</span><select aria-label={`${t("Progetto")}: ${s.name}`} disabled={ro || busy} className="field-input h-9 w-[280px] max-w-full text-[13px]" value="" onChange={(e) => { if (e.target.value) run(() => api.originLink(s.id, e.target.value)); }}><option value="">{t("Assegna a un progetto")}</option>{reg?.projects.map((p) => <option key={p.uid} value={p.uid}>{[reg.clients.find((c) => c.uid === p.client_uid)?.name, p.name].filter(Boolean).join(" · ")}</option>)}</select></div>)}</div>
        </section>}
      </div>
      {pick && <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4" onClick={() => setPick(null)}><div role="dialog" aria-modal="true" className="w-full max-w-[420px] rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}><div className="mb-3 font-brand text-[16px] font-bold text-brand-darker">{pick.name}</div><div className="space-y-1.5">{pick.origin.map((s) => <a key={s.id} href={`${apps.includes("total") ? "/total?origin=1&" : "/origine?"}search=${s.id}`} className="flex items-center gap-2.5 rounded-xl border border-black/10 px-3 py-2 text-[14px] font-medium hover:border-brand hover:bg-brand/5"><AppIcon k="origin" size={22} /><span className="flex-1 truncate">{s.name}</span><span className="text-[11.5px] text-sage">{when(s.updated_at)}</span></a>)}</div></div></div>}
    </main>);
}
