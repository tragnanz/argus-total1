// Grafica dei pivot come in Ceres: braccio, campate con le lunghezze, tracce delle torri; etichetta di Argus; link cliente.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=… node tests/e2e/pivot-style-check.mjs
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
const RUN = String(Date.now() % 100000), CN = `Stile ${RUN}`, PN = `Pivot ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
const A = await call("/areas", { project_id: p.id, name: "Fondo", geojson: sq(0, 0, 1700), area_ha: 289 }, tok);
const piv = (x, y, r, o = {}) => { const lng = lng0 + x / kx, lat = lat0 + y / ky; return { type: "Feature", properties: { kind: "pivot", connection: "pipe", center: [lng, lat], r, field: A.id, ...o },
  geometry: { type: "Polygon", coordinates: [Array.from({ length: 49 }, (_, i) => [lng + r * Math.cos(i * Math.PI / 24) / kx, lat + r * Math.sin(i * Math.PI / 24) / ky])] } }; };
await call("/layers", { project_id: p.id, kind: "pivots", name: "P", data: { geojson: { type: "FeatureCollection", features: [piv(420, 420, 401), piv(1270, 420, 296), piv(420, 1270, 401, { deg: 180, az: 90 }), piv(1270, 1270, 90)] }, meta: { radius_m: 400 } } }, tok);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1900, height: 1100 } });
const page = await ctx.newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
try {
  await page.goto(URL); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3000);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(4000);
  await page.keyboard.press("Escape"); await page.waitForTimeout(500);
  const n = (q) => page.locator(q).count();
  ok(await n('path[stroke="#2ee0a0"]') === 4, "Cerchi verdi come in Ceres");
  ok(await n("path.pv-struct") >= 6, `Braccio e torri disegnati: ${await n("path.pv-struct")} tracciati`);
  ok((await page.locator(".pivot-label").allInnerTexts()).some((x) => /ha\s*\d+ l\/s/.test(x) && /^[A-Z]\d/.test(x.trim())), "Etichetta di Argus invariata");
  await page.screenshot({ path: path.join(SH, "pivot_far.png"), clip: { x: 560, y: 280, width: 760, height: 540 } });
  await page.mouse.move(940, 560); await page.mouse.wheel(0, -120); await page.waitForTimeout(1200);
  const sp = await page.locator(".pv-span").allInnerTexts(); console.log("  campate: " + sp.join(" · "));
  ok(sp.length >= 10 && sp.every((x) => /^\d+,\d$/.test(x)), "Lunghezza scritta su ogni campata");
  await page.screenshot({ path: path.join(SH, "pivot_style.png"), clip: { x: 340, y: 60, width: 1150, height: 1000 } });
  // il clic sul braccio va al pivot
  const b = await page.locator('path[stroke="#2ee0a0"]').first().boundingBox();
  await page.mouse.click(b.x + b.width * 0.68, b.y + b.height * 0.4); await page.waitForTimeout(500);
  ok(await n('path[stroke="#00d0ff"]') > 0, "Clic sul braccio: pivot selezionati");
  await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  await page.locator('[data-mv="spans"]').click(); await page.waitForTimeout(300);
  ok(!(await page.locator("path.pv-struct").first().isVisible()), "Vista mappa: campate spegnibili");
  await page.locator('[data-mv="spans"]').click();
  for (let i = 0; i < 4; i++) { await page.locator(".leaflet-control-zoom-out").click(); await page.waitForTimeout(450); }
  ok(!(await n(".pv-span")), "Da lontano le misure spariscono");
  // link di sola lettura: stessa grafica
  const sh = await call(`/projects/${p.id}/share`, {}, tok).catch((e) => { console.log("  " + e.message); return null; });
  const token = sh?.token ?? (typeof sh?.url === "string" ? sh.url.split("/").pop() : null);
  if (token) { await page.goto(`${URL}/view/${token}`); await page.waitForTimeout(6000);
    ok(await n("path.pv-struct") >= 6 && await n('path[stroke="#2ee0a0"]') >= 4, "Link cliente: stessa grafica");
    await page.screenshot({ path: path.join(SH, "pivot_view.png") }); }
  ok(!errors.length, `Nessun errore in pagina ${errors.slice(0, 2).join(" | ")}`);
} catch (e) { ok(false, e.message); } finally {
  await browser.close();
  for (const l of await call(`/projects/${p.id}/layers`, null, tok, "GET").catch(() => [])) await call(`/layers/${l.id}`, null, tok, "DELETE").catch(() => {});
  await call(`/projects/${p.id}`, null, tok, "DELETE").catch(() => {}); await call(`/clients/${cl.id}`, null, tok, "DELETE").catch(() => {});
}
console.log(fail ? `✗ ${fail} controlli falliti` : "Tutto ok"); process.exit(fail ? 1 : 0);
