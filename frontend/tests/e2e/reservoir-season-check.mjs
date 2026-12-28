// Vasca della Fonte d'acqua dimensionata su tutta la stagione dei campi (copia del progetto Shendi, presa sul Nilo).
// Uso: ARGUS_URL=… ARGUS_API=… SHOTS=<cartella> node tests/e2e/reservoir-season-check.mjs
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import cp from "node:child_process";
import fs from "node:fs";
import path from "node:path";
const URL = process.env.ARGUS_URL || "http://localhost:3124";
const API = (process.env.ARGUS_API || "http://localhost:8011") + "/api";
const SH = process.env.SHOTS || "/tmp";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
async function post(p, body, tok, method = "POST") {
  const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.json();
}
const PIV = [[33.66495,16.72285],[33.66476,16.71761],[33.66457,16.71237],[33.66437,16.70713],[33.66418,16.70189],[33.66398,16.69665],[33.66379,16.69141],[33.66981,16.70694],[33.66961,16.7017],[33.66942,16.69646],[33.66922,16.69122],[33.66903,16.68598],[33.66884,16.68075],[33.66864,16.67551],[33.66845,16.67027],[33.66825,16.66503],[33.67524,16.70676],[33.67505,16.70152],[33.67486,16.69628],[33.67466,16.69104],[33.67447,16.6858],[33.67388,16.67008],[33.6735,16.6596],[33.6733,16.65436],[33.67311,16.64912],[33.68049,16.70133],[33.68029,16.69609],[33.6801,16.69085],[33.68592,16.70114],[33.68573,16.6959],[33.69136,16.70095],[33.69116,16.69571],[33.69097,16.69047],[33.69641,16.69029],[33.69621,16.68505]];
const AREA = [[33.66123,16.72604],[33.65902,16.68545],[33.66554,16.68561],[33.66559,16.6592],[33.66702,16.65913],[33.66705,16.64415],[33.67447,16.64385],[33.67979,16.66464],[33.67447,16.6806],[33.68554,16.69153],[33.69824,16.67936],[33.7058,16.68693],[33.694,16.70205],[33.69005,16.70727],[33.68129,16.70884],[33.66795,16.71393],[33.6688,16.72586],[33.66123,16.72604]];
const PRESA = [33.5952, 16.7821];   // Nilo, ~13,6 km a ovest dei pivot (rete GEOGLOWS)
const circ = (lng, lat, r) => Array.from({ length: 33 }, (_, i) => { const t = (i * 2 * Math.PI) / 32; return [lng + (r * Math.sin(t)) / (111320 * Math.cos((lat * Math.PI) / 180)), lat + (r * Math.cos(t)) / 110540]; });
const RUN = String(Date.now() % 100000);
const EMAIL = process.env.ARGUS_EMAIL || "shendi-check@argus.test", PASS = process.env.ARGUS_PASSWORD || "Password123!";
const tok = (await post("/auth/login", { email: EMAIL, password: PASS }).catch(() => post("/auth/register", { email: EMAIL, password: PASS, organization_name: "Shendi" }))).access_token;
const c = await post("/clients", { name: `Vasca ${RUN}` }, tok);
const p = await post("/projects", { name: `Vasca stagionale ${RUN}`, client_id: c.id }, tok);
const a = await post("/areas", { project_id: p.id, name: "Area 1", geojson: { type: "Polygon", coordinates: [AREA] }, area_ha: 1785 }, tok);
await post("/layers", { project_id: p.id, kind: "pivots", name: "Pivot", data: { geojson: { type: "FeatureCollection", features: PIV.map(([x, y]) => ({ type: "Feature",
  properties: { kind: "pivot", connection: "canal", phase: 1, field: a.id, center: [x, y], r: 281 }, geometry: { type: "Polygon", coordinates: [circ(x, y, 281)] } })) },
  meta: { n_pivots: 35, radius_m: 280, net_ha: 868.2, safety_m: 20 } } }, tok);
await post(`/projects/${p.id}`, { settings: { pivot_brand: "starpivot", span_vmax: 3, crops: { base: ["canna"], fields: {} }, solar_pv: { wp: 550, k: 1.6, batt: 0, off: 6 },
  fonte: { pt: PRESA, route: null, type: "fiume", qmax: 0, hours: 24, range: 4, sed: true, energy: "rete", drive: "el", monthly: null, sectors: 0 } } }, tok, "PATCH");

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
const download = async (click) => { const [d] = await Promise.all([page.waitForEvent("download", { timeout: 240000 }), click()]); return d; };
const num = (s) => Number(String(s).replace(/[^\d,]/g, "").replace(",", "."));
try {
  await page.goto(URL); await page.waitForLoadState("networkidle").catch(() => {}); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3500);
  await page.locator(`select:has(option:text-is("Vasca ${RUN}"))`).last().selectOption({ label: `Vasca ${RUN}` }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("Vasca stagionale ${RUN}"))`).last().selectOption({ label: `Vasca stagionale ${RUN}` }); await page.waitForTimeout(6000);
  await page.locator('button[title="Fonte d\'acqua"]').first().click(); await page.waitForTimeout(1500);
  await page.locator("[data-res-mode]").waitFor({ timeout: 120000 });
  const before = await page.locator("[data-dist]").locator("..").innerText().catch(() => "");
  await page.locator('[data-res-mode-opt="season"]').click(); await page.waitForTimeout(800);
  await page.locator("[data-res-mode] [data-farm-water-tot]").waitFor({ timeout: 60000 });
  const tot = num(await page.locator("[data-res-mode] [data-farm-water-tot]").innerText());
  const line = (await page.locator("[data-res-season]").first().innerText().catch(() => "")).replace(/\s+/g, " ");
  console.log("  " + line);
  const m = /Vasca stagionale: ([\d.]+) m³ = stagione dei campi ([\d.]+) m³ \+ evaporazione ([\d.]+) m³/.exec(line);
  ok(!!m, "Vasca stagionale negli schemi della Fonte d'acqua");
  if (m) {
    ok(Math.abs(num(m[2]) - tot) <= 1, `Stagione dei campi uguale al riepilogo (${m[2]} m³)`);
    ok(Math.abs(num(m[1]) - num(m[2]) - num(m[3])) <= 2 && num(m[3]) > 0, `Volume = stagione + evaporazione (${m[1]} m³)`);
  }
  await page.locator('[data-res-mode-opt="days"]').click(); await page.waitForTimeout(800);
  ok(!(await page.locator("[data-res-season]").count()), "Tornando ai giorni di scorta la vasca torna giornaliera");
  await page.locator('[data-res-mode-opt="season"]').click(); await page.waitForTimeout(5000);
  const pj = await post(`/projects/${p.id}`, null, tok, "GET").catch(async () => (await fetch(API + `/projects/${p.id}`, { headers: { Authorization: `Bearer ${tok}` } })).json());
  ok(pj.settings?.fonte?.resMode === "season", `Modo della vasca salvato nel progetto (${JSON.stringify(pj.settings?.fonte ?? pj).slice(0, 160)})`);
  ok(errors.length === 0, `Nessun errore JavaScript${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
} catch (e) { console.log("✗ ERRORE", e.message); fail++; }
await browser.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
