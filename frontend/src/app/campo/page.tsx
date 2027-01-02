"use client";
// Argus Campo — app installabile (iPhone e Android) per i tecnici in campo.
// Progetti e mappa scaricati sul telefono; punti con note e foto, campioni di suolo e confini col GPS
// salvati sul telefono anche senza rete e inviati al progetto quando la rete torna.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import CampoStake from "@/components/CampoStake";
import CampoAreaPicker from "@/components/CampoAreaPicker";
import PushToggle from "@/components/PushToggle";
import { pushRefresh } from "@/lib/pushclient";
import type * as Leaflet from "leaflet";
import * as api from "@/lib/api";
import { deliver, exchangeOf, readExchange, toEvaluate, toGeoJSON, toKML, toKMZ, type Exchange, type Land, type Spot } from "@/lib/fieldExchange";
import { readCeresFile, readCeresLink, type CeresDoc } from "@/lib/ceres";
import { canComment, ceresComments, ceresLogin, ceresLogout, ceresProjects, ceresUser, ceresVariant, CeresError, pushCeres, type CeresItem, type CeresNote } from "@/lib/ceresSync";
import { designOf } from "@/lib/fieldDesign";
import type { Asb } from "@/lib/stake";
import type { OriginLot } from "@/components/OriginPage";
import { useI18n } from "@/lib/i18n";
import { esriMaxNative } from "@/lib/esri";
import {
  fs, newUid, projectFrom, shrinkPhoto, planTiles, projectBbox, boxRing, MAX_TILES, ringAreaHa, distM, pathLenM,
  type FieldProject, type FieldRec, type RecKind,
} from "@/lib/fieldstore";

const OriginPage = dynamic(() => import("@/components/OriginPage"), { ssr: false });   // serve la rete: si carica solo se lo si apre
const SAT = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const LABELS = "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}";
const NOTE_COLORS = ["#dc2626", "#ea580c", "#ca8a04", "#16a34a", "#2563eb", "#7c3aed"];
const TEXTURES = ["Sabbioso", "Franco", "Limoso", "Argilloso", "Sassoso"];
const MOIST = ["Secco", "Umido", "Bagnato"];

type MapNote = { id: number; lat: number; lng: number; title?: string; note?: string; color?: string; fuid?: string; photos?: string[]; ring?: number[][]; holes?: number[][][]; ha?: number; path?: number[][] };
type Sample = { key: string; id: string; zone: number; lat: number; lon: number; field?: Record<string, unknown>; lab?: Record<string, unknown> };
type Fix = { lat: number; lng: number; acc: number; at: number; alt?: number | null; hdg?: number | null };   // hdg: direzione di marcia
type Sheet = null | "stake" | "note" | "sample" | "track" | "list" | "done";

function samplesOf(p: FieldProject): Sample[] {
  const st = p.settings.soil_study as Record<string, { samples?: Sample[] }> | undefined;
  const out: Sample[] = [];
  for (const [k, v] of Object.entries(st ?? {})) for (const s of v?.samples ?? []) {
    if (s && Number.isFinite(s.lat) && Number.isFinite(s.lon)) out.push({ ...s, key: k, id: String(s.id) });
  }
  return out;
}
const fmtTime = (iso: string, lang: string) => { try { return new Date(iso).toLocaleString(lang, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }); } catch { return iso; } };
function bearing(a: [number, number], b: [number, number]): number {
  const r = Math.PI / 180, y = Math.sin((b[0] - a[0]) * r) * Math.cos(b[1] * r);
  const x = Math.cos(a[1] * r) * Math.sin(b[1] * r) - Math.sin(a[1] * r) * Math.cos(b[1] * r) * Math.cos((b[0] - a[0]) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}

export default function CampoPage() {
  const { t, fmt, lang } = useI18n();
  const [online, setOnline] = useState(true);
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [authErr, setAuthErr] = useState(false);
  const [local, setLocal] = useState<FieldProject[]>([]);
  const [remote, setRemote] = useState<(api.Project & { client?: string })[] | null>(null);
  const [recs, setRecs] = useState<FieldRec[]>([]);
  const [openId, setOpenId] = useState<number | null>(null);
  const [dl, setDl] = useState<{ id: number; done: number; total: number; phase: string } | null>(null);
  const [msg, setMsg] = useState("");
  const [usage, setUsage] = useState<{ used: number; quota: number } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [install, setInstall] = useState<{ prompt: () => Promise<void> } | null>(null);
  const [standalone, setStandalone] = useState(true);
  const [ios, setIos] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [mapFor, setMapFor] = useState<FieldProject | null>(null);
  const [preset, setPreset] = useState<Preset | null>(null);
  const [ceresOn, setCeresOn] = useState(false);
  const [exportId, setExportId] = useState<number | null>(null);
  const [originOn, setOriginOn] = useState(false), [originSeen, setOriginSeen] = useState(false), [evaluate, setEvaluate] = useState<Exchange | null>(null);
  const [totalOn, setTotalOn] = useState(false);
  const fileIn = useRef<HTMLInputElement>(null);
  const [autoTrack, setAutoTrack] = useState<number | null>(null);
  const regRef = useRef<ServiceWorkerRegistration | null>(null);

  const flash = useCallback((m: string) => { setMsg(m); window.setTimeout(() => setMsg((x) => (x === m ? "" : x)), 3500); }, []);
  const reloadLocal = useCallback(async () => {
    try { setLocal((await fs.projects()).sort((a, b) => a.name.localeCompare(b.name))); setRecs(await fs.recs()); } catch { /* */ }
    try { const e = await navigator.storage?.estimate?.(); if (e) setUsage({ used: e.usage ?? 0, quota: e.quota ?? 0 }); } catch { /* */ }
  }, []);

  // ---- invio dei rilievi (lo fa il service worker; qui si chiede e si ascolta il risultato)
  const [cUser, setCUser] = useState("");   // accesso a Ceres (Mercurius): serve per l'elenco dei progetti e per inviare i commenti
  useEffect(() => { setCUser(ceresUser()); }, []);
  const cErr = useRef("");
  const syncCeres = useCallback(async () => {
    const r = await pushCeres().catch(() => null); setCUser(ceresUser());
    if (!r) return; if (r.sent) { await reloadLocal(); flash(t("Inviati nei commenti di Ceres: {n} ✓", { n: r.sent })); } else if (r.err && r.err !== cErr.current) flash(r.err); cErr.current = r.err ?? "";
  }, [reloadLocal, flash, t]);
  const requestSync = useCallback(async () => {
    syncCeres();
    const reg = regRef.current ?? (await navigator.serviceWorker?.ready.catch(() => null)) ?? null;
    if (!reg) return;
    setSyncing(true);
    try { await (reg as ServiceWorkerRegistration & { sync?: { register: (t: string) => Promise<void> } }).sync?.register("argus-field"); } catch { /* iPhone: niente Background Sync */ }
    (reg.active ?? navigator.serviceWorker.controller)?.postMessage({ type: "sync" });
  }, [syncCeres]);

  const refreshProject = useCallback(async (id: number, quiet = true) => {
    if (id < 0) return;   // non ancora in Argus
    try {
      const [p, areas, layers] = await Promise.all([
        api.listProjects().then((ps) => ps.find((x) => x.id === id)).then((x) => x && api.withSites(x)), api.listAreas(id), api.listLayers(id)]);
      if (!p) return;
      const old = await fs.project(id);
      await fs.saveProject(projectFrom(p, old?.client, areas, layers, old));
      await reloadLocal();
      if (!quiet) flash(t("Progetto aggiornato"));
    } catch (e) {
      if (e instanceof api.ApiError && e.status === 401) setAuthErr(true);
    }
  }, [reloadLocal, flash, t]);

  useEffect(() => {
    setOnline(navigator.onLine);
    const on = () => { setOnline(true); requestSync(); }, off = () => setOnline(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    setStandalone(window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true);
    setIos(/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));
    const bip = (e: Event) => { e.preventDefault(); const pe = e as unknown as { prompt: () => Promise<void> }; setInstall({ prompt: () => pe.prompt() }); };
    window.addEventListener("beforeinstallprompt", bip);
    const tok = api.getToken();
    setAuthed(!!tok);
    if (tok) fs.setAuth(tok, api.API_BASE).catch(() => {});
    reloadLocal();
    let iv = 0;
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/campo" }).then(async (reg) => {
        regRef.current = reg;
        await navigator.serviceWorker.ready;
        // la mappa si carica a parte: la si scarica subito, così c'è anche se il progetto si apre senza rete
        await import("leaflet").catch(() => {});
        const urls = performance.getEntriesByType("resource").map((e) => e.name).concat([location.href]);
        (reg.active ?? navigator.serviceWorker.controller)?.postMessage({ type: "cache-urls", urls });
        requestSync();
      }).catch(() => {});
      navigator.serviceWorker.addEventListener("message", (ev) => {
        const d = ev.data || {};
        if (d.type !== "synced") return;
        setSyncing(false);
        if (d.error === "auth") setAuthErr(true);
        reloadLocal().then(async () => {
          if ((d.sent > 0 || d.created > 0) && navigator.onLine) {
            for (const p of await fs.projects()) await refreshProject(p.id);
          }
        });
      });
      iv = window.setInterval(() => { if (navigator.onLine) Promise.all([fs.recs(), fs.projects()]).then(([r, ps]) => { if (r.some((x) => x.state === "pending" || (x.state === "local" && ceresUser())) || ps.some((x) => x.draft)) requestSync(); }); }, 60_000);
    }
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); window.removeEventListener("beforeinstallprompt", bip); window.clearInterval(iv); };
  }, [reloadLocal, requestSync, refreshProject]);

  // ---- notifiche: il server sa quali progetti ha questo telefono; al tocco si apre il progetto già aggiornato
  const localIds = local.filter((p) => p.id > 0).map((p) => p.id).join(",");
  useEffect(() => { if (authed && online) pushRefresh("campo", t, localIds ? localIds.split(",").map(Number) : []).catch(() => {}); }, [authed, online, localIds, t]);
  useEffect(() => {
    const go = async (url: string) => {
      const id = Number(new URLSearchParams(url.split("?")[1] ?? "").get("p"));
      if (!id || !(await fs.project(id).catch(() => undefined))) return;
      if (navigator.onLine) await refreshProject(id);
      await reloadLocal(); setOpenId(id);
    };
    if (location.search && !location.search.includes("ceres=")) { go(location.pathname + location.search); history.replaceState(null, "", location.pathname); }
    const h = (ev: MessageEvent) => {
      const d = ev.data || {};
      if (d.type === "push-open") go(String(d.url));
      if (d.type === "push" && navigator.onLine) { const id = Number(new URLSearchParams(String(d.url).split("?")[1] ?? "").get("p")); if (id) fs.project(id).then((x) => { if (x) refreshProject(id); }).catch(() => {}); }
    };
    navigator.serviceWorker?.addEventListener("message", h);
    return () => navigator.serviceWorker?.removeEventListener("message", h);
  }, [refreshProject, reloadLocal]);

  // ---- progetti sul server (solo con la rete)
  useEffect(() => {
    if (!authed || !online) return;   // si rilegge a ogni apertura della finestra: un progetto appena fatto in ufficio c'è già
    Promise.all([api.listProjects(), api.listClients().catch(() => [] as api.Client[])])
      .then(([ps, cs]) => { fs.setMeta("clients", { list: cs.map((c) => ({ id: c.id, name: c.name })) }).catch(() => {}); setRemote(ps.map((p) => ({ ...p, client: cs.find((c) => c.id === p.client_id)?.name }))); })
      .catch((e) => { if (e instanceof api.ApiError && e.status === 401) setAuthErr(true); });
  }, [authed, online, totalOn]);

  async function download(p: api.Project & { client?: string }, withLabels = true) {
    setDl({ id: p.id, done: 0, total: 0, phase: t("Dati del progetto") });
    try {
      try { await navigator.storage?.persist?.(); } catch { /* */ }
      const [fresh, areas, layers] = await Promise.all([api.listProjects().then((ps) => api.withSites(ps.find((x) => x.id === p.id) ?? p)), api.listAreas(p.id), api.listLayers(p.id)]);
      const old = await fs.project(p.id);
      const fp = projectFrom(fresh, p.client, areas, layers, old);
      await fs.saveProject(fp);
      await saveTiles(fp, withLabels);
    } catch (e) {
      if (e instanceof api.ApiError && e.status === 401) setAuthErr(true);
      flash(t("Scaricamento non riuscito: controlla la rete e riprova"));
    } finally { setDl(null); reloadLocal(); }
  }

  // piastrelle della mappa attorno al progetto
  async function saveTiles(fp: FieldProject, withLabels: boolean) {
      const p = fp, bb = projectBbox(fp);
      if (bb) {
        const native = await esriMaxNative((bb[1] + bb[3]) / 2, (bb[0] + bb[2]) / 2).catch(() => 18);
        const { zmin, zmax, list } = planTiles(fp, native)!;
        // schermo acceso finché scarica: con il telefono bloccato lo scaricamento si ferma
        const wake = await (navigator as unknown as { wakeLock?: { request: (k: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen").catch(() => null);
        const urls = list.map(({ z, x, y }) => SAT.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
        if (withLabels) for (const { z, x, y } of list) urls.push(LABELS.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)));
        const cache = await caches.open("argus-tiles");
        let done = 0, bytes = 0, fail = 0, queue = urls, lost: string[] = [];
        setDl({ id: p.id, done, total: urls.length, phase: t("Mappa satellitare") });
        let i = 0;
        const worker = async () => {
          while (i < queue.length) {
            const u = queue[i++];
            try {
              const hit = await cache.match(u);
              if (hit) { bytes += Number(hit.headers.get("content-length")) || 15_000; }
              else {
                const r = await fetch(u, { mode: "cors", credentials: "omit" });
                if (r.ok) { const b = await r.clone().blob(); bytes += b.size; await cache.put(u, r); } else lost.push(u);
              }
            } catch { lost.push(u); }
            done++;
            if (done % 20 === 0 || done === urls.length) setDl({ id: p.id, done, total: urls.length, phase: t("Mappa satellitare") });
          }
        };
        // le piastrelle non arrivate si ritentano: bastano le prime perse (la vista d'insieme) per restare senza mappa in campo
        for (let pass = 0; ; pass++) {
          await Promise.all(Array.from({ length: 8 }, worker));
          fail = lost.length; if (!fail || pass === 3 || !navigator.onLine) break;
          await new Promise((res) => setTimeout(res, 800 * 2 ** pass));
          queue = lost; lost = []; i = 0; done -= fail;
        }
        wake?.release().catch(() => {});
        // il progetto può essere cambiato intanto (rilievi inviati, creato in Argus): si aggiorna solo la mappa
        const cur = (await fs.projects()).find((x) => x.id === fp.id || x.was === fp.id) ?? fp;
        await fs.saveProject({ ...cur, tiles: { n: urls.length - fail, bytes, zmin, zmax, native, bbox: bb, at: new Date().toISOString(), labels: withLabels, want: urls.length } });
        flash(fail > urls.length * 0.05 ? t("Scaricato, ma {n} piastrelle della mappa non sono arrivate: riprova con una rete migliore", { n: fmt(fail) }) : t("Pronto per il campo"));
      } else flash(t("Pronto per il campo"));
  }

  // ---- progetto nuovo creato in campo: nasce sul telefono e arriva in Argus con la rete
  async function createHere(v: NewProject) {
    const zone = v.zone;
    const fp: FieldProject = { id: -Date.now(), name: v.name, client: v.client_name, settings: {}, areas: [], layers: [], savedAt: new Date().toISOString(),
      draft: { uid: newUid(), client_name: v.client_name, ...(v.client_id ? { client_id: v.client_id } : {}) }, ...(v.start && !zone ? { start: v.start } : {}), ...(zone ? { zone } : {}) };
    try { await fs.saveProject(fp);
      // l'area di intervento entra nel progetto di Argus; i confini tracciati dentro diventano suoi campi
      if (zone && !v.lands) await fs.saveRec({ uid: newUid(), pid: fp.id, kind: "zone", data: { name: t("Area di intervento"), ring: zone, area_ha: +ringAreaHa(zone).toFixed(2), at: new Date().toISOString() }, photos: [], created: new Date().toISOString(), state: "pending" });
      const at = new Date().toISOString();
      for (const l of v.lands ?? []) { const [ring, ...holes] = l.geo.coordinates.map((r) => r.slice(0, -1)); await fs.saveRec({ uid: newUid(), pid: fp.id, kind: l.tipo === "area" ? "zone" : "boundary", data: { name: l.nome, ring, ...(holes.length ? { holes } : {}), area_ha: +l.ha.toFixed(2), at }, photos: [], created: at, state: "pending" }); }
      for (const s of v.spots ?? []) await fs.saveRec({ uid: newUid(), pid: fp.id, kind: "note", data: { lat: s.lat, lng: s.lng, title: s.nome || t("Punto"), note: s.nota, color: NOTE_COLORS.includes(s.colore ?? "") ? s.colore : NOTE_COLORS[4], at }, photos: [], created: at, state: "pending" });
      await fs.setMeta("lastClient", { name: v.client_name }); } catch { flash(t("Spazio sul telefono non disponibile: il progetto non è stato salvato")); return; }
    navigator.storage?.persist?.().catch(() => {});
    await reloadLocal();
    setNewOpen(false); setPreset(null);
    if (!zone) { setAutoTrack(v.track ? fp.id : null); setOpenId(fp.id); } else window.scrollTo({ top: 0 });
    if (!navigator.onLine) return;
    requestSync();
    if ((fp.start || zone) && (planTiles(fp, 18, true)?.count ?? 0) <= MAX_TILES) { try { await saveTiles(fp, true); } catch { /* la mappa si può scaricare dopo */ } finally { setDl(null); reloadLocal(); } }
  }

  // ---- importazione da Argus Origin o da un file, esportazione verso Total, Origin e file
  const openOrigin = useCallback((x: Exchange | null = null) => { setExportId(null); setEvaluate(x); setOriginSeen(true); setOriginOn(true); }, []);
  const closeOrigin = useCallback(() => setOriginOn(false), []);
  const takeLot = useCallback((l: OriginLot) => {
    setOriginOn(false); setOpenId(null);
    setPreset({ name: `Origin · ${l.nome}`, lands: [{ nome: l.nome, geo: l.geo, ha: l.ha, tipo: "area" }], spots: l.punti ?? [] });
  }, []);
  async function importFile(f?: File) {
    if (!f) return;
    try {
      if (/\.ceres$/i.test(f.name) || (f.size < 60e6 && /\.json$/i.test(f.name) && readCeresFile(await f.text()))) { const d = readCeresFile(await f.text()); if (d) await takeCeres(d); else flash(t("Questo file non contiene un disegno di Ceres.")); return; }
      const x = await readExchange(f);
      if (!x.lands.length && !x.spots.length) { flash(t("Nessun terreno o punto valido nel file (GeoJSON, KML, KMZ).")); return; }
      // un lotto di Origin è l'area che conterrà i confini tracciati sul posto; gli altri poligoni sono già campi
      setPreset({ name: x.nome, lands: x.lands.map((l, i) => ({ ...l, nome: l.nome || `${t("Campo")} ${i + 1}`, tipo: l.tipo ?? (x.from === "origin" ? "area" : "campo") })), spots: x.spots });
    } catch { flash(t("Nessun terreno o punto valido nel file (GeoJSON, KML, KMZ).")); }
  }
  // progetto di Ceres: disegno in lettura e mappa offline; i rilievi restano sul telefono e si esportano in un file
  async function takeCeres(d: CeresDoc, link?: string, old?: FieldProject, from?: { vid: string; client?: string; name?: string }) {
    const id = old?.id ?? -Date.now(), close = (r: [number, number][]) => [...r, r[0]].map((q) => [q[1], q[0]]);
    const areas = d.fields.map((r, i) => { const geojson = { type: "Polygon" as const, coordinates: [close(r)] }; return { id: -(i + 1), project_id: id, parent_area_id: null, name: `${t("Campo")} ${i + 1}`, geojson, area_ha: +ringAreaHa(geojson.coordinates[0]).toFixed(2), kind: "field" } as unknown as api.Area; });
    const all = [...d.fields, ...d.items.map((x) => x.ll)].map((r) => r.map((q) => [q[1], q[0]])), box = boxRing(all, d.notes);
    const was = ((old?.settings.map_notes as CeresNote[] | undefined) ?? []).filter((n) => n.fuid), ref = { ...(old ?? {}), id, src: "ceres", ...(link ? { link } : {}), ...(from?.vid ? { vid: from.vid } : {}) } as FieldProject;
    const com = navigator.onLine ? await ceresComments(ref, old ? (await fs.recs()).filter((r) => r.pid === id) : [], was) : { notes: was, vid: ref.vid };
    // link nuovo di un progetto che c'è già sul telefono: si aggiorna quello, senza doppioni
    const twin = !old && com.vid ? (await fs.projects()).find((x) => x.vid === com.vid) : undefined;
    if (twin && com.vid) return takeCeres(d, link ?? twin.link, twin, { vid: com.vid });
    const fp = { ...(old ?? {}), id, name: old?.name ?? (from?.name || d.name).slice(0, 200), client: from?.client ?? old?.client ?? "", areas, src: "ceres" as const, ...(link ? { link } : {}), ...(com.vid ? { vid: com.vid } : {}), zone: box,
      settings: { map_notes: [...d.notes.map((n, i) => ({ id: i + 1, lat: n.lat, lng: n.lng, title: n.text.slice(0, 80) || t("Punto"), note: n.text.length > 80 ? n.text : "", color: n.color ?? NOTE_COLORS[4] })), ...com.notes] },
      layers: [{ id: -1, project_id: id, kind: "ceres", name: "Ceres", data: { items: d.items }, created_at: "" }], tiles: old?.tiles ?? null, savedAt: new Date().toISOString() } as unknown as FieldProject;
    try { await fs.saveProject(fp); } catch { flash(t("Memoria del telefono piena: il progetto non è stato salvato")); return; }
    setCeresOn(false); setOpenId(null); window.scrollTo({ top: 0 }); await reloadLocal();
    if (!navigator.onLine) return;
    if ((planTiles(fp, 18, true)?.count ?? 0) > MAX_TILES) { flash(t("Area troppo grande da scaricare: ingrandisci la mappa o dividila in più progetti.")); return; }
    try { await saveTiles(fp, old?.tiles?.labels ?? true); } catch { flash(t("Scaricamento non riuscito: controlla la rete e riprova")); } finally { setDl(null); reloadLocal(); }
  }
  async function refreshCeres(p: FieldProject) {
    await syncCeres();
    if (p.vid && ceresUser()) try { const d = readCeresFile(await ceresVariant(p.vid)); if (d) { await takeCeres(d, p.link, { ...p, ...(await fs.project(p.id)) }, { vid: p.vid }); return; } }
      catch (e) { setCUser(ceresUser()); if (!p.link) { flash(e instanceof CeresError && e.status === 404 ? t("Il progetto non è più in Ceres") : t("Progetto non raggiungibile: controlla la rete o chiedi un link nuovo.")); return; } }
    if (p.vid && !p.link && !ceresUser()) { setCeresOn(true); return; }
    if (p.link) { const r = await readCeresLink(p.link); if (typeof r === "object") { await takeCeres(r.doc, p.link, p); return; } flash(t("Progetto non raggiungibile: controlla la rete o chiedi un link nuovo.")); }
    try { await saveTiles(p, p.tiles?.labels ?? true); } catch { flash(t("Scaricamento non riuscito: controlla la rete e riprova")); } finally { setDl(null); reloadLocal(); }
  }
  // indirizzo /campo?ceres=<codice>: apre direttamente il progetto condiviso (serve al pulsante o al QR di Ceres)
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get("ceres"); if (!c || !authed) return;
    window.history.replaceState(null, "", window.location.pathname);
    readCeresLink(c).then((r) => (typeof r === "object" ? takeCeres(r.doc, r.code) : flash(t("Progetto non raggiungibile: controlla la rete o chiedi un link nuovo."))));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed]);
  const recsOf = useCallback((p: FieldProject) => recs.filter((r) => r.pid === p.id || (p.was != null && r.pid === p.was)), [recs]);
  const originSources = useCallback(async () => local.map((p) => ({ id: p.id, name: p.name, sub: p.client })), [local]);
  const originLoad = useCallback(async (id: number): Promise<Exchange> => { const p = local.find((x) => x.id === id); return p ? exchangeOf(p, recsOf(p), t) : { nome: "", lands: [], spots: [] }; }, [local, recsOf, t]);

  // mappa di un'area a scelta per un progetto già sul telefono
  async function pickMap(p: FieldProject, ring: number[][]) {
    setMapFor(null);
    const cur = (await fs.projects()).find((x) => x.id === p.id || x.was === p.id) ?? p, fp = { ...cur, zone: ring };
    await fs.saveProject(fp); await reloadLocal();
    try { await saveTiles(fp, true); } catch { flash(t("Scaricamento non riuscito: controlla la rete e riprova")); } finally { setDl(null); reloadLocal(); }
  }

  async function removeLocal(p: FieldProject) {
    const tr = (await fs.getMeta<{ asb?: Asb }>(`asb:${p.id}`).catch(() => undefined))?.asb, left = [...(tr?.pts ?? []), ...(tr?.ln ?? [])].filter((x) => !x.sent).length;
    if (left && !window.confirm(t("La tracciatura di «{n}» ha {k} registrazioni mai inviate in ufficio: eliminandola si perdono. Continuare?", { n: p.name, k: fmt(left) }))) return;
    const pend = recs.filter((r) => r.pid === p.id && r.state !== "sent");
    if (pend.length && p.src !== "ceres") { flash(t("Ci sono rilievi non ancora inviati: inviali prima di togliere il progetto dal telefono")); return; }
    if (!window.confirm(p.src === "ceres" ? (pend.length ? t("Eliminare «{n}» dal telefono? Ci sono {k} rilievi: se non li hai esportati si perdono.", { n: p.name, k: fmt(pend.length) }) : t("Togliere «{n}» dal telefono? Il progetto resta in Ceres.", { n: p.name })) : p.draft ? t("Eliminare «{n}»? Non è ancora arrivato in Argus.", { n: p.name }) : t("Togliere «{n}» dal telefono? Il progetto resta in Argus.", { n: p.name }))) return;
    await fs.dropProject(p.id); await fs.dropMeta(`asb:${p.id}`);
    for (const r of recs.filter((x) => x.pid === p.id)) { for (const ph of r.photos) await fs.dropPhoto(ph); await fs.dropRec(r.uid); }
    reloadLocal();
  }

  const pending = recs.filter((r) => r.state === "pending").length + (cUser ? recs.filter((r) => r.state === "local" && local.some((p) => p.id === r.pid && canComment(p))).length : 0) + local.filter((p) => p.draft).length;
  const errors = recs.filter((r) => r.state === "error").length;
  const open = openId == null ? null : local.find((p) => p.id === openId || p.was === openId) ?? null;   // resta aperto anche quando il progetto riceve l'id di Argus
  const mb = (b: number) => (b >= 1e9 ? `${fmt(+(b / 1e9).toFixed(1))} GB` : `${fmt(Math.max(0.1, +(b / 1e6).toFixed(1)))} MB`);

  const syncPill = (
    <button type="button" data-sync-pill onClick={() => online && requestSync()}
      className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold shadow-pill ${!online ? "bg-white/90 text-sage-dark" : pending ? "bg-amber text-nabu-green" : errors ? "bg-rust text-white" : "bg-nabu-accent text-white"}`}>
      <span className={`h-2 w-2 rounded-full ${!online ? "bg-sage" : pending ? (syncing ? "animate-pulse bg-nabu-green" : "bg-nabu-green") : "bg-white"}`} />
      {!online ? (pending ? t("Senza rete · {n} da inviare", { n: fmt(pending) }) : t("Senza rete"))
        : pending ? (syncing ? t("Invio in corso…") : t("{n} da inviare", { n: fmt(pending) }))
          : errors ? t("{n} non accettati", { n: fmt(errors) }) : t("Tutto inviato")}
    </button>
  );

  const exp = exportId == null ? null : local.find((p) => p.id === exportId || p.was === exportId) ?? null;
  const overlays = (<>
    {exp && <ExportSheet t={t} fmt={fmt} online={online} ceres={exp.src === "ceres"} toCeres={canComment(exp)} cUser={cUser} onCeres={() => { setExportId(null); setOpenId(null); setCeresOn(true); }} photos={recsOf(exp).filter((r) => r.photos.length).map((r) => ({ uid: r.uid, photos: r.photos }))} x={exchangeOf(exp, recsOf(exp), t)} pend={recsOf(exp).filter((r) => r.state !== "sent").length + (exp.draft ? 1 : 0)} syncing={syncing}
      onClose={() => setExportId(null)} onSync={requestSync} onOrigin={openOrigin} flash={flash} />}
    {originSeen && <OriginPage host="campo" open={originOn} onClose={closeOrigin} onLot={takeLot} sources={originSources} load={originLoad} evaluate={evaluate} />}
  </>);
  if (open) return <>{overlays}<ProjectMap key={open.was ?? open.id} p={open} autoTrack={autoTrack != null && autoTrack === (open.was ?? open.id)} recs={recs.filter((r) => r.pid === open.id || r.pid === open.was)} online={online} syncPill={syncPill}
    onBack={() => { setOpenId(null); setAutoTrack(null); reloadLocal(); }} onSaved={async () => { await reloadLocal(); if (navigator.onLine) requestSync(); }} reload={reloadLocal}
    onRefresh={() => refreshProject(open.id, false)} onExport={() => setExportId(open.id)} flash={flash} msg={msg} /></>;

  return (
    <main className="min-h-[100dvh] bg-[#ecf4ee] pb-10 font-sans text-nabu-green" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <header className="sticky top-0 z-10 bg-nabu-green px-4 pb-4 pt-3 text-nabu-cream shadow-cluster" style={{ paddingTop: "max(12px, env(safe-area-inset-top))" }}>
        <div className="flex items-center gap-3">
          <img src="/argusmark.png" alt="" className="h-9 w-9 rounded-xl bg-white p-1" />
          <div className="min-w-0 flex-1">
            <div className="font-brand text-[18px] font-extrabold leading-tight">Argus Campo</div>
            <div className="text-[11px] text-nabu-sage">{t("Rilievi in campo, anche senza rete")}</div>
          </div>
          {syncPill}
        </div>
      </header>

      <div className="mx-auto max-w-xl space-y-5 px-4 pt-4">
        {authed === false && (
          <div className="rounded-2xl bg-white p-4 shadow-widget">
            <div className="font-brand text-[15px] font-bold">{t("Accedi con il tuo account Argus")}</div>
            <p className="mt-1 text-justify text-[13px] text-sage-dark">{t("Serve la rete solo la prima volta e per scaricare i progetti; poi l'app lavora anche senza.")}</p>
            <CampoLogin t={t} />
          </div>
        )}
        {authErr && (
          <div className="rounded-2xl border border-amber bg-amber/15 p-3 text-[13px]">
            {t("Accesso scaduto: accedi di nuovo per inviare i rilievi. Quelli fatti restano sul telefono.")}{" "}
            <CampoLogin t={t} />
          </div>
        )}
        {!standalone && (
          <div data-install-hint className="rounded-2xl bg-white p-4 shadow-widget">
            <div className="font-brand text-[15px] font-bold">{t("Installa l'app sul telefono")}</div>
            {install ? (
              <>
                <p className="mt-1 text-justify text-[13px] text-sage-dark">{t("Così si apre dall'icona, a tutto schermo, e i dati restano protetti sul telefono.")}</p>
                <button type="button" className="btn-primary mt-3" onClick={() => install.prompt().then(() => setInstall(null))}>{t("Installa")}</button>
              </>
            ) : (
              <p className="mt-1 text-justify text-[13px] text-sage-dark">
                {ios ? t("In Safari tocca Condividi e poi «Aggiungi alla schermata Home». Su iPhone serve perché i dati restino salvati.")
                  : t("Nel menu ⋮ di Chrome scegli «Installa app» oppure «Aggiungi a schermata Home».")}
              </p>
            )}
          </div>
        )}

        {authed && online && !authErr && (
          <div className="rounded-2xl bg-white p-4 shadow-widget"><PushToggle scope="campo" t={t} projects={local.filter((p) => p.id > 0).map((p) => p.id)} needInstall={ios && !standalone} onMsg={flash} /></div>
        )}

        {authed && (
          <button type="button" data-new-project onClick={() => setNewOpen(true)} className="flex w-full items-center gap-3 rounded-2xl bg-nabu-accent p-4 text-left text-white shadow-widget active:opacity-90">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/20"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg></span>
            <span className="min-w-0"><span className="block font-brand text-[16px] font-bold">{t("Nuovo progetto")}</span><span className="block text-[12px] text-white/90">{online ? t("Scegli l'area, scarica la mappa e vai in campo anche senza rete") : t("Parti da dove sei, anche senza rete")}</span></span>
          </button>
        )}
        {authed && (
          <section>
            <h2 className="mb-2 text-[11px] font-bold uppercase tracking-[0.1em] text-sage-dark">{t("Importa da")}</h2>
            <div className="grid grid-cols-2 gap-2.5">
              <button type="button" data-import-total disabled={!online} onClick={() => setTotalOn(true)} className="flex flex-col gap-2 rounded-2xl bg-white p-3 text-left shadow-widget active:opacity-90 disabled:opacity-55">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-panel text-nabu-accent"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="8.5" /><path d="M12 12l6-6M12 3.5V12h8.5" /></svg></span>
                <span><span className="block font-brand text-[13.5px] font-bold leading-tight">Argus Total</span><span className="mt-0.5 block text-[11px] leading-snug text-sage-dark">{online ? t("I progetti fatti in ufficio") : t("Serve la rete")}</span></span>
              </button>
              <button type="button" data-import-origin disabled={!online} onClick={() => openOrigin()} className="flex flex-col gap-2 rounded-2xl bg-white p-3 text-left shadow-widget active:opacity-90 disabled:opacity-55">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-panel text-nabu-accent"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="10.5" cy="10.5" r="7" /><path d="m20.5 20.5-5-5M7.5 11.5c1-1 2-1 3 0s2 1 3 0" /></svg></span>
                <span><span className="block font-brand text-[13.5px] font-bold leading-tight">Argus Origin</span><span className="mt-0.5 block text-[11px] leading-snug text-sage-dark">{online ? t("Cerca un terreno e portalo in campo") : t("Serve la rete")}</span></span>
              </button>
              <button type="button" data-import-ceres onClick={() => setCeresOn(true)} className="flex flex-col gap-2 rounded-2xl bg-white p-3 text-left shadow-widget active:opacity-90">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-panel text-nabu-accent"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 21V9M12 9c0-3 2-5 5-6 0 4-2 6-5 6ZM12 14c0-3-2-5-5-6 0 4 2 6 5 6ZM12 19c0-3 2-5 5-6 0 4-2 6-5 6Z" /></svg></span>
                <span><span className="block font-brand text-[13.5px] font-bold leading-tight">Ceres</span><span className="mt-0.5 block text-[11px] leading-snug text-sage-dark">{t("Progetti, link o file .ceres")}</span></span>
              </button>
              <button type="button" data-import-file onClick={() => fileIn.current?.click()} className="flex flex-col gap-2 rounded-2xl bg-white p-3 text-left shadow-widget active:opacity-90 disabled:opacity-55">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-panel text-nabu-accent"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12M7 10l5 5 5-5M4 20h16" /></svg></span>
                <span><span className="block font-brand text-[13.5px] font-bold leading-tight">{t("File")}</span><span className="mt-0.5 block text-[11px] leading-snug text-sage-dark">GeoJSON, KML, KMZ</span></span>
              </button>
            </div>
            <input ref={fileIn} data-import-input type="file" className="hidden" onChange={(e) => { importFile(e.target.files?.[0] ?? undefined); e.target.value = ""; }} />
          </section>
        )}

        <section>
          <h2 className="mb-2 text-[11px] font-bold uppercase tracking-[0.1em] text-sage-dark">{t("Sul telefono")}</h2>
          {!local.length && <div className="rounded-2xl border border-dashed border-nabu-edge bg-white/60 p-4 text-justify text-[13px] text-sage-dark">{t("Nessun progetto ancora. Prima di partire, con la rete, scarica i progetti su cui lavorerai.")}</div>}
          <div className="space-y-3">
            {local.map((p) => {
              const ha = p.areas.filter((a) => (a.kind ?? "field") === "field" && a.parent_area_id == null).reduce((s, a) => s + (a.area_ha ?? 0), 0);
              const nc = canComment(p) ? recs.filter((r) => r.pid === p.id && r.state === "local").length : 0, np = recs.filter((r) => r.pid === p.id && r.state === "pending").length + (cUser ? nc : 0);
              return (
                <div key={p.id} data-local-project={p.id} className="overflow-hidden rounded-2xl bg-white shadow-widget">
                  <button type="button" className="block w-full p-4 text-left" onClick={() => setOpenId(p.id)}>
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-brand text-[16px] font-bold">{p.name}</div>
                        <div className="truncate text-[12px] text-sage-dark">{[p.client, p.crop].filter(Boolean).join(" · ")}</div>
                      </div>
                      {p.src === "ceres" && <span data-ceres className="rounded-full bg-[#dcfce7] px-2 py-0.5 text-[11px] font-bold text-[#166534]">Ceres</span>}
                      {p.draft && <span data-draft className="rounded-full bg-amber px-2 py-0.5 text-[11px] font-bold">{t("Nuovo, da inviare")}</span>}
                      {np > 0 && <span className="rounded-full bg-amber px-2 py-0.5 text-[11px] font-bold">{t("{n} da inviare", { n: fmt(np) })}</span>}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-sage-dark">
                      <span>{t("{n} campi", { n: fmt(p.areas.filter((a) => a.kind !== "macro" && !recs.some((r) => r.kind === "zone" && Number(r.result?.area_id) === a.id)).length) })} · {fmt(Math.round(ha))} ha</span>
                      {!p.tiles ? <span className="text-rust">{t("Mappa non scaricata")}</span> : (p.tiles.want ?? 0) * 0.95 > p.tiles.n ? <span data-map-part className="text-rust">{t("Mappa incompleta: tocca Aggiorna")}</span> : <span data-map-ok className="font-semibold text-nabu-accent">✓ {t("Mappa offline {s}", { s: mb(p.tiles.bytes) })}</span>}
                      <span>{t("Aggiornato {d}", { d: fmtTime(p.savedAt, lang) })}</span>
                    </div>
                  </button>
                  <div className="flex border-t border-panel text-[13px] font-semibold">
                    <button type="button" className="flex-1 py-2.5 text-nabu-accent" onClick={() => setOpenId(p.id)}>{t("Apri")}</button>
                    <button type="button" className="flex-1 border-l border-panel py-2.5 text-nabu-accent disabled:text-sage-light" disabled={!online || !!dl || (p.id < 0 && p.src !== "ceres")}
                      onClick={() => p.src === "ceres" ? refreshCeres(p) : download({ id: p.id, name: p.name, crop: p.crop, client_id: null, created_at: "", settings: p.settings, client: p.client }, p.tiles?.labels ?? true)}>{t("Aggiorna")}</button>
                    <button type="button" data-export={p.id} className="flex-1 border-l border-panel py-2.5 text-nabu-accent" onClick={() => setExportId(p.id)}>{t("Esporta")}</button>
                    <button type="button" className="flex-1 border-l border-panel py-2.5 text-rust" onClick={() => removeLocal(p)}>{t("Togli")}</button>
                  </div>
                  {nc > 0 && !cUser && <button type="button" data-ceres-ask className="w-full border-t border-panel bg-amber/25 py-2.5 text-[13px] font-semibold text-nabu-green" onClick={() => setCeresOn(true)}>{t("Accedi a Ceres per inviare {n} rilievi", { n: fmt(nc) })}</button>}
                  {!p.tiles && online && !dl && <button type="button" data-map-pick className="w-full border-t border-panel py-2.5 text-[13px] font-semibold text-nabu-accent" onClick={() => setMapFor(p)}>{t("Scegli l'area e scarica la mappa")}</button>}
                  {dl && (dl.id === p.id || dl.id === p.was) && <Progress dl={dl} fmt={fmt} />}
                </div>
              );
            })}
          </div>
        </section>

        {usage && usage.quota > 0 && (
          <div className="text-center text-[11px] text-sage">{t("Spazio usato sul telefono: {u} di {q} disponibili", { u: mb(usage.used), q: mb(usage.quota) })}</div>
        )}
        <div className="text-center text-[11px] text-sage"><a href="/" className="underline">{t("Apri il programma completo")}</a></div>
      </div>
      {mapFor && <CampoAreaPicker t={t} fmt={fmt} sat={SAT} labels={LABELS} title={mapFor.name} action={t("Scarica la mappa")} start={centerOf(mapFor)} onClose={() => setMapFor(null)} onPick={(r) => pickMap(mapFor, r)} />}
      {newOpen && <NewProjectSheet t={t} fmt={fmt} lang={lang} online={online} onClose={() => setNewOpen(false)} onCreate={createHere} />}
      {ceresOn && <CeresSheet t={t} online={online} user={cUser} onUser={() => { setCUser(ceresUser()); syncCeres(); }} onClose={() => setCeresOn(false)} onDoc={(d, link) => takeCeres(d, link)}
        onItem={async (x) => { const d = readCeresFile(await ceresVariant(x.vid)); if (!d) { flash(t("Questo file non contiene un disegno di Ceres.")); return; } await takeCeres(d, undefined, local.find((p) => p.vid === x.vid), { vid: x.vid, client: x.client, name: [x.name, x.variant].filter(Boolean).join(" · ") }); }} />}
      {totalOn && <TotalSheet t={t} fmt={fmt} online={online} list={remote} local={local} dl={dl} onClose={() => setTotalOn(false)} onGet={(p) => download(p, local.find((l) => l.id === p.id)?.tiles?.labels ?? true)} onOpen={(id) => { setTotalOn(false); setOpenId(id); }} />}
      {preset && <NewProjectSheet key={preset.name + preset.lands.length} t={t} fmt={fmt} lang={lang} online={online} preset={preset} onClose={() => setPreset(null)} onCreate={createHere} />}
      {overlays}
      {msg && <Toast msg={msg} />}
    </main>
  );
}

function Progress({ dl, fmt }: { dl: { done: number; total: number; phase: string }; fmt: (n: number) => string }) {
  const pct = dl.total ? Math.round((dl.done / dl.total) * 100) : 4;
  return (
    <div data-progress className="px-4 pb-3">
      <div className="mb-1 flex justify-between text-[11px] text-sage-dark"><span>{dl.phase}</span><span>{dl.total ? `${fmt(dl.done)} / ${fmt(dl.total)}` : ""}</span></div>
      <div className="h-1.5 overflow-hidden rounded-full bg-panel"><div className="h-full rounded-full bg-nabu-accent transition-all" style={{ width: `${pct}%` }} /></div>
    </div>
  );
}
function Toast({ msg, top }: { msg: string; top?: boolean }) {
  return <div data-toast className="pointer-events-none fixed inset-x-4 z-[1200] mx-auto max-w-md rounded-xl bg-nabu-green px-4 py-3 text-center text-[13px] font-medium text-nabu-cream shadow-cluster" style={top ? { top: "calc(66px + env(safe-area-inset-top))" } : { bottom: "calc(96px + env(safe-area-inset-bottom))" }}>{msg}</div>;
}

// ====================================================================== progetto nuovo

const centerOf = (p: FieldProject) => { const b = projectBbox(p, 0); return b ? { lat: (b[1] + b[3]) / 2, lng: (b[0] + b[2]) / 2, z: 14 } : undefined; };
type Preset = { name: string; lands: Land[]; spots: Spot[] };
type NewProject = { lands?: Land[]; spots?: Spot[]; zone?: number[][]; name: string; client_id?: number; client_name: string; start?: { lat: number; lng: number }; track: boolean };
function NewProjectSheet({ t, fmt, lang, online, preset, onClose, onCreate }: { preset?: Preset; t: (k: string, v?: Record<string, string | number>) => string; fmt: (n: number) => string; lang: string; online: boolean; onClose: () => void; onCreate: (v: NewProject) => Promise<void> }) {
  const [name, setName] = useState(() => preset?.name.slice(0, 200) || t("Rilievo del {d}", { d: new Date().toLocaleDateString(lang, { day: "2-digit", month: "2-digit", year: "numeric" }) }));
  const [clients, setClients] = useState<{ id: number; name: string }[]>([]);
  const [cid, setCid] = useState("new"), [cname, setCname] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const [fix, setFix] = useState<Fix | null>(null), [gps, setGps] = useState("");
  useEffect(() => {
    (async () => {
      const list = [...((await fs.getMeta<{ list: { id: number; name: string }[] }>("clients").catch(() => undefined))?.list ?? [])].sort((a, b) => a.name.localeCompare(b.name));
      const last = (await fs.getMeta<{ name: string }>("lastClient").catch(() => undefined))?.name;
      setClients(list);
      const hit = list.find((c) => c.name === last);
      if (hit) setCid(String(hit.id)); else if (last) setCname(last); else if (list.length) setCid("");
    })();
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    let id = 0;
    if (preset) setGps("");
    else if ("geolocation" in navigator) id = navigator.geolocation.watchPosition((pos) => { setFix({ lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy, at: pos.timestamp }); setGps(""); },
      (e) => setGps(e.code === 1 ? t("Permesso di posizione negato: attivalo nelle impostazioni del telefono") : t("Segnale GPS assente")), { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    else setGps(t("GPS non disponibile su questo dispositivo"));
    return () => { window.removeEventListener("keydown", k); if (id) navigator.geolocation.clearWatch(id); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [pick, setPick] = useState(false);
  // importazione: con tanti terreni (un elenco di lotti) si parte dal primo, gli altri si aggiungono toccandoli
  const [on, setOn] = useState<boolean[]>(() => (preset?.lands ?? []).map((_, i) => preset!.lands.length <= 5 || i === 0));
  const chosen = (preset?.lands ?? []).filter((_, i) => on[i]), box = preset && (chosen.length || preset.spots.length) ? boxRing(chosen.map((l) => l.geo.coordinates[0]), preset.spots) : null;
  const plan = box ? planTiles({ areas: [], settings: {}, zone: box }, 18, true) : null, big = (plan?.count ?? 0) > MAX_TILES;
  async function go(track: boolean, zone?: number[][] | "pick") {
    const c = clients.find((x) => String(x.id) === cid), cn = c?.name ?? (cid === "new" ? cname.trim() : "");
    if (!name.trim()) { setErr(t("Scrivi il nome del progetto")); return; }
    if (!cn) { setErr(t("Scegli il cliente o scrivine uno nuovo")); return; }
    setErr("");
    if (zone === "pick") { setPick(true); return; }
    setBusy(true);
    try { await onCreate({ ...(zone ? { zone } : {}), ...(preset ? { lands: chosen, spots: preset.spots } : {}), name: name.trim().slice(0, 200), client_id: c?.id, client_name: cn.slice(0, 200), ...(fix ? { start: { lat: fix.lat, lng: fix.lng } } : {}), track }); } finally { setBusy(false); }
  }
  if (pick) return <CampoAreaPicker t={t} fmt={fmt} sat={SAT} labels={LABELS} title={t("Area di intervento")} action={t("Crea il progetto e scarica la mappa")} start={fix ? { lat: fix.lat, lng: fix.lng } : undefined} onClose={() => setPick(false)} onPick={(r) => go(false, r)} />;
  return (
    <div data-new-sheet className="fixed inset-0 z-[1100] bg-nabu-green/50" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <SheetBox title={t("Nuovo progetto")} onClose={onClose}>
        <label className="campo-lb">{t("Nome del progetto")}</label>
        <input data-new-name value={name} maxLength={200} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} className="campo-in" />
        <label className="campo-lb mt-3">{t("Cliente")}</label>
        {clients.length > 0 && (
          <select data-new-client value={cid} onChange={(e) => setCid(e.target.value)} className="campo-in">
            <option value="" disabled>{t("Scegli il cliente")}</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="new">＋ {t("Nuovo cliente")}</option>
          </select>)}
        {cid === "new" && <input data-new-client-name value={cname} maxLength={200} onChange={(e) => setCname(e.target.value)} placeholder={t("Nome del cliente")} className={`campo-in ${clients.length ? "mt-2" : ""}`} />}
        {preset && <div data-preset>
          {preset.lands.length > 0 && <>
            <div className="mt-4 flex items-center justify-between"><span className="campo-lb !mb-0">{t("Terreni da importare")}</span>
              {preset.lands.length > 1 && <button type="button" data-preset-all className="text-[12px] font-semibold text-nabu-accent" onClick={() => setOn((o) => o.map(() => !o.every(Boolean)))}>{on.every(Boolean) ? t("Nessuno") : t("Tutti")}</button>}</div>
            <div className="mt-1.5 max-h-[30vh] overflow-y-auto rounded-xl border border-nabu-edge bg-white">
              {preset.lands.map((l, i) => <label key={i} data-preset-land className="flex items-center gap-3 border-b border-panel px-3 py-2.5 last:border-0"><input type="checkbox" className="h-5 w-5 accent-[#3f8e4e]" checked={on[i]} onChange={(e) => setOn((o) => o.map((v, j) => (j === i ? e.target.checked : v)))} /><span className="min-w-0 flex-1 truncate text-[14px] font-medium">{l.nome}</span><span className="text-[13px] text-sage-dark">{fmt(l.ha >= 100 ? Math.round(l.ha) : +l.ha.toFixed(1))} ha</span></label>)}
            </div></>}
          {preset.spots.length > 0 && <p data-preset-spots className="mt-2 text-justify text-[12px] text-sage-dark">{t("Punti da controllare sul posto: {n}", { n: preset.spots.length <= 6 ? preset.spots.map((s) => s.nome || t("Punto")).join(", ") : fmt(preset.spots.length) })}</p>}
          {big && <p data-preset-big className="mt-2 text-justify text-[12px] font-semibold text-rust">{t("Terreni troppo lontani fra loro per scaricare una mappa sola: scegline meno, oppure crea il progetto e scarica la mappa dopo.")}</p>}
          {!online && <p className="mt-2 text-justify text-[12px] text-sage-dark">{t("Senza rete il progetto nasce sul telefono e arriva in Argus quando torna il segnale. La mappa satellitare qui può mancare, ma GPS, punti, foto e confini funzionano.")}</p>}
          {err && <div data-new-err className="mt-2 text-[13px] font-semibold text-rust">{err}</div>}
          <button type="button" data-preset-ok disabled={busy || !box} className="btn-primary mt-4 w-full !py-3 text-[15px]" onClick={() => go(false, box!)}>{online && !big ? t("Crea il progetto e scarica la mappa") : t("Crea il progetto")}</button>
        </div>}
        {!preset && <>
        {online && <>
          <button type="button" data-new-area disabled={busy} className="btn-primary mt-4 w-full !py-3 text-[15px]" onClick={() => go(false, "pick")}>{t("Scegli l'area e scarica la mappa")}</button>
          <p className="mt-1.5 text-justify text-[12px] text-sage-dark">{t("Poi in campo tracci confini, punti e campioni anche senza connessione.")}</p>
          <div className="mt-4 border-t border-nabu-edge pt-3 text-[11px] font-bold uppercase tracking-[0.08em] text-sage-dark">{t("Sei già sul posto?")}</div>
        </>}
        <div data-new-gps className={`mt-3 rounded-xl px-3 py-2 text-[12px] ${fix ? (fix.acc <= 25 ? "bg-[#dcfce7]" : "bg-amber/20") : gps ? "bg-rust/15" : "bg-panel"}`}>
          {fix ? t("Posizione trovata, precisione ±{a} m: il progetto parte da qui.", { a: fmt(Math.round(fix.acc)) }) : gps || t("Cerco la tua posizione…")}</div>
        {!online && <p className="mt-2 text-justify text-[12px] text-sage-dark">{t("Senza rete il progetto nasce sul telefono e arriva in Argus quando torna il segnale. La mappa satellitare qui può mancare, ma GPS, punti, foto e confini funzionano.")}</p>}
        {err && <div data-new-err className="mt-2 text-[13px] font-semibold text-rust">{err}</div>}
        <button type="button" data-new-track disabled={busy} className={online ? "btn-ghost mt-2 w-full !py-2.5 text-[14px]" : "btn-primary mt-4 w-full !py-3 text-[15px]"} onClick={() => go(true)}>{t("Crea e traccia il confine")}</button>
        <button type="button" data-new-map disabled={busy} className="btn-ghost mt-2 w-full !py-3 text-[14px]" onClick={() => go(false)}>{t("Crea e apri la mappa")}</button>
        </>}
      </SheetBox>
    </div>
  );
}

// ====================================================================== importazione da Ceres

function CeresSheet({ t, online, user, onUser, onClose, onDoc, onItem }: { user: string; onUser: () => void; onItem: (x: CeresItem) => Promise<void>; t: (k: string, v?: Record<string, string | number>) => string; online: boolean; onClose: () => void; onDoc: (d: CeresDoc, link?: string) => Promise<void> }) {
  const [v, setV] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false), file = useRef<HTMLInputElement>(null);
  const [mail, setMail] = useState(""), [pwd, setPwd] = useState(""), [aErr, setAErr] = useState(""), [list, setList] = useState<CeresItem[] | null>(null), [q, setQ] = useState("");
  useEffect(() => { if (!user || !online) { setList(null); return; } let on = true;
    ceresProjects().then((l) => { if (on) setList(l); }).catch((e) => { if (!on) return; if (e instanceof CeresError && e.status === 401) onUser(); else setAErr(e instanceof CeresError && e.message ? e.message : t("Ceres non risponde: controlla la rete e riprova")); });
    return () => { on = false; }; // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, online]);
  async function signIn(e: React.FormEvent) { e.preventDefault(); setBusy(true); setAErr("");
    try { await ceresLogin(mail, pwd); setPwd(""); onUser(); } catch (x) { setAErr(x instanceof CeresError ? x.message : t("Ceres non risponde: controlla la rete e riprova")); }
    setBusy(false); }
  async function take(x: CeresItem) { setBusy(true); setAErr(""); try { await onItem(x); } catch (e) { setAErr(e instanceof CeresError && e.message ? e.message : t("Ceres non risponde: controlla la rete e riprova")); } setBusy(false); }
  const rows = (list ?? []).filter((x) => `${x.name} ${x.client} ${x.variant}`.toLowerCase().includes(q.trim().toLowerCase()));
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  async function link() {
    setBusy(true); setErr("");
    const r = await readCeresLink(v);
    if (typeof r === "object") await onDoc(r.doc, r.code); else setErr(r === "bad" ? t("Questo non è un link di Ceres.") : t("Progetto non raggiungibile: controlla la rete o chiedi un link nuovo."));
    setBusy(false);
  }
  async function pick(f?: File) {
    if (!f) return; setBusy(true); setErr("");
    const d = readCeresFile(await f.text().catch(() => "")); if (d) await onDoc(d); else setErr(t("Questo file non contiene un disegno di Ceres."));
    setBusy(false);
  }
  return (
    <div data-ceres-sheet className="fixed inset-0 z-[1100] bg-nabu-green/50" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <SheetBox title={t("Importa da Ceres")} onClose={onClose}>
        <p className="text-justify text-[12.5px] text-sage-dark">{t("Arriva solo il disegno: campi, macchine, tubazioni, cavi, attrezzature, drenaggio e note. Prezzi e preventivo restano in Ceres.")}</p>
        {user ? (
          <div data-ceres-user className="mt-4">
            <div className="mb-1.5 flex items-center gap-2"><span className="campo-lb !mb-0 min-w-0 flex-1 truncate">{t("Progetti di Ceres")} · {user}</span>
              <button type="button" data-ceres-out className="text-[12px] font-semibold text-rust" onClick={async () => { await ceresLogout(); onUser(); }}>{t("Esci")}</button></div>
            <input data-ceres-q value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Cerca per nome o cliente")} className="campo-in" />
            <div className="mt-2 max-h-[34vh] space-y-1.5 overflow-y-auto">
              {list === null && !aErr && <p className="text-[12.5px] text-sage-dark">{online ? t("Caricamento…") : t("Serve la rete")}</p>}
              {list !== null && !rows.length && <p className="text-[12.5px] text-sage-dark">{t("Nessun progetto trovato")}</p>}
              {rows.slice(0, 60).map((x) => (
                <button key={x.vid} type="button" data-ceres-item={x.vid} disabled={busy || !online} onClick={() => take(x)} className="flex w-full items-center gap-2 rounded-xl border border-panel bg-white px-3 py-2.5 text-left disabled:opacity-55">
                  <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-semibold">{x.name}{x.variant ? ` · ${x.variant}` : ""}</span><span className="block truncate text-[11.5px] text-sage-dark">{[x.client, x.at ? new Date(x.at).toLocaleDateString(document.documentElement.lang || undefined) : ""].filter(Boolean).join(" · ")}</span></span>
                  <span className="text-[18px] text-nabu-accent">↓</span></button>))}
            </div>
          </div>
        ) : (
          <form data-ceres-login className="mt-4 space-y-2" onSubmit={signIn}>
            <span className="campo-lb">{t("Accedi a Ceres")}</span>
            <p className="text-justify text-[12px] text-sage-dark">{t("Con l'account di Mercurius scegli i progetti dall'elenco e i rilievi arrivano nel livello Commenti, senza toccare il disegno.")}</p>
            <input data-ceres-mail type="email" autoComplete="username" required value={mail} onChange={(e) => setMail(e.target.value)} placeholder="Email" className="campo-in" />
            <input data-ceres-pwd type="password" autoComplete="current-password" required value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder="Password" className="campo-in" />
            <button type="submit" data-ceres-in disabled={busy || !online} className="btn-primary w-full !py-3 text-[15px]">{!online ? t("Serve la rete") : busy ? t("Caricamento…") : t("Accedi")}</button>
          </form>
        )}
        {aErr && <div data-ceres-aerr className="mt-2 text-[13px] font-semibold text-rust">{aErr}</div>}
        <label className="mt-4 block border-t border-nabu-edge pt-4"><span className="campo-lb">{t("Link del progetto")}</span>
          <input data-ceres-link value={v} onChange={(e) => { setV(e.target.value); setErr(""); }} placeholder="https://ceres.nabugroup.it/?p=…" inputMode="url" autoCapitalize="none" autoCorrect="off" className="campo-in" /></label>
        <p className="mt-1.5 text-justify text-[12px] text-sage-dark">{t("In Ceres usa «Link cliente» e incolla qui l'indirizzo.")}</p>
        <button type="button" data-ceres-ok disabled={busy || !v.trim() || !online} className="btn-primary mt-3 w-full !py-3 text-[15px]" onClick={link}>{!online ? t("Serve la rete") : busy ? t("Caricamento…") : t("Importa e scarica la mappa")}</button>
        {err && <div data-ceres-err className="mt-2 text-[13px] font-semibold text-rust">{err}</div>}
        <div className="mt-4 border-t border-nabu-edge pt-4">
          <button type="button" data-ceres-file disabled={busy} className="btn-ghost w-full !py-2.5 text-[14px]" onClick={() => file.current?.click()}>{t("Scegli un file .ceres")}</button>
          <input ref={file} data-ceres-input type="file" className="hidden" onChange={(e) => { pick(e.target.files?.[0] ?? undefined); e.target.value = ""; }} />
        </div>
      </SheetBox>
    </div>
  );
}

// ====================================================================== importazione da Argus Total

function TotalSheet({ t, fmt, online, list, local, dl, onClose, onGet, onOpen }: {
  t: (k: string, v?: Record<string, string | number>) => string; fmt: (n: number) => string; online: boolean; list: (api.Project & { client?: string })[] | null; local: FieldProject[];
  dl: { id: number; done: number; total: number; phase: string } | null; onClose: () => void; onGet: (p: api.Project & { client?: string }) => void; onOpen: (id: number) => void;
}) {
  const [q, setQ] = useState("");
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const rows = (list ?? []).filter((p) => `${p.name} ${p.client ?? ""} ${p.crop ?? ""}`.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => b.id - a.id);
  return (
    <div data-total-sheet className="fixed inset-0 z-[1100] bg-nabu-green/50" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <SheetBox title={t("Importa da Argus Total")} onClose={onClose}>
        <p className="text-justify text-[12.5px] text-sage-dark">{t("Arrivano campi, pivot, tubazioni, invasi, dighe, canali, strade, punti e campioni, con la mappa per lavorare senza rete.")}</p>
        <input data-total-search value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Cerca un progetto")} aria-label={t("Cerca un progetto")} className="campo-in mt-3" />
        <div className="mt-3 h-[46dvh] space-y-2 overflow-y-auto pb-1">
          {!online ? <div className="text-[13px] text-sage-dark">{t("Serve la rete per vedere gli altri progetti.")}</div>
            : list == null ? <div className="text-[13px] text-sage-dark">{t("Caricamento…")}</div>
              : !rows.length ? <div className="text-[13px] text-sage-dark">{t("Nessun progetto")}</div>
                : rows.map((p) => {
                  const have = local.find((l) => l.id === p.id);
                  return (
                    <div key={p.id} data-remote-project={p.id} className="rounded-2xl bg-white shadow-widget">
                      <div className="flex items-center gap-3 p-3">
                        <button type="button" disabled={!have} onClick={() => onOpen(p.id)} className="min-w-0 flex-1 text-left">
                          <div className="truncate text-[14px] font-semibold">{p.name}</div>
                          <div className="truncate text-[12px] text-sage-dark">{[p.client, p.crop].filter(Boolean).join(" · ") || "—"}{p.settings?.origin ? <span data-from-origin className="ml-1.5 rounded-full bg-[#dcfce7] px-2 py-0.5 text-[10.5px] font-semibold text-[#166534]">{t("da Argus Origin")}</span> : null}</div>
                          {have && <div data-have className="text-[12px] font-semibold text-nabu-accent">✓ {t("Già sul telefono")}</div>}
                        </button>
                        <button type="button" data-download={p.id} className={`${have ? "btn-ghost" : "btn-primary"} shrink-0 !px-3 !py-2 text-[13px]`} disabled={!!dl || !online} onClick={() => onGet(p)}>{have ? t("Aggiorna") : t("Importa")}</button>
                      </div>
                      {dl?.id === p.id && <Progress dl={dl} fmt={fmt} />}
                    </div>);
                })}
        </div>
      </SheetBox>
    </div>
  );
}

// ====================================================================== esportazione

function ExportSheet({ t, fmt, online, ceres, toCeres, cUser, onCeres, photos, x, pend, syncing, onClose, onSync, onOrigin, flash }: {
  t: (k: string, v?: Record<string, string | number>) => string; fmt: (n: number) => string; online: boolean; ceres?: boolean; toCeres?: boolean; cUser?: string; onCeres?: () => void; photos: { uid: string; photos: string[] }[]; x: Exchange; pend: number; syncing: boolean;
  onClose: () => void; onSync: () => void; onOrigin: (x: Exchange) => void; flash: (m: string) => void;
}) {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }; window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true); }, [onClose]);
  const lands = toEvaluate(x), empty = !x.lands.length && !x.spots.length;
  const file = async (kml: boolean) => { try {
    const ph: Record<string, { name: string; blob: Blob }[]> = {};
    if (kml) for (const r of photos) { const l = []; for (const u of r.photos) { const f = await fs.photo(u); if (f?.blob) l.push({ name: `${u}.jpg`, blob: f.blob }); } if (l.length) ph[r.uid] = l; }
    const kmz = Object.keys(ph).length > 0;
    if (await deliver(x.nome, kmz ? await toKMZ(x, ph) : kml ? toKML(x) : toGeoJSON(x), kmz ? "application/vnd.google-earth.kmz" : kml ? "application/vnd.google-earth.kml+xml" : "application/geo+json")) { flash(t("File pronto")); onClose(); } } catch { flash(t("File non creato: riprova")); } };
  const box = "rounded-2xl bg-white p-3.5 shadow-widget", h = "font-brand text-[15px] font-bold", p = "mt-1 text-justify text-[12.5px] text-sage-dark";
  return (
    <div data-export-sheet className="fixed inset-0 z-[1100] bg-nabu-green/50 font-sans text-nabu-green" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <SheetBox title={t("Esporta")} onClose={onClose}>
        <div className="space-y-3">
          <div className={box}>
            <div className={h}>{ceres ? "Ceres" : "Argus Total"}</div>
            <p data-export-total className={p}>{toCeres ? <>{pend ? t("{n} da inviare", { n: fmt(pend) }) + ". " : t("Tutto inviato") + ". "}{t("I rilievi vanno nel livello Commenti del progetto in Ceres: il disegno originale non cambia.")}</> : ceres ? t("I rilievi di questo progetto restano su questo telefono: esportali in un file a fine giornata. Ceres legge i confini dal file KML.") : <>{pend ? t("{n} da inviare", { n: fmt(pend) }) + ". " : t("Tutto inviato") + ". "}{t("I rilievi arrivano da soli nel progetto di Argus Total appena c'è rete.")}</>}</p>
            {toCeres && !cUser && <button type="button" data-export-login className="btn-primary mt-2.5 w-full !py-2.5 text-[14px]" onClick={onCeres}>{t("Accedi a Ceres")}</button>}
            {pend > 0 && (!ceres || (toCeres && cUser)) && <button type="button" data-export-sync disabled={!online || syncing} className="btn-primary mt-2.5 w-full !py-2.5 text-[14px]" onClick={onSync}>{!online ? t("Serve la rete") : syncing ? t("Invio in corso…") : t("Invia ora")}</button>}
          </div>
          <div className={box}>
            <div className={h}>Argus Origin</div>
            <p className={p}>{lands.length ? t("Pendenza, acqua vicina, impluvi e siti per invasi sui terreni rilevati.") : t("Nessun terreno da valutare: serve almeno un confine.")}</p>
            <button type="button" data-export-origin disabled={!online || !lands.length} className="btn-primary mt-2.5 w-full !py-2.5 text-[14px]" onClick={() => onOrigin(x)}>{online ? t("Valuta in Argus Origin") : t("Serve la rete")}</button>
          </div>
          <div className={box}>
            <div className={h}>{t("File")}</div>
            <p className={p}>{empty ? t("Niente da esportare: traccia un confine o segna un punto.") : t("Terreni, punti e campioni, anche senza rete. Le foto entrano solo nel file KML.")}</p>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <button type="button" data-export-file="geojson" disabled={empty} className="btn-ghost !py-2.5 text-[14px]" onClick={() => file(false)}>GeoJSON</button>
              <button type="button" data-export-file="kml" disabled={empty} className="btn-ghost !py-2.5 text-[14px]" onClick={() => file(true)}>KML · Google Earth</button>
            </div>
          </div>
        </div>
      </SheetBox>
    </div>
  );
}

// ====================================================================== mappa del progetto

function ProjectMap({ p, autoTrack, recs, online, syncPill, onBack, onSaved, reload, onRefresh, onExport, flash, msg }: {
  onExport: () => void;
  p: FieldProject; autoTrack: boolean; recs: FieldRec[]; online: boolean; syncPill: React.ReactNode; onBack: () => void; onSaved: () => Promise<void>;
  reload: () => Promise<void>; onRefresh: () => void; flash: (m: string) => void; msg: string;
}) {
  const { t, fmt, lang } = useI18n();
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const canvasRef = useRef<Leaflet.Canvas | null>(null);
  const LRef = useRef<typeof Leaflet | null>(null);
  const dataRef = useRef<Leaflet.LayerGroup | null>(null);
  const meRef = useRef<{ dot: Leaflet.CircleMarker; ring: Leaflet.Circle } | null>(null);
  const trackLine = useRef<Leaflet.Polyline | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [gpsErr, setGpsErr] = useState("");
  const [follow, setFollow] = useState(false);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [ready, setReady] = useState(false), staking = sheet === "stake";
  const fixRef = useRef<Fix | null>(null);

  // punto
  const [nTitle, setNTitle] = useState(""); const [nText, setNText] = useState(""); const [nColor, setNColor] = useState(NOTE_COLORS[4]);
  const [nWhere, setNWhere] = useState<"gps" | "center">("gps");
  const [photos, setPhotos] = useState<{ uid: string; url: string }[]>([]);
  // campione
  const samples = useMemo(() => samplesOf(p), [p]);
  const [sSel, setSSel] = useState<string>("");
  const [sDepth, setSDepth] = useState("30"); const [sTex, setSTex] = useState(""); const [sMoist, setSMoist] = useState(""); const [sPh, setSPh] = useState(""); const [sNote, setSNote] = useState("");
  // confine
  const [trk, setTrk] = useState<{ pts: number[][]; paused: boolean; maxAcc: number } | null>(null);
  const trkRef = useRef(trk); trkRef.current = trk;
  const [tName, setTName] = useState("");
  const wakeRef = useRef<{ release: () => Promise<void> } | null>(null);

  // aree che contengono altri campi, o scelte come area di intervento: solo il contorno
  const zoneIds = useMemo(() => new Set<number>([...p.areas.map((a) => a.parent_area_id).filter((x): x is number => x != null), ...recs.filter((r) => r.kind === "zone").map((r) => Number(r.result?.area_id)).filter(Number.isFinite)]), [p.areas, recs]);
  const doneIds = useMemo(() => new Set([
    ...samples.filter((s) => s.field).map((s) => `${s.key}|${s.id}`),
    ...recs.filter((r) => r.kind === "sample").map((r) => `${r.data.key}|${r.data.sample_id}`)]), [samples, recs]);

  // ---- mappa: si rifà solo se cambiano le piastrelle; inquadratura, tracciato e posizione restano
  const viewRef = useRef<{ c: Leaflet.LatLng; z: number } | null>(null);
  const tk = p.tiles ? `${p.tiles.native}|${p.tiles.zmax}|${p.tiles.labels}` : "";
  useEffect(() => {
    let dead = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (dead || !el.current) return;
      LRef.current = L;
      const map = L.map(el.current, { zoomControl: false, attributionControl: true, maxZoom: 20 });
      (window as unknown as { __campoMap?: Leaflet.Map }).__campoMap = map;
      const nz = p.tiles?.native ?? 18;
      L.tileLayer(SAT, { maxZoom: 20, maxNativeZoom: Math.min(nz, p.tiles?.zmax ?? nz), crossOrigin: true, attribution: "Imagery © Esri, Maxar, Earthstar" }).addTo(map);
      if (p.tiles?.labels !== false) L.tileLayer(LABELS, { maxZoom: 20, maxNativeZoom: Math.min(nz, p.tiles?.zmax ?? nz), crossOrigin: true }).addTo(map);
      map.attributionControl.setPrefix("");
      dataRef.current = L.layerGroup().addTo(map);
      const bb = projectBbox(p, 60);
      const blank = !p.areas.length && !p.zone && !(p.settings.map_notes as unknown[] | undefined)?.length;
      if (viewRef.current) map.setView(viewRef.current.c, viewRef.current.z);
      else if (blank && p.start) map.setView([p.start.lat, p.start.lng], 17);
      else if (bb) map.fitBounds([[bb[1], bb[0]], [bb[3], bb[2]]]); else map.setView([41.9, 12.5], 6);
      map.on("dragstart", () => setFollow(false));
      map.on("moveend", () => { viewRef.current = { c: map.getCenter(), z: map.getZoom() }; });
      mapRef.current = map;
      setReady(true);
    })();
    return () => { dead = true; setReady(false); mapRef.current?.remove(); mapRef.current = null; dataRef.current = null; meRef.current = null; trackLine.current = null; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tk]);

  // torna la rete: le piastrelle mancanti si richiedono subito, senza dover spostare la mappa
  useEffect(() => { if (online && ready) mapRef.current?.eachLayer((l) => { if ("redraw" in l && "getTileSize" in l) (l as Leaflet.TileLayer).redraw(); }); }, [online, ready]);

  // ---- disegno di campi, impianti, note e campioni
  useEffect(() => {
    const L = LRef.current, g = dataRef.current;
    if (!ready || !L || !g) return;
    g.clearLayers();
    for (const a of p.areas) {
      const macro = a.kind === "macro" || zoneIds.has(a.id);
      const ll = (a.geojson?.coordinates ?? []).map((r) => r.map((c) => [c[1], c[0]] as [number, number]));
      if (!ll.length) continue;
      const pg = L.polygon(ll, macro ? { color: "#e8973d", weight: 2, fillOpacity: 0.05, dashArray: "6,5", interactive: !staking } : { interactive: !staking, color: "#46d98a", weight: 2.5, fillColor: "#038037", fillOpacity: 0.12 }).addTo(g);
      if (!macro && !staking) pg.bindTooltip(`${a.name}${a.area_ha ? ` · ${fmt(Math.round(a.area_ha * 10) / 10)} ha` : ""}`, { direction: "center", className: "campo-lbl" });
    }
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c] as string));
    const design = designOf(p, t, fmt), cv = design.length > 400 ? (canvasRef.current ??= L.canvas({ padding: 0.3 })) : undefined;   // un drenaggio ha migliaia di linee
    for (const d of design) {
      const st = { ...(cv ? { renderer: cv } : {}), interactive: !staking, color: d.color, weight: d.weight, dashArray: d.dash, fillColor: d.color, fillOpacity: d.fill ?? 0, bubblingMouseEvents: false };
      const o = d.shape === "poly" ? L.polygon(d.ll as [number, number][][], st) : d.shape === "line" ? L.polyline(d.ll as [number, number][], { ...st, fill: false })
        : L.circleMarker(d.ll[0] as [number, number], { radius: d.weight, color: "#fff", weight: d.weight > 5 ? 2 : 1.2, fillColor: d.color, fillOpacity: 1, interactive: !staking, bubblingMouseEvents: false, ...(cv ? { renderer: cv } : {}) });
      if (staking) o.addTo(g); else o.bindPopup(`<b>${esc(d.title)}</b>${d.info.length ? `<div style="margin-top:3px">${d.info.map(esc).join("<br>")}</div>` : ""}`).addTo(g);
    }
    if (staking) return;   // note, campioni e rilievi non servono e coprirebbero i picchetti
    const posed = (w: unknown) => { if (Array.isArray(w) && w.length > 1) L.polyline((w as number[][]).map((c) => [c[1], c[0]] as [number, number]), { color: "#ff7a00", weight: 4, interactive: false }).addTo(g); };   // percorso posato
    const mine = new Set(recs.filter((r) => !(r.state === "sent" && r.sentAt && r.sentAt < p.savedAt)).map((r) => r.uid));   // già disegnati qui sotto
    for (const n of (p.settings.map_notes as MapNote[] | undefined) ?? []) {
      if (n.fuid && mine.has(n.fuid)) continue;
      if (!Number.isFinite(n.lat) || !Number.isFinite(n.lng)) continue;
      if (n.ring) { L.polygon([n.ring, ...(n.holes ?? [])].map((q) => q.map((c) => [c[1], c[0]] as [number, number])), { color: n.color || "#7c3aed", weight: 2.5, dashArray: "3 6", fillOpacity: 0.1 })
        .bindTooltip(n.title || t("Confine"), { direction: "center", className: "campo-lbl" })
        .bindPopup(`<b>${esc(n.title || t("Confine"))}</b><div style="margin-top:3px">${esc(t("Commenti"))}${n.ha ? ` · ${esc(fmt(n.ha))} ha` : ""}</div>${n.note ? `<div style="white-space:pre-wrap">${esc(n.note)}</div>` : ""}`).addTo(g); continue; }
      posed(n.path);
      L.circleMarker([n.lat, n.lng], { radius: 8, color: "#fff", weight: 2, fillColor: n.color || "#dc2626", fillOpacity: 1 })
        .bindPopup(`<b>${esc(n.title || t("Punto"))}</b>${n.note ? `<div style="margin-top:3px;white-space:pre-wrap">${esc(n.note)}</div>` : ""}`).addTo(g);
    }
    for (const s of samples) {
      const done = doneIds.has(`${s.key}|${s.id}`);
      L.circleMarker([s.lat, s.lon], { radius: 9, color: done ? "#16a34a" : "#fff", weight: 2.5, fillColor: done ? "#bbf7d0" : "#facc15", fillOpacity: 1 })
        .bindTooltip(s.id, { permanent: true, direction: "right", offset: [8, 0], className: "campo-lbl" })
        .on("click", () => { setSSel(`${s.key}|${s.id}`); setSheet("sample"); }).addTo(g);
    }
    // rilievi fatti sul telefono e non ancora nel progetto scaricato
    for (const r of recs) {
      if (r.state === "sent" && r.sentAt && r.sentAt < p.savedAt) continue;
      const pend = r.state !== "sent";
      if (r.kind === "note" || r.kind === "sample") {
        const lat = Number(r.data.lat), lng = Number(r.kind === "note" ? r.data.lng : r.data.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        posed(r.data.path);
        L.circleMarker([lat, lng], { radius: 8, color: pend ? "#f0b429" : "#fff", weight: 3, dashArray: pend ? "3,3" : undefined, fillColor: r.kind === "note" ? String(r.data.color || "#2563eb") : "#bbf7d0", fillOpacity: 1 })
          .bindPopup(`<b>${esc(String(r.data.title || (r.kind === "sample" ? `${t("Campione")} ${r.data.sample_id ?? ""}` : t("Punto"))))}</b><div style="font-size:11px;color:#5b6b60">${esc(pend ? t("Sul telefono, da inviare") : t("Inviato"))}</div>`).addTo(g);
      } else if (r.kind === "zone") {
        const ring = (r.data.ring as number[][] | undefined) ?? [];
        if (pend && ring.length >= 3) L.polygon([ring, ...((r.data.holes as number[][][] | undefined) ?? [])].map((q) => q.map((c) => [c[1], c[0]] as [number, number])), { color: "#e8973d", weight: 2, fillOpacity: 0.05, dashArray: "6,5" }).addTo(g);
      } else if (r.kind === "boundary") {
        const ring = (r.data.ring as number[][] | undefined) ?? [];
        if (ring.length >= 3) L.polygon([ring, ...((r.data.holes as number[][][] | undefined) ?? [])].map((q) => q.map((c) => [c[1], c[0]] as [number, number])), { color: pend ? "#f0b429" : "#46d98a", weight: 2.5, dashArray: pend ? "6,4" : undefined, fillOpacity: 0.1 })
          .bindTooltip(String(r.data.name || t("Confine")), { direction: "center", className: "campo-lbl" }).addTo(g);
      }
    }
  }, [ready, p, recs, samples, doneIds, zoneIds, fmt, t, staking]);

  // ---- GPS
  useEffect(() => {
    if (!("geolocation" in navigator)) { setGpsErr(t("GPS non disponibile su questo dispositivo")); return; }
    const id = navigator.geolocation.watchPosition((pos) => {
      const f: Fix = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy, at: pos.timestamp, alt: pos.coords.altitude, hdg: pos.coords.heading != null && Number.isFinite(pos.coords.heading) && (pos.coords.speed ?? 0) > 0.4 ? pos.coords.heading : null };
      fixRef.current = f; setFix(f); setGpsErr("");
      const tr = trkRef.current;
      if (tr && !tr.paused && f.acc <= 25) {
        const last = tr.pts[tr.pts.length - 1];
        if (!last || distM(last as [number, number], [f.lng, f.lat]) >= Math.max(3, f.acc / 3)) setTrk({ ...tr, pts: [...tr.pts, [f.lng, f.lat]], maxAcc: Math.max(tr.maxAcc, f.acc) });
      }
    }, (e) => setGpsErr(e.code === 1 ? t("Permesso di posizione negato: attivalo nelle impostazioni del telefono") : t("Segnale GPS assente")), { enableHighAccuracy: true, maximumAge: staking ? 0 : 2000, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [t, staking]);
  useEffect(() => {
    const L = LRef.current, map = mapRef.current;
    if (!L || !map || !fix) return;
    if (!meRef.current) {
      meRef.current = { ring: L.circle([fix.lat, fix.lng], { radius: fix.acc, color: "#3b82f6", weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map),
        dot: L.circleMarker([fix.lat, fix.lng], { radius: 7, color: "#fff", weight: 3, fillColor: "#2563eb", fillOpacity: 1, interactive: false }).addTo(map) };
    } else { meRef.current.dot.setLatLng([fix.lat, fix.lng]); meRef.current.ring.setLatLng([fix.lat, fix.lng]).setRadius(fix.acc); }
    if (follow && !staking) map.panTo([fix.lat, fix.lng]);   // durante la tracciatura la posizione sta sopra il pannello
  }, [fix, follow, ready, staking]);
  useEffect(() => {
    const L = LRef.current, map = mapRef.current;
    if (!L || !map) return;
    if (!trk) { trackLine.current?.remove(); trackLine.current = null; return; }
    const ll = trk.pts.map((c) => [c[1], c[0]] as [number, number]);
    if (!trackLine.current) trackLine.current = L.polyline(ll, { color: "#f0b429", weight: 4 }).addTo(map);
    else trackLine.current.setLatLngs(ll);
  }, [trk, ready]);

  const locate = () => { const f = fixRef.current; if (f && mapRef.current) { setFollow(true); mapRef.current.setView([f.lat, f.lng], Math.max(mapRef.current.getZoom(), 17)); } else flash(gpsErr || t("In attesa del GPS…")); };

  // ---- foto
  async function addPhotos(files: FileList | null) {
    if (!files) return;
    for (const f of Array.from(files).slice(0, 8)) {
      const { blob, w, h } = await shrinkPhoto(f);
      const uid = newUid();
      await fs.savePhoto({ uid, pid: p.id, blob, mime: blob.type || "image/jpeg", w, h });
      setPhotos((x) => [...x, { uid, url: URL.createObjectURL(blob) }]);
    }
  }
  async function dropPhoto(uid: string) { await fs.dropPhoto(uid); setPhotos((x) => x.filter((y) => y.uid !== uid)); }
  const resetForms = () => { setNTitle(""); setNText(""); setPhotos([]); setSSel(""); setSTex(""); setSMoist(""); setSPh(""); setSNote(""); setSDepth("30"); };
  const closeSheet = async (keepPhotos = false) => {
    if (!keepPhotos) for (const ph of photos) await fs.dropPhoto(ph.uid);
    resetForms(); setSheet(null);
  };

  async function saveRec(kind: RecKind, data: Record<string, unknown>, ph: string[]) {
    const r: FieldRec = { uid: newUid(), pid: p.id, kind, data: { ...data, at: new Date().toISOString() }, photos: ph, created: new Date().toISOString(), state: p.src === "ceres" ? "local" : "pending" };
    await fs.saveRec(r);
    await onSaved();
  }

  // confini tracciati col telefono e non ancora nel progetto scaricato: si possono picchettare anche loro
  const stakeRings = useMemo(() => recs.filter((r) => (r.kind === "boundary" || r.kind === "zone") && !(r.state === "sent" && r.sentAt && r.sentAt < p.savedAt) && ((r.data.ring as number[][] | undefined)?.length ?? 0) > 2).map((r) => ({ name: String(r.data.name || t("Confine")), ring: r.data.ring as number[][] })), [recs, p.savedAt, t]);
  const stakeClose = useCallback(() => setSheet(null), []);
  async function saveNote() {
    const map = mapRef.current, f = fixRef.current;
    let lat: number, lng: number, acc: number | null = null;
    if (nWhere === "gps") { if (!f) { flash(t("In attesa del GPS…")); return; } lat = f.lat; lng = f.lng; acc = Math.round(f.acc); }
    else { const c = map!.getCenter(); lat = c.lat; lng = c.lng; }
    await saveRec("note", { lat, lng, acc, title: nTitle.trim() || t("Punto"), note: nText.trim(), color: nColor }, photos.map((x) => x.uid));
    resetForms(); setSheet(null); flash(t("Salvato sul telefono"));
  }

  const sCur = samples.find((s) => `${s.key}|${s.id}` === sSel) ?? null;
  async function saveSample() {
    const f = fixRef.current;
    const num = (v: string) => { const x = Number(v.replace(",", ".")); return v.trim() && Number.isFinite(x) ? x : null; };
    const ph = num(sPh);
    if (ph != null && (ph < 0 || ph > 14)) { flash(t("Il pH va da 0 a 14")); return; }
    const lat = f?.lat ?? sCur?.lat, lon = f?.lng ?? sCur?.lon;
    if (lat == null || lon == null) { flash(t("In attesa del GPS…")); return; }
    const n = recs.filter((r) => r.kind === "sample" && !r.data.key).length + 1;
    await saveRec("sample", { key: sCur?.key ?? "", sample_id: sCur?.id ?? `C${n}`, lat, lon, acc: f ? Math.round(f.acc) : null, depth_cm: num(sDepth), texture: sTex, moist: sMoist, ph, note: sNote.trim(), title: `${t("Campione")} ${sCur?.id ?? `C${n}`}` }, photos.map((x) => x.uid));
    resetForms(); setSheet(null); flash(t("Campione salvato sul telefono"));
  }

  // ---- confine col GPS
  async function startTrack() {
    setTrk({ pts: [], paused: false, maxAcc: 0 }); setSheet("track"); setFollow(true);
    try { wakeRef.current = await (navigator as unknown as { wakeLock?: { request: (k: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen") ?? null; } catch { /* */ }
  }
  const autoDone = useRef(false);
  useEffect(() => { if (autoTrack && ready && !autoDone.current) { autoDone.current = true; startTrack(); } });   // creato con «traccia il confine»
  const stopWake = () => { wakeRef.current?.release().catch(() => {}); wakeRef.current = null; };
  useEffect(() => {
    // lo schermo che si riaccende fa perdere il blocco: si richiede di nuovo
    const vis = () => { if (document.visibilityState === "visible" && trkRef.current && !wakeRef.current) startWake(); };
    const startWake = async () => { try { wakeRef.current = await (navigator as unknown as { wakeLock?: { request: (k: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen") ?? null; } catch { /* */ } };
    document.addEventListener("visibilitychange", vis);
    return () => { document.removeEventListener("visibilitychange", vis); stopWake(); };
  }, []);
  function addHere() {
    const f = fixRef.current, tr = trkRef.current; if (!tr) return;
    if (!f) { flash(t("In attesa del GPS…")); return; }
    setTrk({ ...tr, pts: [...tr.pts, [f.lng, f.lat]], maxAcc: Math.max(tr.maxAcc, f.acc) });
  }
  const toComments = canComment(p) || (p.id > 0 && p.was == null);   // progetto arrivato dall'ufficio
  async function saveTrack() {
    const tr = trkRef.current; if (!tr || tr.pts.length < 3) { flash(t("Servono almeno 3 punti")); return; }
    await saveRec("boundary", { name: tName.trim() || t("Campo rilevato"), ring: tr.pts, area_ha: +ringAreaHa(tr.pts).toFixed(4), acc: Math.round(tr.maxAcc) }, []);
    setTrk(null); setTName(""); stopWake(); setSheet(null); flash(toComments ? t("Confine salvato: andrà nel livello Commenti, il progetto originale non cambia") : t("Confine salvato sul telefono"));
  }

  const sorted = useMemo(() => {
    const me = fix ? ([fix.lng, fix.lat] as [number, number]) : null;
    return samples.map((s) => ({ s, d: me ? distM(me, [s.lon, s.lat]) : null, b: me ? bearing(me, [s.lon, s.lat]) : 0 }))
      .sort((a, b) => (doneIds.has(`${a.s.key}|${a.s.id}`) ? 1 : 0) - (doneIds.has(`${b.s.key}|${b.s.id}`) ? 1 : 0) || (a.d ?? 0) - (b.d ?? 0));
  }, [samples, fix, doneIds]);
  const m = (d: number) => (d >= 1000 ? `${fmt(+(d / 1000).toFixed(1))} km` : `${fmt(Math.round(d))} m`);
  const accTxt = fix ? `±${fmt(fix.acc < 3 ? +fix.acc.toFixed(1) : Math.round(fix.acc))} m` : t("GPS…");
  const pendHere = recs.filter((r) => r.state !== "sent").length;

  return (
    <main className="fixed inset-0 bg-nabu-green font-sans text-nabu-green">
      <div ref={el} className="absolute inset-0" data-campo-map />
      {sheet === "note" && nWhere === "center" && (
        <div className="pointer-events-none absolute left-1/2 top-1/2 z-[500] -translate-x-1/2 -translate-y-1/2">
          <svg width="44" height="44" viewBox="0 0 44 44"><circle cx="22" cy="22" r="6" fill="none" stroke="#fff" strokeWidth="3" /><path d="M22 2v12M22 30v12M2 22h12M30 22h12" stroke="#fff" strokeWidth="3" /><circle cx="22" cy="22" r="2" fill="#f0b429" /></svg>
        </div>
      )}
      {/* barra in alto */}
      <div className="absolute inset-x-0 top-0 z-[600] flex items-center gap-2 px-3" style={{ paddingTop: "max(10px, env(safe-area-inset-top))" }}>
        <button type="button" data-back onClick={onBack} className="grid h-10 w-10 place-items-center rounded-full bg-nabu-green text-nabu-cream shadow-pill" aria-label={t("Progetti")}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <div className="min-w-0 flex-1 rounded-full bg-nabu-green px-4 py-2 text-nabu-cream shadow-pill">
          <div className="truncate text-[14px] font-bold leading-tight">{p.name}</div>
          <div className="truncate text-[10px] text-nabu-sage">{p.tiles ? t("Mappa offline") : t("Mappa solo con la rete")} · {accTxt}</div>
        </div>
        {syncPill}
      </div>
      {gpsErr && <div className="absolute inset-x-3 z-[600] rounded-xl bg-rust px-3 py-2 text-[12px] font-medium text-white shadow-pill" style={{ top: "calc(64px + env(safe-area-inset-top))" }}>{gpsErr}</div>}

      {/* pulsanti laterali */}
      <div className="absolute right-3 z-[600] flex flex-col gap-2" style={{ bottom: "calc(104px + env(safe-area-inset-bottom))" }}>
        <button type="button" data-locate-me onClick={locate} className={`grid h-12 w-12 place-items-center rounded-full shadow-pill ${follow ? "bg-[#2563eb] text-white" : "bg-white text-nabu-green"}`} aria-label={t("La mia posizione")}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><circle cx="12" cy="12" r="4" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></svg>
        </button>
        <button type="button" data-open-export onClick={onExport} className="grid h-12 w-12 place-items-center rounded-full bg-white text-nabu-green shadow-pill" aria-label={t("Esporta")}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 15V3M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" /></svg>
        </button>
        <button type="button" data-open-list onClick={() => setSheet("list")} className="relative grid h-12 w-12 place-items-center rounded-full bg-white text-nabu-green shadow-pill" aria-label={t("Rilievi")}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>
          {pendHere > 0 && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-amber px-1 text-[10px] font-bold">{pendHere}</span>}
        </button>
      </div>

      {/* azioni */}
      {!sheet && (
        <div className="absolute inset-x-3 z-[600] grid grid-cols-4 gap-1 rounded-[22px] bg-nabu-green p-2 shadow-cluster" style={{ bottom: "max(12px, env(safe-area-inset-bottom))" }}>
          <Action label={t("Punto")} sub={t("nota e foto")} data="note" onClick={() => { setNWhere(fix ? "gps" : "center"); setSheet("note"); }}
            icon={<path d="M12 21s-7-6.3-7-11.5A7 7 0 0 1 19 9.5C19 14.7 12 21 12 21Z M12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" />} />
          <Action label={t("Campione")} sub={samples.length ? t("{n} previsti", { n: fmt(samples.length) }) : t("di suolo")} data="sample" onClick={() => setSheet("sample")}
            icon={<path d="M9 3h6M10 3v6.5L5 18a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-8.5V3M7.5 14h9" />} />
          <Action label={t("Confine")} sub={t("camminando col GPS")} data="track" onClick={startTrack}
            icon={<path d="M4 7l5-3 6 3 5-3v13l-5 3-6-3-5 3V7Z M9 4v13M15 7v13" />} />
          <Action label={t("Traccia")} sub={t("picchetti e posa")} data="stake" onClick={() => { setSheet("stake"); setFollow(true); }}
            icon={<path d="M6 21V4M6 4l9 3.5L6 11M3 21h6M13 21h8M17 21v-6M17 15l2.5-2.5M17 15l-2.5-2.5" />} />
        </div>
      )}

      {/* ---------- tracciatura: picchetti, guida sulla traccia, percorso posato */}
      {staking && <CampoStake p={p} map={ready ? mapRef.current : null} L={ready ? LRef.current : null} fix={fix} gpsErr={gpsErr} follow={follow} setFollow={setFollow} rings={stakeRings} flash={flash} t={t} fmt={fmt} onClose={stakeClose}
        send={p.src !== "ceres" || canComment(p) ? async (ns) => { for (const n of ns) await saveRec("note", n, []); flash(t("Aggiunti ai commenti: {n}", { n: fmt(ns.length) })); } : null} sendLabel={t("Invia nei commenti del progetto")} />}

      {/* ---------- foglio: punto */}
      {sheet === "note" && (
        <SheetBox title={t("Nuovo punto")} onClose={() => closeSheet()}>
          <Seg value={nWhere} onChange={(v) => setNWhere(v as "gps" | "center")} opts={[["gps", `${t("La mia posizione")} ${fix ? accTxt : ""}`], ["center", t("Centro della mappa")]]} />
          <input data-note-title value={nTitle} onChange={(e) => setNTitle(e.target.value)} placeholder={t("Titolo (es. pozzo, cabina, scolina)")} className="campo-in mt-3" />
          <textarea data-note-text value={nText} onChange={(e) => setNText(e.target.value)} placeholder={t("Note")} rows={3} className="campo-in mt-2" />
          <div className="mt-2 flex gap-2">{NOTE_COLORS.map((c) => <button key={c} type="button" onClick={() => setNColor(c)} className={`h-8 w-8 rounded-full border-2 ${nColor === c ? "border-nabu-green ring-2 ring-nabu-green/30" : "border-white"}`} style={{ background: c }} aria-label={c} />)}</div>
          <PhotoRow photos={photos} onAdd={addPhotos} onDrop={dropPhoto} t={t} />
          <button type="button" data-save-note className="btn-primary mt-4 w-full !py-3 text-[15px]" onClick={saveNote}>{t("Salva sul telefono")}</button>
        </SheetBox>
      )}

      {/* ---------- foglio: campione */}
      {sheet === "sample" && (
        <SheetBox title={sCur ? `${t("Campione")} ${sCur.id}` : t("Campioni di suolo")} onClose={() => closeSheet()}
          back={sSel ? () => setSSel("") : undefined}>
          {!sSel ? (
            <>
              {!samples.length && <p className="text-justify text-[13px] text-sage-dark">{t("Il progetto non ha punti di campionamento previsti: puoi registrare un campione dove ti trovi.")}</p>}
              <div className="max-h-[42vh] space-y-1.5 overflow-y-auto">
                {sorted.map(({ s, d, b }) => {
                  const done = doneIds.has(`${s.key}|${s.id}`);
                  return (
                    <button key={`${s.key}|${s.id}`} type="button" data-sample={s.id} onClick={() => { setSSel(`${s.key}|${s.id}`); mapRef.current?.setView([s.lat, s.lon], Math.max(mapRef.current.getZoom(), 17)); setFollow(false); }}
                      className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left ${done ? "border-panel bg-panel/60" : "border-nabu-edge bg-white"}`}>
                      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-[11px] font-bold ${done ? "bg-[#bbf7d0] text-[#166534]" : "bg-[#facc15] text-nabu-green"}`}>{done ? "✓" : s.zone}</span>
                      <div className="min-w-0 flex-1"><div className="text-[14px] font-semibold">{s.id}</div><div className="text-[11px] text-sage-dark">{t("Zona")} {s.zone}{done ? ` · ${t("rilevato")}` : ""}</div></div>
                      {d != null && <div className="flex items-center gap-1 text-[13px] font-semibold"><svg width="16" height="16" viewBox="0 0 24 24" style={{ transform: `rotate(${b}deg)` }}><path d="M12 3l6 16-6-4-6 4 6-16Z" fill="#3f8e4e" /></svg>{m(d)}</div>}
                    </button>
                  );
                })}
              </div>
              <button type="button" data-sample-free className="btn-ghost mt-3 w-full" onClick={() => setSSel("__free")}>{t("Campione non previsto, qui dove sono")}</button>
            </>
          ) : (
            <>
              {sCur && fix && <div className="mb-2 rounded-xl bg-panel px-3 py-2 text-[12px]">{t("Sei a {d} dal punto previsto", { d: m(distM([fix.lng, fix.lat], [sCur.lon, sCur.lat])) })} · {accTxt}</div>}
              <p className="mb-2 text-justify text-[12px] text-sage-dark">{t("campione composto: 10–15 carotaggi 0–30 cm entro 15 m dal punto")}</p>
              <label className="campo-lb">{t("Profondità (cm)")}</label>
              <input data-sample-depth value={sDepth} inputMode="numeric" onChange={(e) => setSDepth(e.target.value.replace(/[^\d]/g, "").slice(0, 3))} className="campo-in" />
              <label className="campo-lb mt-3">{t("Tessitura al tatto")}</label>
              <Chips value={sTex} opts={TEXTURES} onChange={setSTex} t={t} />
              <label className="campo-lb mt-3">{t("Umidità")}</label>
              <Chips value={sMoist} opts={MOIST} onChange={setSMoist} t={t} />
              <label className="campo-lb mt-3">{t("pH misurato in campo (facoltativo)")}</label>
              <input data-sample-ph value={sPh} inputMode="decimal" onChange={(e) => setSPh(e.target.value.replace(/[^\d.,]/g, "").slice(0, 4))} className="campo-in" placeholder="6,5" />
              <textarea value={sNote} onChange={(e) => setSNote(e.target.value)} placeholder={t("Note (colore, sassi, ristagni, radici…)")} rows={2} className="campo-in mt-3" />
              <PhotoRow photos={photos} onAdd={addPhotos} onDrop={dropPhoto} t={t} />
              <button type="button" data-save-sample className="btn-primary mt-4 w-full !py-3 text-[15px]" onClick={saveSample}>{t("Salva sul telefono")}</button>
            </>
          )}
        </SheetBox>
      )}

      {/* ---------- foglio: confine */}
      {sheet === "track" && trk && (
        <SheetBox title={t("Confine col GPS")} onClose={() => { if (trk.pts.length && !window.confirm(t("Scartare il confine tracciato?"))) return; setTrk(null); stopWake(); setSheet(null); }}>
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat k={t("Punti")} v={fmt(trk.pts.length)} />
            <Stat k={t("Percorso")} v={m(pathLenM(trk.pts))} />
            <Stat k={t("Area")} v={`${fmt(+ringAreaHa(trk.pts).toFixed(2))} ha`} />
          </div>
          <div className={`mt-2 rounded-xl px-3 py-2 text-[12px] ${fix && fix.acc <= 10 ? "bg-[#dcfce7]" : fix && fix.acc <= 25 ? "bg-amber/20" : "bg-rust/15"}`}>
            {trk.paused ? t("In pausa: non registra.") : fix && fix.acc <= 25 ? t("Registra mentre cammini lungo il bordo. Precisione {a}.", { a: accTxt }) : t("Segnale GPS debole ({a}): aspetta all'aperto prima di camminare.", { a: accTxt })}
            {" "}{t("Tieni l'app aperta con lo schermo acceso.")}
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            <button type="button" className="btn-ghost !px-2" onClick={() => setTrk({ ...trk, paused: !trk.paused })}>{trk.paused ? t("Riprendi") : t("Pausa")}</button>
            <button type="button" data-track-add className="btn-ghost !px-2" onClick={addHere}>{t("Punto qui")}</button>
            <button type="button" className="btn-ghost !px-2" disabled={!trk.pts.length} onClick={() => setTrk({ ...trk, pts: trk.pts.slice(0, -1) })}>{t("Annulla ultimo")}</button>
          </div>
          <input value={tName} onChange={(e) => setTName(e.target.value)} placeholder={t("Nome del campo")} className="campo-in mt-3" data-track-name />
          <button type="button" data-save-track className="btn-primary mt-3 w-full !py-3 text-[15px]" disabled={trk.pts.length < 3} onClick={saveTrack}>{t("Chiudi il confine e salva")}</button>
        </SheetBox>
      )}

      {/* ---------- foglio: rilievi */}
      {sheet === "list" && (
        <SheetBox title={t("Rilievi del progetto")} onClose={() => setSheet(null)}>
          {!recs.length && <p className="text-[13px] text-sage-dark">{t("Ancora nessun rilievo fatto con il telefono.")}</p>}
          <div className="max-h-[48vh] space-y-1.5 overflow-y-auto">
            {[...recs].sort((a, b) => b.created.localeCompare(a.created)).map((r) => (
              <div key={r.uid} data-rec={r.state} className="flex items-center gap-3 rounded-xl border border-panel bg-white px-3 py-2">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-panel text-[15px]">{r.kind === "note" ? "📍" : r.kind === "sample" ? "🧪" : r.kind === "zone" ? "🔶" : "🗺️"}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-semibold">{String(r.data.title || r.data.name || (r.kind === "boundary" ? t("Confine") : t("Punto")))}</div>
                  <div className="truncate text-[11px] text-sage-dark">{fmtTime(r.created, lang)}{r.photos.length ? ` · ${t("{n} foto", { n: fmt(r.photos.length) })}` : ""}{r.kind === "boundary" && r.data.area_ha ? ` · ${fmt(Number(r.data.area_ha))} ha` : ""}</div>
                  {r.state === "error" && <div className="text-[11px] font-medium text-rust">{t("Non accettato")}: {r.err}</div>}
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${r.state === "sent" ? "bg-[#dcfce7] text-[#166534]" : r.state === "error" ? "bg-rust/15 text-rust" : "bg-amber/30"}`}>{r.state === "local" ? (canComment(p) ? t("Da inviare") : t("Sul telefono")) : r.state === "sent" ? t("Inviato") : r.state === "error" ? t("Errore") : t("Da inviare")}</span>
                {r.state !== "sent" && (
                  <button type="button" className="text-[18px] text-sage" aria-label={t("Elimina")} onClick={async () => {
                    if (!window.confirm(t("Eliminare questo rilievo dal telefono? Non è ancora stato inviato."))) return;
                    for (const ph of r.photos) await fs.dropPhoto(ph);
                    await fs.dropRec(r.uid); await reload();
                  }}>×</button>
                )}
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <button type="button" className="btn-ghost flex-1" disabled={!online || p.id < 0} hidden={p.src === "ceres"} onClick={onRefresh}>{t("Aggiorna dal server")}</button>
          </div>
        </SheetBox>
      )}
      {msg && <Toast msg={msg} top={staking} />}
    </main>
  );
}

function Action({ label, sub, icon, onClick, data }: { label: string; sub: string; icon: React.ReactNode; onClick: () => void; data: string }) {
  return (
    <button type="button" data-action={data} onClick={onClick} className="flex flex-col items-center gap-0.5 rounded-2xl px-1 py-2 text-nabu-cream active:bg-nabu-greenDark">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#46d98a" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">{icon}</svg>
      <span className="text-[13px] font-bold leading-tight">{label}</span>
      <span className="text-[10px] leading-tight text-nabu-sage">{sub}</span>
    </button>
  );
}
function SheetBox({ title, children, onClose, back }: { title: string; children: React.ReactNode; onClose: () => void; back?: () => void }) {
  return (
    <div data-sheet className="absolute inset-x-0 bottom-0 z-[700] max-h-[82dvh] overflow-y-auto rounded-t-[26px] bg-nabu-panel px-4 pt-2 shadow-cluster" style={{ paddingBottom: "max(16px, env(safe-area-inset-bottom))" }}>
      <div className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-nabu-edge" />
      <div className="mb-3 flex items-center gap-2">
        {back && <button type="button" onClick={back} className="grid h-8 w-8 place-items-center rounded-full bg-panel" aria-label="←"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M15 18l-6-6 6-6" /></svg></button>}
        <div className="flex-1 font-brand text-[17px] font-extrabold">{title}</div>
        <button type="button" data-sheet-close onClick={onClose} className="grid h-8 w-8 place-items-center rounded-full bg-panel text-[18px]" aria-label="×">×</button>
      </div>
      {children}
    </div>
  );
}
function Seg({ value, onChange, opts }: { value: string; onChange: (v: string) => void; opts: [string, string][] }) {
  return (
    <div className="grid grid-cols-2 gap-1 rounded-xl bg-panel p-1">
      {opts.map(([k, l]) => <button key={k} type="button" onClick={() => onChange(k)} className={`rounded-lg px-2 py-2 text-[12px] font-semibold ${value === k ? "bg-nabu-green text-nabu-cream" : "text-sage-dark"}`}>{l}</button>)}
    </div>
  );
}
function Chips({ value, opts, onChange, t }: { value: string; opts: string[]; onChange: (v: string) => void; t: (s: string) => string }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {opts.map((o) => <button key={o} type="button" data-chip={o} onClick={() => onChange(value === o ? "" : o)} className={`rounded-full border px-3 py-1.5 text-[13px] font-medium ${value === o ? "border-nabu-green bg-nabu-green text-nabu-cream" : "border-nabu-edge bg-white"}`}>{t(o)}</button>)}
    </div>
  );
}
function Stat({ k, v }: { k: string; v: string }) {
  return <div className="rounded-xl bg-white px-2 py-2 shadow-widget"><div className="text-[10px] font-bold uppercase tracking-[0.08em] text-sage-dark">{k}</div><div data-stat={k} className="text-[16px] font-extrabold">{v}</div></div>;
}
function PhotoRow({ photos, onAdd, onDrop, t }: { photos: { uid: string; url: string }[]; onAdd: (f: FileList | null) => void; onDrop: (uid: string) => void; t: (s: string) => string }) {
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {photos.map((ph) => (
        <div key={ph.uid} className="relative h-16 w-16 overflow-hidden rounded-xl">
          <img src={ph.url} alt="" className="h-full w-full object-cover" />
          <button type="button" onClick={() => onDrop(ph.uid)} className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-black/60 text-[12px] text-white" aria-label="×">×</button>
        </div>
      ))}
      <label className="grid h-16 w-16 cursor-pointer place-items-center rounded-xl border-2 border-dashed border-nabu-edge bg-white text-center text-[10px] font-semibold leading-tight text-sage-dark">
        <input data-photo-input type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => { onAdd(e.target.files); e.target.value = ""; }} />
        <span><svg className="mx-auto mb-0.5" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 8h3l2-3h6l2 3h3v11H4V8Z" /><circle cx="12" cy="13" r="3.5" /></svg>{t("Foto")}</span>
      </label>
    </div>
  );
}

// Accesso dentro l'app da campo: resta nell'app installata (una pagina fuori da /campo si aprirebbe in una
// finestra del browser e, dopo l'accesso, porterebbe al programma completo)
function CampoLogin({ t }: { t: (k: string, v?: Record<string, string | number>) => string }) {
  const [email, setEmail] = useState(""), [pw, setPw] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  async function go(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr("");
    try { const r = await api.authLogin(email.trim(), pw); api.setToken(r.access_token); location.reload(); }
    catch (x) { setErr(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={go} className="mt-3 space-y-2" data-campo-login>
      <input type="email" required autoComplete="username" className="field-input w-full" placeholder={t("Email")} value={email} onChange={(e) => setEmail(e.target.value)} />
      <input type="password" required autoComplete="current-password" className="field-input w-full" placeholder={t("Password")} value={pw} onChange={(e) => setPw(e.target.value)} />
      {err && <div className="text-[12px] text-danger">{err}</div>}
      <button type="submit" className="btn-primary w-full" disabled={busy}>{busy ? t("Accesso…") : t("Accedi")}</button>
    </form>);
}
