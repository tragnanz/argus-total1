// Clic su una diga salvata (corpo o invaso): si seleziona la diga, non il campo che la contiene.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… node tests/e2e/dam-click-check.mjs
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
const rect = (x, y, w, h) => ({ type: "Polygon", coordinates: [[[0, 0], [w, 0], [w, h], [0, h], [0, 0]].map(([a, b]) => [lng0 + (x + a) / kx, lat0 + (y + b) / ky])] });
const RUN = String(Date.now() % 100000), CN = `Clic ${RUN}`, PN = `Diga ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
const A = await call("/areas", { project_id: p.id, name: "Fondo", geojson: sq(0, 0, 2000), area_ha: 400 }, tok);
await call("/layers", { project_id: p.id, kind: "waters", name: "W", data: { items: [
  { geojson: rect(300, 300, 600, 500), kind: "basin", role: "pond", name: "Diga D7", dam: 7, depth_m: 2, area_ha: 30, ownerArea: A.id },
  { geojson: rect(300, 1300, 400, 300), kind: "basin", role: "lake", name: "Lago A", depth_m: 2, area_ha: 12, ownerArea: A.id }] } }, tok);
await call("/layers", { project_id: p.id, kind: "styles", name: "S", data: { levels: { [A.id]: "area" }, excl: { [A.id]: [{ name: "Rilevato Diga D7", dam: 7, geom: rect(920, 200, 90, 700) }] } } }, tok);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1700, height: 950 } })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
const verts = () => page.locator(".marker-icon").count();
const row = () => page.locator('button[title^="Seleziona · trascina"]', { hasText: "Fondo" }).first();
const box = (sel) => page.locator(sel).first().boundingBox();
const mid = async (sel, fy = 0.5) => { const b = await box(sel); await page.mouse.click(b.x + b.width / 2, b.y + b.height * fy); await page.waitForTimeout(800); };
const LAKE = 'path[fill="#0ea5e9"]', BODY = 'path[fill="#b45309"]';
const onlyDam = async (n, m) => ok((await verts()) === 0 && (await page.locator(`[data-geo-lake="${n}"].ring-2`).count()) === 1 && (await page.locator(`[data-left-lake="${n}"].ring-1`).count()) === 1, m);
try {
  await page.goto(URL); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3000);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(3500);
  await row().click(); await page.waitForTimeout(600); ok((await verts()) >= 4, "Campo selezionato");
  await mid(BODY, 0.25); await onlyDam(0, "Clic sul corpo della diga: selezionata la diga, campo lasciato");
  await page.screenshot({ path: path.join(SH, "dam_click.png") });
  await page.keyboard.press("Escape"); await page.waitForTimeout(500);
  ok(!(await page.locator(".ring-2[data-geo-lake]").count()) && !(await page.locator(".ring-1[data-left-lake]").count()) && !(await verts()), "Esc: niente di selezionato");
  await mid(LAKE, 0.3); await onlyDam(0, "Clic sull'invaso della diga: selezionata la diga");
  await row().click(); await page.waitForTimeout(600); await mid(LAKE, 0.3); await onlyDam(0, "Anche con il campo già selezionato");
  await page.locator(LAKE).nth(1).click(); await page.waitForTimeout(700); await onlyDam(1, "Clic su un lago: selezionato il lago");
  const b = await box(BODY); await page.mouse.click(b.x + b.width * 5, b.y + b.height / 2); await page.waitForTimeout(800);
  ok((await verts()) >= 4, "Clic sul campo fuori dalla diga: selezionato il campo");
  await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  await page.locator('button[title="Dighe"]').first().click(); await page.waitForTimeout(700);
  await mid(BODY, 0.25); ok((await verts()) === 0, "Pagina Dighe: il clic sulla diga non seleziona il campo");
  ok(!errors.length, `Nessun errore in pagina ${errors.slice(0, 2).join(" | ")}`);
} catch (e) { ok(false, e.message); } finally {
  await browser.close();
  for (const l of await call(`/projects/${p.id}/layers`, null, tok, "GET").catch(() => [])) await call(`/layers/${l.id}`, null, tok, "DELETE").catch(() => {});   // SQLite riusa gli id
  await call(`/projects/${p.id}`, null, tok, "DELETE").catch(() => {}); await call(`/clients/${cl.id}`, null, tok, "DELETE").catch(() => {});
}
console.log(fail ? `✗ ${fail} controlli falliti` : "Tutto ok"); process.exit(fail ? 1 : 0);
