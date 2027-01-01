/* Argus Total · app da campo — service worker (ambito /campo).
 *
 * - L'app (pagina /campo e i suoi file) resta nel telefono: si apre anche senza rete.
 * - Le piastrelle della mappa scaricate per un progetto restano nella cache «argus-tiles».
 * - I rilievi in coda (IndexedDB «argus-field») si inviano al server: su richiesta della pagina e,
 *   dove il telefono lo permette (Android/Chrome), da soli al ritorno della rete (Background Sync).
 */
importScripts("/push-common.js");
const SHELL = "argus-campo-shell-v1";
const TILES = "argus-tiles";
const TILE_HOSTS = ["server.arcgisonline.com", "tile.openstreetmap.org", "tile.opentopomap.org"];
const FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(["/campo", "/campo.webmanifest", "/campo-192.png", "/argusmark.png"]).catch(() => {})));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith("argus-campo-shell") && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

const isTile = (u) => TILE_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith("." + h)) && /\/tile\/|\/\d+\/\d+\/\d+\.png$/.test(u.pathname);

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (isTile(u)) { e.respondWith(cacheFirst(TILES, req, true)); return; }
  if (FONT_HOSTS.includes(u.hostname)) { e.respondWith(cacheFirst(SHELL, req, false)); return; }
  if (u.origin !== self.location.origin) return;              // API e altri servizi: li gestisce la pagina
  if (req.mode === "navigate") { e.respondWith(page(req)); return; }
  if (u.pathname.startsWith("/_next/static/") || /^\/(campo[-.]|argusmark|favicon)/.test(u.pathname)) {
    e.respondWith(cacheFirst(SHELL, req, false));
  }
});

async function cacheFirst(name, req, tile) {
  const c = await caches.open(name);
  const hit = await c.match(req, { ignoreVary: true });
  if (hit) return hit;
  try {
    const r = await fetch(tile ? new Request(req.url, { mode: "cors", credentials: "omit" }) : req);
    if (r.ok) c.put(req.url, r.clone()).catch(() => {});
    return r;
  } catch (err) {
    if (tile) return new Response("", { status: 504 });
    throw err;
  }
}

// Pagina: dalla rete se c'è (al massimo 5 s), altrimenti quella salvata.
async function page(req) {
  const c = await caches.open(SHELL);
  try {
    const r = await Promise.race([fetch(req), new Promise((_, rej) => setTimeout(() => rej(new Error("lenta")), 5000))]);
    if (r.ok) c.put("/campo", r.clone()).catch(() => {});
    return r;
  } catch {
    return (await c.match("/campo")) || new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}

self.addEventListener("message", (e) => {
  const d = e.data || {};
  if (d.type === "cache-urls" && Array.isArray(d.urls)) e.waitUntil(cacheShell(d.urls));
  if (d.type === "sync") e.waitUntil(syncAll());
});

// File dell'app già caricati dalla pagina prima che il service worker la controllasse: si salvano.
async function cacheShell(urls) {
  const c = await caches.open(SHELL);
  const want = new Set(urls.filter((x) => typeof x === "string" && x.startsWith(self.location.origin + "/_next/static/")));
  for (const u of want) if (!(await c.match(u))) { try { const r = await fetch(u); if (r.ok) await c.put(u, r); } catch { /* */ } }
}

self.addEventListener("sync", (e) => { if (e.tag === "argus-field") e.waitUntil(syncAll()); });

// ---------------------------------------------------------------- IndexedDB (stesso schema di src/lib/fieldstore.ts)
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("argus-field", 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta", { keyPath: "k" });
      if (!d.objectStoreNames.contains("projects")) d.createObjectStore("projects", { keyPath: "id" });
      if (!d.objectStoreNames.contains("outbox")) d.createObjectStore("outbox", { keyPath: "uid" }).createIndex("pid", "pid");
      if (!d.objectStoreNames.contains("photos")) d.createObjectStore("photos", { keyPath: "uid" }).createIndex("pid", "pid");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const tx = (d, store, mode, fn) => new Promise((res, rej) => {
  const t = d.transaction(store, mode), s = t.objectStore(store);
  const out = fn(s);
  t.oncomplete = () => res(out && "result" in out ? out.result : out);
  t.onerror = () => rej(t.error);
});
const all = (d, store) => tx(d, store, "readonly", (s) => s.getAll());
const get = (d, store, k) => tx(d, store, "readonly", (s) => s.get(k));
const put = (d, store, v) => tx(d, store, "readwrite", (s) => s.put(v));

let running = null, again = false;
function syncAll() {
  if (running) { again = true; return running; }              // chiesto durante un invio: si ripassa alla fine
  running = (async () => { do { again = false; await doSync(); } while (again); })().finally(() => { running = null; });
  return running;
}

// Progetti creati in campo (id negativo): prima si creano in Argus, poi i loro rilievi prendono l'id vero.
// Il codice uid fa sì che un invio ripetuto restituisca lo stesso progetto.
async function promote(d, p, auth, H) {
  const r = await fetch(`${auth.api}/api/field/projects`, { method: "POST", headers: { ...H, "Content-Type": "application/json" },
    body: JSON.stringify({ uid: p.draft.uid, name: p.name, client_id: p.draft.client_id ?? null, client_name: p.draft.client_name || null }) });
  if (r.status === 401) throw new Error("auth");
  if (!r.ok) throw new Error(`progetto ${r.status}`);
  const js = await r.json();
  await new Promise((res, rej) => {
    const t = d.transaction(["projects", "outbox", "photos", "meta"], "readwrite"), ps = t.objectStore("projects");
    const q = ps.get(p.id);
    q.onsuccess = () => {
      const cur = { ...(q.result || p) }; delete cur.draft;
      ps.delete(p.id); ps.put({ ...cur, id: js.id, name: js.name, client: js.client || cur.client, was: p.id });
      t.objectStore("meta").put({ k: `moved:${p.id}`, to: js.id });
      for (const s of ["outbox", "photos"]) t.objectStore(s).index("pid").openCursor(IDBKeyRange.only(p.id)).onsuccess = (e) => { const c = e.target.result; if (c) { c.update({ ...c.value, pid: js.id }); c.continue(); } };
    };
    t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}

async function notify(msg) {
  for (const c of await self.clients.matchAll({ includeUncontrolled: true })) c.postMessage(msg);
}

async function doSync() {
  const d = await db();
  const auth = await get(d, "meta", "auth");
  const drafts = (await all(d, "projects")).filter((p) => p.id < 0 && p.draft);
  let pend = (await all(d, "outbox")).filter((r) => r.state !== "sent");
  if (!pend.length && !drafts.length) { await notify({ type: "synced", sent: 0, pending: 0 }); return; }
  if (!auth || !auth.token || !auth.api) { await notify({ type: "synced", sent: 0, pending: pend.length, error: "auth" }); return; }
  const H = { Authorization: `Bearer ${auth.token}` };
  let sent = 0, error = null, created = 0;
  for (const p of drafts) {
    try { await promote(d, p, auth, H); created++; } catch (err) { error = String(err && err.message || err); if (error === "auth") break; }
  }
  // rilievi salvati con il vecchio id mentre il progetto veniva creato
  for (const r of pend.filter((x) => x.pid < 0)) {
    const m = await get(d, "meta", `moved:${r.pid}`), cur = m && await get(d, "outbox", r.uid);
    if (cur && cur.pid < 0) await put(d, "outbox", { ...cur, pid: m.to });
  }
  if (error === "auth") { await notify({ type: "synced", sent, created, pending: pend.length, error }); return; }
  pend = (await all(d, "outbox")).filter((r) => r.state !== "sent" && r.pid > 0).sort((a, b) => (b.kind === "zone") - (a.kind === "zone") || String(a.created).localeCompare(String(b.created)));
  const byP = new Map();
  for (const r of pend) { if (!byP.has(r.pid)) byP.set(r.pid, []); byP.get(r.pid).push(r); }
  for (const [pid, recs] of byP) {
    try {
      // 1) foto non ancora inviate
      const need = new Set(recs.flatMap((r) => r.photos || []));
      for (const uid of need) {
        const ph = await get(d, "photos", uid);
        if (!ph || ph.sent) continue;
        const r = await fetch(`${auth.api}/api/projects/${pid}/field/photos/${uid}`, { method: "PUT", headers: { ...H, "Content-Type": ph.mime || "image/jpeg" }, body: ph.blob });
        if (r.status === 401) throw new Error("auth");
        if (!r.ok) throw new Error(`foto ${r.status}`);
        await put(d, "photos", { ...ph, sent: true });
      }
      // 2) rilievi (a blocchi)
      for (let i = 0; i < recs.length; i += 50) {
        const part = recs.slice(i, i + 50);
        const r = await fetch(`${auth.api}/api/projects/${pid}/field/records`, {
          method: "POST", headers: { ...H, "Content-Type": "application/json" },
          body: JSON.stringify({ records: part.map((x) => ({ uid: x.uid, kind: x.kind, data: { ...x.data, photos: x.photos || [] } })) }),
        });
        if (r.status === 401) throw new Error("auth");
        if (r.status === 404) throw new Error("progetto");
        if (!r.ok) throw new Error(`rilievi ${r.status}`);
        const js = await r.json();
        for (const res of js.results || []) {
          const rec = part.find((x) => x.uid === res.uid); if (!rec) continue;
          if (res.ok) { await put(d, "outbox", { ...rec, state: "sent", sentAt: new Date().toISOString(), result: res, err: null }); sent++; }
          else await put(d, "outbox", { ...rec, state: "error", err: res.error || "rifiutato" });
        }
      }
    } catch (err) {
      error = String(err && err.message || err);
      if (error === "auth") break;
    }
  }
  const left = (await all(d, "outbox")).filter((r) => r.state === "pending").length;
  await notify({ type: "synced", sent, created, pending: left, error });
}
