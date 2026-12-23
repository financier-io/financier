import crypto from "node:crypto";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { createApp } from "../api/app.js";

const distDir = path.join(import.meta.dirname, "../dist");
const docsDir = path.join(import.meta.dirname, "../docs");

let server;
let baseUrl;

test.beforeAll(async () => {
  const app = createApp({ distDir, docsDir });
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.afterAll(async () => {
  if (server) {
    await new Promise((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

async function attachDiagnostics(page) {
  const cspViolations = [];
  const pageErrors = [];
  const consoleErrors = [];

  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__cspViolations.push({
        violatedDirective: event.violatedDirective,
        effectiveDirective: event.effectiveDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
      });
    });
  });

  page.on("pageerror", (err) => {
    pageErrors.push(err.message);
  });

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });

  // Mock CouchDB session check so standalone frontend server runs offline cleanly
  await page.route("**/db/_session", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, userCtx: { name: null, roles: [] } }),
    }),
  );

  return {
    async assertClean() {
      const domViolations = await page.evaluate(() => {
        const items = window.__cspViolations || [];
        window.__cspViolations = [];
        return items;
      });
      cspViolations.push(...domViolations);
      expect(cspViolations, "CSP violations").toEqual([]);
      expect(pageErrors, "uncaught page errors").toEqual([]);
      expect(consoleErrors, "console errors").toEqual([]);
    },
  };
}

test("boots /, registers service worker under strict CSP, and reloads cleanly", async ({
  page,
}) => {
  const diagnostics = await attachDiagnostics(page);

  const response = await page.goto(`${baseUrl}/`);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-security-policy"]).toContain(
    "worker-src 'self'",
  );

  await expect(page.locator(".loader")).toHaveClass(/loader--loaded/);
  await expect(page.locator(".budgets__title").first()).toBeVisible();

  const swScriptUrl = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.active?.scriptURL || null;
  });
  expect(swScriptUrl).toMatch(/\/sw\.js$/);

  await diagnostics.assertClean();

  // Reload to verify SW-cached /index.html also runs cleanly under CSP
  await page.reload();
  await expect(page.locator(".loader")).toHaveClass(/loader--loaded/);
  await expect(page.locator(".budgets__title").first()).toBeVisible();

  await diagnostics.assertClean();
});

test("creates a budget, adds an account with math input, and renders Net Worth Chart.js report without CSP errors", async ({
  page,
}) => {
  const diagnostics = await attachDiagnostics(page);

  await page.goto(`${baseUrl}/`);
  await expect(page.locator(".loader")).toHaveClass(/loader--loaded/);

  // Create a new budget
  await page.locator(".budgets__budget-new-icon").click();
  await page.locator('input[name="name"]').fill("Playwright Budget");
  await page.locator("form[name='createBudgetForm'] button.primary").click();

  await expect(page).toHaveURL(/\/budget$/);
  await expect(
    page.locator(".app-view__sidebar .app-view__title"),
  ).toContainText("Playwright Budget");

  // Add an on-budget account using arithmetic expression in on-update (evaluateMath)
  await page.locator(".app-view__add-account").click();
  await page
    .locator('form[name="createAccountForm"] input[name="name"]')
    .fill("Checking");
  await page
    .locator('form[name="createAccountForm"] select[name="type"]')
    .selectOption({ index: 1 });
  const balanceInput = page.locator(
    'form[name="createAccountForm"] input[name="startingBalance"]',
  );
  await balanceInput.fill("1000 + 250.50");
  await balanceInput.blur();
  await page.locator('form[name="createAccountForm"] button.primary').click();

  await expect(page.locator(".app-view__account")).toContainText("Checking");
  await expect(page.locator(".app-view__account")).toContainText("1,250.50");

  // Navigate to Reports -> Net Worth and verify Chart.js 2.9.4 canvas renders under CSP
  await page.locator('a[ui-sref="user.app.manager.view.reports"]').click();
  await expect(page).toHaveURL(/\/reports\/net-worth$/);

  const canvas = page.locator("canvas");
  await expect(canvas).toBeVisible();
  const dimensions = await canvas.evaluate((el) => ({
    width: el.width,
    height: el.height,
  }));
  expect(dimensions.width).toBeGreaterThan(0);
  expect(dimensions.height).toBeGreaterThan(0);

  await diagnostics.assertClean();
});

test("solves Altcha signup Web Worker challenge under strict CSP on /signup", async ({
  page,
}) => {
  const diagnostics = await attachDiagnostics(page);

  const salt = "playwright-salt";
  const secretNumber = 3;
  const challengeHash = crypto
    .createHash("sha256")
    .update(`${salt}${secretNumber}`)
    .digest("hex");

  let capturedSignupBody = null;

  await page.route("**/manage/users/signup-challenge", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        algorithm: "SHA-256",
        challenge: challengeHash,
        maxnumber: 10,
        salt,
        signature: "test-sig",
      }),
    }),
  );

  await page.route("**/manage/users", async (route) => {
    capturedSignupBody = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });

  await page.goto(`${baseUrl}/signup`);
  await expect(page.locator(".loader")).toHaveClass(/loader--loaded/);

  // Passkey signup is first-class default; switch to password mode to test password signup too.
  await page.locator('button.signup__mode-tab[data-mode="password"]').click();

  await page
    .locator('form[name="signupCtrl.form"] input[name="email"]')
    .fill("test@example.com");
  await page
    .locator('form[name="signupCtrl.form"] input[name="password"]')
    .fill("supersecret");
  await page
    .locator('form[name="signupCtrl.form"] button.signup__button')
    .click();

  await expect.poll(() => capturedSignupBody).not.toBeNull();
  expect(capturedSignupBody.email).toBe("test@example.com");
  expect(capturedSignupBody.altcha).toBeTruthy();

  const decodedProof = JSON.parse(
    Buffer.from(capturedSignupBody.altcha, "base64").toString("utf8"),
  );
  expect(decodedProof.number).toBe(secretNumber);
  expect(decodedProof.challenge).toBe(challengeHash);

  await diagnostics.assertClean();
});
