import requestResetPasswordHtml from "../../views/modal/requestResetPassword.html?raw";
import { preventDismissWhileLoading } from "../utils/dialogDismiss.js";

const preventRecoveryDismissWhileLoading = preventDismissWhileLoading();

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
      let autofillSeq = 0;

      const clearError = () => {
        this.errorKey = null;
        this.errorReason = null;
      };

      const setErrorFromResponse = (err, fallbackKey = "INTERNAL_ERROR") => {
        clearError();
        if (err?.status === 429) {
          this.errorKey = "TOO_MANY_ACCOUNT_REQUESTS";
        } else if (Passkey.isUnsupportedAuthenticatorError?.(err)) {
          this.errorKey = "PASSKEY_AUTHENTICATOR_UNSUPPORTED";
        } else if (err?.data && typeof err.data.reason === "string") {
          this.errorReason = err.data.reason;
        } else {
          this.errorKey = fallbackKey;
        }
      };

      const completeLogin = (closeThisDialog) => {
        this.password = "";
        $rootScope.$broadcast("login");
        if (destroyed) return;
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
        const seq = ++autofillSeq;

        Passkey.isAutofillSupported().then((supported) => {
          if (
            !supported ||
            destroyed ||
            seq !== autofillSeq ||
            this.loading ||
            this.passkeyLoading
          ) {
            return;
          }

          let verifying = false;
          let succeeded = false;
          Passkey.signIn({
            useBrowserAutofill: true,
            onVerifying: () => {
              verifying = true;
              this.passkeyLoading = true;
              clearError();
            },
          })
            .then(() => {
              succeeded = true;
              completeLogin();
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
                if (!succeeded && seq === autofillSeq) {
                  rearmAutofill();
                }
              }
            });
        });
      };

      const rearmAutofill = () => {
        if (destroyed) return;
        autofillStarted = false;
        startAutofill();
      };

      // Wait for ngDialog to append the template to the DOM so the
      // <input autocomplete="username webauthn"> element is present.
      $scope.$on("ngDialog.opened", (_event, dialogEl) => {
        const openedId = (dialogEl?.dialog || dialogEl)?.attr?.("id");
        if (openedId && $scope.ngDialogId && openedId !== $scope.ngDialogId) {
          return;
        }
        startAutofill();
      });

      this.loginWithPasskey = (closeThisDialog) => {
        if (destroyed || this.passkeyLoading || this.loading) return;
        autofillSeq += 1;
        this.passkeyLoading = true;
        clearError();

        let succeeded = false;
        return Passkey.signIn({ useBrowserAutofill: false })
          .then(() => {
            succeeded = true;
            completeLogin(closeThisDialog);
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
              if (!succeeded) {
                rearmAutofill();
              }
            }
          });
      };

      this.login = (username, password, closeThisDialog) => {
        if (destroyed || this.loading || this.passkeyLoading) return;
        autofillSeq += 1;
        Passkey.cancelPending();
        this.loading = true;
        clearError();

        let succeeded = false;
        return User.login(username, password)
          .then(() => {
            succeeded = true;
            completeLogin(closeThisDialog);
          })
          .catch((e) => {
            if (!destroyed) {
              setErrorFromResponse(e, "INTERNAL_ERROR");
            }
          })
          .finally(() => {
            if (!destroyed) {
              this.loading = false;
              if (!succeeded) {
                rearmAutofill();
              }
            }
          });
      };

      this.goSignup = ($event, closeThisDialog) => {
        if (destroyed || this.loading || this.passkeyLoading) {
          $event?.preventDefault?.();
          return;
        }
        Passkey.cancelPending();
        if (typeof closeThisDialog === "function") {
          closeThisDialog();
        } else if (typeof $scope.closeThisDialog === "function") {
          $scope.closeThisDialog();
        }
      };

      this.requestResetPassword = ($event) => {
        $event?.preventDefault?.();
        if (destroyed || this.loading || this.passkeyLoading) return;
        const email = this.email;
        Passkey.cancelPending();
        $scope.closeThisDialog();

        ngDialog.open({
          template: requestResetPasswordHtml,
          controller: "requestResetPasswordCtrl as requestResetPasswordCtrl",
          closeByNavigation: true,
          preCloseCallback: preventRecoveryDismissWhileLoading,
          resolve: {
            userEmail: () => email,
          },
        });
      };

      $scope.$on("$destroy", () => {
        destroyed = true;
        autofillSeq += 1;
        this.password = "";
        Passkey.cancelPending();
      });
    },
  );
