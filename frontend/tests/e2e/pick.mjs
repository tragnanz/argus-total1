// Scelta di cliente e progetto dal menu File (nelle prove si chiama prima con il nome del cliente, poi con quello del progetto).
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export async function pick(page, label) {
  const dlg = page.locator('[data-file-dialog="open"]'), re = new RegExp(`^${esc(label)}$`);
  const was = await dlg.count();
  if (!was) { await page.locator("[data-file]").click(); await page.locator('[data-file-item="open"]').click(); }
  await dlg.waitFor();
  const pr = dlg.locator("[data-file-project]").filter({ has: page.locator("[data-file-project-name]", { hasText: re }) }), cl = dlg.locator("[data-file-client]").filter({ has: page.locator("[data-file-client-name]", { hasText: re }) });
  for (let i = 0; i < 40 && !(await pr.count()) && !(await cl.count()); i++) await page.waitForTimeout(250);
  const first = was ? pr : cl, other = was ? cl : pr;
  await ((await first.count()) ? first : other).first().click();
}
export const opened = async (page) => (await page.locator("[data-project-title]").innerText()).split("\n").map((x) => x.trim()).filter(Boolean);   // [progetto, cliente]
