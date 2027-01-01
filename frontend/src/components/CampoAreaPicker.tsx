"use client";
// Argus Campo › area di intervento: si sceglie con la rete (riquadro o vertici toccati sulla mappa) e se ne scarica la mappa,
// così poi in campo si traccia anche senza connessione.
import { useEffect, useMemo, useRef, useState } from "react";
import type * as Leaflet from "leaflet";
import { esriMaxNative } from "@/lib/esri";
import { MAX_TILES, planTiles, ringAreaHa } from "@/lib/fieldstore";

type T = (k: string, v?: Record<string, string | number>) => string;
const BTN = "grid h-10 w-10 shrink-0 place-items-center rounded-full shadow-pill";

export default function CampoAreaPicker({ t, fmt, sat, labels, title, action, start, onClose, onPick }: {
  t: T; fmt: (n: number) => string; sat: string; labels: string; title: string; action: string;
  start?: { lat: number; lng: number; z?: number }; onClose: () => void; onPick: (ring: number[][]) => Promise<void> | void;
}) {
  const el = useRef<HTMLDivElement>(null), panel = useRef<HTMLDivElement>(null), mapRef = useRef<Leaflet.Map | null>(null), LRef = useRef<typeof Leaflet | null>(null), g = useRef<Leaflet.LayerGroup | null>(null);
  const [mode, setMode] = useState<"frame" | "draw">("frame"), modeRef = useRef(mode); modeRef.current = mode;
  const [pts, setPts] = useState<number[][]>([]), [frame, setFrame] = useState<number[][]>([]), [native, setNative] = useState(18), [bottom, setBottom] = useState(230);
  const [q, setQ] = useState(""), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [ready, setReady] = useState(false);
  const boxRef = useRef({ top: 128, bottom: 230 }); boxRef.current = { top: 128, bottom: bottom + 18 };
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const measure = useRef(() => {});
  measure.current = () => {
    const m = mapRef.current; if (!m) return;
    const s = m.getSize(), b = boxRef.current, x0 = 22, x1 = s.x - 22, y0 = b.top, y1 = Math.max(b.top + 80, s.y - b.bottom);
    setFrame([[x0, y1], [x1, y1], [x1, y0], [x0, y0]].map(([x, y]) => { const c = m.containerPointToLatLng([x, y]); return [+c.lng.toFixed(6), +c.lat.toFixed(6)]; }));
  };

  useEffect(() => {
    let dead = false, tm = 0;
    (async () => {
      const L = (await import("leaflet")).default; if (dead || !el.current) return;
      LRef.current = L;
      const m = L.map(el.current, { zoomControl: false, maxZoom: 20 }); mapRef.current = m; m.attributionControl.setPrefix("");
      (window as unknown as { __pickMap?: Leaflet.Map }).__pickMap = m;
      L.tileLayer(sat, { maxZoom: 20, maxNativeZoom: 17, crossOrigin: true, attribution: "Imagery © Esri, Maxar, Earthstar" }).addTo(m);
      L.tileLayer(labels, { maxZoom: 20, maxNativeZoom: 17, crossOrigin: true }).addTo(m);
      g.current = L.layerGroup().addTo(m);
      if (start) m.setView([start.lat, start.lng], start.z ?? 15); else m.setView([20, 10], 3);
      const look = () => { const c = m.getCenter(); if (m.getZoom() >= 11) esriMaxNative(c.lat, c.lng).then((z) => !dead && setNative(z)).catch(() => {}); };
      m.on("move", () => measure.current());
      m.on("moveend", () => { measure.current(); window.clearTimeout(tm); tm = window.setTimeout(look, 500); });
      m.on("click", (e: Leaflet.LeafletMouseEvent) => { if (modeRef.current === "draw") setPts((p) => (p.length < 200 ? [...p, [+e.latlng.lng.toFixed(6), +e.latlng.lat.toFixed(6)]] : p)); });
      setReady(true); measure.current(); look();
    })();
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); closeRef.current(); } };
    window.addEventListener("keydown", k, true);
    return () => { dead = true; window.clearTimeout(tm); window.removeEventListener("keydown", k, true); mapRef.current?.remove(); mapRef.current = null; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!panel.current) return;
    const o = new ResizeObserver(() => { const h = panel.current?.offsetHeight ?? 210; setBottom(h); }); o.observe(panel.current); return () => o.disconnect();
  }, []);
  useEffect(() => { measure.current(); }, [bottom, ready]);
  useEffect(() => {
    const L = LRef.current, lg = g.current; if (!L || !lg) return; lg.clearLayers();
    if (mode !== "draw") return;
    const ll = pts.map((c) => [c[1], c[0]] as [number, number]);
    if (ll.length > 1) L.polygon(ll, { color: "#e8973d", weight: 3, dashArray: "7,5", fillOpacity: 0.12, interactive: false }).addTo(lg);
    for (const c of ll) L.circleMarker(c, { radius: 7, color: "#fff", weight: 2.5, fillColor: "#e8973d", fillOpacity: 1, interactive: false }).addTo(lg);
  }, [pts, mode, ready]);

  const ring = mode === "frame" ? frame : pts, ha = ringAreaHa(ring);
  const plan = useMemo(() => (ring.length >= 3 ? planTiles({ areas: [], settings: {}, zone: ring }, native, true) : null), [ring, native]);
  const tooBig = !!plan && plan.count > MAX_TILES, top = Math.min(18, native), can = ring.length >= 3 && ha > 0.01 && !!plan && !tooBig;
  const mb = plan ? Math.max(1, Math.round((plan.count * 17_000) / 1e6)) : 0;     // foto ~15 kB ed etichette ~2 kB a piastrella

  async function search(e: React.FormEvent) {
    e.preventDefault(); const s = q.trim(), m = mapRef.current; if (!s || !m) return; setNote(""); (document.activeElement as HTMLElement | null)?.blur();
    const c = /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/.exec(s);
    if (c && Math.abs(+c[1]) <= 90 && Math.abs(+c[2]) <= 180) { m.setView([+c[1], +c[2]], 15); return; }
    try { const j = await (await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(s)}`)).json(); if (j[0]) m.setView([+j[0].lat, +j[0].lon], 13); else setNote(t("Località non trovata.")); }
    catch { setNote(t("Località non trovata.")); }
  }
  const here = () => navigator.geolocation?.getCurrentPosition((p) => mapRef.current?.setView([p.coords.latitude, p.coords.longitude], 15), () => setNote(t("Segnale GPS assente")), { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });

  return (
    <div data-area-picker className="fixed inset-0 z-[1150] bg-nabu-green text-nabu-green">
      <div ref={el} className="absolute inset-0" />
      {mode === "frame" && <div data-area-frame className="pointer-events-none absolute inset-x-[22px] z-[500] rounded-sm border-[3px] border-[#e8973d]" style={{ top: 128, bottom: bottom + 18, boxShadow: "0 0 0 9999px rgba(12,38,25,.45)" }} />}
      <div className="absolute inset-x-0 top-0 z-[600] space-y-2 px-3" style={{ paddingTop: "max(10px, env(safe-area-inset-top))" }}>
        <div className="flex items-center gap-2">
          <button type="button" data-area-back onClick={onClose} aria-label={t("Chiudi")} className={`${BTN} bg-nabu-green text-nabu-cream`}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M15 18l-6-6 6-6" /></svg></button>
          <form onSubmit={search} className="flex min-w-0 flex-1 items-center rounded-full bg-white pl-4 pr-1 shadow-pill">
            <input data-area-search value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Indirizzo o coordinate GPS")} enterKeyHint="search" className="h-10 min-w-0 flex-1 bg-transparent text-[16px] outline-none" />
            <button type="submit" aria-label={t("Cerca")} className="grid h-8 w-8 place-items-center rounded-full bg-nabu-accent text-white"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg></button>
          </form>
          <button type="button" data-area-here onClick={here} aria-label={t("La mia posizione")} className={`${BTN} bg-white`}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"><circle cx="12" cy="12" r="4" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></svg></button>
        </div>
        <div className="mx-auto grid max-w-sm grid-cols-2 gap-1 rounded-full bg-nabu-green/90 p-1 shadow-pill">
          {([["frame", t("Riquadro")], ["draw", t("Disegna l'area")]] as const).map(([k, l]) => <button key={k} type="button" data-area-mode={k} onClick={() => setMode(k)} className={`rounded-full px-2 py-1.5 text-[13px] font-semibold ${mode === k ? "bg-white text-nabu-green" : "text-nabu-cream"}`}>{l}</button>)}
        </div>
        {note && <div className="mx-auto w-fit rounded-full bg-rust px-3 py-1 text-[12px] font-medium text-white">{note}</div>}
      </div>
      <div ref={panel} className="absolute inset-x-0 bottom-0 z-[700] rounded-t-[26px] bg-nabu-panel px-4 pt-4 shadow-cluster" style={{ paddingBottom: "max(16px, env(safe-area-inset-bottom))" }}>
        <div className="mx-auto max-w-xl">
          <div className="font-brand text-[17px] font-extrabold">{title}</div>
          <p className="mt-0.5 text-[12px] text-sage-dark">{mode === "frame" ? t("Sposta e ingrandisci la mappa finché l'area sta nel riquadro.") : t("Tocca la mappa sui vertici dell'area, in ordine.")}</p>
          <div className="mt-2 flex items-center gap-2 text-[13px]">
            <div className="min-w-0 flex-1" data-area-info>
              {ring.length >= 3 ? <><b>{fmt(ha >= 100 ? Math.round(ha) : +ha.toFixed(1))} ha</b>{plan && !tooBig && <span className="text-sage-dark"> · {t("circa {n} MB da scaricare", { n: fmt(mb) })} · {plan.zmax >= top ? t("dettaglio massimo") : t("dettaglio ridotto: area grande")}</span>}</> : <span className="text-sage-dark">{t("Servono almeno 3 punti")}</span>}
              {tooBig && <div data-area-big className="font-semibold text-rust">{t("Area troppo grande da scaricare: ingrandisci la mappa o dividila in più progetti.")}</div>}
            </div>
            {mode === "draw" && pts.length > 0 && <button type="button" data-area-undo className="btn-ghost shrink-0 !px-3 !py-1.5 text-[12px]" onClick={() => setPts((p) => p.slice(0, -1))}>{t("Annulla ultimo")}</button>}
          </div>
          <button type="button" data-area-ok disabled={!can || busy} className="btn-primary mt-3 w-full !py-3 text-[15px]" onClick={async () => { setBusy(true); try { await onPick(ring); } finally { setBusy(false); } }}>{action}</button>
        </div>
      </div>
    </div>
  );
}
