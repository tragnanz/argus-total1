"use client";
// Argus Origin da solo, per chi ha questo programma e non Argus Total: ricerche e archivio, senza i progetti.
import { useCallback, useEffect, useState } from "react";
import AppSwitcher from "@/components/AppSwitcher";
import OriginPage from "@/components/OriginPage";
import * as api from "@/lib/api";
import { hubSet, hubUrl, openSmart } from "@/lib/apps";
import { useI18n } from "@/lib/i18n";

export default function Page() {
  const { t } = useI18n();
  const [me, setMe] = useState<api.Me | null>(null), [menu, setMenu] = useState(false), [saved, setSaved] = useState<number | null>(null);
  useEffect(() => {
    const s = Number(new URLSearchParams(window.location.search).get("search")); if (s > 0) setSaved(s);
    if (!api.getToken()) { window.location.replace(`/login?next=${encodeURIComponent("/origine")}`); return; }
    api.authMe().then((m) => { if (m.apps && !m.apps.includes("origin")) window.location.replace(hubUrl()); else { hubSet({ last: "origin" }); setMe(m); } }).catch(() => window.location.replace("/login?next=/origine"));
  }, []);
  const home = useCallback(() => { window.location.href = hubUrl(); }, []), openMenu = useCallback(() => setMenu(true), []), closeMenu = useCallback(() => setMenu(false), []);
  const none = useCallback(async () => [], []), noLoad = useCallback(async () => ({ nome: "", lands: [], spots: [] }), []);
  return <main className="fixed inset-0 bg-nabu-green">
    {me && <OriginPage open host="solo" onClose={home} onApps={openMenu} saved={saved} sources={none} load={noLoad} />}
    {menu && <AppSwitcher now="origin" apps={me?.apps} t={t} onClose={closeMenu} onPick={(k) => { setMenu(false); if (k === "smart") openSmart(true).catch(() => {}); else if (k === "total") window.location.href = "/total"; else if (k === "clients") window.location.href = "/clienti"; else if (k === "home") home(); }} />}
  </main>;
}
