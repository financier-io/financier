// Lazy loading of Stripe.js

angular.module("financier").factory("stripeLazyLoader", ($q) => {
  let pendingPromise = null;

  function load() {
    if (window.Stripe) {
      return $q.resolve();
    }

    if (pendingPromise) {
      return pendingPromise;
    }

    const deferred = $q.defer();
    pendingPromise = deferred.promise;

    // Use global document since Angular's $document is weak
    const script = document.createElement("script");
    script.src = "https://js.stripe.com/v2/";
    script.onload = () => {
      deferred.resolve();
    };
    script.onerror = () => {
      script.remove();
      pendingPromise = null;
      deferred.reject(new Error("Failed to load Stripe.js"));
    };

    document.body.appendChild(script);

    return pendingPromise;
  }

  return { load };
});
