describe("requestChangeEmailCtrl", () => {
  let $controller;
  let $rootScope;
  let $q;
  let scope;
  let User;
  let onStepUpExpired;

  beforeEach(angular.mock.module("financier"));
  beforeEach(inject((_$controller_, _$rootScope_, _$q_) => {
    $controller = _$controller_;
    $rootScope = _$rootScope_;
    $q = _$q_;

    scope = $rootScope.$new();
    scope.closeThisDialog = vi.fn();
    onStepUpExpired = vi.fn();
    User = {
      requestChangeEmail: vi.fn(() => $q.when()),
    };
  }));

  afterEach(() => {
    scope?.$destroy();
  });

  function createCtrl() {
    return $controller("requestChangeEmailCtrl", {
      $scope: scope,
      User,
      currentEmail: "old@example.com",
      stepUpToken: "step-up-token-1",
      onStepUpExpired,
    });
  }

  it("closes modal and invokes onStepUpExpired on stepUpRequired instead of trapping user in a dead submit loop", () => {
    User.requestChangeEmail.mockImplementationOnce(() =>
      $q.reject({ status: 401, data: { errorMessage: "stepUpRequired" } }),
    );
    const ctrl = createCtrl();

    scope.$apply(() => ctrl.submit("new@example.com"));
    expect(User.requestChangeEmail).toHaveBeenCalledWith("new@example.com", {
      stepUpToken: "step-up-token-1",
    });
    expect(onStepUpExpired).toHaveBeenCalledTimes(1);
    expect(scope.closeThisDialog).toHaveBeenCalledTimes(1);
  });

  it("maps 429 rate limits and unknown 500 errorMessage values to visible error keys", () => {
    const ctrl = createCtrl();

    User.requestChangeEmail.mockImplementationOnce(() =>
      $q.reject({ status: 429, data: { errorMessage: "emailRateLimited" } }),
    );
    scope.$apply(() => ctrl.submit("new@example.com"));
    expect(ctrl.error).toBe("rateLimited");
    expect(ctrl.formDisabled).toBe(false);

    User.requestChangeEmail.mockImplementationOnce(() =>
      $q.reject({
        status: 500,
        data: { errorMessage: "Internal server error" },
      }),
    );
    scope.$apply(() => ctrl.submit("new@example.com"));
    expect(ctrl.error).toBe("GENERAL");

    User.requestChangeEmail.mockImplementationOnce(() =>
      $q.reject({ status: 422, data: { errorMessage: "existingEmail" } }),
    );
    scope.$apply(() => ctrl.submit("taken@example.com"));
    expect(ctrl.error).toBe("existingEmail");
  });
});
