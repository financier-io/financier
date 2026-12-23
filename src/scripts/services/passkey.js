import {
  WebAuthnAbortService,
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  sendSignal,
  startAuthentication,
  startRegistration,
} from "@simplewebauthn/browser";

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
  if (!signal || !signal.rpId || !signal.userId) return;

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
  const err = new Error("WebAuthn ceremony aborted");
  err.name = "AbortError";
  err.code = "ERROR_CEREMONY_ABORTED";
  return err;
}

angular.module("financier").factory("Passkey", ($http, $q) => {
  // Monotonic ceremony counter + XHR cancellation deferred prevents late
  // /options responses (especially Conditional UI) from aborting active OS
  // prompts or executing mutations after modal close.
  let activeCeremonyId = 0;
  let activeOptionsCancel = null;

  function beginCeremony() {
    cancelPending();
    activeCeremonyId += 1;
    const cancelDefer = $q.defer();
    activeOptionsCancel = cancelDefer;
    return { ceremonyId: activeCeremonyId, cancelPromise: cancelDefer.promise };
  }

  function isCurrentCeremony(ceremonyId) {
    return ceremonyId === activeCeremonyId;
  }

  function isSupported() {
    try {
      return browserSupportsWebAuthn();
    } catch {
      return false;
    }
  }

  function isAutofillSupported() {
    if (!isSupported()) {
      return $q.when(false);
    }
    try {
      return $q
        .when(browserSupportsWebAuthnAutofill())
        .then(Boolean)
        .catch(() => false);
    } catch {
      return $q.when(false);
    }
  }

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
      // Ignore abort errors when no ceremony is active.
    }
  }

  function isUserCanceledError(err) {
    if (!err) return false;
    return (
      err.name === "AbortError" ||
      err.name === "NotAllowedError" ||
      err.code === "ERROR_CEREMONY_ABORTED" ||
      err.xhrStatus === "abort"
    );
  }

  function isAlreadyRegisteredError(err) {
    if (!err) return false;
    return (
      err.name === "InvalidStateError" ||
      err.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" ||
      err.data?.errorMessage === "passkeyAlreadyRegistered"
    );
  }

  function isUnsupportedAuthenticatorError(err) {
    if (!err) return false;
    return (
      err.name === "ConstraintError" ||
      err.code ===
        "ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT" ||
      err.code === "ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT"
    );
  }

  function stepUpHeaders(stepUpToken) {
    return stepUpToken ? { "X-Step-Up-Token": stepUpToken } : {};
  }

  function signIn({ useBrowserAutofill = false, onVerifying } = {}) {
    const { ceremonyId, cancelPromise } = beginCeremony();

    return $http
      .post(
        "/manage/users/passkeys/authenticate/options",
        {},
        { timeout: cancelPromise },
      )
      .then(({ data }) => {
        if (!isCurrentCeremony(ceremonyId)) {
          return $q.reject(createAbortedError());
        }
        return $q
          .when(
            startAuthentication({
              optionsJSON: data.options,
              useBrowserAutofill,
              overrideGetOptions: (opts) => {
                if (!isCurrentCeremony(ceremonyId)) {
                  throw createAbortedError();
                }
                return opts;
              },
            }),
          )
          .then((response) => {
            if (!isCurrentCeremony(ceremonyId)) {
              return $q.reject(createAbortedError());
            }
            if (typeof onVerifying === "function") {
              onVerifying();
            }
            return { challengeId: data.challengeId, response };
          });
      })
      .then(({ challengeId, response }) =>
        $http.post("/manage/users/passkeys/authenticate/verify", {
          challengeId,
          response,
        }),
      )
      .then(({ data }) => {
        if (data?.signal) {
          syncSignals(data.signal, {
            updateUserDetails: true,
            syncCredentials: true,
          });
        }
        return data;
      });
  }

  function getSecurity() {
    return $http.get("/manage/users/account/security").then(({ data }) => {
      if (data?.signal) {
        syncSignals(data.signal, {
          updateUserDetails: true,
          syncCredentials: true,
        });
      }
      return data;
    });
  }

  function reauth() {
    const { ceremonyId, cancelPromise } = beginCeremony();

    return $http
      .post(
        "/manage/users/passkeys/reauth/options",
        {},
        { timeout: cancelPromise },
      )
      .then(({ data }) => {
        if (!isCurrentCeremony(ceremonyId)) {
          return $q.reject(createAbortedError());
        }
        return $q
          .when(
            startAuthentication({
              optionsJSON: data.options,
              overrideGetOptions: (opts) => {
                if (!isCurrentCeremony(ceremonyId)) {
                  throw createAbortedError();
                }
                return opts;
              },
            }),
          )
          .then((response) => {
            if (!isCurrentCeremony(ceremonyId)) {
              return $q.reject(createAbortedError());
            }
            return { challengeId: data.challengeId, response };
          });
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
    const { ceremonyId, cancelPromise } = beginCeremony();

    return $http
      .post(
        "/manage/users/passkeys/register/options",
        {},
        {
          headers: stepUpHeaders(stepUpToken),
          timeout: cancelPromise,
        },
      )
      .then(({ data }) => {
        if (!isCurrentCeremony(ceremonyId)) {
          return $q.reject(createAbortedError());
        }
        return $q
          .when(startRegistration({ optionsJSON: data.options }))
          .then((response) => {
            if (!isCurrentCeremony(ceremonyId)) {
              return $q.reject(createAbortedError());
            }
            return { challengeId: data.challengeId, response };
          });
      })
      .then(({ challengeId, response }) =>
        $http.post(
          "/manage/users/passkeys/register/verify",
          {
            challengeId,
            response,
            ...(name ? { name } : {}),
          },
          { headers: stepUpHeaders(stepUpToken) },
        ),
      )
      .then(({ data }) => {
        if (data?.signal) {
          syncSignals(data.signal, {
            updateUserDetails: true,
            syncCredentials: true,
          });
        }
        return data;
      });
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
      .then(({ data }) => {
        if (data?.signal) {
          syncSignals(data.signal, {
            updateUserDetails: false,
            syncCredentials: true,
          });
        }
        return data;
      });
  }

  function setPassword({
    newPassword,
    currentPassword,
    reauth: reauthProof,
    stepUpToken,
  }) {
    return $http
      .put(
        "/manage/users/account/password",
        {
          newPassword,
          ...(currentPassword !== undefined ? { currentPassword } : {}),
          ...(reauthProof ? { reauth: reauthProof } : {}),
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

  function completeVerifyPasskey(token, { name } = {}) {
    const { ceremonyId, cancelPromise } = beginCeremony();

    return $http
      .post(
        "/manage/users/verify/passkey/options",
        { token },
        { timeout: cancelPromise },
      )
      .then(({ data }) => {
        if (!isCurrentCeremony(ceremonyId)) {
          return $q.reject(createAbortedError());
        }
        return $q
          .when(startRegistration({ optionsJSON: data.options }))
          .then((response) => {
            if (!isCurrentCeremony(ceremonyId)) {
              return $q.reject(createAbortedError());
            }
            return { challengeId: data.challengeId, response };
          });
      })
      .then(({ challengeId, response }) =>
        $http.post("/manage/users/verify/passkey/complete", {
          token,
          challengeId,
          response,
          ...(name ? { name } : {}),
        }),
      )
      .then(({ data }) => data);
  }

  function completeRecoveryPasskey(token, { name } = {}) {
    const { ceremonyId, cancelPromise } = beginCeremony();

    return $http
      .post(
        "/manage/users/forgot/passkey/options",
        { token },
        { timeout: cancelPromise },
      )
      .then(({ data }) => {
        if (!isCurrentCeremony(ceremonyId)) {
          return $q.reject(createAbortedError());
        }
        return $q
          .when(startRegistration({ optionsJSON: data.options }))
          .then((response) => {
            if (!isCurrentCeremony(ceremonyId)) {
              return $q.reject(createAbortedError());
            }
            return { challengeId: data.challengeId, response };
          });
      })
      .then(({ challengeId, response }) =>
        $http.post("/manage/users/forgot/passkey/complete", {
          token,
          challengeId,
          response,
          ...(name ? { name } : {}),
        }),
      )
      .then(({ data }) => {
        if (data?.signal) {
          syncSignals(data.signal, {
            updateUserDetails: true,
            syncCredentials: true,
          });
        }
        return data;
      });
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
    completeVerifyPasskey,
    completeRecoveryPasskey,
  };
});
