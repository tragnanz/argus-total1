// Progetto esecutivo con le dighe: relazione con il capitolo «Dighe, invasi e laghi» (dati, movimenti terra,
// superfici) e computo .xlsx con i movimenti terra delle dighe.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… node tests/e2e/dams-export-check.mjs  (backend con il DEM a valli)
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import cp from "node:child_process";
const URL = process.env.ARGUS_URL || "http://localhost:3124";
const API = (process.env.ARGUS_API || "http://localhost:8000") + "/api";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
async function call(p, body, tok, method = "POST") {
  const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.json();
}
const EMAIL = process.env.ARGUS_EMAIL || "dams-export@argus.test", PASS = "Password123!";
const tok = (await call("/auth/login", { email: EMAIL, password: PASS }).catch(() => call("/auth/register", { email: EMAIL, password: PASS, organization_name: "Dighe" }))).access_token;
const lat0 = 9.3, lng0 = 2.6, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
const P = (x, y) => [lng0 + x / kx, lat0 + y / ky];
const AREA = [P(-1500, 2500), P(1500, 2500), P(1500, 4000), P(-1500, 4000), P(-1500, 2500)];
const RUN = String(Date.now() % 100000), CN = `DigheX ${RUN}`, PN = `InvasiX ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
await call("/areas", { project_id: p.id, name: "Piana", geojson: { type: "Polygon", coordinates: [AREA] }, area_ha: 450 }, tok);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1700, height: 950 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
const download = async (click) => { const [d] = await Promise.all([page.waitForEvent("download", { timeout: 240000 }), click()]); return d; };
try {
  await page.goto(URL); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3500);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(3500);
  await page.locator('button[title="Dighe"]').first().click(); await page.waitForTimeout(600);
  await page.locator("[data-farm-water-tot]").waitFor({ timeout: 30000 });
  await page.locator("[data-dam-run]").click();
  await page.locator("[data-dam-need-res]").waitFor({ timeout: 120000 }); await page.waitForTimeout(500);
  await page.locator("[data-dam-save-all]").click(); await page.waitForTimeout(800);
  const nSaved = await page.locator("[data-left-lake]").count();
  ok(nSaved > 0, `Dighe salvate: ${nSaved}`);
  await page.locator('button:has-text("disponi")').first().click(); await page.waitForTimeout(6000);
  await page.locator('[title="Esporta"]').first().click(); await page.waitForTimeout(800);
  const prj = await download(() => page.locator('button:has-text("Progetto esecutivo completo")').click());
  const zdir = fs.mkdtempSync(path.join(os.tmpdir(), "argus-dz-"));
  cp.execFileSync("unzip", ["-q", "-o", await prj.path(), "-d", zdir]);
  const zf = fs.readdirSync(zdir), pdfF = zf.find((f) => f.endsWith(".pdf")), xlF = zf.find((f) => f.endsWith("_computo.xlsx"));
  const txt = cp.execFileSync("pdftotext", ["-layout", path.join(zdir, pdfF), "-"]).toString();
  if (process.env.ARGUS_SAVE_PRJ_PDF) fs.copyFileSync(path.join(zdir, pdfF), process.env.ARGUS_SAVE_PRJ_PDF);
  const i = txt.indexOf("Dighe, invasi e laghi", txt.indexOf("Dighe, invasi e laghi") + 1);
  console.log(txt.slice(Math.max(0, i), i + 2600).split("\n").filter((l) => l.trim()).slice(0, 45).join("\n"));
  ok(/Dighe, invasi e laghi/.test(txt) && /Laghi e invasi/.test(txt) && /Dighe in terra/.test(txt), "Relazione: capitolo «Dighe, invasi e laghi» con laghi e dighe");
  ok(/Movimenti terra delle dighe/.test(txt) && /Totale scavi\s+e\s+riporti/.test(txt) && /Rilevato compattato/.test(txt), "Relazione: movimenti terra delle dighe con il totale");
  ok(/Superficie occupata dalle dighe/.test(txt) && /Specchio\s+d'acqua/.test(txt), "Relazione: superficie occupata dalle dighe");
  const xdir = fs.mkdtempSync(path.join(os.tmpdir(), "argus-dx-"));
  cp.execFileSync("unzip", ["-q", "-o", path.join(zdir, xlF), "-d", xdir]);
  const ss = fs.existsSync(path.join(xdir, "xl/sharedStrings.xml")) ? fs.readFileSync(path.join(xdir, "xl/sharedStrings.xml"), "utf8") : fs.readFileSync(path.join(xdir, "xl/worksheets/sheet1.xml"), "utf8");
  ok(/Movimenti terra delle dighe/.test(ss) && /Superficie occupata dalle dighe/.test(ss) && /Laghi e invasi/.test(ss), "Computo .xlsx: movimenti terra, superfici e invasi");
  ok(errors.length === 0, `Nessun errore JavaScript${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
} catch (e) { console.log("✗ ERRORE", e.message); fail++; }
await browser.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
