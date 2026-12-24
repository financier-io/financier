import template from "../../views/signup.html?raw";

describe("signup form failure recovery", () => {
  let $controller;
  let $compile;
  let $rootScope;
  let $q;
  let scope;
  let element;
  let controller;
  let User;
  let pending;

  beforeEach(angular.mock.module("financier"));
  beforeEach(inject((_$controller_, _$compile_, _$rootScope_, _$q_) => {
    $controller = _$controller_;
    $compile = _$compile_;
    $rootScope = _$rootScope_;
    $q = _$q_;
    pending = [];
    User = {
      create: vi.fn(() => {
        const request = $q.defer();
        pending.push(request);
        return request.promise;
      }),
    };
    scope = $rootScope.$new();
    controller = $controller("signupCtrl", { $scope: scope, User });
    scope.signupCtrl = controller;
    element = $compile(`<div>${template}</div>`)(scope);
    document.body.appendChild(element[0]);
    controller.email = "owner@example.com";
    controller.password = "owner-password";
    scope.$digest();
  }));

  afterEach(() => {
    scope.$destroy();
    element.remove();
  });

  function submit() {
    angular.element(element[0].querySelector("form")).triggerHandler("submit");
    scope.$digest();
  }

  it.each([
    [new Error("Signup verification timed out"), "INTERNAL_ERROR"],
    [new Error("Signup verification failed"), "INTERNAL_ERROR"],
    [{ status: 429 }, "TOO_MANY_ACCOUNT_REQUESTS"],
  ])("allows an unchanged-credentials retry after %j", (failure, message) => {
    submit();
    scope.$apply(() => pending[0].reject(failure));
    expect(controller.loading).toBe(false);
    expect(controller.serverError).toBe(message);
    expect(controller.form.$valid).toBe(true);
    expect(
      element[0].querySelector("form button.signup__button").disabled,
    ).toBe(false);

    submit();
    expect(User.create).toHaveBeenCalledTimes(2);
    expect(User.create).toHaveBeenLastCalledWith(
      "owner@example.com",
      "owner-password",
      { timeout: expect.any(Object) },
    );
    scope.$apply(() => pending[1].resolve({}));
    expect(controller.success).toBe(true);
    expect(controller.password).toBe("");
    // Post-success form is locked, inert, and does not flash FIELD_REQUIRED when password clears.
    expect(element[0].querySelector(".message")).toBeNull();
    expect(element[0].querySelector('input[name="email"]').disabled).toBe(true);
    expect(
      element[0].querySelector("form button.signup__button").disabled,
    ).toBe(true);
    expect(element[0].querySelector("form").getAttribute("aria-hidden")).toBe(
      "true",
    );
    expect(element[0].querySelector("form").hasAttribute("inert")).toBe(true);
    submit();
    expect(User.create).toHaveBeenCalledTimes(2);
  });

  it("cancels an in-flight password signup timeout promise when destroyed", () => {
    submit();
    const timeoutPromise = User.create.mock.calls[0][2].timeout;
    let canceled = false;
    timeoutPromise.then(() => {
      canceled = true;
    });
    scope.$destroy();
    $rootScope.$digest();
    expect(canceled).toBe(true);
    expect(controller.password).toBe("");
  });

  it("still requires an email change after a duplicate-address response", () => {
    submit();
    scope.$apply(() =>
      pending[0].reject({ data: { errorMessage: "existingEmail" } }),
    );
    expect(controller.form.email.$error.duplicate).toBe(true);
    expect(
      element[0].querySelector("form button.signup__button").disabled,
    ).toBe(true);
    controller.email = "different@example.com";
    scope.$digest();
    expect(controller.form.$valid).toBe(true);
    expect(
      element[0].querySelector("form button.signup__button").disabled,
    ).toBe(false);
  });

  it("switches cleanly between Password and Passkey tabs and signs up passwordlessly with one CTA", () => {
    const pkScope = $rootScope.$new();
    const signUpDefer = $q.defer();
    const PasskeyMock = {
      isSupported: vi.fn(() => true),
      signUp: vi.fn(() => signUpDefer.promise),
      cancelPending: vi.fn(),
      isUserCanceledError: vi.fn(() => false),
      isAlreadyRegisteredError: vi.fn(() => false),
      isUnsupportedAuthenticatorError: vi.fn(() => false),
    };
    const pkCtrl = $controller("signupCtrl", {
      $scope: pkScope,
      User,
      Passkey: PasskeyMock,
    });
    pkScope.signupCtrl = pkCtrl;
    const pkEl = $compile(`<div>${template}</div>`)(pkScope);
    pkScope.$digest();

    // Defaults to Password tab so password managers autofill immediately.
    const tabs = pkEl[0].querySelectorAll(".signup__method-tab");
    expect(tabs).toHaveLength(2);
    expect(tabs[0].getAttribute("aria-pressed")).toBe("true");
    expect(tabs[1].getAttribute("aria-pressed")).toBe("false");
    expect(pkCtrl.method).toBe("password");
    expect(pkEl[0].querySelector('input[name="password"]')).not.toBeNull();
    expect(pkEl[0].querySelector(".signup__passkey-note")).toBeNull();

    // Clicking Passkey tab hides password input, clears any typed password, keeps pristine email untouched, and updates ARIA.
    pkCtrl.password = "typed-before-switch";
    pkCtrl.form.email.$setTouched();
    angular.element(tabs[1]).triggerHandler("click");
    pkScope.$digest();
    expect(pkCtrl.method).toBe("passkey");
    expect(tabs[0].getAttribute("aria-pressed")).toBe("false");
    expect(tabs[1].getAttribute("aria-pressed")).toBe("true");
    expect(pkCtrl.password).toBe("");
    expect(pkCtrl.form.email.$touched).toBe(false);
    expect(pkEl[0].querySelector('input[name="password"]')).toBeNull();
    expect(pkEl[0].querySelector(".signup__passkey-note")).not.toBeNull();

    // Submitting with empty email marks email dirty instead of calling Passkey.signUp.
    pkScope.$apply(() => pkCtrl.submit());
    expect(PasskeyMock.signUp).not.toHaveBeenCalled();
    expect(pkCtrl.form.email.$dirty).toBe(true);

    // Filling only email makes the form valid (no password required) and submits passkey signup.
    pkCtrl.email = "passkey@example.com";
    pkScope.$digest();
    expect(pkCtrl.form.$valid).toBe(true);
    expect(pkEl[0].querySelector("button.signup__button").disabled).toBe(false);

    const failDefer = $q.defer();
    PasskeyMock.signUp.mockReturnValueOnce(failDefer.promise);
    pkScope.$apply(() => pkCtrl.submit());
    // While loading, method tabs are disabled and setMethod is a no-op.
    expect(tabs[0].disabled).toBe(true);
    expect(tabs[1].disabled).toBe(true);
    pkScope.$apply(() => pkCtrl.setMethod("password"));
    expect(pkCtrl.method).toBe("passkey");
    pkScope.$apply(() => failDefer.reject({ status: 500 }));
    expect(pkCtrl.serverError).toBe("PASSKEY_SETUP_ERROR");
    expect(pkEl[0].querySelector('[role="alert"]')).not.toBeNull();

    // Switching back to Password clears serverError and requires password again without premature FIELD_REQUIRED.
    angular.element(tabs[0]).triggerHandler("click");
    pkScope.$digest();
    expect(pkCtrl.method).toBe("password");
    expect(pkCtrl.serverError).toBeNull();
    expect(pkEl[0].querySelector('input[name="password"]')).not.toBeNull();
    expect(pkEl[0].querySelector(".message")).toBeNull();
    expect(pkEl[0].querySelector("button.signup__button").disabled).toBe(true);
    // Submitting with missing password marks password dirty & touched.
    pkScope.$apply(() => pkCtrl.submit());
    expect(pkCtrl.form.password.$dirty).toBe(true);
    expect(pkCtrl.form.password.$touched).toBe(true);

    // Duplicate email error persists across tab switches until email changes.
    const dupDefer = $q.defer();
    PasskeyMock.signUp.mockReturnValueOnce(dupDefer.promise);
    angular.element(tabs[1]).triggerHandler("click");
    pkScope.$digest();
    pkScope.$apply(() => pkCtrl.submit());
    pkScope.$apply(() =>
      dupDefer.reject({ data: { errorMessage: "existingEmail" } }),
    );
    expect(pkCtrl.form.email.$error.duplicate).toBe(true);
    angular.element(tabs[0]).triggerHandler("click");
    pkScope.$digest();
    expect(pkCtrl.form.email.$error.duplicate).toBe(true);
    angular.element(tabs[1]).triggerHandler("click");
    pkCtrl.email = "fresh-passkey@example.com";
    pkScope.$digest();
    expect(pkCtrl.form.email.$error.duplicate).toBeUndefined();

    // Retrying succeeds.
    pkScope.$apply(() => pkCtrl.submit());
    expect(PasskeyMock.signUp).toHaveBeenCalledWith(
      "fresh-passkey@example.com",
    );
    pkScope.$apply(() => signUpDefer.resolve({}));
    expect(pkCtrl.success).toBe(true);

    pkScope.$destroy();
    expect(PasskeyMock.cancelPending).toHaveBeenCalled();
    pkEl.remove();

    // Non-passkey browser hides switcher tabs and ignores setMethod("passkey").
    const noPkScope = $rootScope.$new();
    const NoPasskeyMock = {
      ...PasskeyMock,
      isSupported: vi.fn(() => false),
    };
    const noPkCtrl = $controller("signupCtrl", {
      $scope: noPkScope,
      User,
      Passkey: NoPasskeyMock,
    });
    noPkScope.signupCtrl = noPkCtrl;
    const noPkEl = $compile(`<div>${template}</div>`)(noPkScope);
    noPkScope.$digest();
    expect(noPkEl[0].querySelector(".signup__method-tabs")).toBeNull();
    noPkCtrl.setMethod("passkey");
    expect(noPkCtrl.method).toBe("password");
    noPkScope.$destroy();
    noPkEl.remove();
  });
});
