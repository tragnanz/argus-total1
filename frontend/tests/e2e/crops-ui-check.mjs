// Ogni menu di colture, in ogni pagina, deve elencare tutte le colture di Argus.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=… node tests/e2e/crops-ui-check.mjs
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import path from "node:path";
import cp from "node:child_process";
import fs from "node:fs";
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

const lat0 = 9.3, lng0 = 2.6, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
const sq = (x, y, w) => ({ type: "Polygon", coordinates: [[[0, 0], [w, 0], [w, w], [0, w], [0, 0]].map(([a, b]) => [lng0 + (x + a) / kx, lat0 + (y + b) / ky])] });
const rect = (x, y, w, h) => ({ type: "Polygon", coordinates: [[[0, 0], [w, 0], [w, h], [0, h], [0, 0]].map(([a, b]) => [lng0 + (x + a) / kx, lat0 + (y + b) / ky])] });
const RUN = String(Date.now() % 100000), CN = `Colture ${RUN}`, PN = `Edifici ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
const A = await call("/areas", { project_id: p.id, name: "Mais", geojson: sq(-1700, 0, 1700), area_ha: 289 }, tok);
const B = await call("/areas", { project_id: p.id, name: "Agrumeto", geojson: sq(300, 0, 700), area_ha: 49 }, tok);
const piv = (x, y, r, f) => { const lng = lng0 + x / kx, lat = lat0 + y / ky; return { type: "Feature", properties: { kind: "pivot", connection: "pipe", center: [lng, lat], r, field: f },
  geometry: { type: "Polygon", coordinates: [Array.from({ length: 49 }, (_, i) => [lng + r * Math.cos(i * Math.PI / 24) / kx, lat + r * Math.sin(i * Math.PI / 24) / ky])] } }; };
await call("/layers", { project_id: p.id, kind: "pivots", name: "P", data: { geojson: { type: "FeatureCollection", features: [piv(-1280, 420, 400, A.id), piv(-430, 420, 400, A.id), piv(-430, 1270, 400, A.id)] }, meta: { radius_m: 400 } } }, tok);
await call(`/projects/${p.id}`, { settings: { crops: { base: ["mais"], fields: { [B.id]: ["agrumi"] } }, field_plans: { [`a${B.id}`]: { crop: "agrumi", az: 0, rowSp: 5, plantSp: 3, headland: 6 } } } }, tok, "PATCH");
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1900, height: 1100 } })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
const n = (q) => page.locator(q).count(), txt = (q) => page.locator(q).first().innerText();
const open = async () => { await page.goto(URL); await page.waitForTimeout(3000);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(4000);
  await page.keyboard.press("Escape"); await page.locator('button[title="Infrastrutture"]').first().click(); await page.waitForTimeout(500);
  await page.locator('[data-infra-tab="build"]').click(); await page.waitForTimeout(500); };
const val = (q) => page.locator(q).inputValue();
const B2 = (id) => page.locator(`[data-infra-b="${id}"]`);
const m2 = async (id) => Number((await B2(id).innerText()).replace(/\s+/g, " ").match(/([\d.]+) m²/)[1].replace(/\./g, ""));
// clima giornaliero finto (Benin centrale: pioggia da aprile a ottobre, un giorno ogni quattro)
let geo = 0; await page.route("**/nominatim.openstreetmap.org/reverse**", (r) => (geo++ ? r.fulfill({ json: { address: { country_code: "bj" } } }) : r.fulfill({ status: 429, body: "" })));
await page.route("**/archive-api.open-meteo.com/**", (r) => { const y2 = new Date().getFullYear() - 1, R = [1, 10, 56, 68, 103, 133, 170, 182, 199, 124, 12, 1], E = [5.2, 5.6, 5.6, 5.2, 4.7, 4.1, 3.5, 3.3, 3.7, 4.2, 4.8, 5];
  const d = { time: [], et0_fao_evapotranspiration: [], precipitation_sum: [], temperature_2m_max: [], temperature_2m_min: [] };
  for (let q = Date.UTC(y2 - 9, 0, 1), i = 0; q <= Date.UTC(y2, 11, 31); q += 864e5, i++) { const t = new Date(q), m = t.getUTCMonth(); d.time.push(t.toISOString().slice(0, 10)); d.et0_fao_evapotranspiration.push(E[m]); d.precipitation_sum.push(i % 4 ? 0 : (R[m] / 7.6) * (0.7 + 0.06 * (t.getUTCFullYear() - y2 + 9))); d.temperature_2m_max.push(33); d.temperature_2m_min.push(22); }
  return r.fulfill({ json: { daily: d } }); });
const ALL = [...fs.readFileSync(new globalThis.URL("../../src/app/page.tsx", import.meta.url), "utf8").split("const CROP_LIST")[1].split("\n];")[0].matchAll(/label: "([^"]+)"/g)].map((m) => m[1]);
const pickB = async () => { await page.locator('button[title="Geometria"]').first().click(); await page.waitForTimeout(400); await page.locator('.nabu-panel, aside, div').locator('text=/^Agrumeto/').last().click({ timeout: 5000 }).catch(async () => { const b = await page.locator('.field-label:has-text("Agrumeto")').first().boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height + 12); }); await page.waitForTimeout(700); };
try {
  await page.goto(URL); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok); await open();
  await page.locator('[data-infra-tab="build"]').click(); const seen = new Set();
  // menu a tendina con «Mais» fra le voci e gruppi di pulsanti colture
  const look = async (where) => { const L = await page.evaluate((all) => { const out = [];
      for (const s of document.querySelectorAll("select")) { const o = [...s.options].map((x) => x.textContent.split(" · ")[0].split(" (Kc")[0].replace(/^\+ /, "").trim()); if (o.includes("Mango") || o.includes("Mais")) out.push({ id: Object.keys(s.dataset).join() || "menu", o }); }
      const b = [...document.querySelectorAll("button[aria-pressed]")].map((x) => x.textContent.trim()).filter((x) => all.includes(x)); if (b.length) out.push({ id: "pulsanti", o: b }); return out; }, ALL);
    for (const { id, o } of L) { if (seen.has(id)) continue; seen.add(id); const miss = ALL.filter((x) => !o.includes(x)); const pres = id === "infraAddcrop" ? ["Mais", "Agrumi"] : /[Nn]ewfield/.test(id) ? ["Altro"] : []; const m2 = miss.filter((x) => !pres.includes(x)); ok(!m2.length, `${where} · ${id}: ${o.filter((x) => ALL.includes(x)).length} colture${m2.length ? " · mancano " + m2.join(", ") : ""}`); } };
  await look("Infrastrutture");
  const tabs = ["Geometria", "Analisi", "Clima", "Rilievo", "Dighe", "Campi", "Irrigazione", "Fonte d'acqua", "Terraforming", "Drenaggio", "Impianti", "Pompaggio", "Tubazioni", "PV", "Informazioni", "Finanziamento", "Esporta"];
  for (const sel of [false, true]) { if (sel) { await page.keyboard.press("Escape"); await pickB(); await page.waitForTimeout(700); }
    for (const x of tabs) { const b = page.locator(`button[title="${x}"]`).first(); if (!(await b.count())) { console.log("  (nessuna pagina «" + x + "»)"); continue; } await b.click(); await page.waitForTimeout(700);
      if (x === "Clima" && await n("[data-climate-load]")) { await page.locator("[data-climate-load]").click(); await page.waitForTimeout(2500); }
      await look(x); } }
  for (const x of ["Analisi", "Campi", "Irrigazione"]) { await page.locator(`button[title="${x}"]`).first().click(); await page.waitForTimeout(500); const b = page.locator("button[aria-pressed]", { hasText: /^Mais$/ }).locator("visible=true"); if (await b.count()) { await b.first().scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(SH, "chips.png") }); console.log("  pulsanti in " + x); break; } }
  // calendario: ciclo, semina, raccolta; correzione a mano, salvataggio e ritorno ai consigliati
  { const M = '[data-cal-crop="mais"]'; const irr = async () => { if (!(await page.locator(M).locator("visible=true").first().isVisible())) await page.locator('button[title="Irrigazione"]').first().click(); await page.waitForTimeout(700); }; await irr(); console.log("   " + (await page.locator(M).locator("visible=true").first().innerText()).replace(/\s+/g, " ").slice(0, 60));
    ok(await page.locator(M).locator("visible=true").first().locator('[data-cal="days"]').inputValue() === "125", "Mais in Benin: ciclo di 125 giorni"); const h0 = await page.locator(M).locator("visible=true").first().locator('[data-cal="harvest"]').innerText();
    await page.locator(M).locator("visible=true").first().locator('[data-cal="sow"]').selectOption("7"); await page.locator(M).locator("visible=true").first().locator('[data-cal="days"]').fill("100"); await page.waitForTimeout(400);
    const h1 = await page.locator(M).locator("visible=true").first().locator('[data-cal="harvest"]').innerText(); ok(h1 === "ottobre", `Semina a luglio, 100 giorni: raccolta ${h0} → ${h1}`); await page.locator(M).locator("visible=true").first().scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(SH, "cal.png") });
    await page.waitForTimeout(3000); await open(); await irr(); ok(await page.locator(M).locator("visible=true").first().locator('[data-cal="days"]').inputValue() === "100", "Riaprendo il progetto il calendario resta");
    await page.locator(M).locator("visible=true").first().locator("[data-cal-reset]").click(); await page.waitForTimeout(300); ok(await page.locator(M).locator("visible=true").first().locator('[data-cal="days"]').inputValue() === "125", "Ritorno ai valori consigliati"); await pickB(); }
  // actinidia, avocado e banano nel campo: sesto d'impianto e rese
  await page.keyboard.press("Escape"); await pickB(); await page.locator('button[title="Campi"]').first().click(); await page.waitForTimeout(700);
  if (!(await n("[data-field-crop]"))) { await page.locator('button[title="Irrigazione"]').first().click(); await page.waitForTimeout(700); }
  for (const [k, l] of [["ananas", "Ananas"], ["avocado", "Avocado"], ["banano", "Banana"], ["riso", "Riso"], ["frumento", "Frumento"], ["sorgo", "Sorgo"], ["anacardio", "Anacardio"], ["papaya", "Papaya"], ["cotone", "Cotone"], ["manioca", "Manioca"], ["patata", "Patata"], ["pomodoro_ind", "Pomodoro da industria"], ["pomodoro_tav", "Pomodoro da tavola"], ["actinidia", "Actinidia (kiwi)"]]) { await page.locator("[data-field-crop]").first().selectOption(k); await page.waitForTimeout(900); await page.locator('button[title="Infrastrutture"]').first().click(); await page.locator('[data-infra-tab="build"]').click(); await page.waitForTimeout(400);
    if (!(await n(`[data-infra-ha="${k}"]`))) { await page.locator("[data-infra-addcrop]").selectOption(k); await page.waitForTimeout(300); } ok(await n(`[data-infra-ha="${k}"]`) === 1, `${l}: in Edifici, ${await val(`[data-infra-ha="${k}"]`).catch(() => "—")} ha`); if (!(await n("[data-yield]"))) await page.locator("[data-yield-open]").click(); await page.locator(`[data-yield-row="${k}"]`).waitFor({ timeout: 30000 }); console.log("   " + (await txt(`[data-yield-row="${k}"]`)).replace(/\s+/g, " "));
    if (k === "ananas") { await page.locator(`[data-yield-row="${k}"]`).click(); await page.waitForTimeout(200); console.log("   " + (await txt("[data-yield-detail]")).replace(/\n/g, " | ")); await page.screenshot({ path: path.join(SH, "crops.png") }); } await page.locator('button[title="Campi"]').first().click(); await page.waitForTimeout(500); if (!(await n("[data-field-crop]"))) await page.locator('button[title="Irrigazione"]').first().click(); await page.waitForTimeout(500); }
  ok(!errors.length, "Nessun errore in pagina " + errors.slice(0, 2).join(" | "));
} catch (e) { fail++; console.log("✗ " + e.message.slice(0, 500)); await page.screenshot({ path: path.join(SH, "crops_err.png") }); } finally {
  await browser.close();
  for (const l of await call(`/projects/${p.id}/layers`, null, tok, "GET").catch(() => [])) await call(`/layers/${l.id}`, null, tok, "DELETE").catch(() => {});
  await call(`/projects/${p.id}`, null, tok, "DELETE").catch(() => {}); await call(`/clients/${cl.id}`, null, tok, "DELETE").catch(() => {});
}
console.log(fail ? `✗ ${fail} controlli falliti` : "Tutto ok"); process.exit(fail ? 1 : 0);
