// Strumenti della barra, gli stessi di Argus Total: righello, cerchi dal centro (pivot), profilo altimetrico.
import L from 'leaflet'
import { t } from './i18n'
import { URL_TESSERE_DEM } from '../../src/lib/drenaggio/dem'
export type Attrezzo = 'righello' | 'cerchi' | 'quote'
const TAU = Math.PI / 180, R = 6378137

function area(p: L.LatLng[]) { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += (b.lng - a.lng) * TAU * (2 + Math.sin(a.lat * TAU) + Math.sin(b.lat * TAU)) } return Math.abs(s * R * R / 2) }
const lung = (p: L.LatLng[]) => p.slice(1).reduce((s, q, i) => s + q.distanceTo(p[i]), 0)

const tess = new Map<string, Promise<Uint8ClampedArray>>()
const tessera = (z: number, x: number, y: number) => {
  const k = `${z}/${x}/${y}`; let p = tess.get(k)
  if (!p) { p = (async () => { const r = await fetch(URL_TESSERE_DEM.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`)); if (!r.ok) throw new Error('DEM'); const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none' }), c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(b, 0, 0); return g.getImageData(0, 0, 256, 256).data })(); tess.set(k, p); p.catch(() => tess.delete(k)) }
  return p
}
/** quota del terreno (m), bilineare fra i quattro pixel vicini */
export async function quota(la: number, lo: number, z: number) {
  const n = 2 ** z * 256, px = (lo + 180) / 360 * n - 0.5, s = Math.sin(la * TAU), py = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n - 0.5, x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0
  const v = async (x: number, y: number) => { x = ((x % n) + n) % n; y = Math.max(0, Math.min(n - 1, y)); const d = await tessera(z, x >> 8, y >> 8), i = ((y & 255) * 256 + (x & 255)) * 4; return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768 }
  const [a, b, c, d] = await Promise.all([v(x0, y0), v(x0 + 1, y0), v(x0, y0 + 1), v(x0 + 1, y0 + 1)])
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy
}

export function strumenti(map: L.Map, box: HTMLElement, nf: (x: number, d?: number) => string, cambiato: () => void) {
  const g = L.layerGroup().addTo(map); let attivo: Attrezzo | '' = '', p: L.LatLng[] = [], cer: { c: L.LatLng; r: number }[] = [], cen: L.LatLng | null = null, giro = 0, mouse: L.LatLng | null = null
  const dist = (m: number) => (m >= 1000 ? `${nf(m / 1000, 2)} km` : `${nf(m)} m`), ett = (m2: number) => `${nf(m2 / 1e4, m2 < 1e6 ? 1 : 0)} ha`
  const S = { color: '#ffb020', weight: 2.5, interactive: false }, punto = (q: L.LatLng, testo = '') => { const m = L.circleMarker(q, { radius: 4.5, color: '#fff', weight: 2, fillColor: '#ffb020', fillOpacity: 1, interactive: false }).addTo(g); if (testo) m.bindTooltip(testo, { permanent: true, direction: 'top', offset: [0, -5], className: 'tip mis' }) }
  const canc = (s: string) => `<button class="mini" data-a="cancmis">${t(s)}</button>`
  const mostra = (h: string) => { box.innerHTML = h; box.hidden = !h }
  function disegna() {
    g.clearLayers(); if (!attivo) return mostra('')
    if (attivo === 'righello') {
      if (p.length > 2) L.polygon(p, { ...S, weight: 0, fillColor: '#ffb020', fillOpacity: 0.16 }).addTo(g)
      if (p.length > 1) L.polyline(p, S).addTo(g); if (p.length && mouse) L.polyline([p[p.length - 1], mouse], { ...S, weight: 1.5, dashArray: '5 5' }).addTo(g)
      p.forEach((q, i) => punto(q, i ? dist(lung(p.slice(0, i + 1))) : ''))
      mostra(p.length > 1 ? `<span>${t('Lunghezza')} <b>${dist(lung(p))}</b></span>${p.length > 2 ? `<span>${t('Area')} <b>${ett(area(p))}</b></span><span>${t('Perimetro')} <b>${dist(lung([...p, p[0]]))}</b></span>` : ''}${canc('Cancella misure')}` : `<span>${t('Misura distanze/aree')}</span>`)
    } else if (attivo === 'cerchi') {
      const c1 = (c: L.LatLng, r: number, vivo = false) => { L.circle(c, { ...S, radius: r, fillColor: '#ffb020', fillOpacity: 0.14, dashArray: vivo ? '5 5' : undefined }).addTo(g); punto(c, r > 0 ? `${dist(r)} · ${ett(Math.PI * r * r)}` : '') }
      cer.forEach((q) => c1(q.c, q.r)); const r = cen && mouse ? cen.distanceTo(mouse) : 0; if (cen) c1(cen, r, true)
      mostra(cen ? `<span>${t('Raggio')} <b>${dist(r)}</b> · <b>${ett(Math.PI * r * r)}</b></span>` : cer.length ? `<span>${t('Cerchi')}: <b>${cer.length}</b> · <b>${ett(cer.reduce((s, q) => s + Math.PI * q.r * q.r, 0))}</b></span>${canc('Cancella cerchi')}` : `<span>${t('Simula pivot: cerchi dal centro')}</span>`)
    } else { if (p.length > 1) L.polyline(p, S).addTo(g); if (p.length && mouse) L.polyline([p[p.length - 1], mouse], { ...S, weight: 1.5, dashArray: '5 5' }).addTo(g); p.forEach((q, i) => punto(q, String(i + 1))); if (!p.length) mostra(`<span>${t('Profilo: clicca i punti sulla mappa')}</span>`) }
  }
  async function profilo() {
    const io = ++giro, q = [...p], tot = lung(q), N = q.length < 2 ? 0 : Math.round(Math.min(160, Math.max(40, tot / 30))), passo = tot / Math.max(1, N)
    const z = N ? Math.max(7, Math.min(13, Math.ceil(Math.log2(156543 * Math.cos(q[0].lat * TAU) / passo)))) : 13, cum = q.map((_, i) => lung(q.slice(0, i + 1)))
    const in_ = (d: number) => { let i = 1; while (i < q.length - 1 && cum[i] < d) i++; const a = cum[i - 1], f = Math.max(0, Math.min(1, (d - a) / Math.max(1e-9, cum[i] - a))); return [q[i - 1].lat + (q[i].lat - q[i - 1].lat) * f, q[i - 1].lng + (q[i].lng - q[i - 1].lng) * f] }
    try {
      const qp = await Promise.all(q.map((c) => quota(c.lat, c.lng, 13))), pr = N ? await Promise.all(Array.from({ length: N + 1 }, (_, i) => { const c = in_(i * passo); return quota(c[0], c[1], z) })) : []
      if (io !== giro || attivo !== 'quote') return
      let gr = ''
      if (N) {
        const W = 330, H = 84, mn = Math.min(...pr, ...qp), mx = Math.max(mn + 1, ...pr, ...qp), X = (d: number) => 44 + d / tot * (W - 50), Y = (v: number) => H - (v - mn) / (mx - mn) * (H - 8), l = pr.map((v, i) => `${X(i * passo).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')
        gr = `<svg viewBox="0 0 ${W} ${H + 18}" class="prof" dir="ltr"><polygon points="44,${H} ${l} ${X(tot)},${H}" fill="rgba(255,176,32,.25)"/><polyline points="${l}" fill="none" stroke="#ffb020" stroke-width="2"/>${q.map((_, i) => `<circle cx="${X(cum[i])}" cy="${Y(qp[i])}" r="3" fill="#fff"/>`).join('')}<text x="40" y="10" text-anchor="end">${nf(mx)} m</text><text x="40" y="${H}" text-anchor="end">${nf(mn)} m</text><text x="${W - 6}" y="${H + 14}" text-anchor="end">${dist(tot)}</text></svg>`
      }
      mostra(`<div class="pq">${q.length > 1 ? `<p>${t('Dislivello totale')} <b>${nf(Math.abs(qp[qp.length - 1] - qp[0]), 1)} m</b> · ${t('Lungh.')} <b>${dist(tot)}</b></p>` : ''}${gr}<table>${qp.map((v, i) => { const d = i ? v - qp[i - 1] : 0; return `<tr><td>${i + 1}</td><td>${nf(v)} m</td><td>${i ? `${d > 0 ? '▲' : '▼'} ${nf(Math.abs(d), 1)} m` : ''}</td></tr>` }).join('')}</table>${canc('Cancella misure')}</div>`)
    } catch { if (io === giro) mostra(`<span>${t('Connessione assente o servizio dati non raggiungibile. Riprova.')}</span>`) }
  }
  const metti = (a: Attrezzo | '') => { attivo = attivo === a ? '' : a; p = []; cer = []; cen = mouse = null; giro++; map.getContainer().classList.toggle('croce', !!attivo); attivo ? map.doubleClickZoom.disable() : setTimeout(() => !attivo && map.doubleClickZoom.enable(), 300); disegna(); cambiato() }
  map.on('click', (e: any) => {
    if (!attivo) return; const u = p[p.length - 1]
    if (attivo === 'cerchi') { if (!cen) { cen = e.latlng; mouse = null } else { const r = cen.distanceTo(e.latlng); if (r > 1) cer.push({ c: cen, r }); cen = null } return disegna() }
    if (u && map.latLngToContainerPoint(u).distanceTo(map.latLngToContainerPoint(e.latlng)) < 4) return   // doppio clic: lo stesso punto non si ripete
    p.push(e.latlng); mouse = null; disegna(); if (attivo === 'quote') profilo()
  })
  map.on('mousemove', (e: any) => { if (attivo && (p.length || cen)) { mouse = e.latlng; const h = attivo === 'quote' ? box.innerHTML : ''; disegna(); if (h) mostra(h) } })
  map.on('mouseout', () => { if (attivo && p.length) { mouse = null; disegna(); if (attivo === 'quote') profilo() } })
  return { get attivo() { return attivo }, metti, spegni: () => { if (attivo) metti(attivo) }, cancella: () => { p = []; cer = []; cen = mouse = null; giro++; disegna() }, ridisegna: () => { disegna(); if (attivo === 'quote' && p.length) profilo() } }
}
