describe("logout directive", () => {
  let $compile;
  let $rootScope;
  let $timeout;
  let scope;
  let element;

  beforeEach(angular.mock.module("financier"));
  beforeEach(inject((_$compile_, _$rootScope_, _$timeout_) => {
    $compile = _$compile_;
    $rootScope = _$rootScope_;
    $timeout = _$timeout_;
  }));

  afterEach(() => {
    scope?.$destroy();
    element?.remove();
    document.querySelectorAll(".drop-element").forEach((el) => el.remove());
  });

  function mount(html) {
    scope = $rootScope.$new();
    scope.onManage = vi.fn();
    scope.onLogout = vi.fn();
    scope.onLogoutAndRemove = vi.fn();
    element = $compile(html)(scope);
    document.body.appendChild(element[0]);
    scope.$digest();
    return element;
  }

  it("shows Manage account when bound, closes on second click without reopening, and cleans up on destroy", () => {
    mount(
      `<div logout="onLogout()" manage-account="onManage()" logout-and-remove="onLogoutAndRemove()">Account</div>`,
    );

    element[0].click();
    scope.$digest();
    $timeout.flush();

    const items = document.querySelectorAll(".drop-element .dropdown__item");
    expect(items).toHaveLength(3);

    // Clicking the trigger a second time closes cleanly (no Tether Drop double-toggle reopen).
    element[0].click();
    $timeout.flush();
    expect(document.querySelectorAll(".drop-element")).toHaveLength(0);

    // Reopen and click Manage account.
    element[0].click();
    scope.$digest();
    $timeout.flush();
    document.querySelectorAll(".drop-element .dropdown__item")[0].click();
    expect(scope.onManage).toHaveBeenCalledTimes(1);

    // Destroying scope cancels pending close timer and removes drop cleanly without throwing.
    expect(() => {
      scope.$destroy();
      $timeout.verifyNoPendingTasks();
    }).not.toThrow();
    expect(document.querySelectorAll(".drop-element")).toHaveLength(0);
  });

  it("omits Manage account when attribute is not provided and respects disabled attribute", () => {
    mount(
      `<div logout="onLogout()" logout-and-remove="onLogoutAndRemove()">Account</div>`,
    );

    element.attr("disabled", "disabled");
    element[0].click();
    expect(document.querySelectorAll(".drop-element")).toHaveLength(0);

    element.removeAttr("disabled");
    element[0].click();
    scope.$digest();
    $timeout.flush();

    const items = document.querySelectorAll(".drop-element .dropdown__item");
    expect(items).toHaveLength(2);
    expect(items[0].getAttribute("role")).toBe("menuitem");
    expect(items[0].getAttribute("tabindex")).toBe("0");

    // Keyboard navigation: Enter/Space trigger items, Arrow keys cycle focus, Escape closes menu.
    items[0].dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    expect(scope.onLogout).toHaveBeenCalledTimes(1);
    $timeout.flush();

    // Open via keyboard, navigate with ArrowDown/ArrowUp, and close with Escape.
    element[0].dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    scope.$digest();
    $timeout.flush();
    const reopened = document.querySelectorAll(".drop-element .dropdown__item");
    expect(reopened).toHaveLength(2);
    expect(document.activeElement).toBe(reopened[0]);

    reopened[0].dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    );
    expect(document.activeElement).toBe(reopened[1]);

    reopened[1].dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }),
    );
    expect(document.activeElement).toBe(reopened[0]);

    reopened[0].dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    $timeout.flush();
    expect(document.querySelectorAll(".drop-element")).toHaveLength(0);
  });
});
