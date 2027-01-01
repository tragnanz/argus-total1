// Commenti → campi, aree escluse, laghi, strade, canali, poligoni, punti del progetto.
import { createRequire } from "node:module"; import path from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = (process.env.ARGUS_API || "http://localhost:8000") + "/api", SH = process.env.SHOTS || "/tmp";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
async function call(p, body, tok, method = "POST") { const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.status === 204 ? null : r.json(); }
const EMAIL = process.env.ARGUS_EMAIL || "quick-check@argus.test", PASS = "Password123!";
const tok = (await call("/auth/login", { email: EMAIL, password: PASS }).catch(() => call("/auth/register", { email: EMAIL, password: PASS, organization_name: "Conv" }))).access_token;
const la = 41.46, ln = 15.55, kx = 111320 * Math.cos(la * Math.PI / 180), P = (x, y) => [ln + x / kx, la + y / 110540], R = String(Date.now() % 100000);
const cl = await call("/clients", { name: `Conv ${R}` }, tok), p = await call("/projects", { name: `Conversione ${R}`, client_id: cl.id }, tok);
await call("/areas", { project_id: p.id, name: "Tenuta", geojson: { type: "Polygon", coordinates: [[P(0, 0), P(1500, 0), P(1500, 900), P(0, 900), P(0, 0)]] }, area_ha: 135 }, tok);
const pt = (t, x, y, o = {}) => ({ uid: crypto.randomUUID().replace(/-/g, ""), kind: "note", data: { lat: P(x, y)[1], lng: P(x, y)[0], title: t, note: "", color: "#2563eb", at: new Date(Date.now() - 1e6 + seq++ * 1000).toISOString(), ...o } }); let seq = 0;
// «A» = angoli di un quadrato di 200 m rilevati in ordine sparso (a farfalla) · «S» = linea · «P» = singoli
const sq = [["A1", 100, 100], ["A2", 300, 300], ["A3", 300, 100], ["A4", 100, 300]], ln5 = [["S1", 500, 100], ["S2", 600, 150], ["S3", 700, 120], ["S4", 820, 180]];
const rr = await call(`/projects/${p.id}/field/records`, { records: [...sq, ...ln5, ["Pozzo", 1000, 500], ["Vasca", 1200, 600]].map(([t, x, y]) => pt(t, x, y, t === "Pozzo" ? { note: "acqua a 12 m" } : {})) }, tok); ok(rr.results.every((x) => x.ok), "10 punti arrivati dal campo");
const b = await chromium.launch({ args: ["--no-sandbox"] }), pg = await (await b.newContext({ viewport: { width: 1500, height: 950 }, locale: "it-IT" })).newPage(), errs = []; pg.on("pageerror", (e) => errs.push(e.message)); pg.on("dialog", (d) => d.accept());
const L = (s) => pg.locator(s), w = (ms) => pg.waitForTimeout(ms), info = () => L("[data-conv-info]").innerText(), shapes = () => L("path.argus-conv-shape").count();
const pick = async (re) => { for (const r of await L("[data-geo-comments] [data-geo-note]").all()) if (re.test(await r.innerText())) await r.locator("[data-conv-pick]").check(); await w(250); };
const open = async () => { if (await L("[data-conv-open]").count()) await L("[data-conv-open]").click(); await w(250); }, left = () => L("[data-left-comment]").count();
try {
  await pg.goto(URL); await pg.waitForLoadState("networkidle").catch(() => {}); await pg.evaluate((t) => localStorage.setItem("argus-total-token", t), tok); await pg.goto(URL); await w(3500);
  await L(`select:has(option:text-is("Conv ${R}"))`).selectOption({ label: `Conv ${R}` }); await w(1200); await L(`select:has(option:text-is("Conversione ${R}"))`).selectOption({ label: `Conversione ${R}` }); await w(3500);
  await L('button[title="Commenti"]').last().click(); await w(600); await open();
  ok(await L("[data-conv-pick]").count() === 10 && await L("[data-conv-run]").isDisabled(), "Modalità di scelta: 10 caselle, pulsante spento");
  await pick(/^A\d/); let i = await info(); ok(/ 4 ha/.test(i) && await shapes() === 1, `Punti in ordine sparso → quadrato senza incroci, in anteprima: ${i}`); await pg.screenshot({ path: path.join(SH, "conv_anteprima.png") });
  await L("[data-conv-order]").selectOption("time"); await w(200); ok(!/ 4 ha/.test(await info()), "Nell'ordine di rilievo sarebbe incrociato: " + await info()); await L("[data-conv-order]").selectOption("auto");
  await L("[data-conv-name]").fill("Campo nuovo"); await L("[data-conv-run]").click(); await w(900); ok(await left() === 6, `Campo creato, i 4 punti escono dai commenti (${await left()} rimasti)`);
  await open(); await L('[data-conv-to="canale"]').click(); await pick(/^S\d/); await L("[data-conv-keep]").check(); await L("[data-conv-run]").click(); await w(4000); ok(await left() === 6 && /Canale 1/.test(await L("body").innerText()), "Canale creato, punti tenuti");
  await open(); await L('[data-conv-to="strada"]').click(); await pick(/^S[12]\b/); await pick(/^S[34]\b/); i = await info(); ok(/Lunghezza/.test(i), "Strada: " + i); await L("[data-conv-run]").click(); await w(900); ok(await left() === 2, "Strada creata");
  // cerchio da un solo punto, tenendo il commento perché ha una nota
  await open(); await L('[data-conv-to="lago"]').click(); await pick(/Pozzo/); ok(await L("[data-conv-keep]").isChecked(), "Il punto con una nota di norma si tiene"); await L("[data-conv-r]").fill("1000"); ok(await L("[data-conv-r]").inputValue() === "1.000", "Raggio con il separatore delle migliaia"); await L("[data-conv-r]").fill("100"); await w(200); i = await info(); ok(/3,1\d ha/.test(i), "Un punto solo → cerchio di 100 m: " + i);
  await L("[data-conv-run]").click(); await w(900); ok(await left() === 2 && /Pozzo/.test(await L("[data-left-lakes]").innerText()), "Lago creato, commento tenuto");
  // area esclusa, poi poligono, poi punto del progetto
  await open(); await L('[data-conv-to="esclusa"]').click(); await pick(/Vasca/); await L("[data-conv-r]").fill("50"); await L("[data-conv-run]").click(); await w(900); ok(await left() === 1, "Area esclusa dentro il campo che la contiene");
  await open(); await L('[data-conv-to="poligono"]').click(); await pick(/Pozzo/); await L("[data-conv-keep]").check(); await L("[data-conv-run]").click(); await w(900); ok(await left() === 2 && await L("path.argus-comment-shape").count() === 1, "Poligono nei commenti");
  await open(); await L('[data-conv-to="punto"]').click(); await pick(/Pozzo/); await L("[data-conv-run]").click(); await w(900); ok(await left() === 1, "Il punto passa fra i punti del progetto, il poligono resta");
  await open(); await L("[data-conv-all]").click(); await pg.keyboard.press("Escape"); await w(300); ok(await L("[data-conv]").count() === 0, "Esc esce dalla scelta");
  // scelta con un'area sulla mappa
  await open(); await L('[data-conv-to="campo"]').click(); await L("[data-conv-lasso]").click(); await w(300); const bx = await L("path.argus-comment-shape").boundingBox(), m = 14; for (const [x, y] of [[bx.x - m, bx.y - m], [bx.x + bx.width + m, bx.y - m], [bx.x + bx.width + m, bx.y + bx.height + m], [bx.x - m, bx.y + bx.height + m], [bx.x - m, bx.y - m]]) { await pg.mouse.click(x, y); await w(300); } await w(500);
  ok(/1\s*selezionati/.test(await L("[data-conv]").innerText()), "Scelto con un'area sulla mappa"); await L("[data-conv-run]").click(); await w(900); ok(await left() === 0, "Anche il poligono diventa un campo");
  let A = [], s = {}, ly = []; for (let k = 0; k < 40; k++) { await w(1000); A = await call(`/projects/${p.id}/areas`, null, tok, "GET"); s = (await call(`/projects/${p.id}`, null, tok, "GET")).settings; ly = await call(`/projects/${p.id}/layers`, null, tok, "GET"); if (A.length >= 3 && ly.some((x) => x.kind === "roads") && !(s.map_notes || []).some((n) => n.fuid)) break; }
  const ten = A.find((a) => a.name === "Tenuta"), cn = A.find((a) => a.name === "Campo nuovo"), js = JSON.stringify(ly) + JSON.stringify(s);
  ok(cn && cn.parent_area_id === ten.id && Math.abs(cn.area_ha - 4) < 0.1, `Salvato: «Campo nuovo» dentro «Tenuta», ${cn?.area_ha} ha`); ok(A.length === 3, `Campi salvati: ${A.map((a) => a.name).join(", ")}`);
  ok(ly.find((x) => x.kind === "roads")?.data.items.length === 1 && ly.find((x) => x.kind === "waters")?.data.items.some((x) => x.role === "lake"), "Strada e lago salvati"); ok(ly.find((x) => x.kind === "canals")?.data.items.length === 1, "Canale salvato"); ok(/Vasca/.test(js), "Area esclusa salvata");
  const nt = (s.map_notes || []).filter((n) => n.title === "Pozzo"); ok(nt.length === 1 && !nt[0].fuid && nt[0].note === "acqua a 12 m", "Punto del progetto salvato con la nota, senza doppioni"); await pg.screenshot({ path: path.join(SH, "conv_fine.png") });
} catch (e) { await pg.screenshot({ path: path.join(SH, "conv_err.png") }); ok(false, "ERRORE " + e.message.slice(0, 300)); }
ok(!errs.length, "Nessun errore JS " + errs.slice(0, 3).join(" | ")); await b.close(); console.log(fail ? `${fail} controlli falliti` : "Tutto ok"); process.exit(fail ? 1 : 0);
