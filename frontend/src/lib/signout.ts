"use client";
// Uscita unica: avvisi di questo dispositivo, sessione di Argus Smart (pagina /esci nel suo indirizzo) e la nostra.
import { clearToken } from "@/lib/api";
import { SMART_URL } from "@/lib/apps";
import { pushDisable } from "@/lib/pushclient";

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const smartOut = () => new Promise<void>((done) => {
  const f = document.createElement("iframe"); f.style.display = "none"; f.src = `${SMART_URL}/esci`;
  f.onload = () => setTimeout(() => { f.remove(); done(); }, 400); document.body.appendChild(f);
});
export async function signOut() {
  await Promise.race([Promise.all([pushDisable("office").catch(() => {}), smartOut().catch(() => {})]), wait(2500)]);
  clearToken(); try { sessionStorage.removeItem("argus.hub.seen"); } catch { /* */ }
}
