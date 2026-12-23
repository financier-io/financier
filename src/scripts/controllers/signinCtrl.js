import requestResetPasswordHtml from "../../views/modal/requestResetPassword.html?raw";

angular
  .module("financier")
  .controller(
    "signinCtrl",
    function (User, Passkey, $scope, $rootScope, ngDialog) {
      this.passkeySupported = Passkey.isSupported();
      this.passkeyLoading = false;
      this.errorKey = null;
      this.errorReason = null;

      let destroyed = false;
      let autofillStarted = false;

      const clearError = () => {
        this.errorKey = null;
        this.errorReason = null;
      };

      const setErrorFromResponse = (err, fallbackKey = "INTERNAL_ERROR") => {
        clearError();
        if (err?.status === 429) {
          this.errorKey = "TOO_MANY_ACCOUNT_REQUESTS";
        } else if (err?.data && typeof err.data.reason === "string") {
          this.errorReason = err.data.reason;
        } else {
          this.errorKey = fallbackKey;
        }
      };

      const completeLogin = (closeThisDialog) => {
        $rootScope.$broadcast("login");
        if (typeof closeThisDialog === "function") {
          closeThisDialog();
        } else if (typeof $scope.closeThisDialog === "function") {
          $scope.closeThisDialog();
        }
      };

      const startAutofill = () => {
        if (
          !this.passkeySupported ||
          autofillStarted ||
          destroyed ||
          this.loading ||
          this.passkeyLoading
        ) {
          return;
        }
        autofillStarted = true;

        Passkey.isAutofillSupported().then((supported) => {
          if (!supported || destroyed || this.loading || this.passkeyLoading) {
            return;
          }

          let verifying = false;
          Passkey.signIn({
            useBrowserAutofill: true,
            onVerifying: () => {
              verifying = true;
              this.passkeyLoading = true;
              clearError();
            },
          })
            .then(() => {
              if (!destroyed) {
                completeLogin();
              }
            })
            .catch((err) => {
              // Silently ignore Conditional UI setup errors (abort, offline,
              // 404/429, DOM race); only display errors after user interaction.
              if (destroyed || !verifying || Passkey.isUserCanceledError(err)) {
                return;
              }
              setErrorFromResponse(err, "PASSKEY_SIGNIN_FAILED");
            })
            .finally(() => {
              if (verifying && !destroyed) {
                this.passkeyLoading = false;
              }
            });
        });
      };

      // Wait for ngDialog to append the template to the DOM so the
      // <input autocomplete="username webauthn"> element is present.
      $scope.$on("ngDialog.opened", () => {
        startAutofill();
      });

      this.loginWithPasskey = (closeThisDialog) => {
        if (this.passkeyLoading || this.loading) return;
        this.passkeyLoading = true;
        clearError();

        return Passkey.signIn({ useBrowserAutofill: false })
          .then(() => {
            if (!destroyed) {
              completeLogin(closeThisDialog);
            }
          })
          .catch((err) => {
            if (destroyed || Passkey.isUserCanceledError(err)) {
              return;
            }
            setErrorFromResponse(err, "PASSKEY_SIGNIN_FAILED");
          })
          .finally(() => {
            if (!destroyed) {
              this.passkeyLoading = false;
            }
          });
      };

      this.login = (username, password, closeThisDialog) => {
        if (this.loading || this.passkeyLoading) return;
        Passkey.cancelPending();
        this.loading = true;
        clearError();

        return User.login(username, password)
          .then(() => {
            if (!destroyed) {
              completeLogin(closeThisDialog);
            }
          })
          .catch((e) => {
            if (!destroyed) {
              setErrorFromResponse(e, "INTERNAL_ERROR");
            }
          })
          .finally(() => {
            if (!destroyed) {
              this.loading = false;
            }
          });
      };

      this.requestResetPassword = () => {
        Passkey.cancelPending();
        $scope.closeThisDialog();

        ngDialog.open({
          template: requestResetPasswordHtml,
          controller: "requestResetPasswordCtrl as requestResetPasswordCtrl",
          resolve: {
            userEmail: () => this.email,
          },
        });
      };

      $scope.$watchGroup([() => this.email, () => this.password], () => {
        if (
          this.form?.password &&
          (angular.isDefined(this.email) || angular.isDefined(this.password))
        ) {
          this.form.password.$setValidity("incorrect", true);
        }
      });

      $scope.$on("$destroy", () => {
        destroyed = true;
        Passkey.cancelPending();
      });
    },
  );
