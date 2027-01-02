// La testata di Argus Origin deve coincidere con quella di Argus Total: posizioni, misure, caratteri (i colori no: ogni programma ha il suo, vedi headers-check.mjs). Si confrontano le due pagine aperte, non valori scritti qui:
// se cambia la barra di Total questo controllo dice subito che cosa va riportato in Origin. Avvio come origin-check.mjs.
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = (process.env.ARGUS_API || "http://localhost:8011") + "/api";
const fails = [], ok = (c, w) => { console.log(`${c ? "✓" : "✕"} ${w}`); if (!c) fails.push(w); };
await fetch(API + "/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: process.env.ARGUS_EMAIL || "quick-check@argus.test", password: "Password123!", organization_name: "Prova", full_name: "Prova" }) }).catch(() => {});   // base dati vuota
const tok = (await (await fetch(API + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: process.env.ARGUS_EMAIL || "quick-check@argus.test", password: "Password123!" }) })).json()).access_token;
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox"], proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "localhost,127.0.0.1" } : undefined });
const STILI = ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "borderRadius"];
// x libera dove il contenuto accanto e' per forza diverso (parole diverse, niente crediti/utenti in Origin)
const COPPIE = [
  ["barra verde", "[data-open-origin] >> xpath=ancestor::*[contains(@class,'nabu-bar')]", "#cima .testata", "xywh", ["borderRadius"]],
  ["tondo del logo", ".nabu-bar button img >> xpath=..", "#cima .logo>span", "xywh", []], ["logo", ".nabu-bar button img", "#cima .logo img", "xywh", []],
  ["nome", ".nabu-bar button img >> xpath=../following-sibling::div/div[1]", "#cima .logo b", "xyh", STILI], ["NABU", ".nabu-bar button img >> xpath=../following-sibling::div/div[2]", "#cima .logo small", "xyh", STILI],
  ["File / Archivio", "[data-file]", "#cima .arcm", "yh", STILI], ["Origin / Total", "[data-open-origin]", "#cima .tot", "yh", STILI.filter((s) => !/olor/.test(s))],
  ["avvisi", ".nabu-bar button:has(path[d^='M18 8a6'])", "#cima [data-a=avvisi]", "xywh", ["borderRadius"]],
  ["strumenti", ".nabu-cluster:has(path[d^='m12 2 9 5'])", "#cima .attr", "xywh", ["borderRadius", "borderTopWidth"]],
  ["livelli", ".nabu-cluster button:has(path[d^='m12 2 9 5'])", "#cima [data-a=livelli]", "xywh", ["borderRadius"]], ["righello", ".nabu-cluster button:has(path[d^='M3 15 15'])", "#cima [data-att=righello]", "xywh", []],
  ["ricerca", "form.nabu-cluster", "#cima .cerca", "ywh", ["borderRadius"]], ["casella", "form.nabu-cluster input", "#q", "ywh", STILI], ["Cerca", "form.nabu-cluster button:last-of-type", "#vai", "ywh", STILI],
  ["unità", ".nabu-bar[role=group]", "#cima .unita", "ywh", ["borderRadius"]], ["Metrico", ".nabu-bar[role=group] button", "#cima [data-uni=m]", "ywh", STILI], ["Imperiale", ".nabu-bar[role=group] button:nth-child(2)", "#cima [data-uni=i]", "ywh", STILI],
  ["lingua", "select.nabu-bar", "#lingua", "ywh", STILI],
  ["riquadro sinistro", ".widget.left-4, .left-4 .widget", "#criteri", "xyw", ["borderRadius"]], ["menu a destra", ".widget.right-4", "#menu", "xyw", ["borderRadius"]],
];
const misura = (l) => l.first().evaluate((e, S) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e), o = { x: r.x, y: r.y, w: r.width, h: r.height }; for (const k of S) o[k] = s[k]; return o; }, [...STILI, "borderTopColor", "borderTopWidth"]);
for (const [w, h] of [[1440, 840], [1920, 1080]]) {
  const pg = await (await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 })).newPage(); pg.on("pageerror", (e) => ok(false, "errore in pagina: " + e.message));
  await pg.goto(URL + "/login"); await pg.evaluate((t) => localStorage.setItem("argus-total-token", t), tok); await pg.goto(URL + "/"); await pg.locator("[data-open-origin]").waitFor(); await pg.waitForTimeout(5000);
  const T = []; for (const [n, s] of COPPIE) T.push(await misura(pg.locator(s)).catch((e) => (ok(false, `${n}: non trovato in Total`), null)));
  await pg.click("[data-open-origin]"); const o = pg.frameLocator("[data-origin-page] iframe"); await o.locator("#cima .logo").waitFor(); await pg.mouse.move(w / 2, h - 60); await pg.waitForTimeout(3000);
  for (const [i, [n, , s, g, st]] of COPPIE.entries()) {
    if (!T[i]) continue; const a = T[i], c = await misura(o.locator(s)), d = [...[...g].filter((k) => Math.abs(a[k] - c[k]) > .4).map((k) => `${k} ${a[k].toFixed(1)}→${c[k].toFixed(1)}`), ...st.filter((k) => a[k] !== c[k]).map((k) => `${k} ${a[k]} → ${c[k]}`)];
    ok(!d.length, `${w}px · ${n}${d.length ? ": " + d.join("; ") : ""}`);
  }
  await pg.context().close();
}
await b.close(); console.log(fails.length ? `\n${fails.length} DIFFERENZE` : "\nTUTTO UGUALE"); process.exit(fails.length ? 1 : 0);
