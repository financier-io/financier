describe("BudgetOpened", function () {
  let BudgetOpened;

  beforeEach(angular.mock.module("financier"));

  beforeEach(inject((_BudgetOpened_) => {
    BudgetOpened = _BudgetOpened_;
  }));

  it("updates cached opened Date on open()", () => {
    const record = new BudgetOpened({
      _id: "budget-opened_abc",
      opened: "2026-12-01T10:00:00.000Z",
    });
    const emitSpy = vi.fn();
    record.subscribe(emitSpy);

    expect(record.opened.toISOString()).toBe("2026-12-01T10:00:00.000Z");

    const later = new Date("2026-12-06T12:00:00.000Z");
    record.open(later);

    expect(record.opened.toISOString()).toBe(later.toISOString());
    expect(record.toJSON().opened).toBe(later.toISOString());
    expect(emitSpy).toHaveBeenCalledTimes(1);
  });

  it("throttles redundant writes within 1 minute and never moves opened backwards", () => {
    const record = new BudgetOpened({
      _id: "budget-opened_abc",
      opened: "2026-12-06T12:00:00.000Z",
    });
    const emitSpy = vi.fn();
    record.subscribe(emitSpy);

    record.open(new Date("2026-12-06T11:59:00.000Z"));
    record.open(new Date("2026-12-06T12:00:30.000Z"));
    expect(emitSpy).not.toHaveBeenCalled();

    record.open(new Date("2026-12-06T12:01:00.000Z"));
    expect(emitSpy).toHaveBeenCalledTimes(1);
    expect(record.opened.toISOString()).toBe("2026-12-06T12:01:00.000Z");
  });

  it("syncs _rev and handles undefined opened in set data()", () => {
    const record = new BudgetOpened({
      _id: "budget-opened_abc",
      _rev: "1-old",
      opened: "2026-12-01T00:00:00.000Z",
    });

    record.data = {
      _id: "budget-opened_abc",
      _rev: "2-new",
      opened: "2026-12-06T00:00:00.000Z",
    };
    expect(record.toJSON()._rev).toBe("2-new");
    expect(record.opened.toISOString()).toBe("2026-12-06T00:00:00.000Z");

    record.data = { _id: "budget-opened_abc", _rev: "3-empty" };
    expect(record.toJSON()._rev).toBe("3-empty");
    expect(record.opened).toBeUndefined();
  });
});
