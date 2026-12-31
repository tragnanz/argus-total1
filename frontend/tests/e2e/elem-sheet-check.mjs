// Clic su ogni elemento (pivot, lago, invaso, edificio, filari, fonte, presa, diga): scheda con «Tavola costruttiva PDF» e PDF con inquadramento, disegni e computo.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=… node tests/e2e/elem-sheet-check.mjs
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import path from "node:path";
import cp from "node:child_process";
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
const lat0 = 9.3, lng0 = 2.6, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540, P = (x, y) => [lng0 + x / kx, lat0 + y / ky];
const poly = (q) => ({ type: "Polygon", coordinates: [[...q, q[0]].map(([x, y]) => P(x, y))] });
const rect = (x, y, w, h) => poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
const RUN = String(Date.now() % 100000), CN = `Tavole ${RUN}`, PN = `Elementi ${RUN}`, PD = `Dighe ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok), p2 = await call("/projects", { name: PD, client_id: cl.id }, tok);
const A = await call("/areas", { project_id: p.id, name: "Mais", geojson: rect(-1700, 0, 1700, 1700), area_ha: 289 }, tok);
const B = await call("/areas", { project_id: p.id, name: "Agrumeto", geojson: rect(300, 0, 700, 700), area_ha: 49 }, tok);
await call("/areas", { project_id: p2.id, name: "Piana", geojson: poly([[-1500, 2500], [1500, 2500], [1500, 4000], [-1500, 4000]]), area_ha: 450 }, tok);
const piv = (x, y, r, f) => { const c = P(x, y); return { type: "Feature", properties: { kind: "pivot", connection: "pipe", center: c, r, field: f, gun: 15 }, geometry: { type: "Polygon", coordinates: [Array.from({ length: 49 }, (_, i) => P(x + r * Math.cos(i * Math.PI / 24), y + r * Math.sin(i * Math.PI / 24)))] } }; };
await call("/layers", { project_id: p.id, kind: "pivots", name: "P", data: { geojson: { type: "FeatureCollection", features: [piv(-1280, 420, 400, A.id), piv(-430, 420, 400, A.id), piv(-430, 1270, 400, A.id)] }, meta: { radius_m: 400 } } }, tok);
await call("/layers", { project_id: p.id, kind: "waters", name: "W", data: { items: [
  { geojson: poly([[350, 900], [1200, 800], [2300, 930], [2500, 1700], [1500, 2100], [500, 1700]]), kind: "basin", role: "lake", name: "Lago A", depth_m: 2 },
  { geojson: rect(1100, 400, 160, 110), kind: "basin", role: "pond", name: "Vasca 1", depth_m: 3 }] } }, tok);
const at = (x, y) => { const [lng, lat] = P(x, y); return { lat, lng }; };
await call(`/projects/${p.id}`, { settings: { crops: { base: ["mais"], fields: { [B.id]: ["agrumi"] } }, field_plans: { [`a${B.id}`]: { crop: "agrumi", az: 0, rowSp: 5, plantSp: 3, headland: 6 } },
  fonte: { pt: P(-1900, 1500), route: null, type: "fiume", qmax: 0, hours: 20, range: 4, sed: false, energy: "rete", drive: "el", monthly: null, sectors: 0 } } }, tok, "PATCH");
// terzo progetto: pivot con tubazione da un fiume → stazione sulla presa
const p3 = await call("/projects", { name: `Presa ${RUN}`, client_id: cl.id }, tok), F = await call("/areas", { project_id: p3.id, name: "Riva", geojson: rect(0, 0, 1000, 1000), area_ha: 100 }, tok);
await call("/layers", { project_id: p3.id, kind: "pivots", name: "P", data: { geojson: { type: "FeatureCollection", features: [piv(500, 500, 400, F.id), { type: "Feature", properties: { kind: "pipe", field: F.id }, geometry: { type: "LineString", coordinates: [P(-300, 500), P(500, 500)] } }] }, meta: { radius_m: 400 } } }, tok);
await call("/layers", { project_id: p3.id, kind: "waters", name: "W", data: { items: [{ geojson: { type: "LineString", coordinates: [P(-300, -300), P(-300, 500), P(-300, 1300)] }, kind: "river", name: "Fiume" }] } }, tok);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1900, height: 1100 }, acceptDownloads: true })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
const n = (q) => page.locator(q).count(), esc = async () => { await page.keyboard.press("Escape"); await page.waitForTimeout(500); };
const open = async (pn) => { await page.goto(URL); await page.waitForTimeout(3000);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${pn}"))`).selectOption({ label: pn }); await page.waitForTimeout(4500); };
const get = async (k, sel, re, pages) => {
  const b = page.locator(sel).first(); if (!(await b.count())) { await page.screenshot({ path: path.join(SH, `elem_${k}_ko.png`) }); return ok(false, `${k}: pulsante della tavola assente`); }
  await page.screenshot({ path: path.join(SH, `elem_${k}.png`) });
  const dl = page.waitForEvent("download", { timeout: 90000 }).catch(() => null); await b.click(); const d = await dl;
  if (!d) { await page.screenshot({ path: path.join(SH, `elem_${k}_ko.png`) }); return ok(false, `${k}: PDF non scaricato`); }
  const f = path.join(SH, `elem_${k}.pdf`); await d.saveAs(f); const t = cp.execFileSync("pdftotext", ["-layout", f, "-"]).toString(), np = Number(/Pages:\s+(\d+)/.exec(cp.execFileSync("pdfinfo", [f]).toString())[1]);
  const miss = re.filter((x) => !new RegExp(x.source, "i").test(t)); ok(!miss.length && np >= pages && !/NaN|undefined|Infinity/.test(t) && !/€/.test(t), `${k}: ${d.suggestedFilename()} · ${np} pagine${miss.length ? " · manca " + miss.join(" ") : ""}`); await page.waitForTimeout(400);
};
const BTN = (k) => `[data-elem-card="${k}"] [data-elem-pdf]`;
try {
  await page.goto(URL); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await open(PN); await esc();
  { const q = await page.locator(".pivot-label").first().boundingBox(); await page.mouse.click(q.x + q.width / 2, q.y + q.height + 14); await page.waitForTimeout(700); }
  await get("pivot", BTN("pivot"), [/Inquadramento/, /Composizione delle campate/, /Torre tipo/, /COMPUTO|Computo/, /Piazzola/], 4);
  await esc(); ok(!(await n("[data-elem-card]")), "Esc: scheda chiusa");
  for (const [i, k] of [[0, "lago"], [1, "vasca"]]) { await page.locator('path[fill="#0ea5e9"]').nth(i).click(); await page.waitForTimeout(700); await get(k, BTN("lake"), [/Pianta/, /Sezione A-A/, /Profondità media/, i ? /Telo impermeabile/ : /Specchio d'acqua esistente/], 2); await esc(); }
  ok(!(await n("[data-elem-card]")), "Esc: scheda del lago chiusa");
  // filari: proprietà dell'area
  await page.locator('button[title^="Seleziona · trascina"]', { hasText: "Agrumeto" }).first().click(); await page.waitForTimeout(700);
  await get("filari", '[data-elem-pdf="field"]', [/Sesto d'impianto/, /Ala gocciolante/, /Piante per ettaro/], 2); await esc();
  // edifici
  await page.locator('button[title="Infrastrutture"]').first().click(); await page.waitForTimeout(500); await page.locator('[data-infra-tab="build"]').click(); await page.waitForTimeout(500);
  await page.locator("[data-infra-placeall]").click(); await page.waitForTimeout(300); await page.mouse.click(1060, 330); await page.waitForTimeout(1500);
  const ids = await page.locator("[data-infra-b]").evaluateAll((e) => e.map((x) => x.dataset.infraB)); console.log("  " + ids.join(", "));
  for (let i = 0, N = await n("path.argus-build"); i < N; i++) { await esc(); await page.locator("path.argus-build").nth(i).click({ force: true }); await page.waitForTimeout(500); await get(`edificio${i}`, BTN("build"), [/Sezione A-A/, /Prospetto/, /Superficie coperta/, /Calcestruzzo/], 2); }
  await esc(); ok(!(await n("[data-elem-card]")), "Esc: scheda dell'edificio chiusa");
  // fonte d'acqua
  await open(PN); await esc();
  await page.locator('button[title="Fonte d\'acqua"]').first().click(); await page.waitForTimeout(6000); await page.screenshot({ path: path.join(SH, "elem_fonte0.png") });
  const src = page.locator('.leaflet-marker-icon:has-text("≈")').first(); if (await src.count()) { await src.click({ force: true }); await page.waitForTimeout(700); }
  await get("fonte", BTN("source"), [/Stazione di pompaggio/, /Inquadramento/], 3); await esc();
  // stazione sulla presa
  await open(`Presa ${RUN}`); await esc(); const tp = page.locator("[data-tap]").first(); await page.screenshot({ path: path.join(SH, "elem_presa0.png") }); await tp.click({ force: true }).catch(() => {}); await page.waitForTimeout(700);
  await get("presa", '[data-tap-card] [data-elem-pdf]', [/Stazione di pompaggio 1/, /Inquadramento/, /Computo materiali/], 3); await esc();
  // diga
  await open(PD); await page.locator('button[title="Dighe"]').first().click(); await page.waitForTimeout(700); await page.locator("[data-dam-run]").click();
  await page.locator("[data-dam-site]").first().waitFor({ timeout: 120000 }); await page.waitForTimeout(1000);
  await get("diga", BTN("dam"), [/Sezione maestra/, /Sezione lungo l'asse/, /Pianta del corpo diga/, /Taglione/, /Rilevato compattato/], 4);
  ok(!errors.length, `Nessun errore in pagina ${errors.slice(0, 2).join(" | ")}`);
} catch (e) { ok(false, e.message); } finally {
  await browser.close();
  for (const q of [p, p2, p3]) { for (const l of await call(`/projects/${q.id}/layers`, null, tok, "GET").catch(() => [])) await call(`/layers/${l.id}`, null, tok, "DELETE").catch(() => {}); await call(`/projects/${q.id}`, null, tok, "DELETE").catch(() => {}); }
  await call(`/clients/${cl.id}`, null, tok, "DELETE").catch(() => {});
}
console.log(fail ? `✗ ${fail} controlli falliti` : "Tutto ok"); process.exit(fail ? 1 : 0);
