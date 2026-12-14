describe("stripeLazyLoader", () => {
  afterEach(() => {
    delete window.Stripe;
    document
      .querySelectorAll('script[src="https://js.stripe.com/v2/"]')
      .forEach((el) => el.remove());
  });

  it("resolves when Stripe.js finishes loading and reuses the in-flight promise", () => {
    angular.mock.module("financier");

    let resolvedCount = 0;
    inject((stripeLazyLoader, $rootScope) => {
      const p1 = stripeLazyLoader.load();
      const p2 = stripeLazyLoader.load();
      expect(p2).toBe(p1);

      p1.then(() => {
        resolvedCount += 1;
      });
      p2.then(() => {
        resolvedCount += 1;
      });

      const scripts = document.querySelectorAll(
        'script[src="https://js.stripe.com/v2/"]',
      );
      expect(scripts.length).toBe(1);
      scripts[0].onload();
      $rootScope.$digest();
    });

    expect(resolvedCount).toBe(2);
  });

  it("rejects, removes the failed script tag, and allows retrying later", () => {
    angular.mock.module("financier");

    let caughtError = null;
    let retriedResolved = false;

    inject((stripeLazyLoader, $rootScope) => {
      stripeLazyLoader.load().catch((err) => {
        caughtError = err;
      });

      const firstScript = document.querySelector(
        'script[src="https://js.stripe.com/v2/"]',
      );
      expect(firstScript).not.toBeNull();
      firstScript.onerror();
      $rootScope.$digest();

      expect(caughtError).toBeInstanceOf(Error);
      expect(
        document.querySelector('script[src="https://js.stripe.com/v2/"]'),
      ).toBeNull();

      // Retry after transient failure
      stripeLazyLoader.load().then(() => {
        retriedResolved = true;
      });

      const secondScript = document.querySelector(
        'script[src="https://js.stripe.com/v2/"]',
      );
      expect(secondScript).not.toBeNull();
      secondScript.onload();
      $rootScope.$digest();
    });

    expect(retriedResolved).toBe(true);
  });
});
