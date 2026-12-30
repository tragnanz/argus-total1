// Pagina Campi: consigli di impianto per vigneti e frutteti (orientamento, capezzagne interne per la raccolta,
// capezzagna di testata, maglia frangivento dal vento del sito, impollinazione).
// Uso: ARGUS_URL=… ARGUS_API=… SHOTS=<cartella> node tests/e2e/plan-advice-check.mjs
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
const EMAIL = process.env.ARGUS_EMAIL || "plan-check@argus.test", PASS = "Password123!";
const tok = (await call("/auth/login", { email: EMAIL, password: PASS }).catch(() => call("/auth/register", { email: EMAIL, password: PASS, organization_name: "Plan" }))).access_token;
// campo 1.500 × 800 m ruotato di 60° (lato lungo verso ENE), vicino a Foggia
const lat0 = 41.46, lng0 = 15.55, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540, a = 60 * Math.PI / 180;
const P = (x, y) => { const X = x * Math.cos(a) + y * Math.sin(a), Y = -x * Math.sin(a) + y * Math.cos(a); return [lng0 + X / kx, lat0 + Y / ky]; };
const AREA = [P(0, 0), P(800, 0), P(800, 1500), P(0, 1500), P(0, 0)].map(([x, y]) => [x, y]);
const RUN = String(Date.now() % 100000), CN = `Vigne ${RUN}`, PN = `Vigneto ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
await call("/areas", { project_id: p.id, name: "Vigna lunga", geojson: { type: "Polygon", coordinates: [AREA] }, area_ha: 120 }, tok);
// vento del sito (come lo salva l'app dopo NASA POWER): da ovest-nordovest, 4,2 m/s di media
const wind = [4.6, 4.8, 4.7, 4.3, 3.9, 3.7, 3.8, 3.7, 3.8, 4.1, 4.4, 4.6], wdir = [290, 295, 300, 290, 285, 280, 300, 305, 300, 295, 290, 288];
const z = Array(12).fill(1);
await call(`/projects/${p.id}`, { settings: { site_climate: { key: "x", data: { tmax: z, tmin: z, rh: z, wind, wdir, rs: z, eto_day: [1, 1.5, 2.5, 3.5, 4.5, 5.5, 6.2, 5.6, 4, 2.6, 1.6, 1], eto_month_mm: z } } } }, tok, "PATCH");
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1700, height: 950 } })).newPage();
const errors = []; page.on("pageerror", (e) => { errors.push(e.message); console.log("PAGEERR", e.stack?.slice(0, 1500)); }); page.on("console", (m) => { if (m.type() === "error") console.log("CONSOLE", m.text().slice(0, 1500)); }); page.on("dialog", (d) => d.accept());
const adv = (k) => page.locator(`[data-advice="${k}"]`).innerText().catch(() => "");
try {
  await page.goto(URL); await page.waitForLoadState("networkidle").catch(() => {}); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3500);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(3000);
  await page.locator("span,div,button", { hasText: /^Vigna lunga$/ }).filter({ hasNot: page.locator(".leaflet-tooltip") }).locator("visible=true").first().click().catch(() => {}); await page.waitForTimeout(800);
  await page.locator('button[title="Campi"]').first().click(); await page.waitForTimeout(800);
  await page.locator("[data-field-crop]").selectOption("vite_vino"); await page.waitForTimeout(2500);
  ok(await page.locator("[data-plan-advice]").isVisible(), "Consigli di impianto nello stesso pannello Campi");
  const o = await adv("orient"); console.log("  orientamento: " + o.replace(/\s+/g, " "));
  ok(/Consigliato: (Nord–sud|Parallelo al vento) \(\d+°\)/.test(o) && /Lato lungo\s*60°/.test(o) && /attuale/.test(o), "Orientamento: tre opzioni a confronto (nord–sud, vento, lato lungo), attuale sul lato lungo");
  const ow = await page.locator("[data-orient-wind]").innerText().catch(() => "");
  console.log("  vento: " + ow.replace(/\s+/g, " "));
  ok(/Vento medio [\d,]+ m\/s a 2 m/.test(ow) && /(debole|moderato|forte|variabile)/.test(ow), "Orientamento: consiglio se considerare il vento in base al vento medio");
  const al = await adv("alleys"); console.log("  raccolta: " + al.replace(/\s+/g, " "));
  ok(/Filari lunghi fino a/.test(al) && /300 m/.test(al) && /Spezza i filari/.test(al), "Vendemmia meccanica: filari oltre 300 m, consiglio di spezzarli");
  const hd = await adv("headland"); console.log("  testata: " + hd.replace(/\s+/g, " "));
  ok(/servono almeno 8 m/.test(hd), "Capezzagna di 6 m: ne servono almeno 8 per la vendemmiatrice");
  const wb = await adv("windbreak"); console.log("  frangivento: " + wb.replace(/\s+/g, " "));
  // il vento è quello vero del sito se l'app ha già letto NASA POWER, altrimenti quello di prova
  const mU = Number((/media ([\d,]+) m\/s/.exec(wb) || [])[1]?.replace(",", ".")), dM = Number((/ogni (\d+) m \(/.exec(wb) || [])[1]), kH = Number((/≈(\d+) volte/.exec(wb) || [])[1]);
  const kExp = mU >= 5 ? 8 : mU >= 3.5 ? 10 : mU >= 2 ? 15 : 0;
  ok(/Vento dominante da \d+°/.test(wb) && kH === kExp && dM === kH * 12 && /secondarie parallele ogni \d+ m/.test(wb) && /piante/.test(wb), `Frangivento: vento medio ${mU} m/s → principali ogni ${dM} m (${kH} × 12 m)`);
  ok(!(await page.locator('[data-advice="pollin"]').count()), "Vite da vino: nessun consiglio di impollinazione");
  const rows0 = await page.locator("[data-plan-box]").innerText();
  await page.locator("[data-advice-alleys]").click(); await page.waitForTimeout(1500);
  const al2 = await adv("alleys"); console.log("  dopo: " + al2.replace(/\s+/g, " "));
  const segMax = Number((/tratto più lungo ([\d.]+) m/.exec(al2) || [])[1]?.replace(/\./g, ""));
  ok(/Filari spezzati da \d+ capezzagne interne larghe 6 m/.test(al2) && segMax <= 300, `Filari spezzati: tratto più lungo ${segMax} m`);
  const rows1 = await page.locator("[data-plan-box]").innerText();
  ok(rows0 !== rows1, "Tabella dei filari aggiornata (meno superficie a filari)");
  const bl = await adv("blocks"); console.log("  blocchi: " + bl.replace(/\s+/g, " "));
  ok(/largo \d+ m di traverso/.test(bl), "Blocchi: larghezza del campo di traverso ai filari");
  if (await page.locator("[data-advice-lanes]").count()) {
    await page.locator("[data-advice-lanes]").click(); await page.waitForTimeout(1500);
    const bl2 = await adv("blocks"); console.log("  dopo: " + bl2.replace(/\s+/g, " "));
    ok(/Campo diviso in blocchi di circa [\d,]+ ha da \d+ strade parallele/.test(bl2), "Campo diviso in blocchi");
    // ettari per blocco a mano: 5 ha → blocchi più piccoli, più strade
    const nOf = (x) => Number((/da (\d+) strade/.exec(x) ?? [0, 0])[1]);
    const inp = page.locator("[data-advice-block-ha]"); await inp.click({ clickCount: 3 }); await inp.fill("5"); await inp.press("Tab"); await page.waitForTimeout(1500);
    const bl3 = await adv("blocks"); console.log("  5 ha: " + bl3.replace(/\s+/g, " ").slice(0, 160));
    const ha3 = Number((/blocchi di circa ([\d,]+) ha/.exec(bl3) ?? [0, "0"])[1].replace(",", "."));
    ok(Math.abs(ha3 - 5) <= 1.5 && /capezzagne interne: \d+ × \d+ blocchi/.test(bl3), `Ettari per blocco a mano: circa ${ha3} ha, divisi nei due sensi`);
    // un blocco si seleziona col clic: misure di larghezza e lunghezza
    const bb = await page.locator("path.argus-block").evaluateAll((els) => els.map((e) => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width }; }).filter((b) => b.w > 8 && b.x > 380 && b.x < 1250 && b.y > 150 && b.y < 880));
    ok(bb.length > 3, `Blocchi cliccabili sulla mappa: ${bb.length}`);
    if (bb.length) { await page.mouse.click(bb[0].x, bb[0].y); await page.waitForTimeout(500); }
    const dims = await page.locator(".argus-block-dim").allInnerTexts(); await page.screenshot({ path: path.join(SH, "pa_block.png") });
    console.log("  blocco: " + dims.join(" | "));
    ok(await page.locator("path.argus-block-sel").count() === 1 && dims.some((d) => /↔ [\d.]+ m/.test(d)) && dims.some((d) => /↕ [\d.]+ m/.test(d)) && dims.some((d) => /Blocco [A-Z]\d+ · [\d,]+ ha/.test(d)), "Blocco selezionato con larghezza, lunghezza ed ettari");
    if (bb.length) { await page.mouse.click(bb[0].x, bb[0].y); await page.waitForTimeout(400); }
    ok(!(await page.locator("path.argus-block-sel").count()), "Secondo clic sullo stesso blocco: deselezionato");
    if (bb.length) { await page.mouse.click(bb[0].x, bb[0].y); await page.waitForTimeout(400); }
    await page.keyboard.press("Escape"); await page.waitForTimeout(400);
    ok(!(await page.locator("path.argus-block-sel").count()), "Esc: esce anche dalla selezione del blocco");
    ok(!(await page.locator("[data-advice-headland]").count()), "Esc: esce anche dal campo");
    await page.locator('button[title^="Seleziona · trascina"]').first().click(); await page.waitForTimeout(1200);
  }
  await page.locator("[data-advice-headland]").click(); await page.waitForTimeout(800);
  ok(/sufficienti/.test(await adv("headland")), "Capezzagna portata a 8 m");
  await page.locator("[data-advice-wbshow]").check(); await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(SH, "p1_consigli_vite.png") });
  await page.locator("[data-advice-ns]").click(); await page.waitForTimeout(1500);
  const o2 = await adv("orient"); ok(/Nord–sud\s*0°[^\n]*attuale/.test(o2.replace(/\n/g, " ").replace(/\s+/g, " ")) || /Nord–sud 0° .*? attuale/.test(o2.replace(/\s+/g, " ")), "Usa nord–sud: filari riorientati");
  await page.locator("[data-field-crop]").selectOption("mandorlo"); await page.waitForTimeout(2000);
  const po = await adv("pollin"); console.log("  impollinazione: " + po.replace(/\s+/g, " "));
  ok(/autofertile/.test(po) && /circa [\d.]+ piante impollinatrici/.test(po), "Mandorlo: consiglio di impollinazione con il numero di piante");
  ok(/raccolta meccanica/.test(await adv("alleys")) || /meccanica/.test(await adv("alleys")), "Mandorlo: raccolta meccanica (scuotitore) di partenza");
  await page.locator("[data-advice-harvest]").selectOption("man"); await page.waitForTimeout(800);
  ok(/manuale/.test(await adv("alleys")), "Raccolta manuale selezionabile");
  await page.screenshot({ path: path.join(SH, "p2_consigli_mandorlo.png") });
  // persistenza: dopo il salvataggio automatico i consigli applicati restano
  await page.waitForTimeout(4000);
  const pj = await call(`/projects/${p.id}`, null, tok, "GET");
  const fpl = Object.values(pj.settings?.field_plans ?? {})[0] || {};
  ok(fpl.alleyL > 0 && fpl.laneL > 0 && fpl.wbShow === true && fpl.harvest === "man", `Salvato nel progetto: ${JSON.stringify({ alleyL: fpl.alleyL, alleyW: fpl.alleyW, wbShow: fpl.wbShow, harvest: fpl.harvest })}`);
  ok(errors.length === 0, `Nessun errore JavaScript${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
} catch (e) { console.log("✗ ERRORE", e.message, "| JS:", errors.slice(0, 3).join(" | ")); fail++; }
await browser.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
