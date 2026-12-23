import template from "../../views/modal/manageSecurity.html?raw";

describe("manageSecurityCtrl", () => {
  let $controller;
  let $compile;
  let $rootScope;
  let $q;
  let scope;
  let element;
  let Passkey;

  beforeEach(angular.mock.module("financier"));
  beforeEach(inject((_$controller_, _$compile_, _$rootScope_, _$q_) => {
    $controller = _$controller_;
    $compile = _$compile_;
    $rootScope = _$rootScope_;
    $q = _$q_;

    Passkey = {
      isSupported: vi.fn(() => true),
      cancelPending: vi.fn(),
      isUserCanceledError: vi.fn((err) => err?.name === "NotAllowedError"),
      isAlreadyRegisteredError: vi.fn(
        (err) =>
          err?.name === "InvalidStateError" ||
          err?.data?.errorMessage === "passkeyAlreadyRegistered",
      ),
      isUnsupportedAuthenticatorError: vi.fn(
        (err) => err?.name === "ConstraintError",
      ),
      getSecurity: vi.fn(() =>
        $q.when({
          hasPassword: true,
          passkeys: [
            {
              id: "cred-1",
              name: "MacBook",
              deviceType: "multiDevice",
              backedUp: true,
              createdAt: 1735000000,
            },
          ],
        }),
      ),
      stepUpWithPasskey: vi.fn(() =>
        $q.when({
          stepUpToken: "stepup-pk-1",
          method: "passkey",
          expiresIn: 300,
        }),
      ),
      stepUpWithPassword: vi.fn(() =>
        $q.when({
          stepUpToken: "stepup-pwd-1",
          method: "password",
          expiresIn: 300,
        }),
      ),
      register: vi.fn(() =>
        $q.when({
          hasPassword: true,
          passkeys: [
            {
              id: "cred-1",
              name: "MacBook",
              deviceType: "multiDevice",
              backedUp: true,
              createdAt: 1735000000,
            },
            {
              id: "cred-2",
              name: "iPhone",
              deviceType: "multiDevice",
              backedUp: true,
              createdAt: 1735000100,
            },
          ],
        }),
      ),
      rename: vi.fn((id, name) =>
        $q.when({
          hasPassword: true,
          passkeys: [
            {
              id,
              name,
              deviceType: "multiDevice",
              backedUp: true,
              createdAt: 1735000000,
            },
          ],
        }),
      ),
      remove: vi.fn(() => $q.when({ hasPassword: true, passkeys: [] })),
      removePassword: vi.fn(() =>
        $q.when({
          hasPassword: false,
          passkeys: [
            {
              id: "cred-1",
              name: "MacBook",
              deviceType: "multiDevice",
              backedUp: true,
              createdAt: 1735000000,
            },
          ],
        }),
      ),
      setPassword: vi.fn(() =>
        $q.when({
          hasPassword: true,
          passkeys: [
            {
              id: "cred-1",
              name: "MacBook",
              deviceType: "multiDevice",
              backedUp: true,
              createdAt: 1735000000,
            },
          ],
        }),
      ),
    };
  }));

  afterEach(() => {
    scope?.$destroy();
    element?.remove();
  });

  function mount() {
    scope = $rootScope.$new();
    scope.closeThisDialog = vi.fn();
    const ctrl = $controller("manageSecurityCtrl", { Passkey, $scope: scope });
    scope.manageSecurityCtrl = ctrl;
    element = $compile(`<div>${template}</div>`)(scope);
    scope.$digest();
    return ctrl;
  }

  it("shows loadFailed with retry button instead of fake empty state when getSecurity fails", () => {
    Passkey.getSecurity.mockReturnValueOnce($q.reject({ status: 500 }));
    const ctrl = mount();
    expect(ctrl.loadFailed).toBe(true);
    expect(ctrl.error).toBe("PASSKEY_LOAD_ERROR");
    expect(element[0].querySelector(".security-modal__section")).toBeNull();

    scope.$apply(() => ctrl.retryLoad());
    expect(ctrl.loadFailed).toBe(false);
    expect(ctrl.passkeys).toHaveLength(1);
  });

  it("requires two-step confirmation before removing password, blocks deleting last passkey, and requires passkey step-up to re-add password", () => {
    const ctrl = mount();
    expect(ctrl.hasPassword).toBe(true);

    // Two-step confirmation before removing password.
    ctrl.requestRemovePassword();
    expect(ctrl.confirmRemovePassword).toBe(true);
    expect(Passkey.removePassword).not.toHaveBeenCalled();

    // Go passwordless via passkey step-up (no DELETE body).
    scope.$apply(() => ctrl.removePassword());
    expect(Passkey.stepUpWithPasskey).toHaveBeenCalledTimes(1);
    expect(Passkey.removePassword).toHaveBeenCalledWith({
      stepUpToken: "stepup-pk-1",
    });
    expect(ctrl.hasPassword).toBe(false);
    expect(ctrl.confirmRemovePassword).toBe(false);
    expect(ctrl.successMessage).toBe("PASSWORD_REMOVED");

    // Lockout prevention: clicking Remove on last passkey while passwordless shows alert instead of disabling.
    scope.$apply(() => ctrl.requestRemovePasskey(ctrl.passkeys[0]));
    expect(ctrl.confirmRemoveId).toBeNull();
    expect(ctrl.error).toBe("PASSKEY_CANNOT_REMOVE_LAST");
    scope.$apply(() => ctrl.removePasskey(ctrl.passkeys[0]));
    expect(Passkey.remove).not.toHaveBeenCalled();

    // Adding a password while passwordless uses passkey step-up.
    ctrl.openPasswordForm();
    ctrl.newPassword = "new-strong-password";
    scope.$apply(() => ctrl.savePassword());
    expect(Passkey.stepUpWithPasskey).toHaveBeenCalledTimes(2);
    expect(Passkey.setPassword).toHaveBeenCalledWith({
      newPassword: "new-strong-password",
      stepUpToken: "stepup-pk-1",
    });
    expect(ctrl.hasPassword).toBe(true);
  });

  it("prompts for current password step-up for password-only accounts and runs register immediately (with Safari NotAllowedError fallback)", () => {
    Passkey.getSecurity.mockReturnValueOnce(
      $q.when({ hasPassword: true, passkeys: [] }),
    );
    const ctrl = mount();

    scope.$apply(() => ctrl.addPasskey());
    expect(ctrl.showStepUpPrompt).toBe(true);
    expect(Passkey.register).not.toHaveBeenCalled();

    // Simulate Safari/WebKit expiring user activation on register right after password step-up.
    Passkey.register.mockReturnValueOnce(
      $q.reject(
        Object.assign(new Error("gesture expired"), {
          name: "NotAllowedError",
        }),
      ),
    );
    ctrl.stepUpPassword = "my-current-password";
    scope.$apply(() => ctrl.submitStepUpPassword());
    expect(Passkey.stepUpWithPassword).toHaveBeenCalledWith(
      "my-current-password",
    );
    expect(ctrl.showStepUpPrompt).toBe(false);
    expect(ctrl.readyToCreatePasskey).toBe(true);

    // Clicking "Create passkey" uses the cached step-up token directly.
    scope.$apply(() => ctrl.addPasskey());
    expect(Passkey.register).toHaveBeenLastCalledWith({
      stepUpToken: "stepup-pwd-1",
    });
    expect(ctrl.readyToCreatePasskey).toBe(false);
    expect(ctrl.successMessage).toBe("PASSKEY_ADDED");
  });

  it("lets hybrid accounts cancel an unavailable passkey prompt and smoothly fall back to current password step-up", () => {
    const ctrl = mount();

    // Open password form (defaults to passkey method while passkey exists).
    ctrl.openPasswordForm();
    expect(ctrl.passwordMethod).toBe("passkey");

    // Clicking Remove tries passkey step-up directly (no extra interstitial);
    // canceling because the passkey is unavailable smoothly reveals password fallback.
    Passkey.stepUpWithPasskey.mockReturnValueOnce(
      $q.reject(
        Object.assign(new Error("canceled"), { name: "NotAllowedError" }),
      ),
    );
    ctrl.requestRemovePasskey(ctrl.passkeys[0]);
    expect(ctrl.confirmRemoveId).toBe("cred-1");
    scope.$apply(() => ctrl.removePasskey(ctrl.passkeys[0]));
    expect(ctrl.showStepUpPrompt).toBe(true);
    expect(Passkey.remove).not.toHaveBeenCalled();

    // Verify with current password instead.
    ctrl.stepUpPassword = "my-current-password";
    scope.$apply(() => ctrl.submitStepUpPassword());
    expect(Passkey.stepUpWithPassword).toHaveBeenCalledWith(
      "my-current-password",
    );
    expect(Passkey.remove).toHaveBeenCalledWith("cred-1", {
      stepUpToken: "stepup-pwd-1",
    });
    expect(ctrl.passkeys).toHaveLength(0);
    // Stuck passwordMethod bug fixed: switches back to current password cleanly.
    expect(ctrl.passwordMethod).toBe("current");
  });

  it("adds a 2nd passkey in one flow without extra prompts, maps InvalidStateError, and guards non-WebAuthn passwordless removal", () => {
    const ctrl = mount();

    Passkey.register.mockReturnValueOnce(
      $q.reject(
        Object.assign(new Error("already registered"), {
          name: "InvalidStateError",
        }),
      ),
    );
    scope.$apply(() => ctrl.addPasskey());
    expect(Passkey.stepUpWithPasskey).toHaveBeenCalledTimes(1);
    expect(Passkey.register).toHaveBeenCalledTimes(1);
    expect(ctrl.error).toBe("PASSKEY_ALREADY_REGISTERED");

    // Non-WebAuthn browser with passwordless account + 2 passkeys cannot remove passkey.
    Passkey.isSupported.mockReturnValueOnce(false);
    Passkey.getSecurity.mockReturnValueOnce(
      $q.when({
        hasPassword: false,
        passkeys: [
          {
            id: "c1",
            name: "Key 1",
            deviceType: "multiDevice",
            backedUp: true,
            createdAt: 1735000000,
          },
          {
            id: "c2",
            name: "Key 2",
            deviceType: "multiDevice",
            backedUp: true,
            createdAt: 1735000100,
          },
        ],
      }),
    );
    const ctrlNoWebAuthn = mount();
    scope.$apply(() =>
      ctrlNoWebAuthn.requestRemovePasskey(ctrlNoWebAuthn.passkeys[0]),
    );
    expect(ctrlNoWebAuthn.error).toBe("PASSKEYS_NOT_SUPPORTED");

    // Clicking Remove password when no passkey exists shows an alert instead of disabling.
    Passkey.getSecurity.mockReturnValueOnce(
      $q.when({ hasPassword: true, passkeys: [] }),
    );
    const ctrlPwdOnly = mount();
    scope.$apply(() => ctrlPwdOnly.requestRemovePassword());
    expect(ctrlPwdOnly.confirmRemovePassword).toBe(false);
    expect(ctrlPwdOnly.error).toBe("PASSKEY_REQUIRED_TO_REMOVE_PASSWORD");
  });
});
