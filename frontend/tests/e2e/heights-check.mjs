// Altezze uguali in tutte le app di Argus (misure prima della scala): 36 px pulsanti, gruppi e campi, 26 le etichette tonde, 50 i gruppi della testata.
// Passa da Smart, Origin, schermata iniziale, Clienti e accesso; Total ha anche buttons-check.mjs, pagina per pagina. Avvio come sso-check.mjs (basi dati vuote). LIST=1 elenca tutto, ONLY=smart una sola app.
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = process.env.ARGUS_API || "http://localhost:8000", SW = process.env.SMART_WEB || "http://localhost:3125", SA = process.env.SMART_API || "http://localhost:8001", SH = process.env.SHOTS || "/tmp", ONLY = process.env.ONLY;
const post = (u, b) => fetch(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }), PW = "Password123!", own = "capo@argus-prova.it";
await post(`${API}/api/auth/register`, { email: own, password: PW, organization_name: "Nabu", full_name: "Capo Nabu" }); await post(`${SA}/auth/register`, { email: own, password: "AltraPass99", organization_name: "Nabu" });
const b = await chromium.launch(), pg = await (await b.newContext({ viewport: { width: 1600, height: 1000 } })).newPage(); pg.setDefaultTimeout(8000); pg.on("dialog", (d) => d.accept());
const w = (n) => pg.waitForTimeout(n), seen = new Map(), miss = [], shot = (n) => pg.screenshot({ path: `${SH}/h-${n}.png` });
const MIS = () => {
  const out = [];
  for (const e of document.querySelectorAll("button, [role=button], a[class*=btn], a[class*=rounded], label[class*=btn], .seg, .num, select, textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=hidden])")) {
    if (e.closest(".leaflet-container, [data-rail], #menu, [role=menu], .menuv") || !e.offsetHeight || getComputedStyle(e).visibility === "hidden" || e.tagName === "TEXTAREA") continue;
    const s = getComputedStyle(e), seg = e.classList.contains("seg"), field = /^(INPUT|SELECT)$/.test(e.tagName) || e.classList.contains("num"), txt = (e.innerText || "").trim(); if (!seg && e.closest(".seg") || e.parentElement?.closest(".num") || String(e.className).includes("w-[68px]")) continue;
    const box = field || seg || !/rgba\(.*, 0\)|transparent/.test(s.backgroundColor) || parseFloat(s.borderTopWidth) > 0;
    const lines = [...e.querySelectorAll("*")].filter((x) => /block|flex|grid/.test(getComputedStyle(x).display) && (x.innerText || "").trim()).length;   // righe di elenco e schede: più testi impilati
    if (!box || (!field && lines > 1) || e.hasAttribute("data-row") || (field && e.closest("form.nabu-cluster, .cerca"))) continue;
    out.push({ h: e.offsetHeight, tag: seg ? "gruppo" : field ? "campo" : "pulsante", t: (txt || e.title || e.getAttribute("aria-label") || e.placeholder || e.value || "").replace(/\s+/g, " ").slice(0, 44), cls: String(e.className).slice(0, 130), icon: !field && !seg && txt.length < 2, bar: !!e.closest(".nabu-bar, .nabu-cluster, #cima"), chip: /chip-h|\bmini\b/.test(e.className) || "piu" in e.dataset, round: parseFloat(s.borderTopLeftRadius) >= 12 && e.offsetHeight < 34 });
  }
  return out;
};
const take = async (app, name, root = pg) => { const r = await (root === pg ? pg.evaluate(MIS) : root.locator("body").evaluate(MIS)); for (const x of r) { const k = [app, x.h, x.tag, x.t, x.cls].join("|"); if (!seen.has(k)) seen.set(k, { ...x, app, page: name }); } };
const go = async (app, name, f, root) => { try { await f(); await w(700); } catch (e) { miss.push(`${app} · ${name}: ${String(e.message).split("\n")[0]}`); } await take(app, name, root); await shot(`${app}-${name}`); };
await pg.goto(`${URL}/login`); await pg.locator("input[type=email]").waitFor(); await w(600); await take("accesso", "login"); await shot("login");
await pg.goto(`${URL}/inizio`); await pg.locator("input[type=email]").waitFor(); await w(600); await pg.locator("input[type=email]").fill(own); await pg.locator("input[type=password]").fill(PW); await pg.keyboard.press("Enter"); await pg.locator('[data-hub-app="smart"]').waitFor({ timeout: 30000 }); await w(800);
await take("inizio", "home"); await shot("inizio"); await go("inizio", "clienti", async () => { await pg.goto(`${URL}/clienti`); await w(1800); });
if (!ONLY || ONLY === "origin") {
  await pg.goto(`${URL}/total?origin=1`); const o = pg.frameLocator("[data-origin-page] iframe"); await o.locator("#cima .logo").waitFor({ timeout: 30000 }); await w(2500);
  await go("origin", "criteri", async () => { for (let i = 0; i < 12; i++) { const d = o.locator("#criteri details:not([open]) > summary, #criteri [aria-expanded=false]").first(); if (!(await d.count())) break; await d.click({ timeout: 1500 }); await w(120); } }, o);
  await go("origin", "archivio", async () => { await o.locator("#cima [data-a=archivio]").click(); }, o); await go("origin", "livelli", async () => { await o.locator("#cima [data-a=livelli]").click(); }, o); await pg.keyboard.press("Escape");
  await go("origin", "importa", async () => { await o.locator("#criteri [data-a=importa]").click(); await pg.locator("[data-origin-import]").waitFor(); }); await pg.keyboard.press("Escape");
  await go("origin", "assistente", async () => { await o.locator("#aiuti [data-a=assist]").click(); }, o); await pg.keyboard.press("Escape");
  await go("origin", "risultati", async () => { await pg.evaluate(() => sessionStorage.setItem("argus-origin-zona", JSON.stringify({ west: 2.55, south: 11.15, east: 2.85, north: 11.4 }))); await pg.goto(`${URL}/total?origin=1`); await o.locator("#cima .logo").waitFor(); await w(2500); await o.locator("[data-a=trova]").click(); await o.locator("#risultati", { hasText: "lotti trovati" }).waitFor({ timeout: 150000 }); await w(2000); }, o);
  await go("origin", "lotto", async () => { await o.locator(".lista button").first().click(); await w(5000); }, o); await go("origin", "clima", async () => { await o.locator("[data-tab=clima]").click(); await w(4000); }, o); await go("origin", "salva", async () => { await o.locator("#cima [data-a=archivio]").click(); }, o);
}
if (!ONLY || ONLY === "smart") {
  await pg.goto(`${URL}/inizio`); await pg.locator('[data-hub-app="smart"]').click(); await pg.waitForURL((u) => u.origin === SW && u.pathname === "/", { timeout: 40000 }); await pg.locator("[data-main-bar]").waitFor(); await w(2000);
  const item = async (m, k) => { await pg.click(`[data-menu=${m}]`); await pg.click(`[data-item=${k}]`); await w(900); }, S = (n, f) => go("smart", n, f);
  await take("smart", "cliente"); await S("apri", () => item("file", "open")); await pg.keyboard.press("Escape");
  await S("nuovo", () => item("file", "new")); await pg.fill("[data-file-name]", "Alfa"); await pg.fill("[data-file-cname]", "Cliente Alfa"); await pg.click("[data-file-ok]"); await w(1500); await S("campi", async () => {});
  await S("gruppo", async () => { await pg.getByText(/Gruppo di/).first().click(); await w(800); }); await S("gruppo-chiuso", async () => { await pg.getByRole("button", { name: "Annulla", exact: true }).last().click({ timeout: 2500 }); });
  await pg.locator("input[type=file]").first().setInputFiles({ name: "campo.geojson", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", properties: { name: "C1" }, geometry: { type: "Polygon", coordinates: [[[7.6, 44.6], [7.605, 44.6], [7.605, 44.604], [7.6, 44.604], [7.6, 44.6]]] } }] })) }); await w(3000);
  await S("bozza", async () => {}); await S("info", async () => { await pg.getByText("Avanti: info →").click(); }); await S("analisi", async () => { await pg.getByText("Salva campo →").click(); await w(2000); });
  await S("analizzata", async () => { await pg.getByText("Questo campo").first().click(); await w(25000); });
  for (const n of ["2 Grafici", "3 Sintesi", "4 Anomalie", "5 Pdf", "1 Mappa"]) await S(n.replace(" ", "-"), async () => { await pg.locator("button", { hasText: new RegExp("^\\s*(\\S+\\s*)?" + n.replace(" ", "\\s*"), "i") }).last().click({ timeout: 3000 }); await w(900); for (const d of await pg.locator("details:not([open]) > summary:visible").all()) await d.click({ timeout: 600 }).catch(() => {}); for (let i = 0; i < 20; i++) { const d = pg.locator("button:visible:has(span:text-is('▼'))").first(); if (!(await d.count())) break; await d.click({ timeout: 800 }).catch(() => {}); await w(80); } });
  for (const k of ["water", "sat", "dren"]) { await S(k, () => item("tools", k)); if (k === "water") await S("water-calcolo", async () => { await pg.getByText("Calcola fabbisogno").click(); await w(6000); }); await item("tools", k).catch(() => {}); }
  await S("bench", () => item("tools", "bench")); await pg.keyboard.press("Escape"); await pg.reload(); await w(3000);
  for (const k of ["jobs", "dash"]) { await S(k, () => item("tools", k)); await pg.reload(); await w(2500); }
  await S("archivio", () => item("archive", "archive")); await pg.reload(); await w(2500); await S("impostazioni", async () => { await pg.click("[data-user]"); await pg.click("[data-user-settings]"); await w(1200); }); await pg.reload(); await w(2500);
  await S("avvisi", async () => { await pg.click("[data-bell]"); }); await pg.reload(); await w(2500); await S("veloce", async () => { await pg.getByText("Analisi veloce").click(); await w(900); });
}
const want = (r) => (r.bar ? (r.h === 50 ? 50 : 36) : r.chip || (r.round && !r.icon) ? 26 : 36), all = [...seen.values()], out = all.filter((r) => r.h !== want(r) && !(r.icon && !r.bar)), H = {};
all.forEach((r) => { if (!r.icon) { const k = `${r.app} ${r.tag} ${r.h}`; H[k] = (H[k] || 0) + 1; } }); console.log(all.length, "elementi diversi ·", JSON.stringify(H));
for (const r of (process.env.LIST ? all : out).sort((x, y) => x.app.localeCompare(y.app) || x.h - y.h)) console.log(`${r.h}→${want(r)}\t${r.app}·${r.page}\t${r.tag}\t${r.t}\t${r.cls}`);
if (miss.length) console.log("\nNon aperte:\n" + miss.join("\n")); console.log(out.length ? `\n${out.length} fuori misura` : "\nTutto ok"); await b.close(); process.exit(out.length ? 1 : 0);
