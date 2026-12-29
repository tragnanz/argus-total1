"use client";
// Pagina pubblica di SOLA LETTURA di un progetto Argus Total.
// Il cliente vede mappa + informazioni; nessun controllo di modifica.
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import type { MapHandle } from "@/components/MapCanvas";
import * as api from "@/lib/api";
import { useI18n, LANGS, type Lang, translateError } from "@/lib/i18n";

const MapCanvas = dynamic(() => import("@/components/MapCanvas"), { ssr: false });
const ReportReader = dynamic(() => import("@/components/ReportReader"), { ssr: false });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Area = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Layer = any;

export default function ViewPage({ params }: { params: { token: string } }) {
  const { t, lang, setLang, fmt } = useI18n();
  const mapApi = useRef<MapHandle | null>(null);
  const [data, setData] = useState<api.ShareData | null>(null);
  const [err, setErr] = useState("");
  // link protetto da password: si chiede una volta, la chiave resta per la sessione del browser
  const [locked, setLocked] = useState(false);
  const [pw, setPw] = useState("");
  const [pwErr, setPwErr] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [reload, setReload] = useState(0);
  async function unlock() {
    if (!pw.trim()) return;
    setPwBusy(true); setPwErr("");
    try { await api.unlockShare(params.token, pw.trim()); setPw(""); setLocked(false); setReload((x) => x + 1); }
    catch (e) { setPwErr(e instanceof api.ApiError && e.status === 403 ? t("Password errata") : translateError(t, e instanceof Error ? e.message : String(e))); }
    finally { setPwBusy(false); }
  }
  const [infoOpen, setInfoOpen] = useState(true);   // pannello informazioni richiudibile
  // Telefono: i due pannelli non stanno affiancati; vanno in un menu a scomparsa con due schede
  const [mobile, setMobile] = useState(false);
  const [menu, setMenu] = useState(false);
  const [mTab, setMTab] = useState<"info" | "comm">("info");
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const on = () => setMobile(mq.matches); on();
    mq.addEventListener("change", on); return () => mq.removeEventListener("change", on);
  }, []);
  // relazione tecnica allegata al link: si apre dal pulsante o con #relazione nell'indirizzo
  const [repOpen, setRepOpen] = useState(false);
  useEffect(() => { if (data?.report && typeof window !== "undefined" && /relazione|report/i.test(window.location.hash)) setRepOpen(true); }, [data]);
  // ---- Commenti del cliente su questo link ----
  const [comments, setComments] = useState<api.ShareComment[]>([]);
  const [cOpen, setCOpen] = useState(true);
  const [cAuthor, setCAuthor] = useState(() => { try { return window.localStorage.getItem("argus.commentAuthor") ?? ""; } catch { return ""; } });
  const [cBody, setCBody] = useState("");
  const [cPoint, setCPoint] = useState<{ lat: number; lng: number } | null>(null);
  const [cRef, setCRef] = useState<{ layer: string; title: string } | null>(null);   // oggetto della mappa commentato
  const [picking, setPicking] = useState(false);
  const [cBusy, setCBusy] = useState(false);
  const [cMsg, setCMsg] = useState("");
  const loadComments = () => api.listLinkComments(params.token).then(setComments).catch(() => { /* link non valido: già segnalato */ });
  useEffect(() => { if (data) loadComments(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [params.token, data]);
  // segnaposto dei commenti (+ quello in preparazione) sulla mappa
  useEffect(() => {
    const pins = comments.map((c, i) => ({ c, n: i + 1 })).filter((x) => x.c.lat != null && x.c.lng != null)
      .map((x) => ({ lat: x.c.lat as number, lng: x.c.lng as number, n: x.n, text: x.c.body, done: x.c.resolved }));
    if (cPoint) pins.push({ lat: cPoint.lat, lng: cPoint.lng, n: comments.length + 1, text: cBody || "…", done: false });
    // la mappa si carica in modo asincrono: riprova finché è pronta
    let tries = 0;
    const iv = setInterval(() => {
      const m = mapApi.current;
      if (m || ++tries > 50) { clearInterval(iv); m?.setCommentPins?.(pins); }
    }, 100);
    return () => clearInterval(iv);
  }, [comments, cPoint, cBody, data]);
  // Esc annulla la scelta del punto
  useEffect(() => {
    if (!picking) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { mapApi.current?.pickPoint(null); setPicking(false); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [picking]);
  function startPick() {
    setPicking(true); setMenu(false);
    mapApi.current?.pickPoint((lat, lng) => { setCPoint({ lat, lng }); setPicking(false); setMenu(true); setMTab("comm"); });
  }
  async function sendComment() {
    const body = cBody.trim(); if (!body) return;
    setCBusy(true); setCMsg("");
    try {
      try { window.localStorage.setItem("argus.commentAuthor", cAuthor.trim()); } catch { /* */ }
      await api.addLinkComment(params.token, { author: cAuthor.trim(), body, lat: cPoint?.lat ?? null, lng: cPoint?.lng ?? null, ref: cRef ? `${cRef.layer}|${cRef.title}` : null });
      setCBody(""); setCPoint(null); setCRef(null); setCMsg(t("Commento inviato ✓"));
      await loadComments();
    } catch (e) { setCMsg(translateError(t, e instanceof Error ? e.message : String(e))); } finally { setCBusy(false); }
  }
  const fmtWhen = (iso: string | null) => {
    if (!iso) return "";
    const d = new Date(iso.endsWith("Z") || iso.includes("+") ? iso : iso + "Z");
    return d.toLocaleString(lang, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  };

  const fmtHa = (n?: number | null) => (n == null ? "?" : `${fmt(Math.round(n))} ha`);
  // mappa informativa (oggetti con la loro scheda) e livelli accesi
  const [pack, setPack] = useState<api.ShareMapPack | null>(null);
  const [vis, setVis] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (!data?.files?.some((f) => f.kind === "map")) return;
    api.fetchShareMap(params.token).then((p) => { if (!p) return; setPack(p); setVis(Object.fromEntries(p.layers.map((l) => [l.id, l.on !== false]))); }).catch(() => { /* */ });
  }, [data, params.token]);
  // «Commenta questo oggetto» dalla scheda: il commento si lega all'oggetto e al suo punto
  const onObjComment = (o: { layer: string; title: string; lat: number; lng: number }) => {
    setCRef({ layer: o.layer, title: o.title }); setCPoint({ lat: o.lat, lng: o.lng }); setCMsg("");
    if (mobile) { setMenu(true); setMTab("comm"); } else setCOpen(true);
    setTimeout(() => (document.querySelector("[data-comment-body]") as HTMLTextAreaElement | null)?.focus(), 60);
  };
  const layerLabel = (id: string) => t(pack?.layers.find((l) => l.id === id)?.label ?? ({ campi: "Campi", pivot: "Pivot", tubazioni: "Tubazioni", acqua: "Acqua e pompaggio", impianti: "Altri impianti", suolo: "Suolo per zone" } as Record<string, string>)[id] ?? id);
  const refLabel = (ref?: string | null) => { if (!ref) return ""; const [l, ...rest] = ref.split("|"); return `${layerLabel(l)} · ${rest.join("|")}`; };
  useEffect(() => {
    let tries = 0;
    const iv = setInterval(() => { const m = mapApi.current; if (m?.getMap() || ++tries > 80) { clearInterval(iv); m?.enableNav?.(); m?.addLayerSwitch?.(); } }, 100);
    return () => clearInterval(iv);
  }, []);
  useEffect(() => {
    if (!pack) return;
    let tries = 0;
    const iv = setInterval(() => { const m = mapApi.current; if (m || ++tries > 50) { clearInterval(iv); m?.setInfoLayer?.(pack, vis, t, onObjComment); } }, 100);
    return () => clearInterval(iv);
  }, [pack, vis, lang, mobile]);   // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Stampa della mappa (A3 orizzontale) con i livelli accesi, legenda, scala, nord e cartiglio ----
  const [printing, setPrinting] = useState(false);
  async function printMap() {
    const m = mapApi.current?.getMap(); if (!m || printing) return;
    const c0 = m.getCenter(), z0 = m.getZoom(), b0 = m.getBounds();
    setPrinting(true); setMenu(false); m.closePopup();
    document.body.classList.add("print-map");
    await new Promise((r) => setTimeout(r, 60));
    m.invalidateSize(); m.fitBounds(b0, { animate: false });
    const L = (await import("leaflet")).default;
    const sc = L.control.scale({ imperial: false, position: "bottomleft", maxWidth: 220 }).addTo(m);
    await new Promise((r) => setTimeout(r, 1800));        // piastrelle del satellite alla nuova misura
    let done = false;
    const restore = () => {
      if (done) return; done = true; window.removeEventListener("afterprint", restore);
      sc.remove(); document.body.classList.remove("print-map"); setPrinting(false);
      setTimeout(() => { m.invalidateSize(); m.setView(c0, z0, { animate: false }); }, 60);
    };
    window.addEventListener("afterprint", restore);
    window.print();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (!(window as any).__argusKeepPrint) setTimeout(restore, 400);
  }
  const legend = (() => {
    if (!pack) return [] as [string, string][];
    const out: [string, string][] = [];
    for (const l of pack.layers) {
      if (!vis[l.id]) continue;
      const f = pack.features.find((x) => x.properties.layer === l.id && x.properties.color);
      const ov = pack.overlays.find((o) => o.layer === l.id);
      if (ov?.legend?.length && l.id === "carta_suolo") ov.legend.forEach(([c, k]) => out.push([c, `${t(l.label)}: ${t(k === "scarso" ? "insufficiente" : k)}`]));
      else out.push([f?.properties.color ?? "#1f2d24", t(l.label)]);
    }
    return out;
  })();
  const DOCS: { kind: string; label: string; icon: string }[] = [
    { kind: "tavole", label: t("Tavole di progetto"), icon: "📐" }, { kind: "elementi", label: t("Tavole degli elementi"), icon: "🔧" },
    { kind: "schede", label: t("Schede tecniche"), icon: "📋" }, { kind: "computo", label: t("Computo metrico"), icon: "🧮" },
    { kind: "kmz", label: t("Progetto per Google Earth (KMZ)"), icon: "🌍" }];
  // lingua del PDF della relazione (separata da quella della pagina): all'inizio quella della pagina, se c'è
  const [repPdfL, setRepPdfL] = useState<string>("");
  const repLangs = data?.report?.langs ?? [];
  const repPdf = repPdfL && repLangs.includes(repPdfL) ? repPdfL : repLangs.includes(lang) ? lang : (data?.report?.default_lang ?? "it");
  const fmtSize = (b: number) => (b > 1e6 ? `${fmt(b / 1e6, { maximumFractionDigits: 1 })} MB` : `${fmt(Math.max(1, Math.round(b / 1e3)))} kB`);

  useEffect(() => {
    api.fetchShare(params.token)
      .then((d) => { setData(d); setErr(""); })
      .catch((e) => {
        if (e instanceof api.ApiError && e.status === 401) { setLocked(true); return; }
        if (e instanceof api.ApiError && e.status === 410) { setErr(t("Questo link è scaduto: chiedi un nuovo link a chi ti ha inviato il progetto.")); return; }
        setErr(translateError(t, e instanceof Error ? e.message : String(e)));
      });
  }, [params.token, reload]);   // eslint-disable-line react-hooks/exhaustive-deps

  // Disegna tutto sulla mappa appena i dati e la mappa sono pronti.
  useEffect(() => {
    if (!data) return;
    let done = false;
    const iv = setInterval(() => {
      const m = mapApi.current;
      if (!m || done) return;
      done = true;
      clearInterval(iv);
      try {
        const areas: Area[] = data.areas || [];
        const layers0: Layer[] = data.layers || [];
        const styleLayer = layers0.filter((x) => x.kind === "styles").map((x) => x.data).pop();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const cfg: any = data.config || {};
        const styleFor = (areaId: number) => styleLayer?.byArea?.[areaId];
        const levelFor = (areaId: number) => styleLayer?.levels?.[areaId] ?? "area";
        // La visibilità del LINK (config) ha la precedenza; senza config, quella salvata del progetto.
        const hiddenField = (areaId: number) => cfg.hiddenFields ? !!cfg.hiddenFields[areaId] : !!styleLayer?.hiddenFields?.[areaId];
        const hiddenPivot = (areaId: number) => cfg.hiddenPivots ? !!cfg.hiddenPivots[areaId] : !!styleLayer?.hiddenPivots?.[areaId];
        const hiddenPipe = (areaId: number) => cfg.hiddenPipes ? !!cfg.hiddenPipes[areaId] : !!styleLayer?.hiddenPipes?.[areaId];
        // Rispetta la visibilità impostata: i livelli nascosti NON compaiono nel link.
        const polys = areas.filter((a) => a.kind !== "macro" && !hiddenField(a.id));
        m.setFields(polys.map((a) => ({ id: a.id, name: a.name, geom: a.geojson, style: styleFor(a.id), level: levelFor(a.id) })), null, []);
        if (cfg.source && cfg.source.src) m.setSourceScheme(cfg.source);
        const macros = areas.filter((a) => a.kind === "macro");
        if (macros.length) m.showMacroareas(macros.map((a) => ({ geom: a.geojson, label: a.name })));

        // I pivot con le misure (raggio · ha) su ogni cerchio.
        const layers: Layer[] = data.layers || [];
        const pv = layers.filter((x) => x.kind === "pivots").map((x) => x.data).pop();
        if (pv?.geojson) {
          // Pivot (con le misure) + tubazioni di adduzione, ognuno secondo la
          // propria visibilità: ciò che è nascosto non compare nel link.
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const feats = (pv.geojson.features || []).filter((f: any) => {
            const k = f?.properties?.kind;
            if (k === "pivot") return !hiddenPivot(f?.properties?.field);
            if (k === "pipe") return !hiddenPipe(f?.properties?.field);
            return false;
          });
          m.showLayouts([{ id: 1, fc: { type: "FeatureCollection", features: feats } }], { measures: true });
        }

        // Rilievo: canali, corsi d'acqua/invasi e strade. Vengono salvati come
        // layer di progetto ("canals" / "waters" / "roads") e finora il link
        // pubblico li ignorava: il cliente vedeva i pivot senza l'adduzione.
        // Ogni oggetto porta il proprio flag «hidden»: va rispettato.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const itemsOf = (kind: string): any[] =>
          layers.filter((x) => x.kind === kind).flatMap((x) => x.data?.items ?? []);

        const cans = itemsOf("canals").filter((c) => !c.hidden && c?.geojson?.coordinates?.length);
        if (cans.length) {
          m.showCanals(
            cans.map((c) => {
              const cs: number[][] = c.geojson.coordinates;
              // I canali tracciati a mano possono non avere presa/sbocco:
              // ripiego sui capi del tracciato invece di far fallire il disegno.
              return { coords: cs, start: c.start ?? cs[0], end: c.end ?? cs[cs.length - 1], width_m: 6 };
            }),
            t("Presa"), t("Sbocco"),
          );
        }

        const wats = itemsOf("waters").filter((w) => !w.hidden && w?.geojson);
        if (wats.length) m.showWater(wats.map((w) => ({ geom: w.geojson, kind: w.kind })));

        const rds = itemsOf("roads").filter((r) => !r.hidden && r?.coords?.length);
        if (rds.length) m.showRoads?.(rds.map((r) => ({ coords: r.coords, width_m: r.width_m })));
      } catch { /* un livello malformato non deve far sparire tutti gli altri */ }
      try { setTimeout(() => m.fitAll(), 250); } catch { /* */ }
    }, 120);
    return () => clearInterval(iv);
  }, [data]);

  // Riepilogo per il pannello informazioni (esclude i livelli nascosti).
  const areas: Area[] = data?.areas || [];
  const layers: Layer[] = data?.layers || [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const styleData: any = layers.filter((l) => l.kind === "styles").map((l) => l.data).pop();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cfg: any = data?.config || {};
  const isHiddenField = (id: number) => (cfg.hiddenFields ? !!cfg.hiddenFields[id] : !!styleData?.hiddenFields?.[id]);
  const roots = areas.filter((a) => a.parent_area_id == null && a.kind !== "macro" && !isHiddenField(a.id));
  const childrenOf = (id: number) => areas.filter((a) => a.parent_area_id === id && a.kind !== "macro" && !isHiddenField(a.id));
  const totalHa = roots.reduce((s, a) => s + (a.area_ha || 0), 0);
  const pv = layers.filter((l) => l.kind === "pivots").map((l) => l.data).pop();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const nPivots = pv?.geojson?.features?.filter((f: any) => f?.properties?.kind === "pivot").length || 0;
  const netHa = pv?.meta?.net_ha as number | undefined;

  const stat = (label: string, value: string | number) => (
    <div className="bg-panel rounded-lg px-3 py-2">
      <div className="text-[11px] text-sage-dark">{label}</div>
      <div className="text-sm font-semibold text-brand-darker tabular-nums">{value}</div>
    </div>
  );

  const infoBody = (
            <div className="overflow-auto scroll-soft p-4 space-y-3">
              {err && <p className="text-sm text-danger">{err}</p>}
              {!data && !err && <p className="text-sm text-sage-dark">…</p>}
              {data && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    {stat(t("Campi"), roots.length)}
                    {stat(t("Superficie totale"), fmtHa(totalHa))}
                    {stat(t("Pivot"), nPivots)}
                    {stat(t("Area irrigata"), netHa != null ? fmtHa(netHa) : "—")}
                  </div>

                  {(data.report || (data.files ?? []).some((f) => f.kind !== "map")) && (
                    <div data-view-docs>
                      <div className="text-xs font-semibold text-brand-darker mb-1">{t("Documenti di progetto")}</div>
                      <ul className="space-y-1">
                        {data.report && (
                          <li className="text-sm bg-panel rounded-lg px-2 py-1.5 flex items-center gap-2" data-view-doc="relazione">
                            <span className="flex-1 min-w-0 truncate">📄 {t("Relazione tecnica")}</span>
                            <button className="text-brand-mid text-[12px] shrink-0" onClick={() => setRepOpen(true)}>{t("Leggi")}</button>
                            <select className="text-[11px] bg-white border border-black/10 rounded px-1 py-0.5 max-w-[6.5rem] shrink-0" value={repPdf} onChange={(e) => setRepPdfL(e.target.value)}
                              aria-label={t("Lingua del PDF")} title={t("Lingua del PDF")} data-view-pdf-lang>
                              {repLangs.map((c) => <option key={c} value={c}>{LANGS.find((l) => l.code === c)?.label ?? c}</option>)}
                            </select>
                            <a className="text-brand-mid text-[12px] shrink-0" href={api.shareReportPdfUrl(params.token, repPdf)} target="_blank" rel="noreferrer" data-view-pdf>PDF</a>
                          </li>)}
                        {DOCS.map((d) => { const f = data.files?.find((x) => x.kind === d.kind); if (!f) return null; const pdf = f.mime === "application/pdf"; return (
                          <li key={d.kind} className="text-sm bg-panel rounded-lg px-2 py-1.5 flex items-center gap-2" data-view-doc={d.kind}>
                            <span className="flex-1 min-w-0 truncate">{d.icon} {d.label} <span className="text-[11px] text-sage-dark">· {f.pages ? `${f.pages} ${t("pag.")} · ` : ""}{fmtSize(f.size)}</span></span>
                            {pdf && <a className="text-brand-mid text-[12px] shrink-0" href={api.shareFileUrl(params.token, d.kind)} target="_blank" rel="noreferrer" title={t("Apri nel browser per leggere o stampare")}>{t("Apri")}</a>}
                            <a className="text-brand-mid text-[12px] shrink-0" href={api.shareFileUrl(params.token, d.kind, true)}>{t("Scarica")}</a>
                          </li>); })}
                      </ul>
                      <p className="text-[10px] text-sage-dark mt-1">{t("I PDF si aprono nel browser: da lì si possono stampare.")}{data.report?.revision ? ` · ${data.report.revision}` : ""}</p>
                    </div>
                  )}

                  {pack && pack.layers.length > 0 && (
                    <div data-view-layers>
                      <div className="text-xs font-semibold text-brand-darker mb-1">{t("Sulla mappa")}</div>
                      <div className="grid grid-cols-2 gap-x-2 gap-y-1">
                        {pack.layers.map((l) => (
                          <label key={l.id} className="flex items-center gap-1.5 text-[12px] text-brand-darker" data-view-layer={l.id}>
                            <input type="checkbox" checked={!!vis[l.id]} onChange={(e) => setVis((v) => ({ ...v, [l.id]: e.target.checked }))} />{t(l.label)}
                          </label>))}
                      </div>
                      <p className="text-[10px] text-sage-dark mt-1">{t("Clicca un oggetto sulla mappa per la sua scheda.")}</p>
                    </div>
                  )}
                  <button className="btn-ghost w-full text-[12px]" onClick={printMap} disabled={printing} data-print-map>🖨 {printing ? t("Preparo la stampa…") : t("Stampa la mappa (A3)")}</button>
                  {data.expires_at && <p className="text-[10px] text-sage-dark">{t("Link valido fino al {d}", { d: new Date(data.expires_at.endsWith("Z") ? data.expires_at : data.expires_at + "Z").toLocaleDateString(lang, { day: "2-digit", month: "long", year: "numeric" }) })}</p>}

                  <div>
                    <div className="text-xs font-semibold text-brand-darker mb-1">{t("Campi")}</div>
                    <ul className="space-y-1">
                      {roots.map((a) => (
                        <li key={a.id} className="text-sm bg-panel rounded-lg px-2 py-1">
                          <button className="text-left w-full truncate"
                            onClick={() => { const c = a.geojson?.coordinates?.[0]?.[0]; if (c) mapApi.current?.flyTo(c[1], c[0], 13); }}>
                            <span className="font-medium text-brand-darker">{a.name}</span>
                            <span className="text-sage"> · {fmtHa(a.area_ha)}</span>
                          </button>
                          {childrenOf(a.id).length > 0 && (
                            <ul className="mt-1 ml-1 border-l-2 border-brand/20 pl-2 space-y-0.5">
                              {childrenOf(a.id).map((c) => (
                                <li key={c.id} className="text-[11px] text-sage-dark truncate">↳ {c.name} · {fmtHa(c.area_ha)}</li>
                              ))}
                            </ul>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              )}
            </div>
  );
  const commBody = (
              <div className="overflow-auto scroll-soft p-4 space-y-3">
                {comments.length === 0 && <p className="text-[12px] text-sage-dark">{t("Nessun commento. Scrivi qui osservazioni o richieste: le riceverà chi ha preparato il progetto.")}</p>}
                <ul className="space-y-2">
                  {comments.map((c, i) => (
                    <li key={c.id} className={"bg-panel rounded-lg px-2.5 py-2 text-[12px] " + (c.resolved ? "opacity-70" : "")}>
                      <div className="flex items-center gap-1 text-[11px] text-sage-dark">
                        <span className="font-semibold text-brand-darker">#{i + 1}</span>
                        <span className="truncate">{c.author || t("Anonimo")} · {fmtWhen(c.created_at)}</span>
                        {c.resolved && <span className="ml-auto text-brand font-medium shrink-0">✓ {t("Risolto")}</span>}
                        {c.lat != null && c.lng != null && (
                          <button className={(c.resolved ? "" : "ml-auto ") + "text-brand-mid shrink-0"} title={t("Mostra sulla mappa")}
                            onClick={() => mapApi.current?.flyTo(c.lat as number, c.lng as number, 15)}>📍</button>
                        )}
                      </div>
                      {c.ref && <div className="text-[11px] text-brand-mid mt-0.5" data-comment-ref>💬 {refLabel(c.ref)}</div>}
                      <div className="text-brand-darker whitespace-pre-wrap break-words mt-0.5">{c.body}</div>
                    </li>
                  ))}
                </ul>
                <div className="border-t border-black/5 pt-3 space-y-2">
                  <input value={cAuthor} onChange={(e) => setCAuthor(e.target.value)} maxLength={80} placeholder={t("Il tuo nome")} className="field-input text-sm" />
                  {cRef && <div className="text-[11px] bg-brand/10 text-brand-darker rounded-lg px-2 py-1 flex items-center gap-1" data-comment-target>
                    <span className="flex-1 truncate">💬 {t("Commento su")}: <b>{refLabel(`${cRef.layer}|${cRef.title}`)}</b></span>
                    <button className="text-danger shrink-0" onClick={() => { setCRef(null); setCPoint(null); }}>{t("togli")}</button></div>}
                  <textarea data-comment-body value={cBody} onChange={(e) => setCBody(e.target.value)} maxLength={2000} rows={3}
                    placeholder={t("Scrivi un commento…")} className="field-input text-sm resize-y" />
                  <div className="flex items-center gap-2">
                    {cRef ? <span className="flex-1" /> : cPoint ? (
                      <span className="text-[11px] text-sage-dark flex-1">📍 {t("Punto sulla mappa")} · <button className="text-danger" onClick={() => setCPoint(null)}>{t("togli")}</button></span>
                    ) : (
                      <button className="btn-ghost flex-1 text-[12px]" onClick={picking ? () => { mapApi.current?.pickPoint(null); setPicking(false); } : startPick}>
                        {picking ? t("Clicca sulla mappa… (Esc annulla)") : t("📍 Indica un punto (facoltativo)")}
                      </button>
                    )}
                    <button className="btn-primary shrink-0" disabled={cBusy || !cBody.trim()} onClick={sendComment}>{cBusy ? "…" : t("Invia")}</button>
                  </div>
                  {cMsg && <p className="text-[11px] text-sage-dark">{cMsg}</p>}
                </div>
              </div>
  );
  const langSel = (cls: string) => (
    <select className={cls} value={lang} onChange={(e) => setLang(e.target.value as Lang)} aria-label={t("Lingua")}>
      {LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
    </select>
  );

  return (
    <main>
      <MapCanvas apiRef={mapApi} />
      {printing && data && (
        <div className="print-sheet" data-print-sheet>
          <div className="absolute left-3 top-3 bg-white/95 rounded-md shadow px-3 py-2 max-w-[60%]">
            <div className="text-[11px] uppercase tracking-wide text-sage-dark">{t("Planimetria di progetto")}</div>
            <div className="text-[18px] font-bold text-brand-darker leading-tight">{data.project.name}</div>
          </div>
          <svg className="absolute right-4 top-3" width="44" height="58" viewBox="0 0 44 58" aria-label="N">
            <rect x="0" y="0" width="44" height="58" rx="6" fill="rgba(255,255,255,.95)" />
            <path d="M22 8 L31 38 L22 32 L13 38 Z" fill="#123524" />
            <text x="22" y="52" textAnchor="middle" fontSize="13" fontWeight="700" fill="#123524">N</text>
          </svg>
          {legend.length > 0 && (
            <div className="absolute left-3 bottom-12 bg-white/95 rounded-md shadow px-3 py-2 text-[11px] text-brand-darker space-y-0.5" data-print-legend>
              <div className="font-semibold mb-0.5">{t("Legenda")}</div>
              {legend.map(([c, l], i) => <div key={i} className="flex items-center gap-1.5"><span className="inline-block w-3 h-3 rounded-sm border border-black/20" style={{ background: c }} />{l}</div>)}
            </div>
          )}
          <table className="absolute right-3 bottom-3 bg-white text-[11px] text-brand-darker border border-brand-darker/60 border-collapse shadow" data-print-cartiglio>
            <tbody>
              <tr><td className="border border-brand-darker/40 px-2 py-1 text-sage-dark">{t("Progetto")}</td><td className="border border-brand-darker/40 px-2 py-1 font-semibold min-w-[220px]">{data.project.name}</td></tr>
              <tr><td className="border border-brand-darker/40 px-2 py-1 text-sage-dark">{t("Contenuto")}</td><td className="border border-brand-darker/40 px-2 py-1">{t("Planimetria di progetto")}{legend.length ? ` · ${legend.length} ${t("livelli")}` : ""}</td></tr>
              <tr><td className="border border-brand-darker/40 px-2 py-1 text-sage-dark">{t("Data")}</td><td className="border border-brand-darker/40 px-2 py-1">{new Date().toLocaleDateString(lang, { day: "2-digit", month: "long", year: "numeric" })}</td></tr>
              {(data.docs_rev || data.report?.revision) && <tr><td className="border border-brand-darker/40 px-2 py-1 text-sage-dark">{t("Revisione")}</td><td className="border border-brand-darker/40 px-2 py-1">{data.docs_rev || data.report?.revision}</td></tr>}
              <tr><td className="border border-brand-darker/40 px-2 py-1 text-sage-dark">{t("Formato")}</td><td className="border border-brand-darker/40 px-2 py-1">A3 · {t("immagini satellitari")} Esri</td></tr>
              <tr><td colSpan={2} className="border border-brand-darker/40 px-2 py-1 text-center font-semibold" style={{ background: "#123524", color: "#fff" }}>Argus Total · Nabu srl — Agrostar Group srl</td></tr>
            </tbody>
          </table>
        </div>
      )}

      <div className="overlay-layer">
        {/* Header adattivo: marchio compatto + nome progetto troncabile + selettore lingua */}
        <div className="absolute top-3 left-3 right-3 z-30 flex items-center gap-2">
          <div className="flex items-center gap-1.5 px-2.5 rounded-xl shadow shrink-0" style={{ background: "#123524", height: 44 }}>
            <span className="text-white font-semibold tracking-tight whitespace-nowrap">Argus&nbsp;Total</span>
            <span className="text-[9px] uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-white/15 text-white whitespace-nowrap">{t("Sola lettura")}</span>
          </div>
          {data && (
            <div className="pill-light px-3 h-11 flex items-center text-sm font-medium min-w-0 flex-1">
              <span className="truncate">{data.project.name}{data.project.crop ? ` · ${data.project.crop}` : ""}</span>
            </div>
          )}
          {!mobile && data?.report && (
            <button className="h-11 px-3 rounded-xl shadow text-sm font-semibold text-white shrink-0" style={{ background: "#009FE3" }}
              onClick={() => setRepOpen(true)} data-open-report>📄 {t("Relazione tecnica")}</button>
          )}
          {!mobile && langSel("pill-light h-11 px-2 text-sm shrink-0 max-w-[7.5rem]")}
          {mobile && (
            <button className="pill-light h-11 w-11 shrink-0 flex items-center justify-center text-xl text-brand-darker relative" onClick={() => setMenu(true)}
              aria-label={t("Menu")} data-view-menu>☰
              {comments.length > 0 && <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-brand text-white text-[10px] font-semibold flex items-center justify-center">{comments.length}</span>}
            </button>
          )}
        </div>

        {/* Pannello informazioni (richiudibile) */}
        {!mobile && <div className="absolute top-[4.5rem] left-4 w-[360px] max-w-[calc(100vw/var(--ui-scale)_-_2rem)] max-h-[calc(80vh/var(--ui-scale))] widget flex flex-col overflow-hidden z-30">
          <div className="px-4 py-2.5 flex items-center justify-between border-b border-black/5">
            <div className="text-[11px] font-semibold text-sage-dark uppercase tracking-wide truncate">{t("Informazioni progetto")}</div>
            <button onClick={() => setInfoOpen((o) => !o)} title={infoOpen ? "–" : "+"}
              className="text-sage-dark hover:text-brand px-2 -mr-2 text-xl leading-none shrink-0">{infoOpen ? "–" : "+"}</button>
          </div>
          {infoOpen && infoBody}
        </div>}

        {/* Pannello commenti del cliente (destra) */}
        {!mobile && data && (
          <div className="absolute top-[4.5rem] right-4 w-[340px] max-w-[calc(100vw/var(--ui-scale)_-_2rem)] max-h-[calc(80vh/var(--ui-scale))] widget flex flex-col overflow-hidden z-30">
            <div className="px-4 py-2.5 flex items-center justify-between border-b border-black/5">
              <div className="text-[11px] font-semibold text-sage-dark uppercase tracking-wide truncate">{t("Commenti")} · {comments.length}</div>
              <button onClick={() => setCOpen((o) => !o)} className="text-sage-dark hover:text-brand px-2 -mr-2 text-xl leading-none shrink-0">{cOpen ? "–" : "+"}</button>
            </div>
            {cOpen && commBody}
          </div>
        )}

        {/* Telefono: menu a scomparsa da sinistra con Informazioni / Commenti, relazione e lingua */}
        {mobile && (
          <>
            {menu && <div className="absolute inset-0 z-40 bg-black/40" onClick={() => setMenu(false)} />}
            <aside className={"absolute inset-y-0 left-0 z-50 w-[86%] max-w-[380px] bg-white shadow-2xl flex flex-col transition-transform duration-200 " + (menu ? "translate-x-0" : "-translate-x-full")}
              data-view-drawer aria-hidden={!menu}>
              <div className="flex items-center gap-2 px-4 pt-4 pb-3 border-b border-black/5">
                <span className="font-semibold text-brand-darker flex-1 truncate">{data?.project.name ?? "Argus Total"}</span>
                <button className="text-2xl leading-none text-sage-dark px-1" onClick={() => setMenu(false)} aria-label={t("Chiudi")}>×</button>
              </div>
              <div className="flex gap-1 p-2 border-b border-black/5">
                {([["info", t("Informazioni progetto")], ["comm", `${t("Commenti")} · ${comments.length}`]] as const).map(([k, l]) => (
                  <button key={k} onClick={() => setMTab(k)} data-view-tab={k}
                    className={"flex-1 rounded-lg py-2 text-[12px] font-semibold " + (mTab === k ? "bg-brand text-white" : "bg-panel text-brand-darker")}>{l}</button>
                ))}
              </div>
              <div className="flex-1 min-h-0 flex flex-col">{mTab === "info" ? infoBody : commBody}</div>
              <div className="border-t border-black/5 p-3 flex gap-2">
                {data?.report && (
                  <button className="flex-1 h-10 rounded-xl text-sm font-semibold text-white" style={{ background: "#009FE3" }}
                    onClick={() => { setMenu(false); setRepOpen(true); }} data-open-report>📄 {t("Relazione tecnica")}</button>
                )}
                {langSel("field-input h-10 text-sm " + (data?.report ? "w-[8rem] shrink-0" : "flex-1"))}
              </div>
            </aside>
          </>
        )}

        {locked && (
          <div className="absolute inset-0 z-[60] bg-black/45 flex items-center justify-center p-4" data-view-locked>
            <form className="widget w-full max-w-sm p-5 space-y-3" onSubmit={(e) => { e.preventDefault(); unlock(); }}>
              <div className="text-base font-semibold text-brand-darker">🔒 {t("Link protetto da password")}</div>
              <p className="text-[12px] text-sage-dark">{t("Inserisci la password che ti è stata data insieme al link.")}</p>
              <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} className="field-input text-sm" placeholder={t("Password")} data-view-pw />
              {pwErr && <p className="text-[12px] text-danger">{pwErr}</p>}
              <div className="flex items-center gap-2">
                <span className="flex-1">{langSel("field-input h-9 text-sm w-[8rem]")}</span>
                <button className="btn-primary" disabled={pwBusy || !pw.trim()} type="submit">{pwBusy ? "…" : t("Apri")}</button>
              </div>
            </form>
          </div>
        )}
        {repOpen && data?.report && <ReportReader token={params.token} info={data.report} onClose={() => setRepOpen(false)} />}
        <div className="absolute bottom-1 left-3 text-[11px] text-white/80 z-10 pointer-events-none">Argus Total · by Nabu srl — Agrostar Group srl</div>
      </div>
    </main>
  );
}
