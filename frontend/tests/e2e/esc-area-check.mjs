// Esc deseleziona anche l'area: niente vertici, niente riga evidenziata, dati e pagine intatti.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… node tests/e2e/esc-area-check.mjs
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import path from "node:path";
const URL = process.env.ARGUS_URL || "http://localhost:3124";
const API = (process.env.ARGUS_API || "http://localhost:8000") + "/api";
const SH = process.env.SHOTS || "/tmp";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
async function call(p, body, tok, method = "POST") {
  const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.status === 204 ? null : r.json();
}
const EMAIL = process.env.ARGUS_EMAIL || "geo-check@argus.test", PASS = "Password123!";
const tok = (await call("/auth/login", { email: EMAIL, password: PASS }).catch(() => call("/auth/register", { email: EMAIL, password: PASS, organization_name: "Geo" }))).access_token;

const lat0 = 41.46, lng0 = 15.55, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
const sq = (x, y, w) => ({ type: "Polygon", coordinates: [[[0, 0], [w, 0], [w, w], [0, w], [0, 0]].map(([a, b]) => [lng0 + (x + a) / kx, lat0 + (y + b) / ky])] });
const RUN = String(Date.now() % 100000), CN = `Esc ${RUN}`, PN = `Esce ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
for (let i = 0; i < 2; i++) await call("/areas", { project_id: p.id, name: `Campo ${i + 1}`, geojson: sq(i * 1100, 0, 1000), area_ha: 100 }, tok);
// Fondo 557 ha di Djidja (tratto): un vertice ripetuto due volte di fila, che faceva diventare rosso il bordo
const DUP = [[1.828502, 7.581972], [1.833665, 7.576496], [1.832252, 7.572567], [1.824901, 7.569455], [1.828359, 7.554297], [1.828359, 7.554297], [1.828125, 7.550118], [1.83048, 7.543975], [1.811694, 7.543436], [1.819059, 7.567928], [1.828502, 7.581972]]
  .map(([x, y]) => [x - 1.82 + lng0 + 0.01, y - 7.56 + lat0 - 0.03]);
await call("/areas", { project_id: p.id, name: "Fondo doppio", geojson: { type: "Polygon", coordinates: [DUP] }, area_ha: 560 }, tok);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1700, height: 950 } })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
const verts = () => page.locator(".marker-icon").count();
const row = (n) => page.locator("button[title^=\"Seleziona · trascina\"]", { hasText: n }).first();
try {
  await page.goto(URL); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3000);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(3500);
  await row("Campo 2").click(); await page.waitForTimeout(600);
  const v0 = await verts(); ok(v0 >= 4, `Area selezionata dall'elenco: ${v0} vertici`);
  await page.keyboard.press("Escape"); await page.waitForTimeout(500);
  ok((await verts()) === 0, "Esc: vertici spariti"); ok(await page.evaluate(() => document.activeElement === document.body), "Esc: nessun riquadro di fuoco");
  await page.screenshot({ path: path.join(SH, "esc_area.png") });
  ok(await row("Campo 1").isVisible() && await row("Campo 2").isVisible(), "I campi restano nell'elenco");
  // clic sulla mappa, poi Esc
  const poly = page.locator(".leaflet-overlay-pane path.leaflet-interactive");
  const bb = await poly.first().boundingBox(); await page.mouse.click(bb.x + bb.width / 4, bb.y + bb.height / 4); await page.waitForTimeout(700);
  ok((await verts()) >= 4, "Clic sulla mappa: area selezionata"); await page.keyboard.press("Escape"); await page.waitForTimeout(500);
  ok((await verts()) === 0, "Esc: deselezionata");
  await row("Fondo doppio").click(); await page.waitForTimeout(700);
  const cols = await page.locator(".leaflet-overlay-pane path.leaflet-interactive").evaluateAll((ps) => ps.map((x) => x.getAttribute("stroke")));
  ok((await verts()) >= 9 && !cols.some((c) => /^(#f00000(ff)?|red)$/i.test(c)), `Vertice doppio: bordo del suo colore (${[...new Set(cols)].join(", ")})`);
  await page.keyboard.press("Escape"); await page.waitForTimeout(500); ok((await verts()) === 0, "Esc: deselezionato anche questo");
  // tutte le pagine si aprono senza area selezionata
  for (const b of await page.locator("nav button[title], button[title]").locator("visible=true").all()) {
    const t = await b.getAttribute("title").catch(() => null);
    if (["Geometria", "Analisi", "Clima", "Rilievo", "Dighe", "Campi", "Irrigazione", "Fonte d'acqua", "Terraforming", "Drenaggio", "Impianti", "Pompaggio", "Tubazioni", "PV", "Infrastrutture", "Informazioni", "Finanziamento", "Esporta"].includes(t)) { await b.click().catch(() => {}); await page.waitForTimeout(350); }
  }
  ok(!errors.length, `Tutte le pagine si aprono senza area attiva ${errors.slice(0, 2).join(" | ")}`);
  await page.waitForTimeout(2500);
  ok((await call(`/projects/${p.id}/areas`, null, tok, "GET")).length === 3, "Campi salvati: 3");
  await row("Campo 1").click(); await page.waitForTimeout(500); ok((await verts()) >= 4, "Si può riselezionare");
} catch (e) { ok(false, e.message); } finally {
  await browser.close();
  await call(`/projects/${p.id}`, null, tok, "DELETE").catch(() => {}); await call(`/clients/${cl.id}`, null, tok, "DELETE").catch(() => {});
}
console.log(fail ? `✗ ${fail} controlli falliti` : "Tutto ok"); process.exit(fail ? 1 : 0);
