// Geometria › Separa un'area dal campo: dominio con un'area di manghi (che sborda un po') → due campi:
// i manghi ritagliati dentro il dominio e il resto con l'area dei manghi esclusa (i pivot la evitano).
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=<cartella> node tests/e2e/geo-separate-check.mjs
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
const P = (x, y) => [lng0 + x / kx, lat0 + y / ky];
const DOM = [P(0, 0), P(2000, 0), P(2000, 3000), P(0, 3000), P(0, 0)];               // 600 ha
const MANGO = [P(500, 2000), P(1500, 2000), P(1500, 3200), P(500, 3200), P(500, 2000)]; // 120 ha, 20 fuori dal dominio
const RUN = String(Date.now() % 100000), CN = `Sep ${RUN}`, PN = `Separa ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
await call("/areas", { project_id: p.id, name: "Domaine", geojson: { type: "Polygon", coordinates: [DOM] }, area_ha: 600 }, tok);
await call("/areas", { project_id: p.id, name: "Zone des manguiers", geojson: { type: "Polygon", coordinates: [MANGO] }, area_ha: 120 }, tok);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1700, height: 950 } })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
try {
  await page.goto(URL); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3500);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(3500);
  await page.locator("button,span", { hasText: /^Domaine$/ }).locator("visible=true").first().click(); await page.waitForTimeout(800);
  await page.locator('button[title="Geometria"]').first().click(); await page.waitForTimeout(600);
  ok(await page.locator("[data-geo-sep]").isVisible(), "Riquadro «Separa un'area dal campo»");
  const opts = await page.locator("[data-geo-sep-src] option").allInnerTexts();
  ok(opts.some((o) => /^Zone des manguiers · 120 ha$/.test(o)) && !opts.some((o) => /^Domaine/.test(o)), `Aree proposte: ${opts.join(" | ")}`);
  await page.locator("[data-geo-sep-src]").selectOption({ label: "Zone des manguiers · 120 ha" }); await page.waitForTimeout(200);
  ok(await page.locator("[data-geo-sep-drop]").isChecked(), "Di base l'area usata diventa il nuovo campo");
  await page.locator("[data-geo-sep-run]").click(); await page.waitForTimeout(1500);
  const msg = await page.locator("body").innerText();
  const m = msg.match(/«Domaine» resta intero; sotto ci sono due campi nuovi: «Zone des manguiers» \(([\d,]+) ha\) e «Domaine – intorno» \(([\d,]+) ha/);
  console.log("  " + (m ? m[0] : msg.slice(0, 200)));
  ok(m && Math.abs(Number(m[1].replace(",", ".")) - 100) < 1 && Math.abs(Number(m[2].replace(",", ".")) - 500) < 1, "Manghi ritagliati nel dominio: 100 ha; intorno 500 ha");
  const net = await page.locator("[data-geo-net]").innerText(); console.log("  " + net);
  ok(/lorda 600 ha · esclusa 100 ha · netta 500 ha/.test(net.replace(/\s+/g, " ")), "Il campo intorno tiene i manghi come area esclusa");
  ok(await page.locator("path.argus-excl").count() >= 1, "Area esclusa sulla mappa");
  const list = await page.locator("body").innerText();
  ok(/Domaine – intorno/.test(list) && /Zone des manguiers/.test(list) && /AREA\s*Domaine\s*·/.test(list), "Elenco campi: «Domaine» intero con sotto «Domaine – intorno» e «Zone des manguiers»");
  await page.screenshot({ path: path.join(SH, "sep_1.png") });
  await page.waitForTimeout(6000);   // salvataggio automatico
  const areas = await call(`/projects/${p.id}/areas`, null, tok, "GET");
  console.log("  aree salvate: " + areas.map((a) => `${a.name} ${Math.round(a.area_ha)} ha`).join(", "));
  const dom = areas.find((a) => a.name === "Domaine"), ri = areas.find((a) => a.name === "Domaine – intorno"), mg = areas.filter((a) => a.name === "Zone des manguiers");
  ok(areas.length === 3 && dom && ri && mg.length === 1 && Math.abs(mg[0].area_ha - 100) < 2, "Nel progetto: il Domaine intero, «Domaine – intorno» e i manghi ritagliati (l'area originale da 120 ha tolta)");
  ok(ri?.parent_area_id === dom?.id && mg[0]?.parent_area_id === dom?.id, "I due campi nuovi sono figli del Domaine");
  // nuovo campo di agrumi disegnato dentro il campo
  {
    await page.locator("button,span", { hasText: /^Domaine – intorno$/ }).locator("visible=true").first().click(); await page.waitForTimeout(800);
    if (!(await page.locator("[data-geometry]").isVisible())) { await page.locator('button[title="Geometria"]').first().click(); await page.waitForTimeout(500); }
    ok(await page.locator("[data-geo-newfield]").isVisible() && await page.locator("[data-geo-newfield-crop]").inputValue() === "agrumi", "Riquadro «Nuovo campo con un'altra coltura», agrumi di base");
    const fb = await page.evaluate(() => { let best = null; for (const el of document.querySelectorAll("path.leaflet-interactive")) { const b = el.getBoundingClientRect(); if (!best || b.width * b.height > best.width * best.height) best = { x: b.x, y: b.y, width: b.width, height: b.height }; } return best; });
    await page.locator("[data-geo-newfield-draw]").click(); await page.waitForTimeout(500);
    for (const [fx, fy] of [[0.1, 0.75], [0.4, 0.75], [0.4, 0.92], [0.1, 0.92], [0.1, 0.75]]) { await page.mouse.click(fb.x + fb.width * fx, fb.y + fb.height * fy); await page.waitForTimeout(300); }
    await page.waitForTimeout(1200);
    const L2 = await page.locator("body").innerText();
    ok(/Domaine – intorno – Agrumi/.test(L2), "Campo «… – Agrumi» creato dentro il campo");
    await page.locator("button,span", { hasText: /^Domaine – intorno – Agrumi$/ }).locator("visible=true").first().click(); await page.waitForTimeout(800);
    await page.locator('button[title="Campi"]').first().click(); await page.waitForTimeout(1200);
    const cropV = await page.locator("[data-field-crop]").inputValue().catch(() => "");
    ok(cropV === "agrumi", `Coltura del campo nuovo: ${cropV}`);
    await page.screenshot({ path: path.join(SH, "sep_agrumi.png") });
  }
  ok(!errors.length, "Nessun errore JS" + (errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""));
} catch (e) { console.log("✗ ERRORE", e.message); fail++; await page.screenshot({ path: path.join(SH, "sep_err.png") }).catch(() => {}); }
await browser.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
