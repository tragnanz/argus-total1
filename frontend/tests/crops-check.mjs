// Ogni coltura dell'elenco principale deve esistere in tutte le tabelle (clima, sesti, gruppi, edifici, rese). Uso: node tests/crops-check.mjs
import fs from "node:fs";
const rd = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8"), P = rd("app/page.tsx");
const cut = (s, a) => { const i = s.indexOf(a); if (i < 0) throw new Error(a); return s.slice(i, s.indexOf("\n}", i) < 0 ? undefined : Math.min(...["\n};", "\n];", "\" };\n"].map((e) => s.indexOf(e, i)).filter((x) => x > 0)) + 1); };
const list = [...cut(P, "const CROP_LIST").matchAll(/key: "(\w+)"[^\n]*?kc: [\d.]+(, tree: true)?/g)].map((m) => [m[1], !!m[2]]);
const has = (s, k) => new RegExp(`(^|[\\s{,])${k}: ?[\\{C"]`, "m").test(s);
const T = [["Clima", cut(rd("components/ClimatePanel.tsx"), "export const CLIMATE_CROPS"), () => true], ["Edifici", cut(rd("lib/infra.ts"), "export const CROP_INFRA"), () => true],
  ["Rese", cut(rd("lib/yields.ts"), "const PRM"), (k) => k !== "altro"], ["Sesti e ali gocciolanti", cut(P, "const TREE: "), (_, t) => t], ["Gruppi di impianto", P.slice(P.indexOf("const TREE_GROUP"), P.indexOf("type HarvestRule")), (_, t) => t]];
let bad = 0; for (const [n, s, need] of T) { const L = list.filter(([k, t]) => need(k, t)), miss = L.filter(([k]) => !has(s, k)).map((x) => x[0]); bad += miss.length; console.log(`${miss.length ? "✗" : "✓"} ${n}: ${L.length - miss.length}/${L.length}${miss.length ? " · mancano " + miss.join(", ") : ""}`); }
const cl = [...cut(rd("components/ClimatePanel.tsx"), "export const CLIMATE_CROPS").matchAll(/^  (\w+): \{/gm)].map((m) => m[1]).filter((k) => !list.some((x) => x[0] === k)); if (cl.length) { bad++; console.log("✗ In Clima ma non nell'elenco: " + cl.join(", ")); }
const D = rd("lib/i18n.tsx"); for (const m of cut(P, "const CROP_LIST").matchAll(/label: "([^"]+)"/g)) { const c = D.split(`\n  "${m[1]}":`).length - 1; if (c !== 17) { bad++; console.log(`✗ Traduzioni di «${m[1]}»: ${c}/17`); } }
console.log(bad ? `${bad} problemi` : `Tutto ok: ${list.length} colture`); process.exit(bad ? 1 : 0);
