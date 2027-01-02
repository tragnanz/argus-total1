// Altezza dei pulsanti in tutte le pagine: ogni pulsante con sfondo o bordo deve avere l'altezza comune (36 px, prima della scala dell'interfaccia).
// Uso: ARGUS_URL=… ARGUS_API=… node tests/e2e/buttons-check.mjs   (LIST=1 elenca tutto)
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import path from "node:path";
import { pick } from "./pick.mjs";
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = (process.env.ARGUS_API || "http://localhost:8000") + "/api", SH = process.env.SHOTS || "/tmp";
const call = async (p, body, tok, method = "POST") => { const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.json(); };
const cred = { email: process.env.ARGUS_EMAIL || "buttons@argus.test", password: process.env.ARGUS_PASSWORD || "Password123!" };
const tok = (await call("/auth/login", cred).catch(() => call("/auth/register", { ...cred, organization_name: "Btn" }))).access_token;
const RUN = String(Date.now() % 100000), lng = 29.385, lat = -13.615, kx = 111320 * Math.cos(lat * Math.PI / 180), box = (x, y, d) => [[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]];
const c = await call("/clients", { name: `Btn ${RUN}` }, tok), p = await call("/projects", { name: `Pulsanti ${RUN}`, client_id: c.id }, tok);
const a = await call("/areas", { project_id: p.id, name: "Nord", geojson: { type: "Polygon", coordinates: [box(29.38, -13.62, 0.01)] }, area_ha: 119 }, tok);
const piv = (dx) => ({ type: "Feature", properties: { kind: "pivot", connection: "pipe", center: [lng + dx / kx, lat], r: 250, field: a.id }, geometry: { type: "Polygon", coordinates: [Array.from({ length: 49 }, (_, i) => [lng + (dx + 250 * Math.cos(i * Math.PI / 24)) / kx, lat + 250 * Math.sin(i * Math.PI / 24) / 110540])] } });
await call("/layers", { project_id: p.id, kind: "pivots", name: "P", data: { geojson: { type: "FeatureCollection", features: [piv(-255), piv(255), { type: "Feature", properties: { kind: "pipe", field: a.id }, geometry: { type: "LineString", coordinates: [[29.38, lat], [lng + 255 / kx, lat]] } }] }, meta: { radius_m: 250 } } }, tok);
await call(`/projects/${p.id}`, { settings: { terra: { prep: { start: "inc", veg: "alb", lev: 2 }, mounds: [[lng - 200 / kx, lat, 16, 1]] }, map_notes: [{ id: 1, lat, lng, kind: "note", text: "x" }] } }, tok, "PATCH");
const b = await chromium.launch(), pg = await (await b.newContext({ viewport: { width: 1700, height: 1000 } })).newPage(); pg.on("dialog", (d) => d.accept());
const w = (n) => pg.waitForTimeout(n);
await pg.goto(URL); await w(1500); await pg.evaluate((t) => localStorage.setItem("argus-total-token", t), tok); await pg.goto(URL); await w(3500); await pick(pg, `Btn ${RUN}`); await w(1000); await pick(pg, `Pulsanti ${RUN}`); await w(5000);
const measure = () => pg.evaluate(() => {
  const out = [];
  for (const e of document.querySelectorAll("button, [role=button], .seg, select.field-input, label.btn-ghost, label.btn-primary, a.btn-ghost, a.btn-primary")) {
    if (String(e.className).includes("w-[68px]") || e.closest(".leaflet-container, [data-quick-step]") || !e.offsetParent || !e.offsetHeight) continue;
    const s = getComputedStyle(e), t = (e.innerText || e.title || "").trim().replace(/\s+/g, " ").slice(0, 46), seg = e.classList.contains("seg");
    if (!seg && e.closest(".seg")) continue;
    const bg = s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "transparent", bd = parseFloat(s.borderTopWidth) > 0;
    out.push({ h: e.offsetHeight, w: e.offsetWidth, t, box: bg || bd, tag: seg ? "seg" : e.tagName.toLowerCase(), cls: String(e.className).slice(0, 150), ic: !(e.innerText || "").trim() || (e.innerText || "").trim().length < 3 });
  }
  return out;
});
const tabs = await pg.evaluate(() => [...document.querySelectorAll('button[class*="w-[68px]"]')].map((x) => x.title));
const seen = new Map(); let bad = 0;
const take = async (name) => { for (const r of await measure()) { const k = `${r.h}|${r.tag}|${r.t}|${r.cls}`; if (!seen.has(k)) seen.set(k, { ...r, page: name }); } };
await take("base");
for (const t of tabs) {
  await pg.locator(`button[title="${t}"]`).first().click({ timeout: 4000 }).catch(() => {}); await w(600);
  for (const d of await pg.locator("details:not([open]) > summary").all()) await d.click({ timeout: 800 }).catch(() => {});
  await take(t);
  // ogni scheda interna della pagina
  const n = await pg.locator("aside .seg > .seg-item:visible, section:not([hidden]) .seg > .seg-item:visible").count();
  if (/Impianti|Infrastrutture|Campi|Tubazioni|Analisi|Dighe/.test(t)) for (let i = 0; i < Math.min(n, 12); i++) { await pg.locator("section:not([hidden]) .seg > .seg-item:visible").nth(i).click({ timeout: 700 }).catch(() => {}); await w(150); await take(`${t} (${i + 1})`); }
  await pg.screenshot({ path: path.join(SH, `btn_${t.replace(/\W+/g, "_")}.png`) });
}
const all = [...seen.values()], boxed = all.filter((r) => r.box && !r.ic);
const H = {}; boxed.forEach((r) => { H[`${r.tag} ${r.h}`] = (H[`${r.tag} ${r.h}`] ?? 0) + 1; }); console.log(tabs.length, "pagine ·", boxed.length, "pulsanti diversi ·", JSON.stringify(H));
// 36 px i pulsanti, 26 px le etichette tonde, 50 px «Esci» nella barra in alto (alto come gli altri gruppi)
const want = (r) => (/nabu-bar/.test(r.cls) ? 50 : /chip-h/.test(r.cls) ? 26 : 36);
for (const r of (process.env.LIST ? boxed : boxed.filter((r) => r.h !== want(r))).sort((x, y) => x.h - y.h)) { if (r.h !== want(r)) bad++; console.log(`${r.h}\t${r.tag}\t${r.page}\t${r.t}\t${r.cls}`); }
console.log(bad ? `${bad} pulsanti fuori misura` : "Tutto ok");
await b.close(); process.exit(bad ? 1 : 0);
