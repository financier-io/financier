import template from "../../views/resetPassword.html?raw";

describe("resetPasswordCtrl account recovery", () => {
  let $controller;
  let $compile;
  let $rootScope;
  let $q;
  let scope;
  let element;
  let User;
  let Passkey;

  beforeEach(angular.mock.module("financier"));
  beforeEach(inject((_$controller_, _$compile_, _$rootScope_, _$q_) => {
    $controller = _$controller_;
    $compile = _$compile_;
    $rootScope = _$rootScope_;
    $q = _$q_;

    User = {
      resetPassword: vi.fn(() => $q.when({})),
    };
    Passkey = {
      isSupported: vi.fn(() => true),
      cancelPending: vi.fn(),
      isUserCanceledError: vi.fn((err) => err?.name === "NotAllowedError"),
      isAlreadyRegisteredError: vi.fn(
        (err) => err?.name === "InvalidStateError",
      ),
      isUnsupportedAuthenticatorError: vi.fn(
        (err) => err?.name === "ConstraintError",
      ),
      completeRecoveryPasskey: vi.fn(() => $q.when({ ok: true })),
    };
  }));

  afterEach(() => {
    scope?.$destroy();
    element?.remove();
  });

  function mount() {
    scope = $rootScope.$new();
    const ctrl = $controller("resetPasswordCtrl", {
      User,
      Passkey,
      $scope: scope,
      $rootScope,
      $stateParams: { token: "rec-token", email: "user@example.com" },
    });
    scope.resetPasswordCtrl = ctrl;
    element = $compile(`<div>${template}</div>`)(scope);
    scope.$digest();
    return ctrl;
  }

  it("enrolls a recovery passkey, broadcasts login, and cleans up on destroy", () => {
    const ctrl = mount();
    const onLogin = vi.fn();
    $rootScope.$on("login", onLogin);

    scope.$apply(() => ctrl.addRecoveryPasskey());
    expect(Passkey.completeRecoveryPasskey).toHaveBeenCalledWith("rec-token");
    expect(ctrl.passkeySuccess).toBe(true);
    expect(onLogin).toHaveBeenCalledTimes(1);

    scope.$destroy();
    expect(Passkey.cancelPending).toHaveBeenCalled();
  });

  it("hides passkey recovery without breaking password reset on older-backend 404", () => {
    Passkey.completeRecoveryPasskey.mockImplementationOnce(() =>
      $q.reject({ status: 404, data: "Cannot POST" }),
    );
    const ctrl = mount();

    scope.$apply(() => ctrl.addRecoveryPasskey());
    expect(ctrl.passkeySupported).toBe(false);
    expect(ctrl.error).toBeUndefined();
  });

  it("shows token error on structured JSON 404 and handles InvalidStateError", () => {
    Passkey.completeRecoveryPasskey.mockImplementationOnce(() =>
      $q.reject(Object.assign(new Error("dup"), { name: "InvalidStateError" })),
    );
    const ctrl = mount();
    scope.$apply(() => ctrl.addRecoveryPasskey());
    expect(ctrl.passkeyError).toBe("PASSKEY_ALREADY_REGISTERED");

    Passkey.completeRecoveryPasskey.mockImplementationOnce(() =>
      $q.reject({ status: 404, data: { errorCode: 404 } }),
    );
    scope.$apply(() => ctrl.addRecoveryPasskey());
    expect(ctrl.error).toBe("GENERAL");
  });

  it("broadcasts login even when destroyed mid-flight and clears password on success/destroy", () => {
    const deferred = $q.defer();
    Passkey.completeRecoveryPasskey.mockReturnValueOnce(deferred.promise);
    const ctrl = mount();
    const onLogin = vi.fn();
    $rootScope.$on("login", onLogin);

    ctrl.password = "new-secret-pw";
    ctrl.addRecoveryPasskey();
    scope.$destroy();
    expect(ctrl.password).toBe("");
    $rootScope.$apply(() => deferred.resolve({ ok: true }));
    expect(onLogin).toHaveBeenCalledTimes(1);
  });
});
