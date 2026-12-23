describe("requestChangeEmailCtrl", () => {
  let $controller;
  let $rootScope;
  let $q;
  let scope;
  let User;
  let Passkey;

  beforeEach(angular.mock.module("financier"));
  beforeEach(inject((_$controller_, _$rootScope_, _$q_) => {
    $controller = _$controller_;
    $rootScope = _$rootScope_;
    $q = _$q_;

    scope = $rootScope.$new();
    User = {
      requestChangeEmail: vi.fn(() => $q.when()),
    };
    Passkey = {
      cancelPending: vi.fn(),
      isUserCanceledError: vi.fn((err) => err?.name === "NotAllowedError"),
      isUnsupportedAuthenticatorError: vi.fn(
        (err) => err?.name === "ConstraintError",
      ),
      stepUpWithPasskey: vi.fn(() =>
        $q.when({ stepUpToken: "stepup-pk-1", method: "passkey" }),
      ),
      stepUpWithPassword: vi.fn(() =>
        $q.when({ stepUpToken: "stepup-pwd-1", method: "password" }),
      ),
    };
  }));

  afterEach(() => {
    scope?.$destroy();
  });

  function createCtrl({ hasPassword = true, canUsePasskey = true } = {}) {
    return $controller("requestChangeEmailCtrl", {
      $scope: scope,
      User,
      Passkey,
      currentEmail: "old@example.com",
      hasPassword,
      canUsePasskey,
    });
  }

  it("verifies via passkey on submit and sends X-Step-Up-Token on requestChangeEmail", () => {
    const ctrl = createCtrl({ hasPassword: false, canUsePasskey: true });
    expect(ctrl.method).toBe("passkey");

    scope.$apply(() => ctrl.submit("new@example.com"));
    expect(Passkey.stepUpWithPasskey).toHaveBeenCalledTimes(1);
    expect(User.requestChangeEmail).toHaveBeenCalledWith("new@example.com", {
      stepUpToken: "stepup-pk-1",
    });
    expect(ctrl.success).toBe(true);
    expect(ctrl.newEmail).toBe("new@example.com");
  });

  it("verifies via current password inside the same modal for password-only accounts and maps errors cleanly", () => {
    const ctrl = createCtrl({ hasPassword: true, canUsePasskey: false });
    expect(ctrl.method).toBe("current");

    // Wrong current password keeps modal open and shows error.
    Passkey.stepUpWithPassword.mockImplementationOnce(() =>
      $q.reject({
        status: 401,
        data: { errorMessage: "invalidCurrentPassword" },
      }),
    );
    ctrl.currentPassword = "wrong-password";
    scope.$apply(() => ctrl.submit("new@example.com"));
    expect(ctrl.error).toBe("INVALID_CURRENT_PASSWORD");
    expect(User.requestChangeEmail).not.toHaveBeenCalled();

    // Rate limit and 500 map to clear translation keys.
    User.requestChangeEmail.mockImplementationOnce(() =>
      $q.reject({ status: 429, data: { errorMessage: "emailRateLimited" } }),
    );
    ctrl.currentPassword = "good-password";
    scope.$apply(() => ctrl.submit("new@example.com"));
    expect(ctrl.error).toBe("TOO_MANY_ACCOUNT_REQUESTS");

    User.requestChangeEmail.mockImplementationOnce(() =>
      $q.reject({
        status: 500,
        data: { errorMessage: "Internal server error" },
      }),
    );
    scope.$apply(() => ctrl.submit("new@example.com"));
    expect(ctrl.error).toBe("INTERNAL_ERROR");

    User.requestChangeEmail.mockImplementationOnce(() =>
      $q.reject({ status: 422, data: { errorMessage: "existingEmail" } }),
    );
    scope.$apply(() => ctrl.submit("taken@example.com"));
    expect(ctrl.error).toBe("EMAIL_ADDRESS_ALREADY_REGISTERED");

    // Successful password reauth clears currentPassword from scope.
    scope.$apply(() => ctrl.submit("fresh@example.com"));
    expect(ctrl.success).toBe(true);
    expect(ctrl.currentPassword).toBe("");
  });

  it("maps unsupported authenticator error during passkey step-up", () => {
    const ctrl = createCtrl({ hasPassword: false, canUsePasskey: true });
    Passkey.stepUpWithPasskey.mockImplementationOnce(() =>
      $q.reject(
        Object.assign(new Error("uv unsupported"), { name: "ConstraintError" }),
      ),
    );
    scope.$apply(() => ctrl.submit("new@example.com"));
    expect(ctrl.error).toBe("PASSKEY_AUTHENTICATOR_UNSUPPORTED");
  });
});
