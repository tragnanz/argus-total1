import L from 'leaflet'
import { t, lang, rtl, locale, migliaia, decimale, LINGUE, setLang } from './i18n'
import * as C from './calc'
import { geoglows } from './geoglows'
declare const WORKER_SRC: string
const INTERNA = !document.getElementById('idx')   // pagina interna di Argus Total (iframe) o file unico
const CAMPO = new URLSearchParams(location.search).get('host') === 'campo'   // aperta dal telefono, in Argus Campo
const aTotal = (m: any) => window.parent.postMessage({ app: 'argus-origin', ...m }, location.origin)
const $ = <T extends HTMLElement = any>(s: string, r: ParentNode = document) => r.querySelector(s) as T
const esc = (s: any) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c])
const loc = () => locale
const nf = (x: number, d = 0) => (Number.isFinite(x) ? x.toLocaleString(loc(), { maximumFractionDigits: d, minimumFractionDigits: 0, useGrouping: 'always' as any }) : '—')
const mt = (m: number) => (m === 0 ? t('adiacente') : m >= 1000 ? nf(m / 1000, 1) + ' km' : nf(m) + ' m')
const store = { get(k: string) { try { return JSON.parse(localStorage.getItem(k) || localStorage.getItem(k.replace('origin', 'trova')) || 'null') } catch { return null } }, set(k: string, v: any) { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* privato */ } } }

// ---------- criteri
const DEF: any = {
  areaMin: 500, areaMax: 5000, larghezza: 800, pendMax: 5, pendIdeale: 2,
  acqua: 'si', distAcqua: 5, alzMax: 40, magraMin: 0, francoFiume: 0, rispetto: 50, lagoMin: 100, fiumi: true, canali: false, torrenti: false, laghi: true, noStagionali: true,
  impluvi: 'pref', bacinoMin: 10, bacinoMax: 500, distImpluvi: 3, hDiga: 10, raggioInvasi: 3,
  colture: true, pascoli: true, nudo: true, boschi: false, noProtette: true, noUmide: true, noAbitati: true,
  raggio: 400, franco: 20, kc: 1.15, eff: 85, pesoPend: 35, pesoAcqua: 30, pesoImpluvi: 20, pesoForma: 15, idoneita: 50, quanti: 40, dettaglio: 2048,
}
let P: any = { ...DEF, ...(store.get('argus-origin') || {}) }
type Box = { west: number; south: number; east: number; north: number }
let zona: Box | null = null, ris: any = null, sel = -1, ordina = 'score', occupato = false, strato = 'no', opac = 0.6, vista = 'criteri', sporco = false
const mostra: any = { corsi: true, impluvi: true, pivot: true }

const SCHEMA: any[] = [
  ['Dimensione', [['areaMin', 'Superficie minima', 'ha', 5, 1e6], ['areaMax', 'Superficie massima per lotto', 'ha', 10, 1e6], ['larghezza', 'Larghezza minima', 'm', 50, 20000]]],
  ['Terreno pianeggiante', [['pendMax', 'Pendenza massima', '%', 0.5, 60], ['pendIdeale', 'Pendenza ideale', '%', 0, 50]]],
  ['Vicinanza all’acqua', [['acqua', 'seg', [['si', 'Obbligatoria'], ['pref', 'Preferita'], ['no', 'Ignora']]], ['distAcqua', 'Distanza massima', 'km', 0.1, 100], ['alzMax', 'Dislivello massimo sull’acqua', 'm', 6, 1000], ['magraMin', 'Portata di magra minima', 'm³/s', 0, 1e5], ['francoFiume', 'Quota minima sul fiume', 'm', 0, 100], ['rispetto', 'Rispetto dalle sponde', 'm', 0, 5000], ['lagoMin', 'Lago o invaso minimo', 'ha', 1, 1e6], ['chk', [['fiumi', 'Fiumi'], ['canali', 'Canali'], ['torrenti', 'Torrenti'], ['laghi', 'Laghi e invasi'], ['noStagionali', 'Escludi corsi stagionali']]]]],
  ['Impluvi e bacini', [['impluvi', 'seg', [['si', 'Obbligatori'], ['pref', 'Preferiti'], ['no', 'Ignora']]], ['bacinoMin', 'Bacino minimo', 'km²', 0.2, 1e5], ['bacinoMax', 'Bacino massimo', 'km²', 1, 1e6], ['distImpluvi', 'Distanza massima', 'km', 0.1, 50], ['hDiga', 'Altezza massima diga', 'm', 2, 30], ['raggioInvasi', 'Raggio di ricerca invasi', 'km', 0.5, 10]]],
  ['Uso del suolo ammesso', [['chk', [['colture', 'Colture'], ['pascoli', 'Pascoli e savana'], ['nudo', 'Suolo nudo'], ['boschi', 'Boschi']]], ['lbl', 'Escludi'], ['chk', [['noProtette', 'Aree protette'], ['noUmide', 'Zone umide'], ['noAbitati', 'Abitati']]]]],
  ['Irrigazione', [['raggio', 'Raggio pivot', 'm', 50, 1200], ['franco', 'Franco fra pivot', 'm', 0, 500], ['kc', 'Kc coltura', '', 0.2, 1.5], ['eff', 'Efficienza impianto', '%', 30, 100]], 1],
  ['Pesi e calcolo', [['pesoPend', 'Peso pendenza', '', 0, 100], ['pesoAcqua', 'Peso acqua', '', 0, 100], ['pesoImpluvi', 'Peso impluvi', '', 0, 100], ['pesoForma', 'Peso forma e dimensione', '', 0, 100], ['idoneita', 'Idoneità minima', '', 0, 95], ['quanti', 'Lotti in elenco', '', 1, 300], ['dettaglio', 'seg', [[1024, 'Rapido'], [2048, 'Fine']]]], 1],
]
const aperti = new Set([0, 1, 2, 3, 4])

// ---------- mappa
const map = L.map('map', { zoomControl: false, preferCanvas: true, keyboard: false, worldCopyJump: true }).setView([20, 15], 3)
map.attributionControl.setPrefix('')
const ES = 'https://server.arcgisonline.com/ArcGIS/rest/services/'
const CRED = '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OSM</a> · OpenFreeMap · © OpenMapTiles · Land cover: Impact Observatory, Microsoft, Esri'
const basi: any = { sat: L.tileLayer(ES + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Imagery © Esri, Maxar · ' + CRED }), topo: L.tileLayer(ES + 'World_Topo_Map/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: '© Esri · ' + CRED }) }
let sfondo = 'sat'; basi.sat.addTo(map)
const nomi = L.tileLayer(ES + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, pane: 'overlayPane', opacity: 0.9 }).addTo(map)
L.control.scale({ imperial: false, position: 'bottomright' }).addTo(map)
map.createPane('strato').style.zIndex = '350'
const gZona = L.layerGroup().addTo(map), gCorsi = L.layerGroup().addTo(map), gImp = L.layerGroup().addTo(map), gLotti = L.layerGroup().addTo(map), gPiv = L.layerGroup().addTo(map), gDighe = L.layerGroup().addTo(map), gPunti = L.layerGroup().addTo(map)
let ovl: L.ImageOverlay | null = null; const url: any = {}

// ---------- disegno della zona
let disegno: null | { a: L.LatLng | null; r: L.Rectangle | null } = null
function avviaDisegno() { esci(); disegno = { a: null, r: null }; $('#map').classList.add('croce'); map.doubleClickZoom.disable(); avviso(t('Clicca il primo angolo, poi l’angolo opposto'), 0); if (innerWidth < 860) pannello('') }
function fineDisegno() { if (disegno?.r) disegno.r.remove(); disegno = null; $('#map').classList.remove('croce'); setTimeout(() => map.doubleClickZoom.enable(), 300); avviso('') }
map.on('click', (e: any) => {
  if (!disegno) { if (sel >= 0) scegli(-1); return }
  if (!disegno.a) { disegno.a = e.latlng; disegno.r = L.rectangle([e.latlng, e.latlng] as any, { color: '#46d98a', weight: 2, dashArray: '6 5', fillOpacity: 0.08, interactive: false }).addTo(map) }
  else { const b = L.latLngBounds(disegno.a, e.latlng); fineDisegno(); metti(b); pannello('criteri') }
})
map.on('mousemove', (e: any) => { if (disegno?.a && disegno.r) disegno.r.setBounds(L.latLngBounds(disegno.a, e.latlng)) })
const lati = (b: Box) => { const la = (b.north + b.south) / 2; return [(b.east - b.west) * 111.32 * Math.cos(la * Math.PI / 180), (b.north - b.south) * 110.57] }
function metti(b: L.LatLngBounds) {
  const z = { west: Math.max(-180, b.getWest()), south: Math.max(-80, b.getSouth()), east: Math.min(180, b.getEast()), north: Math.min(80, b.getNorth()) }, [w, h] = lati(z)
  if (w > 400 || h > 400) return avviso(t('Zona troppo grande: massimo 400 km per lato.'))
  if (w < 3 || h < 3) return avviso(t('Zona troppo piccola: almeno 3 km per lato.'))
  zona = z; store.set('argus-origin-zona', z); disegnaZona(); testoZona()
}
function disegnaZona() { gZona.clearLayers(); if (zona) L.rectangle([[zona.south, zona.west], [zona.north, zona.east]], { color: '#fff', weight: 2, dashArray: '7 6', fill: false, interactive: false }).addTo(gZona) }
function testoZona() { const e = $('#zonatxt'); if (!e) return; if (!zona) { e.textContent = t('Nessuna zona scelta'); return } const [w, h] = lati(zona); e.innerHTML = `<b>${nf(w)} × ${nf(h)} km</b> · ${nf(w * h * 100)} ha` }

async function vaiA(q: string) {
  const m = q.trim().match(/^(-?\d+(?:[.,]\d+)?)\s*[,; ]\s*(-?\d+(?:[.,]\d+)?)$/)
  if (m) { const a = +m[1].replace(',', '.'), b = +m[2].replace(',', '.'); if (Math.abs(a) <= 85 && Math.abs(b) <= 180) { map.setView([a, b], 10); return } }
  const box = $('#luoghi')
  try {
    const r = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=${lang}`)).json()
    if (!r.results?.length) return avviso(t('Luogo non trovato'))
    const vai = (x: any) => { box.innerHTML = ''; map.setView([x.latitude, x.longitude], /^PCL/.test(x.feature_code) ? 6 : /^ADM/.test(x.feature_code) ? 8 : 10) }
    if (r.results.length === 1) return vai(r.results[0])
    box.innerHTML = r.results.map((x: any, i: number) => `<button data-i="${i}">${esc(x.name)}<small>${esc([x.admin1, x.country].filter(Boolean).join(', '))}</small></button>`).join('')
    box.onclick = (e: any) => { const b = e.target.closest('button'); if (b) vai(r.results[+b.dataset.i]) }
  } catch { avviso(t('Connessione assente o servizio dati non raggiungibile. Riprova.')) }
}

// ---------- terreni rilevati in campo, di un progetto o di un file: si valutano con gli stessi criteri
let punti: any[] = []
function importa(m: any) {
  const C0 = (m.campi || []).filter((f: any) => f?.geo?.coordinates?.[0]?.length > 3).slice(0, 300); if (!C0.length) return
  if (occupato) { w.terminate(); motore(); libera() }
  esci(); const b = L.latLngBounds(C0.flatMap((f: any) => f.geo.coordinates[0].map((q: any) => [q[1], q[0]]))), c = b.getCenter(), kx = 111.32 * Math.cos(c.lat * Math.PI / 180)
  const mx = Math.max(1.5, (8 - (b.getEast() - b.getWest()) * kx) / 2) / kx, my = Math.max(1.5, (8 - (b.getNorth() - b.getSouth()) * 110.57) / 2) / 110.57   // almeno 8 km per lato attorno ai terreni
  const z = { west: b.getWest() - mx, east: b.getEast() + mx, south: b.getSouth() - my, north: b.getNorth() + my }, [lx, ly] = lati(z)
  if (lx > 400 || ly > 400) return avviso(t('Zona troppo grande: massimo 400 km per lato.'))
  punti = m.punti || []; gPunti.clearLayers()
  for (const q of punti) L.circleMarker([q.lat, q.lng], { radius: 6, color: '#fff', weight: 2, fillColor: /^#[0-9a-f]{6}$/i.test(q.colore) ? q.colore : '#2563eb', fillOpacity: 1 }).bindTooltip(`<b>${esc(q.nome)}</b>${q.nota ? '<br>' + esc(q.nota) : ''}`, { className: 'tip' }).addTo(gPunti)
  zona = z; store.set('argus-origin-zona', z); disegnaZona(); testoZona(); trova(C0)
}
const nomeL = (i: number) => (ris.lotti[i].nome ? esc(ris.lotti[i].nome) : `${t('Lotto')} ${i + 1}`)
const nomeP = (i: number) => ris.lotti[i].nome || `${t('Lotto')} ${i + 1}`

// ---------- avvisi
let avT: any
function avviso(s: string, ms = 5000) { const e = $('#avviso'); clearTimeout(avT); e.textContent = s; e.hidden = !s; if (s && ms) avT = setTimeout(() => { e.hidden = true }, ms) }

// ---------- caselle numeriche con separatore delle migliaia mentre si scrive
const SG = () => migliaia, SD = () => decimale
const scrivi = (js: string) => { const [a, b] = js.split('.'); return (a || '').replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, SG()) + (b !== undefined ? SD() + b : '') }
const leggi = (s: string) => { let x = s.replace(/\s/g, '').split(SG()).join('').replace(SD(), '.').replace(/[^\d.]/g, ''); const i = x.indexOf('.'); if (i >= 0) x = x.slice(0, i + 1) + x.slice(i + 1).replace(/\./g, ''); return x }
document.addEventListener('beforeinput', (e: any) => { // il punto del tastierino vale come virgola decimale
  if (e.target.dataset?.n && e.data === '.' && decimale === ',') { e.preventDefault(); const i = e.target; if (!i.value.includes(',')) { const p = i.selectionStart; i.setRangeText(',', p, i.selectionEnd, 'end'); i.dispatchEvent(new Event('input', { bubbles: true })) } }
})
document.addEventListener('input', (e: any) => {
  const i = e.target, k = i.dataset?.n
  if (k) { const dx = i.value.length - i.selectionEnd, js = leggi(i.value); i.value = scrivi(js); const p = Math.max(0, i.value.length - dx); i.setSelectionRange(p, p); if (js !== '' && js !== '.') { const v = +js; i.classList.toggle('err', v < +i.min0 || v > +i.dataset.max || v < +i.dataset.min); cambia(k, Math.min(+i.dataset.max, Math.max(+i.dataset.min, v))) } }
  if (i.dataset?.c) cambia(i.dataset.c, i.checked)
  if (i.id === 'opac') { opac = +i.value / 100; ovl?.setOpacity(opac) }
})
document.addEventListener('focusout', (e: any) => { const k = e.target.dataset?.n; if (k) { e.target.value = scrivi(String(P[k])); e.target.classList.remove('err') } })
document.addEventListener('focusin', (e: any) => { if (e.target.dataset?.n) { const v = e.target.value; setTimeout(() => { if (e.target.value === v) e.target.select() }, 0) } })
function cambia(k: string, v: any) { if (P[k] === v) return; P[k] = v; store.set('argus-origin', P); if (k === 'magraMin' && ris) { ris.lotti.forEach(scegliFonte); if (sel < 0) risultati() } if (ris && !['kc', 'eff', 'hDiga', 'raggioInvasi', 'magraMin'].includes(k)) { sporco = true; const s = $('#sporco'); if (s) s.hidden = false } }

// ---------- pannelli
const frec = '<svg viewBox="0 0 24 24" class="fr"><path d="m6 9 6 6 6-6"/></svg>'
function criteri() {
  $('#criteri').innerHTML = `<div class="corpo">
  <section class="zona"><h2>${t('Zona di ricerca')}</h2>
    <form id="fcerca"><input id="q" autocomplete="off" placeholder="${t('Cerca un luogo o scrivi lat, lon')}" aria-label="${t('Cerca un luogo o scrivi lat, lon')}"><button class="b2">${t('Vai')}</button></form><div id="luoghi"></div>
    <div class="due"><button class="b2" data-a="disegna">${t('Disegna riquadro')}</button><button class="b2" data-a="vista">${t('Usa la vista')}</button></div><p id="zonatxt" class="nota"></p>${INTERNA ? `<button class="b2 lar imp" data-a="importa">${t('Importa terreni')}</button>` : ''}</section>
  ${SCHEMA.map(([tit, campi], i) => `<details ${aperti.has(i) ? 'open' : ''} data-i="${i}"><summary>${t(tit)}${frec}</summary><div>${campi.map((c: any) => {
    if (c[1] === 'seg') return `<div class="seg" role="group">${c[2].map(([v, l]: any) => `<button data-seg="${c[0]}" data-v="${v}" aria-pressed="${P[c[0]] === v}">${t(l)}</button>`).join('')}</div>`
    if (c[0] === 'chk') return `<div class="chk">${c[1].map(([k, l]: any) => `<label><input type="checkbox" data-c="${k}" ${P[k] ? 'checked' : ''}><span>${t(l)}</span></label>`).join('')}</div>`
    if (c[0] === 'lbl') return `<p class="lbl">${t(c[1])}</p>`
    return `<label class="riga"><span>${t(c[1])}</span><span class="num"><input inputmode="decimal" data-n="${c[0]}" data-min="${c[3]}" data-max="${c[4]}" value="${scrivi(String(P[c[0]]))}"><i>${c[2]}</i></span></label>`
  }).join('')}</div></details>`).join('')}
  <button class="testo" data-a="reset">${t('Ripristina')}</button></div>
  <div class="piede"><button class="b1" data-a="${occupato ? 'stop' : 'trova'}">${t(occupato ? 'Interrompi' : 'Trova terreni')}</button></div>`
  $('#fcerca').onsubmit = (e: Event) => { e.preventDefault(); const q = $('#q').value; if (q.trim()) vaiA(q) }
  document.querySelectorAll('#criteri details').forEach((d: any) => (d.ontoggle = () => { d.open ? aperti.add(+d.dataset.i) : aperti.delete(+d.dataset.i) }))
  testoZona()
}
const USO: any = { 1: ['Acqua', '#1A5BAB'], 2: ['Boschi', '#358221'], 4: ['Vegetazione allagata', '#87D19E'], 5: ['Colture', '#FFDB5C'], 7: ['Costruito', '#ED022A'], 8: ['Suolo nudo', '#CFC9C0'], 9: ['Neve e ghiaccio', '#DCEBF5'], 11: ['Pascoli e savana', '#EFCFA8'] }
const CLS: any = { river: 'fiume', canal: 'canale', stream: 'torrente', drain: 'canale', ditch: 'canale', lake: 'lago o invaso' }
const colP = (s: number) => (s >= 80 ? '#1a9850' : s >= 60 ? '#5aa957' : s >= 40 ? '#d9a514' : '#d73027')
const nomeF = (f: any) => (f.nome ? esc(f.nome) : `${t(CLS[f.cls])} ${t('senza nome')}`) + (f.stag ? ` (${t('stagionale')})` : '')
const ordinati = () => { const a = ris.lotti.map((x: any, i: number) => ({ x, i })); const f: any = { score: (x: any) => -x.score, ha: (x: any) => -x.ha, acqua: (x: any) => x.fiume?.dist ?? 1e9, bacino: (x: any) => -(x.impluvio?.km2 ?? 0), pend: (x: any) => x.pend, magra: (x: any) => -(x.fiume?.fl?.min ?? -1) }; return a.sort((p: any, q: any) => (+!!p.x.secca - +!!q.x.secca) || f[ordina](p.x) - f[ordina](q.x)) }
const port = (q: number) => nf(q, q < 10 ? 2 : 0) + ' m³/s'
const MOT = ['pendenza oltre il massimo', 'uso del suolo o aree escluse', 'acqua troppo lontana', 'dislivello o rispetto dal fiume', 'nessun impluvio vicino']
function risultati() {
  const e = $('#risultati'); if (!ris) { e.innerHTML = ''; return }
  if (sel >= 0) return scheda()
  const n = ris.lotti.length, note: string[] = []
  if (!ris.annoUso) note.push(t('Uso del suolo non disponibile: boschi e colture non sono stati filtrati.'))
  if (ris.perse) note.push(t('Parte della cartografia non è arrivata: alcuni fiumi o abitati possono mancare.'))
  if (ris.zoomCarta < 13 && P.acqua !== 'no' && (P.torrenti || (P.canali && ris.zoomCarta < 12))) note.push(t('Con questa zona ampia i torrenti e i canali minori non sono visibili. Riduci la zona per includerli.'))
  const per = ris.perso, mot = [['pend', 'pendenza oltre il massimo'], ['uso', 'uso del suolo o aree escluse'], ['acqua', 'acqua troppo lontana'], ['alz', 'dislivello o rispetto dal fiume'], ['impl', 'nessun impluvio vicino']].map(([k, l]) => [l, per[k] / Math.max(1, per.tot) * 100] as [string, number]).filter((x) => x[1] >= 1).sort((a, b) => b[1] - a[1])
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
  ${INTERNA ? `<button class="b1" data-a="porta">${t(CAMPO ? 'Porta in Argus Campo' : 'Porta in Argus Total')}</button>` : ''}
  ${(x.fuori || []).some((v: number) => v >= 1) ? `<h3>${t('Fuori dai criteri')}</h3>${MOT.map((l, i) => [l, x.fuori[i]] as [string, number]).filter((q) => q[1] >= 1).sort((a, b) => b[1] - a[1]).map(([l, v]) => `<div class="bar"><span>${t(l)}</span><b>${nf(v)}%</b><i style="width:${v}%"></i></div>`).join('')}` : ''}
  ${f ? `<h3>${t('Fonte d’acqua')}</h3><dl>${riga(nomeF(f), mt(f.dist))}${riga(t('Dislivello mediano'), nf(f.alz ?? f.alzMed) + ' m')}${f.alzMax != null ? riga(t('Terreno a meno di 2 m sull’acqua'), nf(f.basso) + '%' + (f.basso > 50 ? ` <em class="me">${t('possibile area alluvionale')}</em>` : '')) : ''}</dl><div id="altre">${altre(x)}</div>` : ''}
  <h3>${t('Clima e acqua disponibile')}</h3><div id="clima">${clima(x)}</div>
  ${x.impluvio ? `<h3>${t('Impluvio più grande')}</h3><dl>${riga(t('Bacino'), (x.impluvio.tronco ? t('almeno') + ' ' : '') + nf(x.impluvio.km2, 1) + ' km²')}${riga(t('Distanza'), mt(x.impluvio.dist))}</dl>` : ''}
  <div id="dighe">${invasi(x)}</div>
  ${u.length ? `<h3>${t('Uso del suolo')} ${ris.annoUso}</h3><div class="uso">${u.map(([k, v]) => `<i style="width:${v}%;background:${USO[k]?.[1] || '#ccc'}"></i>`).join('')}</div><p class="leg">${u.map(([k, v]) => `<span><i style="background:${USO[k]?.[1] || '#ccc'}"></i>${t(USO[k]?.[0] || '—')} ${nf(v)}%</span>`).join('')}</p>` : ''}
  <h3>${t('Suolo al centro del lotto')}</h3><div id="suolo">${suolo(x)}</div>
  <div class="ord">${esporta('')}</div></div>`
}
const altre = (x: any) => { const o = (x.fonti || []).filter((q: any) => q !== x.fiume); return o.length ? `<p class="nota">${t('Altre fonti vicine')}: ${o.map((q: any) => `${nomeF(q)} ${mt(q.dist)}${q.fl ? ` (${t('magra')} ${port(q.fl.min)})` : ''}`).join(', ')}</p>` : '' }
const att = () => `<p class="nota att">${t('Calcolo in corso')}…</p>`
function clima(x: any) {
  if (x.cl === undefined) return att(); if (!x.cl) return `<p class="nota">${t('Dato non disponibile')}</p>`
  const c = bilancio(x), mesi = Array.from({ length: 12 }, (_, i) => new Date(2023, i, 1).toLocaleDateString(loc(), { month: 'long' }))
  const st = c.quota == null ? '' : c.quota <= 20 ? ['ok', 'compatibile'] : c.quota <= 60 ? ['me', 'da verificare'] : ['no', 'insufficiente']
  return `<dl>${riga(t('Pioggia'), nf(c.pioggia) + ' mm')}${riga('ET₀', nf(c.et) + ' mm')}${riga(t('Fabbisogno lordo, 12 mesi'), nf(c.anno) + ' mm')}${riga(`${t('Portata di punta')} (${mesi[c.mp]})`, nf(c.punta, 2) + ' m³/s')}
  ${x.fiume && x.fiume.cls !== 'lake' && x.fiume.fl === undefined ? '</dl>' + att() : x.fiume?.fl ? riga(t('Portata media del fiume'), nf(x.fiume.fl.media, x.fiume.fl.media < 10 ? 2 : 0) + ' m³/s') + (c.mc == null ? '' : riga(`${t('Magra nel mese critico')} (${mesi[c.mc]})`, nf(x.fiume.fl.q80[c.mc], 2) + ' m³/s') + riga(t('Prelievo sulla magra'), `${c.quota! > 999 ? '>999' : nf(c.quota!)}% <em class="${st[0]}">${t(st[1])}</em>`)) + '</dl>' + `<p class="nota">${t('Portata da modello, non corretta con le stazioni di misura: può sbagliare anche di 2–3 volte.')} ${x.fiume.fl.mod}.</p>` : '</dl>' + (x.fiume && x.fiume.cls !== 'lake' ? `<p class="nota">${t('Portata media del fiume')}: ${t('Dato non disponibile').toLowerCase()}</p>` : '')}`
}
/** Domanda del lotto (area sotto pivot, o tutto il lotto se non ci entrano) contro la magra del fiume, mese per mese */
function bilancio(x: any) {
  const n = C.fabbisogno(x.cl.eto, x.cl.rain, P.kc, P.eff / 100), ha = x.pivotHa || x.ha, q = n.map((mm, i) => mm * 10 * ha / (C.MDAYS[i] * 86400)), punta = Math.max(...q)
  let mc: number | null = null, quota: number | null = null
  if (x.fiume?.fl) q.forEach((v, i) => { if (v > 0) { const r = v / Math.max(x.fiume.fl.q80[i], 1e-3) * 100; if (quota == null || r > quota) { quota = r; mc = i } } })
  const s = (a: number[]) => a.reduce((p, c) => p + c, 0)
  return { pioggia: s(x.cl.rain), et: s(x.cl.eto), anno: s(n), punta, mp: q.indexOf(punta), mc, quota: quota as number | null }
}
function suolo(x: any) {
  if (x.su === undefined) return att(); if (!x.su) return `<p class="nota">${t('Dato non disponibile')}</p>`
  const s = x.su; return `<dl>${riga(t('Argilla'), nf(s.clay) + ' %')}${riga(t('Sabbia'), nf(s.sand) + ' %')}${riga('pH', nf(s.ph, 1))}${riga(t('Scheletro'), nf(s.st) + ' %')}${riga(t('Indice'), `${nf(s.ix)} / 100`)}</dl>`
}
function invasi(x: any) {
  if (x.dg === undefined) return x.cl ? `<button class="b2 lar" data-a="dighe">${t('Cerca siti per invasi')}</button>` : ''
  if (x.dg === null) return att()
  const nec = x.cl ? C.fabbisogno(x.cl.eto, x.cl.rain, P.kc, P.eff / 100).reduce((a, b) => a + b, 0) * 10 : 6000
  return `<h3>${t('Siti per invasi')}</h3>${x.dg.length ? `<ol class="dg">${x.dg.map((d: any, i: number) => `<li><button data-d="${i}"><b>${t('Diga')} ${String.fromCharCode(65 + i)} · ${nf(d.vol / 1e6, 2)} Mm³</b><small>${t('altezza acqua')} ${nf(d.h)} m · ${t('lunghezza')} ${nf(d.len)} m · ${t('bacino')} ${d.tr ? t('almeno') + ' ' : ''}${nf(d.km2, 1)} km²</small><small>${t('Acqua utile')} ${nf(d.net / 1e6, 2)} Mm³${nec > 100 ? ` · ${t('irriga circa')} ${nf(d.net / nec)} ha` : ''} · ${t(['con pompaggio', 'in parte a gravità', 'a gravità'][d.grav])}</small><small>${t('Terra da muovere')} ${nf(Math.round(d.fill / 100) * 100)} m³${d.flHa > 0.5 ? ` · ${t('allaga')} ${nf(d.flHa)} ha ${t('del lotto')}` : ''}</small>${d.km2 > 30 ? `<em class="me sx">${t('bacino grande: sfioratore da calcolare sulla piena')}</em>` : ''}</button></li>`).join('')}</ol>` : `<p class="nota">${t('Nessuna stretta adatta attorno al lotto.')}</p>`}`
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
const getSuolo = (x: any) => una(`s${x.lat.toFixed(3)}|${x.lon.toFixed(3)}`, async () => {
  const D = ['0-5cm', '5-15cm', '15-30cm'], w = [5, 10, 15], j = await jget(`https://rest.isric.org/soilgrids/v2.0/properties/query?lon=${x.lon.toFixed(5)}&lat=${x.lat.toFixed(5)}&${['clay', 'sand', 'phh2o', 'cfvo'].map((p) => 'property=' + p).join('&')}&${D.map((d) => 'depth=' + d).join('&')}&value=mean`), v: any = {}
  for (const l of j.properties.layers) { let a = 0, b = 0; for (const d of l.depths) { const q = d.values.mean, i = D.indexOf(d.label); if (q != null) { a += q / l.unit_measure.d_factor * w[i]; b += w[i] } } if (b) v[l.name] = a / b }
  if (v.clay == null || v.sand == null) return null
  // soilmap.taw_mm_m e soilmap.quality
  const s = Math.min(95, Math.max(5, v.sand)), c = Math.min(60, Math.max(5, v.clay)), A = Math.exp(-4.396 - 0.0715 * c - 4.88e-4 * s * s - 4.285e-5 * s * s * c) * 100, B = -3.14 - 0.00222 * c * c - 3.484e-5 * s * s * c
  const taw = ((33 / A) ** (1 / B) - (1500 / A) ** (1 / B)) * 1000, ph = v.phh2o ?? 7, st = v.cfvo ?? 0
  return { clay: v.clay, sand: v.sand, ph, st, ix: (40 + 60 * Math.min(1, Math.max(0, (taw - 60) / 100))) * (ph >= 5.5 && ph <= 7.8 ? 1 : ph >= 5 && ph <= 8.3 ? 0.8 : 0.6) * (1 - Math.min(0.6, Math.max(0, (st - 10) / 40))) * (v.sand > 85 ? 0.6 : v.clay > 50 ? 0.7 : 1) }
})
/** Fonte del lotto: la piu' vicina che ha acqua anche in magra; se nessuna ne ha, la piu' vicina e il lotto va in fondo */
function scegliFonte(x: any) {
  const F = x.fonti || [], lim = Math.max(P.magraMin, P.noStagionali ? 0.05 : 0), ok = (q: any) => q.fl === undefined || q.fl === null || q.fl.min >= lim
  if (x.lago === undefined) { x.lago = x.fiume?.cls === 'lake' ? x.fiume : null; x.basso = x.fiume ? { basso: x.fiume.basso, alzMax: x.fiume.alzMax } : {} }
  if (!F.length) return
  const b = F.find((q: any) => q.fl && q.fl.min >= lim) || F.find(ok)
  if (b) { x.fiume = Object.assign(b, x.basso); x.secca = false } else { x.fiume = x.lago || Object.assign(F[0], x.basso); x.secca = !x.lago }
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
  const g = ++giro, R = ris, jobs: any[] = R.lotti.flatMap((x: any) => x.fonti || []), gr = new Map<string, any[]>(); let i = 0, fatte = 0
  for (const f of jobs) { const k = chiaveF(f); gr.has(k) ? gr.get(k)!.push(f) : gr.set(k, [f]) }
  const L1 = [...gr.values()], msg = () => { const e = $('#portate'); if (e) { e.hidden = fatte >= L1.length } R.pf = fatte >= L1.length ? '' : `${t('Portate dei fiumi in calcolo')}: ${fatte} / ${L1.length}`; if (e) { e.textContent = R.pf } }
  msg()
  await Promise.all([0, 1, 2].map(async () => { while (i < L1.length && g === giro) {
    const q = L1[i++], v = await getPortata(q[0]); if (g !== giro) return
    for (const f of q) f.fl = v; fatte++; if (fatte === L1.length) unici(jobs); R.lotti.forEach(scegliFonte)
    if (sel < 0) { if (fatte % 4 === 0 || fatte === L1.length) { const c = $('#risultati .corpo'), y = c?.scrollTop || 0; risultati(); $('#risultati .corpo')?.scrollTo(0, y) } }
    else { const x = R.lotti[sel]; if (q.some((f) => x.fonti?.includes(f))) { arricchisci(x); const c = $('#risultati .corpo'), y = c.scrollTop; scheda(); $('#risultati .corpo').scrollTo(0, y) } }
    msg()
  } }))
  if (g !== giro || sel >= 0 || lottoDg) return
  R.lotti.sort((a: any, b: any) => (+!!a.secca - +!!b.secca) || b.score - a.score); disegnaRisultati(); risultati()
}
async function arricchisci(x: any) {
  const su = () => { if (ris && ris.lotti[sel] === x) { $('#clima').innerHTML = clima(x); $('#suolo').innerHTML = suolo(x); $('#dighe').innerHTML = invasi(x) } }
  if (!x.cl) getClima(x).then((v) => { x.cl = v; su() })
  const f = x.fiume; if (f && f.cls !== 'lake' && f.fl === null && !f.gl && f.fl !== undefined && !(x.fonti || []).some((q: any) => q !== f && q.fl)) { f.gl = 1; f.fl = undefined; getGlofas(f).then((v) => { f.fl = v; scegliFonte(x); if (ris?.lotti[sel] === x) scheda() }) }
  if (!x.su) getSuolo(x).then((v) => { x.su = v; su() })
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
    p.on('click', (e: any) => { if (disegno) return; L.DomEvent.stop(e); scegli(i) }); p.bindTooltip(() => `<b>${nomeL(i)}</b> · ${nf(x.ha, x.ha < 100 ? 1 : 0)} ha · ${nf(x.score)}`, { sticky: true, className: 'tip' }); polLotti.push(p)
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
const pad = () => (innerWidth < 860 ? { paddingTopLeft: [20, 70] as any, paddingBottomRight: [20, innerHeight * 0.55] as any } : { paddingTopLeft: [370, 80] as any, paddingBottomRight: [370, 40] as any })
function scegli(i: number, volo = true) {
  sel = i; polLotti.forEach((p, j) => p.setStyle(stile(j))); disegnaSel(); risultati(); $('#risultati .corpo')?.scrollTo(0, 0)
  if (i >= 0) { if (volo) map.fitBounds(polLotti[i].getBounds().pad(0.35), { ...pad(), maxZoom: 14 }); pannello('risultati'); arricchisci(ris.lotti[i]) }
}
function metteStrato() { ovl?.remove(); ovl = null; if (ris && strato !== 'no' && url[strato]) ovl = L.imageOverlay(url[strato], ris.bounds, { opacity: opac, pane: 'strato', interactive: false }).addTo(map); legenda() }
function legenda() {
  const e = $('#legenda'), v: any = { idoneita: [['ottimale', '#1a9850'], ['idoneo', '#66bd63'], ['marginale', '#fee08b'], ['non idoneo', '#d73027']], uso: Object.values(USO).map((q: any) => [q[0], q[1]]) }[strato]
  e.hidden = !ovl || !v || !$('#livelli').hidden; if (v) e.innerHTML = v.map(([a, b]: any) => `<span><i style="background:${b}"></i>${t(a)}</span>`).join('')
}
function livelli() {
  const has = (k: string) => k === 'no' || (ris && url[k])
  $('#livelli').innerHTML = `<h3>${t('Sfondo')}</h3><div class="seg"><button data-base="sat" aria-pressed="${sfondo === 'sat'}">${t('Satellite')}</button><button data-base="topo" aria-pressed="${sfondo === 'topo'}">${t('Topografica')}</button></div>
  <h3>${t('Strato')}</h3><div class="rad">${[['no', 'Nessuno'], ['idoneita', 'Idoneità'], ['pendenze', 'Pendenze'], ['uso', 'Uso del suolo']].map(([v, l]) => `<label class="${has(v) ? '' : 'off'}"><input type="radio" name="str" value="${v}" ${strato === v ? 'checked' : ''} ${has(v) ? '' : 'disabled'}><span>${t(l)}</span></label>`).join('')}</div>
  <label class="op">${t('Opacità')}<input id="opac" type="range" min="10" max="100" value="${opac * 100}"></label>
  <div class="chk">${[['corsi', 'Corsi d’acqua'], ['impluvi', 'Impluvi'], ['pivot', 'Pivot']].map(([k, l]) => `<label><input type="checkbox" data-m="${k}" ${mostra[k] ? 'checked' : ''}><span>${t(l)}</span></label>`).join('')}</div>
  <h3>${t('Fonti dei dati')}</h3><p class="nota">AWS Terrain Tiles (Copernicus EU-DEM, SRTM) · Sentinel-2 Land Cover, Impact Observatory / Esri · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OSM</a> / OpenMapTiles · NASA POWER · GEOGLOWS v2 · GloFAS v4 (Open-Meteo) · SoilGrids (ISRIC)</p>`
}

// ---------- motore
let w: Worker, zonaRic: Box, pRic: any, lottoDg: any = null
function motore() {
  w = new Worker(URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' })))
  w.onerror = () => { libera(); avviso(t('Calcolo non riuscito'), 8000) }
  w.onmessage = (e) => {
    const m = e.data
    if (m.t === 'fase') { $('#fase').hidden = false; $('#fase b').textContent = t(m.testo); $('#fase i').style.width = m.p * 100 + '%' }
    if (m.t === 'errore') { libera(); if (lottoDg) { lottoDg.dg = undefined; if (ris?.lotti[sel] === lottoDg) $('#dighe').innerHTML = invasi(lottoDg); lottoDg = null } console.error(m.msg); avviso(t(/RETE|DEM|fetch|network|HTTP|timed? ?out/i.test(m.msg) ? 'Connessione assente o servizio dati non raggiungibile. Riprova.' : 'Calcolo non riuscito'), 9000) }
    if (m.t === 'fine') {
      libera(); sel = -1; sporco = false; giro++; ris = { ...m, raggio: pRic.raggio }
      for (const k in url) { URL.revokeObjectURL(url[k]); delete url[k] } for (const k in m.im) if (m.im[k]) url[k] = URL.createObjectURL(m.im[k])
      if (strato !== 'no' && !url[strato]) strato = 'no'
      document.body.classList.add('con'); disegnaRisultati(); metteStrato(); livelli(); risultati(); pannello('risultati'); map.fitBounds([[zonaRic.south, zonaRic.west], [zonaRic.north, zonaRic.east]], pad()); ris.lotti.forEach(scegliFonte); risultati(); portate()
    }
    if (m.t === 'dighe') { $('#fase').hidden = true; if (lottoDg) { const x = lottoDg; lottoDg = null; x.dg = m.siti; if (ris?.lotti[sel] === x) { $('#dighe').innerHTML = invasi(x); disegnaSel() } } }
  }
}
function libera() { occupato = false; $('#fase').hidden = true; criteriBtn() }
function criteriBtn() { const b = $('#criteri .b1'); if (b) { b.dataset.a = occupato ? 'stop' : 'trova'; b.textContent = t(occupato ? 'Interrompi' : 'Trova terreni') } }
function trova(campi: any = null) {
  if (!zona) return avviso(t('Scegli prima la zona di ricerca.'))
  if (P.areaMax < P.areaMin) P.areaMax = P.areaMin; if (P.bacinoMax < P.bacinoMin) P.bacinoMax = P.bacinoMin
  const [a, b] = lati(zona); occupato = true; criteriBtn(); zonaRic = zona; pRic = { ...P }
  if (!campi) { punti = []; gPunti.clearLayers() }
  w.postMessage({ t: 'cerca', b: zona, p: { ...P, campi, margine: Math.max(3, P.distAcqua, Math.min(a, b) * 0.12) } })
  if (innerWidth < 860) pannello('')
}
function cercaDighe() {
  const x = ris.lotti[sel]; if (!x.cl || lottoDg || occupato) return
  lottoDg = x; x.dg = null; $('#dighe').innerHTML = invasi(x)
  const su = x.su, cn2 = su ? (su.sand > 65 ? 49 : su.clay > 38 ? 79 : 69) : 69
  w.postMessage({ t: 'dighe', geo: x.geo, p: { raggioM: P.raggioInvasi * 1000, hMax: P.hDiga, lungMax: 600, bacMinHa: 25, bacMaxKm2: Math.max(30, P.bacinoMax), cn2, pioggia: x.cl.rain, eto: x.cl.eto, perVolume: true } })
}

// ---------- esportazioni
function scarica(nome: string, testo: string, tipo: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([testo], { type: tipo })); a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000) }
function esportaFile(f: string, solo: boolean) {
  const L0 = (solo ? [sel] : ordinati().map((o: any) => o.i)).map((i: number) => ({ i, x: ris.lotti[i] })), nome = `argus-origin${solo ? '-lotto-' + (sel + 1) : ''}`
  const pr = ({ i, x }: any) => { const b = x.cl ? bilancio(x) : null; return { name: nomeP(i), ettari: +x.ha.toFixed(1), punteggio: +x.score.toFixed(1), pendenza_pct: +x.pend.toFixed(2), quota_min_m: Math.round(x.zMin), quota_max_m: Math.round(x.zMax), fonte: x.fiume ? x.fiume.nome || t(CLS[x.fiume.cls]) : '', fonte_dist_m: x.fiume?.dist ?? '', dislivello_med_m: x.fiume ? Math.round(x.fiume.alz ?? x.fiume.alzMed) : '', bacino_km2: x.impluvio ? +x.impluvio.km2.toFixed(1) : '', bacino_dist_m: x.impluvio?.dist ?? '', pivot: x.pivot.length, pivot_ha: Math.round(x.pivotHa), portata_media_m3s: x.fiume?.fl ? +x.fiume.fl.media.toFixed(2) : '', portata_magra_m3s: x.fiume?.fl ? +x.fiume.fl.min.toFixed(2) : '', portata_punta_m3s: b ? +b.punta.toFixed(3) : '', prelievo_su_magra_pct: b?.quota != null ? Math.round(b.quota) : '', lat: +x.lat.toFixed(6), lon: +x.lon.toFixed(6) } as any }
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

// ---------- comandi
function pannello(v: string) { vista = v; document.body.dataset.v = v; document.querySelectorAll('[data-tab]').forEach((b: any) => b.setAttribute('aria-pressed', String(b.dataset.tab === v))) }
function esci() { if (disegno) fineDisegno(); $('#livelli').hidden = true; legenda(); if ($('#luoghi')) $('#luoghi').innerHTML = '' }
document.addEventListener('keydown', (e) => { if (e.key !== 'Escape') return; const c = disegno || !$('#livelli').hidden; esci(); (document.activeElement as any)?.blur?.(); if (!c && sel >= 0) scegli(-1) })
document.addEventListener('click', (e: any) => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset
  if (d.seg) { cambia(d.seg, d.seg === 'dettaglio' ? +d.v : d.v); b.parentNode.querySelectorAll('button').forEach((q: any) => q.setAttribute('aria-pressed', String(q === b))) }
  if (d.l) scegli(+d.l)
  if (d.d) { const q = ris.lotti[sel].dg[+d.d]; map.fitBounds(L.latLngBounds([...q.lago, ...q.asse].map((z: any) => [z[1], z[0]])).pad(0.5), pad()) }
  if (d.esp) esportaFile(d.esp, !!d.solo)
  if (d.base) { map.removeLayer(basi[sfondo]); sfondo = d.base; basi[sfondo].addTo(map).bringToBack(); sfondo === 'sat' ? nomi.addTo(map) : nomi.remove(); livelli() }
  if (d.tab) pannello(vista === d.tab && innerWidth < 860 ? '' : d.tab)
  switch (d.a) {
    case 'disegna': avviaDisegno(); break
    case 'vista': metti(map.getBounds()); break
    case 'trova': trova(); break
    case 'stop': w.terminate(); motore(); if (lottoDg) { lottoDg.dg = undefined; lottoDg = null } libera(); break
    case 'reset': P = { ...DEF }; store.set('argus-origin', P); if (ris) sporco = true; criteri(); risultati(); break
    case 'importa': aTotal({ t: 'importa' }); break
    case 'total': aTotal({ t: 'chiudi' }); break
    case 'porta': { const x = ris.lotti[sel], f = x.fiume; aTotal({ t: 'lotto', nome: nomeP(sel), ha: x.ha, geo: x.geo, punti: verifica(x), nota: `Argus Origin · ${nf(x.ha)} ha · ${x.lat.toFixed(5)}, ${x.lon.toFixed(5)}${f ? ` · ${f.nome || t(CLS[f.cls])} ${mt(f.dist)}` : ''}` }); break }
    case 'indietro': scegli(-1); break
    case 'dighe': cercaDighe(); break
    case 'livelli': $('#livelli').hidden = !$('#livelli').hidden; legenda(); break
    case 'piu': map.zoomIn(); break
    case 'meno': map.zoomOut(); break
  }
})
document.addEventListener('change', (e: any) => { if (e.target.name === 'str') { strato = e.target.value; metteStrato() } const m = e.target.dataset?.m; if (m) { mostra[m] = e.target.checked; disegnaRisultati() } })
function tutto() {
  document.documentElement.lang = lang; criteri(); risultati(); livelli(); legenda()
  $('[data-tab=criteri]').textContent = t('Criteri'); $('[data-tab=risultati]').textContent = t('Risultati'); for (const e of ['#criteri', '#risultati', '#livelli', '#legenda', '#avviso', '#fase']) $(e).dir = rtl ? 'rtl' : 'ltr'; const bl = $('#lingua'); if (bl) { bl.innerHTML = LINGUE.map(([c, n]) => `<option value="${c}" ${c === lang ? 'selected' : ''}>${n}</option>`).join(''); bl.onchange = () => { setLang(bl.value); store.set('argus-origin-lingua', bl.value); tutto() } } const bt = $('.tot'); if (bt) bt.textContent = t(CAMPO ? 'Torna a Campo' : 'Torna a Total'); $('[data-a=livelli]').setAttribute('aria-label', t('Strato'))
}
// Arabo: numero e unita' restano uniti e da sinistra a destra dentro il testo da destra a sinistra
const N1 = '-?\\d+(?:[.,\\u00a0\\u202f]\\d+)*', MIS = new RegExp(`\\u2066?(${N1}(?:,? ?[–×]? ?${N1})*(?:\\s?(?:m³\\/s|Mm³|km²|m³|mm|km|ha|m(?!\\p{L})|%))?)\\u2069?`, 'gu')
const isola = (n: Node) => { if (n.nodeType === 3) { const v = n.nodeValue!, w = v.replace(MIS, (_, q) => `\u2066${q.replace(/\s(?=\D+$)/, '\u00a0')}\u2069`); if (w !== v) n.nodeValue = w } else if (!/^(SELECT|INPUT|SCRIPT)$/.test(n.nodeName)) n.childNodes.forEach(isola) }
new MutationObserver((l) => { if (rtl) l.forEach((m) => m.addedNodes.forEach(isola)) }).observe(document.body, { childList: true, subtree: true })
setLang(INTERNA ? (new URLSearchParams(location.search).get('lang') || 'it') : store.get('argus-origin-lingua') || 'it'); motore(); tutto()
if (INTERNA) addEventListener('message', (e) => { if (e.origin !== location.origin || e.source !== window.parent || e.data?.app !== 'argus-total') return; if (e.data.t === 'lingua') { setLang(e.data.lang); tutto() } if (e.data.t === 'campi') importa(e.data) })
; pannello('criteri')
const z0 = store.get('argus-origin-zona'); if (z0 && Number.isFinite(z0.west)) { zona = z0; disegnaZona(); testoZona(); map.fitBounds([[z0.south, z0.west], [z0.north, z0.east]], pad()) }
