// Argus Campo ↔ Ceres (archivio di Mercurius): accesso, elenco dei progetti e livello «Commenti».
// I rilievi fatti su un progetto di Ceres arrivano accanto al progetto, mai dentro il disegno.
import { fs, type FieldProject, type FieldRec } from "./fieldstore";

const API = "https://vps-38751113.vps.ovh.net/api/v1", LS = "argus-campo-ceres";
type Session = { a: string; r: string; email: string };
const load = (): Session | null => { try { const s = JSON.parse(localStorage.getItem(LS) || "null"); return s?.r ? s : null; } catch { return null; } };
const store = (s: Session | null) => { try { if (s) localStorage.setItem(LS, JSON.stringify(s)); else localStorage.removeItem(LS); } catch { /* */ } };
export const ceresUser = () => load()?.email ?? "";
export class CeresError extends Error { constructor(public status: number, m: string) { super(m); } }

const errOf = async (r: Response) => { const d = (await r.json().catch(() => null))?.detail; return new CeresError(r.status, typeof d === "string" ? d : (d?.messaggio as string) || `HTTP ${r.status}`); };
const jbody = (b: unknown) => ({ method: "POST", credentials: "omit" as const, headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });

export async function ceresLogin(email: string, password: string): Promise<void> {
  const r = await fetch(API + "/auth/login", jbody({ email: email.trim(), password }));
  if (!r.ok) throw await errOf(r);
  const j = await r.json(); store({ a: j.access_token, r: j.refresh_token, email: email.trim() });
}
export async function ceresLogout(): Promise<void> {
  const s = load(); store(null);
  if (s) await fetch(API + "/auth/logout", jbody({ refresh_token: s.r })).catch(() => {});
}
// ogni rinnovo cambia anche il token di rinnovo: uno alla volta
let renewing: Promise<boolean> | null = null;
const renew = () => (renewing ??= (async () => {
  const s = load(); if (!s) return false;
  const r = await fetch(API + "/auth/refresh", jbody({ refresh_token: s.r }));
  if (r.status === 401 || r.status === 403) { if (load()?.r === s.r) store(null); return false; }
  if (!r.ok) throw new CeresError(r.status, `HTTP ${r.status}`);
  const j = await r.json(); store({ ...s, a: j.access_token, r: j.refresh_token }); return true;
})().finally(() => { renewing = null; }));
async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const go = () => fetch(API + path, { ...init, credentials: "omit", headers: { ...(init.headers ?? {}), Authorization: `Bearer ${load()?.a ?? ""}` } });
  if (!load()) throw new CeresError(401, "");
  let r = await go();
  if (r.status === 401) { if (!(await renew())) throw new CeresError(401, ""); r = await go(); }
  if (!r.ok) throw await errOf(r);
  return r;
}

export type CeresItem = { vid: string; name: string; client: string; variant: string; at: string };
export async function ceresProjects(): Promise<CeresItem[]> {
  type V = { id: string; nome: string; modificato_il?: string | null }; type P = { nome: string; cliente?: string | null; modificato_il?: string | null; varianti: V[] };
  const l = (await (await call("/ceres/progetti?configuratore=false&limit=1000")).json()) as P[];
  return l.flatMap((p) => p.varianti.map((v) => ({ vid: v.id, name: p.nome, client: p.cliente ?? "", variant: p.varianti.length > 1 ? v.nome : "", at: v.modificato_il ?? p.modificato_il ?? "" })));
}
export const ceresVariant = async (vid: string): Promise<string> => JSON.stringify((await (await call(`/ceres/varianti/${encodeURIComponent(vid)}`)).json()).contenuto ?? {});

// ---------------------------------------------------------------- commenti
export type CeresNote = { id: number; lat: number; lng: number; title: string; note: string; color: string; fuid: string; at?: string; by?: string; ring?: number[][]; ha?: number };
const target = (p: FieldProject) => (p.vid ? { variante_id: p.vid } : { codice: p.link });
/** Progetto che può ricevere commenti: dall'elenco, o da un link breve. */
export const canComment = (p: FieldProject) => p.src === "ceres" && (!!p.vid || (!!p.link && /^[A-Za-z0-9_-]{4,16}$/.test(p.link)));

function toComment(r: FieldRec) {
  const d = r.data, s = (v: unknown) => String(v ?? ""), n = (v: unknown) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));
  const base = { quando: s(d.at || r.created), foto: r.photos, precisione: n(d.acc) };
  if (r.kind === "boundary" || r.kind === "zone") return { uid: r.uid, tipo: "confine", dati: { ...base, titolo: s(d.name), giro: d.ring, ettari: n(d.area_ha), colore: "#7c3aed" } };
  if (r.kind === "sample") return { uid: r.uid, tipo: "punto", dati: { ...base, lat: n(d.lat), lng: n(d.lon), titolo: s(d.title), colore: "#ca8a04", nota: [n(d.depth_cm) != null ? `${d.depth_cm} cm` : "", s(d.texture), s(d.moist), n(d.ph) != null ? `pH ${d.ph}` : "", s(d.note)].filter(Boolean).join(" · ") } };
  return { uid: r.uid, tipo: "punto", dati: { ...base, lat: n(d.lat), lng: n(d.lng), titolo: s(d.title), nota: s(d.note), colore: s(d.color) } };
}
const mid = (r: number[][]) => ({ lng: r.reduce((a, q) => a + q[0], 0) / r.length, lat: r.reduce((a, q) => a + q[1], 0) / r.length });
type Row = { uid: string; tipo: string; creato_il?: string; creato_da?: string | null; dati: { lat?: number; lng?: number; titolo?: string; nota?: string; colore?: string; giro?: number[][]; ettari?: number; quando?: string } };
const toNote = (c: Row, i: number): CeresNote => { const d = c.dati; return { id: 1e6 + i, fuid: c.uid, title: d.titolo || "", note: d.nota || "", color: d.colore || "#7c3aed", at: d.quando || c.creato_il, by: c.creato_da ?? undefined,
  ...(d.giro ? { ring: d.giro, ha: d.ettari, ...mid(d.giro) } : { lat: d.lat!, lng: d.lng! }) }; };

/** Commenti del progetto sul server; senza accesso o senza rete restano quelli di prima più i rilievi già inviati da qui. */
export async function ceresComments(p: FieldProject, recs: FieldRec[], old: CeresNote[]): Promise<{ notes: CeresNote[]; vid?: string }> {
  if (canComment(p) && load()) try {
    let vid = p.vid;
    if (!vid) vid = (await (await call("/ceres/commenti", { ...jbody({ ...target(p), commenti: [] }) })).json()).variante_id as string;
    return { notes: ((await (await call(`/ceres/varianti/${vid}/commenti`)).json()) as Row[]).map(toNote), vid };
  } catch { /* si tengono quelli di prima */ }
  const have = new Set(old.map((n) => n.fuid));
  return { notes: [...old, ...recs.filter((r) => r.state === "sent" && !have.has(r.uid)).map((r, i) => toNote(toComment(r) as unknown as Row, old.length + i))], vid: p.vid };
}

let running: Promise<PushResult> | null = null;
export type PushResult = { sent: number; auth?: boolean; net?: boolean; err?: string };
/** Invia i rilievi rimasti sul telefono: prima le foto, poi i dati. Ripeterlo non crea doppioni (ogni rilievo ha il suo codice). */
export const pushCeres = (): Promise<PushResult> => (running ??= (async (): Promise<PushResult> => {
  const all = await fs.recs(); let sent = 0, err: string | undefined;
  for (const p of (await fs.projects()).filter(canComment)) {
    const todo = all.filter((r) => r.pid === p.id && r.state === "local"); if (!todo.length) continue;
    if (!load()) return { sent, auth: true };
    try {
      const q = p.vid ? `variante_id=${p.vid}` : `codice=${p.link}`;
      for (const u of todo.flatMap((r) => r.photos)) {
        const f = await fs.photo(u); if (!f || f.sent) continue;
        await call(`/ceres/commenti/foto/${u}?${q}`, { method: "PUT", headers: { "Content-Type": f.blob.type || f.mime || "image/jpeg" }, body: f.blob });
        await fs.savePhoto({ ...f, sent: true });
      }
      for (let i = 0; i < todo.length; i += 100) {
        const part = todo.slice(i, i + 100), out = (await (await call("/ceres/commenti", jbody({ ...target(p), commenti: part.map(toComment) }))).json()) as { variante_id: string; esiti: { uid: string; ok: boolean; errore?: string }[] };
        for (const r of part) { const e = out.esiti.find((x) => x.uid === r.uid); if (!e) continue;
          await fs.saveRec(e.ok ? { ...r, state: "sent", sentAt: new Date().toISOString(), err: null } : { ...r, state: "error", err: e.errore }); if (e.ok) sent++; }
        if (!p.vid) { const cur = await fs.project(p.id); if (cur) await fs.saveProject({ ...cur, vid: out.variante_id }); }
      }
    } catch (e) {
      if (e instanceof CeresError) { if (e.status === 401) return { sent, auth: true }; err = e.message; } else return { sent, net: true };
    }
  }
  return { sent, err };
})().finally(() => { running = null; }));
