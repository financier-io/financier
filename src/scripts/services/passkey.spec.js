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
});
