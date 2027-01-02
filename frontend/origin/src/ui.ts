import L from 'leaflet'
import { t, lang, rtl, locale, migliaia, decimale, LINGUE, setLang } from './i18n'
import * as C from './calc'
import { geoglows } from './geoglows'
import { serie, fileClima, colture, medie, annoSecco, type Serie } from './clima'
import { capisci } from './assist'
import { strumenti } from './strumenti'
import { impacchetta, spacchetta, remoto, locale as nelBrowser, risposta, testiOspite, type Riga } from './archivio'
import { CRIT, ORD0, ORD1, SALE, COLT, ELEM, TESS, pesi, punteggio, stagione, bisogno } from './criteri'
declare const WORKER_SRC: string
const INTERNA = !document.getElementById('idx')   // pagina interna di Argus Total (iframe) o file unico
const CAMPO = new URLSearchParams(location.search).get('host') === 'campo'   // aperta dal telefono, in Argus Campo
const SOLO = new URLSearchParams(location.search).get('host') === 'solo'   // chi ha Origin senza Total: niente progetti
if (SOLO) document.body.classList.add('solo')
if (CAMPO) document.body.classList.add('campo')
if (CAMPO || new URLSearchParams(location.search).get('campo') === '0') document.querySelector('#cima [data-a=campo]')?.parentElement!.remove()
const aTotal = (m: any) => window.parent.postMessage({ app: 'argus-origin', ...m }, location.origin)
const $ = <T extends HTMLElement = any>(s: string, r: ParentNode = document) => r.querySelector(s) as T
const esc = (s: any) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c])
const loc = () => locale
const nf = (x: number, d = 0) => (Number.isFinite(x) ? x.toLocaleString(loc(), { maximumFractionDigits: d, minimumFractionDigits: 0, useGrouping: 'always' as any }) : '—')
const mt = (m: number) => (m === 0 ? t('adiacente') : m >= 1000 ? nf(m / 1000, 1) + ' km' : nf(m) + ' m')
const store = { get(k: string) { try { return JSON.parse(localStorage.getItem(k) || localStorage.getItem(k.replace('origin', 'trova')) || 'null') } catch { return null } }, set(k: string, v: any) { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* privato */ } if (k === 'argus-origin') segna() } }
let segna = () => {}   // ogni cambio di criteri o zona passa di qui: serve ad annulla e rifai

// ---------- criteri
const DEF: any = {
  areaMin: 500, areaMax: 5000, larghezza: 800, pendMax: 5, pendIdeale: 2,
  acqua: 'si', distAcqua: 5, alzMax: 40, magraMin: 0, francoFiume: 0, rispetto: 50, lagoMin: 100, fiumi: true, canali: false, torrenti: false, laghi: true, noStagionali: true,
  impluvi: 'pref', bacinoMin: 10, bacinoMax: 500, distImpluvi: 3, hDiga: 10, raggioInvasi: 3,
  colture: true, pascoli: true, nudo: true, boschi: false, noProtette: true, noUmide: true, noAbitati: true,
  ord: ORD0, coltura: 'gen', fabb: 0, fertMin: 0, tess: [false, true, true, false],
  faldaMax: 0, saleMax: 0, noComun: false, prezzoMax: 40000, prezzoNoto: 0,
  raggio: 400, franco: 20, kc: 1.15, eff: 85, idoneita: 50, quanti: 40, dettaglio: 2048,
}
let P: any = { ...DEF, ...(store.get('argus-origin') || {}) }
P.ord = (Array.isArray(P.ord) ? P.ord : ORD0).filter((k: string, i: number, a: string[]) => CRIT.some((c) => c[0] === k) && a.indexOf(k) === i); if (!P.ord.length) P.ord = [...ORD0]
for (const [k, c] of [['acqua', 'fiumi'], ['impluvi', 'impl']]) if (P[k] === 'no') { P[k] = 'pref'; P.ord = P.ord.filter((q: string) => q !== c) }   // criteri salvati prima dell'ordine di importanza
if (P.ord.join() === ORD1.join()) P.ord = [...ORD0]   // chi non aveva toccato l'ordine riceve anche i criteri nuovi
if (!COLT[P.coltura]) P.coltura = 'gen'
type Box = { west: number; south: number; east: number; north: number }
let zona: Box | null = null, ris: any = null, sel = -1, ordina = 'score', occupato = false, strato = 'no', opac = 0.6, vista = 'criteri', sporco = false
const mostra: any = { corsi: true, impluvi: true, pivot: true }

const SCHEMA: any[] = [
  ['Dimensione', [['areaMin', 'Superficie minima', 'ha', 5, 1e6], ['areaMax', 'Superficie massima per lotto', 'ha', 10, 1e6], ['larghezza', 'Larghezza minima', 'm', 50, 20000]]],
  ['Terreno pianeggiante', [['pendMax', 'Pendenza massima', '%', 0.5, 60], ['pendIdeale', 'Pendenza ideale', '%', 0, 50]]],
  ['Vicinanza all’acqua', [['acqua', 'seg', [['si', 'Obbligatoria'], ['pref', 'Preferita']]], ['distAcqua', 'Distanza massima', 'km', 0.1, 100], ['alzMax', 'Dislivello massimo sull’acqua', 'm', 6, 1000], ['magraMin', 'Portata di magra minima', 'm³/s', 0, 1e5], ['francoFiume', 'Quota minima sul fiume', 'm', 0, 100], ['rispetto', 'Rispetto dalle sponde', 'm', 0, 5000], ['lagoMin', 'Lago o invaso minimo', 'ha', 1, 1e6], ['chk', [['fiumi', 'Fiumi'], ['canali', 'Canali'], ['torrenti', 'Torrenti'], ['laghi', 'Laghi e invasi'], ['noStagionali', 'Escludi corsi stagionali']]]]],
  ['Impluvi e bacini', [['impluvi', 'seg', [['si', 'Obbligatori'], ['pref', 'Preferiti']]], ['bacinoMin', 'Bacino minimo', 'km²', 0.2, 1e5], ['bacinoMax', 'Bacino massimo', 'km²', 1, 1e6], ['distImpluvi', 'Distanza massima', 'km', 0.1, 50], ['hDiga', 'Altezza massima diga', 'm', 2, 30], ['raggioInvasi', 'Raggio di ricerca invasi', 'km', 0.5, 10]]],
  ['Suolo e coltura', [['coltura', 'sel', Object.entries(COLT).map(([k, c]) => [k, c.n]), 'Coltura di riferimento'], ['lbl', 'Tessitura preferita'], ['tes'], ['fertMin', 'Fertilità minima', '/100', 0, 90]]],
  ['Falda e salinità', [['faldaMax', 'Profondità massima della falda (0 = nessun limite)', 'm', 0, 1000], ['saleMax', 'Salinità massima (0 = nessun limite)', 'dS/m', 0, 30]]],
  ['Proprietà e prezzo', [['chk', [['noComun', 'Escludi terre comunitarie riconosciute']]], ['prezzoMax', 'Prezzo massimo accettabile', '€/ha', 100, 1e6], ['prezzoNoto', 'Prezzo noto della zona (0 = statistiche)', '€/ha', 0, 1e6]]],
  ['Uso del suolo ammesso', [['chk', [['colture', 'Colture'], ['pascoli', 'Pascoli e savana'], ['nudo', 'Suolo nudo'], ['boschi', 'Boschi']]], ['lbl', 'Escludi'], ['chk', [['noProtette', 'Aree protette'], ['noUmide', 'Zone umide'], ['noAbitati', 'Abitati']]]]],
  ['Irrigazione', [['fabb', 'Fabbisogno imposto (0 = calcolato)', 'm³/ha', 0, 40000], ['raggio', 'Raggio pivot', 'm', 50, 1200], ['franco', 'Franco fra pivot', 'm', 0, 500], ['kc', 'Kc coltura', '', 0.2, 1.5], ['eff', 'Efficienza impianto', '%', 30, 100]], 1],
  ['Calcolo', [['idoneita', 'Idoneità minima', '', 0, 95], ['quanti', 'Lotti in elenco', '', 1, 300], ['dettaglio', 'seg', [[1024, 'Rapido'], [2048, 'Fine']]]], 1],
]
const LIM: any = Object.fromEntries(SCHEMA.flatMap((s) => s[1]).filter((c: any) => c.length === 5).map((c: any) => [c[0], c]))
const aperti = new Set<number>(store.get('argus-origin-ordine-chiuso') ? [] : [-1])   // -1: ordine di importanza, aperto finché non lo si chiude

// ---------- mappa
const map = L.map('map', { zoomControl: false, preferCanvas: true, keyboard: false, worldCopyJump: true }).setView([20, 15], 3)
map.attributionControl.setPrefix('')
const ES = 'https://server.arcgisonline.com/ArcGIS/rest/services/'
const CRED = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OSM</a> · OpenFreeMap · © OpenMapTiles · Land cover: Impact Observatory, Microsoft, Esri'
const basi: any = { sat: L.tileLayer(ES + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Imagery © Esri, Maxar · ' + CRED }), street: L.tileLayer(ES + 'World_Street_Map/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: '© Esri · ' + CRED }), topo: L.tileLayer(ES + 'World_Topo_Map/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: '© Esri · ' + CRED }) }
let etich = true, sfondo = 'sat'; basi.sat.addTo(map)
const nomi = L.tileLayer(ES + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, pane: 'overlayPane', opacity: 0.9 }).addTo(map)
L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map)
// catasto italiano: WMS in gradi (EPSG:4258), un'immagine per tassello
const catasto: any = new (L.TileLayer.extend({ getTileUrl(c: any) { const s = 256 * 2 ** c.z, lo = (x: number) => x * 256 / s * 360 - 180, la = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y * 256 / s))) * 180 / Math.PI; return `https://wms.cartografia.agenziaentrate.gov.it/inspire/wms/ows01.php?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=CP.CadastralParcel,codice_plla&STYLES=default,default&CRS=EPSG:4258&FORMAT=image/png&TRANSPARENT=true&WIDTH=${c.z < 16 ? 1024 : 512}&HEIGHT=${c.z < 16 ? 1024 : 512}&BBOX=${la(c.y + 1)},${lo(c.x)},${la(c.y)},${lo(c.x + 1)}` } }) as any)('', { minZoom: 15, maxZoom: 19, zIndex: 5, opacity: 0.55, bounds: [[35.3, 6.5], [47.2, 18.7]], attribution: 'Catasto © Agenzia delle Entrate' })
map.createPane('strato').style.zIndex = '350'
const gZona = L.layerGroup().addTo(map), gCorsi = L.layerGroup().addTo(map), gImp = L.layerGroup().addTo(map), gLotti = L.layerGroup().addTo(map), gPiv = L.layerGroup().addTo(map), gDighe = L.layerGroup().addTo(map), gPunti = L.layerGroup().addTo(map)
let ovl: L.ImageOverlay | null = null; const url: any = {}

// ---------- disegno della zona
let disegno: null | { a: L.LatLng | null; r: L.Rectangle | null } = null
function avviaDisegno() { scegliZona(false); esci(); attrezzi.spegni(); disegno = { a: null, r: null }; $('#map').classList.add('croce'); map.doubleClickZoom.disable(); avviso(t('Clicca il primo angolo, poi l’angolo opposto'), 0); if (innerWidth < 860) pannello('') }
function fineDisegno() { if (disegno?.r) disegno.r.remove(); disegno = null; $('#map').classList.remove('croce'); setTimeout(() => map.doubleClickZoom.enable(), 300); avviso('') }
map.on('click', (e: any) => {
  if (attrezzi.attivo) return
  if (!disegno) { if (zonaSel) scegliZona(false); else if (sel >= 0) scegli(-1); return }
  if (!disegno.a) { disegno.a = e.latlng; disegno.r = L.rectangle([e.latlng, e.latlng] as any, { color: '#46d98a', weight: 2, dashArray: '6 5', fillOpacity: 0.08, interactive: false }).addTo(map) }
  else { const b = L.latLngBounds(disegno.a, e.latlng); fineDisegno(); metti(b); pannello('criteri') }
})
map.on('mousemove', (e: any) => { if (disegno?.a && disegno.r) disegno.r.setBounds(L.latLngBounds(disegno.a, e.latlng)) })
const lati = (b: Box) => { const la = (b.north + b.south) / 2; return [(b.east - b.west) * 111.32 * Math.cos(la * Math.PI / 180), (b.north - b.south) * 110.57] }
function metti(b: L.LatLngBounds) {
  const z = { west: Math.max(-180, b.getWest()), south: Math.max(-80, b.getSouth()), east: Math.min(180, b.getEast()), north: Math.min(80, b.getNorth()) }, [w, h] = lati(z)
  if (w > 400 || h > 400) return avviso(t('Zona troppo grande: massimo 400 km per lato.'))
  if (w < 3 || h < 3) return avviso(t('Zona troppo piccola: almeno 3 km per lato.'))
  zona = z; segna(); disegnaZona(); testoZona(); ambito = 'zona'; if (pag === 'clima') paginaClima()
}
/** il riquadro si clicca: si ridimensiona dai punti, si sposta dal centro, si elimina */
let zonaSel = false
const quadro = (z: Box) => [[z.south, z.west], [z.north, z.east]] as any
function disegnaZona() {
  gZona.clearLayers(); if (!zona) zonaSel = false; barraZona(zona); if (!zona) return
  const r = L.rectangle(quadro(zona), zonaSel ? { color: '#46d98a', weight: 3, fillColor: '#46d98a', fillOpacity: 0.1 } : { color: '#fff', weight: 2, dashArray: '7 6', fillOpacity: 0 }).addTo(gZona); r.bringToBack()
  r.on('click', (e: any) => { if (disegno || attrezzi.attivo || occupato || sel >= 0) return; L.DomEvent.stop(e); if (!zonaSel) scegliZona(true) })
  if (!zonaSel) return
  const punti0 = [[1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [0, 0]], dove0 = (z: Box, a: number, b: number): [number, number] => [(z.north + z.south) / 2 + a * (z.north - z.south) / 2, (z.east + z.west) / 2 + b * (z.east - z.west) / 2]
  const M = punti0.map(([a, b]) => {
    const m = L.marker(dove0(zona!, a, b), { draggable: true, autoPan: false, keyboard: false, zIndexOffset: 1000, icon: L.divIcon({ className: 'presa' + (a || b ? '' : ' cen'), iconSize: a || b ? [18, 18] : [34, 34], html: a || b ? '' : '<svg viewBox="0 0 24 24"><path d="M12 3v18M3 12h18M12 3 9.5 5.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5"/></svg>' }) }).addTo(gZona)
    let da: Box, ora: Box; const el = m.getElement(); if (el) { el.style.cursor = !a && !b ? 'move' : !a ? 'ew-resize' : !b ? 'ns-resize' : a * b > 0 ? 'nesw-resize' : 'nwse-resize' }
    m.on('click', (e: any) => L.DomEvent.stop(e)); m.on('dragstart', () => { da = ora = { ...zona! } })
    m.on('drag', () => {
      const q = m.getLatLng(), z = { ...da }
      if (!a && !b) { const dy = Math.max(-80 - da.south, Math.min(80 - da.north, q.lat - (da.north + da.south) / 2)), dx = Math.max(-180 - da.west, Math.min(180 - da.east, q.lng - (da.east + da.west) / 2)); z.north += dy; z.south += dy; z.east += dx; z.west += dx }
      if (a > 0) z.north = Math.min(80, q.lat); if (a < 0) z.south = Math.max(-80, q.lat); if (b > 0) z.east = Math.min(180, q.lng); if (b < 0) z.west = Math.max(-180, q.lng)
      const [w1, h1] = lati(z); if (z.north > z.south && z.east > z.west && w1 >= 3 && h1 >= 3 && w1 <= 400 && h1 <= 400) ora = z   // oltre i limiti il riquadro si ferma
      r.setBounds(quadro(ora)); M.forEach((n, i) => { if (n !== m) n.setLatLng(dove0(ora, punti0[i][0], punti0[i][1])) }); barraZona(ora)
    })
    m.on('dragend', () => { zona = ora; registra(); testoZona(); ambito = 'zona'; if (ris) { sporco = JSON.stringify(zona) !== JSON.stringify(zonaRic) || sporco; risultati() } if (pag === 'clima') paginaClima(); disegnaZona() })
    return m
  })
}
function barraZona(z: Box | null) { const e = $('#zonabar'); e.hidden = !zonaSel || !z; if (e.hidden) return; const [w1, h1] = lati(z!); e.innerHTML = `<span><b>${nf(w1)} × ${nf(h1)} km</b> · ${nf(w1 * h1 * 100)} ha<small>${t('Trascina i punti per ridimensionare, il centro per spostare.')}</small></span><button class="mini rosso" data-a="eliminazona">${t('Elimina')}</button><button class="mini" data-a="finezona">${t('Fine')}</button>` }
function scegliZona(si: boolean) { if (si && (!zona || occupato)) return; if (si) { if (disegno) fineDisegno(); attrezzi.spegni(); if (sel >= 0) scegli(-1); if (innerWidth < 860) pannello('') } if (zonaSel === si) return; zonaSel = si; disegnaZona() }
function eliminaZona() { if (occupato) return; zonaSel = false; if (ris) { ultima = stato(); svuotaRis(); if (pag === 'risultati') { pag = ''; pannello('criteri') } } zona = null; registra(); ambito = 'zona'; disegnaZona(); criteri(); if (pag === 'clima') paginaClima() }

/** ricerca lasciata aprendo di nuovo Origin o eliminando il riquadro: si puo' riprendere finche' la pagina resta aperta */
let ultima: any = null
const stato = () => ({ nome: arcNome, arcId, zona: zonaRic, P, pRic, ordina, sporco, punti, luogo: arcLuogo, ris, sel })
function svuotaRis() {
  if (lottoDg) { lottoDg.dg = undefined; lottoDg = null; w.terminate(); motore(); libera() }
  ris = null; sel = -1; giro++; sporco = false; arcId = 0; arcNome = arcScritto = ''; polLotti.length = 0; punti = []; document.body.classList.remove('con')
  for (const g of [gCorsi, gImp, gLotti, gPiv, gDighe, gPunti]) g.clearLayers(); strato = 'no'; metteStrato(); for (const k in url) { URL.revokeObjectURL(url[k]); delete url[k] } livelli(); risultati(); archivio()
}
/** schermata iniziale: nessuna zona, nessun risultato, mappa del mondo. I criteri restano quelli scelti. Una ricerca in corso non si interrompe */
function iniziale() {
  if (occupato && !lottoDg) return
  esci(); attrezzi.spegni(); apri('#assist', false); apri('#info', false); zonaSel = false; if (ris) { ultima = stato(); svuotaRis() }
  zona = null; arcLuogo = null; ambito = 'zona'; $('#q').value = ''; $('#luoghi').innerHTML = ''; disegnaZona(); pag = ''; criteri(); pannello('criteri'); map.setView([20, 15], 3, { animate: false }); passi = []; qui = 0; registra()
}
function riprendi() { const u = ultima; if (!u || occupato) return; ultima = null; riapri(u); arcId = u.arcId; archivio(); if (u.sel >= 0 && ris.lotti[u.sel]) scegli(u.sel) }
function testoZona() { const e = $('#zonatxt'); if (!e) return; if (!zona) { e.textContent = t('Nessuna zona scelta'); return } const [w, h] = lati(zona); e.innerHTML = `<b>${nf(w)} × ${nf(h)} km</b> · ${nf(w * h * 100)} ha <button class="testo" data-a="modificazona">${t('Modifica')}</button> <button class="testo" data-a="eliminazona">${t('Elimina')}</button>` }

$('#fcerca').onsubmit = (e: Event) => { e.preventDefault(); const q = $('#q').value; if (q.trim()) { if (innerWidth < 860) $('#q').blur(); vaiA(q) } }
function dove() {
  if (!navigator.geolocation) return avviso(t('Luogo non trovato'))
  navigator.geolocation.getCurrentPosition((p) => map.setView([p.coords.latitude, p.coords.longitude], 12), () => avviso(t('Luogo non trovato')), { enableHighAccuracy: true, timeout: 15000 })
}
async function vaiA(q: string) {
  const m = q.trim().match(/^(-?\d+(?:[.,]\d+)?)\s*[,; ]\s*(-?\d+(?:[.,]\d+)?)$/)
  if (m) { const a = +m[1].replace(',', '.'), b = +m[2].replace(',', '.'); if (Math.abs(a) <= 85 && Math.abs(b) <= 180) { map.setView([a, b], 10); return } }
  const box = $('#luoghi'); arcLuogo = null
  try {
    const r = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=${lang}`)).json()
    if (!r.results?.length) return avviso(t('Luogo non trovato'))
    const vai = (x: any) => { box.innerHTML = ''; arcLuogo = { n: x.name, la: x.latitude, lo: x.longitude }; map.setView([x.latitude, x.longitude], /^PCL/.test(x.feature_code) ? 6 : /^ADM/.test(x.feature_code) ? 8 : 10) }
    if (r.results.length === 1) return vai(r.results[0])
    box.innerHTML = r.results.map((x: any, i: number) => `<button data-i="${i}">${esc(x.name)}<small>${esc([x.admin1, x.country].filter(Boolean).join(', '))}</small></button>`).join('')
    box.onclick = (e: any) => { const b = e.target.closest('button'); if (b) vai(r.results[+b.dataset.i]) }
  } catch { avviso(t('Connessione assente o servizio dati non raggiungibile. Riprova.')) }
}

// ---------- terreni rilevati in campo, di un progetto o di un file: si valutano con gli stessi criteri
let punti: any[] = []
function mettePunti(l: any[]) {
  punti = l; gPunti.clearLayers()
  for (const q of punti) L.circleMarker([q.lat, q.lng], { radius: 6, color: '#fff', weight: 2, fillColor: /^#[0-9a-f]{6}$/i.test(q.colore) ? q.colore : '#2563eb', fillOpacity: 1 }).bindTooltip(`<b>${esc(q.nome)}</b>${q.nota ? '<br>' + esc(q.nota) : ''}`, { className: 'tip' }).addTo(gPunti)
}
function importa(m: any) {
  const C0 = (m.campi || []).filter((f: any) => f?.geo?.coordinates?.[0]?.length > 3).slice(0, 300); if (!C0.length) return
  if (occupato) { w.terminate(); motore(); libera() }
  esci(); const b = L.latLngBounds(C0.flatMap((f: any) => f.geo.coordinates[0].map((q: any) => [q[1], q[0]]))), c = b.getCenter(), kx = 111.32 * Math.cos(c.lat * Math.PI / 180)
  const mx = Math.max(1.5, (8 - (b.getEast() - b.getWest()) * kx) / 2) / kx, my = Math.max(1.5, (8 - (b.getNorth() - b.getSouth()) * 110.57) / 2) / 110.57   // almeno 8 km per lato attorno ai terreni
  const z = { west: b.getWest() - mx, east: b.getEast() + mx, south: b.getSouth() - my, north: b.getNorth() + my }, [lx, ly] = lati(z)
  if (lx > 400 || ly > 400) return avviso(t('Zona troppo grande: massimo 400 km per lato.'))
  mettePunti(m.punti || [])
  zona = z; segna(); disegnaZona(); testoZona(); trova(C0)
}
const nomeL = (i: number) => (ris.lotti[i].nome ? esc(ris.lotti[i].nome) : `${t('Lotto')} ${i + 1}`)
const nomeP = (i: number) => ris.lotti[i].nome || `${t('Lotto')} ${i + 1}`

// ---------- avvisi
let avT: any
/** registro degli avvisi, come la campanella di Total */
const avvisi: { s: string; d: Date }[] = []; let visti = 0
function avviso(s: string, ms = 5000) { if (s && ms) { avvisi.unshift({ s, d: new Date() }); avvisi.length = Math.min(50, avvisi.length); if (!$('#campana').hidden) { visti = avvisi.length; campana() } else visti = Math.min(visti, avvisi.length - 1); pallini() } const e = $('#avviso'); clearTimeout(avT); e.textContent = s; e.hidden = !s; if (s && ms) avT = setTimeout(() => { e.hidden = true }, ms) }

// ---------- caselle numeriche con separatore delle migliaia mentre si scrive
const SG = () => migliaia, SD = () => decimale
// unita' imperiali, come in Total: superfici e lunghezze. I conti restano metrici, cambia solo cio' che si legge e si scrive
const IMP: Record<string, [number, string]> = { ha: [2.47105, 'ac'], 'km²': [0.386102, 'mi²'], km: [0.621371, 'mi'], m: [3.28084, 'ft'] }
let imperiale = store.get('argus-origin-unita') === 'i'
const fatt = (k: string) => (imperiale && IMP[LIM[k]?.[2]]?.[0]) || 1
const vista0 = (k: string) => { const f = fatt(k), v = P[k] * f; return scrivi(String(f === 1 ? Math.round(v * 1000) / 1000 : v >= 100 ? Math.round(v) : Math.round(v * 100) / 100)) }
const scrivi = (js: string) => { const [a, b] = js.split('.'); return (a || '').replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, SG()) + (b !== undefined ? SD() + b : '') }
const leggi = (s: string) => { let x = s.replace(/\s/g, '').split(SG()).join('').replace(SD(), '.').replace(/[^\d.]/g, ''); const i = x.indexOf('.'); if (i >= 0) x = x.slice(0, i + 1) + x.slice(i + 1).replace(/\./g, ''); return x }
document.addEventListener('beforeinput', (e: any) => { // il punto del tastierino vale come virgola decimale
  if (e.target.dataset?.n && e.data === '.' && decimale === ',') { e.preventDefault(); const i = e.target; if (!i.value.includes(',')) { const p = i.selectionStart; i.setRangeText(',', p, i.selectionEnd, 'end'); i.dispatchEvent(new Event('input', { bubbles: true })) } }
})
document.addEventListener('input', (e: any) => {
  const i = e.target, k = i.dataset?.n
  if (k) { const dx = i.value.length - i.selectionEnd, js = leggi(i.value); i.value = scrivi(js); const p = Math.max(0, i.value.length - dx); i.setSelectionRange(p, p); if (js !== '' && js !== '.') { const v = +js / fatt(k); i.classList.toggle('err', v < +i.min0 || v > +i.dataset.max || v < +i.dataset.min); cambia(k, Math.min(+i.dataset.max, Math.max(+i.dataset.min, v))) } }
  if (i.dataset?.c) cambia(i.dataset.c, i.checked)
  if (i.dataset?.t) cambia('tess', P.tess.map((v: boolean, j: number) => (j === +i.dataset.t ? i.checked : v)))
  if (i.id === 'opac') { opac = +i.value / 100; ovl?.setOpacity(opac) }
})
document.addEventListener('focusout', (e: any) => { const k = e.target.dataset?.n; if (k) { e.target.value = vista0(k); e.target.classList.remove('err') } })
document.addEventListener('focusin', (e: any) => { if (e.target.dataset?.n) { const v = e.target.value; setTimeout(() => { if (e.target.value === v) e.target.select() }, 0) } })
function cambia(k: string, v: any) { if (P[k] === v) return; P[k] = v; store.set('argus-origin', P); if (pag === 'clima' && ['coltura', 'kc', 'eff'].includes(k)) paginaClima(); if (k === 'magraMin' && ris) ris.lotti.forEach(scegliFonte); if (ris && ['kc', 'eff', 'fabb', 'magraMin', 'prezzoMax', 'prezzoNoto'].includes(k)) riclassifica(); if (ris && !['kc', 'eff', 'hDiga', 'raggioInvasi', 'magraMin', 'fabb', 'prezzoMax', 'prezzoNoto'].includes(k)) { sporco = true; const s = $('#sporco'); if (s) s.hidden = false } }

// ---------- pannelli
const frec = '<svg viewBox="0 0 24 24" class="fr"><path d="m6 9 6 6 6-6"/></svg>'
function criteri() {
  $('#criteri').innerHTML = `<div class="corpo">
  <section class="zona"><h2>${t('Zona di ricerca')}</h2>
    <div class="due"><button class="b2" data-a="disegna">${t('Disegna riquadro')}</button><button class="b2" data-a="vista">${t('Usa la vista')}</button></div><p id="zonatxt" class="nota"></p>${ultima && !ris ? `<button class="b2 lar imp" data-a="riprendi">${t('Riprendi l’ultima ricerca')}</button>` : ''}${INTERNA && !SOLO ? `<button class="b2 lar imp" data-a="importa">${t('Importa terreni')}</button>` : ''}</section>
  <details class="imp-ord" ${aperti.has(-1) ? 'open' : ''} data-i="-1"><summary>${t('Ordine di importanza')}${frec}</summary><div><p class="nota">${t('Trascina o usa le frecce: il primo criterio pesa di più.')}</p><div id="ordine"></div></div></details>
  <h2 class="lim">${t('Limiti e dettagli')}</h2>
  ${SCHEMA.map(([tit, campi], i) => `<details ${aperti.has(i) ? 'open' : ''} data-i="${i}"><summary>${t(tit)}${frec}</summary><div>${campi.map((c: any) => {
    if (c[1] === 'seg') return `<div class="seg" role="group">${c[2].map(([v, l]: any) => `<button data-seg="${c[0]}" data-v="${v}" aria-pressed="${P[c[0]] === v}">${t(l)}</button>`).join('')}</div>`
    if (c[0] === 'chk') return `<div class="chk">${c[1].map(([k, l]: any) => `<label><input type="checkbox" data-c="${k}" ${P[k] ? 'checked' : ''}><span>${t(l)}</span></label>`).join('')}</div>`
    if (c[1] === 'sel') return `<label class="riga"><span>${t(c[3])}</span><select data-s="${c[0]}">${c[2].map(([v, l]: any) => `<option value="${v}" ${P[c[0]] === v ? 'selected' : ''}>${t(l)}</option>`).join('')}</select></label>`
    if (c[0] === 'tes') return `<div class="chk">${TESS.map((l, k) => `<label><input type="checkbox" data-t="${k}" ${P.tess[k] ? 'checked' : ''}><span>${t(l)}</span></label>`).join('')}</div>`
    if (c[0] === 'lbl') return `<p class="lbl">${t(c[1])}</p>`
    return `<label class="riga"><span>${t(c[1])}</span><span class="num"><input inputmode="decimal" data-n="${c[0]}" data-min="${c[3]}" data-max="${c[4]}" value="${vista0(c[0])}"><i>${IMP[c[2]] && imperiale ? IMP[c[2]][1] : c[2]}</i></span></label>`
  }).join('')}</div></details>`).join('')}
  <button class="testo" data-a="reset">${t('Ripristina')}</button></div>
  <div class="piede"><button class="b1" data-a="${occupato ? 'stop' : 'trova'}">${t(occupato ? 'Interrompi' : 'Trova terreni')}</button></div>`
  document.querySelectorAll('#criteri details').forEach((d: any) => (d.ontoggle = () => { d.open ? aperti.add(+d.dataset.i) : aperti.delete(+d.dataset.i); if (d.dataset.i === '-1') store.set('argus-origin-ordine-chiuso', !d.open) }))
  testoZona(); ordine()
}
// ---------- criteri in ordine di importanza
const nomeC = (k: string) => t(CRIT.find((c) => c[0] === k)![1])
const su = '<svg viewBox="0 0 24 24"><path d="m6 15 6-6 6 6"/></svg>', giu = '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>'
function ordine() {
  const e = $('#ordine'); if (!e) return
  const w = pesi(P.ord), no = CRIT.filter((c) => !P.ord.includes(c[0]))
  e.innerHTML = `<ol class="ordn">${P.ord.map((k: string, i: number) => `<li data-k="${k}"><span class="man" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/></svg></span><b class="n">${i + 1}</b><span class="nm">${nomeC(k)}<i style="width:${w[k] / w[P.ord[0]] * 100}%"></i></span><small>${nf(w[k] * 100)}%</small><button data-su="${k}" ${i ? '' : 'disabled'} aria-label="${t('Più importante')}: ${nomeC(k)}">${su}</button><button data-giu="${k}" ${i < P.ord.length - 1 ? '' : 'disabled'} aria-label="${t('Meno importante')}: ${nomeC(k)}">${giu}</button><button data-via="${k}" ${P.ord.length > 1 ? '' : 'disabled'} aria-label="${t('Non considerare')}: ${nomeC(k)}"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></li>`).join('')}</ol>${no.length ? `<p class="lbl">${t('Non considerati')}</p><div class="agg">${no.map((c) => `<button data-piu="${c[0]}">+ ${t(c[1])}</button>`).join('')}</div>` : ''}`
}
function riordina(o: string[]) {
  if (o.join() === P.ord.join()) return ordine()
  const cambiati = o.length !== P.ord.length || o.some((k) => !P.ord.includes(k))
  P.ord = o; store.set('argus-origin', P); ordine(); if (!ris) return
  if (cambiati) sporco = true; else ris.nuovo = true   // stessi criteri in altro ordine: la classifica si aggiorna subito
  riclassifica()
}
/** Rifa' punteggi e classifica coi voti gia' calcolati; il lotto aperto resta aperto */
function riclassifica() {
  const x = sel >= 0 ? ris.lotti[sel] : null; ris.lotti.forEach(valuta)
  ris.lotti.sort((a: any, b: any) => (+!!a.secca - +!!b.secca) || b.score - a.score); sel = x ? ris.lotti.indexOf(x) : -1
  disegnaRisultati(); const c = $('#risultati .corpo'), y = c?.scrollTop || 0; risultati(); $('#risultati .corpo')?.scrollTo(0, y)
}
const sposta = (k: string, d: number) => { const o = [...P.ord], i = o.indexOf(k), j = i + d; if (j < 0 || j >= o.length) return; o.splice(i, 1); o.splice(j, 0, k); riordina(o) }
document.addEventListener('pointerdown', (e: any) => {
  const li = e.target.closest?.('.ordn li'); if (!li || e.target.closest('button') || (e.pointerType !== 'mouse' && !e.target.closest('.man')) || e.button) return
  e.preventDefault(); const ol = li.parentNode; li.classList.add('tr'); const corpo = $('#criteri .corpo')
  const mu = (v: PointerEvent) => { const b = corpo.getBoundingClientRect(); if (v.clientY < b.top + 30) corpo.scrollTop -= 8; if (v.clientY > b.bottom - 30) corpo.scrollTop += 8; for (const q of ol.children) { if (q === li) continue; const a = q.getBoundingClientRect(), m = a.top + a.height / 2, dopo = li.compareDocumentPosition(q) & 4; if (dopo && v.clientY > m) q.after(li); else if (!dopo && v.clientY < m) { q.before(li); break } } }
  const fine = (ok: boolean) => { removeEventListener('pointermove', mu); removeEventListener('pointerup', su2); removeEventListener('pointercancel', an); removeEventListener('keydown', es, true); if (ok) riordina([...ol.children].map((q: any) => q.dataset.k)); else ordine() }
  const su2 = () => fine(true), an = () => fine(false), es = (v: KeyboardEvent) => { if (v.key === 'Escape') { v.stopPropagation(); fine(false) } }
  addEventListener('pointermove', mu); addEventListener('pointerup', su2); addEventListener('pointercancel', an); addEventListener('keydown', es, true)
})

// ---------- quantita' d'acqua: fabbisogno del lotto contro magra del fiume e deflusso dell'impluvio
const stag = (x: any) => stagione(x.cl.T || x.cl.eto.map(() => 24), x.cl.tmin || x.cl.eto.map(() => 15), P.coltura, x.cl.rain)
const mensile = (x: any) => bisogno(x.cl.eto, x.cl.rain, stag(x), P.kc, P.eff / 100, P.fabb)
function valuta(x: any) {
  x.voto ||= {}; let q: number | null = null
  if (x.cl) {
    const b = bilancio(x), v: number[] = []
    if (b.anno < 1) v.push(1)
    if (x.fiume?.fl && b.quota != null) v.push(Math.max(0, Math.min(1, 1 - Math.log10(Math.max(10, b.quota) / 10))))   // 10% della magra = pieno, 100% = zero
    if (b.copre != null) v.push(Math.min(1, b.copre) * 0.8)   // serve un invaso: mai voto pieno
    if (b.coFal != null && P.ord.includes('falda')) v.push(Math.min(1, b.coFal) * 0.7)   // la ricarica sotto il lotto basta in parte: servono pozzi e prove
    if (v.length) q = Math.max(...v)
  }
  const pz = prezzo(x); x.voto.prezzo = pz ? Math.max(0, Math.min(1, (P.prezzoMax - pz.v) / (0.8 * P.prezzoMax))) : null   // pieno fino a un quinto del massimo
  x.voto.quant = q; x.score = punteggio(x.voto, pesi(P.ord))
}
/** Prezzo per il lotto: quello scritto dall'utente, o la media della regione pesata fra seminativi e prati */
function prezzo(x: any): { v: number; noto?: boolean } | null { if (P.prezzoNoto > 0) return { v: P.prezzoNoto, noto: true }; const q = x.ter; return q?.sem ? { v: q.sem * (1 - q.pa) + (q.pra ?? q.sem) * q.pa } : null }
const USO: any = { 1: ['Acqua', '#1A5BAB'], 2: ['Boschi', '#358221'], 4: ['Vegetazione allagata', '#87D19E'], 5: ['Colture', '#FFDB5C'], 7: ['Costruito', '#ED022A'], 8: ['Suolo nudo', '#CFC9C0'], 9: ['Neve e ghiaccio', '#DCEBF5'], 11: ['Pascoli e savana', '#EFCFA8'] }
const CLS: any = { river: 'fiume', canal: 'canale', stream: 'torrente', drain: 'canale', ditch: 'canale', lake: 'lago o invaso' }
const colP = (s: number) => (s >= 80 ? '#1a9850' : s >= 60 ? '#5aa957' : s >= 40 ? '#d9a514' : '#d73027')
const nomeF = (f: any) => (f.nome ? esc(f.nome) : `${t(CLS[f.cls])} ${t('senza nome')}`) + (f.stag ? ` (${t('stagionale')})` : '')
const ordinati = () => { const a = ris.lotti.map((x: any, i: number) => ({ x, i })); const f: any = { score: (x: any) => -x.score, ha: (x: any) => -x.ha, acqua: (x: any) => x.fiume?.dist ?? 1e9, bacino: (x: any) => -(x.impluvio?.km2 ?? 0), pend: (x: any) => x.pend, magra: (x: any) => -(x.fiume?.fl?.min ?? -1) }; return a.sort((p: any, q: any) => (+!!p.x.secca - +!!q.x.secca) || f[ordina](p.x) - f[ordina](q.x)) }
const port = (q: number) => nf(q, q < 10 ? 2 : 0) + ' m³/s'
const MOT = ['pendenza oltre il massimo', 'uso del suolo o aree escluse', 'acqua troppo lontana', 'dislivello o rispetto dal fiume', 'nessun impluvio vicino', 'fertilità sotto il minimo', 'suolo troppo salato', 'falda troppo profonda o salata', 'terre comunitarie escluse']
function risultati() {
  const e = $('#risultati'); if (!ris) { e.innerHTML = `<div class="corpo"><h2>${t('Info campi')}</h2><p class="nota">${t('Scegli la zona e premi Trova terreni: qui compaiono i lotti e la scheda di ognuno.')}</p></div>`; return }
  if (sel >= 0) return scheda()
  const n = ris.lotti.length, note: string[] = []
  if (!ris.annoUso) note.push(t('Uso del suolo non disponibile: boschi e colture non sono stati filtrati.'))
  if (!ris.haSuolo && P.ord.some((k: string) => k === 'fert' || k === 'tipo')) note.push(t('Dati del suolo non arrivati: fertilità e tipo di suolo non entrano nel punteggio.'))
  if (!ris.haElem && P.ord.includes('micro')) note.push(t('Mappe dei microelementi disponibili solo per l’Africa: qui il criterio non entra nel punteggio.'))
  if (!ris.haFalda && P.ord.includes('falda')) note.push(t('Dati della falda non arrivati: il criterio non entra nel punteggio.'))
  if (!ris.haSale && P.ord.includes('sale')) note.push(t('Mappa della salinità non arrivata: il criterio non entra nel punteggio.'))
  if (P.ord.includes('prop') && !ris.lotti.some((x: any) => x.voto.prop != null)) note.push(t('Nessuna mappa dei diritti sulla terra in questa zona: il criterio non entra nel punteggio.'))
  if (!ris.haPrezzi && !P.prezzoNoto && P.ord.includes('prezzo')) note.push(t('Prezzi della terra disponibili solo per l’Unione Europea: altrove scrivi il prezzo che conosci in Proprietà e prezzo.'))
  if (ris.nuovo) note.push(t('Classifica aggiornata al nuovo ordine. Rilancia la ricerca per ridisegnare anche i lotti.'))
  if (ris.perse) note.push(t('Parte della cartografia non è arrivata: alcuni fiumi o abitati possono mancare.'))
  if (ris.zoomCarta < 13 && (P.ord.includes('fiumi') || P.ord.includes('quant')) && (P.torrenti || (P.canali && ris.zoomCarta < 12))) note.push(t('Con questa zona ampia i torrenti e i canali minori non sono visibili. Riduci la zona per includerli.'))
  const per = ris.perso, mot = [['pend', 'pendenza oltre il massimo'], ['uso', 'uso del suolo o aree escluse'], ['acqua', 'acqua troppo lontana'], ['alz', 'dislivello o rispetto dal fiume'], ['impl', 'nessun impluvio vicino'], ['fert', 'fertilità sotto il minimo'], ['sale', 'suolo troppo salato'], ['falda', 'falda troppo profonda o salata'], ['prop', 'terre comunitarie escluse']].map(([k, l]) => [l, per[k] / Math.max(1, per.tot) * 100] as [string, number]).filter((x) => x[1] >= 1).sort((a, b) => b[1] - a[1])
  e.innerHTML = `<div class="corpo"><header class="testa"><div><h2>${nf(ris.trovati)} ${t(ris.campi ? 'terreni valutati' : 'lotti trovati')}</h2><p class="nota">${n ? `${nf(ris.haTot)} ha${ris.trovati > n ? ` · ${t('mostrati i primi')} ${nf(n)}` : ''} · ` : ''}${t('cella di calcolo')} ${nf(ris.cell)} m</p></div></header>
  <p id="portate" class="nota" hidden></p><p id="sporco" class="avv" ${sporco ? '' : 'hidden'}>${t('I criteri sono cambiati: rilancia la ricerca.')}</p>${note.map((x) => `<p class="avv">${x}</p>`).join('')}
  ${n ? `<div class="ord"><label>${t('Ordina per')} <select id="ord">${[['score', 'Punteggio'], ['ha', 'Superficie'], ['acqua', 'Distanza acqua'], ['bacino', 'Bacino'], ['magra', 'Portata di magra'], ['pend', 'Pendenza']].map(([v, l]) => `<option value="${v}" ${v === ordina ? 'selected' : ''}>${t(l)}</option>`).join('')}</select></label>${esporta('Tutti')}</div>
  <ol class="lista">${ordinati().map(({ x, i }: any) => `<li><button data-l="${i}"><span class="pt" style="--c:${colP(x.score)}">${nf(x.score)}</span><span class="tx"><b>${nomeL(i)} · ${nf(x.ha, x.ha < 100 ? 1 : 0)} ha</b><small>${t('Pendenza')} ${nf(x.pend, 1)}%${x.fiume ? ` · ${nomeF(x.fiume)} ${mt(x.fiume.dist)}${x.fiume.fl ? `, ${t('magra')} ${port(x.fiume.fl.min)}` : ''}` : ''}${x.impluvio ? ` · ${t('bacino')} ${nf(x.impluvio.km2)} km²` : ''}</small>${x.secca ? `<em class="no sx">${t('portata di magra insufficiente')}</em>` : ''}${(x.basso?.basso ?? 0) > 50 ? `<em class="me sx">${t('possibile area alluvionale')}</em>` : ''}</span></button></li>`).join('')}</ol>`
    : `<p>${t('Nessun lotto risponde a tutti i criteri.')}</p><h3>${t('Cosa ha scartato di più')}</h3>${mot.map(([l, v]) => `<div class="bar"><span>${t(l)}</span><b>${nf(v)}%</b><i style="width:${v}%"></i></div>`).join('')}<p class="nota">${t('Il resto non raggiunge superficie, larghezza o idoneità minima.')}</p>`}
  <p class="nota fin">${t('Selezione preliminare: portate, suolo e volumi sono stime da modello. Proprietà, vincoli e diritti d’acqua vanno verificati.')}</p></div>`
  const pf = $('#portate'); if (pf && ris.pf) { pf.hidden = false; pf.textContent = ris.pf }
  const o = $('#ord'); if (o) o.onchange = () => { ordina = o.value; risultati() }
}
const esporta = (l: string) => `<span class="esp"><span>${t('Esporta')}</span>${['GeoJSON', 'KML', 'CSV'].map((f) => `<button class="mini" data-esp="${f}" data-solo="${l === 'Tutti' ? '' : 1}">${f}</button>`).join('')}</span>`
const riga = (a: string, b: string) => `<div class="kv"><dt>${a}</dt><dd>${b}</dd></div>`
function scheda() {
  const x = ris.lotti[sel], f = x.fiume, u = Object.entries(x.uso).sort((a: any, b: any) => b[1] - a[1]).filter((a: any) => a[1] >= 0.5) as [string, number][]
  $('#risultati').innerHTML = `<div class="corpo"><header class="testa"><button class="ind" data-a="indietro" aria-label="${t('Risultati')}"><svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg></button><div><h2>${nomeL(sel)} · ${nf(x.ha, x.ha < 100 ? 1 : 0)} ha</h2><p class="nota">${x.lat.toFixed(5)}, ${x.lon.toFixed(5)}</p></div><span class="pt gr" style="--c:${colP(x.score)}">${nf(x.score)}</span></header>
  <dl>${riga(t('Pendenza media'), nf(x.pend, 1) + ' %')}${riga(t('Quota'), `${nf(x.zMin)}–${nf(x.zMax)} m`)}${riga(t('Pivot interi'), nf(x.pivot.length))}${riga(t('Superficie sotto pivot'), nf(x.pivotHa) + ' ha')}</dl>
  ${INTERNA && !SOLO ? `<button class="b1" data-a="porta">${t(CAMPO ? 'Porta in Argus Campo' : 'Porta in Argus Total')}</button>` : ''}
  <h3>${t('Punteggio per criterio')}</h3><div class="voti">${P.ord.map((k: string) => { const v = x.voto[k]; return `<div class="bar"><span>${nomeC(k)}</span><b>${v == null || v !== v ? t(k === 'quant' && ris.pf ? 'in calcolo' : 'n.d.') : nf(v * 100)}</b><i style="width:${(v || 0) * 100}%;background:${colP((v || 0) * 100)}"></i></div>` }).join('')}</div>
  ${(x.fuori || []).some((v: number) => v >= 1) ? `<h3>${t('Fuori dai criteri')}</h3>${MOT.map((l, i) => [l, x.fuori[i]] as [string, number]).filter((q) => q[1] >= 1).sort((a, b) => b[1] - a[1]).map(([l, v]) => `<div class="bar"><span>${t(l)}</span><b>${nf(v)}%</b><i style="width:${v}%"></i></div>`).join('')}` : ''}
  ${f ? `<h3>${t('Fonte d’acqua')}</h3><dl>${riga(nomeF(f), mt(f.dist))}${riga(t('Dislivello mediano'), nf(f.alz ?? f.alzMed) + ' m')}${f.alzMax != null ? riga(t('Terreno a meno di 2 m sull’acqua'), nf(f.basso) + '%' + (f.basso > 50 ? ` <em class="me">${t('possibile area alluvionale')}</em>` : '')) : ''}</dl><div id="altre">${altre(x)}</div>` : ''}
  <h3>${t('Clima e acqua disponibile')}</h3><div id="clima">${clima(x)}</div><button class="b2 lar" data-a="climal">${t('Clima e colture')}</button>
  <h3>${t('Acqua di falda')}</h3>${falda(x)}
  ${x.impluvio ? `<h3>${t('Impluvio più grande')}</h3><dl>${riga(t('Bacino'), (x.impluvio.tronco ? t('almeno') + ' ' : '') + nf(x.impluvio.km2, 1) + ' km²')}${riga(t('Distanza'), mt(x.impluvio.dist))}</dl>` : ''}
  <div id="dighe">${invasi(x)}</div>
  ${u.length ? `<h3>${t('Uso del suolo')} ${ris.annoUso}</h3><div class="uso">${u.map(([k, v]) => `<i style="width:${v}%;background:${USO[k]?.[1] || '#ccc'}"></i>`).join('')}</div><p class="leg">${u.map(([k, v]) => `<span><i style="background:${USO[k]?.[1] || '#ccc'}"></i>${t(USO[k]?.[0] || '—')} ${nf(v)}%</span>`).join('')}</p>` : ''}
  <h3>${t('Suolo')}</h3><div id="suolo">${suolo(x)}</div>
  <h3>${t('Proprietà e prezzo')}</h3>${terra(x)}
  ${x.strada != null || x.centro ? `<h3>${t('Strade e centri vicini')}</h3><dl>${x.strada != null ? riga(t('Strada principale'), mt(x.strada)) : ''}${x.centro ? riga(esc(x.centro.nome) || t('Centro più vicino'), mt(x.centro.dist)) : ''}</dl>` : ''}
  <div class="ord">${esporta('')}</div></div>`
}
const ACQT = ['bacino sotterraneo principale', 'struttura complessa', 'acquifero locale e superficiale'], ACQR = ['> 300', '100–300', '20–100', '2–20', '< 2', '> 300', '100–300', '20–100', '< 20', '> 100', '< 100']
function falda(x: any) {
  const f = x.fal; if (!f || (f.d == null && f.c == null)) return `<p class="nota">${t('Dato non disponibile')}</p>`
  const b = x.cl ? bilancio(x) : null, pr = (v: number) => (v < 1 ? '< 1' : nf(v < 10 ? Math.round(v) : v < 50 ? Math.round(v / 5) * 5 : Math.round(v / 10) * 10)) + ' m'
  return `<dl>${f.d == null ? '' : riga(t('Profondità stimata'), pr(f.d)) + riga(t('Differenza fra i modelli'), pr(f.s))}${f.c == null ? '' : riga(t('Acquifero'), `<span class="va">${t(ACQT[f.c < 5 ? 0 : f.c < 9 ? 1 : 2])}</span>`) + riga(t('Ricarica naturale'), ACQR[f.c] + ' mm')}${b?.fal == null ? '' : riga(t('Ricarica annua sotto il lotto'), nf(b.fal / 1e6, 1) + ' Mm³')}</dl>${f.sal > 5 ? `<p class="nota"><em class="no sx">${t('falda salata (oltre 5 g/l)')}</em></p>` : ''}<p class="nota">${t('Stima a maglia di circa 9 km, senza i prelievi dei pozzi esistenti: servono un pozzo di prova e l’autorizzazione.')}</p>`
}
const USOC = ['agricoltura', 'allevamento', 'foreste', 'miniere ed estrazione', 'energia', 'altro uso']
function terra(x: any) {
  const q = x.ter, pz = prezzo(x), p = x.pro
  const dir = (p?.dir || []).filter((d: any) => d.pct >= 1), con = p?.con || []
  return `${pz ? `<dl>${riga(t(pz.noto ? 'Prezzo indicato da te' : 'Prezzo medio dei terreni'), nf(Math.round(pz.v / 10) * 10) + ' €/ha')}${riga(t('Valore indicativo del lotto'), nf(pz.v * x.ha / 1e6, 1) + ' M€')}${q?.sem && !pz.noto ? riga(t('Seminativo'), nf(q.sem) + ' €/ha') + (q.irr ? riga(t('Seminativo irrigabile'), nf(q.irr) + ' €/ha') : '') + (q.pra ? riga(t('Prato permanente'), nf(q.pra) + ' €/ha') : '') : ''}</dl>${q?.sem && !pz.noto ? `<p class="nota">${esc(q.nome)}, ${q.anno}${q.media ? ` (${t('media di un’area più ampia')})` : ''}. Eurostat.</p>` : ''}` : `<p class="nota">${t('Prezzi della terra disponibili solo per l’Unione Europea: altrove scrivi il prezzo che conosci in Proprietà e prezzo.')}</p>`}
  ${dir.length ? `<dl>${dir.map((d: any) => riga(`<bdi>${esc([d.nome, d.cat].filter(Boolean).join(' · ')) || t('Terra comunitaria')}</bdi> <em class="${d.ric ? 'no' : 'me'} il">${t(d.ric ? 'riconosciuta' : 'stimata')}</em>`, nf(d.pct) + '%')).join('')}</dl><p class="nota">${t('Terra comunitaria o consuetudinaria: serve l’accordo delle comunità che la usano.')} LandMark.</p>` : `<p class="nota">${t(p?.noto ? 'Nessuna terra comunitaria mappata dentro il lotto.' : 'Nessuna mappa dei diritti sulla terra in questa zona: il criterio non entra nel punteggio.')}</p>`}
  ${con.length ? `<p class="lbl">${t('Grandi contratti vicini')}</p><dl>${con.map((c: any) => riga(`<a href="https://landmatrix.org/deal/${c.id}/" target="_blank" rel="noopener">${nf(c.ha)} ha</a> · ${t(USOC[c.uso])}${c.anno ? ` · ${c.anno}` : ''}${c.fatto ? '' : ` · ${t('in trattativa')}`}`, (c.esatto ? '' : '~ ') + nf(c.km, c.km < 10 ? 1 : 0) + ' km')).join('')}</dl><p class="nota">Land Matrix. ${t('Con ~ la posizione è approssimata.')}</p>` : ''}
  <p class="nota">${t('Il nome del proprietario non è in nessuna mappa aperta: va chiesto al catasto o al registro fondiario del posto.')}</p>`
}
const altre = (x: any) => { const o = (x.fonti || []).filter((q: any) => q !== x.fiume); return o.length ? `<p class="nota">${t('Altre fonti vicine')}: ${o.map((q: any) => `${nomeF(q)} ${mt(q.dist)}${q.fl ? ` (${t('magra')} ${port(q.fl.min)})` : ''}`).join(', ')}</p>` : '' }
const att = () => `<p class="nota att">${t('Calcolo in corso')}…</p>`
function clima(x: any) {
  if (x.cl === undefined) return att(); if (!x.cl) return `<p class="nota">${t('Dato non disponibile')}</p>`
  const c = bilancio(x), mesi = Array.from({ length: 12 }, (_, i) => new Date(2023, i, 1).toLocaleDateString(loc(), { month: 'long' }))
  const st = c.quota == null ? '' : c.quota <= 20 ? ['ok', 'compatibile'] : c.quota <= 60 ? ['me', 'da verificare'] : ['no', 'insufficiente']
  const sg = stag(x), T = x.cl.T as number[] | undefined
  return `<dl>${riga(t('Coltura di riferimento'), t(COLT[P.coltura].n))}${riga(t('Stagione migliore'), sg.da < 0 ? t('tutto l’anno') : `${mesi[sg.da]} – ${mesi[(sg.da + sg.mesi - 1) % 12]}`)}${T ? riga(t('Temperatura media'), `${nf(Math.min(...T))}–${nf(Math.max(...T))} °C`) : ''}${riga(t('Pioggia'), nf(c.pioggia) + ' mm')}${riga('ET₀', nf(c.et) + ' mm')}${riga(t('Fabbisogno irriguo'), nf(c.anno * 10) + ' m³/ha')}${riga(t('Acqua per il lotto'), nf(c.vol / 1e6, 1) + ' Mm³')}${c.defl == null ? '' : riga(t('Deflusso annuo dell’impluvio'), nf(c.defl / 1e6, 1) + ' Mm³')}${riga(`${t('Portata di punta')} (${mesi[c.mp]})`, nf(c.punta, 2) + ' m³/s')}
  ${x.fiume && x.fiume.cls !== 'lake' && x.fiume.fl === undefined ? '</dl>' + att() : x.fiume?.fl ? riga(t('Portata media del fiume'), nf(x.fiume.fl.media, x.fiume.fl.media < 10 ? 2 : 0) + ' m³/s') + (c.mc == null ? '' : riga(`${t('Magra nel mese critico')} (${mesi[c.mc]})`, nf(x.fiume.fl.q80[c.mc], 2) + ' m³/s') + riga(t('Prelievo sulla magra'), `${c.quota! > 999 ? '>999' : nf(c.quota!)}% <em class="${st[0]}">${t(st[1])}</em>`)) + '</dl>' + `<p class="nota">${t('Portata da modello, non corretta con le stazioni di misura: può sbagliare anche di 2–3 volte.')} ${x.fiume.fl.mod}.</p>` : '</dl>' + (x.fiume && x.fiume.cls !== 'lake' ? `<p class="nota">${t('Portata media del fiume')}: ${t('Dato non disponibile').toLowerCase()}</p>` : '')}`
}
/** Domanda del lotto (area sotto pivot, o tutto il lotto se non ci entrano) contro la magra del fiume, mese per mese */
function bilancio(x: any) {
  const n = mensile(x), ha = x.pivotHa || x.ha, q = n.map((mm, i) => mm * 10 * ha / (C.MDAYS[i] * 86400)), punta = Math.max(...q)
  let mc: number | null = null, quota: number | null = null
  if (x.fiume?.fl) q.forEach((v, i) => { if (v > 0) { const r = v / Math.max(x.fiume.fl.q80[i], 1e-3) * 100; if (quota == null || r > quota) { quota = r; mc = i } } })
  const s = (a: number[]) => a.reduce((p, c) => p + c, 0), anno = s(n), vol = anno * 10 * ha
  // deflusso annuo dell'impluvio piu' grande (curve number, come le dighe); se ne conta il 60% invasabile
  const cn = x.su ? (x.su.sand > 65 ? 55 : x.su.clay > 38 ? 82 : 73) : 73, defl = x.impluvio ? s(x.cl.rain.map((r: number) => C.deflussoMese(r, cn))) * x.impluvio.km2 * 1000 : null
  const fal = x.fal?.mm != null && !(x.fal.sal > 50) ? x.fal.mm * 10 * x.ha : null   // ricarica naturale sull'intera superficie; se ne conta il 60% prelevabile
  return { fal, coFal: fal != null && vol > 0 ? fal * 0.6 / vol : null, pioggia: s(x.cl.rain), et: s(x.cl.eto), anno, vol, defl, copre: defl != null && vol > 0 ? defl * 0.6 / vol : null, punta, mp: q.indexOf(punta), mc, quota: quota as number | null }
}
function suolo(x: any) {
  const s = x.su; if (!s) return `<p class="nota">${t('Dato non disponibile')}</p>`
  const v = (k: string, l: string, u: string, d = 0) => (s[k] == null ? '' : riga(t(l), nf(s[k], d) + u)), el = s.el && ELEM.filter(([k]) => s.el[k] != null)
  return `<dl>${s.fert == null ? '' : riga(t('Fertilità'), nf(s.fert) + ' / 100')}${riga(t('Tipo di suolo'), t(TESS[s.tess]) + (s.wrb ? ` · ${s.wrb}` : ''))}${riga(`${t('Argilla')} / ${t('Sabbia')}`, `${nf(s.clay)} / ${nf(s.sand)} %`)}${s.ph == null ? '' : riga('<span class="min">pH</span>', nf(s.ph, 1))}${v('soc', 'Carbonio organico', ' g/kg', 1)}${v('n', 'Azoto', ' g/kg', 2)}${v('cec', 'Capacità di scambio', ' cmol/kg', 1)}${v('taw', 'Acqua trattenuta', ' mm/m')}${v('st', 'Scheletro', ' %')}</dl>
  ${x.sal?.ec == null ? '' : `<h3>${t('Salinità del suolo')}</h3><dl>${riga(t('Conducibilità stimata'), (x.sal.ec < 2 ? '< 2' : nf(x.sal.ec, 1)) + ' dS/m')}${x.sal.alto >= 1 ? riga(t('Lotto oltre 4 dS/m'), nf(x.sal.alto) + '%') : ''}${riga(`${t('Resa possibile')} (${t(COLT[P.coltura].n)})`, `${nf(x.sal.resa * 100)}%`)}</dl>${s.wrb === 'Solonchaks' || s.wrb === 'Solonetz' || s.ph > 8.5 ? `<p class="nota"><em class="me sx">${t('possibile suolo salino o sodico: analisi necessaria')}</em></p>` : ''}`}
  <h3>${t('Nutrienti e microelementi')}</h3>${el?.length ? `<dl>${el.map(([k, , n, so]) => riga(`${t(n)} (${k})`, `${nf(s.el[k], s.el[k] < 20 ? 1 : 0)} mg/kg <em class="${s.el[k] >= so ? 'ok' : s.el[k] >= so / 2 ? 'me' : 'no'} il">${t(s.el[k] >= so ? 'sufficiente' : s.el[k] >= so / 2 ? 'scarso' : 'carente')}</em>`)).join('')}</dl>` : `<p class="nota">${t('Mappe dei microelementi disponibili solo per l’Africa: qui il criterio non entra nel punteggio.')}</p>`}
  <p class="nota">${t('Suolo stimato da mappe mondiali a 250 m: prima di decidere servono analisi di laboratorio.')}</p>`
}
function invasi(x: any) {
  if (x.dg === undefined) return x.cl ? `<button class="b2 lar" data-a="dighe">${t('Cerca siti per invasi')}</button>` : ''
  if (x.dg === null) return att()
  return `<h3>${t('Siti per invasi')}</h3>${x.dg.length ? `<ol class="dg">${x.dg.map((d: any, i: number) => { const g = gestione(x, d), ap = x.dgs === i; return `<li class="${ap ? 'ap' : ''}"><button data-d="${i}" aria-expanded="${ap}"><b>${t('Diga')} ${String.fromCharCode(65 + i)} · ${nf(d.vol / 1e6, 2)} Mm³</b><small>${t('altezza acqua')} ${nf(d.h)} m · ${t('lunghezza')} ${nf(d.len)} m · ${t('bacino')} ${d.tr ? t('almeno') + ' ' : ''}${nf(d.km2, 1)} km²</small><small>${t('Acqua utile')} ${nf(d.net / 1e6, 2)} Mm³${g ? ` · ${t('irriga circa')} ${nf(g.ettari)} ha` : ''} · ${t(['con pompaggio', 'in parte a gravità', 'a gravità'][d.grav])}</small><small>${t('Terra da muovere')} ${nf(Math.round(d.fill / 100) * 100)} m³${d.flHa > 0.5 ? ` · ${t('allaga')} ${nf(d.flHa)} ha ${t('del lotto')}` : ''}</small>${d.km2 > 30 ? `<em class="me sx">${t('bacino grande: sfioratore da calcolare sulla piena')}</em>` : ''}</button>${ap ? mesiDiga(x, d, g, i) : ''}</li>` }).join('')}</ol>` : `<p class="nota">${t('Nessuna stretta adatta attorno al lotto.')}</p>`}`
}
/** Invaso col prelievo mese per mese: quanto del lotto copre e quanti ettari servirebbe senza restare mai a secco */
function gestione(x: any, d: any) {
  if (!x.cl || !d.afflusso) return null
  const n = mensile(x).map((v) => v * 10), tot = n.reduce((a, b) => a + b, 0); if (tot < 100) return null
  const sim = (ha: number) => C.invasoAnno(d.vol, d.m2, d.afflusso, x.cl.rain, x.cl.eto, n.map((v) => v * ha)), man = (s: any) => s.manca.reduce((a: number, b: number) => a + b, 0)
  let a = 0, b = Math.max(1, d.inflow / tot * 1.5 + d.vol / tot); for (let k = 0; k < 40; k++) { const m = (a + b) / 2; man(sim(m)) <= tot * m * 0.002 ? (a = m) : (b = m) }
  const ha = x.pivotHa || x.ha, s = sim(ha), fab = n.map((v) => v * ha)
  return { ettari: a, ha, s, fab, copre: 1 - man(s) / (tot * ha) }
}
function mesiDiga(x: any, d: any, g: any, i: number) {
  if (!g) return `<div class="ges"><p class="nota">${t('Dato non disponibile')}</p></div>`
  const nm = (k: number, m: 'long' | 'narrow') => new Date(2023, k, 1).toLocaleDateString(loc(), { month: m }), sec = g.s.manca.map((v: number, k: number) => (v > g.fab[k] * 0.02 && v > 1 ? k : -1)).filter((k: number) => k >= 0)
  return `<div class="ges"><dl>${riga(t('Copertura del lotto'), `${nf(g.copre * 100)}%`)}${riga(t('Ettari coperti tutto l’anno'), `${nf(g.ettari)} ${t('su')} ${nf(g.ha)}`)}</dl>
  <p class="lbl">${t('Acqua nell’invaso mese per mese')}</p><div class="mesi" role="img" aria-label="${g.s.store.map((v: number, k: number) => `${nm(k, 'long')} ${nf(v / d.vol * 100)}%`).join(', ')}">${g.s.store.map((v: number, k: number) => `<span class="${sec.includes(k) ? 'sec' : ''}" title="${nm(k, 'long')}: ${nf(v / 1e6, 2)} Mm³ (${nf(v / d.vol * 100)}%)${g.fab[k] > 1 ? ` · ${t('Fabbisogno irriguo')} ${nf(g.fab[k] / 1e6, 2)} Mm³` : ''}"><i style="height:${Math.max(2, v / d.vol * 78).toFixed(1)}px"></i><b>${nm(k, 'narrow')}</b></span>`).join('')}</div>
  <p class="nota">${sec.length ? `<em class="no sx">${t('Acqua insufficiente')}: ${sec.map((k: number) => nm(k, 'long')).join(', ')}</em>` : `<em class="ok sx">${t('Nessun mese scoperto')}</em>`}</p><p class="nota">${t('Anno medio: in un anno secco l’acqua è meno.')}</p>${INTERNA && !CAMPO && !SOLO ? `<button class="b1" data-porta="${i}">${t('Porta in Total con questa diga')}</button>` : ''}</div>`
}

// ---------- dati del lotto scelto
const memo = new Map<string, Promise<any>>()
const una = (k: string, f: () => Promise<any>) => { if (!memo.has(k)) memo.set(k, f().catch(() => { memo.delete(k); return null })); return memo.get(k)! }
async function jget(u: string, ms = 40000) { for (let i = 0; ; i++) { try { const r = await fetch(u, { signal: AbortSignal.timeout(ms) }); if (r.ok) return await r.json(); if (i || r.status < 429) throw 0 } catch (e) { if (i) throw e } await new Promise((r) => setTimeout(r, 1500)) } }
const MK = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const getClima = (x: any) => una(`c${x.lat.toFixed(1)}|${x.lon.toFixed(1)}`, async () => {
  const j = await jget(`https://power.larc.nasa.gov/api/temporal/climatology/point?parameters=T2M,T2M_RANGE,RH2M,WS2M,ALLSKY_SFC_SW_DWN,PRECTOTCORR&community=AG&latitude=${x.lat.toFixed(3)}&longitude=${x.lon.toFixed(3)}&format=JSON`)
  const p = j.properties.parameter, m = (k: string) => MK.map((q) => +p[k][q]), kw = /kw/i.test(j.parameters?.ALLSKY_SFC_SW_DWN?.units || ''), T = m('T2M'), R = m('T2M_RANGE'), rain = m('PRECTOTCORR').map((v, i) => v * C.MDAYS[i])
  return { rain, eto: C.eto({ tmax: T.map((v, i) => v + R[i] / 2), tmin: T.map((v, i) => v - R[i] / 2), rh: m('RH2M'), wind: m('WS2M'), rs: m('ALLSKY_SFC_SW_DWN').map((v) => (kw ? v * 3.6 : v)), rain }, x.zMed, x.lat) }
})
/** GloFAS v4 attorno alla fonte: la cella piu' portante entro ~1,6 celle, come in Argus Total (river.glofas) */
const chiaveF = (f: any) => `f${f.nome}|${Math.round(f.glat * 12)}|${Math.round(f.glon * 12)}`
const getPortata = (f: any) => una(chiaveF(f), () => geoglows(f.glat, f.glon, corso(f)))
/** Fino a 21 punti lungo il fiume col suo nome dentro la zona; senza nome, lungo il tratto piu' vicino */
function corso(f: any): [number, number][] {
  let L1 = ris.linee.filter((l: any) => l.n === f.nome && l.c === f.cls)
  if (!f.nome) { const d = (l: any) => Math.min(...l.p.map((q: any) => (q[0] - f.glat) ** 2 + (q[1] - f.glon) ** 2)); let b = 1e9, m: any = null; for (const l of L1) { const v = d(l); if (v < b) { b = v; m = l } } L1 = m ? [m] : [] }
  const pt = L1.flatMap((l: any) => l.p.slice(1).flatMap((q: any, i: number) => { const a = l.p[i], n = Math.max(1, Math.round(Math.hypot(q[0] - a[0], q[1] - a[1]) / 0.01)); return Array.from({ length: n }, (_, j) => [a[0] + (q[0] - a[0]) * j / n, a[1] + (q[1] - a[1]) * j / n]) }))
  return pt.length < 22 ? pt : Array.from({ length: 21 }, (_, i) => pt[Math.floor((i + 0.5) * pt.length / 21)])
}
const getGlofas = (f: any) => una('g' + chiaveF(f), async () => {
  const la: string[] = [], lo: string[] = []; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { la.push((f.glat + i * 0.05).toFixed(4)); lo.push((f.glon + j * 0.05).toFixed(4)) }
  let d = await jget(`https://flood-api.open-meteo.com/v1/flood?latitude=${la}&longitude=${lo}&daily=river_discharge&start_date=2014-01-01&end_date=2023-12-31`, 90000); if (!Array.isArray(d)) d = [d]
  let best: any = null
  for (const c of d) {
    const v = c.daily.river_discharge, ts = c.daily.time, by: number[][] = Array.from({ length: 12 }, () => []); let s = 0, n = 0
    if (Math.hypot((c.latitude - f.glat) * 110.54, (c.longitude - f.glon) * 111.32 * Math.cos(f.glat * Math.PI / 180)) > 0.05 * 111 * 1.6) continue
    v.forEach((q: any, i: number) => { if (q != null) { by[+ts[i].slice(5, 7) - 1].push(q); s += q; n++ } })
    if (n && (!best || s / n > best.media)) best = { media: s / n, q80: by.map((a) => { a.sort((p, q) => p - q); return a[Math.floor(a.length * 0.2)] || 0 }) }
  }
  if (!best) return null; best.min = Math.min(...best.q80); best.mod = 'GloFAS'; return best
})
/** Fonte del lotto: la piu' vicina che ha acqua anche in magra; se nessuna ne ha, la piu' vicina e il lotto va in fondo */
function scegliFonte(x: any) {
  const F = x.fonti || [], lim = Math.max(P.magraMin, P.noStagionali ? 0.05 : 0), ok = (q: any) => q.fl === undefined || q.fl === null || q.fl.min >= lim
  if (x.lago === undefined) { x.lago = x.fiume?.cls === 'lake' ? x.fiume : null; x.basso = x.fiume ? { basso: x.fiume.basso, alzMax: x.fiume.alzMax } : {} }
  if (!F.length) return
  const b = F.find((q: any) => q.fl && q.fl.min >= lim) || F.find(ok)
  if (b) { x.fiume = Object.assign(b, x.basso); x.secca = false } else { x.fiume = x.lago || Object.assign(F[0], x.basso); x.secca = !x.lago && !(x.cl && Math.max(bilancio(x).copre ?? 0, P.ord.includes('falda') ? bilancio(x).coFal ?? 0 : 0) >= 1) }   // se l'impluvio copre il fabbisogno il fiume secco non penalizza
}
let giro = 0
/** Stesso tratto attribuito a due corsi: resta a quello molto piu' lungo, il ruscello accanto resta senza portata */
function unici(F: any[]) {
  const lun = new Map<string, number>(), k = (n: string, c: string) => n || c
  for (const l of ris.linee) { let d = 0; for (let i = 1; i < l.p.length; i++) d += Math.hypot(l.p[i][0] - l.p[i - 1][0], l.p[i][1] - l.p[i - 1][1]); lun.set(k(l.n, l.c), (lun.get(k(l.n, l.c)) || 0) + d) }
  const v = F.filter((f) => f.fl?.km2).map((f) => ({ f, a: f.fl.km2, l: lun.get(k(f.nome, f.cls)) || 0 }))
  for (const x of v) if (v.some((y) => y.f.nome !== x.f.nome && Math.abs(Math.log(y.a / x.a)) < 0.08 && y.l > 3 * x.l && Math.abs(y.f.glat - x.f.glat) + Math.abs(y.f.glon - x.f.glon) < 0.5)) x.f.fl = null
}
async function portate() {
  const g = ++giro, R = ris, jobs: any[] = R.lotti.flatMap((x: any) => x.fonti || []), daFare = jobs.filter((f) => f.fl === undefined), gr = new Map<string, any[]>(); let i = 0, fatte = 0
  if (!daFare.length) { R.pf = ''; return }   // ricerca riaperta dall'archivio: le portate ci sono gia'
  for (const f of daFare) { const k = chiaveF(f); gr.has(k) ? gr.get(k)!.push(f) : gr.set(k, [f]) }
  const L1 = [...gr.values()], msg = () => { const e = $('#portate'); if (e) { e.hidden = fatte >= L1.length } R.pf = fatte >= L1.length ? '' : `${t('Portate dei fiumi in calcolo')}: ${fatte} / ${L1.length}`; if (e) { e.textContent = R.pf } }
  msg()
  await Promise.all([0, 1, 2].map(async () => { while (i < L1.length && g === giro) {
    const q = L1[i++], v = await getPortata(q[0]); if (g !== giro) return
    for (const f of q) f.fl = v; fatte++; if (fatte === L1.length) unici(jobs); R.lotti.forEach(scegliFonte); R.lotti.forEach(valuta)
    if (sel < 0) { if (fatte % 4 === 0 || fatte === L1.length) { const c = $('#risultati .corpo'), y = c?.scrollTop || 0; risultati(); $('#risultati .corpo')?.scrollTo(0, y) } }
    else { const x = R.lotti[sel]; if (q.some((f) => x.fonti?.includes(f))) { arricchisci(x); const c = $('#risultati .corpo'), y = c.scrollTop; scheda(); $('#risultati .corpo').scrollTo(0, y) } }
    msg()
  } }))
  if (g === giro && !lottoDg) riclassifica()
}
async function arricchisci(x: any) {
  const su = () => { if (ris && ris.lotti[sel] === x) { $('#clima').innerHTML = clima(x); $('#suolo').innerHTML = suolo(x); $('#dighe').innerHTML = invasi(x) } }
  if (!x.cl) getClima(x).then((v) => { x.cl = v; valuta(x); su() })
  const f = x.fiume; if (f && f.cls !== 'lake' && f.fl === null && !f.gl && f.fl !== undefined && !(x.fonti || []).some((q: any) => q !== f && q.fl)) { f.gl = 1; f.fl = undefined; getGlofas(f).then((v) => { f.fl = v; scegliFonte(x); valuta(x); if (ris?.lotti[sel] === x) scheda() }) }
}

// ---------- mappa dei risultati
const polLotti: L.Polygon[] = []
function disegnaRisultati() {
  for (const g of [gCorsi, gImp, gLotti, gPiv, gDighe]) g.clearLayers(); polLotti.length = 0
  if (!ris) return
  if (mostra.corsi) for (const c of ris.linee) L.polyline(c.p, { color: c.c === 'canal' ? '#22d3ee' : '#3b9cff', weight: c.c === 'river' ? 2.4 : 1.4, dashArray: c.s ? '5 5' : undefined, interactive: false }).addTo(gCorsi)
  if (mostra.impluvi) for (const c of ris.impluvi) L.polyline(c.p, { color: '#a5e3ff', weight: 1 + Math.min(2, Math.log10(Math.max(1, c.a)) * 0.7), opacity: 0.8, dashArray: '2 5', interactive: false }).addTo(gImp)
  ris.lotti.forEach((x: any, i: number) => {
    const p = L.polygon(x.geo.coordinates.map((r: any) => r.map((q: any) => [q[1], q[0]])), stile(i)).addTo(gLotti)
    p.on('click', (e: any) => { if (disegno || attrezzi.attivo) return; L.DomEvent.stop(e); scegli(i) }); p.bindTooltip(() => `<b>${nomeL(i)}</b> · ${nf(x.ha, x.ha < 100 ? 1 : 0)} ha · ${nf(x.score)}`, { sticky: true, className: 'tip' }); polLotti.push(p)
  })
  disegnaSel()
}
const stile = (i: number): any => ({ color: i === sel ? '#fff' : '#0b2a18', weight: i === sel ? 3 : 1.5, fillColor: colP(ris.lotti[i].score), fillOpacity: i === sel ? 0.18 : 0.5 })
function disegnaSel() {
  gPiv.clearLayers(); gDighe.clearLayers(); if (sel < 0) return
  const x = ris.lotti[sel]
  if (mostra.pivot) for (const q of x.pivot) L.circle([q[1], q[0]], { radius: ris.raggio, color: '#d8ffe6', weight: 1.2, fillColor: '#46d98a', fillOpacity: 0.28, interactive: false }).addTo(gPiv)
  if (x.impluvio) L.circleMarker([x.impluvio.lat, x.impluvio.lon], { radius: 6, color: '#fff', weight: 2, fillColor: '#3b9cff', fillOpacity: 1 }).bindTooltip(`${t('Impluvio più grande')} · ${nf(x.impluvio.km2)} km²`, { className: 'tip' }).addTo(gPiv)
  ;(x.dg || []).forEach((d: any, i: number) => {
    L.polygon(d.lago.map((q: any) => [q[1], q[0]]), { color: '#8fd0ff', weight: 1, fillColor: '#1f7fe0', fillOpacity: 0.6, interactive: false }).addTo(gDighe)
    L.polyline(d.asse.map((q: any) => [q[1], q[0]]), { color: '#ffb020', weight: 5, interactive: false }).addTo(gDighe)
    L.marker([d.lat, d.lon], { icon: L.divIcon({ className: 'dl', html: String.fromCharCode(65 + i), iconSize: [22, 22] }), interactive: false }).addTo(gDighe)
  })
}
const pad = () => (innerWidth < 860 ? { paddingTopLeft: [20, 120] as any, paddingBottomRight: [20, innerHeight * 0.55] as any } : { paddingTopLeft: [360, 70] as any, paddingBottomRight: [pag ? 430 : 100, 40] as any })
function scegli(i: number, volo = true) {
  if (i >= 0) scegliZona(false)
  sel = i; ambito = i >= 0 ? 'lotto' : 'zona'; polLotti.forEach((p, j) => p.setStyle(stile(j))); disegnaSel(); risultati(); $('#risultati .corpo')?.scrollTo(0, 0)
  if (i >= 0) { if (volo) map.fitBounds(polLotti[i].getBounds().pad(0.35), { ...pad(), maxZoom: 14 }); pannello(pag === 'clima' && (innerWidth >= 860 || vista === 'clima') ? 'clima' : 'risultati'); arricchisci(ris.lotti[i]) } else if (pag === 'clima') paginaClima()
}
function metteStrato() { ovl?.remove(); ovl = null; if (ris && strato !== 'no' && url[strato]) ovl = L.imageOverlay(url[strato], ris.bounds, { opacity: opac, pane: 'strato', interactive: false }).addTo(map); legenda() }
function legenda() {
  const e = $('#legenda'), v: any = { idoneita: [['ottimale', '#1a9850'], ['idoneo', '#66bd63'], ['marginale', '#fee08b'], ['non idoneo', '#d73027']], fertilita: [['alta', '#1a9850'], ['buona', '#66bd63'], ['media', '#fee08b'], ['bassa', '#d73027']], falda: [['favorevole', '#1a9850'], ['buona', '#66bd63'], ['media', '#fee08b'], ['scarsa o salata', '#d73027']], sale: [['< 2 dS/m', '#1a9850'], ['2–4', '#d9ef8b'], ['4–8', '#fee08b'], ['8–16', '#f46d43'], ['> 16', '#a50026']], diritti: [['comunitaria riconosciuta', '#b140c8'], ['comunitaria stimata', '#deb7e8'], ['grande contratto', '#e66101']], uso: Object.values(USO).map((q: any) => [q[0], q[1]]) }[strato]
  e.hidden = !ovl || !v || !$('#livelli').hidden; if (v) e.innerHTML = v.map(([a, b]: any) => `<span><i style="background:${b}"></i>${t(a)}</span>`).join('')
}
function livelli() {
  const has = (k: string) => k === 'no' || (ris && url[k])
  $('#livelli').innerHTML = `<h3>${t('Mappa di base')}</h3><div class="seg"><button data-base="sat" aria-pressed="${sfondo === 'sat'}">${t('Satellite')}</button><button data-base="street" aria-pressed="${sfondo === 'street'}">${t('Stradale')}</button><button data-base="topo" aria-pressed="${sfondo === 'topo'}">${t('Topografica')}</button></div>
  <div class="chk uno"><label class="${sfondo === 'sat' ? '' : 'off'}"><input type="checkbox" id="etich" ${etich ? 'checked' : ''} ${sfondo === 'sat' ? '' : 'disabled'}><span>${t('Etichette (confini e nomi)')}</span></label></div><div class="seg solotel">${[['m', 'Metrico'], ['i', 'Imperiale']].map(([v, l]) => `<button data-uni="${v}" aria-pressed="${(v === 'i') === imperiale}">${t(l)}</button>`).join('')}</div>
  <h3>${t('Strato')}</h3><div class="rad">${[['no', 'Nessuno'], ['idoneita', 'Idoneità'], ['pendenze', 'Pendenze'], ['fertilita', 'Fertilità'], ['falda', 'Acqua di falda'], ['sale', 'Salinità del suolo'], ['diritti', 'Diritti sulla terra'], ['uso', 'Uso del suolo']].map(([v, l]) => `<label class="${has(v) ? '' : 'off'}"><input type="radio" name="str" value="${v}" ${strato === v ? 'checked' : ''} ${has(v) ? '' : 'disabled'}><span>${t(l)}</span></label>`).join('')}</div>
  <label class="op">${t('Opacità')}<input id="opac" type="range" min="10" max="100" value="${opac * 100}"></label>
  <div class="chk">${[['corsi', 'Corsi d’acqua'], ['impluvi', 'Impluvi'], ['pivot', 'Pivot'], ['catasto', 'Catasto (Italia, da vicino)']].map(([k, l]) => `<label><input type="checkbox" data-m="${k}" ${mostra[k] ? 'checked' : ''}><span>${t(l)}</span></label>`).join('')}</div>
  <h3>${t('Fonti dei dati')}</h3><p class="nota">AWS Terrain Tiles (Copernicus EU-DEM, SRTM) · Sentinel-2 Land Cover, Impact Observatory / Esri · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OSM</a> / OpenMapTiles · NASA POWER · GEOGLOWS v2 · GloFAS v4 (Open-Meteo) · SoilGrids (ISRIC) · iSDAsoil · WHYMAP © BGR Hannover & UNESCO Paris · Reinecke 2023 (CC BY 4.0) · Global Soil Salinity Map, ISRIC / Ivushkin · LandMark / Global Forest Watch · Land Matrix (CC BY 4.0) · Eurostat · © EuroGeographics · Agenzia delle Entrate (CC BY 4.0)</p>`
}

// ---------- motore
let arcId = 0, arcNome = '', arcLuogo: { n: string; la: number; lo: number } | null = null
let w: Worker, zonaRic: Box, pRic: any, lottoDg: any = null
/** File preparati (falda e grandi contratti): incorporati nel file unico, accanto alla pagina in Argus Total */
const preparati = (async () => {
  const el = (k: string) => document.getElementById(k)?.textContent?.trim(), pr = <A>(f: () => Promise<A>) => f().catch(() => null)
  const [falda, terre] = await Promise.all([pr(async () => { const s = el('dfalda'); if (s) return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); const r = await fetch('/origin/falda.bin'); if (!r.ok) throw 0; return new Uint8Array(await r.arrayBuffer()) }), pr(async () => { const s = el('dterre'); if (s) return JSON.parse(s); const r = await fetch('/origin/terre.json'); if (!r.ok) throw 0; return r.json() })])
  return { falda, terre }
})()
function motore() {
  const io = w = new Worker(URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' })))
  preparati.then((d) => io.postMessage({ t: 'dati', d }))
  w.onerror = () => { libera(); avviso(t('Calcolo non riuscito'), 8000) }
  w.onmessage = (e) => {
    const m = e.data
    if (m.t === 'fase') { $('#fase').hidden = false; $('#fase b').textContent = t(m.testo); $('#fase i').style.width = m.p * 100 + '%' }
    if (m.t === 'errore') { libera(); if (lottoDg) { lottoDg.dg = undefined; if (ris?.lotti[sel] === lottoDg) $('#dighe').innerHTML = invasi(lottoDg); lottoDg = null } console.error(m.msg); avviso(t(/RETE|DEM|fetch|network|HTTP|timed? ?out/i.test(m.msg) ? 'Connessione assente o servizio dati non raggiungibile. Riprova.' : 'Calcolo non riuscito'), 9000) }
    if (m.t === 'fine') {
      libera(); sporco = false; ris = { ...m, raggio: pRic.raggio }; arcId = 0; arcNome = ''; mostraRis(); ris.lotti.forEach(valuta); risultati(); portate(); esitoAssist(); archivio()
    }
    if (m.t === 'dighe') { $('#fase').hidden = true; if (lottoDg) { const x = lottoDg; lottoDg = null; x.dg = m.siti; x.dgs = m.siti.length ? 0 : -1; if (ris?.lotti[sel] === x) { $('#dighe').innerHTML = invasi(x); disegnaSel() } } }
  }
}
/** Porta a schermo i risultati, appena calcolati o riaperti dall'archivio */
function mostraRis() {
  const m = ris; sel = -1; giro++
      for (const k in url) { URL.revokeObjectURL(url[k]); delete url[k] } for (const k in m.im) if (m.im[k]) url[k] = URL.createObjectURL(m.im[k])
      if (strato !== 'no' && !url[strato]) strato = 'no'
      document.body.classList.add('con'); disegnaRisultati(); metteStrato(); livelli(); risultati(); pannello('risultati'); map.fitBounds([[zonaRic.south, zonaRic.west], [zonaRic.north, zonaRic.east]], pad()); ris.lotti.forEach(scegliFonte);
}
function libera() { occupato = false; $('#fase').hidden = true; criteriBtn() }
function criteriBtn() { const b = $('#criteri .b1'); if (b) { b.dataset.a = occupato ? 'stop' : 'trova'; b.textContent = t(occupato ? 'Interrompi' : 'Trova terreni') } }
function trova(campi: any = null) {
  if (!zona) return avviso(t('Scegli prima la zona di ricerca.'))
  if (P.areaMax < P.areaMin) P.areaMax = P.areaMin; if (P.bacinoMax < P.bacinoMin) P.bacinoMax = P.bacinoMin
  scegliZona(false); const [a, b] = lati(zona); occupato = true; criteriBtn(); zonaRic = zona; pRic = { ...P }
  if (!campi) { punti = []; gPunti.clearLayers() }
  w.postMessage({ t: 'cerca', b: zona, p: { ...P, acqua: P.ord.includes('fiumi') ? P.acqua : P.ord.includes('quant') ? 'pref' : 'no', impluvi: P.ord.includes('impl') ? P.impluvi : P.ord.includes('quant') ? 'pref' : 'no', campi, margine: Math.max(3, P.distAcqua, Math.min(a, b) * 0.12) } })
  if (innerWidth < 860) pannello('')
}
function cercaDighe() {
  const x = ris.lotti[sel]; if (!x.cl || lottoDg || occupato) return
  lottoDg = x; x.dg = null; $('#dighe').innerHTML = invasi(x)
  const su = x.su, cn2 = su ? (su.sand > 65 ? 49 : su.clay > 38 ? 79 : 69) : 69
  w.postMessage({ t: 'dighe', geo: x.geo, p: { raggioM: P.raggioInvasi * 1000, hMax: P.hDiga, lungMax: 600, bacMinHa: 25, bacMaxKm2: Math.max(30, P.bacinoMax), cn2, pioggia: x.cl.rain, eto: x.cl.eto, perVolume: true } })
}

// ---------- esportazioni
function scarica(nome: string, testo: string | Blob, tipo: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([testo], { type: tipo })); a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000) }
function esportaFile(f: string, solo: boolean) {
  const L0 = (solo ? [sel] : ordinati().map((o: any) => o.i)).map((i: number) => ({ i, x: ris.lotti[i] })), nome = `argus-origin${solo ? '-lotto-' + (sel + 1) : ''}`
  const pr = ({ i, x }: any) => { const b = x.cl ? bilancio(x) : null; return { name: nomeP(i), ettari: +x.ha.toFixed(1), punteggio: +x.score.toFixed(1), pendenza_pct: +x.pend.toFixed(2), quota_min_m: Math.round(x.zMin), quota_max_m: Math.round(x.zMax), fonte: x.fiume ? x.fiume.nome || t(CLS[x.fiume.cls]) : '', fonte_dist_m: x.fiume?.dist ?? '', dislivello_med_m: x.fiume ? Math.round(x.fiume.alz ?? x.fiume.alzMed) : '', bacino_km2: x.impluvio ? +x.impluvio.km2.toFixed(1) : '', bacino_dist_m: x.impluvio?.dist ?? '', pivot: x.pivot.length, pivot_ha: Math.round(x.pivotHa), portata_media_m3s: x.fiume?.fl ? +x.fiume.fl.media.toFixed(2) : '', portata_magra_m3s: x.fiume?.fl ? +x.fiume.fl.min.toFixed(2) : '', portata_punta_m3s: b ? +b.punta.toFixed(3) : '', prelievo_su_magra_pct: b?.quota != null ? Math.round(b.quota) : '', fabbisogno_m3_ha: b ? Math.round(b.anno * 10) : '', fertilita: x.su?.fert != null ? Math.round(x.su.fert) : '', tessitura: x.su ? t(TESS[x.su.tess]) : '', suolo_wrb: x.su?.wrb || '', ph: x.su?.ph != null ? +x.su.ph.toFixed(1) : '', ...Object.fromEntries(ELEM.map(([k]) => [`${k}_mg_kg`, x.su?.el?.[k] != null ? +x.su.el[k].toFixed(1) : ''])), falda_prof_m: x.fal?.d != null ? Math.round(x.fal.d) : '', falda_ricarica_mm: x.fal?.c != null ? ACQR[x.fal.c] : '', falda_salata_pct: x.fal ? Math.round(x.fal.sal) : '', salinita_dS_m: x.sal?.ec != null ? +x.sal.ec.toFixed(1) : '', prezzo_eur_ha: prezzo(x) ? Math.round(prezzo(x)!.v) : '', terra_comunitaria_pct: x.pro && (x.pro.noto || x.pro.dir.length) ? Math.round(x.pro.dir.reduce((a: number, d: any) => a + d.pct, 0)) : '', contratto_vicino_km: x.pro?.con[0] ? +x.pro.con[0].km.toFixed(1) : '', ...Object.fromEntries(P.ord.map((k: string) => [`voto_${k}`, x.voto[k] == null || x.voto[k] !== x.voto[k] ? '' : Math.round(x.voto[k] * 100)])), lat: +x.lat.toFixed(6), lon: +x.lon.toFixed(6) } as any }
  if (f === 'GeoJSON') scarica(nome + '.geojson', JSON.stringify({ type: 'FeatureCollection', features: L0.map((o: any) => ({ type: 'Feature', properties: pr(o), geometry: o.x.geo })) }), 'application/geo+json')
  if (f === 'CSV') { const R = L0.map(pr), k = Object.keys(R[0]), sep = ';', v = (z: any) => (typeof z === 'number' ? String(z).replace('.', ',') : `"${String(z).replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"`); scarica(nome + '.csv', '\ufeff' + [k.join(sep), ...R.map((r: any) => k.map((q) => v(r[q])).join(sep))].join('\r\n'), 'text/csv') }
  if (f === 'KML') { const an = (r: any) => `<LinearRing><coordinates>${r.map((q: any) => q.join(',')).join(' ')}</coordinates></LinearRing>`; scarica(nome + '.kml', `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Argus Origin</name><Style id="l"><LineStyle><color>ff8ad946</color><width>2</width></LineStyle><PolyStyle><color>5046d98a</color></PolyStyle></Style>${L0.map((o: any) => { const p = pr(o); return `<Placemark><name>${esc(p.name)}</name><styleUrl>#l</styleUrl><description>${esc(Object.entries(p).slice(1).map(([a, b]) => `${a}: ${b}`).join('\n'))}</description><Polygon>${o.x.geo.coordinates.map((r: any, i: number) => (i ? `<innerBoundaryIs>${an(r)}</innerBoundaryIs>` : `<outerBoundaryIs>${an(r)}</outerBoundaryIs>`)).join('')}</Polygon></Placemark>` }).join('')}</Document></kml>`, 'application/vnd.google-earth.kml+xml') }
}

/** Punti da controllare sul posto: dove il lotto incontra l'acqua, l'impluvio piu' grande, gli sbarramenti trovati */
function verifica(x: any) {
  const o: any[] = [], f = x.fiume, v = (lat: number, lng: number, nome: string, nota: string, colore: string) => { if (Number.isFinite(lat) && Number.isFinite(lng)) o.push({ lat: +lat.toFixed(6), lng: +lng.toFixed(6), nome, nota, colore }) }
  if (f) v(f.lat ?? f.glat, f.lon ?? f.glon, `${t('Fonte d’acqua')}: ${f.nome || t(CLS[f.cls])}`, [`${t('Distanza')}: ${mt(f.dist)}`, `${t('Dislivello mediano')}: ${nf(f.alz ?? f.alzMed)} m`, f.fl ? `${t('Portata di magra')}: ${port(f.fl.min)}` : ''].filter(Boolean).join('\n'), '#2563eb')
  if (x.impluvio) v(x.impluvio.lat, x.impluvio.lon, t('Impluvio più grande'), `${t('Bacino')}: ${nf(x.impluvio.km2, 1)} km²\n${t('Distanza')}: ${mt(x.impluvio.dist)}`, '#7c3aed')
  ;(x.dg || []).forEach((d: any, i: number) => v(d.lat, d.lon, `${t('Diga')} ${String.fromCharCode(65 + i)}`, `${t('altezza acqua')}: ${nf(d.h)} m\n${t('lunghezza')}: ${nf(d.len)} m\n${t('Volume')}: ${nf(d.vol / 1e6, 2)} Mm³`, '#ea580c'))
  return o
}

/** Lotto verso Total o Campo; con una diga, Total la valuta con le sue regole e la apre nella simulazione */
function porta(i: number) {
  const x = ris.lotti[sel], f = x.fiume, d = i >= 0 ? x.dg?.[i] : null, n = d && x.cl ? mensile(x) : null, ha = x.pivotHa || x.ha
  aTotal({ t: 'lotto', ricerca: arcId && !(arc || []).find((a) => a.id === arcId)?.project_id ? arcId : undefined, nome: nomeP(sel), ha: x.ha, geo: x.geo, punti: verifica(x), nota: `Argus Origin · ${nf(x.ha)} ha · ${x.lat.toFixed(5)}, ${x.lon.toFixed(5)}${f ? ` · ${f.nome || t(CLS[f.cls])} ${mt(f.dist)}` : ''}`,
    ...(d ? { diga: { nome: String.fromCharCode(65 + i), asse: d.asseL, punto: [d.lon, d.lat], h: d.h, ha, kc: P.kc, eff: P.eff / 100, suolo: x.su ? (x.su.sand > 65 ? 'sand' : x.su.clay > 38 ? 'clay' : 'loam') : 'loam', mesi: n!.map((v) => Math.round(v * 10 * ha)) } } : {}) })
}
// ---------- pagina «Clima e colture»: la zona (centro) o il lotto scelto
let pag = '', ambito: 'zona' | 'lotto' = 'zona', colAp = '', giroCl = 0
const climaDi = () => (ambito === 'lotto' && sel >= 0 ? ris?.lotti[sel] : null), puntoCl = (x: any): [number, number] | null => (x ? [x.lat, x.lon] : zona ? [(zona.north + zona.south) / 2, (zona.east + zona.west) / 2] : null)
const serieCl = (p: [number, number]): Promise<Serie | null> => una(`s${p[0].toFixed(2)}|${p[1].toFixed(2)}`, () => serie(p[0], p[1]))
async function paginaClima() {
  const e = $('#climap'), x = climaDi(), p = puntoCl(x), g = ++giroCl, c = e.querySelector('.corpo'), y = c?.scrollTop || 0
  const testa = `<h2>${t('Clima e colture')}</h2>${sel >= 0 ? `<div class="seg"><button data-amb="zona" aria-pressed="${!x}">${t('Zona di ricerca')}</button><button data-amb="lotto" aria-pressed="${!!x}">${nomeL(sel)}</button></div>` : ''}`
  const metti = (h: string) => { e.innerHTML = `<div class="corpo">${testa}${h}</div>`; e.querySelector('.corpo')!.scrollTo(0, y) }
  if (!p) return metti(`<p class="nota">${t('Scegli prima la zona di ricerca.')}</p>`)
  const lento = setTimeout(() => { if (g === giroCl) metti(att()) }, 60), s = await serieCl(p); clearTimeout(lento); if (g !== giroCl) return
  metti(s ? corpoClima(s, p) : `<p class="avv">${t('Dati climatici non arrivati. Riprova.')}</p><button class="b2 lar" data-a="riprova">${t('Riprova')}</button>`)
}
const mese = (k: number, m: 'long' | 'narrow') => new Date(2023, k, 1).toLocaleDateString(loc(), { month: m })
/** Grafico a 12 mesi (o piu' voci): barre e linee sulla stessa scala */
function grafico(nomi: string[], barre: number[] | null, linee: [number[], string][], u: string, nota: (i: number) => string, opz: { alto?: number; zero?: boolean; passo?: number; soglia?: number } = {}) {
  const W = innerWidth < 860 ? 330 : 408, H = opz.alto || 110, x0 = 30, tutti = [...(barre || []), ...linee.flatMap((l) => l[0])], mx0 = Math.max(...tutti, 1), mn0 = opz.zero === false ? Math.min(0, ...tutti) : 0
  const gr = (mx0 - mn0) / 3, e = 10 ** Math.floor(Math.log10(gr)), st = [1, 2, 5, 10].map((v) => v * e).find((v) => v >= gr)!, mx = Math.ceil(mx0 / st) * st, mn = Math.floor(mn0 / st) * st, Y = (v: number) => H - (v - mn) / (mx - mn) * H, n = nomi.length, pw = (W - x0) / n, X = (i: number) => x0 + pw * (i + 0.5)
  let tacche = ''; for (let v = mn; v <= mx + st / 9; v += st) tacche += `<line class="gl" x1="${x0}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${x0 - 5}" y="${Y(v) + 4}" text-anchor="end">${nf(v)}</text>`
  return `<svg class="graf" dir="ltr" viewBox="0 -8 ${W} ${H + 28}" role="img" aria-label="${nomi.map((_, i) => nota(i)).join('; ')} ${u}">${tacche}${(barre || []).map((v, i) => `<rect x="${X(i) - pw * 0.34}" width="${pw * 0.68}" y="${Y(Math.max(0, v))}" height="${Math.max(0, Y(0) - Y(v))}" rx="${Math.min(2, pw / 5)}" fill="${opz.soglia != null && v < opz.soglia ? '#e0a33b' : '#3b8fe0'}"/>`).join('')}${linee.map(([a, c]) => `<polyline points="${a.map((v, i) => `${X(i)},${Y(v)}`).join(' ')}" fill="none" stroke="${c}" stroke-width="2.2" stroke-linejoin="round"/>`).join('')}${nomi.map((s, i) => `${i % (opz.passo || 1) ? '' : `<text x="${X(i)}" y="${H + 15}" text-anchor="middle">${s}</text>`}<rect x="${x0 + pw * i}" y="-8" width="${pw}" height="${H + 28}" fill="transparent"><title>${nota(i)}</title></rect>`).join('')}</svg>`
}
const voci = (q: [string, string][]) => `<p class="leg">${q.map(([a, c]) => `<span><i style="background:${c}"></i>${a}</span>`).join('')}</p>`
function corpoClima(s: Serie, p: [number, number]) {
  const m = medie(s), som = (a: number[]) => a.reduce((x, y) => x + y, 0), M12 = Array.from({ length: 12 }, (_, i) => mese(i, 'narrow')), pa = s.pioggia.map(som), secco = annoSecco(pa), a12 = (v: number[]) => som(v) / 12, A = '#e07b1a'
  const ko = colture(s, P.eff / 100, P.coltura, P.kc).sort((a, b) => +(b.k === P.coltura) - +(a.k === P.coltura) || Math.round(b.st.s * 20) - Math.round(a.st.s * 20) || a.medio - b.medio)
  return `<p class="nota">${p[0].toFixed(3)}, ${p[1].toFixed(3)} · ${nf(s.q)} m · ${s.anni[0]}–${s.anni[s.anni.length - 1]}</p><button class="b1" data-a="scaricaclima">${t('Scarica clima e colture')}</button>
  <h3>${t('Pioggia')} · ET₀ (mm)</h3>${grafico(M12, m.pioggia, [[m.eto, A]], 'mm', (i) => `${mese(i, 'long')}: ${t('Pioggia')} ${nf(m.pioggia[i])} mm · ET₀ ${nf(m.eto[i])} mm`)}${voci([[t('Pioggia'), '#3b8fe0'], ['ET₀', A]])}
  <h3>${t('Temperatura')} (°C)</h3>${grafico(M12, null, [[m.tmax, '#d9432f'], [m.T, '#5f7367'], [m.tmin, '#3b8fe0']], '°C', (i) => `${mese(i, 'long')}: ${nf(m.tmin[i], 1)} / ${nf(m.T[i], 1)} / ${nf(m.tmax[i], 1)} °C`, { alto: 90, zero: false })}${voci([[t('massima'), '#d9432f'], [t('media'), '#5f7367'], [t('minima'), '#3b8fe0']])}
  <dl>${riga(t('Pioggia'), nf(som(m.pioggia)) + ' mm')}${riga(t('Pioggia dell’anno secco (1 su 5)'), nf(secco) + ' mm')}${riga('ET₀', nf(som(m.eto)) + ' mm')}${riga(t('Temperatura media'), nf(a12(m.T), 1) + ' °C')}${riga(t('Umidità relativa'), nf(a12(m.rh)) + '%')}${riga(t('Vento a 2 m'), nf(a12(m.vento), 1) + ' m/s')}${riga(t('Radiazione solare'), nf(a12(m.rs), 1) + ' MJ/m²')}</dl>
  <h3>${t('Pioggia anno per anno')} (mm)</h3>${grafico(s.anni.map(String), pa, [], 'mm', (i) => `${s.anni[i]}: ${nf(pa[i])} mm`, { alto: 80, passo: 5, soglia: secco })}${voci([[t('anno secco'), '#e0a33b']])}
  <h3>${t('Colture')}</h3><p class="nota">${t('Dalla più adatta al clima; il fabbisogno è lordo, in m³ per ettaro.')}</p><ol class="coll">${ko.map((q) => {
    const ap = colAp === q.k, v = q.st.s * 100, me = q.st.da < 0 ? t('tutto l’anno') : `${mese(q.st.da, 'long')} – ${mese((q.st.da + q.st.mesi - 1) % 12, 'long')}`
    return `<li class="${ap ? 'ap' : ''}"><button data-col="${q.k}" aria-expanded="${ap}"><span class="pt" style="--c:${colP(v)}">${nf(v)}</span><span class="tx"><b>${t(q.c.n)}</b>${q.k === P.coltura ? ` <em class="ok">${t('scelta')}</em>` : ''}<small>${me} · ${nf(Math.round(q.medio / 10) * 10)} m³/ha</small></span></button>${ap ? `<dl>${riga(t('Fabbisogno anno medio'), nf(Math.round(q.medio / 10) * 10) + ' m³/ha')}${riga(t('Fabbisogno anno secco (1 su 5)'), nf(Math.round(q.secco / 10) * 10) + ' m³/ha')}${riga(t('Kc di punta'), nf(q.kc, 2))}${riga(t('Temperatura ottimale'), `${q.c.t[1]}–${q.c.t[2]} °C`)}${riga(`<span class="lc">${t('pH ottimale')}</span>`, `${nf(q.c.ph[0], 1)}–${nf(q.c.ph[1], 1)}`)}${riga(t('Tolleranza al sale'), `${nf(SALE[q.k][0], 1)} dS/m`)}</dl>${som(q.mesi) > 1 ? `<p class="lbl">${t('Fabbisogno irriguo')} (mm)</p>${grafico(M12, q.mesi, [], 'mm', (i) => `${mese(i, 'long')}: ${nf(q.mesi[i])} mm`, { alto: 64 })}` : ''}${q.k === P.coltura ? '' : `<button class="b2 lar" data-usa="${q.k}">${t('Usa come coltura di riferimento')}</button>`}` : ''}</li>` }).join('')}</ol>
  <p class="nota fin">${t('Medie di 30 anni da satellite e modelli (NASA POWER, celle di circa 50 km): per il progetto confrontale con una stazione vicina.')}</p>`
}
function usaColtura(k: string) { cambia('coltura', k); cambia('kc', COLT[k].kc); criteri(); if (ris) { const y = $('#risultati .corpo')?.scrollTop || 0; risultati(); $('#risultati .corpo')?.scrollTo(0, y) } }
// ---------- dati climatici in Excel: 30 anni, tutte le colture; della zona (centro) o di un lotto
let inClima = false
async function scaricaClima(x: any) {
  if (inClima) return; if (!x && !zona) return avviso(t('Scegli prima la zona di ricerca.'))
  const la = x ? x.lat : (zona!.north + zona!.south) / 2, lo = x ? x.lon : (zona!.east + zona!.west) / 2; inClima = true; avviso(t('Preparo i dati climatici') + '…', 0)
  try {
    const s = await serieCl([la, lo]); if (!s) throw 0
    const nome = x ? nomeP(ris.lotti.indexOf(x)) : t('Zona di ricerca'), som = (a: number[]) => a.reduce((p, c) => p + c, 0), L1 = ris && !x ? ordinati().filter((o: any) => o.x.cl).map(({ x: q, i }: any) => { const b = bilancio(q); return [nomeP(i), Math.round(q.ha), q.lat, q.lon, som(q.cl.T) / 12, b.pioggia, b.et, b.anno * 10, b.vol / 1e6] }) : null
    const b = await fileClima(s, { t, loc: loc(), rtl, titolo: `Argus Origin · ${t('Clima e colture')} · ${nome}`, lat: la, lon: lo, eff: P.eff / 100, coltura: P.coltura, kc: P.kc, lotti: L1, testaLotti: [t('Lotto'), `${t('Superficie')} (ha)`, 'Lat', 'Lon', `${t('Temperatura media')} (°C)`, `${t('Pioggia')} (mm)`, 'ET₀ (mm)', `${t('Fabbisogno irriguo')} (m³/ha)`, `${t('Acqua per il lotto')} (Mm³)`] })
    scarica(`argus-origin-clima${x ? '-lotto-' + (ris.lotti.indexOf(x) + 1) : ''}.xlsx`, b, b.type); avviso('')
  } catch { avviso(t('Dati climatici non arrivati. Riprova.'), 8000) } finally { inClima = false }
}

// ---------- barra in alto: gli stessi tasti di Argus Total
const TEND = ['#livelli', '#archivio', '#campana', '#mfile', '#mstru'], SCALA = () => +getComputedStyle(document.body).getPropertyValue('--ui-scale') || 1
/** una tendina alla volta, sotto il suo tasto */
function tendina(id: string, b?: HTMLElement) {
  for (const x of TEND) { const e = $(x), si = x === id && e.hidden; e.hidden = !si; if (si && b) { const r = b.getBoundingClientRect(), s = SCALA(), W = e.offsetWidth; e.style.left = innerWidth < 860 ? '' : `${Math.max(16, Math.min(innerWidth / s - W - 16, r.left / s - 6))}px` } }
  document.querySelectorAll('#cima :is([data-a=livelli],[data-a=archivio],[data-a=avvisi],[data-a=mfile],[data-a=mstru])').forEach((q: any) => q.setAttribute('aria-expanded', String(!$(q.dataset.a === 'avvisi' ? '#campana' : '#' + q.dataset.a).hidden)))
}
/** menu «File» e «Strumenti», come in Total e in Smart */
function menuBarra(id: string) {
  const mac = /Mac|iP/.test(navigator.platform), v = (a: string, l: string, off = false, k = '', on = false) => `<button role="menuitem" ${a} ${off ? 'disabled' : ''}><span>${esc(l)}</span>${on ? '<b>✓</b>' : ''}${k ? `<small>${mac ? '⌘' : 'Ctrl+'}${k}</small>` : ''}</button>`, no = !ris || occupato
  $(id).innerHTML = id === '#mfile'
    ? v('data-a="nuova"', t('Nuova ricerca'), occupato) + v('data-a="archivio"', `${t('Ricerche salvate')}…`) + v('data-a="aprifile"', `${t('Apri un file')}…`, occupato) + '<hr>' + v('data-a="salvasubito"', t('Salva la ricerca'), no, 'S') + (arcId ? v('data-a="salvanuova"', t('Salva come nuova'), no) : '') + v('data-a="salvafile"', t('Scarica il file'), no) + (INTERNA ? '<hr>' + v('data-a="importa"', `${t('Importa terreni')}…`, occupato) : '')
    : v('data-a="livelli"', t('Livelli e mappa di base')) + '<hr>' + [['righello', 'Misura distanze/aree'], ['cerchi', 'Simula pivot: cerchi dal centro'], ['quote', 'Profilo altimetrico / dislivelli (polilinea)']].map(([k, l]) => v(`data-att="${k}"`, t(l), false, '', attrezzi.attivo === k)).join('') + '<hr>' + v('data-a="prop"', t('Info campi'), false, '', pag === 'risultati')
  $(id).dir = rtl ? 'rtl' : 'ltr'
}
const attrezzi = strumenti(map, $('#misura'), nf, () => document.querySelectorAll('[data-att]').forEach((b: any) => b.setAttribute('aria-pressed', String(b.dataset.att === attrezzi.attivo))))
function pallini() {
  for (const [a, v] of [['avvisi', avvisi.length - visti], ['annulla', qui], ['rifai', passi.length - 1 - qui]] as [string, number][]) { const e = $(`[data-a=${a}] em`); e.hidden = a === 'avvisi' ? v < 1 : v < 2; e.textContent = v > 99 ? '99+' : String(v) }
  $('[data-a=annulla]').disabled = qui < 1; $('[data-a=rifai]').disabled = qui >= passi.length - 1
}
function campana() { $('#campana').innerHTML = `<div class="corpo"><h2>${t('Avvisi')}</h2>${avvisi.length ? `<ul>${avvisi.map((a) => `<li><small>${a.d.toLocaleTimeString(loc(), { hour: '2-digit', minute: '2-digit' })}</small> ${esc(a.s)}</li>`).join('')}</ul><button class="b2 lar" data-a="svuota">${t('Svuota')}</button>` : `<p class="nota">${t('Nessun avviso.')}</p>`}</div>` }
/** vista iniziale: i risultati o la zona scelta; senza zona, il mondo */
function casa() { esci(); if (sel >= 0) scegli(-1); const z = ris ? zonaRic : zona; z ? map.fitBounds([[z.south, z.west], [z.north, z.east]], pad()) : map.setView([20, 15], 3) }
function salvaSubito() { if (!ris) return avviso(t('Avvia una ricerca per poterla salvare.')); if (arcId) return void salvaArc(arcId); if ($('#archivio').hidden) tendina('#archivio', $('[data-a=archivio]')); elencoArc(); const n = $('#arcnome'); n?.focus(); n?.select() }

// annulla e rifai: criteri, ordine e zona
const foto = () => JSON.stringify({ P, zona }); let passi: string[] = [], qui = 0, tSegna: any, fermo = false
function registra() { clearTimeout(tSegna); tSegna = 0; const f = foto(); if (!passi.length) passi = [f]; else if (f !== passi[qui]) { passi = [...passi.slice(Math.max(0, qui - 98), qui + 1), f]; qui = passi.length - 1 } pallini() }
segna = () => { if (fermo) return; clearTimeout(tSegna); tSegna = setTimeout(registra, 500) }
const SUBITO = ['kc', 'eff', 'hDiga', 'raggioInvasi', 'magraMin', 'fabb', 'prezzoMax', 'prezzoNoto', 'ord']
function storia(d: number) {
  if (tSegna) registra(); const j = qui + d; if (j < 0 || j >= passi.length) return
  zonaSel = false; qui = j; const o = JSON.parse(passi[j]); P = o.P; zona = o.zona; fermo = true; store.set('argus-origin', P); segna(); fermo = false; disegnaZona(); criteri(); pallini()
  if (ris) { sporco = Object.keys(P).some((k) => !SUBITO.includes(k) && JSON.stringify(P[k]) !== JSON.stringify(pRic[k])) || [...P.ord].sort().join() !== [...pRic.ord].sort().join() || JSON.stringify(zona) !== JSON.stringify(zonaRic); ris.nuovo = P.ord.join() !== pRic.ord.join(); ris.lotti.forEach(scegliFonte); riclassifica() }
  if (pag === 'clima') paginaClima()
}
document.addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return; const k = e.key.toLowerCase(), i = e.target as any, scrive = /^(INPUT|TEXTAREA)$/.test(i.tagName) && !i.dataset.n && !/^(checkbox|radio|range)$/.test(i.type)
  if (k === 's') { e.preventDefault(); salvaSubito() } else if (!scrive && (k === 'z' || k === 'y')) { e.preventDefault(); storia(k === 'y' || e.shiftKey ? 1 : -1) }
})

document.addEventListener('keydown', (e) => { const m = ['#mfile', '#mstru'].map((x) => $(x)).find((x) => !x.hidden); if (!m || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return; e.preventDefault(); const l = [...m.querySelectorAll('button:not(:disabled)')] as HTMLElement[], i = l.indexOf(document.activeElement as any); l[(i + (e.key === 'ArrowDown' ? 1 : l.length - 1)) % l.length]?.focus() })
document.addEventListener('keydown', (e) => { if (zonaSel && (e.key === 'Delete' || e.key === 'Backspace') && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as any).tagName)) { e.preventDefault(); eliminaZona() } })

// ---------- archivio: salva, riapre, file .origin
/** ultima ricerca salvata o riaperta, suo nome, luogo cercato (per proporre il nome) */
let progetti: { id: number; uid: string; nome: string; cliente: string }[] = [], arcProg: string | null = null   // progetti del registro comune; scelta fatta prima di salvare
let arc: Riga[] | null = null, arcKo = false, arcOcc = false, arcRin = 0, arcVia = 0, arcFiltro = '', arcScritto = ''
const magazzino = INTERNA ? remoto(aTotal) : nelBrowser
function nomeProposto() {
  if (arcNome) return arcNome; if (!zonaRic) return ''
  const z = zonaRic, l = arcLuogo, dentro = l && l.la > z.south && l.la < z.north && l.lo > z.west && l.lo < z.east
  return `${dentro ? l!.n : `${((z.north + z.south) / 2).toFixed(2)}, ${((z.east + z.west) / 2).toFixed(2)}`}${pRic.coltura !== 'gen' ? ` · ${t(COLT[pRic.coltura].n)}` : ''}`
}
const pacco = (nome: string) => impacchetta({ nome, quando: new Date().toISOString(), zona: zonaRic, P, pRic, ordina, sporco, punti, luogo: arcLuogo, ris: { ...ris, pf: undefined } })
const nomeScritto = () => $('#arcnome')?.value.trim() || nomeProposto()
async function salvaArc(id: number) {
  if (!ris || arcOcc || occupato) return; const nome = nomeScritto().slice(0, 200), R0 = ris; arcOcc = true; archivio()
  try {
    const [a, b] = lati(zonaRic), r = await magazzino('salva', { id: id || undefined, name: nome, data: await pacco(nome), info: { lat: +((zonaRic.north + zonaRic.south) / 2).toFixed(4), lon: +((zonaRic.east + zonaRic.west) / 2).toFixed(4), km: [Math.round(a), Math.round(b)], n: ris.trovati, ha: Math.round(ris.haTot), col: pRic.coltura } })
    if (arcProg) await magazzino('collega', { id: r.id, name: arcProg }).catch(() => {}); arcProg = null
    if (ris === R0) { arcId = r.id; arcNome = r.name } avviso(t('Ricerca salvata.'))
  } catch (e) { console.error(e); avviso(t('Salvataggio non riuscito. Scarica il file per non perdere i risultati.'), 9000) } finally { arcOcc = false; arcScritto = ''; elencoArc() }
}
async function fileArc() { if (!ris) return; const n = nomeScritto(); try { scarica(`${n.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'ricerca'}.origin`, new Blob([await pacco(n)]), 'application/octet-stream') } catch (e) { console.error(e); avviso(t('Calcolo non riuscito')) } }
async function elencoArc() { arcKo = false; archivio(); try { [arc, progetti] = await Promise.all([magazzino('elenco'), INTERNA ? magazzino('progetti').catch(() => []) : []]) } catch { arcKo = true } archivio() }
async function apriArc(id: number) {
  if (arcOcc) return; const r = arc?.find((x) => x.id === id); arcOcc = true; archivio(); avviso(t('Apro la ricerca') + '…', 0)
  try { riapri(await spacchetta(await magazzino('apri', { id }))); arcId = id; arcNome = r?.name || ''; avviso('') } catch (e) { console.error(e); avviso(t('Archivio non raggiungibile: controlla la rete.'), 8000) } finally { arcOcc = false; archivio() }
}
async function eliminaArc(id: number) { arcVia = 0; try { await magazzino('elimina', { id }); if (arcId === id) arcId = 0 } catch { avviso(t('Archivio non raggiungibile: controlla la rete.'), 8000) } elencoArc() }
async function rinominaArc(id: number, name: string) { arcRin = 0; if (name.trim()) try { const r = await magazzino('rinomina', { id, name: name.trim().slice(0, 200) }); if (arcId === id) arcNome = r.name } catch { avviso(t('Archivio non raggiungibile: controlla la rete.'), 8000) } elencoArc() }
function riapri(d: any) {
  zonaSel = false
  if (occupato || lottoDg) { w.terminate(); motore(); lottoDg = null; libera() } attesa = false; esci()
  const ok = (p: any) => ({ ...DEF, ...p, ord: Array.isArray(p?.ord) ? p.ord.filter((k: string) => CRIT.some((c) => c[0] === k)) : [...ORD0], coltura: COLT[p?.coltura] ? p.coltura : 'gen' })
  P = ok(d.P); pRic = ok(d.pRic || d.P); if (!P.ord.length) P.ord = [...ORD0]; zona = zonaRic = d.zona; ordina = d.ordina || 'score'; sporco = !!d.sporco; ris = d.ris; arcLuogo = d.luogo || null; arcId = 0; arcNome = d.nome || ''; arcScritto = ''; ambito = 'zona'
  store.set('argus-origin', P); segna(); mettePunti(d.punti || []); disegnaZona(); criteri(); mostraRis(); portate()
}
$('#filearc').onchange = async (e: any) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return
  try { const d = await spacchetta(await f.arrayBuffer()); d.nome ||= f.name.replace(/\.origin$/i, ''); riapri(d); archivio() } catch (x) { console.error(x); avviso(t('File non valido: serve una ricerca di Argus Origin (.origin).'), 8000) }
}
function archivio() {
  const e = $('#archivio'), at = document.activeElement as any, fuoco = at && e.contains(at) ? at.id : '', y = e.querySelector('.corpo')?.scrollTop || 0, q = arcFiltro.toLowerCase(), L1 = (arc || []).filter((r) => r.name.toLowerCase().includes(q)), dis = arcOcc || occupato ? 'disabled' : ''
  const data = (s: string) => new Date(s).toLocaleString(loc(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }), ic = (p: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${p}"/></svg>`
  e.innerHTML = `<div class="corpo"><h2>${t('Archivio')}</h2>
  ${ris ? `<label class="lbl" for="arcnome">${t('Nome della ricerca')}</label><input id="arcnome" maxlength="200" autocomplete="off" value="${esc(arcScritto || nomeProposto())}">${INTERNA && progetti.length ? `<label class="lbl" for="arcprog">${esc(testiOspite.prog)}</label><select id="arcprog"><option value="">${esc(testiOspite.no)}</option>${progetti.map((p) => `<option value="${p.uid}" ${(arcProg ?? progetti.find((x) => x.id === (arc || []).find((a) => a.id === arcId)?.project_id)?.uid) === p.uid ? 'selected' : ''}>${esc([p.cliente, p.nome].filter(Boolean).join(' · '))}</option>`).join('')}</select>` : ''}<button class="b1" data-a="salva" ${dis}>${t(arcId ? 'Aggiorna la ricerca salvata' : 'Salva la ricerca')}</button>
  <div class="due">${arcId ? `<button class="b2" data-a="salvanuova" ${dis}>${t('Salva come nuova')}</button>` : ''}<button class="b2" data-a="salvafile">${t('Scarica il file')}</button></div>` : `<p class="nota">${t('Avvia una ricerca per poterla salvare.')}</p>`}
  <button class="b2 lar" data-a="aprifile" ${arcOcc ? 'disabled' : ''}>${t('Apri un file')} (.origin)</button>
  <div class="fin"><h2>${t('Ricerche salvate')}</h2><p class="nota">${t(INTERNA ? 'Le vede tutta la tua organizzazione, da qualunque dispositivo.' : 'Restano in questo browser: scarica il file per averne una copia.')}</p>
  ${arc && arc.length > 6 ? `<input id="arccerca" autocomplete="off" placeholder="${t('Cerca')}" aria-label="${t('Cerca')}" value="${esc(arcFiltro)}">` : ''}
  ${arcKo ? `<p class="avv">${t('Archivio non raggiungibile: controlla la rete.')}</p><button class="b2" data-a="elencoarc">${t('Riprova')}</button>` : !arc ? '<p class="nota">…</p>' : !arc.length ? `<p class="nota">${t('Nessuna ricerca salvata.')}</p>` : `<ol class="arc">${L1.map((r) => { const i = r.info || ({} as any)
    if (arcRin === r.id) return `<li><form id="arcrin" data-id="${r.id}"><input maxlength="200" value="${esc(r.name)}" aria-label="${t('Nome della ricerca')}"><button class="b2">${t('Salva')}</button></form></li>`
    return `<li class="${r.id === arcId ? 'qui' : ''}"><button class="tx" data-apri="${r.id}" ${arcOcc ? 'disabled' : ''}><b data-nc>${esc(r.name)}</b><small>${i.km ? `${nf(i.km[0])} × ${nf(i.km[1])} km · ` : ''}${i.n != null ? `${nf(i.n)} ${t('lotti')} · ${nf(i.ha)} ha` : ''}</small><small>${data(r.updated_at)}${r.author ? ` · ${esc(r.author)}` : ''}</small>${r.project_id ? `<small class="prg">${esc((() => { const p = progetti.find((x) => x.id === r.project_id); return p ? [p.cliente, p.nome].filter(Boolean).join(' · ') : '' })())}</small>` : ''}</button>${arcVia === r.id ? `<span class="via"><button class="mini rosso" data-elimsi="${r.id}">${t('Elimina')}</button><button class="mini" data-annulla="1">${t('Annulla')}</button></span>` : `<button class="ind" data-rin="${r.id}" title="${t('Rinomina')}" aria-label="${t('Rinomina')}: ${esc(r.name)}">${ic('M4 20h4L19 9l-4-4L4 16z')}</button><button class="ind" data-elim="${r.id}" title="${t('Elimina')}" aria-label="${t('Elimina')}: ${esc(r.name)}">${ic('M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13')}</button>`}</li>` }).join('')}</ol>`}</div></div>`
  e.querySelector('.corpo')!.scrollTop = y
  const nm = $('#arcnome'); if (nm) nm.oninput = () => { arcScritto = nm.value }
  const ap = $('#arcprog'); if (ap) ap.onchange = () => { if (arcId) { arcProg = null; magazzino('collega', { id: arcId, name: ap.value }).then(elencoArc, () => avviso(t('Archivio non raggiungibile: controlla la rete.'), 8000)) } else arcProg = ap.value }
  const ce = $('#arccerca'); if (ce) ce.oninput = () => { arcFiltro = ce.value; archivio() }
  const rn = $('#arcrin'); if (rn) { rn.onsubmit = (v: Event) => { v.preventDefault(); rinominaArc(+rn.dataset.id, rn.querySelector('input').value) } }
  if (fuoco) { const f = document.getElementById(fuoco) as any; f?.focus({ preventScroll: true }); if (f?.value) f.setSelectionRange?.(f.value.length, f.value.length) }
}

// ---------- informazioni e assistente (in basso a destra, come in Ceres)
type Voce = { io?: string; righe?: () => string; prima?: { P: any; zona: Box | null } }
const dialogo: Voce[] = []; let attesa = false
function apri(id: string, si = $(id).hidden) { $(id).hidden = !si; document.querySelectorAll(`#aiuti [data-a=${id.slice(1)}]`).forEach((b) => b.setAttribute('aria-expanded', String(si))); if (si && id === '#assist') { scriviDialogo(); $('#fassist textarea').focus({ preventScroll: true }) } }
function scriviDialogo() {
  const ult = dialogo.reduce((a, v, i) => (v.prima ? i : a), -1)
  $('#dialogo').innerHTML = `<p class="lei">${t('Scrivi che terreno cerchi: luogo, coltura, superficie, distanza dall’acqua, pendenza e cosa conta di più. Origin imposta zona e criteri, avvia la ricerca e ti dice cosa ha capito.')}</p>${dialogo.map((v, i) => (v.io ? `<p class="io">${esc(v.io)}</p>` : `<div class="lei">${v.righe!()}${i === ult ? `<button class="testo" data-a="prima">${t('Torna a prima')}</button>` : ''}</div>`)).join('')}`
  $('#dialogo').scrollTop = dialogo.length ? 1e6 : 0
}
const dice = (righe: () => string, prima?: Voce['prima']) => { dialogo.push({ righe, prima }); scriviDialogo() }
const luoghi = async (q: string) => { const g = async (l: string) => (await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=10&language=${l}`)).json()).results || []; return (await g(lang)) as any[] }
$('#fassist').onsubmit = (e: Event) => { e.preventDefault(); const a = $('#fassist textarea'), s = a.value.trim(); if (s && !inAssist) { a.value = ''; assisti(s) } }
$('#fassist textarea').onkeydown = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#fassist').requestSubmit() } }
let inAssist = false
async function assisti(s: string) {
  dialogo.push({ io: s }); scriviDialogo(); inAssist = true
  try {
    const c = capisci(s), prima = { P: { ...P, ord: [...P.ord], tess: [...P.tess] }, zona }, no = [...c.no], r: (() => string)[] = [], voce = (k: string, v: () => string) => r.push(() => `<li><span>${t(k)}</span> <b>${v()}</b></li>`)
    // luogo: se c'e' anche il paese, serve a scegliere fra gli omonimi
    let grande = false, rete = false, posto: any = null, nomi2: [string, any[]][] = []
    try { nomi2 = await Promise.all(c.luogo.slice(0, 4).map(async (q) => [q, await luoghi(q)] as [string, any[]])) } catch { rete = true }
    const paese = nomi2.map(([, x]) => x[0]).find((x) => x && /^PCL/.test(x.feature_code))
    for (const [q, x] of nomi2) { if (!x.length) { no.push(q); continue } if (x[0] === paese) continue; const v = (paese && x.find((z) => z.country_code === paese.country_code)) || x[0]; if (!posto) posto = v }
    if (!posto && paese) { grande = true; map.setView([paese.latitude, paese.longitude], 6) }
    if (posto) {
      const l = Math.min(390, Math.max(4, c.lato || 60)), dy = l / 2 / 110.57, dx = l / 2 / (111.32 * Math.cos(posto.latitude * Math.PI / 180)), b = L.latLngBounds([[posto.latitude - dy, posto.longitude - dx], [posto.latitude + dy, posto.longitude + dx]])
      arcLuogo = { n: posto.name, la: posto.latitude, lo: posto.longitude }; metti(b); map.fitBounds(b, pad()); voce('Zona di ricerca', () => `${esc([posto.name, posto.country].filter(Boolean).join(', '))} · ${nf(l)} × ${nf(l)} km`)
    }
    if (c.coltura) { const k = c.coltura; P.coltura = k; P.kc = COLT[k].kc; voce('Coltura di riferimento', () => t(COLT[k].n)) }
    for (const k in c.val) { const q = LIM[k], v = Math.min(q[4], Math.max(q[3], c.val[k])); P[k] = v; r.push(() => `<li><span>${t(k === 'distAcqua' ? 'Vicinanza all’acqua' : k === 'distImpluvi' ? 'Impluvi e bacini' : q[1]).replace(/\s*[（(].*/, '')}</span> <b>${nf(v, v % 1 ? 1 : 0)} ${q[2]}</b></li>`) }
    if (P.areaMax < P.areaMin) c.val.areaMin != null ? (P.areaMax = P.areaMin) : (P.areaMin = P.areaMax)
    if (P.bacinoMax < P.bacinoMin) c.val.bacinoMin != null ? (P.bacinoMax = P.bacinoMin) : (P.bacinoMin = P.bacinoMax)
    if (P.pendIdeale > P.pendMax) P.pendIdeale = P.pendMax
    if (c.prio.length) { P.ord = [...c.prio, ...P.ord.filter((k: string) => !c.prio.includes(k))]; voce('Ordine di importanza', () => c.prio.map((k, i) => `${i + 1}. ${nomeC(k)}`).join(' · ')) }
    const capito = r.length > 0; if (capito) { store.set('argus-origin', P); if (ris) sporco = true; criteri(); risultati() }
    const zona0 = !!zona || grande, parte = capito && !!zona && !grande
    dice(() => `${capito ? `<ul>${r.map((f) => f()).join('')}</ul>` : ''}${no.length || (!capito && !grande && !rete) ? `<p>${t('Non ho capito')}: <b>${esc((no.length ? no : [s]).join(', '))}</b></p>` : ''}${grande ? `<p>${t('Luogo troppo grande: scrivi una città o disegna il riquadro.')}</p>` : ''}${rete ? `<p>${t('Connessione assente o servizio dati non raggiungibile. Riprova.')}</p>` : ''}${capito && !zona0 ? `<p>${t('Scegli prima la zona di ricerca.')}</p>` : ''}`, capito ? prima : undefined)
    if (parte) { if (occupato) { w.terminate(); motore(); lottoDg = null; libera() } attesa = true; trova() }
  } finally { inAssist = false }
}
function esitoAssist() {
  if (!attesa) return; attesa = false
  const n = ris.trovati, ha = ris.haTot
  dice(() => `<p><b>${n ? `${nf(n)} ${t('lotti trovati')} · ${nf(ha)} ha` : t('Nessun lotto risponde a tutti i criteri.')}</b></p>`); if (innerWidth < 860) apri('#assist', false)
}
function primaAssist() {
  const v = [...dialogo].reverse().find((q) => q.prima); if (!v) return
  if (occupato) { w.terminate(); motore(); lottoDg = null; libera() } attesa = false
  P = v.prima!.P; zona = v.prima!.zona; store.set('argus-origin', P); segna(); v.prima = undefined; disegnaZona(); if (ris) sporco = true; criteri(); risultati(); if (pag === 'clima') paginaClima()
  dice(() => `<p>${t('Zona e criteri sono tornati com’erano.')}</p>`)
}

// ---------- comandi
/** Menu a destra: una pagina alla volta, un secondo clic la chiude. Su telefono e' la barra in basso e comprende i criteri */
function pannello(v: string) {
  vista = v; if (v !== 'criteri') pag = v; document.body.dataset.v = v; document.body.dataset.p = pag
  document.querySelectorAll('[data-tab]').forEach((b: any) => b.setAttribute('aria-pressed', String(b.dataset.tab === (innerWidth < 860 ? vista : pag)))); $('.prop').setAttribute('aria-pressed', String(pag === 'risultati')); if (pag === 'clima') paginaClima()
}
function premiMenu(v: string) { if (innerWidth < 860) return pannello(vista === v ? '' : v); pannello(pag === v ? '' : v) }
function esci() { if (disegno) fineDisegno(); tendina(''); legenda(); $('#luoghi').innerHTML = '' }
document.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; const c = disegno || zonaSel || attrezzi.attivo || TEND.some((x) => !$(x).hidden) || $('#luoghi').innerHTML || !$('#assist').hidden || !$('#info').hidden; apri('#assist', false); apri('#info', false); esci(); scegliZona(false); attrezzi.spegni(); (document.activeElement as any)?.blur?.(); if (!c) { if (sel >= 0) scegli(-1); else if (pag && innerWidth >= 860) pannello('') } })
document.addEventListener('click', (e: any) => {
  if (!e.target.closest('#fcerca')) $('#luoghi').innerHTML = ''
  if (e.target.id !== 'filearc' && e.target.isConnected && !TEND.some((x) => e.target.closest(x)) && !e.target.closest('[data-a=livelli],[data-a=archivio],[data-a=avvisi],[data-a=salvasubito],[data-a=mfile],[data-a=mstru]') && TEND.some((x) => !$(x).hidden)) { tendina(''); legenda() }
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset; if (b.closest('.menuv')) { tendina(''); legenda() }
  if (d.seg) { cambia(d.seg, d.seg === 'dettaglio' ? +d.v : d.v); b.parentNode.querySelectorAll('button').forEach((q: any) => q.setAttribute('aria-pressed', String(q === b))) }
  if (d.l) scegli(+d.l)
  if (d.su) { sposta(d.su, -1); $(`[data-su=${d.su}]:not(:disabled), [data-giu=${d.su}]`)?.focus() } if (d.giu) { sposta(d.giu, 1); $(`[data-giu=${d.giu}]:not(:disabled), [data-su=${d.giu}]`)?.focus() }
  if (d.via) riordina(P.ord.filter((k: string) => k !== d.via)); if (d.piu) riordina([...P.ord, d.piu])
  if (d.porta) porta(+d.porta)
  if (d.amb) { ambito = d.amb; paginaClima() }
  if (d.col) { colAp = colAp === d.col ? '' : d.col; paginaClima().then(() => $(`[data-col="${d.col}"]`)?.focus({ preventScroll: true })) }
  if (d.usa) usaColtura(d.usa)
  if (d.apri) apriArc(+d.apri)
  if (d.rin) { arcRin = +d.rin; arcVia = 0; archivio(); const q = $('#arcrin input'); q.focus(); q.select() } if (d.annulla) { arcRin = arcVia = 0; archivio() }
  if (d.elim) { arcVia = +d.elim; arcRin = 0; archivio(); $(`[data-elimsi]`)?.focus() }
  if (d.elimsi) eliminaArc(+d.elimsi)
  if (d.d) { const x = ris.lotti[sel], q = x.dg[+d.d]; x.dgs = x.dgs === +d.d ? -1 : +d.d; $('#dighe').innerHTML = invasi(x); $(`[data-d="${d.d}"]`)?.focus(); map.fitBounds(L.latLngBounds([...q.lago, ...q.asse].map((z: any) => [z[1], z[0]])).pad(0.5), pad()) }
  if (d.esp) esportaFile(d.esp, !!d.solo)
  if (d.base) { map.removeLayer(basi[sfondo]); sfondo = d.base; basi[sfondo].addTo(map).bringToBack(); sfondo === 'sat' && etich ? nomi.addTo(map) : nomi.remove(); livelli() }
  if (d.att) { if (disegno) fineDisegno(); scegliZona(false); attrezzi.metti(d.att as any); if (innerWidth < 860 && attrezzi.attivo) pannello('') }
  if (d.uni) unita(d.uni === 'i')
  if (d.tab) premiMenu(d.tab)
  switch (d.a) {
    case 'disegna': avviaDisegno(); break
    case 'gps': dove(); break
    case 'modificazona': scegliZona(true); if (zona) map.fitBounds(quadro(zona), pad()); break
    case 'finezona': scegliZona(false); break
    case 'eliminazona': eliminaZona(); break
    case 'riprendi': riprendi(); break
    case 'salva': salvaArc(arcId); break
    case 'salvanuova': salvaArc(0); break
    case 'salvafile': fileArc(); break
    case 'aprifile': $('#filearc').click(); break
    case 'elencoarc': elencoArc(); break
    case 'info': apri('#info'); break
    case 'assist': apri('#assist'); break
    case 'prima': primaAssist(); break
    case 'vista': metti(map.getBounds()); break
    case 'trova': trova(); break
    case 'stop': w.terminate(); motore(); if (lottoDg) { lottoDg.dg = undefined; lottoDg = null } libera(); break
    case 'reset': P = { ...DEF, ord: [...ORD0] }; store.set('argus-origin', P); if (ris) sporco = true; criteri(); risultati(); break
    case 'importa': aTotal({ t: 'importa' }); break
    case 'total': aTotal({ t: 'chiudi' }); break
    case 'porta': porta(-1); break
    case 'scaricaclima': scaricaClima(climaDi()); break
    case 'climal': ambito = 'lotto'; pannello('clima'); $('#climap .corpo')?.scrollTo(0, 0); break
    case 'riprova': paginaClima(); break
    case 'indietro': scegli(-1); break
    case 'dighe': cercaDighe(); break
    case 'mfile': case 'mstru': { const id = '#' + d.a; menuBarra(id); tendina(id, b); legenda(); if (!$(id).hidden) $(`${id} button:not(:disabled)`)?.focus({ focusVisible: false } as any); break }
    case 'nuova': iniziale(); break
    case 'campo': aTotal({ t: 'campo' }); break
    case 'utente': aTotal({ t: 'utente' }); break
    case 'livelli': tendina('#livelli', $('#cima [data-a=livelli]')); legenda(); break
    case 'archivio': tendina('#archivio', $('#cima [data-a=archivio]')); if (!$('#archivio').hidden) elencoArc(); break
    case 'avvisi': tendina('#campana', b); if (!$('#campana').hidden) { visti = avvisi.length; campana(); pallini() } break
    case 'svuota': avvisi.length = visti = 0; campana(); pallini(); break
    case 'salvasubito': salvaSubito(); break
    case 'casa': casa(); break
    case 'prop': premiMenu('risultati'); break
    case 'annulla': storia(-1); break
    case 'rifai': storia(1); break
    case 'cancmis': attrezzi.cancella(); break
    case 'piu': map.zoomIn(); break
    case 'meno': map.zoomOut(); break
  }
})
document.addEventListener('change', (e: any) => { if (e.target.id === 'etich') { etich = e.target.checked; etich ? nomi.addTo(map) : nomi.remove() } if (e.target.dataset?.s) { cambia(e.target.dataset.s, e.target.value); if (e.target.dataset.s === 'coltura') { cambia('kc', COLT[P.coltura].kc); const k = $('[data-n=kc]'); if (k) k.value = scrivi(String(P.kc)) } } if (e.target.name === 'str') { strato = e.target.value; metteStrato() } const m = e.target.dataset?.m; if (m) { mostra[m] = e.target.checked; if (m === 'catasto') e.target.checked ? catasto.addTo(map) : catasto.remove(); else disegnaRisultati() } })
function tutto() {
  document.documentElement.lang = lang; criteri(); risultati(); livelli(); legenda(); archivio(); if (pag === 'clima') paginaClima()
  for (const [k, n] of [['criteri', 'Criteri'], ['risultati', 'Info campi'], ['clima', 'Clima e colture']]) { const e = $(`[data-tab=${k}] span`), num = ({ risultati: 1, clima: 2 } as any)[k]; e.innerHTML = `${num ? `<i>${num}</i>` : ''}${t(n)}`; e.classList.toggle('lun', t(n).split(' ').some((x) => x.length > 11)) } for (const e of ['#fcerca', '#info', '#assist', '#criteri', '#risultati', '#climap', '#archivio', '#menu', '#livelli', '#legenda', '#avviso', '#fase']) $(e).dir = rtl ? 'rtl' : 'ltr'; etBarra(); const et = (s: string, v: string) => document.querySelectorAll(s).forEach((x: any) => { x.title = v; x.setAttribute('aria-label', v) })
  et('#aiuti [data-a=info]', t('Informazioni')); et('#aiuti [data-a=assist], #assist', t('Assistente di ricerca')); $('#assist').title = ''; et('#assist header button', t('Chiudi')); $('#assist header b').textContent = t('Assistente di ricerca')
  $('#info span').textContent = t('I risultati sono stime a scopo di progettazione preliminare e non sostituiscono la verifica di un tecnico qualificato. Dati da confermare sul campo.'); $('#fassist .b1').textContent = t('Trova terreni'); const ta = $('#fassist textarea'); ta.placeholder = t('es. mais vicino a Parakou, almeno 500 ha, fiume entro 3 km, pendenza max 2%, prima acqua e fertilità'); ta.setAttribute('aria-label', t('Assistente di ricerca')); scriviDialogo()
  const q = $('#q'); q.placeholder = t('Indirizzo o coordinate GPS (lat, lon)'); q.setAttribute('aria-label', q.placeholder); $('#vai').textContent = t('Cerca'); const g = $('[data-a=gps]'); g.title = t('Usa la mia posizione (GPS)'); g.setAttribute('aria-label', g.title)
  const bl = $('#lingua'); bl.setAttribute('aria-label', t('Lingua')); bl.innerHTML = LINGUE.map(([c, n]) => `<option value="${c}" ${c === lang ? 'selected' : ''}>${n}</option>`).join(''); bl.onchange = () => { setLang(bl.value); tutto(); if (INTERNA) aTotal({ t: 'lingua', lang: bl.value }); else store.set('argus-origin-lingua', bl.value) }
  const bt = $('.tot'); if (bt) { const v = t(CAMPO ? 'Torna a Campo' : 'Torna a Total'); bt.title = v; bt.setAttribute('aria-label', v); $('.tot .lungo').textContent = v; $('.tot .corto').textContent = CAMPO ? 'Campo' : 'Total' }
}
// Arabo: numero e unita' restano uniti e da sinistra a destra dentro il testo da destra a sinistra
const N1 = '-?\\d+(?:[.,\\u00a0\\u202f]\\d+)*', MIS = new RegExp(`\\u2066?(${N1}(?:,? ?[–×]? ?${N1})*(?:\\s?(?:m³\\/s|m³\\/ha|€\\/ha|dS\\/m|MJ\\/m²|m\\/s|°C|Mm³|mi²|km²|m³|mm|km|ha|ac|ft|mi|m(?!\\p{L})|%))?)\\u2069?`, 'gu')
const isola = (n: Node) => { if (n.nodeType === 3) { const v = n.nodeValue!, w = v.replace(MIS, (_, q) => `\u2066${q.replace(/\s(?=\D+$)/, '\u00a0')}\u2069`); if (w !== v) n.nodeValue = w } else if (!/^(SELECT|INPUT|SCRIPT)$/.test(n.nodeName)) n.childNodes.forEach(isola) }
const NUM = '-?\\d+(?:[.,\\u00a0\\u202f]\\d+)*', CONV = new RegExp(`(${NUM})(?:(\\s?[–×]\\s?)(${NUM}))?(\\s?)(km²|km|ha|m)(?![\\p{L}²³/])`, 'gu')
const numero = (x: string) => +x.split(SG()).join('').replace(/[\u00a0\u202f]/g, '').replace(SD(), '.')
/** «1.350 ha» diventa «3.336 ac»: si lavora sul testo mostrato. Restano com'erano i nomi dati dall'utente e cio' che ha scritto */
function converti(n: Node) {
  if (n.nodeType === 3) {
    const v = n.nodeValue!; if (!/\d/.test(v) || n.parentElement?.closest('.io,[data-nc]')) return
    const c = (x: string, u: string) => { const q = numero(x) * IMP[u][0]; return Number.isFinite(q) ? nf(q, Math.abs(q) < 10 || (x.includes(SD()) && Math.abs(q) < 1000) ? 1 : 0) : x }
    const w1 = v.replace(CONV, (_, a, sep, b, sp, u) => c(a, u) + (b ? sep + c(b, u) : '') + (sp || ' ') + IMP[u][1]); if (w1 !== v) n.nodeValue = w1
  } else if (!/^(SELECT|INPUT|TEXTAREA|SCRIPT)$/.test(n.nodeName)) n.childNodes.forEach(converti)
}
function unita(i: boolean) { if (i === imperiale) return; imperiale = i; store.set('argus-origin-unita', i ? 'i' : 'm'); const y = $('#criteri .corpo').scrollTop, r = $('#risultati .corpo')?.scrollTop || 0; tutto(); disegnaRisultati(); $('#criteri .corpo').scrollTop = y; $('#risultati .corpo')?.scrollTo(0, r) }
function etBarra() {
  const mac = /Mac|iP/.test(navigator.platform), e = (q: string, v: string) => document.querySelectorAll(q).forEach((b: any) => { b.title = v; b.setAttribute('aria-label', v) })
  e('#cima [data-a=casa]', t('Vista iniziale')); e('[data-a=annulla]', `${t("Annulla l'ultima operazione")} (${mac ? '⌘Z' : 'Ctrl+Z'})`); e('[data-a=rifai]', `${t("Rifai l'operazione annullata")} (${mac ? '⇧⌘Z' : 'Ctrl+Y'})`); e('[data-a=avvisi]', t('Avvisi')); e('#cima [data-a=livelli]', t('Livelli e mappa di base'))
  e('[data-att=righello]', t('Misura distanze/aree')); e('[data-att=cerchi]', t('Simula pivot: cerchi dal centro')); e('[data-att=quote]', t('Profilo altimetrico / dislivelli (polilinea)')); e('[data-a=salvasubito]', `${t('Salva la ricerca')} (${mac ? '⌘S' : 'Ctrl+S'})`); e('[data-a=archivio]', t('Archivio')); for (const [a, l] of [['mfile', 'File'], ['archivio', 'Archivio'], ['mstru', 'Strumenti']]) { const x = $(`#cima [data-a=${a}]`); x.title = ''; x.querySelector('span').textContent = t(l); x.setAttribute('aria-label', t(l)) } e('#cima [data-a=utente]', t('Il tuo account')); e('#cima [data-a=campo]', 'Argus Campo'); e('.prop', t('Info campi'))
  const su = $('#sistema'); su.setAttribute('aria-label', t('Unità di misura')); su.options[0].textContent = t('Metrico'); su.options[1].textContent = t('Imperiale'); su.value = imperiale ? 'i' : 'm'; su.onchange = () => unita(su.value === 'i'); document.querySelectorAll('[data-uni]').forEach((b: any) => b.setAttribute('aria-pressed', String((b.dataset.uni === 'i') === imperiale))); attrezzi.ridisegna(); pallini()
}
new MutationObserver((l) => { if (imperiale) l.forEach((m) => m.addedNodes.forEach(converti)); if (rtl) l.forEach((m) => m.addedNodes.forEach(isola)) }).observe(document.body, { childList: true, subtree: true })
setLang(INTERNA ? (new URLSearchParams(location.search).get('lang') || 'it') : store.get('argus-origin-lingua') || 'it'); motore(); tutto()
// dentro Argus Total il logo apre il menu dei programmi (lo mostra Total)
if (INTERNA && !CAMPO) { const l = $('#cima .logo'); l.querySelector('small').textContent = 'NABU ▾'; l.addEventListener('click', (e: Event) => { e.stopPropagation(); aTotal({ t: 'programmi' }) }) }
if (INTERNA) addEventListener('message', (e) => { if (e.origin !== location.origin || e.source !== window.parent || e.data?.app !== 'argus-total') return; if (e.data.t === 'lingua' && e.data.lang !== lang) { setLang(e.data.lang); tutto() } if (e.data.t === 'campi') importa(e.data); if (e.data.t === 'apertura') iniziale(); if (e.data.t === 'riprendi') apriArc(+e.data.id); if (e.data.t === 'archivio') risposta(e.data) })
; pannello('criteri')
// si parte sempre senza zona; una zona passata per questa sola apertura (prove automatiche) vale una volta
let z0: any = null; try { localStorage.removeItem('argus-origin-zona'); z0 = JSON.parse(sessionStorage.getItem('argus-origin-zona') || 'null'); sessionStorage.removeItem('argus-origin-zona') } catch { /* privato */ }
if (z0 && Number.isFinite(z0.west)) { zona = z0; disegnaZona(); testoZona(); map.fitBounds([[z0.south, z0.west], [z0.north, z0.east]], pad()) }
registra()
