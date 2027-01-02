"use client";
// Utenti di Argus: un accesso a testa e i programmi che può aprire (anche uno solo). Si apre dalla schermata iniziale e da Total.
import { useCallback, useEffect, useState } from "react";
import NumInput from "@/components/NumInput";
import AppIcon from "@/components/AppIcon";
import * as api from "@/lib/api";
import { APPS } from "@/lib/apps";
import { translateError, useI18n } from "@/lib/i18n";

const LIST: api.AppName[] = ["origin", "total", "smart", "campo"];
/** Chi ha Total ha anche Campo: lavorano sugli stessi progetti. */
const fix = (a: api.AppName[]) => LIST.filter((k) => a.includes(k) || (k === "campo" && a.includes("total")));

function Programs({ value, onChange, disabled, busy, t }: { value: api.AppName[]; onChange: (a: api.AppName[]) => void; disabled?: boolean; busy?: boolean; t: (k: string) => string }) {
  return <div className={"flex flex-wrap gap-1.5 " + (busy ? "animate-pulse" : "")} role="group" aria-label={t("Programmi che può aprire")}>{LIST.map((k) => {
    const on = value.includes(k), lock = disabled || busy || (k === "campo" && value.includes("total"));
    return <button key={k} type="button" aria-pressed={on} data-prog={k} disabled={lock} title={k === "campo" && value.includes("total") ? t("Compreso in Argus Total") : t(APPS[k].title)}
      onClick={() => onChange(fix(on ? value.filter((x) => x !== k) : [...value, k]))}
      className={"chip-h inline-flex items-center gap-1.5 rounded-full border ps-1 pe-2.5 text-[12px] font-semibold transition " + (on ? "border-brand/40 bg-brand/10 text-brand-darker" : "border-black/10 bg-white text-sage hover:border-brand/40") + (lock ? " cursor-default" : "")}>
      <AppIcon k={k} size={19} className={on ? "" : "opacity-35 grayscale"} />{APPS[k].name}</button>; })}</div>;
}

export default function UsersPanel({ onClose, onChange }: { onClose: () => void; onChange?: () => void }) {
  const { t, lang } = useI18n();
  const [users, setUsers] = useState<api.AdminUser[] | null>(null), [msg, setMsg] = useState(""), [link, setLink] = useState(""), [copied, setCopied] = useState(false), [busy, setBusy] = useState(0);
  const [email, setEmail] = useState(""), [name, setName] = useState(""), [pass, setPass] = useState(""), [credits, setCredits] = useState(50), [separate, setSeparate] = useState(false), [progs, setProgs] = useState<api.AppName[]>(["origin", "total", "campo"]);
  const fail = useCallback((e: unknown) => setMsg(translateError(t, e instanceof Error ? e.message : String(e))), [t]);
  const load = useCallback(async () => { try { setUsers(await api.adminListUsers()); } catch (e) { setUsers((u) => u ?? []); fail(e); } }, [fail]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }; window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true); }, [onClose]);
  async function run(id: number, f: () => Promise<unknown>) { setMsg(""); setBusy(id); try { await f(); await load(); onChange?.(); } catch (e) { fail(e); await load(); } finally { setBusy(0); } }
  const patch = (id: number, b: Parameters<typeof api.adminUpdateUser>[1]) => run(id, () => api.adminUpdateUser(id, b));
  const create = () => run(-1, async () => {
    setLink(""); setCopied(false);
    const u = await api.adminCreateUser({ email: email.trim(), password: pass || undefined, full_name: name.trim() || undefined, credits, separate, apps: progs });
    if (u.invite_url) setLink(u.invite_url); setEmail(""); setName(""); setPass(""); setSeparate(false);
  });
  return (
    <div data-users-panel className="fixed inset-0 z-[3700] flex items-center justify-center bg-black/45 p-4 font-sans" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t("Utenti di Argus")} className="flex max-h-[88dvh] w-full max-w-[860px] flex-col overflow-hidden rounded-2xl bg-white text-brand-dark shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-black/5 px-5 py-3.5">
          <div><div className="font-brand text-[17px] font-bold text-brand-darker">{t("Utenti di Argus")}</div><div className="text-[12.5px] text-sage-dark">{t("Un solo accesso a testa: scegli quali programmi può aprire, anche uno solo.")}</div></div>
          <button onClick={onClose} aria-label={t("Chiudi")} className="px-2 text-xl leading-none text-sage-dark hover:text-brand">×</button>
        </div>
        <div className="scroll-soft space-y-4 overflow-auto p-5">
          <form className="rounded-xl bg-panel p-4" onSubmit={(e) => { e.preventDefault(); if (email.trim() && progs.length) create(); }}>
            <div className="mb-2 text-[13px] font-semibold text-brand-darker">{t("Nuovo utente")}</div>
            <div className="grid gap-2 sm:grid-cols-2">
              <input className="field-input" type="email" required placeholder={t("Email")} value={email} onChange={(e) => setEmail(e.target.value)} />
              <input className="field-input" placeholder={t("Nome (opzionale)")} value={name} onChange={(e) => setName(e.target.value)} />
              <input className="field-input" type="password" autoComplete="new-password" placeholder={t("Password (min 8)")} value={pass} onChange={(e) => setPass(e.target.value)} title={t("Lasciala vuota per avere un link con cui la sceglie l'utente")} />
              <label className="flex items-center gap-2 text-[12.5px] text-sage-dark">{t("Crediti")}<NumInput className="field-input" type="number" min={0} step={1} value={credits} onChange={(e) => setCredits(Number(e.target.value))} /></label>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2"><span className="text-[12.5px] font-medium text-sage-dark">{t("Programmi")}</span><Programs value={progs} onChange={setProgs} t={t} /></div>
            <label className="mt-3 flex cursor-pointer items-start gap-2 text-[12.5px] text-sage-dark"><input type="checkbox" className="mt-0.5" checked={separate} onChange={(e) => setSeparate(e.target.checked)} /><span>{t("Spazio separato (accesso demo): non vede clienti e progetti dell'organizzazione")}</span></label>
            <div className="mt-3 flex flex-wrap items-center gap-3"><button data-user-create className="btn-primary px-4" disabled={!!busy || !email.trim() || !progs.length}>{busy === -1 ? "…" : t("Crea utente")}</button><span className="text-[12px] text-sage-dark">{t("Senza password ricevi un link da inviare: la sceglie l'utente.")}</span></div>
          </form>
          {link && <div data-invite className="flex flex-wrap items-center gap-2 rounded-xl border border-brand/25 bg-brand/5 p-3"><span className="text-[12.5px] font-semibold text-brand-darker">{t("Link d'invito (vale 72 ore)")}</span><input readOnly value={link} onFocus={(e) => e.target.select()} className="field-input min-w-[220px] flex-1 text-[12px]" /><button type="button" className="btn-ghost px-3" onClick={() => navigator.clipboard?.writeText(link).then(() => setCopied(true)).catch(() => {})}>{copied ? t("Copiato") : t("Copia")}</button></div>}
          {msg && <p role="alert" className="text-[13px] font-medium text-danger">{msg}</p>}
          {users?.some((u) => u.smart_known === false) && <p className="text-[12.5px] text-rust">{t("Argus Smart non risponde: per Smart vedi l'ultimo stato noto.")}</p>}
          {users === null ? <p className="py-4 text-center text-[13px] text-sage-dark">{t("Caricamento…")}</p> : <div className="divide-y divide-black/5 rounded-xl border border-black/5">{users.map((u) => { const adm = u.role === "owner" || u.role === "admin", b = busy === u.id; return (
            <div key={u.id} data-user={u.email} className={"space-y-2.5 px-4 py-3 " + (u.is_active ? "" : "bg-black/[.03]")}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="min-w-[200px] flex-1"><div className="truncate text-[14px] font-semibold text-brand-darker">{u.full_name || u.email}</div>
                  <div className="truncate text-[12px] text-sage-dark">{[u.full_name ? u.email : "", u.role === "owner" ? t("proprietario") : u.role === "admin" ? t("Amministratore") : "", u.workspace ? t("spazio separato") : "", u.pending ? t("invito da attivare") : "", u.is_active ? "" : t("disattivato")].filter(Boolean).join(" · ")}</div></div>
                <Programs value={u.apps ?? []} disabled={adm || !u.is_active} busy={b} t={t} onChange={(a) => patch(u.id, { apps: a })} />
              </div>
              {!adm && <div className="flex flex-wrap items-center gap-2 text-[12px] text-sage-dark">
                <span>{t("Crediti")} <b className="tabular-nums">{u.credits_used}</b> /</span>
                <NumInput type="number" min={0} step={1} defaultValue={u.credits ?? 0} onBlur={(e) => { const v = Number(e.target.value); if (v !== (u.credits ?? 0)) patch(u.id, { credits: v }); }} className="field-input w-20 px-2 text-[12.5px]" title={t("Crediti assegnati")} />
                <button className="btn-ghost px-2.5 text-xs" onClick={() => patch(u.id, { reset_used: true })} title={t("Azzera i crediti usati")}>{t("Azzera")}</button>
                <select className="field-input w-40 text-xs" data-user-role={u.id} value={u.role === "viewer" ? "viewer" : "member"} onChange={(e) => patch(u.id, { role: e.target.value })} title={t("Cosa può fare")}><option value="member">{t("Può modificare")}</option><option value="viewer">{t("Sola lettura")}</option></select>
                {u.workspace && <button className="btn-ghost px-2.5 text-xs" data-admin-join={u.id} onClick={() => { if (confirm(t("Portare {e} nello spazio principale? Vedrà e potrà modificare tutti i clienti e i progetti dell'organizzazione.", { e: u.email }))) patch(u.id, { join: true }); }}>{t("Nello spazio principale")}</button>}
                <button className="btn-ghost ms-auto px-2.5 text-xs" onClick={() => patch(u.id, { is_active: !u.is_active })}>{u.is_active ? t("Disattiva") : t("Attiva")}</button>
                <button className="btn-ghost px-2.5 text-xs text-danger" onClick={() => { if (confirm(t("Eliminare l'accesso di {e}? Non potrà più entrare in nessun programma.", { e: u.email }))) run(u.id, () => api.adminDeleteUser(u.id)); }}>{t("Elimina")}</button>
              </div>}
            </div>); })}</div>}
          <p className="text-[12px] text-sage-dark" lang={lang}>{t("Togliendo Argus Smart l'account si disattiva, ma analisi e aziende restano.")} {t("Ogni operazione consuma 1 credito; l'amministratore ha crediti illimitati.")}</p>
        </div>
      </div>
    </div>);
}
