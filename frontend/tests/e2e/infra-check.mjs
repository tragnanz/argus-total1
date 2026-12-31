// Infrastrutture › Edifici: dimensionamento da colture e superfici, posa sulla mappa, spostamento, Esc, salvataggio, documenti.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=… node tests/e2e/infra-check.mjs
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
const RUN = String(Date.now() % 100000), CN = `Infra ${RUN}`, PN = `Edifici ${RUN}`;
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
try {
  await page.goto(URL); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await open();
  const hm = await val('[data-infra-ha="mais"]'), ha = await val('[data-infra-ha="agrumi"]'); console.log(`  ettari: mais ${hm}, agrumi ${ha}`);
  ok(Math.abs(Number(hm.replace(",", ".")) - 150.8) < 1 && Number(ha.replace(",", ".")) > 40, "Ettari presi da pivot e filari del progetto");
  const ids = await page.locator("[data-infra-b]").evaluateAll((e) => e.map((x) => x.dataset.infraB)); console.log("  " + ids.join(", "));
  for (const id of ids) console.log("   · " + (await B2(id).innerText()).replace(/\s+/g, " "));
  ok(["grain", "shed", "cold", "fert", "mach", "office", "staff"].every((k) => ids.includes(k)) && !ids.includes("pack") && !ids.includes("box"), "Nessuna lavorazione: granaglie, tettoia, celle e servizi");
  const per = async (id) => (await B2(id).locator("[data-infra-for]").innerText().catch(() => "")); ok(await per("grain") === "Mais" && await per("cold") === "Agrumi" && await per("shed") === "Agrumi" && !(await per("office")), "Ogni edificio dice per quale coltura serve");
  await page.locator("[data-infra-prm-open]").click(); await page.locator("[data-infra-proc]").check(); await page.waitForTimeout(300); ok(await n('[data-infra-b="pack"]') === 1, "Lavorazione attivabile in seguito");
  await page.locator("[data-infra-proc]").uncheck(); await page.waitForTimeout(300); ok(await n('[data-infra-b="pack"]') === 0, "e di nuovo esclusa");
  const g0 = await m2("grain"); await page.locator('[data-infra-y="mais"]').fill("18"); await page.waitForTimeout(500);
  ok((await m2("grain")) > g0 * 1.8, `Raddoppiando la resa cresce il magazzino: ${g0} → ${await m2("grain")} m²`);
  await page.locator('[data-infra-y="mais"]').fill("9"); await page.waitForTimeout(300);
  await page.locator("[data-infra-addcrop]").selectOption("medica"); await page.waitForTimeout(400); ok(await n('[data-infra-b="hay"]') === 1, "Aggiunta l'erba medica: compare il fienile");
  await page.locator("[data-infra-placeall]").click(); await page.waitForTimeout(300);
  await page.mouse.click(1060, 420); await page.waitForTimeout(1200);
  const nb = await n("path.argus-build"); ok(nb === (await n("[data-infra-b]")), `Posizionati tutti con un clic: ${nb}`);
  await page.waitForTimeout(2500); await page.screenshot({ path: path.join(SH, "infra_all.png") });
  await page.locator("path.argus-build").first().click(); await page.waitForTimeout(500);
  ok(await n(".argus-build-grip") === 1 && await n("[data-infra-az]") === 1, "Clic su un edificio: selezionato, con orientamento");
  const gb = await page.locator(".argus-build-grip").boundingBox(); await page.mouse.move(gb.x + 9, gb.y + 9); await page.mouse.down(); await page.mouse.move(gb.x + 60, gb.y + 40, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(500);
  for (let i = 0; i < 6 && !(await n(".argus-build-tag")); i++) { await page.locator(".leaflet-control-zoom-out").click(); await page.waitForTimeout(450); }
  ok(await n(".argus-build-tag") === 1, "Da lontano: una sola etichetta · " + (await txt(".argus-build-tag").catch(() => ""))); await page.screenshot({ path: path.join(SH, "infra_far.png") });
  await page.locator('[data-infra-b="office"] [data-infra-place]').click(); await page.locator('[data-infra-b="office"] [data-infra-place]').click();
  { const q = await page.locator(".pivot-label").first().boundingBox(); await page.mouse.click(q.x + q.width / 2 - 30, q.y + q.height + 8); } await page.waitForTimeout(700);
  ok(await n("[data-infra-under]") === 1, "Trascinato sotto un pivot: avvisa · " + (await txt("[data-infra-under]").catch(() => "")));
  await page.keyboard.press("Escape"); await page.waitForTimeout(400); ok(await n(".argus-build-grip") === 0, "Esc: deselezionato");
  await page.waitForTimeout(2500); await open();
  ok(await n("path.argus-build") === nb, `Riaprendo il progetto ci sono ancora: ${await n("path.argus-build")}`);
  await page.locator('[data-infra-tab="roads"]').click(); await page.waitForTimeout(300); ok(await page.locator("[data-road-mode]").isVisible(), "Le strade restano nella loro scheda");
  // progetto esecutivo: capitolo degli edifici e tabella nel computo
  await page.locator('[title="Esporta"]').first().click(); await page.waitForTimeout(800);
  const [prj] = await Promise.all([page.waitForEvent("download", { timeout: 240000 }), page.locator('button:has-text("Progetto esecutivo completo")').click()]);
  const zd = path.join(SH, "infra_zip"); fs.rmSync(zd, { recursive: true, force: true }); fs.mkdirSync(zd, { recursive: true }); cp.execFileSync("unzip", ["-q", "-o", await prj.path(), "-d", zd]);
  const zf = fs.readdirSync(zd), tx = cp.execFileSync("pdftotext", ["-layout", path.join(zd, zf.find((f) => f.endsWith(".pdf"))), "-"]).toString();
  ok(/Edifici e centro aziendale/.test(tx) && /Magazzino granaglie/.test(tx) && /Uffici/.test(tx), "Progetto esecutivo: capitolo degli edifici"); console.log(tx.slice(tx.lastIndexOf("Edifici e centro aziendale")).slice(0, 2600));
  const xd = path.join(zd, "x"); cp.execFileSync("unzip", ["-q", "-o", path.join(zd, zf.find((f) => f.endsWith("_computo.xlsx"))), "-d", xd]);
  ok(/Magazzino granaglie/.test(cp.execFileSync("cat", [...fs.readdirSync(path.join(xd, "xl/worksheets")).filter((f) => f.endsWith(".xml")).map((f) => path.join(xd, "xl/worksheets", f)), ...(fs.existsSync(path.join(xd, "xl/sharedStrings.xml")) ? [path.join(xd, "xl/sharedStrings.xml")] : [])]).toString()), "Computo .xlsx: tabella degli edifici");
  ok(!errors.length, `Nessun errore in pagina ${errors.slice(0, 2).join(" | ")}`);
} catch (e) { ok(false, e.message); } finally {
  await browser.close();
  for (const l of await call(`/projects/${p.id}/layers`, null, tok, "GET").catch(() => [])) await call(`/layers/${l.id}`, null, tok, "DELETE").catch(() => {});
  await call(`/projects/${p.id}`, null, tok, "DELETE").catch(() => {}); await call(`/clients/${cl.id}`, null, tok, "DELETE").catch(() => {});
}
console.log(fail ? `✗ ${fail} controlli falliti` : "Tutto ok"); process.exit(fail ? 1 : 0);
