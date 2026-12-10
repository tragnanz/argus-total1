// Cartelle dei campi: selezione, raggruppamento, rinomina, visibilità, salvataggio, scioglimento.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=<cartella> node tests/e2e/folders-check.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import path from "node:path";
const URL = process.env.ARGUS_URL || "http://localhost:3124";
const API = (process.env.ARGUS_API || "http://localhost:8000") + "/api";
const SH = process.env.SHOTS || "/tmp";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
const post = async (p, b, t) => { const r = await fetch(API + p, { method: "POST", headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(p + " " + r.status + (await r.text())); return r.json(); };
const EMAIL = process.env.ARGUS_EMAIL || "folders@argus.test", PASS = process.env.ARGUS_PASSWORD || "Password123!";
const tok = (await post("/auth/login", { email: EMAIL, password: PASS }).catch(() => post("/auth/register", { email: EMAIL, password: PASS, organization_name: "F" }))).access_token;
const RUN = String(Date.now() % 100000), CN = `Cartelle ${RUN}`, PN = `Djidja ${RUN}`;
const c = await post("/clients", { name: CN }, tok); const p = await post("/projects", { name: PN, client_id: c.id }, tok);
const sq = (x, y) => [[[x, y], [x + 0.01, y], [x + 0.01, y + 0.01], [x, y + 0.01], [x, y]]];
for (const [i, n] of ["Blocco 1", "Blocco 2", "Blocco 3", "Fondo"].entries()) await post("/areas", { project_id: p.id, name: n, geojson: { type: "Polygon", coordinates: sq(2.0 + i * 0.012, 7.0) }, area_ha: 110 }, tok);
const b = await chromium.launch(); const pg = await (await b.newContext({ viewport: { width: 1600, height: 950 } })).newPage();
const errs = []; pg.on("pageerror", (e) => errs.push(e.message)); pg.on("dialog", (d) => d.accept());
const open = async () => {
  await pg.goto(URL); await pg.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await pg.goto(URL); await pg.waitForTimeout(3500);
  await pg.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await pg.waitForTimeout(1000);
  await pg.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await pg.waitForTimeout(3000);
};
try {
  await open();
  const ids = await pg.locator("[data-field-check]").evaluateAll((els) => els.map((e) => e.getAttribute("data-field-check")));
  ok(ids.length === 4, `Casella di selezione su ogni campo: ${ids.length}`);
  await pg.locator(`[data-field-check="${ids[0]}"]`).check(); await pg.locator(`[data-field-check="${ids[1]}"]`).check();
  ok(/2 selezionati/.test(await pg.locator("[data-field-selbar]").innerText()), "Barra: 2 selezionati");
  await pg.locator("[data-field-group]").click(); await pg.waitForTimeout(500);
  const f1 = pg.locator("[data-field-folder]").first();
  const head = await f1.locator("[data-folder-select]").innerText();
  ok(/Cartella 1/.test(head) && /2 campi/.test(head), `Cartella creata senza finestre: «${head.trim()}»`);
  // rinomina con doppio clic
  await f1.locator("[data-folder-select]").dblclick(); await pg.waitForTimeout(200);
  await f1.locator("[data-folder-name]").fill("Djidja Nord"); await f1.locator("[data-folder-name]").press("Enter"); await pg.waitForTimeout(400);
  ok(await pg.locator('[data-field-folder="Djidja Nord"]').count() === 1, "Rinominata con doppio clic: Djidja Nord");
  // chiudi/apri
  const fo = pg.locator('[data-field-folder="Djidja Nord"]');
  await fo.locator("[data-folder-toggle]").click(); await pg.waitForTimeout(300);
  ok((await fo.locator("li").count()) === 0, "Cartella chiusa: campi nascosti nell'elenco");
  await fo.locator('button[title="Nascondi dalla mappa"]').first().click(); await pg.waitForTimeout(300);
  ok(/opacity-50/.test(await fo.locator("div").first().getAttribute("class")), "◉ della cartella spegne tutti i suoi campi");
  await fo.locator('button[title="Mostra sulla mappa"]').first().click(); await pg.waitForTimeout(300);
  await fo.locator("[data-folder-toggle]").click(); await pg.waitForTimeout(300);
  ok((await fo.locator("li").count()) === 2, "Cartella aperta: 2 campi");
  // selezione della cartella e quota (DEM) su tutti i suoi campi
  await fo.locator("[data-folder-select]").click(); await pg.waitForTimeout(800);
  if (!(await pg.locator("text=Quota (DEM)").first().isVisible().catch(() => false))) { await pg.locator('button[title="Analisi"]').first().click(); await pg.waitForTimeout(800); }
  const fa = await pg.locator("[data-folder-active]").innerText().catch(() => "");
  ok(/Djidja Nord/.test(fa) && /2 campi/.test(fa), `Cartella selezionata nell'Analisi: «${fa.split("—")[0].trim()}»`);
  await pg.locator("section:has-text('Quota (DEM)') button", { hasText: /^Mostra$/ }).first().click();
  await pg.locator("[data-dem-mean]").waitFor({ timeout: 60000 }).catch(() => {});
  const dm = (await pg.locator("[data-dem-stats]").innerText().catch(() => "")) + " · " + (await pg.locator("[data-dem-mean]").innerText().catch(() => "")).replace(/\s+/g, " ").split("±")[0];
  ok(/dislivello/.test(dm) && /quota media/.test(dm), `Quota della cartella: ${dm.trim()}`);
  await pg.screenshot({ path: path.join(SH, "folders.png") });
  await pg.screenshot({ path: path.join(SH, "folder_dem.png") });
  // salvataggio e ricarica
  await pg.locator("[data-save-now]").click(); await pg.waitForTimeout(4000);
  await open();
  ok(await pg.locator('[data-field-folder="Djidja Nord"]').count() === 1 && (await pg.locator('[data-field-folder="Djidja Nord"] li').count()) === 2, "Dopo il ricaricamento la cartella e i suoi 2 campi ci sono ancora");
  // scioglimento
  await pg.locator('[data-field-folder="Djidja Nord"] [data-folder-dissolve]').click(); await pg.waitForTimeout(500);
  ok(await pg.locator("[data-field-folder]").count() === 0 && (await pg.locator("[data-field-check]").count()) === 4, "Cartella sciolta: i 4 campi restano");
} catch (e) { ok(false, "ERRORE " + e.message.slice(0, 300)); await pg.screenshot({ path: path.join(SH, "folders_err.png") }).catch(() => {}); }
ok(!errs.length, `Nessun errore JS${errs.length ? ": " + errs.slice(0, 3).join(" | ") : ""}`);
await b.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
