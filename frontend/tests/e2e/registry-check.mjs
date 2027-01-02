// Clienti e progetti in comune tra Origin, Total e Smart. Avvio come sso-check.mjs (i due programmi insieme, basi dati vuote).
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = process.env.ARGUS_API || "http://localhost:8000", SW = process.env.SMART_WEB || "http://localhost:3125", SA = process.env.SMART_API || "http://localhost:8001", SH = process.env.SHOTS || "/tmp";
const fails = [], ok = (c, w) => { console.log(`${c ? "✓" : "✕"} ${w}`); if (!c) fails.push(w); };
const call = async (u, b, tok, m = "POST") => { const r = await fetch(u, { method: m, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, ...(b ? { body: JSON.stringify(b) } : {}) }); return r.json().catch(() => ({})); };
const PW = "Password123!", own = "capo@argus-prova.it", box = (x, y, d = 0.01) => ({ type: "Polygon", coordinates: [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]] });
const tt = (await call(`${API}/api/auth/register`, { email: own, password: PW, organization_name: "Nabu", full_name: "Capo Nabu" })).access_token, st = (await call(`${SA}/auth/register`, { email: own, password: "AltraPass99", organization_name: "Nabu" })).access_token;
// dati nati separati, come oggi
const mk = async (c, p, n) => { const ci = (await call(`${API}/api/clients`, { name: c }, tt)).id, pi = (await call(`${API}/api/projects`, { name: p, client_id: ci }, tt)).id; for (let i = 0; i < n; i++) await call(`${API}/api/areas`, { project_id: pi, name: `Campo ${i + 1}`, geojson: box(29.3 + i * 0.02, -13.6), area_ha: 118 }, tt); return pi; };
const pMau = await mk("SNS Mauritania", "Mauritania Sugar", 2); await mk("Promo Fruits", "Djidja", 3);
const sc = (await call(`${SA}/clients`, { name: "Emiliana West Rom" }, st)).id, sf = (await call(`${SA}/farms`, { name: "Farm", client_id: sc }, st)).id; for (let i = 0; i < 4; i++) await call(`${SA}/fields`, { farm_id: sf, name: `P${i + 1}`, geom: box(25.1 + i * 0.02, 44.2) }, st);
await call(`${SA}/clients`, { name: "promo fruits" }, st);
const b = await chromium.launch(), pg = await (await b.newContext({ viewport: { width: 1360, height: 900 } })).newPage(), w = (n) => pg.waitForTimeout(n);
pg.on("pageerror", (e) => ok(false, "errore in pagina: " + e.message)); pg.on("dialog", (d) => d.accept());
await pg.goto(`${URL}/inizio`); await pg.locator("input[type=email]").waitFor(); await w(500); await pg.locator("input[type=email]").fill(own); await pg.locator("input[type=password]").fill(PW); await pg.keyboard.press("Enter"); await pg.locator('[data-hub-app="smart"]').waitFor({ timeout: 30000 });
await pg.locator('[data-hub-app="smart"]').click(); await pg.waitForURL((u) => u.origin === SW && u.pathname === "/", { timeout: 40000 }); await w(3500);
const T = async () => (await pg.locator("body").innerText()); { const x = await T(); ok(["SNS Mauritania", "Promo Fruits", "Emiliana West Rom"].every((n) => x.includes(n)) && (x.match(/promo fruits/gi) || []).length === 1, "Smart: tutti i clienti, quello doppio è diventato uno"); } await pg.screenshot({ path: `${SH}/reg-smart.png` });
await pg.goto(`${URL}/clienti`); await pg.locator("[data-cl]").first().waitFor(); await w(800);
const cell = (p, k) => pg.locator(`[data-cl-p="${p}"] [data-cl-open="${k}"]`);
ok(/2 campi/.test(await cell("Mauritania Sugar", "total").innerText()) && /4 campi/.test(await cell("Farm", "smart").innerText()), "elenco unico con il contenuto di ogni programma"); await pg.screenshot({ path: `${SH}/reg-clienti.png` });
ok(await pg.locator('[data-cl-p="Farm"] [data-cl-del]').isDisabled(), "un progetto con contenuto non si elimina da qui");
await pg.locator("[data-cl-new]").click(); await pg.locator("[data-cl-name]").fill("Cliente Nuovo"); await pg.keyboard.press("Enter"); await pg.locator('[data-cl="Cliente Nuovo"]').waitFor(); await pg.locator('[data-cl="Cliente Nuovo"] [data-cl-addp]').click(); await pg.locator("[data-cl-pname]").fill("Impianto 2027"); await pg.keyboard.press("Enter"); await pg.locator('[data-cl-p="Impianto 2027"]').waitFor(); ok(true, "nuovo cliente e nuovo progetto");
// Total → Smart con i campi
await cell("Mauritania Sugar", "smart").click(); await pg.waitForURL((u) => u.origin === SW && u.pathname === "/", { timeout: 40000 }); await pg.locator("[data-from-total]").waitFor({ timeout: 20000 }); ok(/SNS Mauritania\s*›\s*Mauritania Sugar/.test(await T()), "Smart apre il progetto scelto");
await pg.locator("[data-from-total]").click(); await w(3500); ok(/Campo 1/.test(await T()) && /Campo 2/.test(await T()), "i campi di Total arrivano in Smart"); await pg.screenshot({ path: `${SH}/reg-campi.png` });
await w(1500); await pg.goto(`${URL}/clienti`); await pg.locator("[data-cl]").first().waitFor(); await w(800); ok(/2 campi/.test(await cell("Mauritania Sugar", "smart").innerText()), "il conteggio si aggiorna");
ok((await fetch(`${API}/api/projects/${pMau}`, { method: "DELETE", headers: { Authorization: `Bearer ${tt}` } })).status === 409, "Total non elimina un progetto con campi in Smart");
await cell("Farm", "total").click(); await pg.waitForURL(/\/total/); await pg.locator("[data-apps]").waitFor({ timeout: 30000 }); await w(3000); ok((await T()).includes("Farm") && (await T()).includes("Emiliana West Rom"), "un progetto nato in Smart si apre in Total");
await pg.locator("[data-apps]").click(); await pg.locator('[data-app="clients"]').click(); await pg.waitForURL(/\/clienti/); ok(true, "dal menu del logo all'elenco");
await pg.goto(`${URL}/inizio`); await pg.locator("[data-hub-rec]").first().waitFor({ timeout: 20000 }); await w(2500); await pg.screenshot({ path: `${SH}/reg-hub.png` });
await pg.setViewportSize({ width: 390, height: 844 }); await pg.goto(`${URL}/clienti`); await pg.locator("[data-cl]").first().waitFor(); await w(600); ok(await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "telefono: niente scorrimento laterale"); await pg.screenshot({ path: `${SH}/reg-mob.png` });
await b.close(); console.log(fails.length ? `\n${fails.length} ERRORI` : "\nTutto a posto"); process.exit(fails.length ? 1 : 0);
