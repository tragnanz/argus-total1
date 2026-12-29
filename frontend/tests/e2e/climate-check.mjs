// Pagina Campi: consigli di impianto per vigneti e frutteti (orientamento, capezzagne interne per la raccolta,
// capezzagna di testata, maglia frangivento dal vento del sito, impollinazione).
// Uso: ARGUS_URL=… ARGUS_API=… SHOTS=<cartella> node tests/e2e/plan-advice-check.mjs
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
const EMAIL = process.env.ARGUS_EMAIL || "plan-check@argus.test", PASS = "Password123!";
const tok = (await call("/auth/login", { email: EMAIL, password: PASS }).catch(() => call("/auth/register", { email: EMAIL, password: PASS, organization_name: "Plan" }))).access_token;
// campo 1.500 × 800 m ruotato di 60° (lato lungo verso ENE), vicino a Foggia
const lat0 = 41.46, lng0 = 15.55, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540, a = 60 * Math.PI / 180;
const P = (x, y) => { const X = x * Math.cos(a) + y * Math.sin(a), Y = -x * Math.sin(a) + y * Math.cos(a); return [lng0 + X / kx, lat0 + Y / ky]; };
// Pagina Clima (come «Avanzate › Clima e fabbisogno» di Ceres), con Open-Meteo simulato.
const AREA = [P(0, 0), P(1500, 0), P(1500, 1500), P(0, 1500), P(0, 0)];
const RUN = String(Date.now() % 100000), CN = `Clima ${RUN}`, PN = `Zona ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
await call("/areas", { project_id: p.id, name: "Campo clima", geojson: { type: "Polygon", coordinates: [AREA] }, area_ha: 225 }, tok);
// 10 anni giornalieri sintetici: stagione delle piogge da maggio a ottobre, ET₀ più alta a marzo-aprile
const time = [], et0 = [], pr = [], tm = [], tx = [], tn = [], rad = [], ws = [], wg = [], wd = [], wc = [];
const y2 = new Date().getFullYear() - 1;
for (let y = y2 - 9; y <= y2; y++) for (let d = new Date(Date.UTC(y, 0, 1)); d.getUTCFullYear() === y; d = new Date(d.getTime() + 864e5)) {
  const m = d.getUTCMonth(), doy = Math.floor((d - Date.UTC(y, 0, 1)) / 864e5);
  time.push(d.toISOString().slice(0, 10));
  et0.push(+(4.5 + 1.5 * Math.cos((doy - 90) / 365 * 2 * Math.PI)).toFixed(2));
  const wet = m >= 4 && m <= 9; pr.push(wet && doy % 3 === 0 ? 18 + (doy % 7) : 0);
  tm.push(27 + 2 * Math.cos((doy - 80) / 365 * 2 * Math.PI)); tx.push(33); tn.push(21); rad.push(18);
  ws.push(m < 3 ? 3.2 : 2.1); wg.push(m === 4 ? 21 : 14); wd.push(m < 4 ? 45 : 225); wc.push(wet && doy % 20 === 0 ? 95 : 3);
}
const OM = { daily: { time, et0_fao_evapotranspiration: et0, precipitation_sum: pr, temperature_2m_mean: tm, temperature_2m_max: tx, temperature_2m_min: tn, shortwave_radiation_sum: rad, wind_speed_10m_mean: ws, wind_gusts_10m_max: wg, wind_direction_10m_dominant: wd, weather_code: wc } };
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1700, height: 1000 } })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
let omCalls = 0;
await page.route("https://archive-api.open-meteo.com/**", (r) => { omCalls++; r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(OM) }); });
try {
  await page.goto(URL); await page.waitForLoadState("networkidle").catch(() => {}); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3500);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(3000);
  const order = await page.evaluate(() => document.querySelector('button[title="Analisi"]')?.nextElementSibling?.getAttribute("title"));
  ok(order === "Clima", `Menu: «${order}» subito dopo Analisi`);
  await page.locator('button[title="Clima"]').first().click(); await page.waitForTimeout(500);
  await page.locator("[data-climate-load]").click();
  await page.locator("[data-climate-table]").waitFor({ timeout: 30000 });
  ok(omCalls === 1, `Clima scaricato da Open-Meteo (${omCalls} richiesta)`);
  const stats = await page.locator("[data-climate-stats]").innerText(); console.log("  " + stats.replace(/\s*\n\s*/g, " | "));
  const rainY = pr.reduce((a, b) => a + b, 0) / 10, et0Y = et0.reduce((a, b) => a + b, 0) / 10;
  const num = (s) => Number(String(s).replace(/\./g, "").replace(",", "."));
  const m1 = /([\d.,]+) mm\s*\|?\s*Pioggia annua/.exec(stats.replace(/\n/g, " ")), m2 = /([\d.,]+) mm\s*\|?\s*ET₀ annua/.exec(stats.replace(/\n/g, " "));
  ok(m1 && Math.abs(num(m1[1]) - rainY) <= 2, `Pioggia annua ${m1?.[1]} mm (attesa ${rainY.toFixed(0)})`);
  ok(m2 && Math.abs(num(m2[1]) - et0Y) <= 2, `ET₀ annua ${m2?.[1]} mm (attesa ${et0Y.toFixed(0)})`);
  ok(await page.locator("[data-climate-table] tbody tr").count() === 13 && await page.locator("[data-climate-chart] rect").count() === 12, "Tabella mensile e grafico pioggia/ET₀");
  const wind = await page.locator("[data-climate-wind]").innerText();
  ok(/NE|SW/.test(wind) && /Giorni di temporale/.test(wind), "Vento e temporali");
  ok(/Rischio temporali/.test(await page.locator("[data-climate-risk]").innerText()) && /Irrigatori consigliati/.test(await page.locator("[data-climate-risk]").innerText()), "Rischi e irrigatori consigliati");
  await page.locator("[data-climate-crop]").selectOption("mais");
  await page.locator("[data-climate-sow]").selectOption("11"); await page.waitForTimeout(400);
  const dem = await page.locator("[data-climate-demand-stats]").innerText(); console.log("  mais da novembre: " + dem.replace(/\s*\n\s*/g, " | "));
  const net = num((/([\d.,]+) mm\s*Fabbisogno netto/.exec(dem.replace(/\n/g, " ")) || [])[1] || 0);
  ok(net > 300, `Fabbisogno netto in stagione secca: ${net} mm`);
  const pk = await page.locator("[data-climate-peak]").innerText(); console.log("  " + pk.replace(/\s*\n\s*/g, " | "));
  ok(/ETc di picco/.test(pk) && /Fabbisogno netto di picco/.test(pk), "Picco settimanale");
  const cal = await page.locator("[data-climate-cal-stats]").innerText(); console.log("  " + cal.replace(/\s*\n\s*/g, " | "));
  ok(/145 mm/.test(cal) && /Turno di punta/.test(cal), "Calendario irriguo: TAW 145 mm (medio impasto, radici 1 m)");
  await page.screenshot({ path: path.join(SH, "c1_clima.png"), fullPage: false });
  await page.waitForTimeout(3000);
  const pj = await call(`/projects/${p.id}`, null, tok, "GET");
  ok(pj.settings?.zone_climate?.et0?.length === 12 && pj.settings?.climate_cfg?.crop === "mais" && pj.settings?.climate_cfg?.sow === 11, "Clima e scelte salvati nel progetto");
  await page.reload(); await page.waitForTimeout(4000);
  await page.locator('button[title="Clima"]').first().click(); await page.waitForTimeout(500);
  ok(await page.locator("[data-climate-table]").isVisible() && omCalls === 1, "Riaperto il progetto: clima già pronto, senza riscaricarlo");
  ok(errors.length === 0, `Nessun errore JavaScript${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
} catch (e) { console.log("✗ ERRORE", e.message); fail++; }
await browser.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
