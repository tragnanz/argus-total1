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
const font = [["Inter", 400, "Inter-Regular"], ["Inter", 600, "Inter-SemiBold"], ["Inter", 700, "Inter-Bold"], ["Plus Jakarta Sans", 800, "PlusJakartaSans-800"]]
  .map(([n, w, f]) => `@font-face{font-family:'${n}';font-weight:${w};src:url(data:font/woff2;base64,${b64(join(D, "font", f + ".woff2"))}) format('woff2')}`).join("");
const leaflet = leggi(join(F, "node_modules/leaflet/dist/leaflet.css"), "utf8").replace(/url\([^)]*\)/g, "none");
const logo = "data:image/png;base64," + b64(join(F, "public/argusmark.png"));
const ic = (d) => `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`;
const html = `<!DOCTYPE html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Argus Origin</title><link rel="icon" href="${logo}">
<style>${font}${leaflet}${leggi(join(D, "src/stile.css"), "utf8")}</style></head><body data-v="criteri">
${solo ? "" : "<script>if(window.parent===window)location.replace('/')</script>"}
<div id="map"></div>
<nav class="barra"><div class="logo"><span><img src="${logo}" alt="Argus"></span><div><b>Argus Origin</b><small>NABU</small></div></div>${solo ? "" : '<button data-a="total" class="tot"></button>'}<button data-tab="criteri"></button><button data-tab="risultati"></button>${solo ? '<select id="lingua" aria-label="Lingua"></select>' : ""}</nav>
<aside id="criteri" class="pan"></aside><aside id="risultati" class="pan"></aside>
<div class="str"><button data-a="livelli">${ic("m12 3 9 5-9 5-9-5zM3 13l9 5 9-5")}</button><button data-a="piu" aria-label="Zoom +">${ic("M12 5v14M5 12h14")}</button><button data-a="meno" aria-label="Zoom −">${ic("M5 12h14")}</button></div>
<div id="livelli" class="pan" hidden></div><div id="legenda" hidden></div><div id="avviso" role="status" hidden></div><div id="fase" role="status" hidden><b></b><div><i></i></div></div>
${solo ? `<script type="application/octet-stream" id="idx">${b64(join(F, "public/origin/idx.bin"))}</script><script type="application/octet-stream" id="dfalda">${b64(join(F, "public/origin/falda.bin"))}</script><script type="application/json" id="dterre">${leggi(join(F, "public/origin/terre.json"), "utf8")}</script>` : ""}
<script>const WORKER_SRC=${sic(JSON.stringify(await js("worker.ts")))};</script><script>${sic(await js("ui.ts"))}</script></body></html>`;
const out = solo ? join(D, "Argus-Origin.html") : join(F, "public/origin/index.html");
scrivi(out, html); console.log(out, Math.round(html.length / 1024) + " KB");
