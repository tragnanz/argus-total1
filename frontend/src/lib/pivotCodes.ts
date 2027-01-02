// Codice dei pivot a file: lettera per la fila (da nord a sud) e numero da ovest a est (A1, A2, B1…). Due pivot sono
// nella stessa fila se i centri distano in latitudine meno di metà del raggio più piccolo.
export function pivotCodes(pivots: { lat: number; lng: number; r: number }[]): string[] {
  const idx = pivots.map((p, k) => ({ p, k })).sort((a, b) => b.p.lat - a.p.lat);
  const rows: { lat: number; tol: number; items: typeof idx }[] = [];
  for (const it of idx) {
    const tol = (Math.max(20, it.p.r) * 0.5) / 110540;
    const row = rows.find((r) => Math.abs(r.lat - it.p.lat) <= Math.min(r.tol, tol));
    if (row) { row.items.push(it); row.lat = row.items.reduce((a, x) => a + x.p.lat, 0) / row.items.length; }
    else rows.push({ lat: it.p.lat, tol, items: [it] });
  }
  rows.sort((a, b) => b.lat - a.lat);
  const letter = (n: number) => { let s = ""; n += 1; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const out: string[] = Array(pivots.length).fill("");
  rows.forEach((r, ri) => r.items.sort((a, b) => a.p.lng - b.p.lng).forEach((it, j) => { out[it.k] = `${letter(ri)}${j + 1}`; }));
  return out;
}
