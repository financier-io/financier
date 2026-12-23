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
    expect(ctrl.canRemovePasskey()).toBe(true);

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

    // Lockout prevention: last passkey cannot be removed while passwordless.
    expect(ctrl.canRemovePasskey()).toBe(false);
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
    expect(ctrl.canRemovePasskey()).toBe(true);
  });

  it("prompts for current password step-up for password-only accounts and defers register to a fresh click gesture (Safari/WebKit safety)", () => {
    Passkey.getSecurity.mockReturnValueOnce(
      $q.when({ hasPassword: true, passkeys: [] }),
    );
    const ctrl = mount();

    scope.$apply(() => ctrl.addPasskey());
    expect(ctrl.showStepUpPrompt).toBe(true);
    expect(ctrl.stepUpAllowPasskey).toBe(false);
    expect(Passkey.register).not.toHaveBeenCalled();

    ctrl.stepUpPassword = "my-current-password";
    scope.$apply(() => ctrl.submitStepUpPassword());
    expect(Passkey.stepUpWithPassword).toHaveBeenCalledWith(
      "my-current-password",
    );
    // Deferred to a direct user click so navigator.credentials.create() keeps user activation.
    expect(ctrl.showStepUpPrompt).toBe(false);
    expect(ctrl.readyToCreatePasskey).toBe(true);
    expect(Passkey.register).not.toHaveBeenCalled();

    // Clicking "Create passkey" uses the cached step-up token directly.
    scope.$apply(() => ctrl.addPasskey());
    expect(Passkey.register).toHaveBeenCalledWith({
      name: "",
      stepUpToken: "stepup-pwd-1",
    });
    expect(ctrl.readyToCreatePasskey).toBe(false);
    expect(ctrl.successMessage).toBe("PASSKEY_ADDED");
  });

  it("lets hybrid accounts with an unavailable passkey fall back to current password step-up and resets passwordMethod on removing last passkey", () => {
    const ctrl = mount();

    // Hybrid account clicking Remove passkey sees both passkey and password step-up options.
    ctrl.openPasswordForm();
    expect(ctrl.passwordMethod).toBe("passkey");

    ctrl.requestRemovePasskey(ctrl.passkeys[0]);
    expect(ctrl.confirmRemoveId).toBe("cred-1");
    scope.$apply(() => ctrl.removePasskey(ctrl.passkeys[0]));
    expect(ctrl.showStepUpPrompt).toBe(true);
    expect(ctrl.stepUpAllowPasskey).toBe(true);
    expect(Passkey.remove).not.toHaveBeenCalled();

    // User without their passkey handy verifies with current password instead!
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

  it("handles InvalidStateError on passkey creation and guards non-WebAuthn passwordless removal", () => {
    const ctrl = mount();

    // Step up with passkey via inline prompt, then click Create passkey and hit InvalidStateError.
    scope.$apply(() => ctrl.addPasskey());
    expect(ctrl.showStepUpPrompt).toBe(true);
    expect(ctrl.stepUpAllowPasskey).toBe(true);
    scope.$apply(() => ctrl.submitStepUpPasskey());
    expect(ctrl.readyToCreatePasskey).toBe(true);

    Passkey.register.mockReturnValueOnce(
      $q.reject(
        Object.assign(new Error("already registered"), {
          name: "InvalidStateError",
        }),
      ),
    );
    scope.$apply(() => ctrl.addPasskey());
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
    expect(ctrlNoWebAuthn.canRemovePasskey()).toBe(false);
  });
});
