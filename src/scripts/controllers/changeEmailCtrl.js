angular
  .module("financier")
  .controller(
    "changeEmailCtrl",
    function (User, Passkey, $state, $stateParams, $rootScope) {
      this.loading = true;

      User.confirmChangeEmail($stateParams.token)
        .then((res) => {
          if (res && res.signal) {
            Passkey.syncSignals(res.signal, {
              updateUserDetails: true,
              syncCredentials: false,
            });
          }
          $rootScope.$broadcast("sessionInvalidated");
          this.changed = true;
        })
        .catch((err) => {
          this.error = err?.status === 429 ? "TOO_MANY_ATTEMPTS" : "GENERAL";
        })
        .finally(() => {
          this.loading = false;
        });

      // The old session cookie is invalidated by the email change, so the user
      // has to sign in again -- with their new address.
      this.login = () => {
        $state.go("user.budget").then(() => {
          $rootScope.$broadcast("signin");
        });
      };
    },
  );
