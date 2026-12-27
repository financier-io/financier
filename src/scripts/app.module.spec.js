import { loadAngularLocale } from "./app.module.js";

describe("app.module", () => {
  describe("translation sanitization and locales", () => {
    let $compile;
    let $rootScope;
    let $translate;

    beforeEach(angular.mock.module("financier"));

    beforeEach(inject((_$compile_, _$rootScope_, _$translate_) => {
      $compile = _$compile_;
      $rootScope = _$rootScope_;
      $translate = _$translate_;
      $translate.use("en");
      $rootScope.$digest();
    }));

    it("escapes interpolated HTML parameters in the translate directive", () => {
      const scope = $rootScope.$new();
      scope.name = '<img src=x onerror=alert(1)> & "test"';

      const el = $compile(
        '<span translate="REMOVE_BUDGET_CONFIRMATION" translate-values="{name: name}"></span>',
      )(scope);
      scope.$digest();

      expect(el[0].querySelector("img")).toBeNull();
      expect(el.text()).toContain('<img src=x onerror=alert(1)> & "test"');
    });

    it("escapes shared and circular parameter object references without bypassing", inject((
      $translateSanitization,
    ) => {
      const shared = { label: "<img src=x onerror=alert(1)>" };
      shared.self = shared;

      const sanitized = $translateSanitization.sanitize(
        { a: shared, b: shared },
        "params",
        undefined,
        "service",
      );

      expect(sanitized.a.label).toBe("&lt;img src=x onerror=alert(1)&gt;");
      expect(sanitized.b.label).toBe("&lt;img src=x onerror=alert(1)&gt;");
      expect(sanitized.a.self).toBe(sanitized.a);
      expect(sanitized.b).toBe(sanitized.a);
      expect(sanitized.b.self.label).toBe("&lt;img src=x onerror=alert(1)&gt;");
    }));

    it("preserves intentional HTML in translation strings while escaping parameters", () => {
      const scope = $rootScope.$new();
      scope.category = "<b>Food & Drink</b>";

      const el = $compile(
        '<span translate="OUTFLOW_HELPER_MESSAGE" translate-values="{date: \'Dec 2026\', outflowCategory: category}"></span>',
      )(scope);
      scope.$digest();

      const strong = el[0].querySelector("strong");
      expect(strong).not.toBeNull();
      expect(strong.querySelector("b")).toBeNull();
      expect(strong.textContent).toBe("<b>Food & Drink</b>");
    });

    it("does not double-escape plain text in $translate.instant or the translate filter", () => {
      expect(
        $translate.instant("BACKUP_NAME", {
          name: "Mom & Dad's",
          date: "12/13/26",
        }),
      ).toBe("Mom & Dad's (Backup 12/13/26)");

      const scope = $rootScope.$new();
      scope.payload = { month: "Jan & Feb" };
      const el = $compile(
        "<span>{{'INCOME_FOR' | translate : payload}}</span>",
      )(scope);
      scope.$digest();

      expect(el.text()).toBe("Income for Jan & Feb");
    });

    it("registers Swedish (sv) translations", () => {
      $translate.use("sv");
      $rootScope.$digest();

      expect($translate.instant("BACK_TO_WEBSITE")).toBe(
        "Tillbaka till financier.io",
      );
      expect($translate.instant("SYNC_SUBSCRIPTION_ENDED")).toBe(
        "Abonnemanget har avslutats!",
      );
    });
  });

  describe("loadAngularLocale", () => {
    it("falls back to base language and then en-us when dynamic import rejects", async () => {
      const attempted = [];
      const applied = [];
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      try {
        await loadAngularLocale("xx_YY", {
          importLocale: (locale) => {
            attempted.push(locale);
            if (locale === "en-us") {
              return Promise.resolve({ default: () => {} });
            }
            return Promise.reject(new Error(`Missing ${locale}`));
          },
          applyLocale: (locale) => {
            applied.push(locale);
          },
        });
      } finally {
        logSpy.mockRestore();
        errSpy.mockRestore();
      }

      expect(attempted).toEqual(["xx-yy", "xx", "en-us"]);
      expect(applied).toEqual(["en-us"]);
    });

    it("maps es-xl to es-419 and uses base language fallback when available", async () => {
      const attempted = [];
      const applied = [];
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      try {
        await loadAngularLocale("es-XL", {
          importLocale: (locale) => {
            attempted.push(locale);
            if (locale === "es") {
              return Promise.resolve({ default: () => {} });
            }
            return Promise.reject(new Error(`Missing ${locale}`));
          },
          applyLocale: (locale) => {
            applied.push(locale);
          },
        });
      } finally {
        logSpy.mockRestore();
        errSpy.mockRestore();
      }

      expect(attempted).toEqual(["es-419", "es"]);
      expect(applied).toEqual(["es"]);
    });

    it("progressively strips 3-part BCP 47 subtags before falling back to en-us", async () => {
      const attempted = [];
      const applied = [];
      const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
      const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

      try {
        await loadAngularLocale("zh-Hant-US", {
          importLocale: (locale) => {
            attempted.push(locale);
            if (locale === "zh-hant") {
              return Promise.resolve({ default: () => {} });
            }
            return Promise.reject(new Error(`Missing ${locale}`));
          },
          applyLocale: (locale) => {
            applied.push(locale);
          },
        });
      } finally {
        logSpy.mockRestore();
        errSpy.mockRestore();
      }

      expect(attempted).toEqual(["zh-hant-us", "zh-hant"]);
      expect(applied).toEqual(["zh-hant"]);
    });
  });

  describe("user.app budgetOpenedRecord resolve", () => {
    let $state;
    let $injector;
    let db;
    let Budget;

    beforeEach(
      angular.mock.module("financier", (dbProvider) => {
        dbProvider.adapter = "memory";
      }),
    );

    beforeEach(inject((_$state_, _$injector_, _db_, _Budget_) => {
      $state = _$state_;
      $injector = _$injector_;
      db = _db_;
      Budget = _Budget_;
    }));

    afterEach(async () => {
      await db.destroy();
    });

    it("falls back to a fresh BudgetOpened record when budget exists but budget-opened is 404", async () => {
      const budgetId = "missing-opened-id";
      await db._pouch.put({ _id: `budget_${budgetId}`, name: "My Budget" });
      const budgetRecord = new Budget({
        _id: `budget_${budgetId}`,
        name: "My Budget",
      });

      const resolveFn = $state.get("user.app").resolve.budgetOpenedRecord;
      const record = await $injector.invoke(resolveFn, null, {
        $stateParams: { budgetId },
        budgetRecord,
      });

      expect(record).toBeDefined();
      expect(record._id).toBe(`budget-opened_${budgetId}`);
      await record.open(new Date("2026-12-27T12:00:00.000Z"));
      const stored = await db._pouch.get(`budget-opened_${budgetId}`);
      expect(stored.opened).toBe("2026-12-27T12:00:00.000Z");
    });

    it("returns undefined when budgetRecord did not resolve to a budget", () => {
      const resolveFn = $state.get("user.app").resolve.budgetOpenedRecord;
      const result = $injector.invoke(resolveFn, null, {
        $stateParams: { budgetId: "nope" },
        budgetRecord: { name: "404" },
      });

      expect(result).toBeUndefined();
    });
  });
});
