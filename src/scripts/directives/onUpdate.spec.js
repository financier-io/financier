describe("onUpdate directive", () => {
  let $compile;
  let $rootScope;
  let $locale;

  beforeEach(angular.mock.module("financier"));

  beforeEach(inject((_$compile_, _$rootScope_, _$locale_) => {
    $compile = _$compile_;
    $rootScope = _$rootScope_;
    $locale = _$locale_;
  }));

  function setup({ viewModel = 0, required = false, currencyDigits = 2 } = {}) {
    const scope = $rootScope.$new();
    scope.dbCtrl = { currencyDigits };
    scope.model = viewModel;
    scope.updated = vi.fn();
    scope.validated = vi.fn();

    const el = $compile(
      `<input view-model="model" on-update="updated(model)" on-validate="validated(isValid)"${
        required ? " required" : ""
      } />`,
    )(scope);
    scope.$digest();

    return { scope, el };
  }

  it("evaluates arithmetic expressions and converts to integer minor units", () => {
    const { el, scope } = setup();

    el.val("1,000.50 + 25.25 * 2");
    el.triggerHandler("blur");

    expect(scope.updated).toHaveBeenCalledWith(105100);
    expect(el.val()).toBe("1,051.00");
  });

  it("handles invalid input and division by zero safely", () => {
    const { el, scope } = setup({ required: false });

    el.val("1 / 0");
    el.triggerHandler("blur");
    expect(scope.updated).toHaveBeenCalledWith(0);

    el.val("not a math expr");
    el.triggerHandler("blur");
    expect(scope.updated).toHaveBeenLastCalledWith(0);
  });

  it("reports null and invalid state when required input is invalid", () => {
    const { el, scope } = setup({ required: true });

    el.val("invalid");
    el.triggerHandler("input");
    expect(scope.validated).toHaveBeenLastCalledWith(false);

    el.triggerHandler("blur");
    expect(scope.updated).toHaveBeenCalledWith(null);
  });

  it("handles European locales dynamically after locale formats change", () => {
    const origGroup = $locale.NUMBER_FORMATS.GROUP_SEP;
    const origDecimal = $locale.NUMBER_FORMATS.DECIMAL_SEP;

    try {
      const { el, scope } = setup();

      // German/Spanish/Catalan style: "." group separator, "," decimal separator
      $locale.NUMBER_FORMATS.GROUP_SEP = ".";
      $locale.NUMBER_FORMATS.DECIMAL_SEP = ",";
      el.val("1.000,50 + 25,25 * 2");
      el.triggerHandler("blur");
      expect(scope.updated).toHaveBeenLastCalledWith(105100);
      expect(el.val()).toBe("1.051,00");

      // French/Swedish/Russian/Norwegian style: NBSP group separator, "," decimal separator
      $locale.NUMBER_FORMATS.GROUP_SEP = "\u00a0";
      $locale.NUMBER_FORMATS.DECIMAL_SEP = ",";
      el.val("1\u00a0000,50 + 25,25");
      el.triggerHandler("blur");
      expect(scope.updated).toHaveBeenLastCalledWith(102575);
      expect(el.val()).toBe("1\u00a0025,75");
    } finally {
      $locale.NUMBER_FORMATS.GROUP_SEP = origGroup;
      $locale.NUMBER_FORMATS.DECIMAL_SEP = origDecimal;
    }
  });
});
