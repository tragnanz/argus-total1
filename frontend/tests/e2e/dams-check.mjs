// Pagina Dighe: siti consigliati per piccole dighe in terra, invaso dimensionato su coltura, ettari e settimane.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=<cartella> node tests/e2e/dams-check.mjs
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import path from "node:path";
const URL = process.env.ARGUS_URL || "http://localhost:3124";
const API = (process.env.ARGUS_API || "http://localhost:8000") + "/api";
const SH = process.env.SHOTS || "/tmp";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
async function call(p, body, tok, method = "POST") {
  const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.json();
}
const EMAIL = process.env.ARGUS_EMAIL || "dams-check@argus.test", PASS = "Password123!";
const tok = (await call("/auth/login", { email: EMAIL, password: PASS }).catch(() => call("/auth/register", { email: EMAIL, password: PASS, organization_name: "Dighe" }))).access_token;
const lat0 = 9.3, lng0 = 2.6, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
const P = (x, y) => [lng0 + x / kx, lat0 + y / ky];
const AREA = [P(-1500, 2500), P(1500, 2500), P(1500, 4000), P(-1500, 4000), P(-1500, 2500)];
const RUN = String(Date.now() % 100000), CN = `Dighe ${RUN}`, PN = `Invasi ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
await call("/areas", { project_id: p.id, name: "Piana", geojson: { type: "Polygon", coordinates: [AREA] }, area_ha: 450 }, tok);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1700, height: 950 } })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
try {
  await page.goto(URL); await page.waitForLoadState("networkidle").catch(() => {}); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3500);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(3500);
  const order = await page.evaluate(() => { const a = document.querySelector('button[title="Rilievo"]'); return a?.nextElementSibling?.getAttribute("title"); });
  ok(order === "Dighe", `Menu: «${order}» subito dopo Rilievo`);
  await page.locator('button[title="Dighe"]').first().click(); await page.waitForTimeout(600);
  ok(await page.locator("[data-dams]").isVisible(), "Pagina Dighe aperta");
  // 1) di base: fabbisogno dai campi (coltura e stagione di ogni campo, pagina Campi)
  await page.locator("[data-farm-water-tot]").waitFor({ timeout: 30000 });
  const tot = await page.locator("[data-farm-water-tot]").innerText();
  ok(/[\d.]+ m³/.test(tot), `Dai campi: stagione di tutti i campi ${tot}`);
  await page.locator("[data-dam-run]").click();
  await page.locator("[data-dam-need-res]").waitFor({ timeout: 120000 });
  const nf = await page.locator("[data-dam-need-res]").innerText(); console.log("  " + nf);
  ok(/la stagione dei campi/.test(nf), "Dighe dimensionate sulla stagione dei campi");
  // posizione dell'invaso: fuori dal campo → nessun invaso occupa campi; nel campo → tutti dentro
  await page.locator('[data-dam-placement-opt="out"]').click();
  await page.locator("[data-dam-run]").click(); await page.waitForTimeout(800);
  await page.waitForFunction(() => !/Ricerca in corso/.test(document.querySelector("[data-dam-run]")?.textContent || ""), null, { timeout: 120000 });
  const outTxt = await page.locator("[data-dam-list]").innerText().catch(() => "");
  for (const el of await page.locator("[data-dam-site] > button").all()) { await el.click(); await page.waitForTimeout(150); if (await page.locator("[data-dam-flooded]").count()) break; }
  ok(!(await page.locator("[data-dam-flooded]").count()), "Fuori dal campo: nessun invaso occupa i campi");
  await page.locator('[data-dam-placement-opt="in"]').click();
  await page.locator("[data-dam-run]").click(); await page.waitForTimeout(800);
  await page.waitForFunction(() => !/Ricerca in corso/.test(document.querySelector("[data-dam-run]")?.textContent || ""), null, { timeout: 120000 });
  await page.waitForTimeout(400);
  const nIn = await page.locator("[data-dam-site]").count();
  let inside = 0;
  for (const el of await page.locator("[data-dam-site] > button").all()) { await el.click(); await page.waitForTimeout(150); if (/dentro i campi/.test(await page.locator("[data-dam-detail]").innerText())) inside++; }
  ok(nIn > 0 && inside === nIn, `Nel campo: ${inside}/${nIn} siti dentro i campi`);
  const lk = await page.locator("[data-farm-lake-tot]").innerText().catch(() => ""), tot2 = await page.locator("[data-farm-water-tot]").innerText();
  console.log(`  invasi nei campi: ${lk} · stagione ${tot} → ${tot2}`);
  ok(/[\d,]+ ha/.test(lk) && Number(tot2.replace(/\D/g, "")) < Number(tot.replace(/\D/g, "")), "Dimensionamento: superficie degli invasi mostrata e tolta dagli ettari irrigui");
  await page.locator('[data-dam-placement-opt="both"]').click();
  // 2) a mano: coltura, ettari e settimane
  await page.locator('[data-dam-src-opt="manual"]').click(); await page.waitForTimeout(300);
  await page.locator("[data-dam-crop]").selectOption("mais");
  await page.locator("[data-dam-ha]").fill("120");
  await page.locator("[data-dam-weeks]").fill("10"); await page.waitForTimeout(300);
  await page.locator("[data-dam-run]").click(); await page.waitForTimeout(800);
  await page.waitForFunction(() => /settimane/.test(document.querySelector("[data-dam-need-res]")?.textContent || ""), null, { timeout: 120000 });
  const need = await page.locator("[data-dam-need-res]").innerText();
  console.log("  " + need);
  ok(/120 ha per 10 settimane/.test(need) && /Acqua da avere in invaso: [\d.]+ m³/.test(need), "Fabbisogno dell'invaso da coltura, ettari e settimane");
  const n = await page.locator("[data-dam-site]").count();
  ok(n >= 1, `Siti trovati: ${n}`);
  if (n) {
    const det = await page.locator("[data-dam-detail]").innerText();
    console.log("  D1: " + det.replace(/\s*\n\s*/g, " | "));
    ok(/(pieno a fine \w+|arriva al \d+% nella stagione delle piogge)/.test(det) && /% della pioggia sul bacino/.test(det) && /CN \d+/.test(det), "Riempimento: mese in cui si riempie o percentuale, deflusso dal terreno e dalla pendenza");
    ok(await page.locator("[data-dam-fill] .rounded-sm").count() === 12, "Grafico dell'invaso mese per mese");
    const c1 = Number((/deflusso (0,\d+)/.exec(det) || [])[1]?.replace(",", "."));
    await page.locator("[data-dam-soil]").selectOption("clay");
    await page.locator("[data-dam-run]").click(); await page.waitForTimeout(800);
    await page.waitForFunction(() => !/Ricerca in corso/.test(document.querySelector("[data-dam-run]")?.textContent || ""), null, { timeout: 120000 });
    await page.waitForTimeout(500);
    const det2 = await page.locator("[data-dam-detail]").innerText();
    const c2 = Number((/deflusso (0,\d+)/.exec(det2) || [])[1]?.replace(",", "."));
    ok(c2 > c1, `Terreno argilloso: più deflusso (${c1} → ${c2})`);
    ok(/Diga in terra: acqua alta/.test(det) && /Invaso: [\d.]+ m³/.test(det) && /Terra del rilevato/.test(det), "Scheda del sito con diga, invaso e terra");
    const cov = await page.locator("[data-dam-cover]").allInnerTexts();
    ok(cov.length === n, `Copertura del fabbisogno per ogni sito: ${cov.join(", ")}`);
    ok(await page.locator("path.argus-dam-axis").count() === n && await page.locator("path.argus-dam-lake").count() === n, "Dighe e invasi sulla mappa");
    await page.screenshot({ path: path.join(SH, "d1_dighe.png") });
    // pagina Simulazione: movimenti terra, acqua mese per mese, giorni di scorta
    // invasi uno per uno: altezza − / + (il lago si allarga sulla mappa) ed eliminazione
    {
      const util = async () => Number(((await page.locator("[data-dam-site]:has([data-dam-detail]) > button").innerText()).match(/Acqua utile ([\d.]+) m³/) || [0, "0"])[1].replace(/\./g, ""));
      const lakeA = async () => page.evaluate(() => { let a = 0; for (const el of document.querySelectorAll("path.argus-dam-lake")) { const b = el.getBoundingClientRect(); a += b.width * b.height; } return Math.round(a); });
      const h0 = await page.locator("[data-dam-h]").innerText(), u0 = await util(), a0 = await lakeA();
      const upOk = await page.locator("[data-dam-h-up]").isEnabled(), dnOk = await page.locator("[data-dam-h-down]").isEnabled();
      if (dnOk) {
        await page.locator("[data-dam-h-down]").click(); await page.waitForTimeout(500);
        const h1 = await page.locator("[data-dam-h]").innerText(), u1 = await util(), a1 = await lakeA();
        ok(h1 !== h0 && u1 <= u0 && a1 < a0, `Acqua più bassa (${h0} → ${h1}): acqua utile ${u0} → ${u1} m³, lago più piccolo sulla mappa (${a0} → ${a1} px²)`);
        ok(await page.locator("[data-dam-h-reset]").count() === 1, "Pulsante per tornare all'altezza di Argus");
        await page.locator("[data-dam-h-up]").click(); await page.waitForTimeout(500);
        ok(await page.locator("[data-dam-h]").innerText() === h0 && await util() === u0, "Con + si torna all'altezza consigliata");
      } else if (upOk) {
        await page.locator("[data-dam-h-up]").click(); await page.waitForTimeout(500);
        ok(await lakeA() > a0, "Acqua più alta: lago più grande sulla mappa");
        await page.locator("[data-dam-h-reset]").click(); await page.waitForTimeout(400);
      } else ok(true, "Sito con una sola altezza valutata");
    }
    // tutte le dighe insieme: copertura complessiva, cascate, scelta delle dighe
    ok(await page.locator("[data-dam-combo]").isVisible(), "Riquadro «Tutte le dighe insieme»");
    const et = await page.locator("[data-dam-combo-earth]").innerText(); console.log("  " + et.replace(/\s*\n\s*/g, " | ").slice(0, 400));
    ok(/Totale scavi e riporti/.test(et) && Number((await page.locator("[data-dam-combo-earth-tot]").innerText()).replace(/\D/g, "")) > 0, "Movimenti terra di tutte le dighe con il totale");
    const at = await page.locator("[data-dam-combo-area]").innerText(); console.log("  " + at.replace(/\s*\n\s*/g, " | ").slice(0, 300));
    ok(Number((await page.locator("[data-dam-combo-area-tot]").innerText()).replace(/\D/g, "")) > 0, "Superficie occupata da tutte le dighe");
    const covAll = Number((await page.locator("[data-dam-combo-cover]").innerText()).replace(/\D/g, ""));
    const covs = await page.locator("[data-dam-site] [data-dam-cover]").allInnerTexts();
    const covN = covs.map((x) => (/copre il fabbisogno/.test(x) ? 100 : Number(x.replace(/\D/g, ""))));
    console.log("  insieme " + covAll + "% · una per una " + covN.join(", ") + " · " + ((await page.locator("[data-dam-combo-casc]").count()) ? await page.locator("[data-dam-combo-casc]").innerText() : "nessuna cascata"));
    ok(covAll >= Math.max(...covN) - 1 && covAll <= covN.reduce((a, v) => a + v, 0) + 1, `Copertura insieme ${covAll}% fra la migliore (${Math.max(...covN)}%) e la somma (${covN.reduce((a, v) => a + v, 0)}%)`);
    const ids = (await page.locator("[data-dam-combo-site]").evaluateAll((els) => els.map((e) => e.getAttribute("data-dam-combo-site"))));
    for (const id of ids.slice(1)) await page.locator(`[data-dam-combo-site="${id}"]`).click();
    await page.waitForTimeout(300);
    const cov1 = Number((await page.locator("[data-dam-combo-cover]").innerText()).replace(/\D/g, ""));
    ok(Math.abs(cov1 - Math.min(100, covN[0])) <= 1 || (covN[0] >= 100 && cov1 >= 99), `Solo D${ids[0]}: ${cov1}% come la sua scheda (${covs[0]})`);
    for (const id of ids.slice(1)) await page.locator(`[data-dam-combo-site="${id}"]`).click();
    await page.waitForTimeout(300);
    ok(Number((await page.locator("[data-dam-combo-cover]").innerText()).replace(/\D/g, "")) === covAll, "Rimesse tutte: si torna alla copertura complessiva");
    await page.locator("[data-dam-combo]").screenshot({ path: path.join(SH, "d_combo.png") });
    const detNow = await page.locator("[data-dam-detail]").innerText();
    const covNow = await page.locator("[data-dam-site]:has([data-dam-detail]) [data-dam-cover]").innerText();
    await page.locator("[data-dam-to-sim]").first().click(); await page.waitForTimeout(600);
    ok(await page.locator("[data-dam-sim]").isVisible(), "Pagina Simulazione aperta dal sito");
    ok(await page.locator("[data-dam-sim-profile] polyline").count() === 1 && await page.locator("[data-dam-sim-section] polygon").count() >= 2, "Profilo dell'asse e sezione tipo disegnati");
    const kpi = async () => (await page.locator("[data-dam-sim-kpi]").innerText()).replace(/\s+/g, " ");
    const rows = async () => (await page.locator("[data-dam-sim-earth-table]").innerText()).replace(/\s+/g, " ");
    const vol = (txt) => Number((txt.match(/Acqua invasata ([\d.]+) m³/i) || [0, "0"])[1].replace(/\./g, ""));
    const fill = (txt) => Number((txt.match(/Rilevato compattato \(corpo diga\) ([\d.]+) m³/) || [0, "0"])[1].replace(/\./g, ""));
    const covV = async () => Number((await page.locator("[data-dam-sim-cover-val]").innerText()).replace(/\D/g, ""));
    const k1 = await kpi(), e1 = await rows(); console.log("  " + k1); console.log("  " + e1.slice(0, 300));
    ok(/Rilevato compattato \(corpo diga\) [\d.]+ m³/.test(e1) && /Scotico/.test(e1) && /taglione/.test(e1) && /Totale scavi e riporti [\d.]+ m³/.test(e1), "Movimenti terra: scotico, taglione, sfioratore, rilevato, cava e totale");
    ok(Math.abs(fill(e1) - Number(String(detNow.match(/Terra del rilevato: ([\d.]+) m³/)?.[1] ?? "0").replace(/\./g, ""))) / Math.max(1, fill(e1)) < 0.01, `Rilevato con i dati di Argus uguale a quello a quello della ricerca (${fill(e1)} m³)`);
    ok(await page.locator("[data-dam-sim-month-table] tbody tr").count() === 12 && await page.locator("[data-dam-sim-chart] polyline").count() === 1, "Bilancio mese per mese: grafico e tabella di 12 mesi");
    const rt = await page.locator("[data-dam-sim-reserve-txt]").innerText(); console.log("  " + rt);
    ok(/l'invaso contiene [\d.]+ m³ utili: [\d.,]+ (giorni|mesi) di irrigazione al consumo medio/.test(rt), "Scorta immagazzinata in giorni o mesi");
    const c0 = await covV(); const cb = /copre il fabbisogno/.test(covNow) ? 100 : Number(covNow.replace(/\D/g, ""));
    ok(c0 >= 100 ? cb >= 100 : Math.abs(c0 - cb) <= 1, `Copertura ricalcolata uguale a quella della ricerca (${c0}% · ${covNow})`);
    // dati della diga modificabili: profondità dell'acqua più bassa → meno acqua e meno terra
    const setNum = async (k, v) => { const el = page.locator(`[data-dam-edit="${k}"]`); await el.click({ clickCount: 3 }); await el.fill(String(v)); await el.press("Tab"); await page.waitForTimeout(350); };
    await setNum("h", "2,5");
    const k2 = await kpi(), e2 = await rows();
    ok(vol(k2) < vol(k1) && fill(e2) < fill(e1) && await covV() < c0, `Acqua a 2,5 m: meno acqua (${vol(k1)} → ${vol(k2)} m³), meno terra (${fill(e1)} → ${fill(e2)} m³), copertura ${await covV()}%`);
    await setNum("b", 6);
    const e3 = await rows(); ok(fill(e3) > fill(e2), `Coronamento di 6 m: più rilevato (${fill(e2)} → ${fill(e3)} m³)`);
    await setNum("dn", 3);
    const e4 = await rows(); ok(fill(e4) > fill(e3), `Scarpa di valle 1:3: più rilevato (${fill(e4)} m³)`);
    // copertura richiesta dal cliente: altezza che basta e pulsante per usarla
    const ct = page.locator("[data-dam-cover-target]"); await ct.click({ clickCount: 3 }); await ct.fill("60"); await ct.press("Tab"); await page.waitForTimeout(400);
    const ctx = await page.locator("[data-dam-sim-cover-txt]").innerText(); console.log("  " + ctx);
    ok(/Per coprire il 60% della stagione basta l'acqua a [\d,]+ m/.test(ctx), "Altezza che basta per la copertura richiesta");
    if (await page.locator("[data-dam-sim-use-h]").count()) { await page.locator("[data-dam-sim-use-h]").click(); await page.waitForTimeout(400); }
    const cv = await covV(); const hv = await page.locator("[data-dam-sim-hval]").innerText();
    ok(cv >= 60 && cv < 75, `Con «Usa»: acqua a ${hv}, copertura ${cv}% (richiesta 60%)`);
    await page.locator("[data-dam-edit-reset]").click(); await page.waitForTimeout(400);
    ok(vol(await kpi()) === vol(k1) && fill(await rows()) === fill(e1), "«Valori di Argus» riporta la diga consigliata");
    // scavo dentro l'invaso: bordi fino a 2 m e fondo −1 m → più acqua, terra riusata nel rilevato
    await setNum("ds", 2); await setNum("db", 1);
    const k5 = await kpi(), e5 = await rows(), dt = await page.locator("[data-dam-sim-dig-txt]").innerText();
    console.log("  " + dt); console.log("  " + e5.slice(e5.indexOf("Scavo dei bordi"), e5.indexOf("Scavo dei bordi") + 330));
    ok(vol(k5) > vol(k1) && /Lo scavo aggiunge [\d.]+ m³ all'invaso/.test(dt), `Scavo: acqua invasata ${vol(k1)} → ${vol(k5)} m³`);
    ok(/Scavo dei bordi dell'invaso \(profondità minima 2 m\) [\d.]+ m³/.test(e5) && /Approfondimento del fondo \(1 m\) [\d.]+ m³/.test(e5) && /Terra dello scavo riusata nel rilevato [\d.]+ m³/.test(e5), "Movimenti terra con lo scavo dei bordi e del fondo e la terra riusata");
    ok(await covV() >= c0, `Copertura con lo scavo: ${await covV()}% (prima ${c0}%)`);
    await page.locator('[data-dam-page="siti"]').click(); await page.waitForTimeout(400);
    ok(/Scavo nell'invaso: \+[\d.]+ m³/.test(await page.locator("[data-dam-dig-line]").innerText().catch(() => "")), "Nella scheda del sito: riga dello scavo");
    const dugTxt = await page.locator("[data-dam-detail]").innerText().catch(() => "");
    console.log("  " + dugTxt.split("\n").slice(0, 2).join(" | "));
    ok(await page.locator("[data-dam-dug]").count() === 1 && /Invaso: 1\.4\d\d\.\d{3} m³/.test(dugTxt), "La pagina dei siti usa il volume con lo scavo fatto in Simulazione");
    await page.locator("[data-dam-dig-open]").click(); await page.waitForTimeout(400);
    await page.locator("[data-dam-edit-reset]").click(); await page.waitForTimeout(300);
    ok(vol(await kpi()) === vol(k1), "«Valori di Argus» toglie anche lo scavo");
    await page.setViewportSize({ width: 1700, height: 3000 }); await page.waitForTimeout(500);
    await page.locator("[data-dam-sim]").screenshot({ path: path.join(SH, "d_sim.png") });
    await page.setViewportSize({ width: 1700, height: 950 }); await page.waitForTimeout(500);
    // «Modella»: area scelta dall'utente (rettangolo), vasca arginata con scavo e riporto
    await page.locator('[data-dam-page="model"]').click(); await page.waitForTimeout(300);
    ok(await page.locator("[data-dam-model-tools]").isVisible(), "Pagina Modella con gli strumenti per l'area");
    await page.locator('[data-dam-model-draw="center"]').click();
    await page.locator("[data-dam-model-area]").waitFor({ timeout: 60000 });
    const ar1 = await page.locator("[data-dam-model-area]").innerText(); console.log("  " + ar1);
    ok(/^2(,0+)? ha/.test(ar1) && /perimetro 600 m/.test(ar1), "Rettangolo 200 × 100 m al centro della mappa");
    ok(await page.locator("path.argus-dam-lake").count() >= 1, "Area del modello sulla mappa");
    const mk = async () => (await page.locator("[data-dam-model-kpi]").innerText()).replace(/\s+/g, " ");
    const mt = async () => (await page.locator("[data-dam-model-earth-table]").innerText()).replace(/\s+/g, " ");
    const nb = (txt, re) => Number(((txt.match(re) || [0, "0"])[1]).replace(/\./g, ""));
    const W1 = await mk(), T1 = await mt(); console.log("  " + W1); console.log("  " + T1.slice(0, 380));
    const wat = (x) => nb(x, /Acqua invasata ([\d.]+) m³/i), scv = (x) => nb(x, /Scavo dentro la vasca ([\d.]+) m³/), rip = (x) => nb(x, /Riporto compattato, totale ([\d.]+) m³/);
    const exc = (x) => nb(x, /(?:Terra in avanzo da sistemare|Terra da portare da fuori) ([\d.]+) m³/);
    ok(wat(W1) > 20000 && scv(T1) > 0 && rip(T1) > 0, `Vasca di 3 m: ${wat(W1)} m³ d'acqua, scavo ${scv(T1)} m³, riporto ${rip(T1)} m³`);
    ok(exc(T1) <= Math.max(50, scv(T1) * 0.03), `Scavo e riporto in pareggio (differenza ${exc(T1)} m³)`);
    ok(await page.locator("[data-dam-model-section] polygon").count() >= 4 && await page.locator("[data-dam-model-water] polyline").count() === 1, "Sezione della vasca e bilancio mese per mese");
    const setM = async (k, v) => { const el = page.locator(`[data-dam-model="${k}"]`); await el.click({ clickCount: 3 }); await el.fill(String(v)); await el.press("Tab"); await page.waitForTimeout(400); };
    await setM("hw", 4);
    const W2 = await mk(), T2 = await mt();
    ok(wat(W2) > wat(W1) && rip(T2) > rip(T1), `Acqua a 4 m: più acqua (${wat(W2)} m³) e più terra (${rip(T2)} m³)`);
    await page.locator('[data-dam-model-mode-opt="cut"]').click(); await page.waitForTimeout(200); await setM("cut", 2);
    const T3 = await mt();
    ok(/Terra in avanzo da sistemare [\d.]+ m³/.test(T3) && scv(T3) > scv(T2), `Fondo scavato 2 m sotto il punto più basso: scavo ${scv(T3)} m³, terra in avanzo ${exc(T3)} m³`);
    await page.locator('[data-dam-model-mode-opt="bal"]').click(); await page.waitForTimeout(200);
    await setM("L", 300); await page.waitForFunction(() => /^3(,0+)? ha/.test(document.querySelector("[data-dam-model-area]")?.textContent || ""), null, { timeout: 60000 });
    await page.waitForTimeout(300);
    const W4 = await mk(); ok(wat(W4) > wat(W2), `Rettangolo lungo 300 m: ${wat(W4)} m³ d'acqua`);
    const ctm = page.locator("[data-dam-model-cover-target]"); await ctm.click({ clickCount: 3 }); await ctm.fill("20"); await ctm.press("Tab"); await page.waitForTimeout(500);
    const ctt = await page.locator("[data-dam-model-cover-txt]").innerText(); console.log("  " + ctt);
    if (await page.locator("[data-dam-model-use-h]").count()) { await page.locator("[data-dam-model-use-h]").click(); await page.waitForTimeout(400); }
    const cvm = Number((await page.locator("[data-dam-model-cover-val]").innerText()).replace(/\D/g, ""));
    ok(/(Per coprire il 20% della stagione su quest'area basta l'acqua a|neanche 15 m)/.test(ctt) && (cvm >= 20 || /neanche/.test(ctt)), `Copertura richiesta 20%: ${cvm}%`);
    await page.setViewportSize({ width: 1700, height: 3000 }); await page.waitForTimeout(500);
    await page.locator("div[data-dam-model]").screenshot({ path: path.join(SH, "d_model.png") });
    await page.setViewportSize({ width: 1700, height: 950 }); await page.waitForTimeout(500);
    await page.locator('[data-dam-page="siti"]').click(); await page.waitForTimeout(300);
    await page.locator("[data-dam-save]").first().click(); await page.waitForTimeout(600);
    ok(/salvata nel progetto ✓/.test(await page.locator("body").innerText()) && await page.locator("[data-dam-saved]").count() === 1, "Diga salvata nel progetto (invaso + rilevato escluso)");
    ok(/DIGA\s*Diga D\d+ · [\d,.]+ ha/.test(await page.locator("[data-left-lakes]").innerText().catch(() => "")), "Diga salvata nella lista a sinistra");
    // sito dell'utente: punto della diga accanto alla D1
    const ax = await page.evaluate(() => { for (const el of document.querySelectorAll("path.argus-dam-axis")) { const b = el.getBoundingClientRect(); const cx = b.x + b.width / 2, cy = b.y + b.height / 2; if (cx > 380 && cx < 1250 && cy > 120 && cy < 880) return { x: b.x, y: b.y, width: b.width, height: b.height }; } return null; })
      ?? await page.locator("path.argus-dam-axis").first().boundingBox();   // un asse visibile nella mappa
    // modo «Scelgo io dove metterla»: spariscono ricerca e siti automatici, restano gli strumenti del sito
    await page.locator('[data-dam-mode-opt="manual"]').click(); await page.waitForTimeout(500);
    ok(!(await page.locator("[data-dam-run]").count()) && await page.locator("[data-dam-mine]").isVisible() && !(await page.locator("path.argus-dam-axis").count()), "Modo «Scelgo io»: niente ricerca automatica, strumenti per il sito");
    // asse disegnato di traverso alla valle, dove Argus aveva messo la D1 (allungato)
    await page.locator("[data-dam-axis]").click(); await page.waitForTimeout(400);
    const ayc = ax.y + ax.height / 2;
    await page.mouse.click(ax.x - ax.width * 0.15, ayc); await page.waitForTimeout(250);
    await page.mouse.click(ax.x + ax.width * 1.15, ayc); await page.waitForTimeout(250);
    await page.locator('button:has-text("Fine")').first().click();
    await page.locator("[data-dam-mine-res]").waitFor({ timeout: 120000 });
    const ar = await page.locator("[data-dam-mine-res]").innerText(); console.log("  asse: " + ar.replace(/\s*\n\s*/g, " | ").slice(0, 300));
    ok(/Diga sull.asse disegnato/.test(ar) && /Asse disegnato lungo/.test(ar) && /(Consiglio: acqua alta|Nessuna altezza fino a|Con questo asse le spalle)/.test(ar), "Asse forzato dall'utente: Argus dimensiona la diga su quell'asse");
    await page.locator("[data-dam-mine-res] button", { hasText: "Chiudi" }).click(); await page.waitForTimeout(300);
    await page.locator("[data-dam-pick]").click(); await page.waitForTimeout(400);
    await page.mouse.click(ax.x + ax.width / 2 + 6, ax.y + ax.height / 2 + 4);
    await page.locator("[data-dam-mine-res]").waitFor({ timeout: 120000 });
    const mr = await page.locator("[data-dam-mine-res]").innerText(); console.log("  punto: " + mr.replace(/\s*\n\s*/g, " | ").slice(0, 420));
    ok(/Diga nel punto segnato/.test(mr) && /Impluvio a \d+ m dal punto/.test(mr), "Punto segnato: trova l'impluvio vicino");
    ok(/Consiglio: acqua alta|Nessuna altezza fino a/.test(await page.locator("[data-dam-mine-rec]").innerText()), "Punto segnato: consiglio sull'altezza");
    ok(await page.locator("[data-dam-mine-table] tbody tr").count() >= 3, `Tabella delle altezze: ${await page.locator("[data-dam-mine-table] tbody tr").count()} righe`);
    // invaso disegnato: rettangolo sopra i campi
    const fbx = await page.evaluate(() => { let best = null; for (const el of document.querySelectorAll("path.leaflet-interactive")) { if (el.classList.contains("argus-dam-lake") || el.classList.contains("argus-dam-axis")) continue; const b = el.getBoundingClientRect(); if (b.width > 30 && (!best || b.width * b.height > best.width * best.height)) best = { x: b.x, y: b.y, width: b.width, height: b.height }; } return best; });
    await page.locator("[data-dam-pond]").click(); await page.waitForTimeout(400);
    const px = fbx.x + fbx.width * 0.3, py = fbx.y - 70, pw = 50, ph = 36;
    for (const [dx, dy] of [[0, 0], [pw, 0], [pw, -ph], [0, -ph]]) { await page.mouse.click(px + dx, py + dy); await page.waitForTimeout(250); }
    await page.locator('button:has-text("Fine")').first().click();
    await page.waitForFunction(() => /Invaso disegnato/.test(document.querySelector("[data-dam-mine-res]")?.textContent || ""), null, { timeout: 60000 });
    const pr = await page.locator("[data-dam-mine-res]").innerText(); console.log("  invaso: " + pr.replace(/\s*\n\s*/g, " | ").slice(0, 520));
    ok(/Consiglio: profondità utile [\d,]+ m/.test(pr), "Invaso disegnato: consiglio sulla profondità");
    ok(/(va riempito dalla fonte|con la sola pioggia)/.test(pr), "Invaso disegnato: dice se basta la pioggia o quanto pompare");
    await page.screenshot({ path: path.join(SH, "d2_mine.png") });
  }
  await page.waitForTimeout(6000);
  // eliminazione di un invaso (alla fine: sposta la mappa)
  {
    await page.locator('[data-dam-mode-opt="auto"]').click(); await page.waitForTimeout(600);
      const n0 = await page.locator("[data-dam-site]").count();
    await page.locator("[data-dam-site] > button").last().click(); await page.waitForTimeout(400);   // si elimina l'ultimo: D1 serve dopo
    const delId = await page.locator("[data-dam-site]:has([data-dam-detail])").getAttribute("data-dam-site");
    await page.locator("[data-dam-del]").click(); await page.waitForTimeout(600);
    const ids = await page.locator("[data-dam-site]").evaluateAll((els) => els.map((e) => e.getAttribute("data-dam-site")));
    ok(ids.length === n0 - 1 && !ids.includes(delId), `Invaso D${delId} eliminato: restano ${ids.join(", ")}`);
    ok(!(await page.locator(".argus-dam-label", { hasText: new RegExp(`^D${delId}$`) }).count()), "Tolto anche dalla mappa");
    ok(await page.locator("[data-dam-site]:has([data-dam-detail])").getAttribute("data-dam-site") === ids[0], `Scheda aperta sul primo invaso rimasto (D${ids[0]})`);
    // salvataggio della diga nel progetto: invaso + rilevato come area esclusa
    if (await page.locator("[data-dam-save]").count()) { await page.locator("[data-dam-save]").click(); await page.waitForTimeout(700); }
    ok(await page.locator("[data-dam-saved]").count() === 1, `Diga D${ids[0]} salvata nel progetto`);
    globalThis.__savedDam = Number(ids[0]);
  }
  // nomi di cliente e progetto modificabili
  await page.locator('[data-rename="client"]').click();
  await page.locator('[data-rename-input="client"]').fill(CN + " srl"); await page.locator('[data-rename-save="client"]').click(); await page.waitForTimeout(800);
  await page.locator('[data-rename="project"]').click();
  await page.locator('[data-rename-input="project"]').fill(PN + " – diga"); await page.keyboard.press("Enter"); await page.waitForTimeout(800);
  const cls = await call("/clients", null, tok, "GET"), prs = await call(`/projects`, null, tok, "GET");
  ok(cls.some((c) => c.id === cl.id && c.name === CN + " srl") && prs.some((x) => x.id === p.id && x.name === PN + " – diga"), "Cliente e progetto rinominati");
  ok(await page.locator(`option:text-is("${PN} – diga")`).count() === 1 && await page.locator(`select:has(option:text-is("${CN} srl"))`).inputValue() === String(cl.id), "Nomi nuovi nelle tendine, selezione invariata");
  {
    const lays = await call(`/projects/${p.id}/layers`, null, tok, "GET");
    const L = Array.isArray(lays) ? lays : lays.items || [];
    const wi = (L.find((l) => l.kind === "waters")?.data?.items || []).find((w) => w.dam === globalThis.__savedDam);
    const ex = Object.values(L.find((l) => l.kind === "styles")?.data?.excl || {}).flat().filter((e) => e.dam === globalThis.__savedDam);
    ok(wi && wi.role === "pond" && wi.depth_m > 0, `Diga salvata: invaso ${wi ? wi.area_ha + " ha, prof. media " + wi.depth_m + " m" : "assente"}, rilevato escluso in ${ex.length} campi (la D1 è fuori dai campi)`);
  }
  const pj = await call(`/projects/${p.id}`, null, tok, "GET");
  console.log("  impostazioni del progetto: " + Math.round(JSON.stringify(pj.settings).length / 1000) + " kB, dighe " + Math.round(JSON.stringify(pj.settings?.dams ?? {}).length / 1000) + " kB");
  const dm = pj.settings?.dams;
  ok(dm?.mine?.res?.kind === "pond" && dm?.cfg?.mode === "auto" && dm?.cfg?.placement === "both", "Sito dell'utente e modo salvati nel progetto");
  ok(dm?.cfg?.src === "manual" && dm?.cfg?.crop === "mais" && dm?.cfg?.weeks === 10 && (dm?.res?.sites?.length ?? 0) === n - 1 && !dm.res.sites.some((x) => x.id === 6) && dm.res.sites.every((x) => x.curve?.length && !x.curve[0].draw_m), `Ricerca salvata nel progetto senza l'invaso eliminato, curve alleggerite (${dm?.res?.sites?.length ?? 0} siti)`);
  // una nuova ricerca non tocca le dighe salvate: tengono numero e nome, i siti nuovi continuano la numerazione
  {
    await page.locator('[data-dam-page="siti"]').click().catch(() => {}); await page.waitForTimeout(300);
    const before = await page.locator("[data-dam-site]").evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-dam-site"))));
    await page.locator("[data-dam-run]").click(); await page.waitForTimeout(800);
    await page.waitForFunction(() => !/Ricerca in corso/.test(document.querySelector("[data-dam-run]")?.textContent || ""), null, { timeout: 120000 });
    await page.waitForTimeout(500);
    const after = await page.locator("[data-dam-site]").evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-dam-site"))));
    const sv = globalThis.__savedDam, mx = Math.max(...before);
    console.log(`  prima ${before.join(",")} → dopo ${after.join(",")}`);
    ok(after.includes(sv) && after.filter((x) => x !== sv).every((x) => x > sv) && new Set(after).size === after.length && /DIGA\s*Diga D/.test(await page.locator("[data-left-lakes]").innerText()), `Nuova ricerca: la D${sv} salvata resta com'è, i siti nuovi hanno numeri dopo D${sv}`);
  }
  // riaprire la pagina Dighe senza ricerca: solo le dighe salvate, non ridisegnate; le nascoste restano nascoste
  {
    const sv = globalThis.__savedDam, ax = () => page.locator("path.argus-dam-axis").count(), st = () => page.locator("path.argus-dam-stream").count();
    const ids = () => page.locator("[data-dam-site]").evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-dam-site"))));
    const go = async (x) => { await page.locator(`button[title="${x}"]`).first().click(); await page.waitForTimeout(900); };
    const all = (await ids()).length;
    await go("Clima"); await go("Dighe");
    ok(await ax() === 0 && await st() === 0 && (await ids()).join() === String(sv), `Pagina riaperta: sulla mappa niente di nuovo, in elenco solo la D${sv} salvata`);
    await page.locator("[data-dam-show-prop]").click(); await page.waitForTimeout(500);
    ok((await ids()).length === all && await ax() === all - 1, "Le proposte non salvate si richiamano col pulsante");
    await go("Clima"); await go("Dighe");
    await page.locator("[data-left-lake]").filter({ hasText: `D${sv}` }).locator("button").first().click(); await page.waitForTimeout(500);
    await go("Clima"); await go("Dighe");
    ok(await ax() === 0 && !(await page.locator("path.argus-excl-dam").count()), "Diga nascosta: resta nascosta riaprendo la pagina, corpo compreso");
    await page.waitForTimeout(3000);
    await page.reload(); await page.waitForTimeout(8000); 
    if (!(await page.locator("[data-left-lake]").count())) { await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200); await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(4000); }
    await go("Dighe");
    ok(await ax() === 0 && (await ids()).join() === String(sv), "Anche dopo il ricaricamento: solo la diga salvata");
    await page.locator("[data-dam-site] > button").first().click(); await page.waitForTimeout(400);
    ok(await page.locator("[data-dam-h-up]").isEnabled() || await page.locator("[data-dam-h-down]").isEnabled(), "Curve salvate: l'altezza si modifica ancora dopo il ricaricamento");
    await page.locator("[data-left-lake]").filter({ hasText: `D${sv}` }).locator("[data-left-lake-del]").click(); await page.waitForTimeout(500);
    await go("Clima"); await go("Dighe");
    ok(!(await ids()).includes(sv), "Diga tolta dalla lista a sinistra: non ricompare");
  }
  ok(errors.length === 0, `Nessun errore JavaScript${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
} catch (e) { console.log("✗ ERRORE", e.message); fail++; await page.screenshot({ path: path.join(SH, "d_err.png") }).catch(() => {}); }
await browser.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
