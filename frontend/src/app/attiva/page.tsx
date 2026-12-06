"use client";
// Attivazione dell'accesso: chi è stato invitato sceglie qui la propria password.
// Il link (…/attiva?t=…) vale una volta sola e scade dopo 72 ore.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import * as api from "@/lib/api";
import { useI18n, translateError } from "@/lib/i18n";

export default function ActivatePage() {
  const { t } = useI18n();
  const router = useRouter();
  const [token, setToken] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    const tk = new URLSearchParams(window.location.search).get("t") || "";
    setToken(tk);
    if (!tk) { setErr(t("Link d'invito non valido o scaduto: chiedine uno nuovo all'amministratore.")); return; }
    api.authInviteInfo(tk).then((r) => setEmail(r.email))
      .catch((e) => setErr(translateError(t, e instanceof Error ? e.message : String(e))));
  }, []);  // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (password.length < 8) { setErr(t("La password deve avere almeno 8 caratteri.")); return; }
    if (password !== password2) { setErr(t("Le due password non coincidono.")); return; }
    setBusy(true);
    try {
      const r = await api.authActivate(token, password);
      api.setToken(r.access_token);
      router.replace("/");
    } catch (e) {
      setErr(translateError(t, e instanceof Error ? e.message : String(e)));
    } finally { setBusy(false); }
  }

  return (
    <main className="min-h-screen flex items-center justify-center p-4" style={{ background: "#0f2a1c" }}>
      <div className="ui-scale w-full max-w-sm bg-white rounded-2xl shadow-xl p-6">
        <div className="flex items-center gap-2 mb-5">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center text-white font-bold" style={{ background: "#123524" }}>A</div>
          <div>
            <div className="font-semibold text-brand-darker leading-tight">Argus Total</div>
            <div className="text-[11px] text-sage-dark">by Nabu srl — Agrostar Group</div>
          </div>
        </div>
        <h1 className="text-lg font-semibold text-brand-darker mb-1">{t("Attiva il tuo accesso")}</h1>
        {email && <p className="text-sm text-sage-dark mb-3">{email}</p>}
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label className="text-xs text-sage-dark">{t("Scegli una password")}</label>
            <input type="password" required autoComplete="new-password" className="field-input mt-1"
              value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
          </div>
          <div>
            <label className="text-xs text-sage-dark">{t("Ripeti la password")}</label>
            <input type="password" required autoComplete="new-password" className="field-input mt-1"
              value={password2} onChange={(e) => setPassword2(e.target.value)} placeholder="••••••••" />
          </div>
          {err && <p className="text-sm text-danger">{err}</p>}
          <button type="submit" disabled={busy || !email} className="btn-primary w-full">
            {busy ? "…" : t("Attiva e accedi")}
          </button>
        </form>
      </div>
    </main>
  );
}
