// App da campo: scarico del progetto, lavoro senza rete (punto con foto, campione, confine col GPS),
// riapertura il giorno dopo con la rete e invio al progetto.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=<cartella> PHOTO=<jpg> node tests/e2e/campo-check.mjs
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import path from "node:path";
const URL = process.env.ARGUS_URL || "http://localhost:3124";
const API = (process.env.ARGUS_API || "http://localhost:8000") + "/api";
const SH = process.env.SHOTS || "/tmp";
const PHOTO = process.env.PHOTO || "/home/claude/work/field_test.jpg";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
async function call(p, body, tok, method = "POST") {
  const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.status === 204 ? null : r.json();
}
const EMAIL = process.env.ARGUS_EMAIL || "campo-check@argus.test", PASS = "Password123!";
const tok = (await call("/auth/login", { email: EMAIL, password: PASS }).catch(() => call("/auth/register", { email: EMAIL, password: PASS, organization_name: "Campo" }))).access_token;
const lat0 = 41.46, lng0 = 15.55, d = 0.004;
const RUN = String(Date.now() % 100000), PN = `Campo ${RUN}`;
const cl = await call("/clients", { name: `Cli ${RUN}` }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
await call("/areas", { project_id: p.id, name: "Campo nord", geojson: { type: "Polygon", coordinates: [[[lng0, lat0], [lng0 + d, lat0], [lng0 + d, lat0 + d], [lng0, lat0 + d], [lng0, lat0]]] }, area_ha: 14 }, tok);
const ly = (kind, data) => call("/layers", { project_id: p.id, kind, name: kind, data }, tok), box = (x, y, s) => ({ type: "Polygon", coordinates: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]] });
await ly("pivots", { geojson: { type: "FeatureCollection", features: [{ type: "Feature", properties: { kind: "pivot", r: 120, q_ls: 20.5, center: [lng0 + 0.002, lat0 + 0.002] }, geometry: box(lng0 + 0.001, lat0 + 0.001, 0.002) }, { type: "Feature", properties: { kind: "pipe" }, geometry: { type: "LineString", coordinates: [[lng0, lat0], [lng0 + 0.002, lat0 + 0.002]] } }] } });
await ly("waters", { items: [{ kind: "basin", role: "pond", name: "Invaso D1", depth_m: 3, area_ha: 1, geojson: box(lng0 + 0.0031, lat0 + 0.0031, 0.0007) }] });
await ly("roads", { items: [{ id: "r1", width_m: 5, coords: [[lng0, lat0 + 0.0035], [lng0 + 0.003, lat0 + 0.0035]] }] });
await ly("canals", { items: [{ hidden: true, geojson: { type: "LineString", coordinates: [[lng0, lat0], [lng0, lat0 + 0.004]] } }] });
await call(`/projects/${p.id}`, { settings: {
  soil_study: { a1: { gk: "x", samples: [{ id: "Z1-1", zone: 1, lat: lat0 + 0.001, lon: lng0 + 0.001 }, { id: "Z2-1", zone: 2, lat: lat0 + 0.003, lon: lng0 + 0.003 }], dose: {}, pm: "olsen" } },
  map_notes: [{ id: 1, lat: lat0 + 0.002, lng: lng0 + 0.002, title: "Pozzo esistente", note: "", color: "#2563eb" }] } }, tok, "PATCH");

const browser = await chromium.launch();
const ME = { latitude: lat0 + 0.0011, longitude: lng0 + 0.0009, accuracy: 6 };
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, geolocation: ME, permissions: ["geolocation"], serviceWorkers: "allow" });
const errors = [];
if (process.env.SWLOG) { const T0 = Date.now(); ctx.on("serviceworker", (w) => w.on("console", (m) => console.log("  SW:", ((Date.now() - T0) / 1000).toFixed(1), m.text()))); globalThis.T0 = T0; }
const pill = async (pg) => (await pg.locator("[data-sync-pill]").first().innerText()).replace(/\s+/g, " ");
try {
  let pg = await ctx.newPage(); pg.on("pageerror", (e) => errors.push(e.message));
  await pg.goto(`${URL}/campo`); await pg.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await pg.goto(`${URL}/campo`); await pg.waitForTimeout(2500);
  ok(await pg.evaluate(async () => !!(await navigator.serviceWorker.ready).active), "Service worker attivo");
  await pg.reload(); await pg.waitForTimeout(2000);
  ok(await pg.evaluate(() => !!navigator.serviceWorker.controller), "La pagina è gestita dal service worker");
  ok(await pg.evaluate(() => fetch("/campo.webmanifest").then((r) => r.json()).then((m) => m.display === "standalone" && m.start_url === "/campo")), "Manifest installabile (standalone, /campo)");
  await pg.screenshot({ path: path.join(SH, "campo_lista.png") });
  // 1) scarico per il campo
  await pg.locator("[data-import-total]").click(); await pg.waitForTimeout(1200); await pg.screenshot({ path: path.join(SH, "campo_total.png") }); await pg.locator(`[data-download="${p.id}"]`).click(); await pg.locator(`[data-remote-project="${p.id}"] [data-have]`).waitFor({ timeout: 120000 }); await pg.waitForFunction(() => !document.querySelector("[data-progress]"), null, { timeout: 180000 }); await pg.keyboard.press("Escape");
  await pg.locator(`[data-local-project="${p.id}"]`).waitFor({ timeout: 120000 });
  await pg.waitForFunction(() => !document.querySelector("[data-progress]"), null, { timeout: 180000 });
  const tiles = await pg.evaluate(async (id) => {
    const db = await new Promise((r) => { const q = indexedDB.open("argus-field", 1); q.onsuccess = () => r(q.result); });
    const pr = await new Promise((r) => { const q = db.transaction("projects").objectStore("projects").get(id); q.onsuccess = () => r(q.result); });
    const n = (await (await caches.open("argus-tiles")).keys()).length;
    return { info: pr?.tiles, cached: n };
  }, p.id);
  console.log("  piastrelle", JSON.stringify(tiles));
  ok(tiles.info && tiles.info.n > 50 && tiles.cached >= tiles.info.n * 0.95, `Mappa scaricata: ${tiles.info?.n} piastrelle, zoom ${tiles.info?.zmin}–${tiles.info?.zmax}, ${Math.round((tiles.info?.bytes ?? 0) / 1e5) / 10} MB`);
  await pg.screenshot({ path: path.join(SH, "campo_scaricato.png") });

  // 2) senza rete: l'app si riapre e la mappa c'è
  await ctx.setOffline(true);
  await pg.reload(); await pg.waitForTimeout(2500);
  ok(await pg.locator(`[data-local-project="${p.id}"]`).isVisible(), "Senza rete l'app si apre con il progetto scaricato");
  ok(/Senza rete/.test(await pill(pg)), `Stato: «${await pill(pg)}»`);
  await pg.locator(`[data-local-project="${p.id}"] button`).first().click(); await pg.waitForTimeout(3500);
  { const n = await pg.evaluate(() => { const c = {}; window.__campoMap.eachLayer((l) => { const k = l.getPopup?.()?.getContent?.(); if (typeof k === "string") { const t = k.match(/<b>(.*?)<\/b>/)?.[1]; c[t] = (c[t] || 0) + 1; } }); return c; });
    ok(n["Pivot"] === 1 && n["Centro del pivot"] === 1 && n["Tubazione"] === 1 && n["Invaso D1"] === 1 && n["Strada"] === 1 && !n["Canale"], "Senza rete c'è il progetto di Total, con gli elementi nascosti che restano nascosti: " + JSON.stringify(n)); }
  const imgs = await pg.evaluate(() => [...document.querySelectorAll("img.leaflet-tile")].map((i) => i.complete && i.naturalWidth > 0));
  ok(imgs.length > 4 && imgs.filter(Boolean).length >= imgs.length * 0.9, `Mappa satellitare senza rete: ${imgs.filter(Boolean).length}/${imgs.length} piastrelle`);
  ok(await pg.locator(".campo-lbl", { hasText: "Z1-1" }).count() === 1, "Punti di campionamento previsti sulla mappa");
  await pg.screenshot({ path: path.join(SH, "campo_mappa_offline.png") });

  // punto con nota e foto
  await pg.locator('[data-action="note"]').click(); await pg.waitForTimeout(400);
  await pg.locator("[data-note-title]").fill("Cabina elettrica");
  await pg.locator("[data-note-text]").fill("Trasformatore 250 kVA, accesso dal lato est");
  await pg.locator("[data-photo-input]").setInputFiles(PHOTO); await pg.waitForTimeout(1500);
  ok(await pg.locator("[data-sheet] img").count() === 1, "Foto aggiunta (ridotta sul telefono)");
  await pg.screenshot({ path: path.join(SH, "campo_punto.png") });
  await pg.locator("[data-save-note]").click(); await pg.waitForTimeout(800);
  ok(/1 da inviare/.test(await pill(pg)), `Dopo il punto: «${await pill(pg)}»`);
  // campione previsto
  await pg.locator('[data-action="sample"]').click(); await pg.waitForTimeout(400);
  const first = await pg.locator("[data-sample]").first().getAttribute("data-sample");
  ok(first === "Z1-1", `Il campione più vicino è in cima (${first})`);
  await pg.screenshot({ path: path.join(SH, "campo_campioni.png") });
  await pg.locator('[data-sample="Z1-1"]').click(); await pg.waitForTimeout(300);
  await pg.locator('[data-chip="Franco"]').click(); await pg.locator('[data-chip="Umido"]').click();
  await pg.locator("[data-sample-ph]").fill("6,4");
  await pg.screenshot({ path: path.join(SH, "campo_campione.png") });
  await pg.locator("[data-save-sample]").click(); await pg.waitForTimeout(800);
  // confine camminando
  await pg.locator('[data-action="track"]').click(); await pg.waitForTimeout(600);
  const W = [[lat0 + 0.0005, lng0 + 0.0005], [lat0 + 0.0005, lng0 + 0.0025], [lat0 + 0.0025, lng0 + 0.0025], [lat0 + 0.0025, lng0 + 0.0005]];
  for (const [la, lo] of W) {
    for (let s = 0; s < 4; s++) { await ctx.setGeolocation({ latitude: la + s * 0.00001, longitude: lo + s * 0.00001, accuracy: 5 }); await pg.waitForTimeout(450); }
  }
  const pts = Number((await pg.locator('[data-stat="Punti"]').innerText()).replace(/\D/g, ""));
  const area = await pg.locator('[data-stat="Area"]').innerText();
  ok(pts >= 4, `Confine registrato camminando: ${pts} punti, ${area}`);
  await pg.locator("[data-track-name]").fill("Appezzamento rilevato");
  await pg.screenshot({ path: path.join(SH, "campo_confine.png") });
  await pg.locator("[data-save-track]").click(); await pg.waitForTimeout(800);
  ok(/3 da inviare/.test(await pill(pg)), `Tre rilievi sul telefono: «${await pill(pg)}»`);
  await pg.screenshot({ path: path.join(SH, "campo_rilievi_offline.png") });

  // 3) il giorno dopo: app chiusa, si riapre con la rete
  await pg.close();
  await ctx.setOffline(false);
  pg = await ctx.newPage(); pg.on("pageerror", (e) => errors.push(e.message));
  await pg.goto(`${URL}/campo`); await pg.locator("[data-sync-pill]").first().waitFor();
  await pg.waitForFunction(() => /Tutto inviato/.test(document.querySelector("[data-sync-pill]")?.textContent || ""), null, { timeout: 60000 }).catch(() => {});
  const ob = await pg.evaluate(async () => {
    const db = await new Promise((r) => { const q = indexedDB.open("argus-field", 1); q.onsuccess = () => r(q.result); });
    return new Promise((r) => { const q = db.transaction("outbox").objectStore("outbox").getAll(); q.onsuccess = () => r(q.result.map((x) => x.state + (x.err ? ":" + x.err : ""))); });
  });
  ok(/Tutto inviato/.test(await pill(pg)), `Alla riapertura con la rete: «${await pill(pg)}» (${ob.join(", ")})`);
  await pg.screenshot({ path: path.join(SH, "campo_inviato.png") });

  const pr = await call(`/projects/${p.id}`, null, tok, "GET");
  const note = (pr.settings.map_notes || []).find((n) => n.title === "Cabina elettrica");
  ok(note && note.photos?.length === 1 && note.fuid, "Il punto è nel progetto, con la foto");
  if (note) {
    const r = await fetch(`${API}/projects/${p.id}/field/photos/${note.photos[0]}`, { headers: { Authorization: `Bearer ${tok}` } });
    const b = Buffer.from(await r.arrayBuffer());
    ok(r.ok && b.length > 20000 && b.length < 900000 && b[0] === 0xff, `Foto sul server: ${Math.round(b.length / 1000)} kB (originale 2400×1800 ridotta)`);
  }
  const smp = pr.settings.soil_study.a1.samples.find((x) => x.id === "Z1-1");
  ok(smp?.field?.texture === "Franco" && smp.field.ph === 6.4 && smp.field.depth_cm === 30 && smp.field.moist === "Umido", `Campione Z1-1 con le osservazioni di campo: ${JSON.stringify(smp?.field && { t: smp.field.texture, ph: smp.field.ph, cm: smp.field.depth_cm })}`);
  const com = (pr.settings.map_notes || []).find((n) => n.title === "Appezzamento rilevato"), nAr = (await call(`/projects/${p.id}/areas`, null, tok, "GET")).length;
  ok(com?.ring?.length >= 3 && com.ha > 2 && com.ha < 5 && com.fuid, `Confine nel livello Commenti: ${com?.ha} ha`);
  ok(!(await call(`/projects/${p.id}/areas`, null, tok, "GET")).some((a) => a.name === "Appezzamento rilevato"), `I campi del progetto originale non cambiano (${nAr})`);
  // un secondo invio non duplica
  await pg.evaluate(async () => (await navigator.serviceWorker.ready).active.postMessage({ type: "sync" })); await pg.waitForTimeout(1500);
  const pr2 = await call(`/projects/${p.id}`, null, tok, "GET");
  ok(pr2.settings.map_notes.filter((n) => n.title === "Cabina elettrica").length === 1, "Nessun doppione dopo un nuovo invio");
  // programma principale: la nota mostra la foto
  const dk = await browser.newContext({ viewport: { width: 1500, height: 900 } });
  const w = await dk.newPage(); w.on("pageerror", (e) => errors.push(e.message));
  await w.goto(URL); await w.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await w.goto(URL); await w.waitForTimeout(3000);
  await w.locator(`select:has(option:text-is("Cli ${RUN}"))`).selectOption({ label: `Cli ${RUN}` }); await w.waitForTimeout(1000);
  await w.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await w.waitForTimeout(2500);
  ok(await w.locator("[data-open-campo]").count() === 1, "Pulsante per l'app da campo nel programma");
  await w.locator('button[title="Commenti"]').last().click(); await w.waitForTimeout(800);
  ok(await w.locator("[data-geo-comments]").isVisible() && await w.locator("[data-geo-comments] [data-geo-note]").count() === 2 && (await w.locator("[data-comments-badge]").innerText()) === "2", "Voce «Commenti» nel menu a destra con l'elenco e il numero");
  await w.screenshot({ path: path.join(SH, "campo_menu.png") });
  const li = w.locator("[data-geo-note]", { hasText: "Cabina elettrica" });
  if (await li.count()) { await li.locator("button").first().click(); await w.waitForTimeout(1500); }
  ok(await w.locator("[data-geo-note-field] [data-field-photo] img").count() === 1, "Nel programma la nota del campo mostra la foto");
  // livello «Commenti»: elenco a sinistra, forma sulla mappa, occhio per nasconderlo, confine → campo
  const lc = w.locator("[data-left-comment]"), shp = w.locator("path.argus-comment-shape");
  ok(await lc.count() >= 2 && await shp.count() === 1, `Livello Commenti nel programma: ${await lc.count()} elementi, ${await shp.count()} forma sulla mappa`);
  await w.screenshot({ path: path.join(SH, "campo_commenti.png") });
  await w.locator("[data-left-comments-eye]").click(); await w.waitForTimeout(400); const off = await shp.count();
  await w.locator("[data-left-comments-eye]").click(); await w.waitForTimeout(400);
  ok(off === 0 && await shp.count() === 1, "L'occhio nasconde e mostra i commenti");
  await lc.filter({ hasText: "Appezzamento rilevato" }).locator("button").first().click(); await w.waitForTimeout(400);
  await w.locator("body").press("Escape"); await w.waitForTimeout(300);
  ok(await w.locator("[data-comment-field]").count() === 0, "Esc chiude il commento aperto");
  await lc.filter({ hasText: "Appezzamento rilevato" }).locator("button").first().click(); await w.waitForTimeout(400);
  await w.locator("[data-comment-field]").click(); await w.waitForTimeout(1000);
  ok(await shp.count() === 0 && await lc.filter({ hasText: "Appezzamento rilevato" }).count() === 0, "«Trasforma in campo»: il confine lascia i commenti");
  let conv = null; for (let i = 0; i < 30 && !conv; i++) { await w.waitForTimeout(1000); conv = (await call(`/projects/${p.id}/areas`, null, tok, "GET")).find((a) => a.name === "Appezzamento rilevato"); }
  ok(conv && conv.area_ha > 2 && conv.area_ha < 5, `…ed è un campo salvato: ${conv?.area_ha} ha`);
  await w.screenshot({ path: path.join(SH, "campo_programma.png") });
  ok(!errors.length, "Nessun errore JS" + (errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""));
} catch (e) { console.log("✗ ERRORE", e.message); fail++; }
await browser.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
