// Argus Origin dentro Total: ricerca, lotto in un progetto nuovo, secondo lotto nel progetto aperto, salvataggio.
// Serve la rete (quote, cartografia e uso del suolo sono servizi pubblici). Avvio come argus-e2e.mjs.
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = (process.env.ARGUS_API || "http://localhost:8011") + "/api", SHOT = process.env.SHOT;
const fails = [], ok = (c, w) => { console.log(`${c ? "✓" : "✕"} ${w}`); if (!c) fails.push(w); };
const call = async (p, tok, body) => (await fetch(API + p, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` }, body: body && JSON.stringify(body) })).json();
const tok = (await call("/auth/login", "", { email: process.env.ARGUS_EMAIL || "quick-check@argus.test", password: "Password123!" })).access_token, old = new Set((await call("/projects", tok)).map((p) => p.id)), mine = async () => (await call("/projects", tok)).filter((p) => !old.has(p.id));
const b = await chromium.launch({ executablePath: process.env.CHROME, args: ["--no-sandbox"], proxy: process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: "localhost,127.0.0.1" } : undefined });
const pg = await (await b.newContext({ viewport: { width: 1440, height: 860 } })).newPage();
pg.on("pageerror", (e) => ok(false, "errore in pagina: " + e.message));
await pg.goto(URL + "/login");
await pg.evaluate((t) => { localStorage.setItem("argus-total-token", t); sessionStorage.setItem("argus-origin-zona", JSON.stringify({ west: 2.6, south: 11.3, east: 3.6, north: 12.1 })); }, tok);
await pg.goto(URL + "/"); if (SHOT) { await pg.waitForTimeout(6000); await pg.screenshot({ path: SHOT + "-0.png" }); } await pg.click("[data-apps]"); await pg.click('[data-app="origin"]');
const o = pg.frameLocator("[data-origin-page] iframe");
await o.locator("[data-a=trova]").click(); await o.locator("body.con").waitFor({ timeout: 120000 });
await pg.waitForTimeout(9000);
ok(await o.locator(".lista button").count() > 3, "lotti trovati");
if (SHOT) await pg.screenshot({ path: SHOT + "-1.png" });
await o.locator("#aiuti [data-a=info]").click(); ok(/v\d+\.\d+\.\d+ .*Nabu Srl/.test(await o.locator("#info").innerText()), "«i» mostra avvertenza e versione"); await o.locator("#aiuti [data-a=info]").click();
await o.locator("#aiuti [data-a=assist]").click(); await o.locator("#fassist textarea").fill("Zambia, zzqwk"); await o.locator("#fassist .b1").click(); await o.locator("#dialogo .lei").nth(1).waitFor({ timeout: 20000 }); ok((await o.locator("#dialogo").innerText()).includes("zzqwk"), "assistente: dice che cosa non ha capito"); await o.locator("#assist header button").click();
await o.locator("[data-a=archivio]").click(); await o.locator("#arcnome").fill("Prova archivio"); await o.locator("[data-a=salva]").click(); await o.locator(".arc li.qui").waitFor({ timeout: 60000 }); ok((await o.locator(".arc li.qui b").innerText()) === "Prova archivio", "la ricerca si salva nell'archivio dell'account");
{ const v = await o.locator("#arcprog option").nth(1).getAttribute("value"); await o.locator("#arcprog").selectOption(v); await o.locator(".arc li.qui .prg").waitFor({ timeout: 20000 }); ok((await o.locator("#arcprog").inputValue()) === v && (await o.locator(".arc li.qui .prg").innerText()).length > 1, "la ricerca si collega a un progetto del registro comune"); }
const quanti = await o.locator(".lista li").count(); await o.locator(".arc li.qui [data-apri]").click(); await pg.waitForTimeout(4000); ok(quanti > 0 && (await o.locator(".lista li").count()) === quanti, "e si riapre con gli stessi lotti"); await o.locator("[data-a=archivio]").click(); await o.locator(".arc li.qui [data-elim]").click(); await o.locator("[data-elimsi]").click(); await pg.waitForTimeout(1000); ok((await o.locator(".arc li.qui").count()) === 0, "e si cancella"); await o.locator("[data-a=archivio]").click();
{ const nome = () => o.locator(".ordn .nm").first().innerText(), a0 = await nome(); await o.locator(".ordn li").first().locator("[data-giu]").click(); await pg.waitForTimeout(700); await o.locator("[data-a=annulla]").click(); ok((await nome()) === a0, "annulla riporta l'ordine di prima"); await o.locator("#cima [data-uni=i]").click(); await pg.waitForTimeout(300); ok(/ ac\b/.test(await o.locator(".lista li").first().innerText()) && !/ ha\b/.test(await o.locator(".lista li").first().innerText()), "imperiale: acri al posto degli ettari"); await o.locator("#cima [data-uni=m]").click(); }
{ await o.locator("#zonatxt [data-a=modificazona]").click(); ok((await o.locator(".presa").count()) === 9, "la zona si modifica: otto punti e il centro"); await o.locator("#zonabar [data-a=finezona]").click(); ok((await o.locator(".presa").count()) === 0, "e si chiude");
await o.locator("#cima .logo").click(); await pg.click('[data-app="total"]'); await pg.waitForTimeout(600); await pg.click("[data-apps]"); await pg.click('[data-app="origin"]'); await pg.waitForTimeout(1200); ok((await o.locator("#zonatxt [data-a=modificazona]").count()) === 0 && (await o.locator(".lista li").count()) === 0, "riaperto da Total: schermata iniziale, senza zona"); await o.locator("[data-a=riprendi]").click(); await pg.waitForTimeout(3000); ok((await o.locator(".lista li").count()) > 0, "l'ultima ricerca si riprende"); }
const prima = await o.locator(".ordn li").first().getAttribute("data-k"); await o.locator(`[data-giu=${prima}]`).click(); await pg.waitForTimeout(400);
ok((await o.locator(".ordn li").nth(1).getAttribute("data-k")) === prima && (await o.locator("#sporco").isHidden()), "riordinare i criteri aggiorna la classifica senza rilanciare");
await o.locator(".lista button").nth(0).click(); await pg.waitForTimeout(2500);
const vt = await o.locator(".voti").innerText(); ok(/Acqua di falda\s*\d/.test(vt) && /Suolo senza sale\s*\d/.test(vt), "falda e salinità hanno un voto");
await o.locator("[data-a=porta]").click();
ok(!(await pg.locator("[data-origin-current]").count()), "senza progetto aperto si propone solo quello nuovo");
await pg.waitForTimeout(500); if (SHOT) await pg.screenshot({ path: SHOT + "-2.png" });
await pg.click("[data-origin-new]"); await pg.waitForTimeout(5000);
ok(!(await pg.locator("[data-origin-page]").isVisible().catch(() => false)) || (await pg.locator("[data-origin-page]").getAttribute("aria-hidden")) === "true", "Origin si chiude");
if (SHOT) await pg.screenshot({ path: SHOT + "-3.png" });
const ps = await mine(); ok(ps.length === 1 && /Origin/.test(ps[0].name), "progetto creato: " + ps[0]?.name);
ok(ps[0].settings?.origin?.areas?.length === 1 && ps[0].settings.map_notes?.length > 0, `per Argus Campo: ${(ps[0].settings?.map_notes ?? []).map((n) => n.title).join(", ")}`);
const a1 = await call(`/projects/${ps[0].id}/areas`, tok); ok(a1.length === 1 && a1[0].area_ha > 500, `campo salvato: ${a1[0]?.area_ha?.toFixed(0)} ha`);
await pg.click("[data-apps]"); await pg.click('[data-app="origin"]'); await pg.waitForTimeout(600);
ok((await o.locator("[data-a=porta]").count()) === 0, "alla riapertura si parte dalla schermata iniziale"); await o.locator("[data-a=riprendi]").click(); await pg.waitForTimeout(3000);
ok(await o.locator("[data-a=porta]").isVisible(), "riprendendo la ricerca torna anche il lotto aperto");
for (const [l, w] of [["Français", "Envoyer vers Argus Total"], ["العربية", "إرسال إلى Argus Total"], ["Italiano", "Porta in Argus Total"]]) {
  await pg.locator('select:has(option:text-is("Français"))').first().selectOption({ label: l }, { force: true }); await pg.waitForTimeout(700);
  ok((await o.locator("[data-a=porta]").innerText()) === w, `lingua di Total in Origin senza perdere la ricerca: ${l}`);
}
await o.locator("[data-a=indietro]").click(); await o.locator(".lista button").nth(1).click(); await pg.waitForTimeout(1500); await o.locator("[data-a=porta]").click();
await pg.click("[data-origin-current]"); await pg.waitForTimeout(9000);
const a2 = await call(`/projects/${ps[0].id}/areas`, tok); ok(a2.length === 2, `secondo lotto nel progetto aperto: ${a2.length} campi salvati`);
if (SHOT) await pg.screenshot({ path: SHOT + "-4.png" });
await pg.click("[data-apps]"); await pg.click('[data-app="origin"]'); await pg.waitForTimeout(400); await o.locator("#cima .logo").click(); await pg.click('[data-app="total"]'); await pg.waitForTimeout(300);
ok((await pg.locator("[data-origin-page]").getAttribute("aria-hidden")) === "true", "«Torna a Total» chiude la pagina");
const ph = await (await b.newContext({ viewport: { width: 412, height: 892 } })).newPage(); await ph.goto(URL + "/campo"); await ph.evaluate((t) => localStorage.setItem("argus-total-token", t), tok); await ph.reload(); await ph.locator("[data-import-total]").click(); ok(await ph.locator(`[data-remote-project="${ps[0].id}"] [data-from-origin]`).waitFor({ timeout: 15000 }).then(() => true, () => false), "in Argus Campo è tra i progetti da scaricare, segnato «da Argus Origin»");
for (const p of await mine()) await fetch(`${API}/projects/${p.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${tok}` } });
await b.close(); if (fails.length) { console.error(fails.length + " controlli falliti"); process.exit(1); }
