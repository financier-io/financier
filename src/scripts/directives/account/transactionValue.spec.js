import {
  createValueGetterSetter,
  validateSplits,
} from "./transactionEditor.js";

describe("transactionValue and split value helpers", () => {
  let $compile;
  let $rootScope;
  let $locale;

  beforeEach(angular.mock.module("financier"));

  beforeEach(inject((_$compile_, _$rootScope_, _$locale_) => {
    $compile = _$compile_;
    $rootScope = _$rootScope_;
    $locale = _$locale_;
  }));

  it("sets value to 0 (not NaN) when clearing an outflow or inflow input to 0 or empty", () => {
    const scope = $rootScope.$new();
    scope.dbCtrl = { currencyDigits: 2 };
    scope.val = createValueGetterSetter(-5000);

    const outflowEl = $compile(
      '<outflow-input ng-model="val.outflow"></outflow-input>',
    )(scope);
    const inflowEl = $compile(
      '<inflow-input ng-model="val.inflow"></inflow-input>',
    )(scope);
    scope.$digest();

    const outflowInput = outflowEl.find("input");
    const inflowInput = inflowEl.find("input");

    expect(outflowInput.val()).toBe("50.00");

    // Typing "0" into outflow should zero out value rather than producing NaN
    outflowInput.val("0").triggerHandler("input");
    scope.$digest();
    expect(scope.val.value).toBe(0);
    expect(Number.isNaN(scope.val.value)).toBe(false);

    // Setting inflow then clearing to "" should also stay 0
    inflowInput.val("25.50").triggerHandler("input");
    scope.$digest();
    expect(scope.val.value).toBe(2550);

    inflowInput.val("").triggerHandler("input");
    scope.$digest();
    expect(scope.val.value).toBe(0);
  });

  it("validates balanced splits even after a split is cleared to 0", () => {
    const split1 = { value: createValueGetterSetter(-3000) };
    const split2 = { value: createValueGetterSetter(-7000) };

    // Simulate clearing split1 to "0" (undefined from transactionValue parser)
    split1.value.outflow = undefined;
    expect(split1.value.value).toBe(0);

    // Remaining amount is applied to split2
    split2.value.outflow = 10000;
    expect(validateSplits(-10000, [split1, split2])).toBe(true);
  });

  it("parses European locale separators dynamically in transactionValue", () => {
    const origGroup = $locale.NUMBER_FORMATS.GROUP_SEP;
    const origDecimal = $locale.NUMBER_FORMATS.DECIMAL_SEP;

    try {
      const scope = $rootScope.$new();
      scope.dbCtrl = { currencyDigits: 2 };
      scope.val = createValueGetterSetter(0);

      const el = $compile(
        '<outflow-input ng-model="val.outflow"></outflow-input>',
      )(scope);
      scope.$digest();

      const input = el.find("input");

      $locale.NUMBER_FORMATS.GROUP_SEP = ".";
      $locale.NUMBER_FORMATS.DECIMAL_SEP = ",";
      input.val("1.234,56").triggerHandler("input");
      scope.$digest();
      expect(scope.val.value).toBe(-123456);

      $locale.NUMBER_FORMATS.GROUP_SEP = "\u00a0";
      $locale.NUMBER_FORMATS.DECIMAL_SEP = ",";
      input.val("2\u00a0345,67").triggerHandler("input");
      scope.$digest();
      expect(scope.val.value).toBe(-234567);
    } finally {
      $locale.NUMBER_FORMATS.GROUP_SEP = origGroup;
      $locale.NUMBER_FORMATS.DECIMAL_SEP = origDecimal;
    }
  });
});
