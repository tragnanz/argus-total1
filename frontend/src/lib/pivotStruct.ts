// Disegno del pivot come in Ceres: tracce delle torri (cerchi tratteggiati), braccio con le campate a traliccio,
// tacche delle torri e lunghezza di ogni campata. Dipende dallo zoom: da lontano si semplifica.
import type * as Leaflet from "leaflet";

export const PIVOT_GREEN = "#2ee0a0", PIVOT_DARK = "#06301f";
const ARM = "#EDF3EE";
export type PivotStruct = { lat: number; lng: number; r: number; deg?: number; az?: number;
  spans: number[]; over: number;      // lunghezza delle campate e dello sbraccio (m)
  txt?: string[]; overTxt?: string };  // scritte (assenti: produttore senza listino)

// senza il listino del produttore: campate uguali di circa 54 m
export const plainSpans = (r: number) => { const n = Math.max(1, Math.round(r / 54)); return Array.from({ length: n }, () => r / n); };

export function drawPivotStruct(L: typeof Leaflet, map: Leaflet.Map, g: Leaflet.LayerGroup, p: PivotStruct, light = false) {
  g.clearLayers();
  const kx = 111320 * Math.cos((p.lat * Math.PI) / 180) || 1e-9, ky = 111320;
  const ppm = 1 / ((156543.03392 * Math.cos((p.lat * Math.PI) / 180)) / Math.pow(2, map.getZoom()));   // pixel per metro
  if (p.r * ppm < 34 || !p.spans.length) return;                    // troppo piccolo sullo schermo: solo il cerchio
  const deg = Math.max(1, Math.min(360, p.deg ?? 360)), full = deg >= 359.5, az = p.az ?? 0;
  // braccio verso est-nord-est (l'etichetta sta sotto il centro); nei settori a metà arco, scostato se finirebbe sull'etichetta
  let ad = full ? 60 : (az + deg / 2) % 360;
  if (!full && Math.abs(ad - 180) < 40) ad = (az + deg * 0.2) % 360;
  const dir = (ad * Math.PI) / 180, s = Math.sin(dir), c = Math.cos(dir);
  // punto a distanza d lungo il braccio e o di lato (m)
  const at = (d: number, o = 0): [number, number] => [p.lat + (c * d - s * o) / ky, p.lng + (s * d + c * o) / kx];
  const base = { interactive: false, className: "pv-struct" } as const;
  const pos = [0]; for (const l of p.spans) pos.push(pos[pos.length - 1] + l);
  const end = pos[pos.length - 1] + Math.max(0, p.over);
  const far = (end / p.spans.length) * ppm < 24;                  // campate troppo corte sullo schermo per il traliccio
  // tracce delle torri
  const rings: [number, number][][] = [];
  for (const d of pos.slice(1)) {
    if (d >= p.r - 0.5) break;
    const n = Math.max(10, Math.round((full ? 360 : deg) / 5)), ring: [number, number][] = [];
    for (let i = 0; i <= n; i++) { const a = ((az + ((full ? 360 : deg) * i) / n) * Math.PI) / 180; ring.push([p.lat + (Math.cos(a) * d) / ky, p.lng + (Math.sin(a) * d) / kx]); }
    rings.push(ring);
  }
  if (rings.length) g.addLayer(L.polyline(rings, { ...base, color: ARM, weight: 1, opacity: far ? 0.7 : 0.6, dashArray: far ? "3 4" : "3 5" }));
  // campate a traliccio
  const small = ppm < 1.2, k = small ? 0.8 : 1;
  if (!light && !far) {
    const lens: [number, number][][] = [], zig: [number, number][][] = [];
    p.spans.forEach((len, i) => {
      const a0 = pos[i], h = (Math.max(4, 0.065 * len * ppm) * (small ? 0.5 : 1)) / ppm, N = 12;
      const side = (sg: number) => Array.from({ length: N + 1 }, (_, j) => at(a0 + (len * j) / N, sg * h * Math.sin((Math.PI * j) / N)));
      lens.push([...side(1), ...side(-1).reverse()]);
      const B = Math.max(4, Math.min(10, Math.round((len * ppm) / 14)));
      for (const sg of [1, -1]) zig.push(Array.from({ length: B + 1 }, (_, j) => at(a0 + (len * j) / B, (j % 2 ? sg : -sg) * h * Math.sin((Math.PI * j) / B))));
    });
    g.addLayer(L.polygon(lens.map((x) => [x]), { ...base, color: "#f4f7f5", opacity: 0.95 * k, weight: 1.1, fillColor: "#08160f", fillOpacity: 0.3 * k }));
    if (!small) g.addLayer(L.polyline(zig, { ...base, color: "#f4f7f5", weight: 0.8, opacity: 0.6 }));
  }
  // asse del braccio e tacche alle torri
  const t = Math.max(far ? 3.5 / ppm : 4, end * 0.018);
  g.addLayer(L.polyline([[at(0), at(end)], ...[...pos.slice(1), ...(p.over > 0 ? [end] : [])].map((d) => [at(d, -t), at(d, t)])], { ...base, color: ARM, weight: far ? 1.8 : 1.6, opacity: far ? 1 : 0.95 }));
  // lunghezze: parallele al braccio, sul lato alto
  if (p.txt) {
    let rot = (Math.atan2(-c, s) * 180) / Math.PI; if (rot > 90) rot -= 180; else if (rot < -90) rot += 180;
    let nx = -c, ny = -s; if (ny > 0) { nx = -nx; ny = -ny; }
    const put = (d: number, txt: string, room: number, over: boolean) => {
      if (room * ppm < (over ? 14 : 28)) return;
      g.addLayer(L.marker(at(d), { interactive: false, keyboard: false, icon: L.divIcon({ className: "pv-struct", iconSize: [0, 0], iconAnchor: [0, 0],
        html: `<div class="pv-span${over ? " pv-over" : ""}" style="transform:translate(calc(-50% + ${(nx * 9).toFixed(1)}px),calc(-50% + ${(ny * 9).toFixed(1)}px)) rotate(${rot.toFixed(1)}deg)">${txt}</div>` }) }));
    };
    p.spans.forEach((len, i) => put((pos[i] + pos[i + 1]) / 2, p.txt![i] ?? "", len, false));
    if (p.over > 0 && p.overTxt) put(end - p.over / 2 + (p.over * ppm < 26 ? 8 / ppm : 0), p.overTxt, p.over, true);
  }
}
