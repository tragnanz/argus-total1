// Un solo accesso per Origin, Total, Smart e Campo: programmi singoli, passaggio a Smart e uscita unica.
// Gli utenti si gestiscono dalla console unica (Nabu-Group/utenti): qui si creano con la stessa API che usa lei.
// Servono i due programmi avviati insieme, con basi dati vuote (vedi argus/ingresso-comune.md nel progetto).
// ARGUS_URL (3124) ARGUS_API (8000) SMART_WEB (3125) SMART_API (8001)
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = process.env.ARGUS_API || "http://localhost:8000", SW = process.env.SMART_WEB || "http://localhost:3125", SA = process.env.SMART_API || "http://localhost:8001", SH = process.env.SHOTS || "/tmp";
const fails = [], ok = (c, w) => { console.log(`${c ? "✓" : "✕"} ${w}`); if (!c) fails.push(w); };
const post = async (u, b, tok) => { const r = await fetch(u, { method: "POST", headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(b) }); return { s: r.status, b: await r.json().catch(() => ({})) }; };
const PW = "Password123!", R = Date.now() % 1e5, own = "capo@argus-prova.it";
await post(`${API}/api/auth/register`, { email: own, password: PW, organization_name: "Nabu", full_name: "Capo Nabu" });
await post(`${SA}/auth/register`, { email: own, password: "AltraPass99", organization_name: "Nabu" });
await post(`${SA}/auth/register`, { email: `solo${R}@argus-prova.it`, password: "VecchiaSmart1", organization_name: "Solo" });
const b = await chromium.launch();
const open = async (w = 1440, h = 900) => { const c = await b.newContext({ viewport: { width: w, height: h } }), p = await c.newPage(); p.on("pageerror", (e) => ok(false, "errore in pagina: " + e.message)); p.on("dialog", (d) => d.accept()); return p; };
const login = async (p, e, pw = PW) => { await p.locator("input[type=email]").waitFor({ timeout: 20000 }); await p.waitForTimeout(500); await p.locator("input[type=email]").fill(e); await p.locator("input[type=password]").fill(pw); await p.keyboard.press("Enter"); };
const see = async (p) => { await p.locator("[data-hub]").waitFor(); await p.waitForTimeout(2500); return p.locator("[data-hub-app]:visible").evaluateAll((l) => l.map((x) => x.dataset.hubApp)); };
const inSmart = (p) => p.waitForURL((u) => u.origin === SW && u.pathname === "/", { timeout: 40000 }).then(() => p.waitForTimeout(3000)).then(() => p.evaluate(() => !!localStorage.getItem("token") && location.pathname === "/"));

// amministratore
const a = await open(); await a.goto(`${URL}/inizio`); await login(a, own); ok((await see(a)).join() === "origin,total,smart", "amministratore: tutti i programmi, Smart riconosciuto da solo");
await a.locator('[data-hub-app="smart"]').click(); ok(await inSmart(a), "Smart si apre senza un altro accesso"); await a.screenshot({ path: `${SH}/sso-smart.png` });
await a.goto(`${URL}/inizio`); await see(a);
ok(/utenti/.test(await a.locator("[data-hub-users]").getAttribute("href") || ""), "il pulsante Utenti porta alla console unica degli utenti");
const tok = (await post(`${API}/api/auth/login`, { email: own, password: PW })).b.access_token, H = { "Content-Type": "application/json", Authorization: `Bearer ${tok}` };
const ids = {};
const make = async (e, name, progs) => {
  const r = await post(`${API}/api/admin/users`, { email: e, full_name: name, password: PW, apps: progs }, tok); ids[e] = r.b.id; return r.b;
};
await make(`origin${R}@argus-prova.it`, "Solo Origin", ["origin"]); const ss = await make(`smart${R}@argus-prova.it`, "Solo Smart", ["smart"]); await make(`campo${R}@argus-prova.it`, "Solo Campo", ["campo"]); const ts = await make(`total${R}@argus-prova.it`, "Total e Smart", ["total", "smart"]);
ok(ss.apps.join() === "smart" && ts.apps.join() === "total,campo,smart", "programmi salvati, Campo compreso in Total");

// chi ha un solo programma ci entra direttamente e non vede gli altri
const o = await open(); await o.goto(`${URL}/inizio`); await login(o, `origin${R}@argus-prova.it`); await o.waitForURL(/\/origine/, { timeout: 30000 }); const fo = o.frameLocator("[data-origin-page] iframe"); await fo.locator("#cima .logo").waitFor({ timeout: 30000 }); await o.waitForTimeout(1500);
ok(!(await fo.locator("#cima .tot").isVisible()) && await fo.locator('[data-a="importa"]').count() === 0, "solo Origin: entra in Origin, senza i comandi di Total");
await fo.locator("#cima .logo").click(); await o.waitForTimeout(300); ok(await o.locator("[data-app-menu] [data-app]").evaluateAll((l) => l.map((x) => x.dataset.app).join()) === "origin,clients,home", "solo Origin: il menu del logo mostra solo i suoi programmi"); await o.screenshot({ path: `${SH}/sso-origin.png` });
await o.goto(`${URL}/total`); await o.waitForURL(/\/origine/, { timeout: 20000 }); ok(true, "solo Origin: Total non si apre nemmeno con l'indirizzo");
const s = await open(); await s.goto(`${SW}/`); await login(s, `smart${R}@argus-prova.it`); ok(await inSmart(s), "dall'indirizzo di Smart: accesso di Argus e ritorno in Smart");
await s.evaluate(() => localStorage.setItem("token", "scaduto")); await s.goto(`${SW}/`); await s.waitForTimeout(1500); ok(await inSmart(s), "sessione di Smart scaduta: rientra da sola");
await s.goto(`${URL}/total`); await s.waitForURL(/\/inizio/, { timeout: 20000 }); ok((await see(s)).join() === "smart", "solo Smart: vede solo Smart");
const t = await open(); await t.goto(`${URL}/inizio`); await login(t, `total${R}@argus-prova.it`); ok((await see(t)).join() === "total,smart", "Total e Smart: due schede"); await t.screenshot({ path: `${SH}/sso-due.png` });
await t.goto(`${URL}/total`); await t.locator("[data-apps]").waitFor(); await t.waitForTimeout(2500); await t.click("[data-apps]"); ok(await t.locator('[data-app="origin"]').count() === 0, "senza Origin il suo pulsante in Total non c'è");
const c = await open(390, 844); await c.goto(`${URL}/inizio`); await login(c, `campo${R}@argus-prova.it`); await c.waitForURL(/\/campo/, { timeout: 30000 }); ok(true, "solo Campo: entra in Campo");

// chi aveva solo Smart
const v = await open(); await v.goto(`${URL}/inizio`); await login(v, `solo${R}@argus-prova.it`, "VecchiaSmart1"); ok(await inSmart(v), "chi aveva solo Smart entra con la sua password e arriva in Smart");
ok((await fetch(`${SA}/auth/login`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ username: own, password: "AltraPass99" }) })).status === 403, "la vecchia password di Smart non vale più");

// uscita da Smart = uscita da tutto; uscita da Argus = anche da Smart
await v.click("[data-user]"); await v.click("[data-user-out]"); await v.waitForURL(/\/login/, { timeout: 20000 }); ok(!(await v.evaluate(() => localStorage.getItem("argus-total-token"))), "Esci da Smart chiude anche Argus");
await s.goto(`${URL}/inizio`); await see(s); await s.locator("[data-hub-out]").click(); await s.waitForURL(/\/login/, { timeout: 20000 }); await s.goto(`${SW}/esci`); ok(true, "Esci da Argus"); 
await t.goto(`${URL}/inizio`); await see(t); await t.locator('[data-hub-app="smart"]').click(); await inSmart(t); await t.goto(`${URL}/inizio`); await see(t); await t.locator("[data-hub-out]").click(); await t.waitForURL(/\/login/, { timeout: 20000 }); await t.goto(`${SW}/entra`); await t.waitForTimeout(300); const st = await t.context().storageState(); ok(!st.origins.find((x) => x.origin === SW)?.localStorage.some((x) => x.name === "token"), "Esci da Argus chiude anche Smart");

// sospensione
ok((await fetch(`${API}/api/admin/users/${ids[`total${R}@argus-prova.it`]}`, { method: "PATCH", headers: H, body: JSON.stringify({ is_active: false }) })).status === 200, "sospensione dalla console");
const z = await open(); await z.goto(`${URL}/inizio`); await login(z, `total${R}@argus-prova.it`); await z.waitForTimeout(1500); ok(/login/.test(z.url()), "sospeso: fuori da tutto");
const m = await open(390, 844); await m.goto(`${URL}/inizio`); await login(m, own); await see(m); await m.screenshot({ path: `${SH}/sso-mob.png`, fullPage: true }); ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "telefono: niente scorrimento laterale");
await b.close(); console.log(fails.length ? `\n${fails.length} ERRORI` : "\nTutto a posto"); process.exit(fails.length ? 1 : 0);
