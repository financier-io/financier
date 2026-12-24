import template from "../../views/accountSettings.html?raw";

describe("accountSettingsCtrl", () => {
  let $controller;
  let $compile;
  let $rootScope;
  let $q;
  let $translate;
  let scope;
  let element;
  let User;
  let Passkey;
  let ngDialog;
  let $state;
  let dialogCalls;
  let openCalls;

  beforeEach(angular.mock.module("financier"));
  beforeEach(inject((
    _$controller_,
    _$compile_,
    _$rootScope_,
    _$q_,
    _$translate_,
  ) => {
    $controller = _$controller_;
    $compile = _$compile_;
    $rootScope = _$rootScope_;
    $q = _$q_;
    $translate = _$translate_;
    dialogCalls = [];
    openCalls = [];

    User = {
      requestChangeEmail: vi.fn(() => $q.when()),
      deleteAccount: vi.fn(() => $q.when({ ok: true })),
    };

    $state = {
      go: vi.fn(() => $q.when()),
    };

    ngDialog = {
      open: vi.fn((opts) => {
        const deferred = $q.defer();
        openCalls.push({ opts, deferred });
        return { closePromise: deferred.promise };
      }),
      openConfirm: vi.fn((opts) => {
        const deferred = $q.defer();
        const dialogScope = opts.scope || $rootScope.$new();
        dialogScope.confirm = (val) => deferred.resolve(val);
        dialogScope.closeThisDialog = (reason) => deferred.reject(reason);

        let modalCtrl = null;
        if (opts.controller) {
          const deps = Array.isArray(opts.controller)
            ? opts.controller.slice(0, -1)
            : [];
          const ctrlFn = Array.isArray(opts.controller)
            ? opts.controller[opts.controller.length - 1]
            : opts.controller;
          const resolvedDeps = deps.map((d) => {
            if (d === "$scope") return dialogScope;
            if (d === "$translate") return $translate;
            return undefined;
          });
          modalCtrl = new ctrlFn(...resolvedDeps);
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
      $state,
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

  it("handles Remove password, last-passkey lockout alert, and Add password inside unified native modals", () => {
    const ctrl = mount();
    expect(ctrl.hasPassword).toBe(true);

    // Remove password opens ONE native danger modal that performs passkey reauth before closing.
    ctrl.removePassword();
    expect(dialogCalls).toHaveLength(1);
    expect(dialogCalls[0].opts.className).toContain(
      "ngdialog-theme-default--danger",
    );
    expect(Passkey.removePassword).not.toHaveBeenCalled();

    scope.$apply(() => dialogCalls[0].modalCtrl.submit());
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

  it("runs a clear two-step Add passkey modal for password-only accounts (confirm password -> create passkey)", () => {
    Passkey.getSecurity.mockReturnValueOnce(
      $q.when({ hasPassword: true, passkeys: [] }),
    );
    const ctrl = mount();

    ctrl.addPasskey();
    expect(dialogCalls).toHaveLength(1);
    const addModal = dialogCalls[0].modalCtrl;
    expect(addModal.method).toBe("current");
    expect(addModal.stepUpToken).toBeNull();
    expect(Passkey.register).not.toHaveBeenCalled();

    // Step 1: confirm current password -> advances to Step 2 and wipes plaintext password.
    addModal.currentPassword = "my-current-password";
    scope.$apply(() => addModal.verifyIdentity());
    expect(Passkey.stepUpWithPassword).toHaveBeenCalledWith(
      "my-current-password",
    );
    expect(addModal.stepUpToken).toBe("stepup-pwd-1");
    expect(addModal.currentPassword).toBe("");
    expect(Passkey.register).not.toHaveBeenCalled();

    // Step 2: if user cancels browser prompt, stays on Step 2 with stepUpToken intact.
    Passkey.register.mockReturnValueOnce(
      $q.reject(
        Object.assign(new Error("user canceled"), { name: "NotAllowedError" }),
      ),
    );
    scope.$apply(() => addModal.createPasskey());
    expect(addModal.stepUpToken).toBe("stepup-pwd-1");
    expect(addModal.error).toBeNull();

    // Clicking Create passkey again completes registration and updates /account.
    scope.$apply(() => addModal.createPasskey());
    expect(Passkey.register).toHaveBeenLastCalledWith({
      stepUpToken: "stepup-pwd-1",
    });
    expect(ctrl.successMessage).toBeNull();
    expect(ctrl.passkeys).toHaveLength(2);
  });

  it("lets hybrid accounts verify existing passkey in Step 1 of Add passkey and falls back to Step 1 if step-up expires", () => {
    const ctrl = mount();

    ctrl.addPasskey();
    expect(dialogCalls).toHaveLength(1);
    const addModal = dialogCalls[0].modalCtrl;
    expect(addModal.method).toBe("passkey");

    // Step 1: verify with existing passkey.
    scope.$apply(() => addModal.verifyIdentity());
    expect(Passkey.stepUpWithPasskey).toHaveBeenCalledTimes(1);
    expect(addModal.stepUpToken).toBe("stepup-pk-1");

    // Step 2: if server says stepUpRequired, drops cleanly back to Step 1 with STEP_UP_EXPIRED.
    Passkey.register.mockReturnValueOnce(
      $q.reject({ status: 401, data: { errorMessage: "stepUpRequired" } }),
    );
    scope.$apply(() => addModal.createPasskey());
    expect(addModal.stepUpToken).toBeNull();
    expect(addModal.error).toBe("STEP_UP_EXPIRED");

    // Step 1 malformed response without stepUpToken surfaces error without advancing.
    Passkey.stepUpWithPasskey.mockReturnValueOnce($q.when({}));
    scope.$apply(() => addModal.verifyIdentity());
    expect(addModal.stepUpToken).toBeNull();
    expect(addModal.error).toBe("PASSKEY_ADD_ERROR");

    // Re-verify, hit already-registered on Step 2 -> stays on Step 2 with stepUpToken intact.
    scope.$apply(() => addModal.verifyIdentity());
    expect(addModal.stepUpToken).toBe("stepup-pk-1");
    Passkey.register.mockReturnValueOnce(
      $q.reject(
        Object.assign(new Error("already registered"), {
          name: "InvalidStateError",
        }),
      ),
    );
    scope.$apply(() => addModal.createPasskey());
    expect(addModal.stepUpToken).toBe("stepup-pk-1");
    expect(addModal.error).toBe("PASSKEY_ALREADY_REGISTERED");

    // Client-side TTL expiry drops cleanly back to Step 1 without calling Passkey.register.
    const nowSpy = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.now() + 10 * 60 * 1000);
    const prevRegisterCalls = Passkey.register.mock.calls.length;
    scope.$apply(() => addModal.createPasskey());
    nowSpy.mockRestore();
    expect(Passkey.register.mock.calls.length).toBe(prevRegisterCalls);
    expect(addModal.stepUpToken).toBeNull();
    expect(addModal.error).toBe("STEP_UP_EXPIRED");

    // Re-verify and add passkey succeeds without redundant banner.
    scope.$apply(() => addModal.verifyIdentity());
    expect(addModal.stepUpToken).toBe("stepup-pk-1");
    scope.$apply(() => addModal.createPasskey());
    expect(ctrl.successMessage).toBeNull();
    expect(ctrl.passkeys).toHaveLength(2);
  });

  it("lets hybrid accounts verify Remove passkey with either passkey or current password inside the same danger modal", () => {
    const ctrl = mount();

    ctrl.removePasskey(ctrl.passkeys[0]);
    expect(dialogCalls).toHaveLength(1);
    expect(dialogCalls[0].opts.className).toContain(
      "ngdialog-theme-default--danger",
    );
    const dangerModal = dialogCalls[0].modalCtrl;
    expect(dangerModal.method).toBe("passkey");

    // Switch to current password inside the SAME modal (zero second modal!).
    dangerModal.method = "current";
    dangerModal.currentPassword = "my-current-password";
    scope.$apply(() => dangerModal.submit());
    expect(Passkey.stepUpWithPassword).toHaveBeenCalledWith(
      "my-current-password",
    );
    expect(Passkey.remove).toHaveBeenCalledWith("cred-1", {
      stepUpToken: "stepup-pwd-1",
    });
    expect(ctrl.passkeys).toHaveLength(0);
    expect(ctrl.successMessage).toBeNull();
  });

  it("renames passkeys in a native modal (handling 404 refresh) and opens Change email with unified reauth context", () => {
    const ctrl = mount();

    ctrl.openRenameModal(ctrl.passkeys[0]);
    expect(dialogCalls).toHaveLength(1);
    const renameModal = dialogCalls[0].modalCtrl;
    expect(renameModal.name).toBe("MacBook");
    renameModal.name = "  Work MacBook  ";
    scope.$apply(() => renameModal.submit());
    expect(Passkey.rename).toHaveBeenCalledWith("cred-1", "Work MacBook");
    expect(ctrl.passkeys[0].name).toBe("Work MacBook");
    expect(ctrl.successMessage).toBeNull();

    // 404 on rename closes modal and refreshes security list.
    Passkey.rename.mockImplementationOnce(() => $q.reject({ status: 404 }));
    ctrl.openRenameModal(ctrl.passkeys[0]);
    const staleModal = dialogCalls[1].modalCtrl;
    staleModal.name = "Stale";
    scope.$apply(() => staleModal.submit());
    expect(ctrl.error).toBe("PASSKEY_NOT_FOUND");
    expect(Passkey.getSecurity).toHaveBeenCalledTimes(2);

    // Change email opens directly into its single modal with hasPassword / canUsePasskey context.
    ctrl.changeEmail();
    expect(openCalls).toHaveLength(1);
    expect(openCalls[0].opts.controller).toContain("requestChangeEmailCtrl");
    expect(openCalls[0].opts.resolve.currentEmail()).toBe("user@example.com");
    expect(openCalls[0].opts.resolve.hasPassword()).toBe(true);
    expect(openCalls[0].opts.resolve.canUsePasskey()).toBe(true);
    // Rapid second click while modal is still open does not stack another dialog.
    ctrl.changeEmail();
    expect(openCalls).toHaveLength(1);
    scope.$apply(() => openCalls[0].deferred.resolve());
  });

  it("keeps Delete account modal open until reauth and deletion complete, and supports both passkey and password-only accounts", () => {
    const ctrl = mount();
    const deleteDeferred = $q.defer();
    User.deleteAccount.mockReturnValueOnce(deleteDeferred.promise);

    ctrl.deleteAccount();
    expect(dialogCalls).toHaveLength(1);
    const deleteModal = dialogCalls[0].modalCtrl;
    const confirmSpy = vi.spyOn(dialogCalls[0].dialogScope, "confirm");
    deleteModal.confirmText = "delete my account";

    scope.$apply(() => deleteModal.submit());
    expect(Passkey.stepUpWithPasskey).toHaveBeenCalledTimes(1);
    expect(User.deleteAccount).toHaveBeenCalledWith({
      stepUpToken: "stepup-pk-1",
    });
    // Modal MUST stay open (not confirmed yet) while deleteAccount is still in flight!
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(deleteModal.loading).toBe(true);

    scope.$apply(() =>
      deleteDeferred.resolve({
        signal: {
          rpId: "localhost",
          userId: "u1",
          allAcceptedCredentialIds: [],
        },
      }),
    );
    expect(Passkey.syncSignals).toHaveBeenCalledTimes(1);
    expect(scope.userCtrl.logout).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledTimes(1);

    // Password-only account verifies current password inside Delete account modal.
    Passkey.getSecurity.mockReturnValueOnce(
      $q.when({ hasPassword: true, passkeys: [] }),
    );
    const ctrlPwdOnly = mount();
    ctrlPwdOnly.deleteAccount();
    const pwdDeleteModal = dialogCalls[dialogCalls.length - 1].modalCtrl;
    expect(pwdDeleteModal.method).toBe("current");
    pwdDeleteModal.confirmText = "delete my account";
    pwdDeleteModal.currentPassword = "my-secret-password";
    scope.$apply(() => pwdDeleteModal.submit());
    expect(Passkey.stepUpWithPassword).toHaveBeenCalledWith(
      "my-secret-password",
    );
    expect(User.deleteAccount).toHaveBeenLastCalledWith({
      stepUpToken: "stepup-pwd-1",
    });
  });

  it("guards non-WebAuthn passwordless actions and shows alert for Remove password without passkeys", () => {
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

    Passkey.getSecurity.mockReturnValueOnce(
      $q.when({ hasPassword: true, passkeys: [] }),
    );
    const ctrlPwdOnly = mount();
    scope.$apply(() => ctrlPwdOnly.removePassword());
    expect(ctrlPwdOnly.error).toBe("PASSKEY_REQUIRED_TO_REMOVE_PASSWORD");
  });

  it("blocks Escape/backdrop/close-button dismissal while loading, isolates logout failure after delete, and handles removePasskey 404 only after step-up", () => {
    const ctrl = mount();

    // 1. Delete account when userCtrl.logout() rejects after server delete succeeds:
    //    must still clear session, redirect to user.budget, and close modal cleanly without INTERNAL_ERROR.
    scope.userCtrl.logout.mockReturnValueOnce($q.reject({ status: 401 }));
    ctrl.deleteAccount();
    const deleteEntry = dialogCalls[0];
    const fakeDialogEl = {
      data: (key) =>
        key === "$ngDialogControllerController"
          ? deleteEntry.modalCtrl
          : undefined,
    };
    const confirmSpy = vi.spyOn(deleteEntry.dialogScope, "confirm");

    // Verify preCloseCallback blocks user-dismiss values only while loading === true.
    deleteEntry.modalCtrl.loading = true;
    expect(
      deleteEntry.opts.preCloseCallback.call(fakeDialogEl, "$escape"),
    ).toBe(false);
    expect(
      deleteEntry.opts.preCloseCallback.call(fakeDialogEl, "$document"),
    ).toBe(false);
    expect(
      deleteEntry.opts.preCloseCallback.call(fakeDialogEl, "$closeButton"),
    ).toBe(false);
    // Navigation close (undefined) must stay allowed even while loading.
    expect(
      deleteEntry.opts.preCloseCallback.call(fakeDialogEl, undefined),
    ).toBe(true);
    deleteEntry.modalCtrl.loading = false;
    expect(
      deleteEntry.opts.preCloseCallback.call(fakeDialogEl, "$escape"),
    ).toBe(true);

    deleteEntry.modalCtrl.confirmText = "delete my account";
    scope.$apply(() => deleteEntry.modalCtrl.submit());
    expect(deleteEntry.modalCtrl.error).toBeNull();
    expect(scope.userCtrl.email).toBeNull();
    expect(scope.userCtrl.isFree).toBe(true);
    expect($state.go).toHaveBeenCalledWith("user.budget");
    expect(confirmSpy).toHaveBeenCalledTimes(1);

    // 2. Step-up 404 on removePasskey must NOT be misclassified as PASSKEY_NOT_FOUND,
    //    while Passkey.remove 404 closes the modal and refreshes the passkey list.
    const ctrl2 = mount();
    ctrl2.removePasskey(ctrl2.passkeys[0]);
    const removeEntry = dialogCalls[dialogCalls.length - 1];
    Passkey.stepUpWithPasskey.mockReturnValueOnce($q.reject({ status: 404 }));
    scope.$apply(() => removeEntry.modalCtrl.submit());
    expect(removeEntry.modalCtrl.error).toBe("INTERNAL_ERROR");

    Passkey.remove.mockReturnValueOnce($q.reject({ status: 404 }));
    scope.$apply(() => removeEntry.modalCtrl.submit());
    expect(ctrl2.error).toBe("PASSKEY_NOT_FOUND");
  });
});
