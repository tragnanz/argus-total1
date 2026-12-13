// Suolo senza campioni: pH, nutrienti e tessitura del campo (iSDAsoil in Africa), carta sulla mappa.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=<cartella> node tests/e2e/soil-check.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import path from "node:path";
const URL = process.env.ARGUS_URL || "http://localhost:3124";
const API = (process.env.ARGUS_API || "http://localhost:8000") + "/api";
const SH = process.env.SHOTS || "/tmp";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
const post = async (p, b, t) => { const r = await fetch(API + p, { method: "POST", headers: { "Content-Type": "application/json", ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(p + " " + r.status + (await r.text())); return r.json(); };
const EMAIL = process.env.ARGUS_EMAIL || "soil@argus.test", PASS = process.env.ARGUS_PASSWORD || "Password123!";
const tok = (await post("/auth/login", { email: EMAIL, password: PASS }).catch(() => post("/auth/register", { email: EMAIL, password: PASS, organization_name: "S" }))).access_token;
const RUN = String(Date.now() % 100000), CN = `Suolo ${RUN}`, PN = `Benin ${RUN}`;
const c = await post("/clients", { name: CN }, tok); const p = await post("/projects", { name: PN, client_id: c.id }, tok);
await post("/areas", { project_id: p.id, name: "Blocco suolo", geojson: { type: "Polygon", coordinates: [[[2.03, 7.0], [2.04, 7.0], [2.04, 7.01], [2.03, 7.01], [2.03, 7.0]]] }, area_ha: 122 }, tok);
const b = await chromium.launch(); const pg = await (await b.newContext({ viewport: { width: 1600, height: 950 } })).newPage();
const errs = []; pg.on("pageerror", (e) => errs.push(e.message));
try {
  await pg.goto(URL); await pg.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await pg.goto(URL); await pg.waitForTimeout(3500);
  await pg.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await pg.waitForTimeout(1000);
  await pg.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await pg.waitForTimeout(3000);
  if (!(await pg.locator("[data-soil-read]").isVisible().catch(() => false))) { await pg.locator('button[title="Analisi"]').first().click(); await pg.waitForTimeout(800); }
  await pg.locator("[data-soil-read]").click();
  await pg.locator("[data-soil-result]").waitFor({ timeout: 90000 }).catch(() => {});
  const src = await pg.locator("[data-soil-result]").getAttribute("data-soil-result").catch(() => "");
  ok(src === "iSDAsoil", `Fonte in Africa: ${src}`);
  const row = async (k) => (await pg.locator(`[data-soil-row="${k}"]`).innerText().catch(() => "")).replace(/\s+/g, " ").trim();
  const ph = await row("ph"), n = await row("nitrogen_total"), pP = await row("phosphorous_extractable"), k = await row("potassium_extractable");
  const phv = parseFloat(ph.replace(/^[^\d]*/, "").replace(",", "."));
  ok(phv > 4 && phv < 9, `pH: ${ph}`);
  const nv = parseFloat(n.replace(/^[^\d]*/, "").replace(",", "."));
  ok(nv > 0.05 && nv < 10, `Azoto plausibile (g/kg): ${n}`);
  ok(/ppm/.test(pP) && /ppm/.test(k), `Fosforo e potassio: ${pP} · ${k}`);
  const head = (await pg.locator("[data-soil-result] p").first().innerText()).replace(/\s+/g, " ");
  ok(/30 m/.test(head) && /USDA/.test(head), `Intestazione: ${head}`);
  ok((await pg.locator("[data-soil-row]").count()) >= 10, `Righe: ${await pg.locator("[data-soil-row]").count()}`);
  await pg.locator("[data-soil-map-prop]").selectOption("ph"); await pg.locator("[data-soil-map]").click();
  await pg.waitForFunction(() => [...document.querySelectorAll(".leaflet-image-layer")].some((i) => i.src.startsWith("data:image/png")), null, { timeout: 60000 }).catch(() => {});
  ok(await pg.locator(".leaflet-image-layer").count() >= 1, "Carta del pH sulla mappa");
  await pg.screenshot({ path: path.join(SH, "soil.png") });
  // zone omogenee (suolo nudo, resa negli anni, rilievo)
  await pg.locator("[data-zones-calc]").click();
  await pg.locator("[data-zones-result]").waitFor({ timeout: 180000 }).catch(() => {});
  const nz = await pg.locator("[data-zone-row]").count();
  ok(nz === 3, `Zone omogenee: ${nz}`);
  const rows = await pg.locator("[data-zone-row]").evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
  ok(rows.every((r) => /ha/.test(r) && /conf\./.test(r)), `Righe: ${rows.join(" | ")}`);
  const ha = (await pg.locator("[data-zone-row]").evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-zone-ha"))))).reduce((a, b) => a + b, 0);
  ok(ha > 100 && ha < 140, `Superficie totale delle zone: ${ha.toFixed(1)} ha`);
  ok(await pg.locator("[data-zone-soil]").count() === 3, "pH, C, P, K per zona (iSDAsoil)");
  await pg.locator("[data-zones-k]").selectOption("4");
  await pg.waitForFunction(() => document.querySelectorAll("[data-zone-row]").length === 4, null, { timeout: 60000 }).catch(() => {});
  ok(await pg.locator("[data-zone-row]").count() === 4, "Cambio a 4 zone senza rileggere le scene");
  const [dl] = await Promise.all([pg.waitForEvent("download", { timeout: 15000 }).catch(() => null), pg.locator("[data-zones-kmz]").click()]);
  ok(!!dl && /_zone\.kmz$/.test(dl.suggestedFilename()), `KMZ delle zone: ${dl?.suggestedFilename()}`);
  // campionamento: punti per zona, analisi, taratura, esportazioni
  await pg.locator("[data-zones-k]").selectOption("3");
  await pg.waitForFunction(() => document.querySelectorAll("[data-zone-row]").length === 3, null, { timeout: 60000 }).catch(() => {});
  const ns = await pg.locator("[data-sample-row]").count();
  ok(ns >= 3, `Punti di campionamento: ${ns}`);
  ok(await pg.locator("[data-sample-pin]").count() === ns, "Punti sulla mappa");
  const r0 = pg.locator("[data-sample-row]").first();
  for (const [k, v] of [["ph", "7,2"], ["so", "2,1"], ["p", "25"], ["k", "180"], ["clay", "30"], ["sand", "35"]]) {
    await r0.locator(`[data-lab="${k}"]`).fill(v); await r0.locator(`[data-lab="${k}"]`).blur();
  }
  await pg.waitForTimeout(500);
  const cal = await pg.locator("[data-calibration]").innerText().catch(() => "");
  ok(/pH \+/.test(cal) && /P ×/.test(cal), `Taratura: ${cal}`);
  const dz = await pg.locator("[data-zone-design-row]").evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
  ok(dz.length === 3 && dz.every((r) => /gg/.test(r)), `Zone nel progetto: ${dz.join(" | ")}`);
  ok(/●/.test(dz.join(" ")) && /◐/.test(dz.join(" ")), "Fonti: analisi e stima tarata");
  ok(await pg.locator("[data-vri]").count() === 0, "Senza pivot nessuna prescrizione VRI");
  const [gpx] = await Promise.all([pg.waitForEvent("download", { timeout: 15000 }).catch(() => null), pg.locator("[data-samples-gpx]").click()]);
  ok(!!gpx && /_campioni\.gpx$/.test(gpx.suggestedFilename()), `GPX dei punti: ${gpx?.suggestedFilename()}`);
  await pg.screenshot({ path: path.join(SH, "zones.png") });
  // persistenza: dopo il ricaricamento zone, punti e analisi ci sono senza ricalcolare
  await pg.waitForTimeout(2500);
  await pg.reload(); await pg.waitForTimeout(3500);
  await pg.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await pg.waitForTimeout(1000);
  await pg.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await pg.waitForTimeout(3000);
  if (!(await pg.locator("[data-zones-calc]").isVisible().catch(() => false))) { await pg.locator('button[title="Analisi"]').first().click(); await pg.waitForTimeout(800); }
  await pg.locator("[data-zones-result]").waitFor({ timeout: 8000 }).catch(() => {});
  ok(await pg.locator("[data-zone-row]").count() === 3, "Zone ritrovate dopo il ricaricamento");
  ok((await pg.locator("[data-sample-row]").first().locator('[data-lab="ph"]').inputValue().catch(() => "")) === "7,2", "Analisi ritrovate dopo il ricaricamento");
  // cambio lingua: le classi si traducono
  // andamento della stagione per zona
  await pg.locator("[data-season-calc]").click();
  await pg.locator("[data-season-result]").waitFor({ timeout: 90000 }).catch(() => {});
  const lagAttr = await pg.locator("[data-season-lag]").getAttribute("data-season-lag").catch(() => null);
  ok(lagAttr !== null && (await pg.locator("[data-season-result] svg path").count()) >= 4, `Andamento della stagione (zone in ritardo: «${lagAttr}»)`);
  // carta consigliata del suolo dell'area (iSDAsoil)
  await pg.locator("[data-soilmap-calc]").click();
  await pg.locator("[data-soilmap-result]").waitFor({ timeout: 90000 }).catch(() => {});
  const cls = await pg.locator("[data-soilmap-class]").evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
  ok(cls.length === 4 && cls.some((c) => /[1-9][\d.]* ha/.test(c)), `Carta consigliata del suolo: ${cls.join(" | ")}`);
  await pg.locator("[data-soilmap-mode]").selectOption("relativa");
  await pg.waitForFunction(() => document.querySelector("[data-soilmap-result]")?.getAttribute("data-soilmap-result") === "relativa", null, { timeout: 60000 }).catch(() => {});
  ok((await pg.locator("[data-soilmap-result]").getAttribute("data-soilmap-result")) === "relativa", "Carta relativa (quartili dell'area)");
  // infiltrazione per zona, mappa di concimazione in shapefile
  const inf = await pg.locator("[data-zone-inf]").innerText().catch(() => "");
  ok(/Z1 \d+ mm\/h/.test(inf), `Infiltrazione per zona: ${inf}`);
  const [shp] = await Promise.all([pg.waitForEvent("download", { timeout: 15000 }).catch(() => null), pg.locator("[data-fert-shp]").click()]);
  const shpPath = shp ? await shp.path() : null;
  let shpOk = false;
  if (shpPath) { const cp0 = await import("node:child_process"); try { const out = cp0.execFileSync("unzip", ["-l", shpPath]).toString(); shpOk = /\.shp/.test(out) && /\.dbf/.test(out) && /\.shx/.test(out) && /\.prj/.test(out); } catch { shpOk = false; } }
  ok(!!shp && /_concimazione\.zip$/.test(shp.suggestedFilename()) && shpOk, `Mappa di concimazione: ${shp?.suggestedFilename()} (shp, shx, dbf, prj)`);
  // la relazione si può fare anche solo con lo studio del suolo
  await pg.locator('[title="Esporta"], button:has-text("Esporta")').first().click(); await pg.waitForTimeout(800);
  ok(!(await pg.locator('button:has-text("Relazione tecnica per il cliente")').isDisabled()), "Relazione disponibile con il solo studio del suolo");
  // relazione tecnica: con un impianto (goccia salvata sul campo) e capitolo «Suolo per zone»
  await pg.locator('button[title="Impianti"]').first().click(); await pg.waitForTimeout(800);
  await pg.locator("button", { hasText: /^Goccia$/ }).first().click(); await pg.waitForTimeout(1500);
  await pg.locator("button", { hasText: /^Salva sul campo$/ }).first().click(); await pg.waitForTimeout(1500);
  await pg.locator('[title="Esporta"], button:has-text("Esporta")').first().click(); await pg.waitForTimeout(1000);
  const [rel] = await Promise.all([pg.waitForEvent("download", { timeout: 180000 }), pg.locator('button:has-text("Relazione tecnica per il cliente")').click()]);
  const fs = await import("node:fs"), cp = await import("node:child_process");
  const rp = path.join(SH, "relazione_suolo.pdf"); fs.copyFileSync(await rel.path(), rp);
  const tx = cp.execFileSync("pdftotext", ["-layout", rp, "-"]).toString();
  const i0 = tx.indexOf("Suolo per zone", tx.indexOf("Suolo per zone") + 10);
  console.log("---- relazione, suolo ----\n" + tx.slice(i0, i0 + 2600) + "\n--------------------------");
  ok(i0 > 0 && /zone omogenee e punti di campionamento/.test(tx), "Relazione: capitolo Suolo per zone con la carta");
  ok(/Z1-A/.test(tx) && /Turno al picco/.test(tx) && /P₂O₅|P2O5/.test(tx), "Relazione: punti, turno e concimazione per zona");
  // la stessa relazione in inglese
  await pg.locator("label", { hasText: "Lingua della stampa" }).locator("select").selectOption("en");
  const [relEn] = await Promise.all([pg.waitForEvent("download", { timeout: 180000 }), pg.locator('button:has-text("Relazione tecnica per il cliente")').click()]);
  const rpe = path.join(SH, "relazione_suolo_en.pdf"); fs.copyFileSync(await relEn.path(), rpe);
  const txe = cp.execFileSync("pdftotext", ["-layout", rpe, "-"]).toString();
  ok(/Soil by zones/.test(txe) && /Peak interval/.test(txe) && !/Suolo per zone/.test(txe), "Relazione in inglese: capitolo del suolo tradotto");
  ok(!errs.length, `Nessun errore di pagina${errs.length ? ": " + errs.join(" | ") : ""}`);
} catch (e) { ok(false, String(e)); await pg.screenshot({ path: path.join(SH, "soil_err.png") }); }
await b.close();
console.log(fail ? `${fail} controlli falliti` : "tutto ok"); process.exit(fail ? 1 : 0);
