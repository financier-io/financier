angular
  .module("financier")
  .controller(
    "verifyEmailCtrl",
    function (User, Passkey, $state, $stateParams, $rootScope, $scope) {
      this.loading = true;
      this.passkeySupported = Passkey.isSupported();
      this.needsPasskeySetup = false;
      this.passkeyLoading = false;
      this.passkeyError = null;
      this.showPasswordFallback = !this.passkeySupported;
      this.passwordFallbackLoading = false;
      this.signedIn = false;

      let destroyed = false;

      const enterPasskeySetup = (data) => {
        this.needsPasskeySetup = true;
        this.email = data.email;
        this.showPasswordFallback = !this.passkeySupported;
      };

      User.verifyEmail($stateParams.token)
        .then((data) => {
          if (destroyed) return;
          if (data && data.status === "passkey_setup_required") {
            enterPasskeySetup(data);
          } else {
            this.verified = true;
          }
        })
        .catch((err) => {
          if (destroyed) return;
          if (
            err?.status === 409 &&
            err?.data?.status === "passkey_setup_required"
          ) {
            enterPasskeySetup(err.data);
          } else if (err?.status === 429) {
            this.error = "TOO_MANY_ATTEMPTS";
          } else {
            this.error = "GENERAL";
          }
        })
        .finally(() => {
          if (!destroyed) {
            this.loading = false;
          }
        });

      this.isBusy = () =>
        Boolean(this.passkeyLoading || this.passwordFallbackLoading);

      this.togglePasswordFallback = (show) => {
        if (this.isBusy()) return;
        Passkey.cancelPending();
        this.passkeyError = null;
        this.showPasswordFallback = show;
      };

      this.createPasskey = () => {
        if (this.isBusy()) return;
        this.passkeyLoading = true;
        this.passkeyError = null;

        return Passkey.completeVerifyPasskey($stateParams.token)
          .then(() => {
            if (destroyed) return;
            this.needsPasskeySetup = false;
            this.verified = true;
            this.signedIn = true;
            $rootScope.$broadcast("login");
          })
          .catch((err) => {
            if (destroyed || Passkey.isUserCanceledError(err)) {
              return;
            }
            if (err?.status === 429) {
              this.passkeyError = "TOO_MANY_ACCOUNT_REQUESTS";
            } else if (err?.status === 404) {
              this.needsPasskeySetup = false;
              this.error = "GENERAL";
            } else if (Passkey.isAlreadyRegisteredError(err)) {
              this.passkeyError = "PASSKEY_ALREADY_REGISTERED";
            } else if (Passkey.isUnsupportedAuthenticatorError(err)) {
              this.passkeyError = "PASSKEY_AUTHENTICATOR_UNSUPPORTED";
            } else {
              this.passkeyError = "PASSKEY_SETUP_ERROR";
            }
          })
          .finally(() => {
            if (!destroyed) {
              this.passkeyLoading = false;
            }
          });
      };

      this.submitFallbackPassword = () => {
        if (
          this.isBusy() ||
          !this.fallbackPassword ||
          this.fallbackPassword.length < 6
        ) {
          return;
        }
        Passkey.cancelPending();
        this.passwordFallbackLoading = true;
        this.passkeyError = null;

        return User.verifyEmail($stateParams.token, this.fallbackPassword)
          .then(() => {
            if (destroyed) return;
            this.needsPasskeySetup = false;
            this.verified = true;
            this.signedIn = true;
            $rootScope.$broadcast("login");
          })
          .catch((err) => {
            if (destroyed) return;
            if (err?.status === 429) {
              this.passkeyError = "TOO_MANY_ACCOUNT_REQUESTS";
            } else if (err?.status === 404) {
              this.needsPasskeySetup = false;
              this.error = "GENERAL";
            } else {
              this.passkeyError = "INTERNAL_ERROR";
            }
          })
          .finally(() => {
            if (!destroyed) {
              this.passwordFallbackLoading = false;
            }
          });
      };

      this.login = () => {
        $state.go("user.budget").then(() => {
          $rootScope.$broadcast("signin");
        });
      };

      this.goBudgets = () => {
        $state.go("user.budget");
      };

      $scope.$on("$destroy", () => {
        destroyed = true;
        Passkey.cancelPending();
      });
    },
  );
