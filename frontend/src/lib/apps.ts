// I programmi di Argus: nomi, indirizzi e ciò che la schermata iniziale ricorda su questo dispositivo.
export type AppKey = "origin" | "total" | "smart" | "campo";
export const SMART_URL = "https://argus-smart.nabugroup.it";
/** Indirizzo unico: qui «/» è la schermata iniziale; sui vecchi indirizzi «/» resta Argus Total (vedi middleware.ts). */
export const HUB_HOST = "argus.nabugroup.it";
export const isHubHost = () => typeof window !== "undefined" && window.location.hostname === HUB_HOST;
export const APPS: Record<AppKey, { name: string; title: string; text: string; tag: string; color: string; href: string }> = {
  origin: { name: "Origin", title: "Trova il terreno", text: "Cerca in un'area vasta i terreni adatti: pianeggianti, vicini all'acqua, con suolo e clima giusti.", tag: "Terra nuova", color: "#0e7490", href: "/total?origin=1" },
  total: { name: "Total", title: "Progetta l'impianto", text: "Dal campo vuoto al computo: pivot, goccia, pompe, condotte, dighe e relazione per il cliente.", tag: "Impianto nuovo", color: "#038037", href: "/total" },
  smart: { name: "Smart", title: "Migliora l'esistente", text: "Controlla dal satellite un impianto già in funzione e individua dove intervenire.", tag: "Impianto esistente", color: "#c2710c", href: SMART_URL },
  campo: { name: "Campo", title: "Lavora sul posto", text: "GPS, picchetti, foto e confini, anche senza rete.", tag: "", color: "#123524", href: "/campo" },
};
export type HubMem = { auto?: boolean; last?: "origin" | "total" };
export const hubMem = (): HubMem => { try { const v = JSON.parse(localStorage.getItem("argus.hub") || "null"); return v && typeof v === "object" ? v : {}; } catch { return {}; } };
export const hubSet = (p: HubMem) => { try { localStorage.setItem("argus.hub", JSON.stringify({ ...hubMem(), ...p })); } catch { /* */ } };
