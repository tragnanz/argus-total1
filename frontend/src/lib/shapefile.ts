// Shapefile ESRI di poligoni (WGS84) con attributi, per le prescrizioni a rateo variabile: i terminali
// dei pivot e degli spandiconcime e i loro portali importano quasi tutti lo shapefile (.shp .shx .dbf .prj).
import JSZip from "jszip";

export type ShpField = { name: string; type: "N" | "C"; len?: number; dec?: number };
export type ShpFeature = { rings: number[][][][]; attrs: Record<string, string | number | null> };   // poligoni → anelli → [lon, lat]

const PRJ = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

const area2 = (r: number[][]) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return a; };   // < 0 orario (somma su vertice precedente)
function closed(r: number[][]) { const a = r[0], b = r[r.length - 1]; return a[0] === b[0] && a[1] === b[1] ? r : [...r, a]; }
// esterni in senso orario, buchi antiorari (convenzione dello shapefile)
function orient(poly: number[][][]): number[][][] {
  return poly.map((r, i) => { const c = closed(r), cw = area2(c) < 0; return (i === 0) === cw ? c : [...c].reverse(); });
}

export function shapefileParts(feats: ShpFeature[], fields: ShpField[]): { shp: ArrayBuffer; shx: ArrayBuffer; dbf: ArrayBuffer; prj: string } {
  const recs = feats.map((f) => {
    const parts = f.rings.flatMap((p) => orient(p));
    const pts = parts.flat();
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return { parts, n: pts.length, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
  const allBox = recs.length ? [Math.min(...recs.map((r) => r.box[0])), Math.min(...recs.map((r) => r.box[1])), Math.max(...recs.map((r) => r.box[2])), Math.max(...recs.map((r) => r.box[3]))] : [0, 0, 0, 0];
  const contentLen = (r: typeof recs[number]) => 4 + 32 + 4 + 4 + 4 * r.parts.length + 16 * r.n;
  const shpLen = 100 + recs.reduce((a, r) => a + 8 + contentLen(r), 0);
  const shp = new DataView(new ArrayBuffer(shpLen)), shx = new DataView(new ArrayBuffer(100 + 8 * recs.length));
  const header = (dv: DataView, lenBytes: number) => {
    dv.setInt32(0, 9994, false); dv.setInt32(24, lenBytes / 2, false); dv.setInt32(28, 1000, true); dv.setInt32(32, 5, true);
    allBox.forEach((v, i) => dv.setFloat64(36 + 8 * i, v, true));
  };
  header(shp, shpLen); header(shx, 100 + 8 * recs.length);
  let off = 100;
  recs.forEach((r, i) => {
    const cl = contentLen(r);
    shx.setInt32(100 + 8 * i, off / 2, false); shx.setInt32(104 + 8 * i, cl / 2, false);
    shp.setInt32(off, i + 1, false); shp.setInt32(off + 4, cl / 2, false); off += 8;
    shp.setInt32(off, 5, true); off += 4;
    r.box.forEach((v) => { shp.setFloat64(off, v, true); off += 8; });
    shp.setInt32(off, r.parts.length, true); shp.setInt32(off + 4, r.n, true); off += 8;
    let k = 0; for (const p of r.parts) { shp.setInt32(off, k, true); off += 4; k += p.length; }
    for (const p of r.parts) for (const [x, y] of p) { shp.setFloat64(off, x, true); shp.setFloat64(off + 8, y, true); off += 16; }
  });
  // DBF (dBase III)
  const fl = fields.map((f) => ({ ...f, len: f.len ?? (f.type === "N" ? 12 : 24), dec: f.type === "N" ? f.dec ?? 2 : 0 }));
  const recLen = 1 + fl.reduce((a, f) => a + f.len, 0), hdrLen = 32 + 32 * fl.length + 1;
  const dbf = new DataView(new ArrayBuffer(hdrLen + recLen * feats.length + 1));
  const d = new Date();
  dbf.setUint8(0, 3); dbf.setUint8(1, d.getFullYear() - 1900); dbf.setUint8(2, d.getMonth() + 1); dbf.setUint8(3, d.getDate());
  dbf.setUint32(4, feats.length, true); dbf.setUint16(8, hdrLen, true); dbf.setUint16(10, recLen, true);
  const ascii = (o: number, s: string, len: number) => { for (let i = 0; i < len; i++) dbf.setUint8(o + i, i < s.length ? Math.min(127, s.charCodeAt(i)) : 0x20); };
  fl.forEach((f, i) => {
    const o = 32 + 32 * i;
    for (let j = 0; j < 11; j++) dbf.setUint8(o + j, j < f.name.length ? f.name.charCodeAt(j) : 0);
    dbf.setUint8(o + 11, f.type.charCodeAt(0)); dbf.setUint8(o + 16, f.len); dbf.setUint8(o + 17, f.dec);
  });
  dbf.setUint8(hdrLen - 1, 0x0d);
  feats.forEach((ft, i) => {
    let o = hdrLen + recLen * i; dbf.setUint8(o, 0x20); o += 1;
    for (const f of fl) {
      const v = ft.attrs[f.name];
      const s = v == null ? "" : f.type === "N" ? Number(v).toFixed(f.dec) : String(v).normalize("NFD").replace(/[̀-ͯ]/g, "");
      ascii(o, f.type === "N" ? s.padStart(f.len).slice(-f.len) : s.slice(0, f.len), f.len); o += f.len;
    }
  });
  dbf.setUint8(hdrLen + recLen * feats.length, 0x1a);
  return { shp: shp.buffer, shx: shx.buffer, dbf: dbf.buffer, prj: PRJ };
}

export async function shapefileZip(name: string, feats: ShpFeature[], fields: ShpField[], readme?: string): Promise<Blob> {
  const p = shapefileParts(feats, fields), z = new JSZip();
  z.file(`${name}.shp`, p.shp); z.file(`${name}.shx`, p.shx); z.file(`${name}.dbf`, p.dbf); z.file(`${name}.prj`, p.prj);
  if (readme) z.file("LEGGIMI.txt", readme);
  return z.generateAsync({ type: "blob", mimeType: "application/zip" });
}

/** Settore circolare (spicchio) di un pivot come anello lon/lat: azimut da nord in senso orario. */
export function wedge(lat: number, lng: number, r: number, from: number, to: number, stepDeg = 2): number[][] {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110540;
  const span = ((to - from) % 360 + 360) % 360 || 360;
  const ring: number[][] = [[lng, lat]];
  const n = Math.max(2, Math.ceil(span / stepDeg));
  for (let i = 0; i <= n; i++) {
    const th = ((from + (span * i) / n) * Math.PI) / 180;
    ring.push([lng + (Math.sin(th) * r) / kx, lat + (Math.cos(th) * r) / ky]);
  }
  ring.push([lng, lat]);
  return ring;
}
