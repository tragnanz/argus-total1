// Argus Campo: progetto nuovo creato in campo senza rete, confine e punto registrati, rete che torna a metà confine,
// progetto e rilievi arrivano in Argus una volta sola. Poi un secondo progetto con la rete.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=… node tests/e2e/campo-new-check.mjs
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import path from "node:path";
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = (process.env.ARGUS_API || "http://localhost:8000") + "/api", SH = process.env.SHOTS || "/tmp";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
async function call(p, body, tok, method = "POST") {
  const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.status === 204 ? null : r.json();
}
const tok = (await call("/auth/login", { email: process.env.ARGUS_EMAIL || "quick-check@argus.test", password: "Password123!" })).access_token;
const RUN = String(Date.now() % 100000), CN = `Coop ${RUN}`, P1 = `Nuovo ${RUN}`, P2 = `Con rete ${RUN}`, P3 = `Con area ${RUN}`, la = 9.35, lo = 2.62;
const cl = await call("/clients", { name: CN }, tok);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, geolocation: { latitude: la, longitude: lo, accuracy: 5 }, permissions: ["geolocation"], serviceWorkers: "allow" });
const errors = [], mine = async () => (await call("/projects", null, tok, "GET")).filter((p) => [P1, P2, P3].includes(p.name));
const go = async (a, b) => { await ctx.setGeolocation({ latitude: la + a, longitude: lo + b, accuracy: 5 }); await pg.waitForTimeout(700); };
let pg = await ctx.newPage(); pg.on("pageerror", (e) => errors.push(e.message)); pg.on("dialog", (d) => d.accept());
try {
  await pg.goto(`${URL}/campo`); ok(!(await pg.locator("[data-new-project]").count()), "Senza accesso il pulsante non c'è");
  await pg.evaluate((t) => localStorage.setItem("argus-total-token", t), tok); await pg.goto(`${URL}/campo`); await pg.waitForTimeout(3000); await pg.reload(); await pg.waitForTimeout(2500);
  await ctx.setOffline(true); await pg.reload(); await pg.locator("[data-new-project]").waitFor(); await pg.waitForTimeout(800);
  await pg.locator("[data-new-project]").click(); await pg.waitForTimeout(1200); await pg.screenshot({ path: path.join(SH, "new_form.png") });
  ok(/precisione/.test(await pg.locator("[data-new-gps]").innerText()), "Posizione trovata nel modulo"); ok(await pg.locator(`[data-new-client] option:text-is("${CN}")`).count() === 1, "Clienti disponibili anche senza rete");
  await pg.keyboard.press("Escape"); await pg.waitForTimeout(200); ok(!(await pg.locator("[data-new-sheet]").count()), "Esc chiude"); await pg.locator("[data-new-project]").click(); await pg.waitForTimeout(500);
  await pg.locator("[data-new-name]").fill(""); await pg.locator("[data-new-map]").click(); ok(await pg.locator("[data-new-err]").count() === 1, "Nome obbligatorio");
  await pg.locator("[data-new-name]").fill(P1); await pg.locator("[data-new-client]").selectOption({ label: CN }); await pg.locator("[data-new-track]").click();
  await pg.locator("[data-track-name]").waitFor({ timeout: 8000 }); ok(/1 da inviare/.test(await pg.locator("[data-sync-pill]").first().innerText()), "Creato senza rete: si apre sul confine, 1 da inviare");
  const c = await pg.evaluate(() => { const m = window.__campoMap.getCenter(); return [m.lat, m.lng, window.__campoMap.getZoom()]; }); ok(Math.abs(c[0] - la) < 0.003 && Math.abs(c[1] - lo) < 0.003 && c[2] >= 16, `Mappa centrata dove sono (zoom ${c[2]})`);
  await go(0.0005, 0.0005); await go(0.0005, 0.0025); await pg.screenshot({ path: path.join(SH, "new_track.png") });
  const n0 = Number(await pg.locator('[data-stat="Punti"]').innerText());
  await ctx.setOffline(false); for (let i = 0; i < 30 && !(await mine()).length; i++) await pg.waitForTimeout(500);
  await pg.waitForTimeout(2500); let L = await mine(); ok(L.length === 1 && L[0].client_id === cl.id, "Torna la rete: il progetto nasce in Argus con il suo cliente");
  ok(Number(await pg.locator('[data-stat="Punti"]').innerText()) >= n0 && n0 >= 2, `Il confine in corso non si perde (${n0} punti)`);
  ok(await pg.evaluate(() => [...document.querySelectorAll("img.leaflet-tile")].filter((i) => i.complete && i.naturalWidth > 0).length) > 3, "La mappa satellitare compare da sola");
  await go(0.0025, 0.0025); await go(0.0025, 0.0005); await pg.locator("[data-track-name]").fill("Campo est");
  ok(await pg.evaluate(() => [...document.querySelectorAll("path")].some((x) => x.getAttribute("stroke") === "#f0b429")), "Tracciato visibile sulla mappa");
  await pg.locator("[data-save-track]").click(); await pg.waitForTimeout(500);
  await pg.locator('[data-action="note"]').click(); await pg.locator("[data-note-title]").fill("Pozzo"); await pg.locator("[data-save-note]").click();
  await pg.waitForFunction(() => /Tutto inviato/.test(document.querySelector("[data-sync-pill]")?.textContent || ""), null, { timeout: 30000 }).catch(() => {}); await pg.waitForTimeout(1500);
  const ar = await call(`/projects/${L[0].id}/areas`, null, tok, "GET"), pr = await call(`/projects/${L[0].id}`, null, tok, "GET");
  ok(ar.length === 1 && ar[0].name === "Campo est" && ar[0].area_ha > 3, `Confine nel progetto: ${ar[0]?.area_ha} ha`); ok(pr.settings.map_notes?.length === 1, "Punto nel progetto"); await pg.screenshot({ path: path.join(SH, "new_sent.png") });
  // rilievo salvato con il vecchio id dopo che il progetto è già stato creato
  const st = await pg.evaluate(async (id) => { const d = await new Promise((r) => { const q = indexedDB.open("argus-field", 1); q.onsuccess = () => r(q.result); }); const ps = await new Promise((r) => { const q = d.transaction("projects").objectStore("projects").getAll(); q.onsuccess = () => r(q.result); }); const p = ps.find((x) => x.id === id);
    await new Promise((r) => { const t = d.transaction("outbox", "readwrite"); t.objectStore("outbox").put({ uid: "tardivo" + Date.now(), pid: p.was, kind: "note", data: { lat: 9.35, lng: 2.62, title: "Tardivo" }, photos: [], created: new Date().toISOString(), state: "pending" }); t.oncomplete = r; });
    (await navigator.serviceWorker.ready).active.postMessage({ type: "sync" }); return { n: ps.length, neg: ps.filter((x) => x.id < 0).length, draft: !!p.draft }; }, L[0].id); await pg.waitForTimeout(2500);
  ok(st.neg === 0 && !st.draft && (await call(`/projects/${L[0].id}`, null, tok, "GET")).settings.map_notes.length === 2, "Un rilievo con il vecchio codice arriva lo stesso al progetto giusto");
  ok((await mine()).length === 1, "Nessun progetto doppio");
  await pg.locator("[data-back]").click(); await pg.waitForTimeout(800); ok(!(await pg.locator("[data-draft]").count()), "Nell'elenco non è più «da inviare»"); await pg.screenshot({ path: path.join(SH, "new_list.png") });
  // con la rete e un cliente nuovo
  await pg.locator("[data-new-project]").click(); await pg.waitForTimeout(700); ok(await pg.locator("[data-new-client]").evaluate((e) => e.selectedOptions[0].text) === CN, "L'ultimo cliente è già scelto");
  await pg.locator("[data-new-name]").fill(P2); await pg.locator("[data-new-client]").selectOption("new"); await pg.locator("[data-new-client-name]").fill(`Nuovo cli ${RUN}`); await pg.locator("[data-new-map]").click();
  for (let i = 0; i < 20 && (await mine()).length < 2; i++) await pg.waitForTimeout(500); L = await mine(); const c2 = (await call("/clients", null, tok, "GET")).find((x) => x.name === `Nuovo cli ${RUN}`);
  ok(L.length === 2 && c2 && L.some((x) => x.client_id === c2.id), "Con la rete: progetto e cliente nuovi subito in Argus"); await pg.waitForFunction(() => !/solo con la rete/.test(document.body.innerText), null, { timeout: 120000 }).catch(() => {});
  ok(/Mappa offline/.test(await pg.locator("main").innerText()), "Mappa attorno scaricata da sola"); await pg.screenshot({ path: path.join(SH, "new_online.png") });
  // area di intervento scelta con la rete, mappa scaricata, poi in campo senza connessione
  await pg.locator("[data-back]").click(); await pg.waitForTimeout(600); await pg.locator("[data-new-project]").click(); await pg.waitForTimeout(600);
  await pg.locator("[data-new-name]").fill(P3); await pg.locator("[data-new-client]").selectOption({ label: CN }); await pg.screenshot({ path: path.join(SH, "area_form.png") });
  await pg.locator("[data-new-area]").click(); await pg.locator("[data-area-frame]").waitFor(); await pg.waitForTimeout(1500);
  await pg.locator("[data-area-search]").fill("9.2, 2.5"); await pg.keyboard.press("Enter"); await pg.waitForTimeout(2500); const info = await pg.locator("[data-area-info]").innerText(); ok(/ha/.test(info) && /MB/.test(info), `Riquadro: ${info.replace(/\s+/g, " ")}`); await pg.screenshot({ path: path.join(SH, "area_frame.png") });
  await pg.evaluate(() => window.__pickMap.setZoom(8, { animate: false })); await pg.waitForTimeout(700); ok(await pg.locator("[data-area-big]").count() === 1 && await pg.locator("[data-area-ok]").isDisabled(), "Area troppo grande: avviso e pulsante spento"); await pg.evaluate(() => window.__pickMap.setView([9.2, 2.5], 15, { animate: false })); await pg.waitForTimeout(900);
  await pg.locator('[data-area-mode="draw"]').click(); for (const [x, y] of [[90, 250], [300, 250], [310, 480], [80, 470]]) { await pg.mouse.click(x, y); await pg.waitForTimeout(350); } ok(/ha/.test(await pg.locator("[data-area-info]").innerText()), `Area disegnata: ${(await pg.locator("[data-area-info]").innerText()).replace(/\s+/g, " ")}`); await pg.screenshot({ path: path.join(SH, "area_draw.png") });
  await pg.locator("[data-area-ok]").click(); await pg.waitForTimeout(1500); await pg.screenshot({ path: path.join(SH, "area_dl.png") });
  for (let i = 0; i < 20 && (await mine()).length < 3; i++) await pg.waitForTimeout(500); const p3 = (await mine()).find((x) => x.name === P3), card = pg.locator(`[data-local-project="${p3.id}"]`); await card.locator("[data-map-ok]").waitFor({ timeout: 180000 }); ok(true, `Mappa pronta: ${(await card.locator("[data-map-ok]").innerText())}`); await pg.screenshot({ path: path.join(SH, "area_ready.png") });
  await ctx.setOffline(true); await ctx.setGeolocation({ latitude: 9.2, longitude: 2.5, accuracy: 5 }); await pg.reload(); await pg.waitForTimeout(2500); await card.locator("button").first().click(); await pg.waitForTimeout(3000);
  const im = await pg.evaluate(() => [...document.querySelectorAll("img.leaflet-tile")].map((i) => i.complete && i.naturalWidth > 0)); ok(im.length > 4 && im.filter(Boolean).length >= im.length * 0.95, `Senza connessione la mappa dell'area c'è tutta: ${im.filter(Boolean).length}/${im.length}`);
  await pg.locator('[data-action="track"]').click(); for (const [a, b] of [[0, 0], [0, 0.002], [0.002, 0.002], [0.002, 0]]) { await ctx.setGeolocation({ latitude: 9.2 + a, longitude: 2.5 + b, accuracy: 5 }); await pg.waitForTimeout(700); }
  await pg.locator("[data-track-name]").fill("Campo dentro"); await pg.locator("[data-save-track]").click(); await pg.waitForTimeout(800); await pg.locator("[data-locate-me]").click(); await pg.waitForTimeout(900); await pg.screenshot({ path: path.join(SH, "area_offline.png") });
  await ctx.setOffline(false); let A3 = []; for (let i = 0; i < 40 && A3.length < 2; i++) { await pg.waitForTimeout(500); A3 = await call(`/projects/${p3.id}/areas`, null, tok, "GET"); }
  const zn = A3.find((x) => x.name === "Area di intervento"), ins = A3.find((x) => x.name === "Campo dentro"); ok(zn && ins?.parent_area_id === zn.id, `In Argus: area di ${zn?.area_ha} ha con dentro il campo di ${ins?.area_ha} ha`);
  ok(!errors.length, `Nessun errore in pagina ${errors.slice(0, 2).join(" | ")}`);
} catch (e) { ok(false, e.message); await pg.screenshot({ path: path.join(SH, "new_ko.png") }); } finally {
  await browser.close(); const cs = await call("/clients", null, tok, "GET").catch(() => []);
  for (const x of await mine().catch(() => [])) await call(`/projects/${x.id}`, null, tok, "DELETE").catch(() => {});
  for (const x of cs.filter((x) => x.name.endsWith(` ${RUN}`))) await call(`/clients/${x.id}`, null, tok, "DELETE").catch(() => {});
}
console.log(fail ? `✗ ${fail} controlli falliti` : "Tutto ok"); process.exit(fail ? 1 : 0);
