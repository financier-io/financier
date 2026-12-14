// Lazy loading of Stripe.js

angular.module("financier").factory("stripeLazyLoader", ($q) => {
  const deferred = $q.defer();

  function loadScript() {
    // Use global document since Angular's $document is weak
    const script = document.createElement("script");
    script.src = "https://js.stripe.com/v2/";
    script.onload = () => {
      deferred.resolve();
    };
    script.onerror = () => {
      script.remove();
      deferred.reject(new Error("Failed to load Stripe.js"));
    };

    document.body.appendChild(script);
  }

  loadScript();

  return deferred.promise;
});
