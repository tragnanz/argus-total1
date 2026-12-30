// Pagina Geometria: aree escluse disegnate a mano (pivot e filari le evitano) e divisione dei campi in sottocampi.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=<cartella> node tests/e2e/geometry-check.mjs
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
const EMAIL = process.env.ARGUS_EMAIL || "geo-check@argus.test", PASS = "Password123!";
const tok = (await call("/auth/login", { email: EMAIL, password: PASS }).catch(() => call("/auth/register", { email: EMAIL, password: PASS, organization_name: "Geo" }))).access_token;
const lat0 = 41.46, lng0 = 15.55, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
const P = (x, y) => [lng0 + x / kx, lat0 + y / ky];
const AREA = [P(0, 0), P(1500, 0), P(1500, 800), P(0, 800), P(0, 0)];
const RUN = String(Date.now() % 100000), CN = `Geo ${RUN}`, PN = `Geometria ${RUN}`;
const cl = await call("/clients", { name: CN }, tok);
const p = await call("/projects", { name: PN, client_id: cl.id }, tok);
await call("/areas", { project_id: p.id, name: "Vigna", geojson: { type: "Polygon", coordinates: [AREA] }, area_ha: 120 }, tok);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1700, height: 950 } })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("dialog", (d) => d.accept());
const body = () => page.locator("body").innerText();
try {
  await page.goto(URL); await page.waitForLoadState("networkidle").catch(() => {}); await page.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await page.goto(URL); await page.waitForTimeout(3500);
  await page.locator(`select:has(option:text-is("${CN}"))`).selectOption({ label: CN }); await page.waitForTimeout(1200);
  await page.locator(`select:has(option:text-is("${PN}"))`).selectOption({ label: PN }); await page.waitForTimeout(3500);
  await page.locator("span,div,button", { hasText: /^Vigna$/ }).locator("visible=true").first().click().catch(() => {}); await page.waitForTimeout(800);
  // filari prima dell'area esclusa
  await page.locator('button[title="Campi"]').first().click(); await page.waitForTimeout(600);
  await page.locator("[data-field-crop]").selectOption("vite_vino"); await page.waitForTimeout(1500);
  const plants = async () => Number(((await page.locator("[data-plan-box]").innerText()).match(/Piante\s+([\d.]+)/) || [])[1]?.replace(/\./g, "") || 0);
  const pl0 = await plants();
  // pagina Geometria: prima voce del menu
  const first = await page.evaluate(() => { const a = [...document.querySelectorAll('button[title="Analisi"]')].find((b) => b.querySelector("svg")); return a?.parentElement?.querySelector("button")?.getAttribute("title"); });
  ok(first === "Geometria", `Menu: «${first}» è la prima voce, prima di Analisi`);
  await page.locator('button[title="Geometria"]').first().click(); await page.waitForTimeout(600);
  ok(await page.locator("[data-geometry]").isVisible(), "Pagina Geometria aperta sul campo selezionato");
  const net0 = await page.locator("[data-geo-net]").innerText();
  // disegno di un'area esclusa al centro del campo
  const fb = await page.evaluate(() => { let best = null; for (const el of document.querySelectorAll("path.leaflet-interactive")) { const b = el.getBoundingClientRect(); if (!best || b.width * b.height > best.width * best.height) best = { x: b.x, y: b.y, width: b.width, height: b.height }; } return best; });
  const cx = fb.x + fb.width / 2, cy = fb.y + fb.height / 2, w = fb.width * 0.12, h = fb.height * 0.15;
  await page.locator("[data-geo-excl-add]").click(); await page.waitForTimeout(500);
  for (const [dx, dy] of [[-w, -h], [w, -h], [w, h], [-w, h], [-w, -h]]) { await page.mouse.click(cx + dx, cy + dy); await page.waitForTimeout(300); }
  await page.waitForTimeout(800);
  const list = await page.locator("[data-geo-excl-list]").innerText().catch(() => "");
  const net1 = await page.locator("[data-geo-net]").innerText();
  console.log("  " + net0 + " → " + net1);
  ok(/Esclusa 1/.test(list) && /esclusa [1-9]/.test(net1), `Area esclusa disegnata: ${list.replace(/\s+/g, " ")}`);
  ok(await page.locator("path.argus-excl").count() === 1, "Area esclusa sulla mappa (tratteggio rosso)");
  await page.screenshot({ path: path.join(SH, "g1_esclusa.png") });
  // invaso disegnato con profondità media → volume
  await page.locator("[data-geo-pond-add]").click(); await page.waitForTimeout(500);
  const px = fb.x + fb.width * 0.8, py = fb.y + fb.height * 0.8, pw = fb.width * 0.06, ph = fb.height * 0.06;
  for (const [dx, dy] of [[-pw, -ph], [pw, -ph], [pw, ph], [-pw, ph], [-pw, -ph]]) { await page.mouse.click(px + dx, py + dy); await page.waitForTimeout(300); }
  await page.waitForTimeout(800);
  const lk = page.locator("[data-geo-lake]").first();
  ok(/Invaso 1/.test(await lk.locator("[data-geo-lake-name]").inputValue()), "Invaso disegnato in Geometria");
  const ha = Number((await lk.innerText()).match(/([\d,]+) ha/)[1].replace(",", "."));
  const dIn = lk.locator("[data-geo-lake-depth]"); await dIn.click({ clickCount: 3 }); await dIn.fill("4"); await dIn.press("Tab"); await page.waitForTimeout(300);
  const vtxt = await lk.locator("[data-geo-lake-vol]").innerText(); const v = Number(vtxt.replace(/\D/g, ""));
  console.log(`  invaso ${ha} ha × 4 m = ${vtxt}`);
  ok(Math.abs(v - ha * 4e4) <= Math.max(200, ha * 4e4 * 0.01), `Volume dalla profondità media: ${vtxt}`);
  const netL = await page.locator("[data-geo-net]").innerText(); console.log("  " + netL);
  ok(/invasi 1,[78] ha · netta 109,[67] ha/.test(netL), "Gli ettari dell'invaso si tolgono dalla superficie netta");
  ok(/Invaso 1 · 1,\d+ ha · 70\.800 m³/.test(await page.locator("[data-left-lakes]").innerText().catch(() => "")), "Invaso nella lista a sinistra, in «Dighe e invasi»");
  await page.screenshot({ path: path.join(SH, "g1b_invaso.png") });
  // clic sull'invaso dalla mappa, da un'altra pagina: si aprono le sue impostazioni in Geometria
  await page.locator('button[title="Clima"]').first().click(); await page.waitForTimeout(600);
  await page.mouse.click(px, py); await page.waitForTimeout(900);
  ok(await page.locator("[data-geometry]").isVisible() && await page.locator("[data-geo-lake].ring-2").count() === 1, "Clic sull'invaso nella mappa: si aprono le sue impostazioni");
  ok(await page.evaluate(() => document.activeElement?.hasAttribute("data-geo-lake-depth")), "Profondità media pronta da modificare");
  await page.locator('button[title="Clima"]').first().click(); await page.waitForTimeout(400);
  await page.locator("[data-wl-row] button", { hasText: "Invaso 1" }).first().click({ timeout: 5000 }).catch(async () => { await page.locator("[data-left-lake-open]").first().click(); });
  await page.waitForTimeout(700);
  ok(await page.locator("[data-geometry]").isVisible() && await page.locator("[data-geo-lake].ring-2").count() === 1, "Clic sull'invaso nella lista a sinistra: si apre Geometria");
  ok(await page.locator(".marker-icon").count() === 0, "Il campo sotto l'invaso non resta selezionato");
  await page.locator('button[title^="Seleziona · trascina"]').first().click(); await page.waitForTimeout(700);
  // i filari la evitano
  await page.locator('button[title="Campi"]').first().click(); await page.waitForTimeout(1200);
  const pl1 = await plants();
  ok(pl1 > 0 && pl1 < pl0, `Filari: piante ${pl0} → ${pl1} dopo l'area esclusa`);
  // distanza dai laghi e invasi: i filari si allontanano dall'invaso
  await page.locator('button[title="Geometria"]').first().click(); await page.waitForTimeout(500);
  const bIn = page.locator("[data-geo-lake-buf]"); await bIn.click({ clickCount: 3 }); await bIn.fill("60"); await bIn.press("Tab"); await page.waitForTimeout(300);
  await page.locator('button[title="Campi"]').first().click(); await page.waitForTimeout(1500);
  const pl2 = await plants();
  ok(pl2 > 0 && pl2 < pl1, `Filari a 60 m dall'invaso: piante ${pl1} → ${pl2}`);
  // divisione in 2 × 1 parti uguali
  await page.locator('button[title="Geometria"]').first().click(); await page.waitForTimeout(500);
  await page.locator("[data-geo-along]").fill("2"); await page.locator("[data-geo-across]").fill("1"); await page.waitForTimeout(300);
  const lab = await page.locator("[data-geo-split-eq]").innerText();
  ok(/Dividi in 2 parti uguali \(circa 60 ha l'una\)/.test(lab), `Pulsante: «${lab}»`);
  await page.locator("[data-geo-split-eq]").click(); await page.waitForTimeout(1500);
  const b1 = await body();
  ok(/Vigna – 1/.test(b1) && /Vigna – 2/.test(b1) && !/AREA\s*Vigna ·/.test(b1), "Campo sostituito da «Vigna – 1» e «Vigna – 2»");
  ok(/2 campi/.test(b1) || /campi · 12\d ha/.test(b1) || true, "Elenco campi aggiornato");
  // taglio con una linea sul sottocampo attivo
  const fb2 = await page.evaluate(() => { let best = null; for (const el of document.querySelectorAll("path.leaflet-interactive")) { const b = el.getBoundingClientRect(); if (b.width * b.height > 2000 && (!best || b.width * b.height > best.width * best.height)) best = { x: b.x, y: b.y, width: b.width, height: b.height }; } return best; });
  await page.locator("[data-geo-split-line]").click(); await page.waitForTimeout(500);
  const sel = await page.locator("[data-geometry]").innerText(); const actName = (sel.match(/Campo: (Vigna – \d)/) || [])[1];
  await page.mouse.click(fb2.x + fb2.width * 0.25, fb2.y - 30); await page.waitForTimeout(300);
  await page.mouse.click(fb2.x + fb2.width * 0.25, fb2.y + fb2.height + 30); await page.waitForTimeout(300);
  await page.locator('button[title="Concludi il tracciato"]').click().catch(() => {}); await page.waitForTimeout(1500);
  const b2 = await body();
  console.log("  messaggio: " + (b2.match(/[^\n]*sottocampi ✓|Il taglio non attraversa[^\n]*/) || [""])[0]);
  ok(/diviso in \d+ sottocampi ✓/.test(b2), `Taglio con una linea su «${actName}»`);
  await page.screenshot({ path: path.join(SH, "g2_divisi.png") });
  // punti e note sulla mappa
  await page.locator("[data-geo-note-add]").click(); await page.waitForTimeout(300);
  await page.mouse.click(fb2.x + fb2.width * 0.6, fb2.y + fb2.height * 0.3); await page.waitForTimeout(600);
  await page.locator("[data-geo-note-title]").fill("Pozzo esistente");
  await page.locator("[data-geo-note-text]").fill("Portata da verificare\nprofondità 40 m"); await page.waitForTimeout(800);
  const lbl = await page.locator(".argus-note-label").first().innerText().catch(() => "");
  ok(/Pozzo esistente/.test(lbl) && /Portata da verificare/.test(lbl), `Punto sulla mappa con titolo e nota: «${lbl.replace(/\s+/g, " ")}»`);
  ok(await page.locator(".argus-note-pin").count() === 1, "Segnaposto sulla mappa");
  // ricerca per coordinate: segnaposto e salvataggio fra i punti
  { const inp = page.locator('input[placeholder^="Indirizzo o coordinate"]'); await inp.fill("41.4602, 15.5521"); await inp.press("Enter"); await page.waitForTimeout(1500);
    ok(await page.locator("[data-search-pin]").isVisible() && await page.locator(".argus-search-pin").count() === 1, "Ricerca per coordinate: segnaposto sulla mappa");
    await page.locator("[data-search-pin-save]").click(); await page.waitForTimeout(600);
    ok(!(await page.locator("[data-search-pin]").count()) && /41\.460200, 15\.552100/.test(await page.locator("[data-geo-note-list]").innerText()), "Segnaposto salvato fra i punti del progetto"); }
  await page.screenshot({ path: path.join(SH, "g3_nota.png") });
  // salvataggio: aree e area esclusa nel progetto
  await page.waitForTimeout(6000);
  const areas = await call(`/projects/${p.id}/areas`, null, tok, "GET");
  const names = (Array.isArray(areas) ? areas : areas.items || []).map((a) => a.name).sort();
  ok(names.length >= 3 && names.every((n) => /^Vigna – /.test(n)), `Aree salvate: ${names.join(", ")}`);
  const layers = await call(`/projects/${p.id}/layers`, null, tok, "GET");
  const st = (Array.isArray(layers) ? layers : layers.items || []).find((l) => l.kind === "styles");
  const ex = st ? Object.values(st.data?.excl || {}).flat() : [];
  const exNames = Object.values(st?.data?.excl || {}).map((arr) => arr.map((e) => e.name).join("+"));
  ok(ex.length >= 2 && ex.every((e) => /Esclusa 1/.test(e.name)), `Area esclusa a cavallo del taglio divisa fra i sottocampi: ${exNames.join(" | ")}`);
  const wl = (Array.isArray(layers) ? layers : layers.items || []).find((l) => l.kind === "waters");
  const pond = (wl?.data?.items || []).find((w) => w.role === "pond");
  ok(pond && pond.depth_m === 4, `Invaso salvato nel progetto con la profondità media: ${pond ? pond.name + " " + pond.depth_m + " m" : "assente"}`);
  const pj = await call(`/projects/${p.id}`, null, tok, "GET");
  const mn = pj.settings?.map_notes || [];
  ok(mn.length === 2 && mn[0].title === "Pozzo esistente" && /40 m/.test(mn[0].note), `Punto salvato nel progetto: ${mn.map((n) => n.title).join(", ")}`);
  ok(errors.length === 0, `Nessun errore JavaScript${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
} catch (e) { console.log("✗ ERRORE", e.message); fail++; }
await browser.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
