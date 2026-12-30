// Argus Campo: l'accesso avviene dentro l'app (/campo), anche con la sessione scaduta: niente uscita verso il programma completo.
import { createRequire } from "node:module";
const { chromium, devices } = createRequire(import.meta.url)("playwright");
const URL = process.env.ARGUS_URL || "http://localhost:3124";
const API = (process.env.ARGUS_API || "http://localhost:8000") + "/api";
let fail = 0; const ok = (c, m) => { console.log(`${c ? "✓" : "✗"} ${m}`); if (!c) fail++; };
const EMAIL = process.env.ARGUS_EMAIL || "campo-login@argus.test", PASS = "Password123!";
await fetch(API + "/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PASS }) }).then(async (r) => r.ok ? r : fetch(API + "/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PASS, organization_name: "Campo" }) }));
const b = await chromium.launch();
try {
  for (const [lab, tok] of [["senza accesso", null], ["sessione scaduta", "scaduto.xxx.yyy"]]) {
    const ctx = await b.newContext({ ...devices["Galaxy S9+"] }); const p = await ctx.newPage();
    await p.goto(URL + "/campo"); if (tok) { await p.evaluate((t) => localStorage.setItem("argus-total-token", t), tok); await p.goto(URL + "/campo"); }
    await p.waitForTimeout(3000);
    ok(new globalThis.URL(p.url()).pathname === "/campo" && await p.locator("[data-campo-login]").first().isVisible(), `${lab}: resta in /campo con il modulo di accesso`);
    const f = p.locator("[data-campo-login]").first();
    await f.locator('input[type="email"]').fill(EMAIL); await f.locator('input[type="password"]').fill(PASS); await f.locator('button[type="submit"]').click();
    await p.waitForTimeout(4000);
    ok(new globalThis.URL(p.url()).pathname === "/campo" && !(await p.locator("[data-campo-login]").count()), `${lab}: dopo l'accesso è ancora Argus Campo`);
    await ctx.close();
  }
} catch (e) { console.log("✗ ERRORE", e.message); fail++; }
await b.close();
console.log(fail ? `${fail} controlli falliti` : "Tutto ok");
process.exit(fail ? 1 : 0);
