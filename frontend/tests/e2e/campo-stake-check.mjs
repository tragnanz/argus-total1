// Argus Campo › Tracciatura: picchetti a passo lungo una tubazione, avanzamento, bussola, vibrazione, guida sulla traccia,
// percorso posato e scostamenti, senza rete; poi i commenti in Argus Total. In fondo lo stesso con un disegno di Ceres.
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=<cartella> node tests/e2e/campo-stake-check.mjs
import { createRequire } from "node:module"; import fsx from "node:fs"; import path from "node:path"; import os from "node:os";
import { pick } from "./pick.mjs";
const { chromium } = createRequire(import.meta.url)("playwright");
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = (process.env.ARGUS_API || "http://localhost:8000") + "/api", SH = process.env.SHOTS || "/tmp", TMP = fsx.mkdtempSync(path.join(os.tmpdir(), "stake-"));
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
const call = async (p, body, tok, method = "POST") => { const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.status === 204 ? null : r.json(); };
const cred = { email: process.env.ARGUS_EMAIL || "stake@argus.test", password: "Password123!" }, tok = (await call("/auth/login", cred).catch(() => call("/auth/register", { ...cred, organization_name: "Stake" }))).access_token;
const la = 41.46, lo = 15.55, R = 6378137, dg = 180 / Math.PI, E = (m) => lo + (m / (R * Math.cos(la / dg))) * dg, N = (m) => la + (m / R) * dg, RUN = String(Date.now() % 1e5);   // metri → gradi
const cl = await call("/clients", { name: `Cli ${RUN}` }, tok), pr = await call("/projects", { name: `Traccia ${RUN}`, client_id: cl.id }, tok);
const sq = (x, y, w, h) => ({ type: "Polygon", coordinates: [[[E(x), N(y)], [E(x + w), N(y)], [E(x + w), N(y + h)], [E(x), N(y + h)], [E(x), N(y)]]] });
const ar = await call("/areas", { project_id: pr.id, name: "Nord", geojson: sq(-50, -50, 400, 300), area_ha: 12 }, tok);
const circ = Array.from({ length: 49 }, (_, i) => [E(150 + 100 * Math.sin(i * Math.PI / 24)), N(120 + 100 * Math.cos(i * Math.PI / 24))]);
await call("/layers", { project_id: pr.id, kind: "pivots", name: "P", data: { geojson: { type: "FeatureCollection", features: [
  { type: "Feature", properties: { kind: "pivot", field: ar.id, r: 100, center: [E(150), N(120)] }, geometry: { type: "Polygon", coordinates: [circ] } },
  { type: "Feature", properties: { kind: "pipe", field: ar.id }, geometry: { type: "LineString", coordinates: [[E(0), N(0)], [E(130), N(0)], [E(130), N(60)]] } }] }, meta: {} } }, tok);
await call(`/projects/${pr.id}`, { settings: { systems: { [`a${ar.id}`]: { sys: "lineari", p: { maxLen: 600, minTravel: 200, az: 0 } } } } }, tok, "PATCH");

const b = await chromium.launch({ args: ["--no-sandbox"] }), ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, geolocation: { latitude: N(3), longitude: E(1), accuracy: 0.4 }, permissions: ["geolocation"], acceptDownloads: true }), pg = await ctx.newPage(), errs = [];
pg.on("pageerror", (e) => errs.push(e.message)); pg.on("dialog", (d) => d.accept()); await pg.addInitScript(() => { window.__buzz = []; navigator.vibrate = (v) => { window.__buzz.push(v); return true; }; });
const L = (s) => pg.locator(s), w = (n) => pg.waitForTimeout(n), at = async (x, y, acc = 0.4) => { await ctx.setGeolocation({ latitude: N(y), longitude: E(x), accuracy: acc }); await w(450); }, txt = async (s) => (await L(s).innerText()).replace(/\s+/g, " "), opts = async (s) => L(`${s} option`).allInnerTexts();
const choose = async (s, re) => { const o = await opts(s), i = o.findIndex((x) => re.test(x)); if (i < 0) throw new Error(`${s}: manca ${re} in ${o.join(" | ")}`); await L(s).selectOption({ index: i }); await w(350); };
try {
  await pg.goto(`${URL}/campo`); await w(1000); await pg.evaluate((t) => localStorage.setItem("argus-total-token", t), tok); await pg.goto(`${URL}/campo`); await w(2500); await pg.reload(); await w(2000);
  await L("[data-import-total]").click(); await w(1200); await L(`[data-download="${pr.id}"]`).click(); await L(`[data-local-project="${pr.id}"]`).waitFor({ timeout: 120000 }); await pg.waitForFunction(() => !document.querySelector("[data-progress]"), null, { timeout: 180000 });
  await ctx.setOffline(true); await pg.reload(); await w(2500); await L(`[data-local-project="${pr.id}"] button`).first().click(); await w(3000); await pg.screenshot({ path: path.join(SH, "st_menu.png") });
  await L('[data-action="stake"]').click(); await w(1200);
  const al = await opts("[data-stake-along]"), tg = await opts("[data-stake-target]"); console.log("  linee:", al.join(" | ")); console.log("  punti:", tg.join(" | "));
  ok([/Lungo T1 · Tubazione · 190 m/, /A1b · Bordo/, /L1 · Corsa del carro/, /F1 · Confine del campo · Nord/].every((r) => al.some((x) => r.test(x))) && tg.some((x) => /^A1 · Centro/.test(x)) && tg.some((x) => /^T1\.2/.test(x)), "Senza rete: tubi, bordo del pivot, corsa del lineare e confine; centri e vertici");
  // picchetti ogni 50 m: 0, 50, 100, 130 (vertice), 150, 190 (fine)
  await choose("[data-stake-along]", /Lungo T1/); await L('[data-stake-num="sk"]').fill("50"); await w(300); const st = (await opts("[data-stake-target]")).slice(1).map((x) => x.split(" ")[0]);
  ok(st.join() === "T1+0,T1+50,T1+100,T1+130,T1+150,T1+190", `Picchetti ogni 50 m più vertice e fine: ${st.join(" ")}`);
  await L("[data-stake-near]").click(); await w(400); const d0 = await txt("[data-stake-dist]");
  ok(/3,1\d m/.test(d0) && await L("[data-stake-read]").getAttribute("data-stake-read") === "0", `Distanza dal picchetto T1+0: ${d0}`);
  const a0 = Number(await L("[data-stake-arrow]").getAttribute("data-stake-arrow")); await pg.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", { alpha: 270, absolute: true }))); await w(400); const a1 = Number(await L("[data-stake-arrow]").getAttribute("data-stake-arrow"));
  ok(Math.abs(a0 - 198) < 3 && Math.abs(((a0 - a1 + 360) % 360) - 90) < 3, `Freccia: ${a0}° dal nord, ${a1}° girando il telefono verso est`);
  await at(0.1, 0.1); ok(await L("[data-stake-read]").getAttribute("data-stake-read") === "1" && (await pg.evaluate(() => window.__buzz.length)) === 1, "Entro la tolleranza: verde e vibrazione"); await pg.screenshot({ path: path.join(SH, "st_picchetto.png") });
  await L("[data-stake-rec]").click(); await w(400); ok(/^T1\+50/.test(await txt("[data-stake-target] option:checked")) && /1\/6/.test(await txt("[data-stake-prog]")), `Registrato, passa al successivo: ${await txt("[data-stake-target] option:checked")} · ${await txt("[data-stake-prog]")}`);
  await at(50, 0.8); await L("[data-stake-rec]").click(); await w(400); await pg.screenshot({ path: path.join(SH, "st_successivo.png") });
  // punto singolo e guida sulla traccia
  await choose("[data-stake-along]", /Tutti i punti/); await choose("[data-stake-target]", /^A1 ·/); await at(150.3, 120.4); await L("[data-stake-rec]").click(); await w(300);
  await L('[data-stake-tab="path"]').click(); await choose("[data-stake-line]", /^T1 ·/); await at(40, 2); const g1 = await txt("[data-stake-follow]"); await at(40, -1.5); const g2 = await txt("[data-stake-follow]"); await pg.screenshot({ path: path.join(SH, "st_guida.png") }); await at(40, 0.2); const g3 = await txt("[data-stake-follow]");
  ok(/destra di 2,00 m.*40 m dall'inizio, su 190 m/.test(g1) && /sinistra di 1,50 m/.test(g2) && /Sei sulla traccia/.test(g3), `Guida: ${g1} → ${g2} → ${g3}`);
  // percorso posato, con l'app chiusa a metà
  await at(0, 0.1); await L("[data-stake-start]").click(); await w(300); for (const x of [10, 20, 30, 40, 50, 60]) await at(x, x === 40 ? 0.9 : 0.1); const np = await txt("[data-stake-stop]"); await pg.reload(); await w(2500); await L(`[data-local-project="${pr.id}"] button`).first().click(); await w(2500); await L('[data-action="stake"]').click(); await w(900);
  ok((await txt("[data-stake-stop]")) === np && /7 punti/.test(np) && /Riprendi/.test(await txt("[data-stake-pause]")), `Chiusa e riaperta a metà: percorso ancora lì, in pausa (${np})`);
  await L("[data-stake-pause]").click(); for (const [x, y] of [[90, 0], [130, 0.1], [130.1, 30], [130, 60]]) await at(x, y); await pg.screenshot({ path: path.join(SH, "st_posa.png") }); await L("[data-stake-stop]").click(); await w(400);
  await L('[data-stake-tab="list"]').click(); await w(300); const rows = (await L("[data-stake-row]").allInnerTexts()).map((x) => x.replace(/\s+/g, " ")); await pg.screenshot({ path: path.join(SH, "st_scostamenti.png") }); console.log("  ", rows.join(" || "));
  ok(rows.length === 4 && /0,90 m/.test(rows.find((x) => /^T1 /.test(x))) && /0,80 m/.test(rows.find((x) => /^T1\+50/.test(x))) && /0,50 m/.test(rows.find((x) => /^A1/.test(x))), "Scostamenti dal progetto: percorso 0,90 m, picchetto 0,80 m, centro 0,50 m");
  const [f] = await Promise.all([pg.waitForEvent("download"), L("[data-stake-csv]").click()]); const csv = path.join(TMP, "a.csv"); await f.saveAs(csv); const c = fsx.readFileSync(csv, "utf8").trim().split("\r\n"), e = c.filter((x) => /^T1\+/.test(x)).map((x) => Number(x.split(";")[1]));
  ok(c.length === 15 && Math.abs(e[1] - e[0] - 49.9) < 0.1, `CSV in UTM: ${c.length - 1} righe, fra i due picchetti ${(e[1] - e[0]).toFixed(2)} m`);
  const [g] = await Promise.all([pg.waitForEvent("download"), L("[data-stake-gpx]").click()]); ok(/\.gpx$/.test(g.suggestedFilename()), g.suggestedFilename());
  await L("[data-stake-send]").click(); await w(900); ok(await L("[data-stake-send]").isDisabled(), "Aggiunti ai commenti: niente altro da inviare"); await L("[data-stake-close]").click(); await w(600); await pg.screenshot({ path: path.join(SH, "st_mappa.png") });
  await ctx.setOffline(false); let notes = []; for (let i = 0; i < 25 && notes.length < 3; i++) { await w(1500); notes = ((await call("/projects", null, tok, "GET")).find((x) => x.id === pr.id).settings.map_notes ?? []); }
  console.log(notes.map((n) => `${n.title}: ${n.note.replace(/\n/g, " / ")}${n.path ? ` [${n.path.length} punti]` : ""}`).join("\n"));
  const pn = notes.find((n) => n.path); ok(notes.length === 3 && pn && /Lunghezza posata 19\d m, di progetto 190 m/.test(pn.note), "In Argus Total: percorso con la sua linea, picchetti di T1 in un commento, centro del pivot");
  // programma principale
  const c2 = await b.newContext({ viewport: { width: 1500, height: 950 } }), q = await c2.newPage(); q.on("pageerror", (x) => errs.push("Total: " + x.message)); await q.goto(URL); await q.waitForTimeout(1500); await q.evaluate((t) => localStorage.setItem("argus-total-token", t), tok); await q.goto(URL); await q.waitForTimeout(3500); await pick(q, `Cli ${RUN}`); await q.waitForTimeout(1000); await pick(q, `Traccia ${RUN}`); await q.waitForTimeout(5000);
  ok(await q.locator("path.argus-posed").count() === 1, "Argus Total: il percorso posato è sulla mappa"); await q.locator('button[title="Commenti"]').first().click(); await q.waitForTimeout(900); await q.screenshot({ path: path.join(SH, "st_total.png") });
  await q.waitForTimeout(4000); ok(((await call("/projects", null, tok, "GET")).find((x) => x.id === pr.id).settings.map_notes ?? []).some((n) => n.path), "Dopo il salvataggio da Total il percorso resta"); await c2.close();
  // progetto diviso per campo: fonte ed edifici di ogni campo arrivano sul telefono
  const ar2 = await call("/areas", { project_id: pr.id, name: "Sud", geojson: sq(-50, -400, 300, 300), area_ha: 9 }, tok); await call(`/projects/${pr.id}`, { settings: { fonte: { pt: [E(-20), N(-20)], name: "Pozzo" }, infra: { b: { store: { lat: N(-30), lng: E(20), w: 10, l: 20, az: 0 } } } } }, tok, "PATCH"); await call(`/projects/${pr.id}/split`, {}, tok);
  await pg.goto(`${URL}/campo`); await w(2000); await L("[data-import-total]").click(); await w(1500); await L(`[data-download="${pr.id}"]`).click(); await w(3000); await pg.waitForFunction(() => !document.querySelector("[data-progress]"), null, { timeout: 180000 }); await pg.keyboard.press("Escape"); await w(400);
  await L(`[data-local-project="${pr.id}"] button`).first().click(); await w(3000); await L('[data-action="stake"]').click(); await w(900); const s2 = await opts("[data-stake-target]"), l2 = await opts("[data-stake-along]");
  console.log("  ", s2.join(" | "), "##", l2.join(" | ")); await pg.screenshot({ path: path.join(SH, "st_div.png") });
  ok(s2.filter((x) => /Pozzo/.test(x)).length === 1 && l2.filter((x) => /Edificio/.test(x)).length === 1 && s2.some((x) => /^FA1 · Pozzo/.test(x)) && l2.some((x) => /ED1 · Edificio · 60 m/.test(x)) && l2.some((x) => /F2 · .*Sud/.test(x)), "Progetto diviso per campo: fonte ed edifici ci sono"); await pg.keyboard.press("Escape");
  // disegno di Ceres
  const pz = (lt, lg, ty, o = {}) => { const a = Array(50).fill(0); a[0] = lt; a[1] = lg; a[2] = o.r ?? 100; a[3] = 360; a[7] = ty; a[8] = o.len ?? 0; a[9] = 1; a[11] = []; a[21] = 0; a[36] = null; a[46] = null; a[47] = null; return a; };
  const D = { c: "Az. Ceres", r: RUN, ff: [{ i: 1, v: [[N(-50), E(-50)], [N(-50), E(350)], [N(250), E(350)], [N(250), E(-50)]] }], p: [pz(N(100), E(100), 0), pz(N(0), E(200), 1, { len: 150 })], s: [{ k: "pipe_u", v: [[N(0), E(0)], [N(0), E(100)]], dia: 160 }, { k: "elec_u", v: [[N(5), E(0)], [N(5), E(100)]], sez: 16 }] };
  const file = path.join(TMP, "x.ceres"); fsx.writeFileSync(file, JSON.stringify({ app: "ceres", ver: "80.46", name: "x", m: Buffer.from(JSON.stringify(D)).toString("base64") }));
  await pg.goto(`${URL}/campo`); await w(2000); await pg.setInputFiles("[data-import-input]", file); const card = L("[data-local-project]", {}).filter({ hasText: `Az. Ceres · ${RUN}` }); await card.locator("[data-map-ok]").waitFor({ timeout: 240000 }); await card.locator("button").first().click(); await w(3000); await L('[data-action="stake"]').click(); await w(1000);
  const ca = await opts("[data-stake-along]"); console.log("  Ceres:", ca.join(" | ")); ok([/T1 · Tubazione interrata · Ø 160/, /C1 · Cavo elettrico/, /L2 · Corsa del carro · 150 m/, /CP1b · Bordo/, /F1 · Confine/].every((r) => ca.some((x) => r.test(x))), "Anche dai progetti di Ceres, con le stesse sigle");
  await pg.keyboard.press("Escape"); await w(300); ok(await L("[data-stake]").count() === 0, "Esc chiude la tracciatura");
  ok(!errs.length, `Nessun errore JS ${errs.slice(0, 2).join(" | ")}`);
} catch (e) { ok(false, e.message); await pg.screenshot({ path: path.join(SH, "st_err.png") }).catch(() => {}); }
await b.close(); console.log(fail ? `${fail} controlli falliti` : "Tutto ok"); process.exit(fail ? 1 : 0);
