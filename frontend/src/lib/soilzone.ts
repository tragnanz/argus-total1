// Studio del suolo per zone: campioni di laboratorio, taratura delle stime, acqua disponibile,
// turno irriguo, prescrizione a rateo variabile per il pivot (VRI a velocità) e concimazione P/K.

export type LabRes = { ph?: number; so?: number; p?: number; k?: number; clay?: number; sand?: number };
// field: osservazioni registrate con l'app da campo (profondità, tessitura al tatto, umidità, pH di campo, note, foto)
export type FieldObs = { lat?: number; lon?: number; acc?: number; depth_cm?: number; texture?: string; moist?: string; ph?: number; note?: string; photos?: string[]; at?: string; by?: string; fuid?: string };
export type SoilSample = { id: string; zone: number; lon: number; lat: number; edge_m?: number; est?: Record<string, number>; lab?: LabRes; field?: FieldObs };
export type ZoneInfo = { zone: number; area_ha: number; prod_z: number | null; tpi_m: number | null; soil: Record<string, number> | null };
export type ZoneFeature = { properties: { zone: number }; geometry: { coordinates: number[][][][] } };
export type PMethod = "olsen" | "m3";

// Fonte di ogni valore: analisi del campione, iSDAsoil tarato sui campioni, iSDAsoil, SoilGrids (campo intero)
export type Src = "lab" | "tarato" | "isda" | "sg";
export type ZoneSoil = { ph?: number; soc?: number; p?: number; k?: number; clay?: number; sand?: number; src: Partial<Record<keyof LabRes | "soc", Src>> };

const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const ok = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

// proprietà: chiave del laboratorio → chiave iSDAsoil, taratura moltiplicativa (rapporto) o additiva (scarto)
const MAP: { lab: keyof LabRes; isda: string; out: keyof Omit<ZoneSoil, "src">; mult: boolean; conv?: (v: number) => number }[] = [
  { lab: "ph", isda: "ph", out: "ph", mult: false },
  { lab: "so", isda: "carbon_organic", out: "soc", mult: true, conv: (so) => (so / 1.724) * 10 },   // SO % → C org g/kg
  { lab: "p", isda: "phosphorous_extractable", out: "p", mult: true },
  { lab: "k", isda: "potassium_extractable", out: "k", mult: true },
  { lab: "clay", isda: "clay_content", out: "clay", mult: false },
  { lab: "sand", isda: "sand_content", out: "sand", mult: false },
];

/** Taratura delle stime iSDAsoil sui campioni: rapporto (C, P, K) o scarto (pH, argilla, sabbia) medio. */
export function calibration(samples: SoilSample[]) {
  const out: Record<string, { f: number; n: number; mult: boolean }> = {};
  for (const m of MAP) {
    const pairs = samples.filter((s) => ok(s.lab?.[m.lab]) && ok(s.est?.[m.isda]) && (!m.mult || (s.est![m.isda] as number) > 0))
      .map((s) => [m.conv ? m.conv(s.lab![m.lab] as number) : (s.lab![m.lab] as number), s.est![m.isda] as number]);
    if (!pairs.length) continue;
    out[m.out] = m.mult ? { f: avg(pairs.map(([a, b]) => a / b)), n: pairs.length, mult: true } : { f: avg(pairs.map(([a, b]) => a - b)), n: pairs.length, mult: false };
  }
  return out;
}

/** Valori del suolo di una zona: media dei campioni della zona; altrimenti iSDAsoil (tarato se ci sono
 *  campioni altrove); altrimenti il valore di campo di SoilGrids. */
export function zoneSoil(z: ZoneInfo, samples: SoilSample[], field: Partial<Record<"ph" | "soc" | "clay" | "sand", number>> = {}): ZoneSoil {
  const cal = calibration(samples);
  const mine = samples.filter((s) => s.zone === z.zone && s.lab);
  const r: ZoneSoil = { src: {} };
  for (const m of MAP) {
    const labs = mine.map((s) => s.lab![m.lab]).filter(ok).map((v) => (m.conv ? m.conv(v) : v));
    if (labs.length) { r[m.out] = avg(labs); r.src[m.out] = "lab"; continue; }
    const e = z.soil?.[m.isda];
    if (ok(e)) {
      const c = cal[m.out];
      r[m.out] = c ? (c.mult ? e * c.f : e + c.f) : e;
      r.src[m.out] = c ? "tarato" : "isda";
      continue;
    }
    const f = (field as Record<string, number | undefined>)[m.out];
    if (ok(f)) { r[m.out] = f; r.src[m.out] = "sg"; }
  }
  return r;
}

/** Saxton et al. (1986): acqua disponibile fra capacità di campo (−33 kPa) e appassimento (−1500 kPa), mm/m. */
export function tawMmM(sand: number, clay: number): number {
  const s = Math.max(5, Math.min(95, sand)), c = Math.max(5, Math.min(60, clay));
  const a = Math.exp(-4.396 - 0.0715 * c - 4.88e-4 * s * s - 4.285e-5 * s * s * c) * 100;
  const b = -3.14 - 0.00222 * c * c - 3.484e-5 * s * s * c;
  const th = (psi: number) => Math.pow(psi / a, 1 / b);
  return (th(33) - th(1500)) * 1000;
}

/** Dose irrigua relativa suggerita per zona (100 = dose del campo): meno acqua negli avvallamenti
 *  (ristagno, ruscellamento che arriva da monte) e nelle zone che rendono stabilmente poco. */
export function defaultDose(z: ZoneInfo): number {
  if (ok(z.tpi_m) && z.tpi_m <= -0.5) return 85;
  if (ok(z.prod_z) && z.prod_z <= -0.5) return 90;
  return 100;
}

/** Concimazione di arricchimento (kg/ha) per portare P e K al livello obiettivo nello strato 0–30 cm
 *  (densità 1,3 t/m³: 1 ppm = 3,9 kg/ha di elemento), da distribuire in 2–3 anni oltre alle asportazioni. */
export const P_TARGET: Record<PMethod, number> = { olsen: 20, m3: 30 };
export const K_TARGET = 150;
export function buildUp(p: number | undefined, k: number | undefined, pm: PMethod) {
  const kgPerPpm = 1.3 * 0.3 * 10;
  return {
    p2o5: ok(p) ? Math.max(0, (P_TARGET[pm] - p) * kgPerPpm * 2.291) : null,
    k2o: ok(k) ? Math.max(0, (K_TARGET - k) * kgPerPpm * 1.205) : null,
  };
}

function inRing(x: number, y: number, ring: number[][]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Zona nel punto (lon, lat), dai poligoni delle zone (con i buchi). */
export function zoneAt(lon: number, lat: number, feats: ZoneFeature[]): number | null {
  for (const f of feats) {
    for (const poly of f.geometry.coordinates) {
      if (inRing(lon, lat, poly[0]) && !poly.slice(1).some((h) => inRing(lon, lat, h))) return f.properties.zone;
    }
  }
  return null;
}

export type VriSector = { from: number; to: number; zone: number | null; dose: number; speed: number };
/** Prescrizione VRI a velocità per un pivot: settori di 10° (azimut da nord, senso orario), zona prevalente
 *  lungo il raggio (pesata per l'area, che cresce con la distanza dal centro), dose della zona; velocità
 *  relativa = 100 / dose. I settori contigui uguali si uniscono. */
export function vriSectors(pv: { lat: number; lng: number; r: number; deg?: number; az?: number }, feats: ZoneFeature[], dose: (z: number) => number, step = 10): VriSector[] {
  const kx = 111320 * Math.cos((pv.lat * Math.PI) / 180), ky = 110540;
  const deg = pv.deg && pv.deg < 360 ? pv.deg : 360, az0 = pv.deg && pv.deg < 360 ? pv.az ?? 0 : 0;
  const raw: VriSector[] = [];
  for (let a = 0; a < deg - 1e-6; a += step) {
    const b = Math.min(deg, a + step), w = new Map<number, number>();
    for (const fa of [0.17, 0.5, 0.83]) {
      const th = ((az0 + a + (b - a) * fa) * Math.PI) / 180;
      for (const fr of [0.2, 0.4, 0.6, 0.8, 0.95]) {
        const d = pv.r * fr, z = zoneAt(pv.lng + (Math.sin(th) * d) / kx, pv.lat + (Math.cos(th) * d) / ky, feats);
        if (z != null) w.set(z, (w.get(z) ?? 0) + fr);
      }
    }
    const zone = w.size ? [...w.entries()].sort((x, y) => y[1] - x[1])[0][0] : null;
    const ds = zone == null ? 100 : dose(zone);
    raw.push({ from: (az0 + a) % 360, to: (az0 + b) % 360 || 360, zone, dose: ds, speed: Math.round(10000 / ds) });
  }
  const out: VriSector[] = [];
  for (const s of raw) {
    const last = out[out.length - 1];
    if (last && last.dose === s.dose && last.zone === s.zone) last.to = s.to; else out.push({ ...s });
  }
  if (deg === 360 && out.length > 1 && out[0].dose === out[out.length - 1].dose && out[0].zone === out[out.length - 1].zone) {
    out[0].from = out[out.length - 1].from; out.pop();
  }
  return out;
}

/** Classe di suolo del progetto (stessa tabella dell'infiltrazione di base) dalla tessitura. */
export function soilClassKey(sand: number, clay: number): string {
  const silt = 100 - sand - clay;
  if (sand >= 85) return "sabbioso";
  if (clay >= 40) return "argilloso";
  if (clay >= 27) return "franco_argilloso";
  if (sand >= 52) return "franco_sabbioso";
  if (silt >= 50) return "franco_limoso";
  return "franco";
}

/** Rischio di ristagno di una zona: avvallamento con suolo lento ad assorbire, o suolo molto argilloso in piano. */
export function waterlogRisk(z: { tpi_m: number | null }, inf: number | null, clay: number | undefined, slopePct: number | null | undefined): "alto" | "medio" | null {
  const hollow = ok(z.tpi_m) && z.tpi_m <= -0.5, slow = inf != null && inf <= 8, heavy = ok(clay) && clay >= 35;
  const flat = slopePct == null || slopePct < 1;
  if (hollow && (slow || heavy)) return "alto";
  if ((hollow && flat) || (heavy && flat && inf != null && inf <= 4)) return "medio";
  return null;
}
