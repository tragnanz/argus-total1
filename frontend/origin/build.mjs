// Argus Origin — ricerca di grandi terreni da sviluppare.
//   npm run build:origin            → public/origin/index.html (pagina interna di Argus Total)
//   npm run build:origin -- --solo  → origin/Argus-Origin.html (file unico, si apre con doppio clic)
// I moduli di idrologia sono quelli di Total (src/lib/drenaggio): dopo averli toccati, rilanciare la build.
import { build } from "esbuild";
import { readFileSync as leggi, writeFileSync as scrivi } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const D = dirname(fileURLToPath(import.meta.url)), F = join(D, ".."), solo = process.argv.includes("--solo");
const js = async (f) => (await build({ entryPoints: [join(D, "src", f)], bundle: true, minify: true, format: "iife", write: false, logLevel: "warning" })).outputFiles[0].text;
const b64 = (p) => leggi(p).toString("base64"), sic = (s) => s.replaceAll("</script", "<\\/script");
// Come in Total: Inter si dichiara ma non si incorpora (se non è installato vale il carattere di sistema); Plus Jakarta Sans solo nella barra.
const font = [["Plus Jakarta Sans", 700, "PlusJakartaSans-700"], ["Plus Jakarta Sans", 800, "PlusJakartaSans-800"]]
  .map(([n, w, f]) => `@font-face{font-family:'${n}';font-weight:${w};src:url(data:font/woff2;base64,${b64(join(D, "font", f + ".woff2"))}) format('woff2')}`).join("");
const leaflet = leggi(join(F, "node_modules/leaflet/dist/leaflet.css"), "utf8").replace(/url\([^)]*\)/g, "none");
const ver = leggi(join(F, "src/app/page.tsx"), "utf8").match(/const REV = "(v[\d.]+)"/)[1];
const logo = "data:image/png;base64," + b64(join(F, "public/argusmark.png"));
const ic = (d) => `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`;
const html = `<!DOCTYPE html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Argus Origin</title><link rel="icon" href="${logo}">
<style>${font}${leaflet}${leggi(join(D, "src/stile.css"), "utf8")}</style></head><body data-v="criteri">
${solo ? "" : "<script>if(window.parent===window)location.replace('/')</script>"}
<div id="map"></div>
<header id="cima"><div class="sx0"><nav class="barra"><button class="logo" data-a="casa"><span><img src="${logo}" alt=""></span><span class="nm0"><b>Argus Origin</b><small>NABU</small></span></button><i class="sep"></i><button class="ico" data-a="casa">${ic("m3 11 9-7 9 7M5 10v10h14V10M10 20v-6h4v6")}</button>${solo ? "" : '<button data-a="total" class="tot"></button>'}<div class="cron"><button class="ico" data-a="annulla">${ic("M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-1")}<em hidden></em></button><button class="ico" data-a="rifai">${ic("m15 14 5-5-5-5M20 9H9a5 5 0 0 0 0 10h1")}<em hidden></em></button></div><button class="ico" data-a="avvisi">${ic("M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8M13.7 21a2 2 0 0 1-3.4 0")}<em hidden></em></button></nav>
<div class="attr"><button data-a="livelli">${ic("m12 2 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 17l9 5 9-5")}</button><button data-att="righello">${ic("M3 15 15 3l6 6L9 21zM7.5 10.5 9 12M10.5 7.5 12 9M13.5 4.5 15 6")}</button><button data-att="cerchi">${ic("M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 12h8.5M12 11.2v1.6")}</button><button data-att="quote">${ic("M3 20h18M3 17l5-7 3 3.5L16 5l5 12")}</button></div></div>
<form id="fcerca" class="cerca"><button type="button" data-a="gps">${ic("M12 2v4M12 18v4M2 12h4M18 12h4M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z")}</button><input id="q" autocomplete="off" enterkeyhint="search"><button id="vai"></button><div id="luoghi"></div></form>
<div class="dx0"><div class="barra arcb"><button class="ico" data-a="salvasubito">${ic("M5 3h11l4 4v14H4V3zM8 3v5h7V3M8 21v-7h8v7")}</button><button data-a="archivio" aria-expanded="false">${ic("M3 5h18v4H3zM5 9v11h14V9M10 13h4")}<span></span></button></div><div class="barra unita" role="group"><button data-uni="m"></button><button data-uni="i"></button></div><div class="barra dx"><select id="lingua"></select></div></div></header>
<div id="misura" role="status" hidden></div><div id="zonabar" role="status" hidden></div><section id="campana" class="pan" hidden></section>
<aside id="criteri" class="pan"></aside><aside id="risultati" class="pan"></aside><aside id="climap" class="pan"></aside><aside id="archivio" class="pan" hidden></aside><input type="file" id="filearc" accept=".origin" hidden><nav id="menu"><button data-tab="criteri"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg><span></span></button><button data-tab="risultati"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4v16M12 4v16M19 4v16"/><circle cx="5" cy="8" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="16" r="1.3"/></svg><span></span></button><button data-tab="clima"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1"/><path d="M10 20h8a3 3 0 0 0 0-6 4.5 4.5 0 0 0-8.6 1.2A2.5 2.5 0 0 0 10 20z"/></svg><span></span></button></nav>
<div class="str"><button data-a="piu" aria-label="Zoom +">${ic("M12 5v14M5 12h14")}</button><button data-a="meno" aria-label="Zoom −">${ic("M5 12h14")}</button></div>
<div id="info" role="note" hidden><span></span><small>Argus Origin ${ver} · © ${new Date().getFullYear()} Nabu Srl · P.IVA 02918960358</small></div>
<section id="assist" role="dialog" hidden><header><b></b><button data-a="assist">${ic("M6 6l12 12M18 6 6 18")}</button></header><div id="dialogo" aria-live="polite"></div><form id="fassist"><textarea rows="3"></textarea><button class="b1"></button></form></section>
<div id="aiuti"><button data-a="info" aria-expanded="false">${ic("M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 7.6v.6")}</button><button data-a="assist" aria-expanded="false">${ic("M4 5h16v12H9l-5 4zM12 8v6M9 11h6")}</button></div>
<div id="livelli" class="pan" hidden></div><div id="legenda" hidden></div><div id="avviso" role="status" hidden></div><div id="fase" role="status" hidden><b></b><div><i></i></div></div>
${solo ? `<script type="application/octet-stream" id="idx">${b64(join(F, "public/origin/idx.bin"))}</script><script type="application/octet-stream" id="dfalda">${b64(join(F, "public/origin/falda.bin"))}</script><script type="application/json" id="dterre">${leggi(join(F, "public/origin/terre.json"), "utf8")}</script>` : ""}
<script>const WORKER_SRC=${sic(JSON.stringify(await js("worker.ts")))};</script><script>${sic(await js("ui.ts"))}</script></body></html>`;
const out = solo ? join(D, "Argus-Origin.html") : join(F, "public/origin/index.html");
scrivi(out, html); console.log(out, Math.round(html.length / 1024) + " KB");
