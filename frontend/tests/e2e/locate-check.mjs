// Posizione GPS dell'utente sulla mappa: programma e link per il cliente.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=<cartella> node tests/e2e/locate-check.mjs
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import path from "node:path";
const URL = process.env.ARGUS_URL || "http://localhost:3124";
const API = (process.env.ARGUS_API || "http://localhost:8000") + "/api";
const SH = process.env.SHOTS || "/tmp";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
async function call(p, body, tok, method = "POST") {
  const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.json();
}
const EMAIL = process.env.ARGUS_EMAIL || "loc-check@argus.test", PASS = "Password123!";
const tok = (await call("/auth/login", { email: EMAIL, password: PASS }).catch(() => call("/auth/register", { email: EMAIL, password: PASS, organization_name: "Loc" }))).access_token;
const lat0 = 41.46, lng0 = 15.55, d = 0.004;
const RUN = String(Date.now() % 100000), CN = `Loc ${RUN}`, PN = `Gps ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
await call("/areas", { project_id: p.id, name: "Campo", geojson: { type: "Polygon", coordinates: [[[lng0, lat0], [lng0 + d, lat0], [lng0 + d, lat0 + d], [lng0, lat0 + d], [lng0, lat0]]] }, area_ha: 14 }, tok);
const sh = await call(`/projects/${p.id}/shares`, { name: "Cliente" }, tok);
const browser = await chromium.launch();
const ME = { latitude: lat0 + 0.0021, longitude: lng0 + 0.0013, accuracy: 12 };
async function check(page, where, tool) {
  const btn = page.locator("[data-locate]");
  const press = async () => tool ? page.locator(tool).first().click() : btn.click();
  ok(await (tool ? page.locator(tool).first() : btn).isVisible(), `${where}: pulsante «La mia posizione»`);
  await press(); await page.waitForTimeout(1500);
  ok(await page.locator("path.argus-me").count() === 1 && await page.locator("path.argus-me-acc").count() === 1, `${where}: punto blu e cerchio di precisione`);
  const title = await btn.getAttribute("title");
  ok(/±12 m/.test(title || ""), `${where}: «${title}»`);
  await page.context().setGeolocation({ latitude: ME.latitude + 0.001, longitude: ME.longitude, accuracy: 8 }); await page.waitForTimeout(1500);
  const t2 = await btn.getAttribute("title") || "";
  ok(/±8 m/.test(t2), `${where}: la posizione si aggiorna mentre ci si muove (${t2}, cls ${await btn.getAttribute("class")}, punti ${await page.locator("path.argus-me").count()})`);
  await page.screenshot({ path: path.join(SH, `loc_${where.replace(/\W+/g, "_")}.png`) });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.wheel(0, 0); await press(); await page.waitForTimeout(500);
  ok(await page.locator("path.argus-me").count() === 0, `${where}: secondo clic spegne la posizione`);
}
try {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 }, geolocation: ME, permissions: ["geolocation"] });
  const page = await ctx.newPage(); const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(URL); await page.waitForLoadState("networkidle").catch(() => {}); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3500);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(3000);
  await check(page, "Programma", 'button[title="Usa la mia posizione (GPS)"]');
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, geolocation: ME, permissions: ["geolocation"] });
  const v = await ctx2.newPage(); v.on("pageerror", (e) => errors.push(e.message));
  await v.goto(`${URL}/view/${sh.token}`); await v.waitForTimeout(4000);
  await check(v, "Link cliente (telefono)");
  // tocco sul terreno: coordinate e navigazione con Google Maps o Mappe di Apple
  await v.mouse.click(70, 640); await v.waitForTimeout(700);
  const g = await v.locator("[data-nav-google]").getAttribute("href").catch(() => null);
  const a = await v.locator("[data-nav-apple]").getAttribute("href").catch(() => null);
  console.log("  " + g + " | " + a);
  ok(!!g && /google\.com\/maps\/dir\/\?api=1&destination=-?\d+\.\d{6},-?\d+\.\d{6}/.test(g) && !!a && /maps\.apple\.com\/\?daddr=/.test(a), "Tocco sul terreno: link per guidare fino al punto");
  const q = /destination=([-\d.]+),([-\d.]+)/.exec(g || "");
  ok(q && Math.abs(+q[1] - lat0) < 0.05 && Math.abs(+q[2] - lng0) < 0.05, `Coordinate del punto toccato: ${q?.[1]}, ${q?.[2]}`);
  await v.screenshot({ path: path.join(SH, "nav_phone_free.png") });
  // tipo di mappa ed etichette dei luoghi
  await v.locator(".leaflet-popup-close-button").click().catch(() => {});
  // tocco vero al centro del pulsante (come un dito sul telefono)
  const tap = async (sel) => { const r = await v.evaluate((q) => { const e = document.querySelector(q); const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }, sel); await v.mouse.click(r[0], r[1]); };
  await tap("[data-layer-switch]"); await v.waitForTimeout(300);
  await v.screenshot({ path: path.join(SH, "view_layers_open.png") });
  await tap('[data-base="street"]'); await v.waitForTimeout(1500);
  const tiles = await v.evaluate(() => [...document.querySelectorAll(".leaflet-tile")].map((i) => i.src).filter(Boolean));
  ok(tiles.some((u) => !/World_Imagery/.test(u)) && !tiles.some((u) => /World_Imagery/.test(u)), "Mappa stradale attiva (" + (tiles[0] || "").slice(0, 60) + ")");
  await tap("[data-map-labels]"); await v.waitForTimeout(1500);
  const panes = await v.evaluate(() => document.querySelectorAll(".leaflet-tile-pane .leaflet-layer").length);
  ok(panes >= 2, "Etichette dei luoghi sopra la mappa (" + panes + " livelli)");
  await v.screenshot({ path: path.join(SH, "view_layers.png") });
  await v.reload(); await v.waitForTimeout(3500);
  const kept = await v.evaluate(() => document.querySelectorAll(".leaflet-tile-pane .leaflet-layer").length);
  ok(kept >= 2, "Scelta ricordata alla riapertura del link (" + kept + " livelli)");
  await tap("[data-layer-switch]"); await v.waitForTimeout(300); await tap('[data-base="sat"]'); await tap("[data-map-labels]"); await v.waitForTimeout(800);
  await v.mouse.click(300, 760); await v.waitForTimeout(500);
  // tocco sul campo: la scheda del campo porta in fondo gli stessi link
  await v.mouse.click(230, 470); await v.waitForTimeout(700);
  const nf = await v.locator(".leaflet-popup [data-nav-google]").count();
  const ft = await v.locator(".leaflet-popup").innerText().catch(() => "");
  ok(nf === 1, "Tocco sul campo: link di navigazione (" + ft.replace(/\s+/g, " ").slice(0, 80) + ")");
  await v.screenshot({ path: path.join(SH, "nav_phone.png") });
  // permesso negato
  const ctx3 = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const w = await ctx3.newPage(); let alerted = ""; w.on("dialog", (dl) => { alerted = dl.message(); dl.accept(); });
  await w.goto(`${URL}/view/${sh.token}`); await w.waitForTimeout(4000);
  await w.locator("[data-locate]").click(); await w.waitForTimeout(2500);
  ok(/consenti l'accesso alla posizione/.test(alerted), `Permesso negato: «${alerted}»`);
  ok(errors.length === 0, `Nessun errore JavaScript${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
} catch (e) { console.log("✗ ERRORE", e.message); fail++; }
await browser.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
