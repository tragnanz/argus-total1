// Notifiche: interruttore in Argus Campo e nel programma principale, avviso mostrato dal service worker, apertura del progetto.
// Il servizio di notifica del browser è simulato (iscrizione finta, messaggio consegnato via DevTools).
// Uso: ARGUS_URL=… ARGUS_API=… ARGUS_EMAIL=… SHOTS=… node tests/e2e/push-check.mjs
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import path from "node:path";
const URL = process.env.ARGUS_URL || "http://localhost:3124", API = (process.env.ARGUS_API || "http://localhost:8000") + "/api", SH = process.env.SHOTS || "/tmp";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
async function call(p, body, tok, method = "POST") {
  const r = await fetch(API + p, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.status === 204 ? null : r.json();
}
const EMAIL = process.env.ARGUS_EMAIL || "quick-check@argus.test";
const tok = (await call("/auth/login", { email: EMAIL, password: "Password123!" })).access_token;
const RUN = String(Date.now() % 100000), PN = `Push ${RUN}`, cl = await call("/clients", { name: `Push cli ${RUN}` }, tok), p = await call("/projects", { name: PN, client_id: cl.id }, tok);
await call("/areas", { project_id: p.id, name: "Nord", geojson: { type: "Polygon", coordinates: [[[15.55, 41.46], [15.551, 41.46], [15.551, 41.461], [15.55, 41.46]]] }, area_ha: 1 }, tok);
const browser = await chromium.launch({ channel: "chromium" });   // il browser ridotto non ha le notifiche
const ctx = await browser.newContext({ viewport: { width: 1500, height: 900 }, permissions: ["notifications"], serviceWorkers: "allow" });
await ctx.addInitScript(() => {
  let sub = null; const mk = (s) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${s}-${Math.random().toString(36).slice(2)}`, unsubscribe: async () => { sub = null; return true; }, toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) } }; } });
  if (typeof PushManager === "undefined") return;
  PushManager.prototype.subscribe = async function (o) { if (!o.userVisibleOnly || o.applicationServerKey.length !== 65) throw new Error("chiave"); sub = mk("x"); return sub; };
  PushManager.prototype.getSubscription = async () => sub;
});
const errors = [], bodies = [];
ctx.on("request", (r) => { if (/\/api\/push\//.test(r.url()) && r.method() === "POST") bodies.push([r.url().split("/").pop(), r.postDataJSON()]); });
// consegna un messaggio push al service worker con quell'ambito
async function deliver(pg, scope, data) {
  const s = await ctx.newCDPSession(pg); let id = null;
  s.on("ServiceWorker.workerRegistrationUpdated", (e) => { for (const r of e.registrations) if (r.scopeURL.endsWith(scope)) id = r.registrationId; });
  await s.send("ServiceWorker.enable"); for (let i = 0; i < 30 && !id; i++) await pg.waitForTimeout(100);
  await s.send("ServiceWorker.deliverPushMessage", { origin: URL, registrationId: id, data: JSON.stringify(data) }); await pg.waitForTimeout(1200);
  return pg.evaluate(async (sc) => (await (await navigator.serviceWorker.getRegistration(sc)).getNotifications()).map((n) => [n.title, n.body, n.data?.url]), scope);
}
try {
  const pg = await ctx.newPage(); pg.on("pageerror", (e) => errors.push(e.message)); pg.on("dialog", (d) => d.accept());
  await pg.setViewportSize({ width: 390, height: 844 });
  await pg.goto(`${URL}/campo`); await pg.evaluate((t) => localStorage.setItem("argus-total-token", t), tok); await pg.goto(`${URL}/campo`); await pg.waitForTimeout(2500);
  await pg.locator("[data-import-total]").click(); await pg.locator(`[data-download="${p.id}"]`).click(); await pg.locator(`[data-remote-project="${p.id}"] [data-have]`).waitFor({ timeout: 120000 }); await pg.waitForFunction(() => !document.querySelector("[data-progress]"), null, { timeout: 180000 }); await pg.keyboard.press("Escape"); await pg.locator(`[data-local-project="${p.id}"]`).waitFor({ timeout: 60000 }); await pg.waitForFunction(() => !document.querySelector("[data-progress]"), null, { timeout: 120000 });
  ok(await pg.locator('[data-push="off"]').count() === 1, "Campo: notifiche spente, con interruttore");
  await pg.locator("[data-push-switch]").click(); await pg.locator('[data-push="on"]').waitFor({ timeout: 8000 });
  const b = bodies.filter((x) => x[0] === "subscribe").at(-1)?.[1];
  ok(b?.scope === "campo" && b.projects.includes(p.id) && /\{by\}/.test(b.texts.changed) && b.texts.fields === "campi", `Campo: iscritto con i progetti scaricati ${JSON.stringify(b?.projects)}`);
  await pg.screenshot({ path: path.join(SH, "push_campo.png") });
  const n1 = await deliver(pg, "/campo", { title: PN, body: "Progetto aggiornato da Andrea: campi, pivot", url: `/campo?p=${p.id}`, tag: "changed-1" });
  ok(n1.length === 1 && n1[0][0] === PN && n1[0][2] === `/campo?p=${p.id}`, `Campo: avviso mostrato · ${n1[0]?.[1]}`);
  await pg.goto(`${URL}/campo?p=${p.id}`); await pg.waitForTimeout(3000);
  ok(!(await pg.locator("[data-local-project]").count()) && new globalThis.URL(pg.url()).search === "", "Campo: dalla notifica si apre il progetto");
  // programma principale
  await pg.setViewportSize({ width: 1500, height: 900 }); await pg.goto(`${URL}/?project=${p.id}`); await pg.waitForTimeout(5000);
  ok((await pg.locator("[data-project-title]").innerText()).includes(PN), "Ufficio: dalla notifica si apre il progetto giusto");
  await pg.locator('button[title="Avvisi"]').click(); await pg.locator('[data-push="off"] [data-push-switch]').click(); await pg.locator('[data-push="on"]').waitFor({ timeout: 8000 });
  ok(bodies.filter((x) => x[0] === "subscribe").at(-1)?.[1].scope === "office", "Ufficio: iscritto dalla campanella"); await pg.screenshot({ path: path.join(SH, "push_ufficio.png") });
  ok(await pg.evaluate(() => navigator.serviceWorker.controller === null), "Le pagine del programma non passano dal service worker");
  const n2 = await deliver(pg, "/push/", { title: PN, body: "Nuovi rilievi da Luca: 3 punti sulla mappa", url: `/?project=${p.id}`, tag: "field-1" });
  ok(n2.length === 1 && /3 punti/.test(n2[0][1]), `Ufficio: avviso mostrato · ${n2[0]?.[1]}`); ok(await pg.locator(`text=Nuovi rilievi da Luca`).count() > 0, "e anche dentro Argus aperto");
  await pg.locator("[data-push-switch]").click(); await pg.locator('[data-push="off"]').waitFor({ timeout: 8000 }); ok(bodies.at(-1)[0] === "unsubscribe", "Spento: iscrizione tolta dal server");
  ok(!errors.length, `Nessun errore in pagina ${errors.slice(0, 2).join(" | ")}`);
} catch (e) { ok(false, e.message); } finally {
  await browser.close(); await call(`/projects/${p.id}`, null, tok, "DELETE").catch(() => {}); await call(`/clients/${cl.id}`, null, tok, "DELETE").catch(() => {});
}
console.log(fail ? `✗ ${fail} controlli falliti` : "Tutto ok"); process.exit(fail ? 1 : 0);
