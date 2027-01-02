"use client";
// Schermata iniziale di Argus: cosa vuoi fare, ultimi lavori, lingua e uscita. Un solo accesso per Origin, Total e Campo.
import { useEffect, useMemo, useState } from "react";
import AppIcon from "@/components/AppIcon";
import * as api from "@/lib/api";
import { APPS, hubMem, hubSet, openSmart, type AppKey } from "@/lib/apps";
import { signOut } from "@/lib/signout";
import UsersPanel from "@/components/UsersPanel";
import { LANGS, translateError, useI18n, type Lang } from "@/lib/i18n";

const TILE = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile";
/** Ritaglio della mappa satellitare centrato su un punto. */
function Sat({ lat, lng, z, w, h, className = "", style }: { lat: number; lng: number; z: number; w: number; h: number; className?: string; style?: React.CSSProperties }) {
  const n = 2 ** z, r = (lat * Math.PI) / 180, X = ((lng + 180) / 360) * n, Y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n, a = Math.ceil(w / 512) + 1, b = Math.ceil(h / 512) + 1, out = [];
  for (let i = -a; i <= a; i++) for (let j = -b; j <= b; j++) { const x = Math.floor(X) + i, y = Math.floor(Y) + j;
    // eslint-disable-next-line @next/next/no-img-element
    out.push(<img key={`${i}|${j}`} src={`${TILE}/${z}/${y}/${x}`} alt="" draggable={false} className="absolute max-w-none" style={{ width: 257, height: 257, left: `calc(50% + ${Math.round((x - X) * 256)}px)`, top: `calc(50% + ${Math.round((y - Y) * 256)}px)` }} />); }
  return <div aria-hidden className={"pointer-events-none absolute inset-0 overflow-hidden " + className} style={style} dir="ltr">{out}</div>;
}
const svg = "absolute inset-0 h-full w-full";
const ART: Record<"origin" | "total" | "smart", { lat: number; lng: number; z: number; f?: string; over: React.ReactNode }> = {
  origin: { lat: -15.655, lng: 27.9, z: 12, f: "brightness(1.5) saturate(1.15)", over: <svg className={svg} viewBox="0 0 380 176" preserveAspectRatio="xMidYMid slice"><g fill="rgba(34,211,238,.22)" stroke="#67e8f9" strokeWidth="2" strokeDasharray="6 4"><path d="M118 92l72-18 20 46-78 20z" /><path d="M236 76l66-9 12 40-68 9z" /></g></svg> },
  total: { lat: -13.632, lng: 29.3725, z: 14, over: <svg className={svg} viewBox="0 0 380 176" preserveAspectRatio="xMidYMid slice"><g fill="rgba(34,197,94,.28)" stroke="#46d98a" strokeWidth="2">{[[98, 46], [190, 46], [282, 46], [98, 138], [190, 138], [282, 138]].map(([x, y]) => <g key={`${x}${y}`}><circle cx={x} cy={y} r="42" /><circle cx={x} cy={y} r="27" fill="none" strokeWidth="1" strokeDasharray="3 3" stroke="#d1fae5" /><path d={`M${x} ${y}l31-28`} stroke="#fff" /><circle cx={x} cy={y} r="3.5" fill="#fff" stroke="#05602a" /></g>)}</g></svg> },
  smart: { lat: -15.835, lng: 27.87, z: 13, f: "brightness(1.2) saturate(1.35)", over: null },
};
type Rec = { k: "origin" | "total" | "smart"; id: number; uid?: string; name: string; sub: string; at: string };

export default function Hub() {
  const { t, fmt, lang, setLang, locale } = useI18n();
  const [ok, setOk] = useState(false), [me, setMe] = useState<Awaited<ReturnType<typeof api.authMe>> | null>(null), [recs, setRecs] = useState<Rec[] | null>(null), [auto, setAuto] = useState(false), [w, setW] = useState(1600);
  // programmi abilitati: si ricordano per disegnare subito la pagina, poi fa fede il server
  const [apps, setApps] = useState<api.AppName[] | null>(null), [users, setUsers] = useState(false), [err, setErr] = useState(""), [going, setGoing] = useState(false);
  const href = (k: AppKey) => (k === "origin" && apps && !apps.includes("total") ? "/origine" : APPS[k].href);
  const smart = async (p?: string) => { setErr(""); setGoing(true); try { await openSmart(false, p); } catch (e) { setErr(translateError(t, e instanceof Error ? e.message : String(e))); setGoing(false); } };
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("esci")) { signOut().then(() => { try { localStorage.removeItem("argus.apps"); } catch { /* */ } window.location.replace("/login?next=" + encodeURIComponent(window.location.pathname)); }); return; }   // uscita da Argus Smart: si esce da tutto
    if (!api.getToken()) { const p = window.location.pathname + window.location.search; window.location.replace(p === "/" ? "/login" : `/login?next=${encodeURIComponent(p)}`); return; }
    const m = hubMem(); setAuto(!!m.auto); setW(window.screen.width);
    // «apri subito l'ultimo»: una volta per finestra, così da dentro i programmi si può sempre tornare qui
    let seen = false; try { seen = !!sessionStorage.getItem("argus.hub.seen"); } catch { /* */ }
    try { if (m.auto && m.last && !seen && !window.location.search.includes("apri=")) { sessionStorage.setItem("argus.hub.seen", "1"); window.location.replace(APPS[m.last].href); return; } sessionStorage.setItem("argus.hub.seen", "1"); } catch { /* */ }
    try { const c = JSON.parse(localStorage.getItem("argus.apps") || "null"); if (Array.isArray(c)) setApps(c); } catch { /* */ }
    const q = new URLSearchParams(window.location.search), want = q.get("apri") === "smart";   // da Argus Smart senza sessione: si torna subito là
    if (q.size) window.history.replaceState(null, "", window.location.pathname);
    if (q.has("utenti")) setUsers(true);
    if (want) { setGoing(true); openSmart().catch((e) => { setGoing(false); setErr(translateError(t, e instanceof Error ? e.message : String(e))); }); }
    setOk(true);
    api.authMe().then(setMe).catch(() => {});
    api.authApps().then(({ apps: a }) => {
      setApps(a); try { localStorage.setItem("argus.apps", JSON.stringify(a)); } catch { /* */ }
      // chi ha un solo programma ci entra direttamente, la prima volta in questa finestra
      const one = a.filter((k) => k !== "campo" || a.length === 1);
      if (!q.size && !seen && one.length === 1 && !a.includes("total")) { if (one[0] === "smart") { setGoing(true); openSmart().catch(() => setGoing(false)); } else window.location.replace(one[0] === "origin" ? "/origine" : "/campo"); }
    }).catch(() => setApps((v) => v ?? ["origin", "total", "campo"]));
    (async () => {
      const [g, os] = await Promise.all([api.registry().catch(() => ({ clients: [], projects: [] }) as api.Registry), (api.originArchive("elenco", {}) as Promise<api.OriginSaved[]>).catch(() => [])]);
      const cn = new Map(g.clients.map((c) => [c.uid, c.name])), pn = new Map(g.projects.map((p) => [p.id, p.name])), sub = (p: api.RegProject) => (p.client_uid && cn.get(p.client_uid)) || "";
      setRecs([...g.projects.filter((p) => p.total.fields || !(p.smart.fields || p.origin.length)).map((p): Rec => ({ k: "total", id: p.id, name: p.name, sub: sub(p), at: p.updated_at ?? "" })),
        ...g.projects.filter((p) => p.smart.fields || p.smart.at).map((p): Rec => ({ k: "smart", id: p.id, uid: p.uid, name: p.name, sub: sub(p), at: p.smart.at ?? p.updated_at ?? "" })),
        ...os.map((o): Rec => ({ k: "origin", id: o.id, name: o.name, sub: (o.project_id && pn.get(o.project_id)) || o.author || "", at: o.updated_at }))].filter((r) => r.at).sort((a, b) => iso(b.at) - iso(a.at)));
    })();
    const back = (e: PageTransitionEvent) => { if (e.persisted) window.location.reload(); };
    window.addEventListener("pageshow", back); return () => window.removeEventListener("pageshow", back);
  }, []);
  const when = useMemo(() => (s: string) => { const d = new Date(iso(s)), g = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
    try { return g < 7 ? new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-g, "day") : d.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" }); } catch { return d.toLocaleDateString(); } }, [locale]);
  const logout = async () => { setGoing(true); await signOut(); try { localStorage.removeItem("argus.apps"); } catch { /* */ } window.location.replace("/login?next=" + encodeURIComponent(window.location.pathname)); };
  if (!ok) return <div className="fixed inset-0 bg-nabu-green" />;
  const mine = (recs ?? []).filter((r) => apps?.includes(r.k)).slice(0, 3);
  const pill = "btn-h inline-flex items-center rounded-xl bg-white/15 px-4 text-[14px] font-medium text-white backdrop-blur transition hover:bg-white/25";
  const big = (k: "origin" | "total" | "smart") => { const a = APPS[k], r = ART[k]; return (
    <a key={k} href={k === "smart" ? undefined : href(k)} role={k === "smart" ? "button" : undefined} tabIndex={0} onClick={k === "smart" ? () => smart() : undefined} onKeyDown={k === "smart" ? (e) => { if (e.key === "Enter") smart(); } : undefined} data-hub-app={k} className="group hidden cursor-pointer flex-col overflow-hidden rounded-[24px] bg-white text-brand-darker shadow-[0_18px_34px_-16px_rgba(3,20,12,.7)] outline-none transition duration-200 hover:-translate-y-1 focus-visible:ring-4 focus-visible:ring-brand-mint md:flex">
      <div className="relative h-[clamp(112px,20vh,190px)] overflow-hidden bg-nabu-green"><Sat lat={r.lat} lng={r.lng} z={r.z} w={440} h={200} style={{ filter: r.f }} />{r.over}<div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-[rgba(8,30,20,.45)]" />
        <span className="absolute end-3.5 top-3.5 rounded-full bg-nabu-green/85 px-3 py-1 text-[12px] font-semibold text-nabu-cream">{t(a.tag)}</span></div>
      <div className="relative flex flex-1 flex-col px-6 pb-6"><AppIcon k={k} size={64} className="-mt-8 mb-3 border-4 border-white" />
        <div className="font-brand text-[14px] font-bold text-sage">Argus <span className="text-brand-darker">{a.name}</span></div>
        <h2 className="mb-2 mt-0.5 font-brand text-[25px] font-extrabold leading-tight tracking-tight">{t(a.title)}</h2>
        <p className="mb-4 flex-1 text-[14.5px] leading-relaxed text-sage-dark">{t(a.text)}</p>
        <span className="grid min-h-[44px] place-items-center rounded-xl bg-nabu-green text-[15px] font-semibold text-white transition group-hover:bg-brand">{t("Apri {n}", { n: a.name })}</span></div>
    </a>); };
  const small = (k: AppKey) => { const a = APPS[k]; return (
    <a key={k} href={k === "smart" ? undefined : href(k)} role={k === "smart" ? "button" : undefined} onClick={k === "smart" ? () => smart() : undefined} data-hub-app={`${k}-m`} className="flex items-center gap-3.5 rounded-[20px] bg-white p-3.5 text-brand-darker active:bg-panel"><AppIcon k={k} size={54} />
      <span className="min-w-0"><span className="block text-[12px] font-semibold text-sage">Argus {a.name}</span><span className="block font-brand text-[18px] font-extrabold leading-tight">{t(a.title)}</span><span className="mt-0.5 block text-[12.5px] leading-snug text-sage-dark">{k === "campo" ? t(a.text) : t(a.tag)}</span></span></a>); };
  return (
    <main data-hub className="relative min-h-[100dvh] overflow-x-hidden bg-nabu-green font-sans text-white">
      <div className="fixed inset-0"><Sat lat={-15.74} lng={28} z={12} w={Math.max(w, 1000)} h={1100} style={{ filter: "brightness(1.15)" }} /><div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(8,38,24,.84),rgba(10,48,30,.56)_55%,rgba(8,34,22,.88))]" /></div>
      <div className="relative mx-auto flex min-h-[100dvh] max-w-[1280px] flex-col px-4 pb-6 md:px-10" style={{ paddingTop: "max(18px, env(safe-area-inset-top))" }}>
        <header className="flex flex-wrap items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <span className="grid h-11 w-11 place-items-center rounded-full bg-white"><img src="/argusmark.png" alt="" className="h-9 w-9" /></span>
          <div className="me-auto"><div className="font-brand text-[21px] font-extrabold leading-tight">Argus</div><div className="text-[10px] tracking-[.2em] text-nabu-sage">NABU</div></div>
          <select aria-label={t("Lingua")} data-hub-lang value={lang} onChange={(e) => setLang(e.target.value as Lang)} className={pill + " cursor-pointer appearance-none outline-none [&>option]:text-brand-darker"}>{LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select>
          {me && <span data-hub-user className="hidden max-w-[220px] truncate px-1 text-[14px] text-nabu-cream sm:block">{me.full_name || me.email}</span>}
          {me && !!apps?.length && <a href="/clienti" data-hub-clients className={pill}>{t("Clienti e progetti")}</a>}
          {me?.is_admin && <button type="button" data-hub-users onClick={() => setUsers(true)} className={pill}>{t("Utenti")}</button>}
          <button type="button" data-hub-out onClick={logout} className={pill}>{t("Esci")}</button>
        </header>
        <div className="my-auto py-5">
          <h1 className="font-brand text-[28px] font-extrabold tracking-tight md:text-center md:text-[38px]">{t("Cosa vuoi fare?")}</h1>
          {err && <p role="alert" data-hub-err className="mt-3 rounded-xl bg-white px-4 py-2.5 text-[14px] font-medium text-danger md:mx-auto md:w-fit">{err}</p>}
          {apps && !apps.length && <p className="mt-3 text-[15px] text-nabu-cream md:text-center">{t("Il tuo accesso non ha ancora programmi: chiedi all'amministratore.")}</p>}
          <div className="mt-4 space-y-2.5 md:hidden">{(["campo", "origin", "total", "smart"] as const).filter((k) => apps?.includes(k)).map(small)}</div>
          <div className="mt-6 hidden justify-center gap-6 md:flex [&>a]:max-w-[calc((100%-3rem)/3)] [&>a]:flex-1 [&>a]:basis-0">{(["origin", "total", "smart"] as const).filter((k) => apps?.includes(k)).map(big)}</div>
          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] font-semibold text-nabu-sage">
            <span className="me-auto">{mine.length ? t("Riprendi da dove eri") : ""}</span>
            <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" role="switch" data-hub-auto checked={auto} onChange={(e) => { setAuto(e.target.checked); hubSet({ auto: e.target.checked }); }} className="peer sr-only" />
              <span className="relative h-5 w-9 rounded-full bg-white/25 transition after:absolute after:start-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-all peer-checked:bg-nabu-accent peer-checked:after:start-[18px] peer-focus-visible:ring-2 peer-focus-visible:ring-white" />{t("La prossima volta apri subito l'ultimo lavoro")}</label>
          </div>
          {!!mine.length && <div className="mt-2.5 grid gap-2.5 md:grid-cols-3 md:gap-6">{mine.map((r) => (
            <a key={r.k + r.id} href={r.k === "smart" ? undefined : r.k === "total" ? `/total?project=${r.id}` : `${href("origin")}${href("origin").includes("?") ? "&" : "?"}search=${r.id}`} role={r.k === "smart" ? "button" : undefined} onClick={r.k === "smart" ? () => smart(r.uid) : undefined} data-hub-rec={`${r.k}-${r.id}`} className="flex cursor-pointer items-center gap-3 rounded-2xl border border-white/15 bg-white/10 px-3.5 py-3 backdrop-blur transition hover:bg-white/20">
              <AppIcon k={r.k} size={38} /><span className="min-w-0"><span className="block truncate text-[14.5px] font-semibold">{r.name}</span><span className="block truncate text-[12.5px] text-nabu-sage">{[r.sub, when(r.at)].filter(Boolean).join(" · ")}</span></span></a>))}</div>}
          {apps?.includes("campo") && <a href="/campo" data-hub-campo className="mt-5 hidden items-center gap-2.5 text-[13.5px] text-nabu-cream underline-offset-4 hover:underline md:inline-flex"><AppIcon k="campo" size={28} className="border border-white/25" />{t("Argus Campo, per lavorare sul posto con il telefono")}</a>}
        </div>
        <footer className="text-[10.5px] text-nabu-sage/80">by Nabu srl — Agrostar Group srl · Imagery © Esri, Maxar, Earthstar</footer>
      </div>
      {users && me?.is_admin && <UsersPanel onClose={() => setUsers(false)} />}
      {going && <div data-hub-going className="fixed inset-0 z-[3800] grid place-items-center bg-nabu-green/70 backdrop-blur-sm"><span className="h-9 w-9 animate-spin rounded-full border-[3px] border-white/25 border-t-white" /></div>}
    </main>);
}
// le date del server sono in UTC, a volte senza fuso
const iso = (s: string) => Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + "Z") || 0;
