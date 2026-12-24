describe("reauthFields directive", () => {
  let $compile;
  let $rootScope;
  let scope;
  let element;

  beforeEach(angular.mock.module("financier"));
  beforeEach(inject((_$compile_, _$rootScope_) => {
    $compile = _$compile_;
    $rootScope = _$rootScope_;
  }));

  afterEach(() => {
    scope?.$destroy();
    element?.remove();
  });

  function mount(ctrlState) {
    scope?.$destroy();
    element?.remove();
    scope = $rootScope.$new();
    scope.ctrl = {
      hasPassword: true,
      canUsePasskey: true,
      requirePasskey: false,
      method: "passkey",
      currentPassword: "",
      loading: false,
      onMethodChange: vi.fn(),
      ...ctrlState,
    };
    element = $compile(`
      <form name="ctrl.form">
        <reauth-fields
          has-password="ctrl.hasPassword"
          can-use-passkey="ctrl.canUsePasskey"
          require-passkey="ctrl.requirePasskey"
          method="ctrl.method"
          current-password="ctrl.currentPassword"
          disabled="ctrl.loading"
          form="ctrl.form"
          on-method-change="ctrl.onMethodChange()"
        ></reauth-fields>
      </form>
    `)(scope);
    scope.$digest();
    return element[0];
  }

  it("renders password-only field and toggles parent form validity", () => {
    const el = mount({
      hasPassword: true,
      canUsePasskey: false,
      method: "current",
    });

    expect(el.querySelector('[role="radiogroup"]')).toBeNull();
    expect(el.querySelector(".reauth-fields__hint")).toBeNull();
    const input = el.querySelector('input[name="currentPassword"]');
    expect(input).not.toBeNull();
    expect(scope.ctrl.form.$invalid).toBe(true);

    scope.$apply(() => {
      scope.ctrl.currentPassword = "my-secret";
    });
    expect(scope.ctrl.form.$invalid).toBe(false);
  });

  it("renders passkey-only hint without password input for passwordless or requirePasskey modals", () => {
    const elPasswordless = mount({
      hasPassword: false,
      canUsePasskey: true,
      method: "passkey",
    });
    expect(elPasswordless.querySelector('[role="radiogroup"]')).toBeNull();
    expect(
      elPasswordless.querySelector('input[name="currentPassword"]'),
    ).toBeNull();
    expect(elPasswordless.querySelector(".reauth-fields__hint")).not.toBeNull();
    expect(scope.ctrl.form.$invalid).toBe(false);

    const elRequirePasskey = mount({
      hasPassword: true,
      canUsePasskey: true,
      requirePasskey: true,
      method: "passkey",
    });
    expect(elRequirePasskey.querySelector('[role="radiogroup"]')).toBeNull();
    expect(
      elRequirePasskey.querySelector('input[name="currentPassword"]'),
    ).toBeNull();
    expect(
      elRequirePasskey.querySelector(".reauth-fields__hint"),
    ).not.toBeNull();
    expect(scope.ctrl.form.$invalid).toBe(false);
  });

  it("toggles hybrid passkey/password cleanly, resets password and errors, and avoids premature FIELD_REQUIRED", () => {
    const el = mount({
      hasPassword: true,
      canUsePasskey: true,
      method: "passkey",
    });

    expect(el.querySelector('[role="radiogroup"]')).not.toBeNull();
    expect(el.textContent).toContain("Verify with a passkey");
    expect(el.textContent).toContain(
      "You'll be asked to confirm with your passkey.",
    );
    expect(scope.ctrl.form.$invalid).toBe(false);

    // Simulate a prior passkey submit marking the form $submitted.
    scope.$apply(() => {
      scope.ctrl.form.$setSubmitted();
    });

    // Switch to current password via radio click.
    const currentRadio = el.querySelector(
      'input[name="reauthMethod"][value="current"]',
    );
    angular.element(currentRadio).triggerHandler("click");
    currentRadio.checked = true;
    angular.element(currentRadio).triggerHandler("change");
    scope.$digest();

    expect(scope.ctrl.method).toBe("current");
    expect(scope.ctrl.onMethodChange).toHaveBeenCalledTimes(1);
    expect(el.querySelector('input[name="currentPassword"]')).not.toBeNull();
    expect(scope.ctrl.form.$invalid).toBe(true);
    // Must NOT prematurely display required error on untouched freshly mounted input.
    expect(el.querySelector(".message")).toBeNull();

    // Fill password -> form becomes valid.
    scope.$apply(() => {
      scope.ctrl.currentPassword = "entered-password";
    });
    expect(scope.ctrl.form.$invalid).toBe(false);

    // Switch back to passkey -> password clears, callback fires, and form stays valid.
    const passkeyRadio = el.querySelector(
      'input[name="reauthMethod"][value="passkey"]',
    );
    angular.element(passkeyRadio).triggerHandler("click");
    passkeyRadio.checked = true;
    angular.element(passkeyRadio).triggerHandler("change");
    scope.$digest();

    expect(scope.ctrl.method).toBe("passkey");
    expect(scope.ctrl.currentPassword).toBe("");
    expect(scope.ctrl.onMethodChange).toHaveBeenCalledTimes(2);
    expect(el.querySelector('input[name="currentPassword"]')).toBeNull();
    expect(scope.ctrl.form.$invalid).toBe(false);
  });

  it("supports custom passkey radio and hint translation keys", () => {
    scope = $rootScope.$new();
    scope.ctrl = {
      hasPassword: true,
      canUsePasskey: true,
      method: "passkey",
      currentPassword: "",
      loading: false,
    };
    element = $compile(`
      <form name="ctrl.form">
        <reauth-fields
          has-password="ctrl.hasPassword"
          can-use-passkey="ctrl.canUsePasskey"
          passkey-radio-key="VERIFY_WITH_EXISTING_PASSKEY"
          passkey-hint-key="ADD_PASSKEY_EXISTING_PASSKEY_HINT"
          method="ctrl.method"
          current-password="ctrl.currentPassword"
          disabled="ctrl.loading"
          form="ctrl.form"
        ></reauth-fields>
      </form>
    `)(scope);
    scope.$digest();
    expect(element[0].textContent).toContain("Verify with an existing passkey");
    expect(element[0].textContent).toContain(
      "You'll confirm with an existing passkey first, then create your new passkey.",
    );
  });
});
