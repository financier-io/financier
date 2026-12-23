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
          this.changed = true;
        })
        .catch(() => {
          this.error = true;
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
