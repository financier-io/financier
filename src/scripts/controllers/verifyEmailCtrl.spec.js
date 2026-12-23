import template from "../../views/verifyEmail.html?raw";

describe("one-click email verification", () => {
  let scope;
  let element;
  let controller;
  let pending;
  let User;

  beforeEach(angular.mock.module("financier"));
  beforeEach(inject(($controller, $compile, $rootScope, $q) => {
    pending = $q.defer();
    User = { verifyEmail: vi.fn(() => pending.promise) };
    scope = $rootScope.$new();
    controller = $controller("verifyEmailCtrl", {
      User,
      $scope: scope,
      $stateParams: { token: "mailbox-token" },
    });
    scope.verifyEmailCtrl = controller;
    element = $compile(template)(scope);
    scope.$digest();
  }));

  afterEach(() => {
    scope.$destroy();
    element.remove();
  });

  it("verifies the email without asking for another password", () => {
    expect(User.verifyEmail).toHaveBeenCalledTimes(1);
    expect(User.verifyEmail).toHaveBeenCalledWith("mailbox-token");
    expect(element[0].querySelector('input[type="password"]')).toBeNull();
    scope.$apply(() => pending.resolve({}));
    expect(controller.verified).toBe(true);
    expect(controller.loading).toBe(false);
    expect(element[0].querySelector("form")).toBeNull();
  });

  it("prompts for passkey creation on passwordless signup (200 or 409) and auto-signs in on completion", inject((
    $controller,
    $compile,
    $rootScope,
    $q,
  ) => {
    const verifyDefer = $q.defer();
    const passkeyDefer = $q.defer();
    const onLogin = vi.fn();
    $rootScope.$on("login", onLogin);

    const testUser = { verifyEmail: vi.fn(() => verifyDefer.promise) };
    const testPasskey = {
      isSupported: vi.fn(() => true),
      cancelPending: vi.fn(),
      isUserCanceledError: vi.fn(() => false),
      isAlreadyRegisteredError: vi.fn((e) => e?.name === "InvalidStateError"),
      isUnsupportedAuthenticatorError: vi.fn(() => false),
      completeVerifyPasskey: vi.fn(() => passkeyDefer.promise),
    };

    const testScope = $rootScope.$new();
    const testCtrl = $controller("verifyEmailCtrl", {
      User: testUser,
      Passkey: testPasskey,
      $scope: testScope,
      $stateParams: { token: "passkey-token" },
    });
    testScope.verifyEmailCtrl = testCtrl;
    const testEl = $compile(template)(testScope);
    testScope.$digest();

    testScope.$apply(() =>
      verifyDefer.reject({
        status: 409,
        data: {
          status: "passkey_setup_required",
          email: "new@example.com",
        },
      }),
    );
    expect(testCtrl.needsPasskeySetup).toBe(true);
    expect(testCtrl.verified).toBeFalsy();

    testCtrl.createPasskey();
    expect(testPasskey.completeVerifyPasskey).toHaveBeenCalledWith(
      "passkey-token",
    );

    testScope.$apply(() => passkeyDefer.resolve({ ok: true }));
    expect(testCtrl.needsPasskeySetup).toBe(false);
    expect(testCtrl.verified).toBe(true);
    expect(testCtrl.signedIn).toBe(true);
    expect(onLogin).toHaveBeenCalledTimes(1);

    testScope.$destroy();
    expect(testPasskey.cancelPending).toHaveBeenCalled();
    testEl.remove();
  }));
});
