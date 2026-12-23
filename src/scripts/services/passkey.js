import {
  WebAuthnAbortService,
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  sendSignal,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";
import { requestSignupProof } from "./signupChallenge.js";

const SIGNAL_TIMEOUT_MS = 2000;

function fireSignalWithTimeout(opts) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, SIGNAL_TIMEOUT_MS);
  });

  return Promise.race([
    Promise.resolve()
      .then(() => sendSignal(opts))
      .catch(() => {}),
    timeout,
  ]).finally(() => clearTimeout(timer));
}

function syncSignals(
  signal,
  { updateUserDetails = false, syncCredentials = true } = {},
) {
  if (!signal?.rpId || !signal?.userId) return;

  if (
    syncCredentials &&
    Array.isArray(signal.allAcceptedCredentialIds) &&
    typeof globalThis.PublicKeyCredential?.signalAllAcceptedCredentials ===
      "function"
  ) {
    fireSignalWithTimeout({
      signalName: "allAcceptedCredentials",
      rpID: signal.rpId,
      userID: signal.userId,
      allAcceptedCredentialIDs: signal.allAcceptedCredentialIds,
    });
  }

  if (
    updateUserDetails &&
    typeof signal.userName === "string" &&
    typeof globalThis.PublicKeyCredential?.signalCurrentUserDetails ===
      "function"
  ) {
    fireSignalWithTimeout({
      signalName: "currentUserDetails",
      rpID: signal.rpId,
      userID: signal.userId,
      userName: signal.userName,
      userDisplayName: signal.userName,
    });
  }
}

function createAbortedError() {
  return Object.assign(new Error("WebAuthn ceremony aborted"), {
    name: "AbortError",
    code: "ERROR_CEREMONY_ABORTED",
  });
}

function stepUpHeaders(stepUpToken) {
  return stepUpToken ? { "X-Step-Up-Token": stepUpToken } : {};
}

angular.module("financier").factory("Passkey", ($http, $q) => {
  // Monotonic counter + $http cancel deferred ensure stale /options responses
  // (e.g. Conditional UI) can never abort an active prompt or run after close.
  let activeCeremonyId = 0;
  let activeOptionsCancel = null;

  function cancelPending() {
    activeCeremonyId += 1;
    if (activeOptionsCancel) {
      const toCancel = activeOptionsCancel;
      activeOptionsCancel = null;
      toCancel.resolve();
    }
    try {
      WebAuthnAbortService.cancelCeremony();
    } catch {
      // No active ceremony to abort.
    }
  }

  function isSupported() {
    try {
      return browserSupportsWebAuthn();
    } catch {
      return false;
    }
  }

  function isAutofillSupported() {
    if (!isSupported()) return $q.when(false);
    try {
      return $q
        .when(browserSupportsWebAuthnAutofill())
        .then(Boolean)
        .catch(() => false);
    } catch {
      return $q.when(false);
    }
  }

  function isUserCanceledError(err) {
    return Boolean(
      err &&
      (err.name === "AbortError" ||
        err.name === "NotAllowedError" ||
        err.code === "ERROR_CEREMONY_ABORTED" ||
        err.xhrStatus === "abort"),
    );
  }

  function isAlreadyRegisteredError(err) {
    return Boolean(
      err &&
      (err.name === "InvalidStateError" ||
        err.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" ||
        err.data?.errorMessage === "passkeyAlreadyRegistered"),
    );
  }

  function isUnsupportedAuthenticatorError(err) {
    return Boolean(
      err &&
      (err.name === "ConstraintError" ||
        err.code ===
          "ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT" ||
        err.code === "ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT"),
    );
  }

  function maybeSync(data, opts) {
    if (data?.signal && opts) {
      syncSignals(data.signal, opts);
    }
    return data;
  }

  // Shared lifecycle for every WebAuthn ceremony: prepare/fetch options
  // (abortable), invoke browser WebAuthn API, verify, and emit Signal updates.
  function runCeremony({
    prepareOptions,
    optionsUrl,
    optionsBody = {},
    headers = {},
    start,
    verifyUrl,
    buildVerifyBody = (challengeId, response) => ({ challengeId, response }),
    onVerifying,
    signalOpts,
  }) {
    cancelPending();
    const ceremonyId = ++activeCeremonyId;
    const cancelDefer = $q.defer();
    activeOptionsCancel = cancelDefer;
    const isCurrent = () => ceremonyId === activeCeremonyId;

    const bodyPromise = prepareOptions
      ? $q.when(prepareOptions(cancelDefer.promise))
      : $q.when(optionsBody);

    return bodyPromise
      .then((body) => {
        if (!isCurrent()) return $q.reject(createAbortedError());
        return $http.post(optionsUrl, body, {
          headers,
          timeout: cancelDefer.promise,
        });
      })
      .then(({ data }) => {
        if (!isCurrent()) return $q.reject(createAbortedError());
        return $q.when(start(data.options, isCurrent)).then((response) => {
          if (!isCurrent()) return $q.reject(createAbortedError());
          if (typeof onVerifying === "function") onVerifying();
          return { challengeId: data.challengeId, response };
        });
      })
      .then(({ challengeId, response }) => {
        if (!verifyUrl) return { challengeId, response };
        return $http
          .post(verifyUrl, buildVerifyBody(challengeId, response), { headers })
          .then(({ data }) => maybeSync(data, signalOpts));
      });
  }

  function authenticateOptions(optionsJSON, isCurrent, useBrowserAutofill) {
    return startAuthentication({
      optionsJSON,
      ...(useBrowserAutofill !== undefined ? { useBrowserAutofill } : {}),
      overrideGetOptions: (opts) => {
        if (!isCurrent()) throw createAbortedError();
        return opts;
      },
    });
  }

  function signIn({ useBrowserAutofill = false, onVerifying } = {}) {
    return runCeremony({
      optionsUrl: "/manage/users/passkeys/authenticate/options",
      start: (opts, isCurrent) =>
        authenticateOptions(opts, isCurrent, useBrowserAutofill),
      verifyUrl: "/manage/users/passkeys/authenticate/verify",
      onVerifying,
      signalOpts: { updateUserDetails: true, syncCredentials: true },
    });
  }

  function reauth() {
    return runCeremony({
      optionsUrl: "/manage/users/passkeys/reauth/options",
      start: (opts, isCurrent) => authenticateOptions(opts, isCurrent),
    });
  }

  function stepUpWithPasskey() {
    return reauth().then((proof) =>
      $http
        .post("/manage/users/account/step-up", { reauth: proof })
        .then(({ data }) => data),
    );
  }

  function stepUpWithPassword(currentPassword) {
    return $http
      .post("/manage/users/account/step-up", { currentPassword })
      .then(({ data }) => data);
  }

  function register({ name, stepUpToken } = {}) {
    return runCeremony({
      optionsUrl: "/manage/users/passkeys/register/options",
      headers: stepUpHeaders(stepUpToken),
      start: (optionsJSON) => startRegistration({ optionsJSON }),
      verifyUrl: "/manage/users/passkeys/register/verify",
      buildVerifyBody: (challengeId, response) => ({
        challengeId,
        response,
        ...(name ? { name } : {}),
      }),
      signalOpts: { updateUserDetails: true, syncCredentials: true },
    });
  }

  function signUp(email) {
    const normalized = email.trim().toLowerCase();
    return runCeremony({
      prepareOptions: (cancelPromise) =>
        requestSignupProof($http, normalized, { timeout: cancelPromise }).then(
          (altcha) => ({
            email: normalized,
            ...(altcha ? { altcha } : {}),
          }),
        ),
      optionsUrl: "/manage/users/signup/passkey/options",
      start: (optionsJSON) => startRegistration({ optionsJSON }),
      verifyUrl: "/manage/users/signup/passkey/complete",
    });
  }

  function completeRecoveryPasskey(token, { name } = {}) {
    return runCeremony({
      optionsUrl: "/manage/users/forgot/passkey/options",
      optionsBody: { token },
      start: (optionsJSON) => startRegistration({ optionsJSON }),
      verifyUrl: "/manage/users/forgot/passkey/complete",
      buildVerifyBody: (challengeId, response) => ({
        token,
        challengeId,
        response,
        ...(name ? { name } : {}),
      }),
      signalOpts: { updateUserDetails: true, syncCredentials: true },
    });
  }

  function getSecurity() {
    return $http
      .get("/manage/users/account/security")
      .then(({ data }) =>
        maybeSync(data, { updateUserDetails: true, syncCredentials: true }),
      );
  }

  function rename(id, name) {
    return $http
      .patch(`/manage/users/passkeys/${encodeURIComponent(id)}`, { name })
      .then(({ data }) => data);
  }

  function remove(id, { stepUpToken } = {}) {
    return $http
      .delete(`/manage/users/passkeys/${encodeURIComponent(id)}`, {
        headers: stepUpHeaders(stepUpToken),
      })
      .then(({ data }) =>
        maybeSync(data, { updateUserDetails: false, syncCredentials: true }),
      );
  }

  function setPassword({
    newPassword,
    currentPassword,
    reauth: proof,
    stepUpToken,
  }) {
    return $http
      .put(
        "/manage/users/account/password",
        {
          newPassword,
          ...(currentPassword !== undefined ? { currentPassword } : {}),
          ...(proof ? { reauth: proof } : {}),
        },
        { headers: stepUpHeaders(stepUpToken) },
      )
      .then(({ data }) => data);
  }

  function removePassword({ stepUpToken } = {}) {
    return $http
      .delete("/manage/users/account/password", {
        headers: stepUpHeaders(stepUpToken),
      })
      .then(({ data }) => data);
  }

  return {
    isSupported,
    isAutofillSupported,
    cancelPending,
    isUserCanceledError,
    isAlreadyRegisteredError,
    isUnsupportedAuthenticatorError,
    syncSignals,
    signIn,
    getSecurity,
    reauth,
    stepUpWithPasskey,
    stepUpWithPassword,
    register,
    rename,
    remove,
    setPassword,
    removePassword,
    signUp,
    completeRecoveryPasskey,
  };
});
