// Clic su un pivot: si seleziona il gruppo della SUA area; zone rosse visibili riaprendo il progetto (DEM sintetico a valli).
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=… node tests/e2e/pivot-group-check.mjs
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

const lat0 = 9.3, lng0 = 2.6, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
const sq = (x, y, w) => ({ type: "Polygon", coordinates: [[[0, 0], [w, 0], [w, w], [0, w], [0, 0]].map(([a, b]) => [lng0 + (x + a) / kx, lat0 + (y + b) / ky])] });
const rect = (x, y, w, h) => ({ type: "Polygon", coordinates: [[[0, 0], [w, 0], [w, h], [0, h], [0, 0]].map(([a, b]) => [lng0 + (x + a) / kx, lat0 + (y + b) / ky])] });
const RUN = String(Date.now() % 100000), CN = `Gruppo ${RUN}`, PN = `Aree ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
const A = await call("/areas", { project_id: p.id, name: "Area Ovest", geojson: sq(-2000, 0, 1700), area_ha: 289 }, tok);
const B = await call("/areas", { project_id: p.id, name: "Area Est", geojson: sq(0, 0, 1700), area_ha: 289 }, tok);
const piv = (x, y, r, f) => { const lng = lng0 + x / kx, lat = lat0 + y / ky; return { type: "Feature", properties: { kind: "pivot", connection: "pipe", center: [lng, lat], r, field: f },
  geometry: { type: "Polygon", coordinates: [Array.from({ length: 49 }, (_, i) => [lng + r * Math.cos(i * Math.PI / 24) / kx, lat + r * Math.sin(i * Math.PI / 24) / ky])] } }; };
const pts = [[420, 420], [1270, 420], [420, 1270], [1270, 1270]];
await call("/layers", { project_id: p.id, kind: "pivots", name: "P", data: { geojson: { type: "FeatureCollection", features: [...pts.map(([x, y]) => piv(x - 2000, y, 400, A.id)), ...pts.slice(0, 3).map(([x, y]) => piv(x, y, 400, B.id))] }, meta: { radius_m: 400 } } }, tok);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1900, height: 1100 } })).newPage();
const errors = []; let asked = ""; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => { asked = d.message(); d.accept(); });
const n = (q) => page.locator(q).count();
const props = async () => (await page.locator("body").innerText()).match(/Gruppo pivot[^\n]*/)?.[0] ?? "";
try {
  await page.goto(URL); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3000);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(7000);
  await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  const red = await n('path[fill="url(#argus-hatch-red)"]'); ok(red > 0, `Zone rosse visibili appena aperto il progetto: ${red}`);
  await page.locator('button[title="Impianti"]').first().click(); await page.waitForTimeout(700);
  const box = (await page.locator("[data-excluded-box]").innerText().catch(() => "")).replace(/\s*\n\s*/g, " | "); console.log("  " + box);
  ok(/Pendenza oltre/.test(box), "Riquadro delle zone rosse senza dover riposare i pivot");
  ok(/Rimaste sotto i cerchi dei pivot: [A-Z]\d/.test(box), "Dice quali pivot coprono la zona rossa");
  await page.screenshot({ path: path.join(SH, "pivot_group.png") });
  const lab = async (c) => { const el = page.locator(".pivot-label", { hasText: new RegExp(`^${c}`) }).first(); const b = await el.boundingBox(); await page.mouse.click(b.x + b.width / 2 - 45, b.y + b.height + 14); await page.waitForTimeout(500); };
  const codes = (await page.locator(".pivot-label").allInnerTexts()).map((x) => x.trim().slice(0, 2)); console.log("  codici " + codes);
  await lab("A1");
  ok(await n('path[stroke="#00d0ff"]') === 4 && /Area Ovest · 4/.test(await props()), `Primo clic: solo i 4 dell'area ovest (${await n('path[stroke="#00d0ff"]')}) · ${await props()}`);
  await lab("A3");
  ok(await n('path[stroke="#00d0ff"]') === 3 && /Area Est · 3/.test(await props()), `Clic su un pivot dell'altra area: il suo gruppo · ${await props()}`);
  await lab("A3"); ok(await n('path[stroke="#b23b1e"][fill="#f0b429"]') === 1, "Secondo clic: il singolo pivot");
  await page.keyboard.press("Escape"); await page.waitForTimeout(300); await lab("A3");
  await page.locator("[data-grp-all]").click(); await page.waitForTimeout(300); ok(await n('path[stroke="#00d0ff"]') === 7, "«Tutti i pivot» li seleziona tutti");
  await page.locator("[data-grp-field]").click(); await page.waitForTimeout(300);
  await page.locator("[data-del-all-pivots]").click(); await page.waitForTimeout(600);
  ok(/3 pivot di «Area Est»/.test(asked) && await n(".pivot-label") === 4, `Elimina: solo quelli dell'area · ${asked}`);
  ok(!errors.length, `Nessun errore in pagina ${errors.slice(0, 2).join(" | ")}`);
} catch (e) { ok(false, e.message); } finally {
  await browser.close();
  for (const l of await call(`/projects/${p.id}/layers`, null, tok, "GET").catch(() => [])) await call(`/layers/${l.id}`, null, tok, "DELETE").catch(() => {});
  await call(`/projects/${p.id}`, null, tok, "DELETE").catch(() => {}); await call(`/clients/${cl.id}`, null, tok, "DELETE").catch(() => {});
}
console.log(fail ? `✗ ${fail} controlli falliti` : "Tutto ok"); process.exit(fail ? 1 : 0);
