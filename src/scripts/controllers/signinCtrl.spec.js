import template from "../../views/modal/signin.html?raw";

describe("signinCtrl passkey sign-in", () => {
  let $controller;
  let $compile;
  let $rootScope;
  let $q;
  let scope;
  let element;
  let User;
  let Passkey;
  let ngDialog;
  let autofillDeferred;
  let manualDeferred;
  let lastOnVerifying;

  beforeEach(angular.mock.module("financier"));
  beforeEach(inject((_$controller_, _$compile_, _$rootScope_, _$q_) => {
    $controller = _$controller_;
    $compile = _$compile_;
    $rootScope = _$rootScope_;
    $q = _$q_;
    autofillDeferred = $q.defer();
    manualDeferred = $q.defer();
    lastOnVerifying = null;

    User = {
      login: vi.fn(() => $q.when({ ok: true })),
    };
    Passkey = {
      isSupported: vi.fn(() => true),
      isAutofillSupported: vi.fn(() => $q.when(true)),
      cancelPending: vi.fn(),
      isUserCanceledError: vi.fn(
        (err) => err?.name === "NotAllowedError" || err?.name === "AbortError",
      ),
      signIn: vi.fn(({ useBrowserAutofill, onVerifying } = {}) => {
        if (useBrowserAutofill) {
          lastOnVerifying = onVerifying;
          return autofillDeferred.promise;
        }
        return manualDeferred.promise;
      }),
    };
    ngDialog = { open: vi.fn() };
  }));

  afterEach(() => {
    scope?.$destroy();
    element?.remove();
  });

  function mount({ triggerOpened = true } = {}) {
    scope = $rootScope.$new();
    scope.closeThisDialog = vi.fn();
    const ctrl = $controller("signinCtrl", {
      User,
      Passkey,
      $scope: scope,
      $rootScope,
      ngDialog,
    });
    scope.signinCtrl = ctrl;
    element = $compile(`<div>${template}</div>`)(scope);
    scope.$digest();
    if (triggerOpened) {
      scope.$broadcast("ngDialog.opened");
      scope.$digest();
    }
    return ctrl;
  }

  it("waits for ngDialog.opened before starting conditional UI and cancels on destroy", () => {
    mount({ triggerOpened: false });
    expect(Passkey.signIn).not.toHaveBeenCalled();

    scope.$broadcast("ngDialog.opened");
    scope.$digest();

    expect(Passkey.signIn).toHaveBeenCalledWith(
      expect.objectContaining({ useBrowserAutofill: true }),
    );
    expect(element[0].querySelector(".signin__passkey-button")).not.toBeNull();
    expect(
      element[0]
        .querySelector('input[name="email"]')
        .getAttribute("autocomplete"),
    ).toBe("username webauthn");

    scope.$destroy();
    expect(Passkey.cancelPending).toHaveBeenCalled();
  });

  it("silently ignores conditional UI setup errors before user selects a passkey", () => {
    const ctrl = mount();
    scope.$apply(() => autofillDeferred.reject({ status: 429 }));
    expect(ctrl.errorKey).toBeNull();
    expect(ctrl.errorReason).toBeNull();
  });

  it("surfaces error and tracks loading once user interacts with conditional UI", () => {
    const ctrl = mount();
    scope.$apply(() => lastOnVerifying());
    expect(ctrl.passkeyLoading).toBe(true);

    // Password submit is blocked while passkey verification is in flight.
    ctrl.login("a@b.com", "secret", vi.fn());
    expect(User.login).not.toHaveBeenCalled();

    const beforeFailCalls = Passkey.signIn.mock.calls.filter(
      ([opts]) => opts?.useBrowserAutofill === true,
    ).length;
    scope.$apply(() => autofillDeferred.reject({ status: 401 }));
    expect(ctrl.passkeyLoading).toBe(false);
    expect(ctrl.errorKey).toBe("PASSKEY_SIGNIN_FAILED");
    // Conditional UI re-arms after a failed post-interaction verification.
    const afterFailCalls = Passkey.signIn.mock.calls.filter(
      ([opts]) => opts?.useBrowserAutofill === true,
    ).length;
    expect(afterFailCalls).toBe(beforeFailCalls + 1);
  });

  it("signs in with passkey button, broadcasts login, and closes dialog", () => {
    const ctrl = mount();
    const onLogin = vi.fn();
    $rootScope.$on("login", onLogin);

    const close = vi.fn();
    ctrl.loginWithPasskey(close);
    expect(Passkey.signIn).toHaveBeenLastCalledWith({
      useBrowserAutofill: false,
    });
    expect(ctrl.passkeyLoading).toBe(true);

    scope.$apply(() => manualDeferred.resolve({ ok: true, name: "a@b.com" }));
    expect(onLogin).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(ctrl.passkeyLoading).toBe(false);
    expect(ctrl.errorKey).toBeNull();
    expect(ctrl.errorReason).toBeNull();
  });

  it("does not display an error when user cancels passkey prompt, handles 429 and network errors", () => {
    const ctrl = mount();

    ctrl.loginWithPasskey(vi.fn());
    scope.$apply(() =>
      manualDeferred.reject(
        Object.assign(new Error("canceled"), { name: "NotAllowedError" }),
      ),
    );
    expect(ctrl.errorKey).toBeNull();
    expect(ctrl.errorReason).toBeNull();

    const rateLimitDeferred = $q.defer();
    Passkey.signIn.mockReturnValueOnce(rateLimitDeferred.promise);
    ctrl.loginWithPasskey(vi.fn());
    scope.$apply(() =>
      rateLimitDeferred.reject({ status: 429, data: "Slow down" }),
    );
    expect(ctrl.errorKey).toBe("TOO_MANY_ACCOUNT_REQUESTS");

    // Password login handles null data (offline/network error).
    User.login.mockReturnValueOnce($q.reject({ status: -1, data: null }));
    scope.$apply(() => ctrl.login("a@b.com", "secret123", vi.fn()));
    expect(ctrl.errorKey).toBe("INTERNAL_ERROR");
  });

  it("cancels pending passkey autofill before password login", () => {
    const ctrl = mount();
    const close = vi.fn();
    ctrl.password = "secret123";
    scope.$apply(() => ctrl.login("a@b.com", "secret123", close));
    expect(Passkey.cancelPending).toHaveBeenCalled();
    expect(User.login).toHaveBeenCalledWith("a@b.com", "secret123");
    expect(close).toHaveBeenCalled();
    expect(ctrl.password).toBe("");
  });

  it("broadcasts login even if dialog is destroyed mid-flight, re-arms autofill after cancel, and prevents href navigation on recovery link", () => {
    const ctrl = mount();
    const onLogin = vi.fn();
    $rootScope.$on("login", onLogin);

    // Clicking recovery link prevents default navigation and passes captured email.
    ctrl.email = "recover@example.com";
    ctrl.password = "temp-secret";
    const preventDefault = vi.fn();
    ctrl.requestResetPassword({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(ngDialog.open).toHaveBeenCalledWith(
      expect.objectContaining({ closeByNavigation: true }),
    );
    expect(ngDialog.open.mock.calls[0][0].resolve.userEmail()).toBe(
      "recover@example.com",
    );

    // Re-mount and test cancel re-arming Conditional UI + detached login broadcast.
    scope.$destroy();
    element.remove();
    const ctrl2 = mount();
    expect(Passkey.signIn).toHaveBeenCalledWith(
      expect.objectContaining({ useBrowserAutofill: true }),
    );
    const prevAutofillCalls = Passkey.signIn.mock.calls.filter(
      ([opts]) => opts?.useBrowserAutofill === true,
    ).length;

    const cancelDeferred = $q.defer();
    Passkey.signIn.mockReturnValueOnce(cancelDeferred.promise);
    ctrl2.loginWithPasskey(vi.fn());
    scope.$apply(() =>
      cancelDeferred.reject(
        Object.assign(new Error("canceled"), { name: "NotAllowedError" }),
      ),
    );
    const nextAutofillCalls = Passkey.signIn.mock.calls.filter(
      ([opts]) => opts?.useBrowserAutofill === true,
    ).length;
    expect(nextAutofillCalls).toBe(prevAutofillCalls + 1);

    // If modal is destroyed while manual passkey login is in flight, login still broadcasts.
    const lateDeferred = $q.defer();
    Passkey.signIn.mockReturnValueOnce(lateDeferred.promise);
    ctrl2.loginWithPasskey(vi.fn());
    scope.$destroy();
    $rootScope.$apply(() => lateDeferred.resolve({ ok: true }));
    expect(onLogin).toHaveBeenCalledTimes(1);
  });
});
