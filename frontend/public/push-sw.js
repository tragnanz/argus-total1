/* Argus Total — solo notifiche push del programma principale (ambito /push/: non intercetta le pagine). */
importScripts("/push-common.js");
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
