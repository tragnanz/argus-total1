// Dighe: posizione del troppo pieno con lo scolo (consigliata, altra sponda, punto sulla mappa) e idroelettrico.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=… node tests/e2e/spill-check.mjs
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
const EMAIL = process.env.ARGUS_EMAIL || "dams-check@argus.test", PASS = "Password123!";
const tok = (await call("/auth/login", { email: EMAIL, password: PASS }).catch(() => call("/auth/register", { email: EMAIL, password: PASS, organization_name: "Dighe" }))).access_token;
const lat0 = 9.3, lng0 = 2.6, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
const P = (x, y) => [lng0 + x / kx, lat0 + y / ky];
const AREA = [P(-1500, 2500), P(1500, 2500), P(1500, 4000), P(-1500, 4000), P(-1500, 2500)];
const RUN = String(Date.now() % 100000), CN = `Dighe ${RUN}`, PN = `Invasi ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
await call("/areas", { project_id: p.id, name: "Piana", geojson: { type: "Polygon", coordinates: [AREA] }, area_ha: 450 }, tok);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1700, height: 950 } })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
try {
  await page.goto(URL); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3500);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(3500);
  await page.locator('button[title="Dighe"]').first().click(); await page.waitForTimeout(600); await page.locator("[data-farm-water-tot]").waitFor({ timeout: 60000 }); await page.locator("[data-dam-run]").click();
  await page.locator("[data-dam-detail]").first().waitFor({ timeout: 120000 }); await page.waitForTimeout(800);
  ok(/posizione da scegliere/.test(await page.locator("[data-dam-spill-line]").innerText()), "Scheda del sito: troppo pieno da scegliere"); console.log("  " + (await page.locator("[data-dam-hydro-line]").innerText().catch(() => "nessun consiglio idroelettrico")));
  await page.locator("[data-dam-spill-open]").click(); await page.waitForTimeout(500);
  const earth = async () => Number(/lungo [\d.]+ m[^)]*\)\s*([\d.]+) m³/.exec((await page.locator("[data-dam-sim-earth-table]").innerText()).replace(/\s+/g, " "))?.[1].replace(/\./g, ""));
  const e0 = await earth();
  await page.locator("[data-dam-spill-run]").click(); await page.locator("[data-dam-spill-best]").waitFor({ timeout: 60000 }); await page.waitForTimeout(800);
  const opts = await page.locator("[data-dam-spill-opt]").allInnerTexts(); opts.forEach((o) => console.log("   · " + o.replace(/\s+/g, " ")));
  ok(opts.length >= 2 && await page.locator("[data-dam-spill-best]").count() === 1 && await page.locator('[data-dam-spill-opt][aria-checked="true"] [data-dam-spill-best]').count() === 1, `${opts.length} posizioni, scelta quella consigliata`);
  ok(await page.locator("path.argus-dam-spill").count() === 1, "Scolo disegnato sulla mappa"); const e1 = await earth(); ok(e1 > 0 && e1 !== e0, `Scavo dal profilo vero: ${e0} → ${e1} m³`);
  console.log("  " + await page.locator("[data-dam-spill-txt]").innerText()); await page.screenshot({ path: path.join(SH, "spill1.png") });
  await page.locator("[data-dam-spill]").screenshot({ path: path.join(SH, "spill_card.png") }); await page.locator("[data-dam-hydro]").screenshot({ path: path.join(SH, "hydro_card.png") }); console.log("  " + (await page.locator("[data-dam-hydro]").innerText()).replace(/\s+/g, " "));
  const p0 = await page.locator("path.argus-dam-spill").getAttribute("d"); await page.locator('[data-dam-spill-opt][aria-checked="false"]').first().click(); await page.waitForTimeout(500);
  ok(await page.locator("path.argus-dam-spill").getAttribute("d") !== p0, "Scelta l'altra sponda: lo scolo si sposta sulla mappa");
  await page.locator("[data-dam-spill-w]").fill("20"); await page.waitForTimeout(400); ok((await earth()) !== e1, "Soglia più larga: cambia lo scavo");
  // punto scelto: accanto all'estremità della diga
  const ax = await page.locator("path.argus-dam-axis").first().boundingBox(); await page.locator("[data-dam-spill-pick]").click(); await page.mouse.click(ax.x - 25, ax.y + ax.height / 2); await page.waitForTimeout(4000);
  const picked = await page.locator('[data-dam-spill-opt="M"]').count(); console.log("  punto a mano: " + (picked ? (await page.locator('[data-dam-spill-opt="M"]').innerText()).replace(/\s+/g, " ") : await page.locator("text=/Il punto è dentro|non trova una discesa/").innerText().catch(() => "?")));
  ok(picked === 1, "Punto scelto sulla mappa aggiunto alle posizioni");
  const [d] = await Promise.all([page.waitForEvent("download", { timeout: 90000 }), page.locator('[data-elem-pdf="dam"]').click()]); await d.saveAs(path.join(SH, "spill_dam.pdf"));
  await page.waitForTimeout(3000); await page.reload(); await page.waitForTimeout(6000); await page.locator('button[title="Dighe"]').first().click(); await page.waitForTimeout(800); await page.locator('[data-dam-page="sim"]').click(); await page.waitForTimeout(600);
  ok(await page.locator("[data-dam-spill-opt]").count() >= 3, "Riaprendo il progetto la scelta resta");
  ok(!errors.length, `Nessun errore in pagina ${errors.slice(0, 2).join(" | ")}`);
} catch (e) { ok(false, e.message); await page.screenshot({ path: path.join(SH, "spill_ko.png") }); } finally {
  await browser.close();
  for (const l of await call(`/projects/${p.id}/layers`, null, tok, "GET").catch(() => [])) await call(`/layers/${l.id}`, null, tok, "DELETE").catch(() => {});
  await call(`/projects/${p.id}`, null, tok, "DELETE").catch(() => {}); await call(`/clients/${cl.id}`, null, tok, "DELETE").catch(() => {});
}
console.log(fail ? `✗ ${fail} controlli falliti` : "Tutto ok"); process.exit(fail ? 1 : 0);
