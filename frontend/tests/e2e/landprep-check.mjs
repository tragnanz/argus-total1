// Preparazione del terreno (pagina Terraforming): punto di partenza, grado, passaggi, per campo, salvataggio, Annulla.
// Uso: ARGUS_URL=… ARGUS_API=… SHOTS=<cartella> node tests/e2e/landprep-check.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import path from "node:path"; import fs from "node:fs"; import cp from "node:child_process";
import { pick } from "./pick.mjs";
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = (process.env.ARGUS_API || "http://localhost:8000") + "/api", SH = process.env.SHOTS || "/tmp";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
const call = async (p, body, tok, method = "POST") => { const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.json(); };
const cred = { email: process.env.ARGUS_EMAIL || "landprep@argus.test", password: process.env.ARGUS_PASSWORD || "Password123!" };
const tok = (await call("/auth/login", cred).catch(() => call("/auth/register", { ...cred, organization_name: "Prep" }))).access_token;
const box = (x, y, d) => [[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]], RUN = String(Date.now() % 100000);
const c = await call("/clients", { name: `Prep ${RUN}` }, tok), p = await call("/projects", { name: `Bush ${RUN}`, client_id: c.id }, tok);
const ar = []; for (const [n, x] of [["Nord", 29.38], ["Sud", 29.42]]) ar.push(await call("/areas", { project_id: p.id, name: n, geojson: { type: "Polygon", coordinates: [box(x, -13.62, 0.01)] }, area_ha: 119 }, tok));
{ const lng = 29.385, lat = -13.615, r = 400, kx = 111320 * Math.cos(lat * Math.PI / 180); await call("/layers", { project_id: p.id, kind: "pivots", name: "P", data: { geojson: { type: "FeatureCollection", features: [{ type: "Feature", properties: { kind: "pivot", connection: "pipe", center: [lng, lat], r, field: ar[0].id },
  geometry: { type: "Polygon", coordinates: [Array.from({ length: 49 }, (_, i) => [lng + r * Math.cos(i * Math.PI / 24) / kx, lat + r * Math.sin(i * Math.PI / 24) / 110540])] } }] }, meta: { radius_m: r } } }, tok);
  // tre termitai sotto il pivot: uno al centro di una campata, uno a 200 m, uno sull'ultima torre
  await call(`/projects/${p.id}`, { settings: { terra: { mounds: [[20, 16], [200, 16], [380, 50]].map(([m, d]) => [lng + m / kx, lat, d, 1]) } } }, tok, "PATCH"); }
const b = await chromium.launch(), pg = await (await b.newContext({ viewport: { width: 1500, height: 1000 } })).newPage(); const errs = []; pg.on("pageerror", (e) => errs.push(e.message)); pg.on("dialog", (d) => d.accept());
const L = (s) => pg.locator(s), w = (n) => pg.waitForTimeout(n), steps = async (g) => L(`${g ? `[data-prep-group="${g}"] ` : ""}[data-prep-step]`).evaluateAll((x) => x.map((e) => e.dataset.prepStep).join(" "));
const num = (s) => Number((s.match(/[\d.]+/) || ["0"])[0].replace(/\./g, "")), hours = async () => num(await L("[data-prep-total]").innerText());
const open = async () => { await pg.goto(URL); await w(3500); await pick(pg, `Prep ${RUN}`); await w(1000); await pick(pg, `Bush ${RUN}`); await w(4500); await pg.locator('button[title="Terraforming"]').first().click(); await w(700); };
try {
  await pg.goto(URL); await w(1500); await pg.evaluate((t) => localStorage.setItem("argus-total-token", t), tok); await open();
  ok(await L("[data-prep-start]").count() === 2 && await L("[data-prep-step]").count() === 0, "Chiede da cosa si parte, nessun passaggio prima della scelta");
  await L('[data-prep-start="colt"]').click(); await w(200);
  ok((await steps()) === "mulch rip disc level amend finish roll", `Coltivato, medio: ${await steps()}`);
  await L('[data-prep-start="inc"]').click(); await L('[data-prep-veg="alb"]').click(); const H = [], S = [];
  for (const l of [1, 2, 3]) { await L(`[data-prep-lev="${l}"]`).click(); await w(150); H.push(await hours()); S.push(await steps()); }
  ok(S[0].startsWith("fell rake disc") && S[1].includes("rip disc rake2 level") && H[0] < H[1] && H[1] < H[2], `Più invasivo, più ore: ${H.join(" < ")}`);
  await L('[data-prep-lev="2"]').click(); const h0 = await hours();
  await L('[data-prep-step="disc"] [data-prep-in="n"]').fill("3"); await w(200); const h1 = await hours();
  ok(h1 > h0, `Una passata in più con l'erpice a dischi: ${h0} → ${h1} ore`);
  await L('[data-prep-off="roll"]').click(); await L('[data-prep-add="plough"]').click(); await w(200);
  ok(!(await steps()).includes("roll") && (await steps()).includes("rip plough disc"), "Passaggi tolti e aggiunti, sempre in ordine di lavoro");
  await pg.screenshot({ path: path.join(SH, "prep_incolto.png") });
  const hF = await hours(); await L('[data-prep-base="pivot"]').click(); await w(200); const hP = await hours(); ok(hP < hF / 3, `Solo sotto i pivot: ${hF} → ${hP} ore`); await L('[data-prep-base="field"]').click();
  await L("[data-prep-fields] summary").click(); await L("[data-prep-by]").last().selectOption("colt"); await w(300);
  ok(await L("[data-prep-group]").count() === 2, "Un campo coltivato e uno no: due elenchi"); const fin = [await steps("inc"), await steps("colt"), await hours()].join("|");
  await pg.screenshot({ path: path.join(SH, "prep_misto.png") }); await w(5000);
  await open(); ok([await steps("inc"), await steps("colt"), await hours()].join("|") === fin, "Dopo la riapertura è tutto come prima");
  await L("[data-prep-reset]").click(); await w(900); ok((await steps("inc")).endsWith("roll"), "Tornati i passaggi consigliati");
  await pg.keyboard.press("Control+z"); await w(600); ok(!(await steps("inc")).endsWith("roll"), "Annulla riporta le modifiche");
  // termitai: eliminarli tutti, lasciarli tutti o scegliere uno per uno
  const vol = async () => num((await L("[data-terra-total]").innerText()).replace(/^[^:]*:/, "")), cnt = async () => (await L("[data-mound-count]").innerText()).replace(/\s+/g, " ");
  const v0 = await vol(), c0 = await cnt(), ha0 = await L('[data-prep-group="inc"] [data-prep-step="disc"] [data-prep-in="ha"]').inputValue(); await L('[data-mound-all="keep"]').click(); await w(300); const v1 = await vol(), ha1 = await L('[data-prep-group="inc"] [data-prep-step="disc"] [data-prep-in="ha"]').inputValue();
  ok(v0 > 300 && v1 === 0 && /3 da lasciare/.test(await cnt()) && /3 da eliminare/.test(c0) && ha1 !== ha0, `Lascia tutti: terra ${v0} → ${v1} m³ · da lavorare ${ha0} → ${ha1} ha · ${await L("[data-mound-tracks]").innerText().catch(() => "nessuno sulle torri")}`);
  ok(await L("[data-mound-tracks]").count() === 1, "Avviso: un termitaio lasciato tocca il percorso delle torri");
  await L("[data-mound-one]").click(); await L("[data-mound-one]").scrollIntoViewIfNeeded(); await w(300);
  const dots = L('.leaflet-overlay-pane path[fill="#15803d"]'); await L("[data-terra-table] tbody tr").first().click(); await w(1500); await L("[data-mound-one]").scrollIntoViewIfNeeded(); await pg.screenshot({ path: path.join(SH, "prep_termitai0.png") }); await dots.nth(await dots.count() > 3 ? 1 : 0).click({ force: true }); await w(400); ok(/1 da eliminare 2 da lasciare/.test(await cnt()), `Uno per uno con un clic sulla mappa: ${await cnt()}`);
  await pg.screenshot({ path: path.join(SH, "prep_termitai.png") }); await L("[data-mound-one]").click(); await w(4500); await open(); ok(/1 da eliminare 2 da lasciare/.test(await cnt()), "La scelta resta dopo la riapertura");
  // relazione e computo; poi il passaggio dentro un campo porta la sua scelta
  await L('[title="Esporta"]').first().click(); await w(800);
  const [d] = await Promise.all([pg.waitForEvent("download", { timeout: 240000 }), L('button:has-text("Progetto esecutivo completo")').click()]);
  const z = path.join(SH, "prep_zip"); fs.rmSync(z, { recursive: true, force: true }); fs.mkdirSync(z); cp.execFileSync("unzip", ["-q", await d.path(), "-d", z]); const zf = fs.readdirSync(z);
  const tx = cp.execFileSync("pdftotext", ["-layout", path.join(z, zf.find((f) => f.endsWith(".pdf"))), "-"]).toString();
  ok(/Ripuntatura/.test(tx) && /giorni di lavoro/.test(tx), "Relazione: capitolo con i passaggi");
  cp.execFileSync("unzip", ["-q", "-o", path.join(z, zf.find((f) => f.endsWith("_computo.xlsx"))), "-d", path.join(z, "x")]);
  ok(/Erpice a dischi pesante \(20 cm\)/.test(cp.execSync(`cat $(find ${path.join(z, "x")} -name '*.xml' | tr '\n' ' ')`, { maxBuffer: 1e9 }).toString()), "Computo: i passaggi con le superfici");
  ok(/Termitai lasciati sul posto: 2/.test(tx.replace(/\s+/g, " ")) && /Termitai: 1 sotto i pivot/.test(tx.replace(/\s+/g, " ")), "Relazione: 1 da togliere e 2 lasciati");
  ok(!errs.length, `Nessun errore JS ${errs.slice(0, 2).join(" | ")}`);
} catch (e) { ok(false, e.message); await pg.screenshot({ path: path.join(SH, "prep_err.png") }); }
await b.close(); console.log(fail ? `${fail} controlli falliti` : "Tutto ok"); process.exit(fail ? 1 : 0);
