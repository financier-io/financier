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
    );
    scope.$apply(() => pending[1].resolve({}));
    expect(controller.success).toBe(true);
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

  it("signs up directly with a passkey using only an email and marks email dirty if clicked empty", () => {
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

    // Passkey signup option appears before the password field and clearly states no password is needed.
    const passkeyBtn = pkEl[0].querySelector(".signin__passkey-button");
    const passwordInput = pkEl[0].querySelector('input[name="password"]');
    expect(
      passkeyBtn.compareDocumentPosition(passwordInput) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(pkEl[0].querySelector(".signup__passkey-hint")).not.toBeNull();

    // Clicking "Sign up with a passkey" with no email shows email validation instead of failing silently.
    pkCtrl.signupWithPasskey();
    expect(PasskeyMock.signUp).not.toHaveBeenCalled();
    expect(pkCtrl.form.email.$dirty).toBe(true);

    // Passkey signup error renders inside the passkey section (even if password field changed mid-flight).
    const failDefer = $q.defer();
    PasskeyMock.signUp.mockReturnValueOnce(failDefer.promise);
    pkCtrl.email = "passkey@example.com";
    pkScope.$digest();
    pkCtrl.signupWithPasskey();
    pkCtrl.password = "autofilled-while-prompt-open";
    pkScope.$digest();
    pkScope.$apply(() => failDefer.reject({ status: 500 }));
    expect(pkCtrl.serverError).toBe("PASSKEY_SETUP_ERROR");
    expect(pkCtrl.serverErrorSource).toBe("passkey");
    expect(
      pkEl[0].querySelector('.signup__passkey-section [role="alert"]'),
    ).not.toBeNull();
    expect(
      pkEl[0].querySelector('.signup__footer-row [role="alert"]'),
    ).toBeNull();

    // Filling only email (no password) creates passkey immediately right on /signup.
    pkCtrl.email = "passkey@example.com";
    pkScope.$digest();
    pkCtrl.signupWithPasskey();
    expect(PasskeyMock.signUp).toHaveBeenCalledWith("passkey@example.com");
    pkScope.$apply(() => signUpDefer.resolve({}));
    expect(pkCtrl.success).toBe(true);

    pkScope.$destroy();
    expect(PasskeyMock.cancelPending).toHaveBeenCalled();
    pkEl.remove();
  });
});
