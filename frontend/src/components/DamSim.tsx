"use client";
// Dighe › Simulazione: per un sito e un'altezza d'acqua, movimenti terra della diga in terra,
// bilancio dell'invaso mese per mese (anno medio) e giorni/mesi di scorta immagazzinati.
import { useMemo, useState } from "react";
import type * as api from "@/lib/api";

type Fmt = (n: number, o?: Intl.NumberFormatOptions) => string;
type T = (k: string, v?: Record<string, string | number>) => string;
export type SimSite = { key: string; label: string; site: api.DamSite };

const MDAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const DEAD = 0.1;               // volume morto: il 10% resta sul fondo (come nel bilancio del server)
const STRIP_M = 0.3;            // scotico del terreno vegetale sotto il rilevato
const BANK = 1.15;              // m³ in banco per m³ compattato (calo di volume con la compattazione)
const LOOSE = 1.25;             // rigonfiamento: m³ sciolti (sul camion) per m³ in banco
const TEAM_M3_DAY = 500;        // squadra tipo (escavatore, 2–3 dumper, rullo, autobotte): m³ compattati al giorno
const TRUCK_M3 = 10;            // dumper/camion: m³ sciolti a viaggio

export default function DamSim({ sites, need, rain, eto, t, fmt, lang, uM, uHa, initial }: {
  sites: SimSite[]; need: api.DamNeed | null | undefined; rain: number[]; eto: number[];
  t: T; fmt: Fmt; lang: string; uM: (m: number, dp?: number) => string; uHa: (ha: number, dp?: number) => string; initial?: string | null;
}) {
  const [key, setKey] = useState<string>(initial && sites.some((s) => s.key === initial) ? initial : sites[0]?.key ?? "");
  const cur = sites.find((s) => s.key === key) ?? sites[0];
  const curve = useMemo(() => (cur?.site.curve ?? []).filter((c) => c.store_m3?.length === 12), [cur]);
  const [hSel, setHSel] = useState<Record<string, number>>({});
  if (!cur) return <p className="text-[12px] text-sage-dark bg-panel rounded-lg px-3 py-3 text-center" data-dam-sim-empty>{t("Prima cerca i siti (o valuta un sito tuo): la simulazione parte da una diga trovata.")}</p>;
  const d = cur.site;
  const h = hSel[cur.key] ?? d.h_m;
  const c = curve.find((x) => Math.abs(x.h_m - h) < 0.01) ?? curve.find((x) => Math.abs(x.h_m - d.h_m) < 0.01) ?? null;
  const n0 = (v: number) => fmt(Math.round(v)), n1 = (v: number) => fmt(v, { maximumFractionDigits: 1 });
  const m3 = (v: number) => `${n0(v)} m³`;
  const monS = (i: number) => { try { return new Date(2000, i, 1).toLocaleString(lang, { month: "short" }); } catch { return String(i + 1); } };
  const monL = (i: number) => { try { return new Date(2000, i, 1).toLocaleString(lang, { month: "long" }); } catch { return String(i + 1); } };

  // ---- dati dell'altezza scelta (dal server, per ogni altezza valutata)
  const H = c ?? { h_m: d.h_m, z_fsl: d.z_fsl, z_crest: d.z_crest, len_m: d.len_m, fill_m3: d.fill_m3, foot_m2: d.foot_m2 ?? d.fill_m3 / Math.max(1, d.h_m) * 2,
    vol_m3: d.vol_m3, area_ha: d.area_ha, net_m3: d.net_m3, evap_m3: d.evap_m3, spill_m3: d.spill_m3 ?? 0, floods_fields: !!d.floods_fields, flooded_field_ha: d.flooded_field_ha ?? 0,
    store_m3: (d.fill_month_pct ?? Array(12).fill(0)).map((p) => (p / 100) * d.vol_m3), evap_m: Array(12).fill(0), draw_m: Array(12).fill(0), spill_m: Array(12).fill(0), rain_lake_m: Array(12).fill(0), short_m: Array(12).fill(0) };
  const inflow = d.inflow_month_m3 ?? Array(12).fill(0);
  const hDam = H.z_crest - d.z_bed;                         // altezza del rilevato sul fondo
  const crestW = H.h_m < 6 ? 3 : 4;
  const fb = H.z_crest - H.z_fsl;

  // ---- movimenti terra
  const strip = (H.foot_m2 ?? 0) * STRIP_M;
  const trD = Math.max(1.5, Math.min(3, hDam / 3)), trW = 3;
  const trench = H.len_m * trW * trD;
  const spW = Math.max(5, Math.min(40, Math.round((d.catch_ha / 100) * 3)));    // ~3 m di soglia per km² di bacino
  const spL = Math.max(30, Math.round(hDam * 6));
  const spill = spW * spL * (fb + 0.5);
  const embank = H.fill_m3;
  const borrowBank = (embank + trench) * BANK;
  const borrowLoose = borrowBank * LOOSE;
  const totalMoved = strip + trench + spill + borrowBank;
  const days = Math.ceil((embank + trench) / TEAM_M3_DAY);
  const trips = Math.ceil(borrowLoose / TRUCK_M3);
  const lakeM2 = H.area_ha * 1e4;
  const borrowDepth = lakeM2 > 0 ? borrowBank / (lakeM2 * 0.5) : 0;            // presa nella metà più bassa dell'invaso

  // ---- acqua e scorta
  const dm = need?.month_m3 && need.month_m3.length === 12 ? need.month_m3 : null;
  const irrDays = dm ? dm.reduce((a, v, i) => a + (v > 0 ? MDAYS[i] : 0), 0) : 0;
  const dayAvg = dm && irrDays ? dm.reduce((a, v) => a + v, 0) / irrDays : need?.m3 && need.weeks ? need.m3 / (need.weeks * 7) : 0;
  const dayPeak = dm ? Math.max(...dm.map((v, i) => v / MDAYS[i])) : need?.peak_mm_day && need.ha ? need.peak_mm_day * 10 * need.ha : dayAvg;
  const usable = (v: number) => Math.max(0, v - DEAD * H.vol_m3);
  const stDays = H.store_m3.map((v) => (dayAvg > 0 ? usable(v) / dayAvg : null));
  const mMax = H.store_m3.indexOf(Math.max(...H.store_m3));
  const best = usable(H.store_m3[mMax] ?? 0);
  const bestDays = dayAvg > 0 ? best / dayAvg : null, bestPeak = dayPeak > 0 ? best / dayPeak : null;
  const short = H.short_m.reduce((a, v) => a + v, 0);
  const cover = need?.m3 ? Math.min(999, Math.round((H.net_m3 / need.m3) * 100)) : null;
  // durata della scorta senza altre piogge, partendo pieno quanto a fine mMax: prelievi del calendario + evaporazione
  const autonomy = (() => {
    if (!dm || best <= 0) return null;
    let V = H.store_m3[mMax], n = 0;
    for (let k = 1; k <= 24 && n < 730; k++) {
      const m = (mMax + k) % 12;
      for (let g = 0; g < MDAYS[m]; g++) {
        const A = lakeM2 * Math.pow(Math.max(0, V) / Math.max(1, H.vol_m3), 2 / 3);
        V -= dm[m] / MDAYS[m] + (A * (eto[m] ?? 0) * 1.05) / 1000 / MDAYS[m];
        if (V <= DEAD * H.vol_m3) return { days: n, until: m };
        n++;
      }
    }
    return { days: n, until: -1 };
  })();
  const dTxt = (v: number | null) => (v == null ? "–" : v >= 365 ? `${n1(v / 30.4)} ${t("mesi")}` : `${n0(v)} ${t("giorni")}`);

  return (
    <div className="space-y-3" data-dam-sim>
      {/* scelta del sito e dell'altezza */}
      <div className="flex flex-wrap gap-1" data-dam-sim-sites>
        {sites.map((s) => (
          <button key={s.key} type="button" onClick={() => setKey(s.key)} data-dam-sim-site={s.key}
            className={"rounded-md px-2.5 py-1 text-[11px] font-bold " + (s.key === cur.key ? "bg-[#b91c1c] text-white" : "bg-panel text-brand-darker")}>{s.label}</button>))}
      </div>
      {curve.length > 1 && (
        <div>
          <div className="text-[11px] text-sage-dark mb-1">{t("Altezza d'acqua alla diga")}</div>
          <div className="flex flex-wrap gap-1" data-dam-sim-heights>
            {curve.map((x) => (
              <button key={x.h_m} type="button" onClick={() => setHSel((o) => ({ ...o, [cur.key]: x.h_m }))} data-dam-sim-h={x.h_m}
                title={x.floods_fields ? t("allaga {a} di campo", { a: uHa(x.flooded_field_ha, 1) }) : undefined}
                className={"relative rounded-md px-2 py-1 text-[11px] font-semibold tabular-nums " + (Math.abs(x.h_m - H.h_m) < 0.01 ? "bg-brand-darker text-white" : "bg-panel text-brand-darker")}>
                {n1(x.h_m)} m{x.floods_fields ? " ⚠" : ""}
                {Math.abs(x.h_m - d.h_m) < 0.01 && <span className="absolute -top-1.5 -right-1 rounded-full bg-brand-mid px-1 text-[8px] leading-[12px] text-white">★</span>}
              </button>))}
          </div>
          <p className="mt-1 text-[10px] text-sage-dark">★ {t("altezza consigliata da Argus")}</p>
        </div>
      )}

      {/* numeri principali */}
      <div className="grid grid-cols-2 gap-1.5" data-dam-sim-kpi>
        <Kpi k={t("Acqua invasata")} v={m3(H.vol_m3)} s={`${uHa(H.area_ha, 1)} · ${t("profondità media {d}", { d: uM(H.vol_m3 / Math.max(1, lakeM2), 1) })}`} />
        <Kpi k={t("Acqua utile in un anno")} v={m3(H.net_m3)} s={cover != null ? (cover >= 100 ? t("copre il fabbisogno") : t("copre il {p}%", { p: String(cover) })) : t("senza prelievi")} accent={cover != null && cover < 100 ? "amber" : undefined} />
        <Kpi k={t("Terra da muovere")} v={m3(totalMoved)} s={t("{r} m³ d'acqua per m³ di rilevato", { r: n1(H.vol_m3 / Math.max(1, embank)) })} />
        <Kpi k={t("Scorta a fine {m}", { m: monL(mMax) })} v={dTxt(bestDays)} s={bestPeak != null ? t("{d} al consumo di punta", { d: dTxt(bestPeak) }) : m3(best)} data="reserve" />
      </div>

      {/* ---------------- movimenti terra */}
      <section className="rounded-lg bg-panel px-2.5 py-2 space-y-2" data-dam-sim-earth>
        <div className="text-[12px] font-semibold text-brand-darker">{t("Movimenti terra")}</div>
        {d.profile && d.profile.length > 3 && <AxisProfile pts={d.profile} zFsl={H.z_fsl} zCrest={H.z_crest} t={t} fmt={fmt} />}
        <DamSection H={hDam} hw={H.h_m} b={crestW} trD={trD} t={t} fmt={fmt} />
        <table className="w-full text-[11px] tabular-nums" data-dam-sim-earth-table>
          <tbody>
            <Row k={t("Scotico del terreno vegetale ({c} cm sotto il rilevato, {a})", { c: String(STRIP_M * 100), a: `${n0(H.foot_m2 ?? 0)} m²` })} v={m3(strip)} />
            <Row k={t("Scavo del taglione ({w} × {d} m lungo l'asse)", { w: String(trW), d: n1(trD) })} v={m3(trench)} />
            <Row k={t("Scavo dello sfioratore laterale (soglia {w} m, lungo {l} m, stima di massima)", { w: String(spW), l: String(spL) })} v={m3(spill)} />
            <Row k={t("Rilevato compattato (corpo diga)")} v={m3(embank)} b />
            <Row k={t("Riempimento del taglione con terra argillosa compattata")} v={m3(trench)} />
            <Row k={t("Terra da cava, in banco (calo di compattazione {p}%)", { p: String(Math.round((BANK - 1) * 100)) })} v={m3(borrowBank)} />
            <Row k={t("Terra da trasportare, sciolta (rigonfiamento {p}%)", { p: String(Math.round((LOOSE - 1) * 100)) })} v={m3(borrowLoose)} />
            <Row k={t("Totale scavi e riporti")} v={m3(totalMoved)} b />
          </tbody>
        </table>
        <div className="grid grid-cols-2 gap-1.5 text-[11px]">
          <div className="rounded-md bg-white px-2 py-1.5"><div className="text-sage-dark text-[10px]">{t("Tempo di lavoro")}</div><b className="text-brand-darker" data-dam-sim-days>{t("{n} giorni", { n: n0(days) })}</b><div className="text-[10px] text-sage-dark">{t("una squadra tipo, {v} m³ compattati al giorno", { v: n0(TEAM_M3_DAY) })}</div></div>
          <div className="rounded-md bg-white px-2 py-1.5"><div className="text-sage-dark text-[10px]">{t("Viaggi di camion")}</div><b className="text-brand-darker">{n0(trips)}</b><div className="text-[10px] text-sage-dark">{t("da {v} m³ sciolti", { v: String(TRUCK_M3) })}</div></div>
        </div>
        {lakeM2 > 0 && <p className="text-[11px] text-brand-darker">{t("Se la terra si prende dentro l'invaso, nella metà più bassa, il fondo scende di circa {d} e l'invaso guadagna {v}.", { d: uM(borrowDepth, 1), v: m3(borrowBank) })}</p>}
        <p className="text-[10px] text-sage-dark leading-snug text-justify">{t("Diga omogenea in terra: coronamento {b} m, scarpa di monte 1:3, di valle 1:2,5, franco {f} sopra l'acqua. Sfioratore laterale su terreno naturale dimensionato a stima sul bacino: va verificato sulla piena di progetto.", { b: String(crestW), f: uM(fb, 1) })}</p>
      </section>

      {/* ---------------- acqua mese per mese */}
      <section className="rounded-lg bg-panel px-2.5 py-2 space-y-2" data-dam-sim-water>
        <div className="text-[12px] font-semibold text-brand-darker">{t("Volumi d'acqua mese per mese (anno medio)")}</div>
        <WaterChart inflow={inflow} rainLake={H.rain_lake_m} evap={H.evap_m} draw={H.draw_m} spill={H.spill_m} store={H.store_m3} vmax={H.vol_m3} monS={monS} t={t} fmt={fmt} />
        <div className="overflow-x-auto">
          <table className="w-full text-[10px] tabular-nums" data-dam-sim-month-table>
            <thead><tr className="text-sage-dark">
              <th className="text-left font-normal">{t("Mese")}</th><th className="text-right font-normal">{t("Entra")}</th><th className="text-right font-normal">{t("Evapora")}</th>
              <th className="text-right font-normal">{t("Irriga")}</th><th className="text-right font-normal">{t("Sfiora")}</th><th className="text-right font-normal">{t("Invaso")}</th><th className="text-right font-normal">{t("Scorta")}</th></tr></thead>
            <tbody>
              {H.store_m3.map((v, i) => (
                <tr key={i} className={"border-t border-black/5 " + (i === mMax ? "font-semibold text-brand-darker" : "")}>
                  <td className="capitalize">{monS(i)}</td>
                  <td className="text-right">{n0((inflow[i] ?? 0) + (H.rain_lake_m[i] ?? 0))}</td>
                  <td className="text-right">{n0(H.evap_m[i] ?? 0)}</td>
                  <td className={"text-right " + ((H.short_m[i] ?? 0) > 1 ? "text-amber-700" : "")}>{n0(H.draw_m[i] ?? 0)}{(H.short_m[i] ?? 0) > 1 ? "*" : ""}</td>
                  <td className="text-right">{n0(H.spill_m[i] ?? 0)}</td>
                  <td className="text-right">{fmt(Math.round((v / Math.max(1, H.vol_m3)) * 100))}%</td>
                  <td className="text-right" data-dam-sim-days-month={i}>{stDays[i] == null ? "–" : stDays[i]! >= 365 ? `${n1(stDays[i]! / 30.4)} ${t("mesi")}` : `${n0(stDays[i]!)} g`}</td>
                </tr>))}
            </tbody>
          </table>
        </div>
        <p className="text-[10px] text-sage-dark leading-snug text-justify">{t("Volumi in m³. Entra: deflusso del bacino e pioggia sullo specchio. Scorta: acqua utile a fine mese (senza il 10% sul fondo) divisa per il consumo medio dei giorni d'irrigazione, {v} al giorno.", { v: m3(dayAvg) })}{short > 1 ? " " + t("* mese in cui l'acqua non basta: mancano {v} nell'anno.", { v: m3(short) }) : ""}</p>
      </section>

      {/* ---------------- scorta */}
      <section className="rounded-lg bg-white border border-black/5 px-2.5 py-2 space-y-1 text-[12px]" data-dam-sim-reserve>
        <div className="text-[12px] font-semibold text-brand-darker">{t("Scorta immagazzinata")}</div>
        {dayAvg > 0 ? (<>
          <p className="text-brand-darker text-justify" data-dam-sim-reserve-txt>{t("A fine {m} l'invaso contiene {v} utili: {d} di irrigazione al consumo medio ({a}/giorno), {p} al consumo di punta ({q}/giorno).",
            { m: monL(mMax), v: m3(best), d: dTxt(bestDays), a: m3(dayAvg), p: dTxt(bestPeak), q: m3(dayPeak) })}</p>
          {autonomy && <p className="text-sage-dark text-justify">{autonomy.until >= 0
            ? t("Senza altre piogge, con i prelievi della stagione e l'evaporazione, la scorta dura {n} giorni: si esaurisce a {m}.", { n: n0(autonomy.days), m: monL(autonomy.until) })
            : t("Senza altre piogge, con i prelievi della stagione e l'evaporazione, la scorta dura più di due anni.")}</p>}
          <p className="text-sage-dark">{t("Fabbisogno della stagione: {v} · acqua consegnata in un anno medio: {n}", { v: m3(need?.m3 ?? 0), n: m3(H.net_m3) })}</p>
        </>) : <p className="text-sage-dark">{t("Imposta coltura, ettari e settimane in «Dimensionamento dell'invaso» per calcolare i giorni di scorta.")}</p>}
        {H.floods_fields && <p className="text-amber-700">{t("Con questa altezza l'invaso allaga {a} di campo.", { a: uHa(H.flooded_field_ha, 1) })}</p>}
      </section>
      <p className="text-[10px] text-sage-dark leading-snug text-justify">{t("Simulazione di massima dal rilievo satellitare: per il progetto servono rilievo topografico, prove geotecniche della terra di cava e della fondazione, e il calcolo dello sfioratore sulla piena.")}</p>
    </div>
  );
}

function Kpi({ k, v, s, accent, data }: { k: string; v: string; s: string; accent?: "amber"; data?: string }) {
  return (
    <div className="rounded-lg bg-white border border-black/5 px-2.5 py-2" data-dam-sim-kpi-item={data}>
      <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-sage-dark">{k}</div>
      <div className="text-[15px] font-extrabold text-brand-darker tabular-nums leading-tight">{v}</div>
      <div className={"text-[10px] leading-tight " + (accent === "amber" ? "text-amber-700" : "text-sage-dark")}>{s}</div>
    </div>
  );
}
function Row({ k, v, b }: { k: string; v: string; b?: boolean }) {
  return <tr className={"border-t border-black/5 " + (b ? "font-semibold text-brand-darker" : "text-sage-dark")}><td className="py-0.5 pr-2">{k}</td><td className="py-0.5 text-right whitespace-nowrap">{v}</td></tr>;
}

// Profilo del terreno lungo l'asse con l'acqua e il coronamento: la parte in marrone scuro è il rilevato.
function AxisProfile({ pts, zFsl, zCrest, t, fmt }: { pts: number[][]; zFsl: number; zCrest: number; t: T; fmt: Fmt }) {
  const W = 320, Hh = 124, pl = 30, pr = 6, pt = 12, pb = 18;
  const x0 = pts[0][0], x1 = pts[pts.length - 1][0];
  const zmin = Math.min(...pts.map((p) => p[1])), zmax = Math.max(zCrest + 1, Math.max(...pts.map((p) => p[1])));
  const X = (x: number) => pl + ((x - x0) / Math.max(1, x1 - x0)) * (W - pl - pr);
  const Y = (z: number) => pt + (1 - (z - zmin + 0.5) / Math.max(1, zmax - zmin + 0.5)) * (Hh - pt - pb);
  const ground = pts.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(" ");
  // rilevato: tra terreno e coronamento dove il terreno sta sotto
  const dam = pts.filter((p) => p[1] < zCrest);
  const damPoly = dam.length > 1 ? [`${X(dam[0][0])},${Y(zCrest)}`, ...dam.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`), `${X(dam[dam.length - 1][0])},${Y(zCrest)}`].join(" ") : "";
  const wet = pts.filter((p) => p[1] < zFsl);
  const wetPoly = wet.length > 1 ? [`${X(wet[0][0])},${Y(zFsl)}`, ...wet.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`), `${X(wet[wet.length - 1][0])},${Y(zFsl)}`].join(" ") : "";
  const ticks = [zmin, (zmin + zmax) / 2, zmax].map((z) => Math.round(z));
  return (
    <figure data-dam-sim-profile>
      <figcaption className="text-[10px] text-sage-dark">{t("Profilo lungo l'asse della diga (da spalla a spalla, {l} m)", { l: fmt(Math.round(x1 - x0)) })}</figcaption>
      <svg viewBox={`0 0 ${W} ${Hh}`} className="w-full h-auto">
        <polygon points={`${X(x0)},${Hh - pb} ${ground} ${X(x1)},${Hh - pb}`} fill="#e9dcc6" />
        {wetPoly && <polygon points={wetPoly} fill="#93c5fd" opacity="0.55" />}
        {damPoly && <polygon points={damPoly} fill="#a16207" opacity="0.85" />}
        <polyline points={ground} fill="none" stroke="#7c5a2d" strokeWidth="1.4" />
        <line x1={pl} x2={W - pr} y1={Y(zCrest)} y2={Y(zCrest)} stroke="#7c2d12" strokeWidth="1" strokeDasharray="4 3" />
        <line x1={pl} x2={W - pr} y1={Y(zFsl)} y2={Y(zFsl)} stroke="#2563eb" strokeWidth="1" />
        <text x={W - pr} y={Y(zCrest) - 2} textAnchor="end" fontSize="8" fill="#7c2d12">{t("coronamento")} {fmt(zCrest, { maximumFractionDigits: 1 })} m</text>
        <text x={W - pr} y={Y(zFsl) + 9} textAnchor="end" fontSize="8" fill="#1d4ed8">{t("acqua")} {fmt(zFsl, { maximumFractionDigits: 1 })} m</text>
        {ticks.map((z) => <text key={z} x={pl - 3} y={Y(z) + 3} textAnchor="end" fontSize="8" fill="#5b6b60">{fmt(z)}</text>)}
        <text x={pl} y={Hh - 4} fontSize="8" fill="#5b6b60">0</text>
        <text x={W - pr} y={Hh - 4} textAnchor="end" fontSize="8" fill="#5b6b60">{fmt(Math.round(x1 - x0))} m</text>
      </svg>
    </figure>
  );
}

// Sezione tipo del rilevato nel punto più alto, con le quote.
function DamSection({ H, hw, b, trD, t, fmt }: { H: number; hw: number; b: number; trD: number; t: T; fmt: Fmt }) {
  const up = 3, dn = 2.5;
  const base = b + (up + dn) * H;
  const W = 320, Hh = 96, pad = 14;
  const k = Math.min((W - 2 * pad) / base, (Hh - 22) / Math.max(H + trD, 1));
  const gx = (x: number) => W / 2 + (x - base / 2) * k;   // x in metri dal piede di monte
  const gy = (z: number) => Hh - 6 - Math.max(trD, 0) * k - z * k;
  const p = [[0, 0], [up * H, H], [up * H + b, H], [base, 0]];
  const wx = up * (H - hw > 0 ? hw : H);
  const f1 = (v: number) => fmt(v, { maximumFractionDigits: 1 });
  return (
    <figure data-dam-sim-section>
      <figcaption className="text-[10px] text-sage-dark">{t("Sezione tipo nel punto più alto")} · {t("base {b} m · altezza {h} m · taglione {d} m", { b: f1(base), h: f1(H), d: f1(trD) })}</figcaption>
      <svg viewBox={`0 0 ${W} ${Hh}`} className="w-full h-auto">
        <line x1={0} x2={W} y1={gy(0)} y2={gy(0)} stroke="#7c5a2d" strokeWidth="1.2" />
        <rect x={gx(up * H + b / 2) - (3 * k) / 2} y={gy(0)} width={3 * k} height={trD * k} fill="#78350f" opacity="0.75" />
        <polygon points={`${gx(0)},${gy(0)} ${gx(wx)},${gy(Math.min(hw, H))} ${gx(0) - 20},${gy(Math.min(hw, H))} ${gx(0) - 20},${gy(0)}`} fill="#93c5fd" opacity="0.6" />
        <polygon points={p.map(([x, z]) => `${gx(x).toFixed(1)},${gy(z).toFixed(1)}`).join(" ")} fill="#a16207" opacity="0.85" stroke="#713f12" strokeWidth="1" />
        <text x={gx(up * H + b / 2)} y={gy(H) - 3} textAnchor="middle" fontSize="8" fill="#713f12">{t("coronamento")} {b} m</text>
        <text x={gx(up * H * 0.45)} y={gy(H * 0.45) - 4} textAnchor="end" fontSize="8" fill="#1e3a8a">1:{up}</text>
        <text x={gx(up * H + b + dn * H * 0.55)} y={gy(H * 0.45) - 4} fontSize="8" fill="#713f12">1:{fmt(dn)}</text>
      </svg>
    </figure>
  );
}

// Barre: sopra l'acqua che entra, sotto quella che esce; linea: acqua nell'invaso a fine mese.
function WaterChart({ inflow, rainLake, evap, draw, spill, store, vmax, monS, t, fmt }: {
  inflow: number[]; rainLake: number[]; evap: number[]; draw: number[]; spill: number[]; store: number[]; vmax: number; monS: (i: number) => string; t: T; fmt: Fmt;
}) {
  const W = 320, Hh = 150, pl = 6, pr = 6, mid = 78, top = 10, bot = 18;
  const inn = inflow.map((v, i) => v + (rainLake[i] ?? 0));
  const out = evap.map((v, i) => v + (draw[i] ?? 0) + (spill[i] ?? 0));
  const mx = Math.max(1, ...inn, ...out);
  const up = mid - top, dn = Hh - bot - mid;
  const bw = (W - pl - pr) / 12;
  const sY = (v: number) => top + (1 - v / Math.max(1, vmax)) * (Hh - bot - top);
  const line = store.map((v, i) => `${(pl + bw * (i + 0.5)).toFixed(1)},${sY(v).toFixed(1)}`).join(" ");
  const kk = (v: number) => (v >= 1e6 ? `${fmt(+(v / 1e6).toFixed(1))} M` : v >= 1e3 ? `${fmt(Math.round(v / 1e3))} k` : fmt(Math.round(v)));
  return (
    <figure data-dam-sim-chart>
      <svg viewBox={`0 0 ${W} ${Hh}`} className="w-full h-auto">
        {inn.map((v, i) => {
          const x = pl + bw * i + bw * 0.15, w = bw * 0.7;
          const hi = (inflow[i] / mx) * up, hr = ((rainLake[i] ?? 0) / mx) * up;
          const he = (evap[i] / mx) * dn, hd = ((draw[i] ?? 0) / mx) * dn, hs = ((spill[i] ?? 0) / mx) * dn;
          return (
            <g key={i}>
              <title>{`${monS(i)}: +${fmt(Math.round(v))} m³ / −${fmt(Math.round(out[i]))} m³`}</title>
              <rect x={x} y={mid - hi} width={w} height={hi} fill="#3b82f6" />
              <rect x={x} y={mid - hi - hr} width={w} height={hr} fill="#93c5fd" />
              <rect x={x} y={mid} width={w} height={hd} fill="#16a34a" />
              <rect x={x} y={mid + hd} width={w} height={he} fill="#f59e0b" />
              <rect x={x} y={mid + hd + he} width={w} height={hs} fill="#94a3b8" />
              <text x={x + w / 2} y={Hh - 5} textAnchor="middle" fontSize="8" fill="#5b6b60">{monS(i).slice(0, 3)}</text>
            </g>);
        })}
        <line x1={pl} x2={W - pr} y1={mid} y2={mid} stroke="#94a3b8" strokeWidth="0.6" />
        <polyline points={line} fill="none" stroke="#1e3a8a" strokeWidth="1.8" />
        {store.map((v, i) => <circle key={i} cx={pl + bw * (i + 0.5)} cy={sY(v)} r="1.8" fill="#1e3a8a" />)}
        <text x={pl} y={top - 2} fontSize="8" fill="#5b6b60">{t("entra")} ↑ {kk(mx)} m³</text>
        <text x={W - pr} y={top - 2} textAnchor="end" fontSize="8" fill="#1e3a8a">— {t("invaso")} ({t("pieno")} {kk(vmax)} m³)</text>
      </svg>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-sage-dark">
        <Leg c="#3b82f6" l={t("deflusso dal bacino")} /><Leg c="#93c5fd" l={t("pioggia sullo specchio")} /><Leg c="#16a34a" l={t("prelievo per irrigare")} />
        <Leg c="#f59e0b" l={t("evaporazione")} /><Leg c="#94a3b8" l={t("sfioro")} />
      </div>
    </figure>
  );
}
const Leg = ({ c, l }: { c: string; l: string }) => <span className="inline-flex items-center gap-1"><span className="inline-block h-2 w-2 rounded-sm" style={{ background: c }} />{l}</span>;
