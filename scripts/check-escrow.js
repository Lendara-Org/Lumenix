// Optional browser QA with an external Playwright installation. Only accepts the in-memory QA server.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright");
const origin = "http://127.0.0.1:5193";
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({
    locale: "es-AR",
    viewport: { width: 1366, height: 900 },
    serviceWorkers: "block",
  });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  const errors = [];
  const guard = (r) => {
    if (new URL(r.request().url()).origin !== origin) {
      errors.push("external request");
      return r.abort();
    }
    return r.continue();
  };
  await ctx.route("**/*", guard);
  let p = await ctx.newPage();
  p.setDefaultTimeout(7000);
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("response", (r) => {
    if (r.status() >= 400) errors.push(String(r.status()));
  });
  const click = async (name) => p.getByRole("button", { name }).click();
  const wait = async (label) => p.getByText(label, { exact: true }).first().waitFor();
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

  const step = async (name) => p.locator('[data-step="' + name + '"]').click();
  const held = async (amount) =>
    p
      .locator('[data-testid="held"]')
      .filter({ hasText: new RegExp("^" + amount + " AAA$") })
      .waitFor();
  await p.goto(origin + "/escrow");
  await size(320);
  await step("start");
  await wait("Nuevo pago");
  await size(1366);
  const input = p.getByRole("textbox").first();
  await input.fill("@another");
  await step("create");
  await p.getByRole("alert").waitFor();
  await input.fill("@nico_demo");
  await step("create");
  await step("fund");
  await held("2");
  await size(320);
  await click(/Copiar invitación privada/);
  await wait("Enlace copiado");
  const link = await p.evaluate(() => globalThis.navigator.clipboard.readText());
  assert(link.startsWith(origin + "/escrow#") && link.split("#")[1].length === 64);
  const two = process.argv.includes("--two-browsers");
  const sender = p;
  if (two) {
    const other = await browser.newContext({
      locale: "es-AR",
      viewport: { width: 390, height: 820 },
      serviceWorkers: "block",
    });
    await other.route("**/*", guard);
    p = await other.newPage();
    p.setDefaultTimeout(7000);
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("response", (r) => {
      if (r.status() >= 400) errors.push(String(r.status()));
    });
  } else await p.goto("about:blank");
  await p.goto(link);
  await click(/Abrir invitación como Nico/);
  await step("accept");
  await wait("Nico vinculó su billetera");
  await size(390);
  assert(!p.url().includes("#"));
  const recipient = p;
  for (const name of ["assign", "approve", "claim", "release"]) {
    if (two && name !== "approve") {
      p = name === "claim" ? recipient : sender;
      await click(/Actualizar/);
      await p.locator('[data-phase="' + name + '"]').waitFor();
    } else await step("switch");
    await step(name);
    if (name === "claim") {
      await wait("Cobro solicitado");
      await held("2");
      await p.getByText(/ReleaseError 2/).waitFor();
      await size(768);
    }
  }
  await wait("Pago liberado");
  await held("0");
  await wait("1.994 AAA");
  await wait("0.006 AAA");
  await size(320);
  await p.reload();
  await step("start");
  await wait("Pago liberado");
  await step("reset");
  await p.locator(".header-end .language").click();
  await wait("New payment");
  await size(1180);
  await step("create");
  await step("fund");
  await step("expire");
  await wait("Refund blocked");
  await held("2");
  await wait("18 AAA");
  await size(375);
  assert.deepEqual(errors, []);
  process.stdout.write(
    "C passed. Invitation, late assignment, release, fee, blocked expiry, reload, ES/EN, 320–1366px, no external requests.\n",
  );
} finally {
  await browser.close();
}
