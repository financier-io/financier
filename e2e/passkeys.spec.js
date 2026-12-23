import crypto from "node:crypto";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { createApp } from "../api/app.js";

const distDir = path.join(import.meta.dirname, "../dist");
const docsDir = path.join(import.meta.dirname, "../docs");

let server;
let baseUrl;
let rpId;

test.beforeAll(async () => {
  const app = createApp({ distDir, docsDir });
  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const { port } = server.address();
  // WebAuthn requires a valid hostname (localhost is a secure context in Chromium).
  baseUrl = `http://localhost:${port}`;
  rpId = "localhost";
});

test.afterAll(async () => {
  if (server) {
    await new Promise((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

async function enableVirtualAuthenticator(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send(
    "WebAuthn.addVirtualAuthenticator",
    {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    },
  );
  return { cdp, authenticatorId };
}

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

  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });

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

function makeCreationOptions(email, userId) {
  return {
    challenge: crypto.randomBytes(32).toString("base64url"),
    rp: { name: "Financier", id: rpId },
    user: {
      id: Buffer.from(userId, "utf8").toString("base64url"),
      name: email,
      displayName: email,
    },
    pubKeyCredParams: [{ alg: -7, type: "public-key" }],
    timeout: 60000,
    attestation: "none",
    excludeCredentials: [],
    authenticatorSelection: {
      residentKey: "required",
      requireResidentKey: true,
      userVerification: "required",
    },
  };
}

function makeRequestOptions(allowCredentials = []) {
  return {
    challenge: crypto.randomBytes(32).toString("base64url"),
    rpId,
    timeout: 60000,
    userVerification: "required",
    allowCredentials,
  };
}

test("first-class Level 2 passkey signup, verification enrollment, discoverable sign-in, security modal, and recovery work in real Chromium WebAuthn under strict CSP", async ({
  page,
}) => {
  const diagnostics = await attachDiagnostics(page);
  await enableVirtualAuthenticator(page);

  const email = "passkey-e2e@example.com";
  const userId = "11111111-2222-3333-4444-555555555555";
  let signedIn = false;
  let hasPassword = false;
  const passkeys = [];

  await page.route("**/db/**", (route) => {
    if (route.request().url().endsWith("/db/_session")) {
      if (route.request().method() === "DELETE") {
        signedIn = false;
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ ok: true }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          userCtx: signedIn
            ? { name: email, roles: ["verified", "user"] }
            : { name: null, roles: [] },
        }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true, results: [], last_seq: 0 }),
    });
  });

  await page.route("**/manage/billing/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(null),
    }),
  );

  // 1. Passwordless signup on /signup (default passkey tab)
  const salt = "e2e-passkey-salt";
  const secretNumber = 2;
  const challengeHash = crypto
    .createHash("sha256")
    .update(`${salt}${secretNumber}`)
    .digest("hex");

  let capturedSignup = null;
  await page.route("**/manage/users/signup-challenge", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        algorithm: "SHA-256",
        challenge: challengeHash,
        maxnumber: 10,
        salt,
        signature: "sig",
      }),
    }),
  );
  await page.route("**/manage/users", (route) => {
    capturedSignup = route.request().postDataJSON();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });

  await page.goto(`${baseUrl}/signup`);
  await expect(page.locator(".loader")).toHaveClass(/loader--loaded/);
  // Password signup is the calm default; opt into passkey signup with one click.
  await expect(
    page.locator('form[name="signupCtrl.form"] input[name="password"]'),
  ).toHaveCount(1);
  await page.locator('button.signup__mode-link[data-mode="passkey"]').click();
  await expect(
    page.locator('form[name="signupCtrl.form"] input[name="password"]'),
  ).toHaveCount(0);

  await page
    .locator('form[name="signupCtrl.form"] input[name="email"]')
    .fill(email);
  await page
    .locator('form[name="signupCtrl.form"] button.signup__button')
    .click();

  await expect.poll(() => capturedSignup).not.toBeNull();
  expect(capturedSignup.email).toBe(email);
  expect(capturedSignup.authMethod).toBe("passkey");
  expect(capturedSignup.password).toBeUndefined();

  // 2. Email verification link prompts real WebAuthn passkey creation & auto-signs in
  await page.route("**/manage/users/verify", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "passkey_setup_required", email }),
    }),
  );
  await page.route("**/manage/users/verify/passkey/options", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        challengeId: "verify-chal-1",
        options: makeCreationOptions(email, userId),
        email,
      }),
    }),
  );
  await page.route("**/manage/users/verify/passkey/complete", (route) => {
    const body = route.request().postDataJSON();
    expect(body.response.id).toBeTruthy();
    expect(body.response.response.attestationObject).toBeTruthy();
    passkeys.push({
      id: body.response.id,
      name: "Chromium Virtual Key",
      deviceType: "multiDevice",
      backedUp: true,
      createdAt: Math.floor(Date.now() / 1000),
    });
    signedIn = true;
    hasPassword = false;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        status: "verified",
        name: email,
        roles: ["verified", "user"],
        hasPassword: false,
      }),
    });
  });

  await page.goto(`${baseUrl}/user/verify?token=verify-token-123`);
  await expect(page.locator(".verify-email__text")).toContainText(
    "Email confirmed!",
  );
  await page.locator(".verify-email__button").click();

  await expect(page.locator(".verify-email__text")).toContainText("Verified!");
  await expect.poll(() => passkeys.length).toBe(1);

  // 3. Navigate to budgets -> open Passkeys & security modal -> verify passwordless lockout guard & add password
  await page.route("**/manage/users/account/security", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ hasPassword, passkeys }),
    }),
  );
  await page.route("**/manage/users/passkeys/reauth/options", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        challengeId: "reauth-chal-1",
        options: makeRequestOptions(
          passkeys.map((p) => ({ id: p.id, type: "public-key" })),
        ),
      }),
    }),
  );
  await page.route("**/manage/users/account/step-up", (route) => {
    const body = route.request().postDataJSON();
    expect(body.reauth.response.response.signature).toBeTruthy();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        stepUpToken: "e2e-step-up-token",
        method: "passkey",
        expiresIn: 300,
      }),
    });
  });
  await page.route("**/manage/users/account/password", (route) => {
    expect(route.request().headers()["x-step-up-token"]).toBe(
      "e2e-step-up-token",
    );
    if (route.request().method() === "PUT") {
      hasPassword = true;
    } else if (route.request().method() === "DELETE") {
      expect(route.request().postData()).toBeNull();
      hasPassword = false;
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ hasPassword, passkeys }),
    });
  });

  await page.locator(".verify-email__button").click();
  await expect(page.locator(".budgets__title").first()).toBeVisible();

  await page.getByRole("button", { name: /Passkeys & security/i }).click();
  await expect(page.locator(".security-modal__item-title")).toContainText(
    "Chromium Virtual Key",
  );
  await expect(
    page.locator(".security-modal__passwordless-badge"),
  ).toBeVisible();
  // Remove button disabled because it's the only auth method
  await expect(
    page.locator(".security-modal__link-button--danger"),
  ).toBeDisabled();

  // Add a password via real WebAuthn passkey reauth, then remove it again via reauth
  await page.getByRole("button", { name: "Add a password" }).click();
  await page.locator('input[name="newPassword"]').fill("backup-secret-123");
  await page
    .locator('.security-modal__password-form button[type="submit"]')
    .click();
  await expect(page.locator(".message--success")).toContainText(
    "Password updated.",
  );

  await page.getByRole("button", { name: "Remove password" }).click();
  await page
    .locator(".security-modal__confirm-remove")
    .getByRole("button", { name: "Remove password" })
    .click();
  await expect(page.locator(".message--success")).toContainText(
    "Password removed.",
  );
  await page.getByRole("button", { name: "Close" }).click();

  // 4. Sign out, then sign back in with discoverable passkey!
  // With CDP automaticPresenceSimulation=true, opening the Sign In modal
  // exercises real Conditional UI (mediation: "conditional") auto-sign-in.
  signedIn = false;
  let authVerifyCount = 0;
  await page.route("**/manage/users/passkeys/authenticate/options", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        challengeId: `auth-chal-${authVerifyCount + 1}`,
        options: makeRequestOptions([]),
      }),
    }),
  );
  await page.route("**/manage/users/passkeys/authenticate/verify", (route) => {
    const body = route.request().postDataJSON();
    expect(body.response.id).toBe(passkeys[0].id);
    expect(body.response.response.signature).toBeTruthy();
    expect(body.response.response.userHandle).toBeTruthy();
    authVerifyCount += 1;
    signedIn = true;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        name: email,
        roles: ["verified", "user"],
      }),
    });
  });

  await page.goto(`${baseUrl}/`);
  await expect(page.locator(".loader")).toHaveClass(/loader--loaded/);
  await page.locator(".budgets-header__action", { hasText: "Login" }).click();

  await expect.poll(() => authVerifyCount).toBe(1);
  await expect(page.locator(".ngdialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /Passkeys & security/i }),
  ).toBeVisible();

  // 4b. Also test explicit "Sign in with a passkey" button click (no conditional UI).
  signedIn = false;
  await page.addInitScript(() => {
    if (window.PublicKeyCredential) {
      window.PublicKeyCredential.isConditionalMediationAvailable = async () =>
        false;
    }
  });
  await page.goto(`${baseUrl}/`);
  await expect(page.locator(".loader")).toHaveClass(/loader--loaded/);
  await page.locator(".budgets-header__action", { hasText: "Login" }).click();
  await page.locator(".signin__passkey-button").click();

  await expect.poll(() => authVerifyCount).toBe(2);
  await expect(page.locator(".ngdialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /Passkeys & security/i }),
  ).toBeVisible();

  // 5. Account recovery flow adds a brand-new passkey via real WebAuthn & auto-signs in
  await page.route("**/manage/users/forgot/passkey/options", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        challengeId: "rec-chal-1",
        options: makeCreationOptions(email, userId),
        email,
      }),
    }),
  );
  await page.route("**/manage/users/forgot/passkey/complete", (route) => {
    const body = route.request().postDataJSON();
    expect(body.token).toBe("recovery-token-456");
    expect(body.response.id).toBeTruthy();
    signedIn = true;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        name: email,
        roles: ["verified", "user"],
      }),
    });
  });

  await page.goto(
    `${baseUrl}/user/forgot?token=recovery-token-456&email=${encodeURIComponent(email)}`,
  );
  await expect(page.locator(".reset-password__text")).toContainText(
    "Recover your account",
  );
  await page.getByRole("button", { name: /Add a passkey/i }).click();
  await expect(page.locator(".reset-password__text")).toContainText(
    "Passkey added!",
  );

  await diagnostics.assertClean();
});
