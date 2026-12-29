// Optional browser QA with an external Playwright installation. Only accepts the in-memory QA server.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright");
const origin = "http://127.0.0.1:5191";
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({
    locale: "es-AR",
    viewport: { width: 1366, height: 900 },
    serviceWorkers: "block",
  });
  const errors = [];
  await ctx.route("**/*", (r) => {
    if (new URL(r.request().url()).origin !== origin) {
      errors.push("external request");
      return r.abort();
    }
    return r.continue();
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(7000);
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("response", (r) => {
    if (r.status() >= 400) errors.push(String(r.status()));
  });
  const click = async (name) => p.getByRole("button", { name }).click();
  const wait = async (label) => p.getByText(label, { exact: true }).first().waitFor();
  const profile = async (name) =>
    p.locator(".pay-profiles button").filter({ hasText: name }).click();
  const size = async (width) => {
    await p.setViewportSize({ width, height: 820 });
    await p.evaluate(() => globalThis.document.fonts.ready);
    assert(
      await p.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
      "overflow " + width,
    );
  };
  await p.goto(origin + "/payments");
  await wait("Elige un perfil");
  await click(/^Sol/);
  await wait("20 XLM");
  await click(/Revisar pago/);
  await wait("Firmar pago simulado");
  await size(1366);
  await click(/Firmar pago simulado/);
  await wait("17.999 XLM");
  await wait("Pagado");
  await size(390);
  await click(/Nuevo pago/);
  await click(/@nico_demo/);
  await click(/Revisar pago/);
  await wait("Invitación pendiente");
  await wait("17.999 XLM");
  await size(320);
  await size(390);
  await profile("Nico");
  await wait("Vincular X y billetera");
  await p.getByRole("checkbox").check();
  await click(/Vincular X y billetera/);
  await wait("Aceptar invitación");
  await click(/Aceptar invitación/);
  await wait("Falta la firma");
  await wait("0 XLM");
  await profile("Sol");
  await wait("Firmar pago simulado");
  await wait("17.999 XLM");
  await click(/Firmar pago simulado/);
  await wait("15.998 XLM");
  await size(320);
  await size(768);
  await size(1180);
  await p.reload();
  await click(/^Sol/);
  await wait("15.998 XLM");
  await profile("Nico");
  await wait("Pagado");
  await p.locator(".header-end .language").click();
  await wait("Paid");
  await size(375);
  assert.deepEqual(errors, []);
  process.stdout.write(
    "A + B passed, balances persisted after reload, ES/EN and widths 320–1366, no external requests.\n",
  );
} finally {
  await browser.close();
}
