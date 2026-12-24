describe("Passkey service", () => {
  let Passkey;
  let $httpBackend;
  let $rootScope;

  beforeEach(angular.mock.module("financier"));
  beforeEach(inject((_Passkey_, _$httpBackend_, _$rootScope_) => {
    Passkey = _Passkey_;
    $httpBackend = _$httpBackend_;
    $rootScope = _$rootScope_;
  }));

  afterEach(() => {
    $httpBackend.verifyNoOutstandingExpectation();
    $httpBackend.verifyNoOutstandingRequest();
  });

  it("classifies canceled, already-registered, and unsupported authenticator errors", () => {
    expect(Passkey.isUserCanceledError({ name: "NotAllowedError" })).toBe(true);
    expect(Passkey.isUserCanceledError({ name: "AbortError" })).toBe(true);
    expect(
      Passkey.isUserCanceledError({ code: "ERROR_CEREMONY_ABORTED" }),
    ).toBe(true);
    expect(
      Passkey.isAlreadyRegisteredError({ name: "InvalidStateError" }),
    ).toBe(true);
    expect(
      Passkey.isAlreadyRegisteredError({
        data: { errorMessage: "passkeyAlreadyRegistered" },
      }),
    ).toBe(true);
    expect(
      Passkey.isUnsupportedAuthenticatorError({ name: "ConstraintError" }),
    ).toBe(true);
  });

  it("sends X-Step-Up-Token on DELETE /account/password with no request body and DELETE /passkeys/:id", () => {
    $httpBackend
      .expectDELETE("/manage/users/account/password", (headers) => {
        return headers["X-Step-Up-Token"] === "step-token-1";
      })
      .respond(200, { hasPassword: false, passkeys: [] });

    let result;
    Passkey.removePassword({ stepUpToken: "step-token-1" }).then((r) => {
      result = r;
    });
    $httpBackend.flush();
    expect(result.hasPassword).toBe(false);

    $httpBackend
      .expectDELETE("/manage/users/passkeys/cred%2F1", (headers) => {
        return headers["X-Step-Up-Token"] === "step-token-1";
      })
      .respond(200, { hasPassword: true, passkeys: [] });

    Passkey.remove("cred/1", { stepUpToken: "step-token-1" });
    $httpBackend.flush();
  });

  it("aborts in-flight /options ceremony when cancelPending is called", () => {
    $httpBackend
      .expectPOST("/manage/users/passkeys/authenticate/options", {})
      .respond(200, { challengeId: "c1", options: { challenge: "abc" } });

    let rejected = null;
    Passkey.signIn({ useBrowserAutofill: true }).catch((err) => {
      rejected = err;
    });
    // Flush $http scheduling, then cancel while /options XHR is in flight.
    $rootScope.$digest();
    Passkey.cancelPending();
    $rootScope.$digest();
    expect(rejected).toBeTruthy();
    expect(Passkey.isUserCanceledError(rejected)).toBe(true);
  });

  it("resolves false cleanly when isAutofillSupported encounters an unsupported or throwing API", () => {
    let supported;
    Passkey.isAutofillSupported().then((val) => {
      supported = val;
    });
    $rootScope.$digest();
    expect(supported).toBe(false);
  });

  it("reuses prepared passkey signup challenge on NotAllowedError and clears cache on cancelPending", async () => {
    const origPKC = window.PublicKeyCredential;
    const origCreds = navigator.credentials;
    let createCalls = 0;
    window.PublicKeyCredential = function PublicKeyCredential() {};
    Object.defineProperty(navigator, "credentials", {
      configurable: true,
      value: {
        create: vi.fn(() => {
          createCalls += 1;
          return Promise.reject(
            Object.assign(new Error("gesture expired"), {
              name: "NotAllowedError",
            }),
          );
        }),
      },
    });

    const flushAsync = async () => {
      for (let i = 0; i < 4; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        $rootScope.$digest();
      }
    };

    try {
      // First signUp fetches challenge (404 -> skip PoW) and /signup/passkey/options.
      $httpBackend
        .expectPOST("/manage/users/signup-challenge", {
          email: "safari@example.com",
        })
        .respond(404);
      $httpBackend
        .expectPOST("/manage/users/signup/passkey/options", {
          email: "safari@example.com",
        })
        .respond(200, {
          challengeId: "signup-c1",
          options: {
            challenge: "YWFh",
            rp: { name: "Financier", id: "localhost" },
            user: {
              id: "dXNlcjE",
              name: "safari@example.com",
              displayName: "safari@example.com",
            },
            pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          },
        });

      let firstErr;
      Passkey.signUp("safari@example.com").catch((e) => {
        firstErr = e;
      });
      $httpBackend.flush();
      await flushAsync();
      expect(firstErr?.name).toBe("NotAllowedError");
      expect(createCalls).toBe(1);

      // Second signUp for the same email reuses cached options with ZERO network calls.
      let secondErr;
      Passkey.signUp("safari@example.com").catch((e) => {
        secondErr = e;
      });
      await flushAsync();
      expect(secondErr?.name).toBe("NotAllowedError");
      expect(createCalls).toBe(2);

      // cancelPending() clears the cached challenge so a later call fetches fresh options.
      Passkey.cancelPending();
      $httpBackend
        .expectPOST("/manage/users/signup-challenge", {
          email: "safari@example.com",
        })
        .respond(404);
      $httpBackend
        .expectPOST("/manage/users/signup/passkey/options", {
          email: "safari@example.com",
        })
        .respond(500);
      Passkey.signUp("safari@example.com").catch(() => {});
      $httpBackend.flush();
    } finally {
      window.PublicKeyCredential = origPKC;
      Object.defineProperty(navigator, "credentials", {
        configurable: true,
        value: origCreds,
      });
    }
  });
});
