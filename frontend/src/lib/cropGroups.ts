// Gruppi dei menu «Coltura», uguali in tutte le pagine
const VEG = new Set(["pomodoro_ind", "pomodoro_tav", "patata", "cipolla", "manioca", "igname", "ortive"]);
const TROP = new Set(["anacardio", "ananas", "avocado", "banano", "cacao", "caffe", "mango", "palma_olio", "papaya"]);
const FRUIT = new Set(["vite_vino", "vite_tavola", "olivo", "olivo_int", "olivo_sint", "mandorlo", "nocciolo", "noce", "pistacchio", "melo", "pero", "pesco", "albicocco", "ciliegio", "susino", "actinidia", "agrumi", "melograno", "fico", "palma_dattero"]);
export const CROP_GROUPS = ["Seminativi", "Ortaggi e tuberi", "Vigneti e frutteti", "Colture tropicali"] as const;
export const groupOfCrop = (k: string): (typeof CROP_GROUPS)[number] => (VEG.has(k) ? "Ortaggi e tuberi" : TROP.has(k) ? "Colture tropicali" : FRUIT.has(k) ? "Vigneti e frutteti" : "Seminativi");
export const groupCrops = <X extends { key: string }>(list: X[]): [string, X[]][] => CROP_GROUPS.map((g) => [g, list.filter((c) => groupOfCrop(c.key) === g)] as [string, X[]]).filter((g) => g[1].length > 0);
