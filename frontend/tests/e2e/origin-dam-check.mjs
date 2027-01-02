// Argus Origin → diga scelta → simulazione in Total. Il servizio delle quote (a pagamento) si sostituisce con DAM_SERVER:
// un comando che riceve il file con la richiesta e scrive la risposta di /api/dams/assess.
import { createRequire } from "node:module"; import { execFileSync } from "node:child_process"; import { writeFileSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = (process.env.ARGUS_API || "http://localhost:8011") + "/api", fails = [], ok = (c, w) => { console.log(`${c ? "✓" : "✕"} ${w}`); if (!c) fails.push(w); };
const call = async (p, tok, body, method) => (await fetch(API + p, { method: method || (body ? "POST" : "GET"), headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` }, body: body && JSON.stringify(body) })).json();
const tok = (await call("/auth/login", "", { email: process.env.ARGUS_EMAIL || "quick-check@argus.test", password: "Password123!" })).access_token, old = new Set((await call("/projects", tok)).map((p) => p.id));
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox"], proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "localhost,127.0.0.1" } : undefined });
const pg = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage(); pg.on("pageerror", (e) => ok(false, "errore in pagina: " + e.message));
let chieste = 0; const risp = async (r) => { chieste++; if (process.env.DAM_FAIL) return r.fulfill({ status: 502, contentType: "application/json", body: '{"detail":"Quote non disponibili"}' }); writeFileSync("/tmp/dam-req.json", r.request().postData()); if (chieste === 1) writeFileSync("/tmp/dam-req1.json", r.request().postData()); r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: execFileSync("python3", [process.env.DAM_SERVER, "/tmp/dam-req.json"], { maxBuffer: 1e8 }) }); };
await pg.route("**/api/dams/assess", risp);
await pg.goto(URL + "/login"); await pg.evaluate((t) => { localStorage.setItem("argus-total-token", t); sessionStorage.setItem("argus-origin-zona", JSON.stringify({ west: 2.6, south: 11.3, east: 3.6, north: 12.1 })); }, tok);
await pg.goto(URL + "/"); await pg.click("[data-apps]"); await pg.click('[data-app="origin"]'); const o = pg.frameLocator("[data-origin-page] iframe");
await o.locator("[data-a=trova]").click(); await o.locator("body.con").waitFor({ timeout: 120000 }); await pg.waitForTimeout(9000);
await o.locator(".lista button").nth(+(process.env.LOTTO || 1)).click(); await pg.waitForTimeout(2500); await o.locator("[data-a=dighe]").click(); await o.locator(".ges [data-porta]").waitFor({ timeout: 90000 });
const asse = (await o.locator(".dg li.ap b").first().innerText()), h = +(await o.locator(".dg li.ap small").first().innerText()).match(/\d+/)[0]; console.log("  scelta:", asse, "·", h, "m");
await o.locator(".ges [data-porta]").click(); await pg.click("[data-origin-new]"); await pg.waitForTimeout(12000);
const p = (await call("/projects", tok)).find((x) => !old.has(x.id)); ok(!!p && chieste <= 2, "progetto creato, una sola valutazione");
if (process.env.DAM_FAIL) ok(!p.settings?.dams?.mine, "senza quote il lotto passa lo stesso");
else {
  const m = p.settings?.dams?.mine, s = m?.res?.sites?.[0]; ok((m?.axis?.length === 2 || m?.point) && !!s, `diga nel progetto (${m?.axis ? "asse" : "punto"}): ${s?.h_m} m consigliati, ${Math.round(s?.vol_m3)} m³, bacino ${s?.catch_ha} ha`);
  const top = Math.max(...s.curve.map((c) => c.h_m)); ok(p.settings.dams.cfg.sim_edit.mine.h === Math.min(h, top), `altezza scelta in Origin (${h} m), mai oltre quella che regge qui (${top} m)`);
  ok(await pg.locator("[data-dam-page=sim]").isVisible(), "Total si apre sulla simulazione"); if (process.env.SHOT) await pg.screenshot({ path: process.env.SHOT + "-diga.png" });
}
if (p) await fetch(API + "/projects/" + p.id, { method: "DELETE", headers: { Authorization: `Bearer ${tok}` } });
await b.close(); console.log(fails.length ? "KO: " + fails.join("; ") : "Tutto ok"); process.exit(fails.length ? 1 : 0);
