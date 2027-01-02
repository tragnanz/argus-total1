// Archivio delle ricerche. Dentro Total e Campo sta nell'account (la pagina ospite parla col server); nel file unico sta nel browser.
// Una ricerca salvata e' un file .origin: JSON compresso con risultati, strati della mappa, zona e criteri.
export type Info = { lat: number; lon: number; km: [number, number]; n: number; ha: number; col: string }
export type Riga = { id: number; name: string; author?: string | null; info: Info; size: number; updated_at: string; project_id?: number | null }

const b64 = (b: Blob) => new Promise<string>((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = ko; r.readAsDataURL(b) })
const sbobina = (s: string) => { const [t, d] = s.split(','), v = atob(d), a = new Uint8Array(v.length); for (let i = 0; i < a.length; i++) a[i] = v.charCodeAt(i); return new Blob([a], { type: t.slice(5).split(';')[0] }) }
const passa = (b: Blob, t: any) => new Response(b.stream().pipeThrough(t)).arrayBuffer()

export async function impacchetta(d: any): Promise<ArrayBuffer> {
  const im: any = {}; for (const k in d.ris.im) if (d.ris.im[k]) im[k] = await b64(d.ris.im[k])
  const js = JSON.stringify({ app: 'argus-origin', v: 1, ...d, ris: { ...d.ris, im } }, (_, v) => (ArrayBuffer.isView(v) ? Array.from(v as any) : v))
  return passa(new Blob([js]), new CompressionStream('gzip'))
}
export async function spacchetta(b: ArrayBuffer): Promise<any> {
  const u = new Uint8Array(b, 0, 2), d = JSON.parse(await new Response(u[0] === 0x1f && u[1] === 0x8b ? await passa(new Blob([b]), new DecompressionStream('gzip')) : b).text())
  if (d.app !== 'argus-origin' || !Array.isArray(d.ris?.lotti) || !Number.isFinite(d.zona?.west) || !d.P) throw new Error('formato')
  for (const k in d.ris.im) d.ris.im[k] = sbobina(d.ris.im[k])
  return d
}

/** chiamata al programma che ospita Origin */
let n = 0; const attese = new Map<number, [(v: any) => void, (e: any) => void]>()
/** parole già tradotte da chi ospita la pagina */
export const testiOspite = { prog: 'Progetto', no: 'Nessun progetto' }
export function risposta(m: any) { if (m.testi) Object.assign(testiOspite, m.testi); const a = attese.get(m.n); if (a) { attese.delete(m.n); m.ko ? a[1](new Error('archivio')) : a[0](m.r) } }
export const remoto = (manda: (m: any) => void) => (op: string, a: any = {}) => new Promise<any>((ok, ko) => { const i = ++n; attese.set(i, [ok, ko]); setTimeout(() => risposta({ n: i, ko: true }), 90000); manda({ t: 'archivio', n: i, op, ...a }) })

/** stesso contratto, nel browser (IndexedDB) */
let base: Promise<IDBDatabase> | null = null
const db = () => (base ||= new Promise((ok, ko) => { const r = indexedDB.open('argus-origin', 1); r.onupgradeneeded = () => { r.result.createObjectStore('righe', { keyPath: 'id', autoIncrement: true }); r.result.createObjectStore('dati') }; r.onsuccess = () => ok(r.result); r.onerror = () => { base = null; ko(r.error) } }))
const att = (r: IDBRequest) => new Promise<any>((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error) })
export async function locale(op: string, a: any = {}): Promise<any> {
  const t = (await db()).transaction(['righe', 'dati'], op === 'elenco' || op === 'apri' ? 'readonly' : 'readwrite'), R = t.objectStore('righe'), D = t.objectStore('dati')
  if (op === 'elenco') return ((await att(R.getAll())) as Riga[]).sort((x, y) => (x.updated_at < y.updated_at ? 1 : -1))
  if (op === 'apri') return att(D.get(a.id))
  const fine = new Promise<void>((ok, ko) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => ko(t.error) })
  if (op === 'elimina') { R.delete(a.id); D.delete(a.id); return fine }
  let r: any
  if (op === 'rinomina') { r = { ...(await att(R.get(a.id))), name: a.name }; R.put(r) }
  else { r = { name: a.name, info: a.info, size: a.data.byteLength, updated_at: new Date().toISOString() }; if (a.id) r.id = a.id; r.id = await att(R.put(r)); D.put(a.data, r.id) }
  await fine; return r
}
