// Effetto bordo («effetto oasi») dei pivot.
//
// Ai bordi di un'area irrigata l'aria secca che arriva dal terreno non irrigato fa consumare più acqua:
// Burman, Wright e Jensen (Trans. ASAE 1975) misurano un'ET potenziale circa del 20 % più alta al bordo
// desertico rispetto all'interno di un comprensorio irrigato, con il cambiamento concentrato nei primi km.
// Qui si stima, per ogni pivot, quanta parte del bordo dà su terreno non irrigato, pesata sulla direzione
// del vento del mese di punta, e se ne ricava la maggiorazione della portata e il rallentamento del pivot
// nel settore esposto (controllo della velocità per settori).

export type EdgePivot = { lat: number; lng: number; r: number; deg?: number; az?: number; gun?: number };
export type EdgeOpts = {
  others: EdgePivot[];                 // gli altri pivot (riparano il bordo che li guarda)
  irrigated: number[][][];             // anelli [lng, lat] di aree irrigate (campi con impianto)
  sat?: (number | null)[] | null;      // copertura verde fuori dal bordo, 36 settori (0–1), dal satellite
  windFrom: number | null;             // direzione di provenienza del vento (° da nord), mese di punta
  windSpeed: number | null;            // m/s a 2 m, mese di punta
  maxUplift: number;                   // maggiorazione massima dell'ET al bordo esposto (es. 0,20)
};
export type EdgeResult = {
  exposed: boolean[];                  // 36 settori da 10°: true = bordo su terreno non irrigato
  weight: number[];                    // peso del vento per settore (0–1; 1 = controvento)
  expFrac: number;                     // quota del perimetro irrigato esposta
  upwindExpFrac: number;               // quota esposta pesata sul vento (0–1)
  flowUplift: number;                  // maggiorazione della portata del pivot (0–maxUplift)
  sectorUplift: number;                // maggiorazione della dose nel settore più esposto
  slowPct: number;                     // rallentamento nel settore più esposto (%)
  arcs: [number, number][];            // archi esposti controvento [da°, a°] (azimut, orari)
  arcLenM: number;                     // lunghezza dei tratti esposti controvento al bordo (m)
};

const SECT = 36, STEP = 10;
const M_LAT = 111320;
function offset(lat: number, lng: number, dist: number, azDeg: number): [number, number] {
  const a = (azDeg * Math.PI) / 180;
  return [lat + (dist * Math.cos(a)) / M_LAT, lng + (dist * Math.sin(a)) / (M_LAT * Math.cos((lat * Math.PI) / 180))];
}
function distM(a: [number, number], b: [number, number]) {
  const kx = M_LAT * Math.cos((a[0] * Math.PI) / 180);
  return Math.hypot((a[0] - b[0]) * M_LAT, (a[1] - b[1]) * kx);
}
function inRing(lng: number, lat: number, ring: number[][]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi) inside = !inside;
  }
  return inside;
}
// il settore (az, deg) del pivot contiene la direzione th?
function inSector(th: number, p: EdgePivot) {
  const deg = p.deg ?? 360;
  if (deg >= 359.5) return true;
  const d = (((th - (p.az ?? 0)) % 360) + 360) % 360;
  return d <= deg;
}
// Massima maggiorazione dell'ET al bordo dall'indice di aridità (pioggia/ET₀ annue, UNEP):
// più è arido il clima, più l'aria che arriva da fuori è secca.
export function maxUpliftFromAridity(ai: number | null | undefined): number {
  if (ai == null || !Number.isFinite(ai)) return 0.1;
  return ai < 0.2 ? 0.2 : ai < 0.5 ? 0.12 : ai < 0.65 ? 0.06 : 0.03;
}

export function pivotEdge(p: EdgePivot, o: EdgeOpts): EdgeResult {
  const exposed: boolean[] = [], weight: number[] = [];
  const windy = o.windFrom != null && (o.windSpeed ?? 0) >= 1;
  for (let s = 0; s < SECT; s++) {
    const th = s * STEP + STEP / 2;
    // campioni fuori dal bordo fino a 500 m: riparato se c'è area irrigata entro quella distanza
    // (una fascia asciutta stretta, come gli angoli fra pivot accostati, non porta aria secca)
    let shel = 0;
    for (const d of [40, 150, 300, 500]) {
      const q = offset(p.lat, p.lng, p.r + d, th);
      const hit = o.others.some((x) => distM(q, [x.lat, x.lng]) <= x.r + 5)
        || o.irrigated.some((ring) => inRing(q[1], q[0], ring));
      if (hit) shel++;
    }
    let exp = shel === 0;
    const sv = o.sat?.[s];
    if (exp && sv != null && sv >= 0.5) exp = false;          // il satellite vede coltura verde fuori dal bordo
    exposed.push(exp);
    weight.push(windy ? Math.max(0, Math.cos(((th - (o.windFrom as number)) * Math.PI) / 180)) : 0.5);
  }
  const idx = [...Array(SECT).keys()].filter((s) => inSector(s * STEP + STEP / 2, p));
  const n = Math.max(1, idx.length);
  const expFrac = idx.filter((s) => exposed[s]).length / n;
  // quota esposta pesata: sui settori controvento pesa 1, di traverso 0, sottovento 0
  const wSum = idx.reduce((a, s) => a + weight[s], 0) || 1;
  const upwindExpFrac = idx.reduce((a, s) => a + (exposed[s] ? weight[s] : 0), 0) / wSum;
  // portata: dose in più U·w nel settore esposto, mediata sul giro
  const flowUplift = (o.maxUplift * idx.reduce((a, s) => a + (exposed[s] ? weight[s] : 0), 0)) / n;
  const sectorUplift = o.maxUplift * Math.max(0, ...idx.map((s) => (exposed[s] ? weight[s] : 0)));
  const slowPct = sectorUplift > 0 ? 100 * (1 - 1 / (1 + sectorUplift)) : 0;
  // archi controvento esposti (w ≥ 0,5): settori contigui uniti
  const arcs: [number, number][] = [];
  const hot = (s: number) => idx.includes(s) && exposed[s] && (windy ? weight[s] >= 0.5 : true);
  const start = [...Array(SECT).keys()].find((s) => !hot(s));
  if (start === undefined) arcs.push([0, 360]);
  else {
    let run: number | null = null;
    for (let k = 1; k <= SECT; k++) {
      const s = (start + k) % SECT;
      if (hot(s) && run === null) run = s;
      if (!hot(s) && run !== null) { arcs.push([run * STEP, s * STEP]); run = null; }
    }
  }
  const rOut = p.r + (p.gun ?? 0);
  const arcLenM = arcs.reduce((a, [f, t]) => a + ((((t - f) % 360) + 360) % 360 || 360) * (Math.PI / 180) * (rOut + 15), 0);
  return { exposed, weight, expFrac, upwindExpFrac, flowUplift, sectorUplift, slowPct, arcs, arcLenM };
}

// arco (lat, lng) attorno al pivot, da f a t gradi (azimut orari), a distanza dist dal centro
export function arcLatLng(p: { lat: number; lng: number }, dist: number, f: number, t: number): [number, number][] {
  const span = (((t - f) % 360) + 360) % 360 || 360, steps = Math.max(2, Math.round(span / 4));
  return [...Array(steps + 1).keys()].map((i) => offset(p.lat, p.lng, dist, f + (span * i) / steps));
}
// bussola a 8 punti per la direzione del vento
export function compass8(deg: number) { return ["N", "NE", "E", "SE", "S", "SO", "O", "NO"][Math.round((((deg % 360) + 360) % 360) / 45) % 8]; }
