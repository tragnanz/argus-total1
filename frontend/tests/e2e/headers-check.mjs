// Le testate di Total, Smart e Origin devono avere le stesse misure e ognuna il colore del suo programma. Avvio come sso-check.mjs (i due programmi insieme, basi dati vuote).
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = process.env.ARGUS_API || "http://localhost:8000", SW = process.env.SMART_WEB || "http://localhost:3125", SA = process.env.SMART_API || "http://localhost:8001", SH = process.env.SHOTS || "/tmp";
const fails = [], ok = (c, w) => { console.log(`${c ? "✓" : "✕"} ${w}`); if (!c) fails.push(w); };
const post = (u, b) => fetch(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }), PW = "Password123!", own = "capo@argus-prova.it";
await post(`${API}/api/auth/register`, { email: own, password: PW, organization_name: "Nabu", full_name: "Capo Nabu" }); await post(`${SA}/auth/register`, { email: own, password: "AltraPass99", organization_name: "Nabu" });
// nome, selettore in Total, Smart, Origin (— = non c'è), cosa confrontare
const P = [
  ["barra principale", "[data-main-bar]", "[data-main-bar]", "#cima .testata", "xywh"], ["tondo del logo", "[data-main-bar] img >> xpath=..", "[data-main-bar] img >> xpath=..", "#cima .logo>span", "xywh"], ["logo", "[data-main-bar] img", "[data-main-bar] img", "#cima .logo img", "xywh"],
  ["nome", "[data-apps] >> text=/^Argus \\w+$/", "[data-apps] >> text=/^Argus \\w+$/", "#cima .logo b", "xyh"], ["File", "[data-file]", "[data-menu=file]", "#cima [data-a=mfile]", "xywh"], ["Archivio", "[data-menu=archive]", "[data-menu=archive]", "#cima [data-a=archivio]", "xywh"], ["Strumenti", "[data-menu=tools]", "[data-menu=tools]", "#cima [data-a=mstru]", "xywh"],
  ["annulla", "[data-main-bar] button:has(path[d^='M9 14'])", "[data-main-bar] button:has(path[d^='M9 14'])", "#cima [data-a=annulla]", "xywh"], ["rifai", "[data-main-bar] button:has(path[d^='m15 14'])", "[data-main-bar] button:has(path[d^='m15 14'])", "#cima [data-a=rifai]", "xywh"], ["salva", "[data-save-now]", "[data-save-now]", "#cima [data-a=salvasubito]", "xywh"],
  ["avvisi", "[data-bell]", "[data-bell]", "#cima [data-a=avvisi]", "xywh"], ["livelli", "button:has(path[d^='m12 2 9 5'])", "button:has(path[d^='m12 2 9 5'])", "#cima [data-a=livelli]", "xywh"], ["righello", "button:has(path[d^='M3 15 15'])", "button:has(path[d^='M3 15 15'])", "#cima [data-att=righello]", "xywh"],
  ["cerchi", ".nabu-cluster button:has(path[d='M12 12h8.5'])", ".nabu-cluster button:has(path[d='M12 12h8.5'])", "#cima .attr [data-att=cerchi]", "xywh"], ["quote", ".nabu-cluster button:has(path[d^='m3 17 5-7'])", ".nabu-cluster button:has(path[d^='m3 17 5-7'])", "#cima [data-att=quote]", "xywh"], ["proprietà", ".nabu-cluster button:text-is('i')", ".nabu-cluster button:text-is('i')", "#cima .prop", "xywh"],
  ["ricerca", "form.nabu-cluster", "form.nabu-cluster", "#cima .cerca", "xywh"], ["Cerca", "form.nabu-cluster button[type=submit]", "form.nabu-cluster button[type=submit]", "#vai", "xywh"], ["unità", ".nabu-bar[role=group]", ".nabu-bar[role=group]", "#cima .unita", "ywh"], ["lingua", "select.nabu-bar", "select.nabu-bar", "#lingua", "ywh"],
  ["esci", "button.nabu-bar:text-is('Esci')", "button.nabu-bar:text-is('Esci')", "#cima .uscita button", "xywh"], ["riquadro sinistro", ".widget.left-4, .left-4 .widget", ".widget.left-4, .left-4 .widget", "#criteri", "xw"],
];
const C = { total: "rgb(3, 128, 55)", smart: "rgb(194, 113, 12)", origin: "rgb(14, 116, 144)" };
const b = await chromium.launch();
for (const [W, H] of [[1440, 860], [1680, 1000], [1920, 1080]]) {
  const pg = await (await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 })).newPage(); pg.on("pageerror", (e) => ok(false, "errore in pagina: " + e.message)); const w = (n) => pg.waitForTimeout(n);
  await pg.goto(`${URL}/inizio`); await pg.locator("input[type=email]").waitFor(); await w(600); await pg.locator("input[type=email]").fill(own); await pg.locator("input[type=password]").fill(PW); await pg.keyboard.press("Enter"); await pg.locator('[data-hub-app="smart"]').waitFor({ timeout: 30000 });
  const box = async (root, s) => { if (!s) return null; const r = await root.locator(s).first().boundingBox({ timeout: 6000 }).catch(() => null); return r && { x: r.x, y: r.y, w: r.width, h: r.height }; }, M = {}, shot = (k) => pg.screenshot({ path: `${SH}/testata-${k}-${W}.png` });
  const all = async (root, i) => { const o = []; for (const p of P) o.push(await box(root, p[i])); return o; }, col = (root, s) => root.locator(s).first().evaluate((e) => getComputedStyle(e).backgroundColor);
  await pg.goto(`${URL}/total`); await pg.locator("[data-main-bar]").waitFor({ timeout: 30000 }); await w(5000); M.total = await all(pg, 1); ok(await col(pg, "[data-main-bar]") === C.total, "Total verde"); await shot("total");
  await pg.click("[data-apps]"); await pg.click('[data-app="origin"]'); const o = pg.frameLocator("[data-origin-page] iframe"); await o.locator("#cima .logo").waitFor({ timeout: 30000 }); await w(3000); M.origin = await all(o, 3); ok(await col(o, "#cima .testata") === C.origin, "Origin petrolio"); await shot("origin");
  await pg.goto(`${URL}/inizio`); await pg.locator('[data-hub-app="smart"]').click(); await pg.waitForURL((u) => u.origin === SW && u.pathname === "/", { timeout: 40000 }); await pg.locator("[data-main-bar]").waitFor(); await w(4000); M.smart = await all(pg, 2); ok(await col(pg, "[data-main-bar]") === C.smart, "Smart arancio"); await shot("smart");
  P.forEach(([n, , , so, g], i) => { for (const k of ["smart", "origin"]) { if (k === "origin" && !so) continue; const a = M.total[i], z = M[k][i]; if (!a || !z) { ok(false, `${W} ${n}: non trovato in ${!a ? "Total" : k}`); continue; } const d = [...g].filter((c) => Math.abs(a[c] - z[c]) > 0.6).map((c) => `${c} ${a[c].toFixed(1)}→${z[c].toFixed(1)}`); ok(!d.length, `${W} ${n}: ${k} = Total${d.length ? " · " + d.join(", ") : ""}`); } });
  await pg.context().close();
}
await b.close(); console.log(fails.length ? `\n${fails.length} DIFFERENZE` : "\nTESTATE UGUALI"); process.exit(fails.length ? 1 : 0);
