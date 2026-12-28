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
// Consumo d'acqua della coltura del campo (pagina Campi): giorno, settimana, stagione.
const AREA = [P(0, 0), P(800, 0), P(800, 1500), P(0, 1500), P(0, 0)].map(([x, y]) => [x, y]);
const RUN = String(Date.now() % 100000), CN = `Acqua ${RUN}`, PN = `Consumi ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
await call("/areas", { project_id: p.id, name: "Campo mais", geojson: { type: "Polygon", coordinates: [AREA] }, area_ha: 120 }, tok);
const eto = [60, 70, 100, 130, 160, 190, 210, 190, 140, 100, 70, 60], rain = [60, 55, 60, 55, 45, 30, 15, 25, 50, 70, 80, 70];
const z = Array(12).fill(1);
await call(`/projects/${p.id}`, { settings: { site_climate: { key: "x", data: { tmax: z, tmin: z, rh: z, wind: z, rs: z, eto_day: z, eto_month_mm: eto, rain_month_mm: rain, source: "prova" } } } }, tok, "PATCH");
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1700, height: 950 } })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
const num = (s) => Number(String(s).replace(/\./g, "").replace(",", "."));
try {
  await page.goto(URL); await page.waitForLoadState("networkidle").catch(() => {}); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3500);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(3000);
  await page.locator("span,div,button", { hasText: /^Campo mais$/ }).filter({ hasNot: page.locator(".leaflet-tooltip") }).locator("visible=true").first().click().catch(() => {}); await page.waitForTimeout(800);
  await page.locator('button[title="Campi"]').first().click(); await page.waitForTimeout(800);
  await page.locator("[data-field-crop]").selectOption("mais"); await page.waitForTimeout(1500);
  const box = page.locator("[data-water-use]");
  ok(await box.isVisible(), "Consumo d'acqua sotto la coltura");
  const txt = await box.innerText(); console.log("  " + txt.replace(/\s*\n\s*/g, " | "));
  // il clima è quello salvato nel progetto (l'app può averlo sostituito con quello vero di NASA POWER)
  const sc = (await call(`/projects/${p.id}`, null, tok, "GET")).settings?.site_climate?.data ?? {};
  const E = sc.eto_month_mm ?? eto, Rn = sc.rain_month_mm ?? rain; console.log(`  clima: ${sc.source}`);
  const eff = Number((/efficienza (\d+)%/.exec(txt) || [])[1]) / 100, re = Number((/− (\d+)% della pioggia/.exec(txt) || [])[1]) / 100;
  const g = E.map((e, i) => Math.max(0, e * 1.2 - Rn[i] * re) / eff);
  let best = -1, s0 = 0; for (let i = 0; i < 12; i++) { let a = 0; for (let j = 0; j < 5; j++) a += g[(i + j) % 12]; if (a > best) { best = a; s0 = i; } }
  const rows = await page.locator("[data-water-table] tbody tr").allInnerTexts();
  const cells = rows.map((r) => r.split("\t").map((x) => x.trim()));
  ok(cells.length === 4, "Righe: giorno di punta, settimana di punta, giorno medio, stagione");
  const seasonMm = num(cells[3][1]), seasonField = num(cells[3][3]);
  ok(Math.abs(seasonMm - best) < 0.6, `Stagione del mais (5 mesi più asciutti): ${seasonMm} mm, atteso ${best.toFixed(1)}`);
  ok(Math.abs(seasonField - best * 10 * 120) / (best * 1200) < 0.01, `Stagione sul campo di 120 ha: ${cells[3][3]} m³`);
  const dayMm = num(cells[0][1]), weekMm = num(cells[1][1]);
  ok(Math.abs(weekMm - dayMm * 7) < 0.5, `Settimana di punta = 7 × giorno di punta (${dayMm} → ${weekMm} mm)`);
  const pkI = [...Array(5).keys()].map((j) => (s0 + j) % 12).reduce((b, i) => (g[i] / [31,28,31,30,31,30,31,31,30,31,30,31][i] > g[b] / [31,28,31,30,31,30,31,31,30,31,30,31][b] ? i : b), s0);
  const MN = ["gennaio","febbraio","marzo","aprile","maggio","giugno","luglio","agosto","settembre","ottobre","novembre","dicembre"];
  ok(cells[0][0].includes(MN[pkI]), `Punta: «${cells[0][0]}» (atteso ${MN[pkI]})`);
  await page.locator("[data-season-start]").selectOption("4"); await page.locator("[data-season-n]").fill("6"); await page.waitForTimeout(800);
  const c2 = (await page.locator("[data-water-table] tbody tr").allInnerTexts())[3].split("\t");
  const exp2 = [3, 4, 5, 6, 7, 8].reduce((a, i) => a + g[i], 0);
  ok(/aprile → settembre, 6 mesi/.test(c2[0]) && Math.abs(num(c2[1]) - exp2) < 0.6, `Stagione scelta a mano: «${c2[0].trim()}» ${c2[1].trim()} mm (atteso ${exp2.toFixed(1)})`);
  await page.screenshot({ path: path.join(SH, "w1_consumo.png") });
  await page.waitForTimeout(2500);
  const pj = await call(`/projects/${p.id}`, null, tok, "GET");
  ok(Object.values(pj.settings?.crop_season ?? {}).some((v) => v.s === 4 && v.n === 6), "Stagione salvata nel progetto");
  ok(errors.length === 0, `Nessun errore JavaScript${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
} catch (e) { console.log("✗ ERRORE", e.message); fail++; }
await browser.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
