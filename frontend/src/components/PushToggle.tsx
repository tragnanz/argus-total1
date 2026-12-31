"use client";
import { useEffect, useState } from "react";
import { pushDisable, pushEnable, pushState, pushTest, type PushScope, type PushState } from "@/lib/pushclient";

/** Interruttore delle notifiche di questo dispositivo, con prova. */
export default function PushToggle({ scope, t, projects, needInstall, onMsg }: { scope: PushScope; t: (k: string, v?: Record<string, string | number>) => string; projects: number[]; needInstall?: boolean; onMsg: (m: string) => void }) {
  const [st, setSt] = useState<PushState | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { pushState(scope).then(setSt).catch(() => setSt("unsupported")); }, [scope]);
  if (!st) return null;
  const run = async (f: () => Promise<void>) => { setBusy(true); try { await f(); } catch (e) { onMsg(`${t("Notifiche non attivate")}: ${e instanceof Error ? e.message : e}`); } finally { setBusy(false); } };
  const on = st === "on";
  return (
    <div data-push={st} className="text-[13px] text-brand-darker">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{scope === "campo" ? t("Notifiche sul telefono") : t("Notifiche su questo computer")}</div>
          <div className="text-[12px] text-sage-dark">{scope === "campo" ? t("Un avviso quando in ufficio cambia un progetto che hai scaricato.") : t("Un avviso quando arrivano nuovi rilievi dal campo, anche con Argus chiuso.")}</div>
        </div>
        {(on || st === "off") && (
          <button type="button" role="switch" aria-checked={on} aria-label={t("Notifiche")} data-push-switch disabled={busy}
            onClick={() => run(async () => { if (on) { await pushDisable(scope); setSt("off"); } else { const s = await pushEnable(scope, t, projects); setSt(s); if (s === "on") onMsg(t("Notifiche attive")); } })}
            className={`relative h-7 w-12 shrink-0 rounded-full transition disabled:opacity-50 ${on ? "bg-nabu-accent" : "bg-sage-light"}`}>
            <span className={`absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform ${on ? "translate-x-5" : ""}`} />
          </button>)}
      </div>
      {st === "denied" && <p className="mt-1 text-[12px] text-rust">{t("Le notifiche sono bloccate: riattivale nelle impostazioni del browser o del telefono per questo sito.")}</p>}
      {st === "unsupported" && <p className="mt-1 text-[12px] text-rust">{needInstall ? t("Su iPhone installa prima l'app sulla schermata Home, poi attiva le notifiche da lì.") : t("Questo browser non riceve notifiche.")}</p>}
      {on && <button type="button" data-push-test disabled={busy} className="mt-1 text-[12px] font-semibold text-nabu-accent underline" onClick={() => run(async () => { onMsg((await pushTest(scope)) ? t("Notifica di prova inviata") : t("Prova non riuscita: spegni e riaccendi le notifiche")); })}>{t("Manda una prova")}</button>}
    </div>
  );
}
