// Vigneti e frutteti: goccia con coltura arborea, filari dal sesto, piante, fabbisogno e computo.
// Uso: ARGUS_URL=… ARGUS_API=… SHOTS=<cartella> node tests/e2e/drip-tree-check.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import path from "node:path";
const URL = process.env.ARGUS_URL || "http://localhost:3124";
const API = (process.env.ARGUS_API || "http://localhost:8000") + "/api";
const SH = process.env.SHOTS || "/tmp";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
async function post(p, body, tok) {
  const r = await fetch(API + p, { method: "POST", headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.json();
}
const EMAIL = process.env.ARGUS_EMAIL || "drip-check@argus.test", PASS = process.env.ARGUS_PASSWORD || "Password123!";
const tok = (await post("/auth/login", { email: EMAIL, password: PASS }).catch(() => post("/auth/register", { email: EMAIL, password: PASS, organization_name: "Drip" }))).access_token;
// rettangolo ~400 × 500 m vicino a Reggio Emilia (20 ha)
const lat0 = 44.66, lng0 = 10.47, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
const P = (x, y) => [lng0 + x / kx, lat0 + y / ky];
const AREA = [P(0, 0), P(400, 0), P(400, 500), P(0, 500), P(0, 0)];
const RUN = String(Date.now() % 100000), CN = `Vigna ${RUN}`, PN = `Vigneto ${RUN}`;
const c = await post("/clients", { name: CN }, tok);
const p = await post("/projects", { name: PN, client_id: c.id }, tok);
await post("/areas", { project_id: p.id, name: "Vigna 1", geojson: { type: "Polygon", coordinates: [AREA] }, area_ha: 20 }, tok);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1700, height: 950 } })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
const num = (s) => Number(String(s).replace(/\./g, "").replace(",", ".").replace(/[^\d.]/g, ""));
try {
  await page.goto(URL); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3500);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(3000);
  await page.locator("span,div,button", { hasText: /^Vigna 1$/ }).filter({ hasNot: page.locator(".leaflet-tooltip") }).locator("visible=true").first().click().catch(() => {}); await page.waitForTimeout(800);
  // 1 · progettazione del campo (pagina Campi): coltura e sesto, filari e piante
  await page.locator('button[title="Campi"]').first().click(); await page.waitForTimeout(800);
  await page.locator("[data-field-crop]").selectOption("vite_vino"); await page.waitForTimeout(2500);
  const box = await page.locator("[data-plan-box]").innerText();
  const brow = (lbl) => { const m = box.split("\n").find((l) => l.startsWith(lbl)); return m ? m.slice(lbl.length).trim() : ""; };
  console.log("  Campi → " + ["Superficie a filari", "Filari", "Lunghezza media del filare", "Piante", "Orientamento dei filari"].map((l) => `${l}: ${brow(l)}`).join(" · "));
  const nFil = num(brow("Filari").split("·")[0]), km = num(brow("Filari").split("·")[1]);
  ok(nFil >= 150 && nFil <= 160, `Campi: filari dal sesto 2,5 m: ${nFil} (atteso ≈ 155)`);
  ok(km > 73 && km < 78, `Campi: km di filari ${km} (atteso ≈ 75,6)`);
  const pl = num(brow("Piante").split("(")[0]);
  ok(pl > 72000 && pl < 80000 && /4\.000\/ha/.test(brow("Piante")), `Campi: piante ${brow("Piante")} (atteso ≈ 76.000, 4.000/ha)`);
  const rows = await page.evaluate(() => [...document.querySelectorAll(".leaflet-overlay-pane path")].filter((p) => p.getAttribute("stroke") === "#5b4214").reduce((a, p) => a + (p.getAttribute("d") || "").split("M").length - 1, 0));
  ok(rows >= 150, `Filari disegnati sulla mappa dalla pagina Campi: ${rows}`);
  // 2 · impianto (pagina Impianti → Goccia): legge i filari del campo
  await page.locator('button[title="Impianti"]').first().click(); await page.waitForTimeout(800);
  await page.locator("button", { hasText: /^Goccia$/ }).first().click(); await page.waitForTimeout(2000);
  const planTxt = await page.locator("[data-drip-plan]").innerText().catch(() => "");
  ok(/Vite da vino/.test(planTxt) && /2,5 × 1/.test(planTxt), `Goccia: filari dal campo («${planTxt.replace(/\s+/g, " ").trim()}»)`);
  const panel = await page.locator("[data-drip-plan]").locator("xpath=ancestor::div[contains(@class,'space-y-2')][1]").innerText();
  const row = (lbl) => { const m = panel.split("\n").find((l) => l.startsWith(lbl)); return m ? m.slice(lbl.length).trim() : ""; };
  console.log("  Goccia → " + ["Piante", "Fabbisogno di punta", "Gocciolatori per pianta", "Intensità di erogazione", "Ore per settore", "Portata del settore più grande", "Ali gocciolanti"].map((l) => `${l}: ${row(l)}`).join(" · "));
  ok(num(row("Piante").split("(")[0]) === pl, `Goccia: stesse piante del campo (${row("Piante")})`);
  ok(/5,4 mm/.test(row("Fabbisogno di punta")), `Goccia: fabbisogno ${row("Fabbisogno di punta")} (ET₀ 7 × Kc 0,7 / 0,9 = 5,4)`);
  ok(!(await page.locator("[data-drip-crop]").count()), "Goccia: nessuna scelta di coltura o sesto nell'impianto");
  // settori, valvole e collettori; computo dei materiali
  const secs = await page.locator("[data-drip-sector]").evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
  console.log("  Settori → " + secs.join(" | "));
  ok(secs.length >= 2 && secs.every((x) => /\d+ × \d/.test(x) && /DN \d+/.test(x)), `Goccia: settori con valvole e collettore (${secs.length})`);
  const bom = await page.locator("[data-drip-bom]").innerText();
  ok(/Ala gocciolante/.test(bom) && /Valvole di settore/.test(bom) && /Dorsale/.test(bom), "Goccia: computo dei materiali");
  await page.locator("[data-drip-valve]").selectOption({ index: 3 });                 // 2" (fino a 27 m³/h)
  await page.waitForTimeout(800);
  const secs2 = await page.locator("[data-drip-sector]").evaluateAll((els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
  ok(secs2.every((x) => /× 2"/.test(x)), `Goccia: valvole da 2" scelte (${secs2[0]})`);
  await page.locator("[data-drip-valve]").selectOption({ index: 0 });
  const sched = await page.locator("[data-drip-sched]").innerText();
  ok(/S1 20:00–/.test(sched), `Goccia: programma dei settori (${sched.split("\n")[1] ?? ""})`);
  await page.locator("[data-drip-start]").selectOption("22"); await page.waitForTimeout(400);
  ok(/S1 22:00–/.test(await page.locator("[data-drip-sched]").innerText()), "Goccia: partenza alle 22");
  const head = (await page.locator("[data-drip-head]").innerText()).replace(/\s+/g, " ");
  console.log("  Testata → " + head);
  ok(/dischi/.test(head) && /Iniettore/.test(head) && /Serbatoio/.test(head) && /graniglia/.test(head), "Goccia: filtrazione (graniglia con acqua di fiume) e fertirrigazione");
  await page.screenshot({ path: path.join(SH, "drip_vite.png") });
  // 2b · antibrina sullo stesso vigneto: sovrachioma, minima −3,3 °C, calmo → 3,3 mm/h (FAO tab. 7.7)
  await page.locator("[data-frost-tab]").click(); await page.waitForTimeout(1500);
  const fbox = async () => { const tx = await page.locator("[data-frost-box]").innerText(); return (l) => { const m = tx.split("\n").find((x) => x.startsWith(l)); return m ? m.slice(l.length).trim() : ""; }; };
  let fr = await fbox();
  console.log("  Antibrina sovrachioma → " + ["Intensità di protezione", "Superficie protetta", "Linee di erogatori", "Erogatori", "Portata (tutta la superficie insieme)", "Volume per notte", "Collettore di testata", "Prevalenza all'ingresso del campo", "Potenza della pompa antibrina"].map((l) => `${l}: ${fr(l)}`).join(" · "));
  ok(/^3,3 mm\/h/.test(fr("Intensità di protezione")), `Antibrina: intensità ${fr("Intensità di protezione")} (atteso 3,3)`);
  ok(/ogni 15 m/.test(fr("Linee di erogatori")), `Antibrina: una linea ogni 6 filari = 15 m (${fr("Linee di erogatori")})`);
  ok(/743 l\/h|742 l\/h/.test(fr("Erogatori")), `Antibrina: irrigatore da 3,3 × 15 × 15 ≈ 743 l/h (${fr("Erogatori")})`);
  const qF = num(fr("Portata (tutta la superficie insieme)").split("l/s")[0]);
  ok(qF > 165 && qF < 185, `Antibrina: portata ≈ 3,3 mm/h × 19 ha = 175 l/s (${qF} l/s), tutta insieme`);
  const rows2 = await page.evaluate(() => [...document.querySelectorAll(".leaflet-overlay-pane path")].filter((p) => p.getAttribute("stroke") === "#0ea5e9").reduce((a, p) => a + (p.getAttribute("d") || "").split("M").length - 1, 0));
  ok(rows2 >= 24 && rows2 <= 28, `Antibrina: linee disegnate sulla mappa ${rows2} (atteso ≈ 26)`);
  const fw = (await page.locator("[data-frost-water]").innerText().catch(() => "")).replace(/\s+/g, " ");
  ok(/6\.3\d\d m³\/notte/.test(fw) && (await page.locator("[data-frost-verdict]").getAttribute("data-frost-verdict")) === "short" && /non indicata/.test(fw), `Antibrina: acqua per notte senza fonte indicata («${fw.slice(0, 160)}»)`);
  // con brezza la stessa minima chiede 3,8 mm/h (FAO tab. 7.8)
  await page.locator("[data-frost-box]").locator("xpath=ancestor::div[contains(@class,'space-y-2')][1]").locator("select").first().selectOption("1"); await page.waitForTimeout(1200);
  fr = await fbox();
  ok(/^3,8 mm\/h/.test(fr("Intensità di protezione")), `Antibrina con brezza: ${fr("Intensità di protezione")} (atteso 3,8)`);
  // sottochioma: 2–3 mm/h, una linea per filare, microirrigatori ogni 3 m
  await page.locator('[data-frost-kind="sotto"]').click(); await page.waitForTimeout(1500);
  fr = await fbox();
  console.log("  Antibrina sottochioma → " + ["Intensità di protezione", "Linee di erogatori", "Erogatori", "Portata (tutta la superficie insieme)"].map((l) => `${l}: ${fr(l)}`).join(" · "));
  ok(/^3 mm\/h/.test(fr("Intensità di protezione")) && /ogni 2,5 m/.test(fr("Linee di erogatori")), `Antibrina sottochioma: ${fr("Intensità di protezione")} · ${fr("Linee di erogatori")}`);
  await page.locator("button", { hasText: /Salva sul campo|Aggiorna sul campo/ }).first().click(); await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(SH, "frost.png") });
  await page.locator("button", { hasText: /^Goccia$/ }).first().click(); await page.waitForTimeout(800);
  // 3 · cambio coltura in Campi: olivo superintensivo 4 × 1,5 → 1.667 piante/ha, la goccia segue
  await page.locator('button[title="Campi"]').first().click(); await page.waitForTimeout(600);
  await page.locator("[data-field-crop]").selectOption("olivo_sint"); await page.waitForTimeout(2000);
  const box2 = await page.locator("[data-plan-box]").innerText();
  ok(/1\.667\/ha/.test(box2), `Campi: olivo superintensivo ${box2.split("\n").find((l) => l.startsWith("Piante")) ?? ""}`);
  await page.locator('button[title="Impianti"]').first().click(); await page.waitForTimeout(1500);
  const planTxt2 = await page.locator("[data-drip-plan]").innerText().catch(() => "");
  ok(/Olivo superintensivo/.test(planTxt2) && /4 × 1,5/.test(planTxt2), `Goccia aggiornata dal campo («${planTxt2.replace(/\s+/g, " ").trim()}»)`);
  await page.locator("button", { hasText: /Salva sul campo|Aggiorna sul campo/ }).first().click(); await page.waitForTimeout(1500);
  // 3b · il piano del campo resta dopo il ricaricamento del progetto
  await page.waitForTimeout(2500);
  await page.reload(); await page.waitForTimeout(4000);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }).catch(() => {}); await page.waitForTimeout(1000);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }).catch(() => {}); await page.waitForTimeout(3500);
  await page.locator("span,div,button", { hasText: /^Vigna 1$/ }).filter({ hasNot: page.locator(".leaflet-tooltip") }).locator("visible=true").first().click().catch(() => {}); await page.waitForTimeout(800);
  if (!(await page.locator("[data-field-crop]").isVisible().catch(() => false))) { await page.locator('button[title="Campi"]').first().click(); await page.waitForTimeout(800); }
  const box3 = await page.locator("[data-plan-box]").innerText().catch(() => "");
  ok(/1\.667\/ha/.test(box3), `Dopo il ricaricamento il campo è ancora olivo superintensivo (${box3.split("\n").find((l) => l.startsWith("Piante")) ?? "nessun piano"})`);
  if (!(await page.locator("[data-frost-box]").isVisible().catch(() => false))) { await page.locator('button[title="Impianti"]').first().click(); await page.waitForTimeout(800); }
  await page.locator("[data-frost-tab]").click(); await page.waitForTimeout(1500);
  const frAfter = await page.locator("[data-frost-box]").innerText().catch(() => "");
  ok(/Togli dal campo/.test(await page.locator("[data-frost-box]").locator("xpath=ancestor::div[contains(@class,'space-y-2')][1]").innerText().catch(() => "")) && /3 mm\/h/.test(frAfter), "Antibrina salvata sul campo e ritrovata dopo il ricaricamento");
  const sysLine = await page.locator("[data-field-systems]").innerText().catch(() => "");
  ok(/Goccia/.test(sysLine) && /Antibrina/.test(sysLine), `Stesso campo con impianto irriguo e antibrina insieme («${sysLine.trim()}»)`);
  const irrRow = await page.locator("[data-irr-row]").innerText();
  ok(/Goccia ✓/.test(irrRow) && /✓/.test(await page.locator("[data-frost-tab]").innerText()), "Pulsanti: Goccia ✓ e ❄ Antibrina ✓");
  await page.locator('button[title="Campi"]').first().click(); await page.waitForTimeout(600);
  // 4 · seminativo: niente filari, la goccia torna generica
  if (!(await page.locator("[data-field-crop]").isVisible().catch(() => false))) { await page.locator('button[title="Campi"]').first().click(); await page.waitForTimeout(600); }
  await page.locator("[data-field-crop]").selectOption("mais"); await page.waitForTimeout(2000);
  const rows0 = await page.evaluate(() => [...document.querySelectorAll(".leaflet-overlay-pane path")].filter((p) => p.getAttribute("stroke") === "#5b4214").length);
  ok(rows0 === 0 && !(await page.locator("[data-plan-box]").count()), `Seminativo (mais): nessun filare (${rows0})`);
  await page.locator('button[title="Esporta"]').first().click().catch(() => {}); await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(SH, "drip_export.png") });
} catch (e) { ok(false, "ERRORE " + e.message.slice(0, 300)); await page.screenshot({ path: path.join(SH, "drip_err.png") }).catch(() => {}); }
ok(!errors.length, `Nessun errore JS${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
await browser.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
