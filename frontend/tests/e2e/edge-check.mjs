// Effetto bordo (oasi) dei pivot: vento del sito, bordi esposti, portata maggiorata, archi sulla mappa,
// frangivento, bordo esposto nelle tre disposizioni.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=<cartella> node tests/e2e/edge-check.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import path from "node:path";
const URL = process.env.ARGUS_URL || "http://localhost:3124";
const API = (process.env.ARGUS_API || "http://localhost:8000") + "/api";
const SH = process.env.SHOTS || "/tmp";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
async function post(p, body, tok) {
  const r = await fetch(API + p, { method: "POST", headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.json();
}
const EMAIL = process.env.ARGUS_EMAIL || "edge-check@argus.test", PASS = process.env.ARGUS_PASSWORD || "Password123!";
const tok = (await post("/auth/login", { email: EMAIL, password: PASS }).catch(() => post("/auth/register", { email: EMAIL, password: PASS, organization_name: "Edge" }))).access_token;
// campo nel Gorgol (Mauritania): clima arido, vento da NE nella stagione secca
const AREA = [[-12.80, 16.10], [-12.77, 16.10], [-12.77, 16.13], [-12.80, 16.13], [-12.80, 16.10]];
const RUN = String(Date.now() % 100000), CN = `Bordo ${RUN}`, PN = `Gorgol bordo ${RUN}`;
const c = await post("/clients", { name: CN }, tok);
const p = await post("/projects", { name: PN, client_id: c.id }, tok);
await post("/areas", { project_id: p.id, name: "Area 1", geojson: { type: "Polygon", coordinates: [AREA] }, area_ha: 1060 }, tok);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1700, height: 950 } })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
const H = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__argusHydro)));
const paths = (col) => page.evaluate((col) => [...document.querySelectorAll(".leaflet-overlay-pane path")].filter((p) => p.getAttribute("stroke") === col).length, col);
try {
  await page.goto(URL); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3500);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(3000);
  await page.locator('[data-quick-step="pivot"]').click();
  await page.locator("text=/pivot su \\d+ aree/").first().waitFor({ timeout: 180000 }); await page.waitForTimeout(6000);   // + clima del sito
  if (!(await page.locator("[data-edge-box]").isVisible().catch(() => false))) { await page.locator('button[title="Impianti"]').first().click(); await page.waitForTimeout(1500); }
  await page.locator("[data-edge-box]").waitFor({ timeout: 30000 });
  await page.waitForFunction(() => /da .* m\/s/.test(document.querySelector("[data-edge-clim]")?.textContent ?? ""), null, { timeout: 60000 }).catch(() => {});
  const clim = (await page.locator("[data-edge-clim]").innerText()).replace(/\s+/g, " ");
  console.log("  " + clim);
  ok(/Vento del mese di punta da [A-Z]+ \(\d+°\) · [\d,]+ m\/s/.test(clim), "Vento del mese di punta dal clima del sito (NASA POWER, direzione e velocità)");
  ok(/\+20 %/.test(clim), "Clima arido: maggiorazione massima +20 %");
  const rows = await page.locator("[data-edge-row]").count();
  const tab = await page.locator("[data-edge-table]").innerText();
  console.log("  " + tab.split("\n").slice(0, 8).join(" | "));
  const plus = (tab.match(/\+[\d,]+ %/g) ?? []).length;
  ok(rows > 3 && plus > 0, `Tabella dei pivot: ${rows} righe, ${plus} con portata maggiorata`);
  const exp = [...tab.matchAll(/\n(\S+)\t(\d+) %/g)].map((m) => Number(m[2]));
  ok(exp.some((x) => x < 50) && exp.some((x) => x >= 50) || exp.every((x) => x === 100), `Pivot interni meno esposti di quelli di bordo (${exp.slice(0, 12).join(", ")} %)`);
  const h1 = await H(); const q1 = h1.flows.reduce((a, b) => a + b, 0);
  await page.locator("[data-edge-on]").uncheck(); await page.waitForTimeout(1500);
  const h0 = await H(); const q0 = h0.flows.reduce((a, b) => a + b, 0);
  ok(q1 > q0 * 1.005 && q1 < q0 * 1.2, `Portata totale dei pivot con l'effetto bordo: ${q0.toFixed(0)} → ${q1.toFixed(0)} l/s (+${((q1 / q0 - 1) * 100).toFixed(1)} %)`);
  await page.locator("[data-edge-on]").check(); await page.waitForTimeout(1200);
  const arcs = await paths("#f97316");
  ok(arcs > 0, `Archi esposti controvento sulla mappa: ${arcs}`);
  await page.locator("[data-windbreak]").check(); await page.waitForTimeout(1200);
  const wb = await paths("#15803d");
  ok(wb === arcs, `Frangivento disegnato sugli stessi archi: ${wb}`);
  await page.screenshot({ path: path.join(SH, "edge.png") });
  // disposizioni: km di bordo esposto
  await page.locator("[data-lay-sim]").waitFor({ timeout: 120000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelectorAll("[data-lay-exp]").length >= 3 && [...document.querySelectorAll("[data-lay-exp]")].every((x) => /km/.test(x.textContent ?? "")), null, { timeout: 240000 }).catch(() => {});
  const lay = await page.locator("[data-lay-exp]").allInnerTexts();
  ok(lay.length === 3 && lay.every((x) => /km/.test(x)), `Bordo esposto per disposizione: ${lay.join(" · ")}`);
} catch (e) { ok(false, "ERRORE " + e.message.slice(0, 300)); await page.screenshot({ path: path.join(SH, "edge_err.png") }).catch(() => {}); }
ok(!errors.length, `Nessun errore JS${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
await browser.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
