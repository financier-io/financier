describe("userCtrl, changeEmailCtrl, and requestResetPasswordCtrl hardening", () => {
  let $controller;
  let $rootScope;
  let $q;

  beforeEach(angular.mock.module("financier"));
  beforeEach(inject((_$controller_, _$rootScope_, _$q_) => {
    $controller = _$controller_;
    $rootScope = _$rootScope_;
    $q = _$q_;
  }));

  it("ignores stale getSession response after sessionInvalidated and guards single-instance signin modal", () => {
    const scope = $rootScope.$new();
    const sessionDefer = $q.defer();
    const closeDefer = $q.defer();
    const User = {
      session: vi.fn(() => sessionDefer.promise),
      logout: vi.fn(() => $q.when()),
      getSubscription: vi.fn(() => $q.when(null)),
      getSource: vi.fn(() => $q.when(null)),
    };
    const db = {
      sync: { start: vi.fn(), cancel: vi.fn() },
      destroy: vi.fn(() => $q.when()),
    };
    const ngDialog = {
      open: vi.fn(() => ({ closePromise: closeDefer.promise })),
    };

    const ctrl = $controller("userCtrl", {
      $rootScope,
      $scope: scope,
      $q,
      User,
      db,
      ngDialog,
      $timeout: vi.fn(),
      $state: { is: () => false, go: vi.fn(() => $q.when()) },
    });

    // sessionInvalidated arrives before the initial GET /db/_session finishes.
    scope.$apply(() => $rootScope.$broadcast("sessionInvalidated"));
    expect(db.sync.cancel).toHaveBeenCalledTimes(1);
    expect(ctrl.email).toBeNull();
    expect(ctrl.isFree).toBe(true);

    // Late session response from old cookie must NOT resurrect session state.
    scope.$apply(() =>
      sessionDefer.resolve({
        userCtx: {
          name: "old@example.com",
          roles: ["userdb-1", "exp-9999999999"],
        },
      }),
    );
    expect(ctrl.email).toBeNull();
    expect(ctrl.isFree).toBe(true);
    expect(db.sync.start).not.toHaveBeenCalled();

    // Single-instance signin guard + preCloseCallback blocks dismiss while busy.
    ctrl.signin();
    ctrl.signin();
    expect(ngDialog.open).toHaveBeenCalledTimes(1);
    const openOpts = ngDialog.open.mock.calls[0][0];
    expect(openOpts.closeByNavigation).toBe(true);
    const fakeDialog = {
      data: () => ({ loading: true, passkeyLoading: false }),
    };
    expect(openOpts.preCloseCallback.call(fakeDialog, "$escape")).toBe(false);
    expect(openOpts.preCloseCallback.call(fakeDialog, undefined)).toBe(true);

    scope.$apply(() => closeDefer.resolve());
    ctrl.signin();
    expect(ngDialog.open).toHaveBeenCalledTimes(2);
    scope.$destroy();
  });

  it("changeEmailCtrl broadcasts sessionInvalidated on success and maps 429 cleanly", () => {
    const onInvalidated = vi.fn();
    $rootScope.$on("sessionInvalidated", onInvalidated);
    const Passkey = { syncSignals: vi.fn() };
    const UserOk = {
      confirmChangeEmail: vi.fn(() => $q.when({ ok: true })),
    };
    const ctrlOk = $controller("changeEmailCtrl", {
      User: UserOk,
      Passkey,
      $state: { go: vi.fn(() => $q.when()) },
      $stateParams: { token: "tok-1" },
      $rootScope,
    });
    $rootScope.$digest();
    expect(ctrlOk.changed).toBe(true);
    expect(onInvalidated).toHaveBeenCalledTimes(1);

    const User429 = {
      confirmChangeEmail: vi.fn(() => $q.reject({ status: 429 })),
    };
    const ctrl429 = $controller("changeEmailCtrl", {
      User: User429,
      Passkey,
      $state: { go: vi.fn(() => $q.when()) },
      $stateParams: { token: "tok-2" },
      $rootScope,
    });
    $rootScope.$digest();
    expect(ctrl429.error).toBe("TOO_MANY_ATTEMPTS");
  });

  it("requestResetPasswordCtrl maps 429, error.data.reason, fallback errors, and blocks resubmit after success", () => {
    const scope = $rootScope.$new();
    const User = {
      requestResetPassword: vi.fn(),
    };
    const ctrl = $controller("requestResetPasswordCtrl", {
      $scope: scope,
      User,
      userEmail: "user@example.com",
    });

    User.requestResetPassword.mockReturnValueOnce($q.reject({ status: 429 }));
    scope.$apply(() => ctrl.submit("user@example.com"));
    expect(ctrl.errorKey).toBe("TOO_MANY_ACCOUNT_REQUESTS");
    expect(ctrl.formDisabled).toBe(false);

    User.requestResetPassword.mockReturnValueOnce(
      $q.reject({ status: 400, data: { reason: "Custom server reason" } }),
    );
    scope.$apply(() => ctrl.submit("user@example.com"));
    expect(ctrl.errorReason).toBe("Custom server reason");

    User.requestResetPassword.mockReturnValueOnce($q.reject({ status: 500 }));
    scope.$apply(() => ctrl.submit("user@example.com"));
    expect(ctrl.errorKey).toBe("INTERNAL_ERROR");

    User.requestResetPassword.mockReturnValueOnce($q.when({}));
    scope.$apply(() => ctrl.submit("user@example.com"));
    expect(ctrl.success).toBe(true);
    // Programmatic re-submit after success is a no-op.
    scope.$apply(() => ctrl.submit("user@example.com"));
    expect(User.requestResetPassword).toHaveBeenCalledTimes(4);
    scope.$destroy();
  });
});
