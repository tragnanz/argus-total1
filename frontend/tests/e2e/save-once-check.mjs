// Salvataggio del progetto: ricaricando a metà salvataggio o con due finestre aperte i campi non si duplicano,
// gli id restano gli stessi e colture e filari restano sul loro campo.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… node tests/e2e/save-once-check.mjs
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
const RUN = String(Date.now() % 100000), CN = `Sav ${RUN}`, PN = `Salva ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
const N = 8;
for (let i = 0; i < N; i++) await call("/areas", { project_id: p.id, name: `Campo ${i + 1}`, geojson: sq((i % 4) * 1100, Math.floor(i / 4) * 1100, 1000), area_ha: 100 }, tok);
const areas = () => call(`/projects/${p.id}/areas`, null, tok, "GET");
const idKey = (a) => a.map((x) => x.id).sort((x, y) => x - y).join(",");
const a0 = await areas(), id2 = a0.find((x) => x.name === "Campo 2").id;
await call(`/projects/${p.id}`, { settings: { field_plans: { [`a${id2}`]: { crop: "agrumi", az: 0, rowSp: 5, plantSp: 3, headland: 6 } }, crops: { base: ["agrumi"], fields: { [id2]: ["agrumi"] } } } }, tok, "PATCH");
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1700, height: 950 } });
const errors = [];
const open = async (page) => {
  page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
  await page.goto(URL); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3000);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(3000);
};
// un cambio qualsiasi che fa partire il salvataggio: colore del campo attivo
const change = async (page, i) => {
  await page.locator("button,span", { hasText: new RegExp(`^Campo ${i}$`) }).locator("visible=true").first().click(); await page.waitForTimeout(300);
  await page.locator('input[type="range"]').locator("visible=true").first().evaluate((el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(Math.abs(Number(el.value) - v) < 5 ? v + 15 : v));   // sempre un valore diverso da quello che c'è
    el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true })); }, 20 + (Date.now() % 60));
};
const isSave = (r) => (r.method() === "POST" && /\/api\/areas$/.test(r.url())) || (r.method() === "PUT" && /\/tree$/.test(r.url()));
try {
  const page = await ctx.newPage(); await open(page);
  // la rete vera è lenta: 120 ms a richiesta
  await page.route("**/api/**", async (r) => { await new Promise((s) => setTimeout(s, 120)); await r.continue().catch(() => {}); });
  const seen = [];
  for (const wait of [50, 400, 900, 1300, 2000]) {
    const req = page.waitForRequest(isSave, { timeout: 9000 }); await change(page, 1 + seen.length);
    await req; await page.waitForTimeout(wait);
    await page.reload(); await page.waitForTimeout(3500); seen.push((await areas()).length);
  }
  ok(seen.every((x) => x === N), `Ricaricando a metà salvataggio i campi restano ${N}: ${seen.join(", ")}`);
  const two = await ctx.newPage(); await open(two);
  await Promise.all([change(page, 6), change(two, 7)]); await page.waitForTimeout(7000);
  await Promise.all([change(page, 3), change(two, 4)]); await page.waitForTimeout(7000);
  const a1 = await areas();
  ok(a1.length === N, `Due finestre che salvano insieme: ${a1.length} campi`);
  ok(idKey(a1) === idKey(a0), "Gli id dei campi non cambiano");
  await two.close();
  const st = (await call(`/projects/${p.id}`, null, tok, "GET")).settings, now2 = a1.find((x) => x.name === "Campo 2")?.id;
  ok(st.field_plans?.[`a${now2}`]?.crop === "agrumi" && st.crops?.fields?.[now2]?.[0] === "agrumi", "Coltura e filari sempre sul loro campo");
  ok(!errors.length, `Nessun errore in pagina ${errors.slice(0, 2).join(" | ")}`);
} catch (e) { ok(false, e.message); } finally {
  await browser.close();
  await call(`/projects/${p.id}`, null, tok, "DELETE").catch(() => {}); await call(`/clients/${cl.id}`, null, tok, "DELETE").catch(() => {});
}
console.log(fail ? `✗ ${fail} controlli falliti` : "Tutto ok"); process.exit(fail ? 1 : 0);
