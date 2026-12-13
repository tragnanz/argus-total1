// Link per il cliente: password, scadenza, aperture e download, commenti sugli oggetti della mappa,
// stampa A3 della mappa, centri dei pivot solo da vicino, avviso e rigenerazione dei documenti vecchi.
// Uso: ARGUS_URL=… ARGUS_API=… SHOTS=<cartella> node tests/e2e/share-access-check.mjs
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import cp from "node:child_process";
import path from "node:path";
const URL = process.env.ARGUS_URL || "http://localhost:3124";
const API = (process.env.ARGUS_API || "http://localhost:8000") + "/api";
const SH = process.env.SHOTS || "/tmp";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
async function call(p, body, tok, method = "POST", raw) {
  const r = await fetch(API + p, { method, headers: { ...(raw ? { "Content-Type": "application/pdf" } : { "Content-Type": "application/json" }), ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.status === 204 ? null : r.json();
}
const EMAIL = process.env.ARGUS_EMAIL || "share-check@argus.test", PASS = "Password123!";
const tok = (await call("/auth/login", { email: EMAIL, password: PASS }).catch(() => call("/auth/register", { email: EMAIL, password: PASS, organization_name: "Share" }))).access_token;
const RUN = String(Date.now() % 100000);
const cl = await call("/clients", { name: `Cliente link ${RUN}` }, tok);
const p = await call("/projects", { name: `Progetto link ${RUN}`, client_id: cl.id }, tok);
const ring = [[33.60, 16.70], [33.64, 16.70], [33.64, 16.73], [33.60, 16.73], [33.60, 16.70]];
await call("/areas", { project_id: p.id, name: "Campo Nord", geojson: { type: "Polygon", coordinates: [ring] }, area_ha: 1200 }, tok);
const sv = await call(`/projects/${p.id}/shares`, { name: "Cliente prova", config: {} }, tok);
const PV = [[33.61, 16.71, "P1"], [33.625, 16.71, "P2"], [33.61, 16.722, "P3"]];
const pack = { layers: [{ id: "campi", label: "Campi", on: true }, { id: "pivot", label: "Pivot", on: true }],
  features: [{ type: "Feature", geometry: { type: "Point", coordinates: [33.62, 16.715] }, properties: { layer: "campi", title: "Campo Nord", rows: [["Superficie", "1.200 ha"]], color: "#1f2d24", kind: "field" } },
    ...PV.map(([x, y, n]) => ({ type: "Feature", geometry: { type: "Point", coordinates: [x, y] }, properties: { layer: "pivot", title: n, rows: [["Raggio", "500 m"], ["Portata", "60 l/s"]], color: "#2563eb", kind: "pivot", r: 500 } }))], overlays: [] };
await fetch(`${API}/shares/${sv.token}/files/map?name=mappa.json`, { method: "PUT", headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" }, body: JSON.stringify(pack) });
await call(`/shares/${sv.token}/files/tavole?name=Tavole.pdf&pages=1`, null, tok, "PUT", "%PDF-1.4\n%prova\n");
await call(`/shares/${sv.token}`, { password: "Shendi2026", docs_sig: "vecchia", docs_rev: "Rev 01" }, tok, "PATCH");
const rdoc = (l) => ({ title: `Relazione ${l}`, revision: "Rev 01", chapters: [{ title: `Capitolo ${l}`, blocks: [{ p: `Testo ${l}` }] }] });
await call(`/shares/${sv.token}/report`, { docs: { it: rdoc("it"), en: rdoc("en"), fr: rdoc("fr") }, default_lang: "it", revision: "Rev 01" }, tok, "PUT");

const browser = await chromium.launch();
const errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const vp = await ctx.newPage(); vp.on("pageerror", (e) => errors.push("vista: " + e.message));
  await vp.goto(`${URL}/view/${sv.token}`); await vp.waitForTimeout(2500);
  ok(await vp.locator("[data-view-locked]").isVisible(), "Link con password: chiede la password");
  await vp.screenshot({ path: path.join(SH, "a1_password.png") });
  await vp.locator("[data-view-pw]").fill("sbagliata"); await vp.locator("[data-view-locked] button[type=submit]").click(); await vp.waitForTimeout(800);
  ok(/Password errata/.test(await vp.locator("[data-view-locked]").innerText()), "Password sbagliata: «Password errata»");
  await vp.locator("[data-view-pw]").fill("Shendi2026"); await vp.locator("[data-view-locked] button[type=submit]").click(); await vp.waitForTimeout(3500);
  ok(!(await vp.locator("[data-view-locked]").count()) && (await vp.locator("[data-view-doc]").count()) >= 1, "Password giusta: progetto e documenti visibili");
  const href = await vp.locator('[data-view-doc="tavole"] a').first().getAttribute("href");
  const fr = await fetch(href); ok(fr.ok && /[?&]k=/.test(href), `Documento apribile con la chiave nel link (${fr.status})`);
  ok((await fetch(href.replace(/[?&]k=[^&]+/, ""))).status === 401, "Senza chiave il documento non si apre (401)");
  // lingua della relazione: lettura e PDF si scelgono a parte, la pagina resta nella sua lingua
  await vp.locator("[data-view-pdf-lang]").selectOption("fr");
  ok(/report\.pdf\?lang=fr&k=/.test(await vp.locator("[data-view-pdf]").getAttribute("href")), "Pannello documenti: PDF della relazione in francese (scelto)");
  await vp.locator('[data-view-doc="relazione"] button').click();
  await vp.locator("[data-report-reader] .rr-ch").first().waitFor({ timeout: 20000 }).catch(() => {});
  await vp.locator("[data-rr-read-lang]").selectOption("en"); await vp.waitForTimeout(1200);
  const rb = await vp.locator("[data-report-reader]").innerText();
  ok(/Testo en/.test(rb) && /Torna alla mappa/.test(rb), "Relazione letta in inglese, pagina sempre in italiano");
  ok(/lang=en&/.test(await vp.locator("[data-rr-pdf]").getAttribute("href")), "PDF segue la lingua di lettura");
  await vp.locator("[data-rr-pdf-lang]").selectOption("fr");
  await vp.locator("[data-rr-read-lang]").selectOption("it"); await vp.waitForTimeout(800);
  ok(/lang=fr&/.test(await vp.locator("[data-rr-pdf]").getAttribute("href")) && /Testo it/.test(await vp.locator("[data-report-reader]").innerText()), "PDF in francese scelto a parte, lettura in italiano");
  await vp.screenshot({ path: path.join(SH, "a0_relazione_lingue.png") });
  await vp.locator('[data-report-reader] button:has-text("Torna alla mappa")').click(); await vp.waitForTimeout(500);
  // centri e nomi dei pivot: nascosti da lontano, visibili da vicino
  const m = async () => vp.evaluate(() => ({ low: document.querySelector(".map-root")?.classList.contains("argus-zlow"), lab: [...document.querySelectorAll(".argus-info-plabel")].filter((e) => getComputedStyle(e).display !== "none").length }));
  const near = await m();
  for (let i = 0; i < 3; i++) { await vp.locator(".leaflet-control-zoom-out").click(); await vp.waitForTimeout(450); }
  const far = await m();
  await vp.screenshot({ path: path.join(SH, "a2_lontano.png") });
  for (let i = 0; i < 3; i++) { await vp.locator(".leaflet-control-zoom-in").click(); await vp.waitForTimeout(450); }
  await vp.waitForTimeout(500);
  console.log("  zoom:", JSON.stringify(near), "→", JSON.stringify(far));
  ok(far.low && far.lab === 0, "Da lontano: centri e nomi dei pivot nascosti");
  ok(!near.low && near.lab === 3, `Da vicino: ${near.lab} nomi di pivot visibili`);
  await vp.screenshot({ path: path.join(SH, "a2_vicino.png") });
  // commento su un oggetto: clic sul cerchio del pivot → scheda → «Commenta questo oggetto»
  const circ = vp.locator("path.leaflet-interactive.argus-info-pivot").first();
  await circ.click({ force: true }); await vp.waitForTimeout(600);
  await vp.locator("[data-info-comment]").click(); await vp.waitForTimeout(400);
  const tg = await vp.locator("[data-comment-target]").innerText().catch(() => "");
  ok(/Pivot · P\d/.test(tg), `Modulo del commento legato all'oggetto: «${tg.replace(/\s+/g, " ")}»`);
  await vp.locator('input[placeholder="Il tuo nome"]').fill("Mario"); await vp.locator("[data-comment-body]").fill("Spostare questo pivot di 50 m a est");
  await vp.locator('button:has-text("Invia")').click(); await vp.waitForTimeout(1200);
  ok(/Pivot · P\d/.test(await vp.locator("[data-comment-ref]").first().innerText().catch(() => "")), "Commento inviato e mostrato con l'oggetto");
  await vp.screenshot({ path: path.join(SH, "a3_commento.png") });
  // stampa A3
  await vp.evaluate(() => { window.__argusKeepPrint = true; window.print = () => { window.__printed = true; }; });
  await vp.locator("[data-print-map]").click();
  await vp.waitForFunction(() => window.__printed === true, null, { timeout: 15000 });
  const sheet = await vp.locator("[data-print-sheet]").innerText();
  ok(/Planimetria di progetto/.test(sheet) && /Legenda/.test(sheet) && /Progetto link/.test(sheet), "Stampa: cartiglio, legenda e titolo");
  ok(await vp.locator(".leaflet-control-scale").count() === 1, "Stampa: scala grafica");
  await vp.emulateMedia({ media: "print" });
  const pdfPath = path.join(SH, "a4_stampa_A3.pdf");
  await vp.pdf({ path: pdfPath, width: "420mm", height: "297mm", margin: { top: "8mm", bottom: "8mm", left: "8mm", right: "8mm" }, printBackground: true });
  const info = cp.execFileSync("pdfinfo", [pdfPath]).toString();
  ok(/Pages:\s+1\b/.test(info) && /119[01](\.\d+)? x 84[12]/.test(info), `Stampa: PDF A3 orizzontale di una pagina (${(/Page size:\s+([^\n]+)/.exec(info) || [])[1]})`);
  cp.execFileSync("pdftoppm", ["-png", "-r", "50", "-singlefile", pdfPath, path.join(SH, "a4_stampa_A3")]);
  await vp.emulateMedia({ media: "screen" });
  // il progetto vede password, aperture, download, commento sull'oggetto e documenti vecchi
  const ap = await ctx.newPage(); ap.on("pageerror", (e) => errors.push("app: " + e.message)); ap.on("dialog", (d) => d.accept());
  await ap.goto(URL); await ap.evaluate((t) => localStorage.setItem("argus-total-token", t), tok);
  await ap.goto(URL); await ap.waitForTimeout(3000);
  await ap.locator(`select:has(option:text-is("Cliente link ${RUN}"))`).selectOption({ label: `Cliente link ${RUN}` }); await ap.waitForTimeout(1000);
  await ap.locator(`select:has(option:text-is("Progetto link ${RUN}"))`).selectOption({ label: `Progetto link ${RUN}` }); await ap.waitForTimeout(4000);
  await ap.locator('[title="Esporta"], button:has-text("Esporta")').first().click(); await ap.waitForTimeout(1200);
  const row = ap.locator(`[data-share-row="${sv.token}"]`);
  const rt = await row.innerText();
  console.log("  riga link: " + rt.replace(/\s+/g, " "));
  ok(/🔒/.test(rt) && /👁 1/.test(rt) && /⬇ 1/.test(rt), "Elenco link: lucchetto, 1 apertura e 1 download");
  ok(/cambiato dopo i documenti allegati \(Rev 01\)/.test(rt), "Elenco link: avviso documenti non aggiornati");
  await row.locator("[data-share-cfg]").click(); await ap.waitForTimeout(1200);
  const ev = await row.locator("[data-share-events]").innerText().catch(() => "");
  ok(/Aperto il link/.test(ev) && /Tavole di progetto/.test(ev), `Dettaglio: ${ev.replace(/\s+/g, " ").slice(0, 120)}`);
  await row.locator("[data-share-replang]").selectOption("fr"); await ap.waitForTimeout(1200);
  ok((await call(`/share/${sv.token}`, null, null, "GET").catch(() => null)) === null, "Link con password: dati non leggibili senza chiave");
  ok(((await call(`/projects/${p.id}/shares`, null, tok, "GET")).find((x) => x.token === sv.token) || {}).report_lang === "fr", "Lingua proposta al cliente impostata dal progetto: francese");
  await row.locator("[data-share-exp]").fill("2030-06-30"); await ap.waitForTimeout(1200);
  const sh2 = (await call(`/projects/${p.id}/shares`, null, tok, "GET")).find((x) => x.token === sv.token);
  ok(/^2030-06-30/.test(sh2.expires_at ?? ""), `Scadenza salvata: ${sh2.expires_at}`);
  const cm = await ap.locator("[data-comment-ref]").first().innerText().catch(() => "");
  ok(/Pivot · P\d/.test(cm), `Commenti del progetto: commento sull'oggetto «${cm}»`);
  await ap.screenshot({ path: path.join(SH, "a5_app_link.png") });
  await row.locator("[data-share-regen]").click();
  await ap.waitForFunction((tk) => !document.querySelector(`[data-share-row="${tk}"] [data-share-stale]`), sv.token, { timeout: 120000 });
  const sh3 = (await call(`/projects/${p.id}/shares`, null, tok, "GET")).find((x) => x.token === sv.token);
  ok(sh3.docs_sig && sh3.docs_sig !== "vecchia" && /Rev \d+/.test(sh3.docs_rev ?? ""), `Rigenerati: firma aggiornata, ${sh3.docs_rev}`);
  // scadenza passata → il cliente vede «link scaduto»
  await call(`/shares/${sv.token}`, { expires_at: "2020-01-01T00:00:00Z" }, tok, "PATCH");
  const xp = await ctx.newPage(); await xp.goto(`${URL}/view/${sv.token}`); await xp.waitForTimeout(2500);
  ok(/scaduto/.test(await xp.locator("body").innerText()), "Link scaduto: messaggio al cliente");
  ok(errors.length === 0, `Nessun errore JavaScript${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
} catch (e) { console.log("✗ ERRORE", e.message); fail++; }
await browser.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
