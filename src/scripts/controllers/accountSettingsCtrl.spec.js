import template from "../../views/accountSettings.html?raw";

describe("accountSettingsCtrl", () => {
  let $controller;
  let $compile;
  let $rootScope;
  let $q;
  let scope;
  let element;
  let User;
  let Passkey;
  let ngDialog;
  let dialogCalls;
  let openCalls;

  beforeEach(angular.mock.module("financier"));
  beforeEach(inject((_$controller_, _$compile_, _$rootScope_, _$q_) => {
    $controller = _$controller_;
    $compile = _$compile_;
    $rootScope = _$rootScope_;
    $q = _$q_;
    dialogCalls = [];
    openCalls = [];

    User = {
      requestChangeEmail: vi.fn(() => $q.when()),
      deleteAccount: vi.fn(() => $q.when({ ok: true })),
    };

    ngDialog = {
      open: vi.fn((opts) => {
        openCalls.push(opts);
        return { closePromise: $q.when() };
      }),
      openConfirm: vi.fn((opts) => {
        const deferred = $q.defer();
        const dialogScope = opts.scope || $rootScope.$new();
        dialogScope.confirm = (val) => deferred.resolve(val);
        dialogScope.closeThisDialog = (reason) => deferred.reject(reason);

        let modalCtrl = null;
        if (opts.controller) {
          const ctrlFn = Array.isArray(opts.controller)
            ? opts.controller[opts.controller.length - 1]
            : opts.controller;
          modalCtrl = new ctrlFn(dialogScope);
          if (opts.controllerAs) {
            dialogScope[opts.controllerAs] = modalCtrl;
          }
        }

        const entry = { opts, dialogScope, modalCtrl, deferred };
        dialogCalls.push(entry);
        return deferred.promise;
      }),
    };

    Passkey = {
      isSupported: vi.fn(() => true),
      cancelPending: vi.fn(),
      syncSignals: vi.fn(),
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

  function mount({ email = "user@example.com", isFree = false } = {}) {
    scope?.$destroy();
    element?.remove();
    scope = $rootScope.$new();
    scope.userCtrl = {
      email,
      isFree,
      signin: vi.fn(),
      logout: vi.fn(() => $q.when()),
      logoutAndRemove: vi.fn(),
    };
    const ctrl = $controller("accountSettingsCtrl", {
      User,
      Passkey,
      ngDialog,
      $q,
      $scope: scope,
    });
    scope.accountSettingsCtrl = ctrl;
    element = $compile(`<div>${template}</div>`)(scope);
    scope.$digest();
    return ctrl;
  }

  it("does not call getSecurity while logged out and loads once user signs in", () => {
    const ctrl = mount({ email: null, isFree: true });
    expect(Passkey.getSecurity).not.toHaveBeenCalled();
    expect(ctrl.loading).toBe(false);

    scope.$apply(() => {
      scope.userCtrl.email = "user@example.com";
      scope.userCtrl.isFree = false;
    });
    expect(Passkey.getSecurity).toHaveBeenCalledTimes(1);
    expect(ctrl.passkeys).toHaveLength(1);
  });

  it("shows loadFailed with retry button instead of fake empty state when getSecurity fails", () => {
    Passkey.getSecurity.mockReturnValueOnce($q.reject({ status: 500 }));
    const ctrl = mount();
    expect(ctrl.loadFailed).toBe(true);
    expect(ctrl.error).toBe("PASSKEY_LOAD_ERROR");
    expect(element[0].querySelector(".account-settings__passkeys")).toBeNull();

    scope.$apply(() => ctrl.retryLoad());
    expect(ctrl.loadFailed).toBe(false);
    expect(ctrl.passkeys).toHaveLength(1);
  });

  it("confirms via native danger modal before removing password, blocks last passkey removal with alert, and re-adds password via native modal", () => {
    const ctrl = mount();
    expect(ctrl.hasPassword).toBe(true);

    // Removing password opens native danger confirm dialog before calling API.
    ctrl.removePassword();
    expect(dialogCalls).toHaveLength(1);
    expect(dialogCalls[0].opts.className).toContain(
      "ngdialog-theme-default--danger",
    );
    expect(Passkey.removePassword).not.toHaveBeenCalled();

    scope.$apply(() => dialogCalls[0].deferred.resolve());
    expect(Passkey.stepUpWithPasskey).toHaveBeenCalledTimes(1);
    expect(Passkey.removePassword).toHaveBeenCalledWith({
      stepUpToken: "stepup-pk-1",
    });
    expect(ctrl.hasPassword).toBe(false);
    expect(ctrl.successMessage).toBe("PASSWORD_REMOVED");

    // Lockout prevention: clicking Remove on last passkey while passwordless shows alert instead of disabling.
    scope.$apply(() => ctrl.removePasskey(ctrl.passkeys[0]));
    expect(dialogCalls).toHaveLength(1);
    expect(ctrl.error).toBe("PASSKEY_CANNOT_REMOVE_LAST");
    expect(Passkey.remove).not.toHaveBeenCalled();

    // Adding a password while passwordless opens native password modal and uses passkey step-up.
    ctrl.openPasswordModal();
    expect(dialogCalls).toHaveLength(2);
    const pwdModal = dialogCalls[1].modalCtrl;
    expect(pwdModal.hasPassword).toBe(false);
    pwdModal.newPassword = "new-strong-password";
    scope.$apply(() => pwdModal.submit());
    expect(Passkey.stepUpWithPasskey).toHaveBeenCalledTimes(2);
    expect(Passkey.setPassword).toHaveBeenCalledWith({
      newPassword: "new-strong-password",
      stepUpToken: "stepup-pk-1",
    });
    expect(ctrl.hasPassword).toBe(true);
    expect(ctrl.successMessage).toBe("PASSWORD_SAVED");
  });

  it("prompts via top-level password modal for password-only accounts and runs register immediately (with Safari NotAllowedError recovery)", () => {
    Passkey.getSecurity.mockReturnValueOnce(
      $q.when({ hasPassword: true, passkeys: [] }),
    );
    const ctrl = mount();

    scope.$apply(() => ctrl.addPasskey());
    expect(dialogCalls).toHaveLength(1);
    expect(Passkey.register).not.toHaveBeenCalled();

    // Simulate Safari/WebKit expiring user activation on register right after password step-up.
    Passkey.register.mockReturnValueOnce(
      $q.reject(
        Object.assign(new Error("gesture expired"), {
          name: "NotAllowedError",
        }),
      ),
    );
    const stepUpModal = dialogCalls[0].modalCtrl;
    stepUpModal.password = "my-current-password";
    scope.$apply(() => stepUpModal.submit());
    expect(Passkey.stepUpWithPassword).toHaveBeenCalledWith(
      "my-current-password",
    );
    expect(ctrl.successMessage).toBe("STEP_UP_READY_CREATE_PASSKEY");

    // Clicking Add passkey again uses the cached step-up token directly without re-opening modal.
    scope.$apply(() => ctrl.addPasskey());
    expect(dialogCalls).toHaveLength(1);
    expect(Passkey.register).toHaveBeenLastCalledWith({
      stepUpToken: "stepup-pwd-1",
    });
    expect(ctrl.successMessage).toBe("PASSKEY_ADDED");
  });

  it("lets hybrid accounts cancel an unavailable passkey prompt and fall back to the native password step-up modal", () => {
    const ctrl = mount();

    Passkey.stepUpWithPasskey.mockReturnValueOnce(
      $q.reject(
        Object.assign(new Error("canceled"), { name: "NotAllowedError" }),
      ),
    );

    ctrl.removePasskey(ctrl.passkeys[0]);
    expect(dialogCalls).toHaveLength(1);
    expect(dialogCalls[0].opts.className).toContain(
      "ngdialog-theme-default--danger",
    );

    // Confirming removal tries passkey step-up, which is canceled -> opens password step-up modal.
    scope.$apply(() => dialogCalls[0].deferred.resolve());
    expect(dialogCalls).toHaveLength(2);
    expect(Passkey.remove).not.toHaveBeenCalled();

    const stepUpModal = dialogCalls[1].modalCtrl;
    stepUpModal.password = "my-current-password";
    scope.$apply(() => stepUpModal.submit());
    expect(Passkey.stepUpWithPassword).toHaveBeenCalledWith(
      "my-current-password",
    );
    expect(Passkey.remove).toHaveBeenCalledWith("cred-1", {
      stepUpToken: "stepup-pwd-1",
    });
    expect(ctrl.passkeys).toHaveLength(0);
    expect(ctrl.successMessage).toBe("PASSKEY_REMOVED");
  });

  it("keeps addingPasskey continuously true across passkey step-up and register without spinner flicker", () => {
    const stepUpDeferred = $q.defer();
    const registerDeferred = $q.defer();
    Passkey.stepUpWithPasskey.mockReturnValueOnce(stepUpDeferred.promise);
    Passkey.register.mockReturnValueOnce(registerDeferred.promise);

    const ctrl = mount();
    const busyValues = [];
    scope.$watch(
      () => ctrl.addingPasskey,
      (val) => busyValues.push(val),
    );
    scope.$digest();
    busyValues.length = 0;

    ctrl.addPasskey();
    scope.$digest();
    expect(ctrl.addingPasskey).toBe(true);

    // Resolve step-up while register is still pending: addingPasskey must stay true (no false flicker).
    stepUpDeferred.resolve({
      stepUpToken: "stepup-pk-1",
      method: "passkey",
      expiresIn: 300,
    });
    scope.$digest();
    expect(ctrl.addingPasskey).toBe(true);
    expect(busyValues).toEqual([true]);

    registerDeferred.resolve({
      hasPassword: true,
      passkeys: ctrl.passkeys,
    });
    scope.$digest();
    expect(ctrl.addingPasskey).toBe(false);
    expect(busyValues).toEqual([true, false]);
  });

  it("maps InvalidStateError, guards non-WebAuthn passwordless removal, and shows alert for Remove password without passkeys", () => {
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
          { id: "c1", name: "Key 1", createdAt: 1735000000 },
          { id: "c2", name: "Key 2", createdAt: 1735000100 },
        ],
      }),
    );
    const ctrlNoWebAuthn = mount();
    scope.$apply(() =>
      ctrlNoWebAuthn.removePasskey(ctrlNoWebAuthn.passkeys[0]),
    );
    expect(ctrlNoWebAuthn.error).toBe("PASSKEYS_NOT_SUPPORTED");

    // Clicking Remove password when no passkey exists shows an alert instead of disabling.
    Passkey.getSecurity.mockReturnValueOnce(
      $q.when({ hasPassword: true, passkeys: [] }),
    );
    const ctrlPwdOnly = mount();
    scope.$apply(() => ctrlPwdOnly.removePassword());
    expect(ctrlPwdOnly.error).toBe("PASSKEY_REQUIRED_TO_REMOVE_PASSWORD");
  });

  it("supports inline passkey rename, Escape cancel, 404 refresh, current-password change, and clears stale error after hybrid fallback", () => {
    const ctrl = mount();

    // Rename + Escape cancel
    ctrl.startRename(ctrl.passkeys[0]);
    expect(ctrl.editingId).toBe("cred-1");
    ctrl.editingName = "Temporary";
    ctrl.handleRenameKeydown({
      key: "Escape",
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    expect(ctrl.editingId).toBeNull();
    expect(ctrl.editingName).toBe("");

    // Successful rename
    ctrl.startRename(ctrl.passkeys[0]);
    ctrl.editingName = "  Work MacBook  ";
    scope.$apply(() => ctrl.saveRename(ctrl.passkeys[0]));
    expect(Passkey.rename).toHaveBeenCalledWith("cred-1", "Work MacBook");
    expect(ctrl.successMessage).toBe("PASSKEY_RENAMED");

    // 404 on rename refreshes security list
    Passkey.rename.mockReturnValueOnce($q.reject({ status: 404 }));
    ctrl.startRename(ctrl.passkeys[0]);
    ctrl.editingName = "Stale";
    scope.$apply(() => ctrl.saveRename(ctrl.passkeys[0]));
    expect(ctrl.error).toBe("PASSKEY_NOT_FOUND");
    expect(Passkey.getSecurity).toHaveBeenCalledTimes(2);

    // Change password with current password method (no WebAuthn step-up needed)
    ctrl.openPasswordModal();
    const pwdModal = dialogCalls[dialogCalls.length - 1].modalCtrl;
    pwdModal.method = "current";
    pwdModal.currentPassword = "old-password";
    pwdModal.newPassword = "new-strong-password";
    scope.$apply(() => pwdModal.submit());
    expect(Passkey.setPassword).toHaveBeenCalledWith({
      newPassword: "new-strong-password",
      currentPassword: "old-password",
    });
    expect(ctrl.successMessage).toBe("PASSWORD_SAVED");

    // Hybrid non-cancel passkey error sets error, opens password modal, and clears stale error once fallback succeeds
    Passkey.stepUpWithPasskey.mockReturnValueOnce(
      $q.reject({ data: { errorMessage: "passkeyVerificationFailed" } }),
    );
    scope.$apply(() => ctrl.addPasskey());
    expect(ctrl.error).toBe("PASSKEY_SIGNIN_FAILED");
    const stepUpModal = dialogCalls[dialogCalls.length - 1].modalCtrl;
    stepUpModal.password = "new-strong-password";
    scope.$apply(() => stepUpModal.submit());
    expect(ctrl.error).toBeNull();
    expect(ctrl.successMessage).toBe("PASSKEY_ADDED");
  });

  it("requires step-up reauth before opening Change email and forces fresh reauth before deleting account", () => {
    const ctrl = mount();

    // Change email runs passkey step-up and passes stepUpToken to requestChangeEmailCtrl
    scope.$apply(() => ctrl.changeEmail());
    expect(Passkey.stepUpWithPasskey).toHaveBeenCalledTimes(1);
    expect(openCalls).toHaveLength(1);
    expect(openCalls[0].controller).toContain("requestChangeEmailCtrl");
    expect(openCalls[0].resolve.stepUpToken()).toBe("stepup-pk-1");
    expect(openCalls[0].resolve.currentEmail()).toBe("user@example.com");

    // Delete account opens danger confirm first, then forces FRESH step-up even with valid cache!
    ctrl.deleteAccount();
    expect(dialogCalls).toHaveLength(1);
    expect(dialogCalls[0].opts.className).toContain(
      "ngdialog-theme-default--danger",
    );
    expect(User.deleteAccount).not.toHaveBeenCalled();

    User.deleteAccount.mockReturnValueOnce(
      $q.when({
        signal: {
          rpId: "localhost",
          userId: "u1",
          allAcceptedCredentialIds: [],
        },
      }),
    );
    scope.$apply(() => dialogCalls[0].deferred.resolve());
    expect(Passkey.stepUpWithPasskey).toHaveBeenCalledTimes(2);
    expect(User.deleteAccount).toHaveBeenCalledWith({
      stepUpToken: "stepup-pk-1",
    });
    expect(Passkey.syncSignals).toHaveBeenCalledTimes(1);
    expect(scope.userCtrl.logout).toHaveBeenCalledTimes(1);
  });

  it("prompts via password step-up modal for Change email and Delete account on password-only accounts", () => {
    Passkey.getSecurity.mockReturnValueOnce(
      $q.when({ hasPassword: true, passkeys: [] }),
    );
    const ctrl = mount();

    // Change email opens Confirm your password modal first
    scope.$apply(() => ctrl.changeEmail());
    expect(dialogCalls).toHaveLength(1);
    expect(openCalls).toHaveLength(0);
    dialogCalls[0].modalCtrl.password = "my-secret-password";
    scope.$apply(() => dialogCalls[0].modalCtrl.submit());
    expect(openCalls).toHaveLength(1);
    expect(openCalls[0].resolve.stepUpToken()).toBe("stepup-pwd-1");

    // Delete account opens danger confirm, then forces fresh Confirm your password modal
    ctrl.deleteAccount();
    expect(dialogCalls).toHaveLength(2);
    scope.$apply(() => dialogCalls[1].deferred.resolve());
    expect(dialogCalls).toHaveLength(3);
    dialogCalls[2].modalCtrl.password = "my-secret-password";
    scope.$apply(() => dialogCalls[2].modalCtrl.submit());
    expect(User.deleteAccount).toHaveBeenCalledWith({
      stepUpToken: "stepup-pwd-1",
    });
    expect(scope.userCtrl.logout).toHaveBeenCalledTimes(1);
  });
});
