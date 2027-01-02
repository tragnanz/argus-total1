/* Notifiche push: mostra l'avviso e, al tocco, apre il progetto. Usato da sw.js (campo) e push-sw.js (ufficio). */
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { /* */ }
  const url = typeof d.url === "string" && /^\/(?!\/)/.test(d.url) ? d.url : "/";
  e.waitUntil((async () => {
    await self.registration.showNotification(d.title || "Argus", { body: d.body || "", tag: d.tag || undefined, renotify: !!d.tag, icon: "/campo-192.png", badge: "/campo-192.png", data: { url } });
    for (const c of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) c.postMessage({ type: "push", url, title: d.title || "", body: d.body || "" });
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/";
  const campo = url.startsWith("/campo");
  e.waitUntil((async () => {
    for (const c of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
      const p = new URL(c.url).pathname;
      if (campo ? p.startsWith("/campo") : p === "/" || p === "/total") { await c.focus(); c.postMessage({ type: "push-open", url }); return; }
    }
    await self.clients.openWindow(url);
  })());
});
