// Schermata iniziale di Argus: accesso, tre programmi, ultimi lavori, menu del logo in Total e in Origin, ritorno, «apri subito», telefono.
// Uso: ARGUS_URL=… ARGUS_API=… node tests/e2e/hub-check.mjs
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = (process.env.ARGUS_API || "http://localhost:8000") + "/api", SH = process.env.SHOTS || "/tmp";
const fails = [], ok = (c, w) => { console.log(`${c ? "✓" : "✕"} ${w}`); if (!c) fails.push(w); };
const call = async (p, body, tok, method = "POST") => { const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.json(); };
const cred = { email: process.env.ARGUS_EMAIL || "hub@argus.test", password: process.env.ARGUS_PASSWORD || "Password123!" };
const tok = (await call("/auth/login", cred).catch(() => call("/auth/register", { ...cred, organization_name: "Hub" }))).access_token;
const RUN = String(Date.now() % 100000), c = await call("/clients", { name: `Cliente hub ${RUN}` }, tok), p = await call("/projects", { name: `Progetto hub ${RUN}`, client_id: c.id }, tok);
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }), pg = await ctx.newPage(), w = (n) => pg.waitForTimeout(n);
pg.on("pageerror", (e) => ok(false, "errore in pagina: " + e.message)); pg.on("dialog", (d) => d.accept());
await pg.goto(URL + "/inizio"); await pg.waitForURL(/\/login\?next=%2Finizio/, { timeout: 15000 }); await w(600);
ok(/^Argus(?! Total)/m.test(await pg.locator("body").innerText()), "senza accesso chiede il login, con il nome Argus");
await pg.locator("input[type=email]").fill(cred.email); await pg.locator("input[type=password]").fill(cred.password); await pg.keyboard.press("Enter");
await pg.waitForURL(/\/inizio$/, { timeout: 20000 }); await pg.locator("[data-hub]").waitFor(); ok(true, "dopo l'accesso si arriva alla schermata iniziale");
await pg.locator("[data-hub-rec]").first().waitFor({ timeout: 20000 }); await w(4000); await pg.screenshot({ path: `${SH}/hub.png` });
{ const v = await pg.locator("[data-hub-app]:visible").evaluateAll((l) => l.map((x) => x.dataset.hubApp)); ok(v.includes("origin") && v.includes("total"), `programmi abilitati (${v}); Smart si prova in sso-check`); }
ok((await pg.locator("[data-hub-rec]").first().innerText()).includes(`Progetto hub ${RUN}`), "il progetto più recente è il primo");
const fit = await pg.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight]); ok(fit[0] <= 0 && fit[1] <= 0, `sta in 1440×900 senza scorrere (${fit})`);
await pg.locator("[data-hub-lang]").selectOption("ar"); await w(500); ok(await pg.evaluate(() => document.documentElement.dir) === "rtl" && !(await pg.locator("[data-hub]").innerText()).includes("Cosa vuoi fare"), "arabo: tradotto e da destra"); await pg.screenshot({ path: `${SH}/hub-ar.png` }); await pg.locator("[data-hub-lang]").selectOption("it");
await pg.locator("[data-hub-rec]").first().click(); await pg.waitForURL(/\/total/); await pg.locator("[data-apps]").waitFor({ timeout: 30000 }); await w(4000);
ok((await pg.locator("body").innerText()).includes(`Progetto hub ${RUN}`) && new globalThis.URL(pg.url()).search === "", "«Riprendi» apre il progetto in Total");
await pg.locator("[data-apps]").click(); await w(300); ok(await pg.locator("[data-app-menu] [data-app]").count() >= 4, "menu del logo: i programmi, schermata iniziale, inquadra"); await pg.screenshot({ path: `${SH}/hub-menu.png` });
await pg.keyboard.press("Escape"); await w(200); ok(await pg.locator("[data-app-menu]").count() === 0, "Esc chiude il menu");
await pg.locator("[data-apps]").click(); await pg.locator('[data-app="origin"]').click(); const o = pg.frameLocator("[data-origin-page] iframe"); await o.locator("#cima .logo").waitFor({ timeout: 30000 }); await w(1500); ok(true, "dal menu si passa a Origin");
await o.locator("#cima .logo").click(); await w(400); ok(await pg.locator('[data-app-menu] [data-app="origin"][aria-current="true"]').isVisible(), "stesso menu dal logo di Origin"); await pg.screenshot({ path: `${SH}/hub-menu-origin.png` });
await pg.locator('[data-app="total"]').click(); await w(500); ok(await pg.locator("[data-open-origin]").isVisible() && (await pg.locator("body").innerText()).includes(`Progetto hub ${RUN}`), "ritorno a Total con il progetto ancora aperto");
await pg.locator("[data-apps]").click(); await pg.locator('[data-app="home"]').click(); await pg.waitForURL(/\/inizio$/, { timeout: 20000 }); await pg.locator("[data-hub]").waitFor(); ok(true, "ritorno alla schermata iniziale");
await pg.locator('[data-hub-app="origin"]').click(); await o.locator("#cima .logo").waitFor({ timeout: 30000 }); ok(/\/total$/.test(pg.url()), "la scheda Origin apre subito Origin");
// ricerca salvata in Origin: si riprende dalla schermata iniziale (serve una ricerca nell'archivio, altrimenti si salta)
await pg.goto(URL + "/inizio"); await pg.locator("[data-hub-rec]").first().waitFor(); { const r = pg.locator('[data-hub-rec^="origin-"]').first(); if (await r.count()) { await r.click(); await o.locator(".lista li").first().waitFor({ timeout: 40000 }).then(() => ok(true, "«Riprendi» riapre la ricerca salvata in Origin"), () => ok(false, "«Riprendi» riapre la ricerca salvata in Origin")); } else console.log("- nessuna ricerca in archivio: salto"); }
await pg.goto(URL + "/inizio"); await pg.locator("[data-hub-auto]").check({ force: true }); await pg.reload(); await w(1500); ok(/\/inizio$/.test(pg.url()), "«apri subito»: nella stessa finestra la schermata resta");
const p2 = await ctx.newPage(); await p2.goto(URL + "/inizio").catch(() => {}); await p2.waitForURL(/\/total/, { timeout: 20000 }).then(() => ok(true, "in una finestra nuova apre subito l'ultimo programma"), () => ok(false, "in una finestra nuova apre subito l'ultimo programma")); await p2.close();
await pg.evaluate(() => localStorage.removeItem("argus.hub"));
const m = await ctx.newPage(); await m.setViewportSize({ width: 390, height: 844 }); await m.goto(URL + "/inizio"); await m.locator("[data-hub-rec]").first().waitFor({ timeout: 20000 }); await m.waitForTimeout(2500);
const vis = await m.locator("[data-hub-app]:visible").evaluateAll((e) => e.map((x) => x.dataset.hubApp)); ok(vis.length >= 3 && vis[0] === "campo-m", `telefono: Campo per primo (${vis})`); ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "telefono: niente scorrimento laterale"); await m.screenshot({ path: `${SH}/hub-mob.png`, fullPage: true });
await m.locator("[data-hub-out]").click(); await m.waitForURL(/\/login/); ok(!(await m.evaluate(() => localStorage.getItem("argus-total-token"))), "Esci");
await call(`/projects/${p.id}`, null, tok, "DELETE").catch(() => {}); await b.close();
console.log(fails.length ? `\n${fails.length} ERRORI` : "\nTutto a posto"); process.exit(fails.length ? 1 : 0);
