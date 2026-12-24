angular
  .module("financier")
  .controller(
    "resetPasswordCtrl",
    function (User, Passkey, $state, $stateParams, $rootScope, $scope) {
      this.email = $stateParams.email || "";
      this.passkeySupported = Passkey.isSupported();
      this.passkeyLoading = false;
      this.passkeyError = null;
      this.passkeySuccess = false;

      let destroyed = false;

      this.goSignin = () => {
        $state.go("user.budget").then(() => {
          $rootScope.$broadcast("signin");
        });
      };

      this.goBudgets = () => {
        $state.go("user.budget");
      };

      this.addRecoveryPasskey = () => {
        if (this.passkeyLoading || this.loading) return;
        this.passkeyLoading = true;
        this.passkeyError = null;

        return Passkey.completeRecoveryPasskey($stateParams.token)
          .then(() => {
            $rootScope.$broadcast("login");
            if (destroyed) return;
            this.passkeySuccess = true;
          })
          .catch((err) => {
            if (destroyed || Passkey.isUserCanceledError(err)) {
              return;
            }
            if (err?.status === 429) {
              this.error = "TOO_MANY_ATTEMPTS";
            } else if (err?.status === 404 && err?.data?.errorCode === 404) {
              // Structured 404 means the recovery token is invalid or expired.
              this.error = "GENERAL";
            } else if (err?.status === 404) {
              // Unmounted route on an older backend: hide passkey recovery and
              // keep the password reset form open.
              this.passkeySupported = false;
              this.passkeyError = null;
            } else if (Passkey.isAlreadyRegisteredError(err)) {
              this.passkeyError = "PASSKEY_ALREADY_REGISTERED";
            } else if (Passkey.isUnsupportedAuthenticatorError(err)) {
              this.passkeyError = "PASSKEY_AUTHENTICATOR_UNSUPPORTED";
            } else if (err?.data?.errorMessage === "passkeyLimitReached") {
              this.passkeyError = "PASSKEY_LIMIT_REACHED";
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

      this.submit = () => {
        if (this.loading || this.passkeyLoading) return;
        Passkey.cancelPending();
        this.loading = true;
        this.passkeyError = null;

        User.resetPassword($stateParams.token, this.password)
          .then(() => {
            this.password = "";
            if (!destroyed) {
              this.success = true;
            }
          })
          .catch((e) => {
            if (destroyed) return;
            if (e?.status === 429) {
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
      };

      $scope.$on("$destroy", () => {
        destroyed = true;
        this.password = "";
        Passkey.cancelPending();
      });
    },
  );
