describe("stripeLazyLoader", () => {
  afterEach(() => {
    document
      .querySelectorAll('script[src="https://js.stripe.com/v2/"]')
      .forEach((el) => el.remove());
  });

  it("resolves when Stripe.js finishes loading", async () => {
    angular.mock.module("financier");

    let resolved = false;
    inject((stripeLazyLoader, $rootScope) => {
      stripeLazyLoader.then(() => {
        resolved = true;
      });

      const script = document.querySelector(
        'script[src="https://js.stripe.com/v2/"]',
      );
      expect(script).not.toBeNull();
      script.onload();
      $rootScope.$digest();
    });

    expect(resolved).toBe(true);
  });

  it("rejects and removes the script tag when Stripe.js fails to load", async () => {
    angular.mock.module("financier");

    let caughtError = null;
    inject((stripeLazyLoader, $rootScope) => {
      stripeLazyLoader.catch((err) => {
        caughtError = err;
      });

      const script = document.querySelector(
        'script[src="https://js.stripe.com/v2/"]',
      );
      expect(script).not.toBeNull();
      script.onerror();
      $rootScope.$digest();
    });

    expect(caughtError).toBeInstanceOf(Error);
    expect(
      document.querySelector('script[src="https://js.stripe.com/v2/"]'),
    ).toBeNull();
  });
});
