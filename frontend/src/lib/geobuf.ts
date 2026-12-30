// Fascia di rispetto (buffer) in metri attorno a una linea o a un poligono in lon/lat, per distanze di
// decine/centinaia di metri: proiezione locale equirettangolare, unione di rettangoli sui lati e
// ottagoni sui vertici (polygon-clipping). Restituisce gli anelli esterni dell'unione.
import polygonClipping from "polygon-clipping";

type P = [number, number];
export function bufferRings(coords: number[][], m: number, closed: boolean): number[][][] {
  if (!coords.length) return [];
  const lat0 = coords.reduce((a, p) => a + p[1], 0) / coords.length;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110540;
  const lon0 = coords[0][0], la0 = coords[0][1];
  const to = (p: number[]): P => [(p[0] - lon0) * kx, (p[1] - la0) * ky];
  const back = (p: number[]): number[] => [Math.round((lon0 + p[0] / kx) * 1e7) / 1e7, Math.round((la0 + p[1] / ky) * 1e7) / 1e7];
  const xy = coords.map(to);
  if (m <= 0) return closed ? [coords] : [];
  const polys: P[][][] = [];
  if (closed) polys.push([xy]);
  const oct = (c: P): P[] => { const r: P[] = []; for (let k = 0; k < 8; k++) { const a = (k * Math.PI) / 4 + Math.PI / 8; r.push([c[0] + (m / Math.cos(Math.PI / 8)) * Math.cos(a), c[1] + (m / Math.cos(Math.PI / 8)) * Math.sin(a)]); } r.push(r[0]); return r; };
  for (let i = 0; i < xy.length; i++) {
    polys.push([oct(xy[i])]);
    if (i + 1 < xy.length) {
      const a = xy[i], b = xy[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
      if (L < 1e-6) continue;
      const nx = (-dy / L) * m, ny = (dx / L) * m;
      polys.push([[[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny], [a[0] + nx, a[1] + ny]]]);
    }
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const u = (polygonClipping.union as any)(...polys) as number[][][][];
    return u.map((poly) => poly[0].map(back));
  } catch { return closed ? [coords] : []; }
}
