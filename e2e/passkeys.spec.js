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

test("first-class Level 2 passkey signup, verification, discoverable sign-in, dedicated account page, dropdowns, stable spinners, and recovery work in real Chromium WebAuthn under strict CSP", async ({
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

  // 1. Instant passkey signup right on /signup (email only -> WebAuthn immediately!)
  const salt = "e2e-passkey-salt";
  const secretNumber = 2;
  const challengeHash = crypto
    .createHash("sha256")
    .update(`${salt}${secretNumber}`)
    .digest("hex");

  let capturedSignupOptions = null;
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
  await page.route("**/manage/users/signup/passkey/options", (route) => {
    capturedSignupOptions = route.request().postDataJSON();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        challengeId: "signup-chal-1",
        options: makeCreationOptions(email, userId),
      }),
    });
  });
  await page.route("**/manage/users/signup/passkey/complete", (route) => {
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
    hasPassword = false;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });

  await page.goto(`${baseUrl}/signup`);
  await expect(page.locator(".loader")).toHaveClass(/loader--loaded/);

  await page
    .locator('form[name="signupCtrl.form"] input[name="email"]')
    .fill(email);
  // Switch to Passkey tab -> password input disappears and clear note explains no password is needed
  await page.locator(".signup__method-tab", { hasText: "Passkey" }).click();
  await expect(
    page.locator('form[name="signupCtrl.form"] input[name="password"]'),
  ).toHaveCount(0);
  await expect(page.locator(".signup__passkey-note")).toContainText(
    "No password needed.",
  );
  await page
    .locator('form[name="signupCtrl.form"] button.signup__button')
    .click();

  await expect.poll(() => capturedSignupOptions).not.toBeNull();
  expect(capturedSignupOptions.email).toBe(email);
  expect(capturedSignupOptions.altcha).toBeTruthy();
  await expect.poll(() => passkeys.length).toBe(1);
  await expect(page.locator(".signup__footer-success")).toBeVisible();

  // 2. 1-click email verification activates the account cleanly
  await page.route("**/manage/users/verify", (route) => {
    expect(route.request().postDataJSON().token).toBe("verify-token-123");
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });

  await page.goto(`${baseUrl}/user/verify?token=verify-token-123`);
  await expect(page.locator(".verify-email__text")).toContainText("Verified!");

  // 3. Sign in with discoverable passkey via Conditional UI -> open Manage account from header dropdown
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
    expect(passkeys.map((p) => p.id)).toContain(body.response.id);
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
  let stepUpGate = null;
  await page.route("**/manage/users/account/step-up", async (route) => {
    const body = route.request().postDataJSON();
    if (stepUpGate) {
      await stepUpGate;
    }
    if (body.currentPassword) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          stepUpToken: "e2e-pwd-step-up-token",
          method: "password",
          expiresIn: 300,
        }),
      });
    }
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

  // Clicking Login on /user/verify opens Sign In where Conditional UI auto-signs in.
  await page.locator(".verify-email__button").click();
  await expect.poll(() => authVerifyCount).toBe(1);
  await expect(page.locator(".ngdialog")).toHaveCount(0);

  // Header shows user email dropdown; logged-in / hides Billing (moved to /account)
  await expect(page.locator(".budgets-header__account")).toContainText(email);
  await expect(
    page.locator(".budgets__title", { hasText: "Billing" }),
  ).toHaveCount(0);
  await page.locator(".budgets-header__account").click();
  await page.locator(".dropdown__item", { hasText: "Manage account" }).click();
  await expect(page).toHaveURL(/\/account$/);
  // Instant navigation (no legacy view-transition__fade white flash).
  await expect(page.locator(".view-transition__fade")).toHaveCount(0);

  // Billing section now lives on /account alongside Account, Passkeys & security, and Delete account
  await expect(
    page.locator(".budgets__title", { hasText: "Billing" }),
  ).toBeVisible();
  await expect(page.locator(".account-settings__passkey-name")).toContainText(
    "Chromium Virtual Key",
  );
  await expect(page.getByText("No password set.")).toBeVisible();

  // Rename passkey opens a native modal (zero inline forms on /account)
  await page.route("**/manage/users/passkeys/**", (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON();
      passkeys[0].name = body.name;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ hasPassword, passkeys }),
      });
    }
    return route.fallback();
  });
  await page
    .locator(".account-settings__passkey-actions")
    .getByRole("button", { name: "Rename" })
    .click();
  await expect(page.locator(".ngdialog h2")).toContainText("Rename passkey");
  await page
    .locator('.ngdialog input[name="passkeyName"]')
    .fill("Chromium Primary Key");
  await page.locator('.ngdialog button[type="submit"]').click();
  await expect(page.locator(".ngdialog")).toHaveCount(0);
  await expect(page.locator(".account-settings__passkey-name")).toContainText(
    "Chromium Primary Key",
  );

  // Change email opens ONE modal and runs step-up inside the modal on submit
  let changeEmailStepUpHeader = null;
  await page.route("**/manage/users/account/change-email", (route) => {
    changeEmailStepUpHeader = route.request().headers()["x-step-up-token"];
    return route.fulfill({ status: 202, body: "" });
  });
  await page.getByRole("button", { name: "Change email" }).click();
  await expect(page.locator(".ngdialog h2")).toContainText("Change email");
  await page
    .locator('.ngdialog input[name="email"]')
    .fill("new-address@example.com");
  await page.locator(".ngdialog button.primary").click();
  await expect.poll(() => changeEmailStepUpHeader).toBe("e2e-step-up-token");
  await expect(page.locator(".ngdialog")).toContainText(
    "new-address@example.com",
  );
  await page.locator(".ngdialog button.primary", { hasText: "Close" }).click();
  await expect(page.locator(".ngdialog")).toHaveCount(0);

  // Clicking Remove on the last passkey while passwordless shows a clear alert instead of disabling.
  await page
    .locator(".account-settings__passkey-actions")
    .getByRole("button", { name: "Remove" })
    .click();
  await expect(page.locator('.account-settings [role="alert"]')).toContainText(
    "Add another passkey or a password before removing your last one.",
  );

  // Add a password via native top-level modal + real WebAuthn passkey reauth
  await page.getByRole("button", { name: "Add a password" }).click();
  await expect(page.locator(".ngdialog")).toHaveCount(1);
  await page
    .locator('.ngdialog input[name="newPassword"]')
    .fill("backup-secret-123");
  await page.locator('.ngdialog button[type="submit"]').click();
  await expect(page.locator(".ngdialog")).toHaveCount(0);
  await expect(
    page.locator(".account-settings__banner--success"),
  ).toContainText("Password updated.");

  // Remove password via native red-bordered danger confirmation modal + real WebAuthn reauth
  await page.getByRole("button", { name: "Remove password" }).click();
  await expect(
    page.locator(".ngdialog.ngdialog-theme-default--danger"),
  ).toHaveCount(1);
  await page
    .locator(".ngdialog footer button.danger", { hasText: "Remove password" })
    .click();
  await expect(page.locator(".ngdialog")).toHaveCount(0);
  await expect(
    page.locator(".account-settings__banner--success"),
  ).toContainText("Password removed.");

  // 4. Verify native password step-up modal AND Ladda spinner stability (no display:none collapse!)
  hasPassword = true;
  passkeys.length = 0;
  let releaseStepUp;
  stepUpGate = new Promise((resolve) => {
    releaseStepUp = resolve;
  });
  let registerOptionsStepUpHeader = null;
  let registerVerifyStepUpHeader = null;
  let registerCount = 0;
  await page.route("**/manage/users/passkeys/register/options", (route) => {
    registerOptionsStepUpHeader = route.request().headers()["x-step-up-token"];
    registerCount += 1;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        challengeId: `reg-chal-${registerCount + 1}`,
        options: makeCreationOptions(email, userId),
      }),
    });
  });
  await page.route("**/manage/users/passkeys/register/verify", (route) => {
    registerVerifyStepUpHeader = route.request().headers()["x-step-up-token"];
    const body = route.request().postDataJSON();
    passkeys.push({
      id: body.response.id,
      name: registerCount === 1 ? "Work Laptop" : "Backup Key",
      deviceType: "multiDevice",
      backedUp: true,
      createdAt: Math.floor(Date.now() / 1000),
    });
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ hasPassword, passkeys }),
    });
  });

  await page.reload();
  await expect(page.locator(".loader")).toHaveClass(/loader--loaded/);
  await expect(page.getByText("No passkeys yet.")).toBeVisible();

  await page.getByRole("button", { name: /Add passkey/i }).click();
  // Single clean two-step Add passkey modal (Step 1: confirm identity, Step 2: create passkey)
  await expect(page.locator(".ngdialog")).toHaveCount(1);
  await expect(page.locator(".ngdialog h2")).toContainText("Add passkey");
  await expect(page.locator(".ngdialog")).toContainText(
    "To add a new passkey, first confirm your identity.",
  );
  await page
    .locator('.ngdialog input[name="currentPassword"]')
    .fill("backup-secret-123");

  const continueBtn = page.locator('.ngdialog button[type="submit"]');
  const beforeBox = await continueBtn.boundingBox();
  await continueBtn.click();
  await expect(continueBtn.locator(".ladda-lw__loading--up")).toBeVisible();
  // Wait past 200ms (where broken angular-ladda-lw keyframes used to apply display:none!)
  await page.waitForTimeout(260);
  const duringBox = await continueBtn.boundingBox();
  expect(Math.abs(duringBox.height - beforeBox.height)).toBeLessThan(1.5);
  expect(Math.abs(duringBox.width - beforeBox.width)).toBeLessThan(1.5);
  releaseStepUp();
  stepUpGate = null;

  // Step 2: identity confirmed inside the same modal -> click Add passkey!
  await expect(page.locator(".ngdialog .message--success")).toContainText(
    "Identity confirmed. You're ready to add your new passkey.",
  );
  await page
    .locator(".ngdialog button.primary", { hasText: /Add passkey/i })
    .click();

  await expect(page.locator(".ngdialog")).toHaveCount(0);
  expect(registerOptionsStepUpHeader).toBe("e2e-pwd-step-up-token");
  expect(registerVerifyStepUpHeader).toBe("e2e-pwd-step-up-token");
  await expect(
    page.locator(".account-settings__banner--success"),
  ).toContainText("Passkey added.");
  await expect(page.locator(".account-settings__passkey-name")).toContainText(
    "Work Laptop",
  );

  // Also test hybrid Add passkey flow end-to-end: Step 1 existing passkey verification -> Step 2 Add passkey
  await page.getByRole("button", { name: /Add passkey/i }).click();
  await expect(page.locator(".ngdialog")).toHaveCount(1);
  await expect(page.locator(".ngdialog")).toContainText(
    "Verify with an existing passkey",
  );
  await expect(page.locator(".ngdialog")).toContainText(
    "You'll confirm with an existing passkey first, then add your new passkey.",
  );
  await page.locator('.ngdialog button[type="submit"]').click();
  await expect(page.locator(".ngdialog .message--success")).toContainText(
    "Identity confirmed. You're ready to add your new passkey.",
  );
  await page
    .locator(".ngdialog button.primary", { hasText: /Add passkey/i })
    .click();
  await expect(page.locator(".ngdialog")).toHaveCount(0);
  expect(registerOptionsStepUpHeader).toBe("e2e-step-up-token");
  expect(registerVerifyStepUpHeader).toBe("e2e-step-up-token");
  await expect(page.locator(".account-settings__passkey-name")).toHaveCount(2);

  // 5. Verify Manage account is also accessible from the sidebar dropdown inside a budget!
  await page
    .locator(".budgets-header__action", { hasText: /Back to my budgets/i })
    .click();
  await expect(page).toHaveURL(/\/$/);
  await page.locator(".budgets__budget-new-icon").click();
  await page.locator('.ngdialog input[name="name"]').fill("Dropdown Test");
  await page.locator(".ngdialog button.primary").click();
  await expect(page).toHaveURL(/\/budget$/);
  await expect(
    page.locator(".app-view__sidebar-footer--logged-in"),
  ).toBeVisible();

  await page.locator(".app-view__sidebar-footer--logged-in").click();
  await page.locator(".dropdown__item", { hasText: "Manage account" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.locator(".drop-open")).toHaveCount(0);

  // Verify Delete account keeps modal open until reauth + DELETE complete, sending X-Step-Up-Token
  let deleteAccountStepUpHeader = null;
  let releaseDeleteAccount;
  const deleteAccountGate = new Promise((resolve) => {
    releaseDeleteAccount = resolve;
  });
  await page.route("**/manage/users/account", async (route) => {
    if (route.request().method() === "DELETE") {
      deleteAccountStepUpHeader = route.request().headers()["x-step-up-token"];
      await deleteAccountGate;
      signedIn = false;
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true }),
      });
    }
    return route.fallback();
  });
  await page.getByRole("button", { name: "Delete account" }).click();
  await expect(
    page.locator(".ngdialog.ngdialog-theme-default--danger"),
  ).toHaveCount(1);
  await page.locator('.ngdialog input[type="text"]').fill("delete my account");
  const deleteSubmit = page.locator(".ngdialog footer button.danger", {
    hasText: "Delete account",
  });
  // Verify <reauth-fields> radio toggle on hybrid account:
  // switching to password disables submit until filled and shows no premature error;
  // switching back to passkey clears password and re-enables submit.
  await page
    .locator('.ngdialog input[name="reauthMethod"][value="current"]')
    .check();
  await expect(
    page.locator('.ngdialog input[name="currentPassword"]'),
  ).toBeVisible();
  await expect(deleteSubmit).toBeDisabled();
  await expect(page.locator(".ngdialog .message")).toHaveCount(0);
  await page
    .locator('.ngdialog input[name="reauthMethod"][value="passkey"]')
    .check();
  await expect(
    page.locator('.ngdialog input[name="currentPassword"]'),
  ).toHaveCount(0);
  await expect(deleteSubmit).toBeEnabled();

  await deleteSubmit.click();
  await expect.poll(() => deleteAccountStepUpHeader).toBe("e2e-step-up-token");
  // Modal MUST stay open (spinning) until backend confirms deletion,
  // and Escape / close-button clicks must NOT dismiss it mid-flight!
  await page.keyboard.press("Escape");
  await page.locator(".ngdialog .ngdialog-close").click();
  await expect(
    page.locator(".ngdialog.ngdialog-theme-default--danger"),
  ).toHaveCount(1);
  await expect(deleteSubmit.locator(".ladda-lw__loading--up")).toBeVisible();
  releaseDeleteAccount();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator(".ngdialog")).toHaveCount(0);

  // 6. Also test explicit "Use a passkey" button click (no conditional UI).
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
  await expect(page.locator(".budgets-header__account")).toContainText(email);

  // 7. Account recovery flow adds a brand-new passkey via real WebAuthn & auto-signs in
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
