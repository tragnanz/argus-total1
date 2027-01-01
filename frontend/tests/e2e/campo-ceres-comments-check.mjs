// Argus Campo ↔ Ceres: accesso, progetto dall'elenco, rilievi senza rete, invio nel livello «Commenti». Serve Mercurius vero:
//   CERES_BACK=http://localhost:8088 node tests/e2e/campo-ceres-comments-check.mjs   (dati dimostrativi; origine del frontend ammessa)
import { createRequire } from "node:module"; import fsx from "node:fs"; import path from "node:path"; import os from "node:os";
const rq = createRequire(import.meta.url), { chromium } = rq("playwright");
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = (process.env.ARGUS_API || "http://localhost:8000") + "/api", SH = process.env.SHOTS || os.tmpdir(), BACK = process.env.CERES_BACK, PROD = "https://vps-38751113.vps.ovh.net";
if (!BACK) { console.log("CERES_BACK non impostato: prova saltata"); process.exit(0); }
const fails = [], ok = (c, w) => { console.log(`${c ? "✓" : "✗"} ${w}`); if (!c) fails.push(w); };
const post = async (u, b, tk) => (await fetch(u, { method: "POST", headers: { "Content-Type": "application/json", ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(b) })).json();
const tok = (await post(API + "/auth/login", { email: process.env.ARGUS_EMAIL || "quick-check@argus.test", password: "Password123!" })).access_token;
const ME = "commerciale.nord@agrostar.it", PWD = "Olympus2026!", ct = (await post(BACK + "/api/v1/auth/login", { email: ME, password: PWD })).access_token, cget = async (p) => (await fetch(BACK + "/api/v1" + p, { headers: { Authorization: `Bearer ${ct}` } })).json();
const R = Date.now().toString(36), D = { c: "Az. Commenti " + R, ff: [{ i: 1, v: [[44.8, 8], [44.8, 8.006], [44.804, 8.006], [44.804, 8]], q: [50, 800, 0, 1, 14, 0] }], p: [], s: [], dr: [], mk: [[44.801, 8.001, 0, 0, 0, "Nota di progetto", "2563eb"]] }, m = Buffer.from(JSON.stringify(D)).toString("base64");
const mk = async (n) => (await post(BACK + "/api/v1/ceres/progetti", { nome: n, cliente: "Coste", variante: { contenuto: { app: "ceres", ver: "80.45", name: n, m } } }, ct)).variante.id;
const v1 = await mk("Elenco " + R), v2 = await mk("Link " + R), cod = (await post(BACK + "/api/v1/ceres/condivisi", { m, variante_id: v2 }, ct)).codice;
const b = await chromium.launch({ args: ["--no-sandbox"] }), ctx = await b.newContext({ viewport: { width: 412, height: 892 }, hasTouch: true, geolocation: { latitude: 44.802, longitude: 8.003, accuracy: 5 }, permissions: ["geolocation"] }), pg = await ctx.newPage(), errs = [];
pg.on("pageerror", (e) => errs.push(e.message)); pg.on("dialog", (d) => d.accept());
await ctx.route(PROD + "/**", async (r) => { const q = r.request(); try { const x = await fetch(BACK + q.url().slice(PROD.length), { method: q.method(), headers: { ...q.headers(), origin: URL }, body: ["GET", "HEAD"].includes(q.method()) ? undefined : q.postDataBuffer() }); await r.fulfill({ status: x.status, headers: Object.fromEntries([...x.headers].filter(([k]) => !/encoding|length/.test(k))), body: Buffer.from(await x.arrayBuffer()) }); } catch { await r.abort(); } });
try {
  await pg.goto(URL + "/campo"); await pg.evaluate((t) => localStorage.setItem("argus-total-token", t), tok); await pg.reload(); await pg.waitForTimeout(2500);
  // 1) prima da link, senza accesso
  await pg.locator("[data-import-ceres]").click(); await pg.locator("[data-ceres-link]").fill("https://ceres.nabugroup.it/?p=" + cod); await pg.locator("[data-ceres-ok]").click();
  const c2 = pg.locator("[data-local-project]", { hasText: "Az. Commenti " + R }); await c2.locator("[data-map-ok]").waitFor({ timeout: 240000 });
  const rec = async (title, photo) => { await pg.locator('[data-action="note"]').click(); await pg.waitForTimeout(300); await pg.locator("[data-sheet] input").first().fill(title); if (photo) { await pg.locator('input[type=file][accept*="image"]').first().setInputFiles(photo); await pg.waitForTimeout(1500); } await pg.locator("[data-save-note]").click(); await pg.waitForTimeout(900); };
  await c2.locator("button").first().click(); await pg.waitForTimeout(2500); await rec("Dal link"); await pg.goto(URL + "/campo"); await pg.waitForTimeout(1800);
  ok(/Accedi a Ceres per inviare 1/.test(await c2.innerText()) && (await cget(`/ceres/varianti/${v2}/commenti`)).length === 0, "Senza accesso: resta sul telefono e lo dice");
  // 2) accesso
  await c2.locator("[data-ceres-ask]").click(); await pg.locator("[data-ceres-mail]").fill(ME); await pg.locator("[data-ceres-pwd]").fill("sbagliata"); await pg.locator("[data-ceres-in]").click(); await pg.locator("[data-ceres-aerr]").waitFor();
  ok(true, "Password sbagliata: " + await pg.locator("[data-ceres-aerr]").innerText()); await pg.screenshot({ path: path.join(SH, "cc_login.png") });
  await pg.locator("[data-ceres-pwd]").fill(PWD); await pg.locator("[data-ceres-in]").click(); await pg.locator("[data-ceres-user]").waitFor(); await pg.waitForTimeout(2500);
  ok((await cget(`/ceres/varianti/${v2}/commenti`)).map((x) => x.dati.titolo).join() === "Dal link", "Dopo l'accesso parte da solo, sul progetto del link");
  ok(!(await pg.evaluate(() => JSON.stringify(localStorage))).includes(PWD), "La password non resta sul telefono");
  // 3) dall'elenco
  await pg.locator("[data-ceres-q]").fill("Elenco " + R); await pg.waitForTimeout(300); ok(await pg.locator("[data-ceres-item]").count() === 1, "Progetto trovato nell'elenco"); await pg.screenshot({ path: path.join(SH, "cc_list.png") });
  await pg.locator("[data-ceres-item]").click(); const c1 = pg.locator("[data-local-project]", { hasText: "Elenco " + R }); await c1.locator("[data-map-ok]").waitFor({ timeout: 240000 }); ok(/Coste/.test(await c1.innerText()), "Scaricato con mappa: " + (await c1.innerText()).replace(/\s+/g, " ").slice(0, 90));
  const v0 = (await cget(`/ceres/varianti/${v1}`));
  // 4) senza rete: punto con foto e confine camminando
  await ctx.setOffline(true); await pg.reload(); await pg.waitForTimeout(2500); await c1.locator("button").first().click(); await pg.waitForTimeout(2500);
  const ph = process.env.PHOTO || "/home/claude/work/field_test.jpg"; await rec("Pozzo nuovo", fsx.existsSync(ph) ? ph : null);
  await pg.locator('[data-action="track"]').click(); await pg.waitForTimeout(500);
  for (const [la, ln] of [[44.8012, 8.002], [44.8012, 8.004], [44.803, 8.004], [44.803, 8.002]]) { await ctx.setGeolocation({ latitude: la, longitude: ln, accuracy: 4 }); await pg.waitForTimeout(900); }
  await pg.locator("[data-track-name]").fill("Confine vero"); await pg.locator("[data-save-track]").click(); await pg.waitForTimeout(900);
  ok(/2 da inviare/.test(await pg.locator("[data-sync-pill]").first().innerText()), "Senza rete: " + await pg.locator("[data-sync-pill]").first().innerText());
  // 5) torna la rete
  await ctx.setOffline(false); let l = []; for (let i = 0; i < 40 && l.length < 2; i++) { await pg.waitForTimeout(500); l = await cget(`/ceres/varianti/${v1}/commenti`); } await pg.waitForTimeout(1000);
  const po = l.find((x) => x.tipo === "punto"), co = l.find((x) => x.tipo === "confine"); ok(po?.dati.titolo === "Pozzo nuovo" && co?.dati.titolo === "Confine vero" && co.dati.giro.length >= 4 && co.dati.ettari > 1, `Arrivati nei Commenti: ${l.map((x) => x.dati.titolo).join(", ")} (${co?.dati.ettari} ha)`);
  if (po?.dati.foto?.length) { const f = await fetch(`${BACK}/api/v1/ceres/commenti/foto/${po.dati.foto[0]}`, { headers: { Authorization: `Bearer ${ct}` } }); ok(f.ok && (await f.arrayBuffer()).byteLength > 5000, "Con la foto"); } else ok(false, "Con la foto");
  const v9 = await cget(`/ceres/varianti/${v1}`); ok(v9.contenuto.m === v0.contenuto.m && v9.variante.versione === v0.variante.versione, "Il disegno in Ceres non è cambiato");
  ok(/Tutto inviato/.test(await pg.locator("[data-sync-pill]").first().innerText()), "Pillola: tutto inviato");
  // 6) aggiorna: i commenti si rivedono, una volta sola, anche quelli fatti da altri
  await post(BACK + "/api/v1/ceres/commenti", { variante_id: v1, commenti: [{ uid: "altro" + R + "000", tipo: "punto", dati: { lat: 44.8035, lng: 8.005, titolo: "Di un collega" } }] }, ct);
  await pg.goto(URL + "/campo"); await pg.waitForTimeout(1500); await c1.getByText("Aggiorna", { exact: true }).click(); await pg.waitForTimeout(6000); await c1.locator("[data-map-ok]").waitFor({ timeout: 240000 }); await c1.locator("button").first().click(); await pg.waitForTimeout(3000);
  const n = await pg.evaluate(() => { const c = {}; window.__campoMap.eachLayer((x) => { const k = x.getPopup?.()?.getContent?.(); if (typeof k === "string") { const t = k.match(/<b>(.*?)<\/b>/)?.[1]; c[t] = (c[t] || 0) + 1; } }); return c; });
  ok(n["Pozzo nuovo"] === 1 && n["Confine vero"] === 1 && n["Di un collega"] === 1 && n["Nota di progetto"] === 1, "Dopo «Aggiorna» sulla mappa: " + JSON.stringify(n)); await pg.screenshot({ path: path.join(SH, "cc_map.png") });
  // 7) link nuovo dello stesso progetto (pulsante di Ceres): si aggiorna quello già sul telefono
  const cod2 = (await post(BACK + "/api/v1/ceres/condivisi", { m, variante_id: v1 }, ct)).codice; await pg.goto(URL + "/campo?ceres=" + cod2); await pg.waitForTimeout(7000);
  ok(await pg.locator("[data-local-project]").count() === 2, "Un link nuovo dello stesso progetto non crea un doppione");
  ok(!errs.length, "Nessun errore " + errs.join(" | "));
} catch (e) { await pg.screenshot({ path: path.join(SH, "cc_err.png") }); ok(false, "ERRORE " + e.message.slice(0, 300)); }
await b.close(); console.log(fails.length ? fails.length + " falliti" : "Tutto ok"); process.exit(fails.length ? 1 : 0);
