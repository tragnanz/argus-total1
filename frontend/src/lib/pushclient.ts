// Notifiche push: iscrizione del telefono (app da campo) o del computer dell'ufficio (programma principale).
// Le frasi si mandano al server già tradotte nella lingua di chi le riceve.
import * as api from "./api";

export type PushScope = "campo" | "office";
export type PushState = "unsupported" | "denied" | "off" | "on";
type T = (k: string, v?: Record<string, string | number>) => string;

export const pushSupported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

// Il programma principale usa un service worker solo per le notifiche: l'ambito «/push/» non tocca le sue pagine.
async function registration(scope: PushScope, create: boolean): Promise<ServiceWorkerRegistration | null> {
  if (scope === "campo") return navigator.serviceWorker.ready;
  const old = await navigator.serviceWorker.getRegistration("/push/");
  if (old && old.scope.endsWith("/push/")) return old;
  if (!create) return null;
  const reg = await navigator.serviceWorker.register("/push-sw.js", { scope: "/push/" });
  const w = reg.active ? null : reg.installing ?? reg.waiting;
  if (w) await new Promise<void>((r) => { const f = () => { if (w.state === "activated") r(); }; w.addEventListener("statechange", f); f(); });
  return reg;
}

export async function pushState(scope: PushScope): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await registration(scope, false);
  return reg && Notification.permission === "granted" && (await reg.pushManager.getSubscription()) ? "on" : "off";
}

const texts = (t: T): Record<string, string> => ({
  changed: t("Progetto aggiornato da {by}: {what}"), field: t("Nuovi rilievi da {by}: {what}"), test: t("Le notifiche funzionano su questo dispositivo."),
  fields: t("campi"), pivots: t("pivot"), water: t("acqua e invasi"), roads: t("strade"), canals: t("canali"), points: t("punti sulla mappa"), samples: t("campioni di suolo"),
  rows: t("filari"), crops: t("colture"), irrigation: t("impianti"), buildings: t("edifici"), bounds: t("confini"), newproject: t("nuovo progetto"),
});

function b64(s: string): BufferSource {
  const r = atob((s + "=".repeat((4 - (s.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")), o = new Uint8Array(new ArrayBuffer(r.length));
  for (let i = 0; i < r.length; i++) o[i] = r.charCodeAt(i);
  return o;
}

async function send(sub: PushSubscription, scope: PushScope, t: T, projects: number[]) {
  const j = sub.toJSON();
  await api.pushSubscribe({ endpoint: sub.endpoint, keys: { p256dh: j.keys?.p256dh ?? "", auth: j.keys?.auth ?? "" }, scope, texts: texts(t), projects });
}

/** Da chiamare su un tocco dell'utente: chiede il permesso e iscrive il dispositivo. */
export async function pushEnable(scope: PushScope, t: T, projects: number[]): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return perm === "denied" ? "denied" : "off";
  const reg = await registration(scope, true);
  if (!reg) return "unsupported";
  const { key } = await api.pushKey();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) });
  await send(sub, scope, t, projects);
  return "on";
}

/** Tiene allineati al server progetti scaricati, lingua e utente; non chiede nulla. */
export async function pushRefresh(scope: PushScope, t: T, projects: number[]): Promise<void> {
  if (!pushSupported() || Notification.permission !== "granted") return;
  const sub = await (await registration(scope, false))?.pushManager.getSubscription();
  if (sub) await send(sub, scope, t, projects);
}

export async function pushDisable(scope: PushScope): Promise<void> {
  if (!pushSupported()) return;
  const sub = await (await registration(scope, false))?.pushManager.getSubscription();
  if (!sub) return;
  await api.pushUnsubscribe(sub.endpoint).catch(() => {});
  await sub.unsubscribe();
}

export async function pushTest(scope: PushScope): Promise<boolean> {
  const sub = await (await registration(scope, false))?.pushManager.getSubscription();
  return sub ? (await api.pushTest(sub.endpoint)).sent : false;
}
