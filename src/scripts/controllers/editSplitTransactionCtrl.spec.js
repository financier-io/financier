describe("editSplitTransactionCtrl", () => {
  let $controller;
  let $rootScope;

  beforeEach(angular.mock.module("financier"));

  beforeEach(inject((_$controller_, _$rootScope_) => {
    $controller = _$controller_;
    $rootScope = _$rootScope_;
  }));

  function createCtrl(parentValue, splitValues) {
    const scope = $rootScope.$new();
    scope.transactionCtrl = {
      value: { value: parentValue },
      splits: splitValues.map((v) => ({ value: { value: v } })),
    };

    const ctrl = $controller("editSplitTransactionCtrl", { $scope: scope });
    scope.$digest();

    return { scope, ctrl };
  }

  it("fills an empty last split with the remaining outflow", () => {
    const { scope, ctrl } = createCtrl(-10000, [-3000, 0]);

    expect(ctrl.outflow).toBe(7000);
    expect(ctrl.inflow).toBe(0);

    ctrl.fillLastSplit();
    scope.$digest();

    expect(scope.transactionCtrl.splits[1].value.value).toBe(-7000);
    expect(ctrl.outflow).toBe(0);
    expect(ctrl.inflow).toBe(0);
  });

  it("fills an empty last split with the remaining inflow", () => {
    const { scope, ctrl } = createCtrl(10000, [4000, 0]);

    expect(ctrl.inflow).toBe(6000);
    expect(ctrl.outflow).toBe(0);

    ctrl.fillLastSplit();
    scope.$digest();

    expect(scope.transactionCtrl.splits[1].value.value).toBe(6000);
    expect(ctrl.inflow).toBe(0);
    expect(ctrl.outflow).toBe(0);
  });

  it("adjusts a partially filled last split so splits balance to zero", () => {
    const { scope, ctrl } = createCtrl(-10000, [-3000, -5000]);

    expect(ctrl.outflow).toBe(2000);

    ctrl.fillLastSplit();
    scope.$digest();

    expect(scope.transactionCtrl.splits[1].value.value).toBe(-7000);
    expect(ctrl.outflow).toBe(0);
    expect(ctrl.inflow).toBe(0);
  });

  it("handles mixed outflow/inflow splits such as discounts or rebates", () => {
    const { scope, ctrl } = createCtrl(-8000, [-10000, 0]);

    expect(ctrl.inflow).toBe(2000);
    expect(ctrl.outflow).toBe(0);

    ctrl.fillLastSplit();
    scope.$digest();

    expect(scope.transactionCtrl.splits[1].value.value).toBe(2000);
    expect(ctrl.inflow).toBe(0);
    expect(ctrl.outflow).toBe(0);
  });

  it("is a no-op when remaining amount is zero or there are no splits", () => {
    const balanced = createCtrl(-5000, [-2000, -3000]);
    balanced.ctrl.fillLastSplit();
    balanced.scope.$digest();
    expect(balanced.scope.transactionCtrl.splits[1].value.value).toBe(-3000);

    const empty = createCtrl(-5000, []);
    expect(() => empty.ctrl.fillLastSplit()).not.toThrow();
  });
});
