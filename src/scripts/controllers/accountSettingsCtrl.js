import confirmPasswordStepUpHtml from "../../views/modal/confirmPasswordStepUp.html?raw";
import changePasswordHtml from "../../views/modal/changePassword.html?raw";
import confirmDangerActionHtml from "../../views/modal/confirmDangerAction.html?raw";
import requestChangeEmailHtml from "../../views/modal/requestChangeEmail.html?raw";
import deleteAccountHtml from "../../views/modal/deleteAccount.html?raw";

function mapSecurityErrorKey(err, fallbackKey = "INTERNAL_ERROR", Passkey) {
  const code = err?.data?.errorMessage;
  if (code === "stepUpRequired") return "STEP_UP_EXPIRED";
  if (err?.status === 429 || code === "accountLocked") {
    return "TOO_MANY_ACCOUNT_REQUESTS";
  }
  if (code === "invalidCurrentPassword") return "INVALID_CURRENT_PASSWORD";
  if (code === "passkeyVerificationFailed") return "PASSKEY_SIGNIN_FAILED";
  if (code === "cannotRemoveLastAuthMethod") {
    return "PASSKEY_CANNOT_REMOVE_LAST";
  }
  if (code === "passkeyRequiredToRemovePassword") {
    return "PASSKEY_REQUIRED_TO_REMOVE_PASSWORD";
  }
  if (code === "passkeyLimitReached") return "PASSKEY_LIMIT_REACHED";
  if (Passkey.isAlreadyRegisteredError(err)) {
    return "PASSKEY_ALREADY_REGISTERED";
  }
  if (Passkey.isUnsupportedAuthenticatorError(err)) {
    return "PASSKEY_AUTHENTICATOR_UNSUPPORTED";
  }
  return fallbackKey;
}

angular
  .module("financier")
  .controller(
    "accountSettingsCtrl",
    function (User, Passkey, ngDialog, $q, $scope) {
      this.passkeySupported = Passkey.isSupported();
      this.loading = true;
      this.loadFailed = false;
      this.error = null;
      this.successMessage = null;
      this.hasPassword = true;
      this.passkeys = [];

      this.addingPasskey = false;
      this.editingId = null;
      this.editingName = "";
      this.savingRename = false;
      this.removingId = null;
      this.removingPassword = false;
      this.changingEmail = false;
      this.deletingAccount = false;

      let destroyed = false;
      let stepUpCache = null;
      let loadSeq = 0;

      const scrollToTop = () => {
        if (
          typeof window !== "undefined" &&
          typeof window.scrollTo === "function"
        ) {
          window.scrollTo({ top: 0, behavior: "smooth" });
        }
      };

      const resetFeedback = () => {
        this.error = null;
        this.successMessage = null;
      };

      const clearStepUpCache = () => {
        stepUpCache = null;
      };

      const hasValidStepUp = (requirePasskey = false) =>
        Boolean(
          stepUpCache &&
          Date.now() < stepUpCache.expiresAt &&
          (!requirePasskey || stepUpCache.method === "passkey"),
        );

      const cacheStepUp = (res) => {
        const ttlMs = Math.max(((res.expiresIn || 300) - 10) * 1000, 10000);
        stepUpCache = {
          token: res.stepUpToken,
          method: res.method,
          expiresAt: Date.now() + ttlMs,
        };
      };

      const handleError = (
        err,
        fallbackKey = "INTERNAL_ERROR",
        { treat404AsPasskeyNotFound = false } = {},
      ) => {
        const code = err?.data?.errorMessage;
        if (code === "stepUpRequired") {
          clearStepUpCache();
          this.error = "STEP_UP_EXPIRED";
        } else if (
          code === "passkeyNotFound" ||
          (treat404AsPasskeyNotFound && err?.status === 404)
        ) {
          this.cancelRename();
          this.error = "PASSKEY_NOT_FOUND";
          loadSecurity({ preserveFeedback: true });
        } else {
          this.error = mapSecurityErrorKey(err, fallbackKey, Passkey);
        }
        scrollToTop();
      };

      this.isBusy = () =>
        Boolean(
          this.addingPasskey ||
          this.savingRename ||
          this.removingId ||
          this.removingPassword ||
          this.changingEmail ||
          this.deletingAccount,
        );

      const loadSecurity = ({ preserveFeedback = false } = {}) => {
        const seq = ++loadSeq;
        this.loading = true;
        this.loadFailed = false;
        this.cancelRename();
        if (!preserveFeedback) resetFeedback();

        return Passkey.getSecurity()
          .then((data) => {
            if (destroyed || seq !== loadSeq) return;
            this.hasPassword = Boolean(data.hasPassword);
            this.passkeys = data.passkeys || [];
          })
          .catch(() => {
            if (destroyed || seq !== loadSeq) return;
            this.loadFailed = true;
            this.error = "PASSKEY_LOAD_ERROR";
          })
          .finally(() => {
            if (!destroyed && seq === loadSeq) this.loading = false;
          });
      };

      this.retryLoad = () => loadSecurity();

      const openPasswordStepUpModal = () =>
        ngDialog
          .openConfirm({
            template: confirmPasswordStepUpHtml,
            controllerAs: "stepUpCtrl",
            closeByNavigation: true,
            controller: [
              "$scope",
              function ($dialogScope) {
                let modalDestroyed = false;
                this.password = "";
                this.loading = false;
                this.error = null;

                this.submit = () => {
                  if (this.loading || !this.password) return;
                  this.loading = true;
                  this.error = null;

                  return Passkey.stepUpWithPassword(this.password)
                    .then((res) => {
                      if (!modalDestroyed) {
                        $dialogScope.confirm(res);
                      }
                    })
                    .catch((err) => {
                      if (!modalDestroyed) {
                        this.error = mapSecurityErrorKey(
                          err,
                          "INTERNAL_ERROR",
                          Passkey,
                        );
                      }
                    })
                    .finally(() => {
                      if (!modalDestroyed) this.loading = false;
                    });
                };

                $dialogScope.$on("$destroy", () => {
                  modalDestroyed = true;
                });
              },
            ],
          })
          .then((res) => {
            cacheStepUp(res);
            return res;
          });

      const openDangerConfirm = ({
        titleKey,
        messageKey,
        messageValues,
        confirmKey,
      }) => {
        const dialogScope = $scope.$new(true);
        dialogScope.titleKey = titleKey;
        dialogScope.messageKey = messageKey;
        dialogScope.messageValues = messageValues || {};
        dialogScope.confirmKey = confirmKey;

        return ngDialog
          .openConfirm({
            template: confirmDangerActionHtml,
            scope: dialogScope,
            closeByNavigation: true,
            className:
              "ngdialog-theme-default ngdialog-theme-default--danger modal",
          })
          .finally(() => {
            dialogScope.$destroy();
          });
      };

      // Reuse cached step-up token, try passkey step-up directly when available
      // (falling back to the native password step-up modal on hybrid accounts if
      // canceled or unavailable), or prompt via modal on password-only accounts.
      const withStepUp = (
        {
          requirePasskey = false,
          forceFresh = false,
          busyFlag,
          busyValue = true,
          idleValue = false,
          fallbackError = "INTERNAL_ERROR",
        },
        actionFn,
      ) => {
        const runAction = (stepUpToken, freshStepUp) => {
          this.error = null;
          this[busyFlag] = busyValue;
          return $q.when(actionFn(stepUpToken, { freshStepUp })).finally(() => {
            if (!destroyed && this[busyFlag] === busyValue) {
              this[busyFlag] = idleValue;
            }
          });
        };

        const fallbackToPasswordModal = () =>
          openPasswordStepUpModal().then(
            (res) => (destroyed ? undefined : runAction(res.stepUpToken, true)),
            () => {},
          );

        if (!forceFresh && hasValidStepUp(requirePasskey)) {
          return runAction(stepUpCache.token, false);
        }

        const canUsePasskey = this.passkeySupported && this.passkeys.length > 0;
        if (requirePasskey || !this.hasPassword || canUsePasskey) {
          if (!this.passkeySupported) {
            this.error = "PASSKEYS_NOT_SUPPORTED";
            return $q.when();
          }
          if (this.passkeys.length < 1) {
            this.error = "PASSKEY_REQUIRED_TO_REMOVE_PASSWORD";
            return $q.when();
          }

          this[busyFlag] = busyValue;
          return Passkey.stepUpWithPasskey().then(
            (res) => {
              if (destroyed) return;
              cacheStepUp(res);
              // Keep busyFlag continuously active across step-up + action so
              // the button spinner never flickers off and back on.
              return runAction(res.stepUpToken, true);
            },
            (err) => {
              if (destroyed) return;
              if (this[busyFlag] === busyValue) {
                this[busyFlag] = idleValue;
              }
              if (Passkey.isUserCanceledError(err)) {
                if (!requirePasskey && this.hasPassword) {
                  return fallbackToPasswordModal();
                }
                return;
              }
              handleError(err, fallbackError);
              const isRateLimited =
                err?.status === 429 ||
                err?.data?.errorMessage === "accountLocked";
              if (!requirePasskey && this.hasPassword && !isRateLimited) {
                return fallbackToPasswordModal();
              }
            },
          );
        }

        return fallbackToPasswordModal();
      };

      this.addPasskey = () => {
        if (this.isBusy()) return;
        resetFeedback();
        this.cancelRename();

        return withStepUp(
          { busyFlag: "addingPasskey", fallbackError: "PASSKEY_ADD_ERROR" },
          (stepUpToken, { freshStepUp = false } = {}) =>
            Passkey.register({ stepUpToken })
              .then((data) => {
                if (destroyed) return;
                this.hasPassword = Boolean(data.hasPassword);
                this.passkeys = data.passkeys || [];
                this.successMessage = "PASSKEY_ADDED";
              })
              .catch((err) => {
                if (destroyed) return;
                if (Passkey.isUserCanceledError(err)) {
                  // Safari/WebKit may drop transient activation after step-up;
                  // the token stays cached so clicking Add passkey again works
                  // immediately without re-entering credentials.
                  if (freshStepUp && hasValidStepUp(false)) {
                    this.successMessage = "STEP_UP_READY_CREATE_PASSKEY";
                  }
                  return;
                }
                handleError(err, "PASSKEY_ADD_ERROR");
              }),
        );
      };

      this.startRename = (passkey) => {
        if (this.isBusy()) return;
        resetFeedback();
        this.editingId = passkey.id;
        this.editingName = passkey.name;
      };

      this.cancelRename = () => {
        this.editingId = null;
        this.editingName = "";
      };

      this.handleRenameKeydown = ($event) => {
        if ($event.key === "Escape") {
          $event.preventDefault();
          $event.stopPropagation();
          this.cancelRename();
        }
      };

      this.saveRename = (passkey) => {
        const trimmed = (this.editingName || "").trim();
        if (!trimmed || this.isBusy()) return;
        resetFeedback();
        this.savingRename = true;

        return Passkey.rename(passkey.id, trimmed)
          .then((data) => {
            if (destroyed) return;
            this.passkeys = data.passkeys || [];
            this.cancelRename();
            this.successMessage = "PASSKEY_RENAMED";
          })
          .catch((err) => {
            if (!destroyed) {
              handleError(err, "INTERNAL_ERROR", {
                treat404AsPasskeyNotFound: true,
              });
            }
          })
          .finally(() => {
            if (!destroyed) this.savingRename = false;
          });
      };

      const cannotRemovePasskeyReason = () => {
        if (this.hasPassword) return null;
        if (this.passkeys.length <= 1) return "PASSKEY_CANNOT_REMOVE_LAST";
        if (!this.passkeySupported) return "PASSKEYS_NOT_SUPPORTED";
        return null;
      };

      this.removePasskey = (passkey) => {
        if (this.isBusy()) return;
        resetFeedback();
        this.cancelRename();

        const reason = cannotRemovePasskeyReason();
        if (reason) {
          this.error = reason;
          return;
        }

        return openDangerConfirm({
          titleKey: "REMOVE_PASSKEY_TITLE",
          messageKey: "REMOVE_PASSKEY_CONFIRM_MESSAGE",
          messageValues: { name: passkey.name },
          confirmKey: "REMOVE",
        }).then(
          () => {
            if (destroyed) return;
            return withStepUp(
              {
                requirePasskey: !this.hasPassword,
                busyFlag: "removingId",
                busyValue: passkey.id,
                idleValue: null,
              },
              (stepUpToken) =>
                Passkey.remove(passkey.id, { stepUpToken })
                  .then((data) => {
                    if (destroyed) return;
                    this.hasPassword = Boolean(data.hasPassword);
                    this.passkeys = data.passkeys || [];
                    if (!this.hasPassword) clearStepUpCache();
                    this.successMessage = "PASSKEY_REMOVED";
                  })
                  .catch((err) => {
                    if (!destroyed && !Passkey.isUserCanceledError(err)) {
                      handleError(err, "INTERNAL_ERROR", {
                        treat404AsPasskeyNotFound: true,
                      });
                    }
                  }),
            );
          },
          () => {},
        );
      };

      this.openPasswordModal = () => {
        if (this.isBusy()) return;
        resetFeedback();
        this.cancelRename();

        const hasPassword = this.hasPassword;
        const canUsePasskey = this.passkeySupported && this.passkeys.length > 0;

        return ngDialog
          .openConfirm({
            template: changePasswordHtml,
            controllerAs: "changePasswordCtrl",
            closeByNavigation: true,
            controller: [
              "$scope",
              function ($dialogScope) {
                let modalDestroyed = false;
                this.hasPassword = hasPassword;
                this.canUsePasskey = canUsePasskey;
                this.method =
                  !hasPassword || canUsePasskey ? "passkey" : "current";
                this.currentPassword = "";
                this.newPassword = "";
                this.loading = false;
                this.error = null;

                this.submit = () => {
                  if (
                    this.loading ||
                    !this.newPassword ||
                    this.newPassword.length < 6
                  ) {
                    return;
                  }
                  const usePasskeyReauth =
                    !this.hasPassword || this.method === "passkey";
                  if (!usePasskeyReauth && !this.currentPassword) return;

                  this.error = null;
                  this.loading = true;

                  const persist = (payload) =>
                    Passkey.setPassword(payload).then((data) => {
                      clearStepUpCache();
                      if (modalDestroyed || !data) return;
                      $dialogScope.confirm(data);
                    });

                  let promise;
                  if (!usePasskeyReauth) {
                    promise = persist({
                      newPassword: this.newPassword,
                      currentPassword: this.currentPassword,
                    });
                  } else if (hasValidStepUp(true)) {
                    promise = persist({
                      newPassword: this.newPassword,
                      stepUpToken: stepUpCache.token,
                    });
                  } else {
                    promise = Passkey.stepUpWithPasskey().then((res) => {
                      if (modalDestroyed) return;
                      cacheStepUp(res);
                      return persist({
                        newPassword: this.newPassword,
                        stepUpToken: res.stepUpToken,
                      });
                    });
                  }

                  return promise
                    .catch((err) => {
                      if (modalDestroyed || Passkey.isUserCanceledError(err)) {
                        return;
                      }
                      if (err?.data?.errorMessage === "stepUpRequired") {
                        clearStepUpCache();
                      }
                      this.error = mapSecurityErrorKey(
                        err,
                        "INTERNAL_ERROR",
                        Passkey,
                      );
                    })
                    .finally(() => {
                      if (!modalDestroyed) this.loading = false;
                    });
                };

                $dialogScope.$on("$destroy", () => {
                  modalDestroyed = true;
                  Passkey.cancelPending();
                });
              },
            ],
          })
          .then(
            (data) => {
              if (destroyed || !data) return;
              this.hasPassword = Boolean(data.hasPassword);
              this.passkeys = data.passkeys || this.passkeys;
              this.successMessage = "PASSWORD_SAVED";
            },
            () => {},
          );
      };

      this.removePassword = () => {
        if (this.isBusy() || !this.hasPassword) return;
        resetFeedback();
        this.cancelRename();

        if (this.passkeys.length < 1) {
          this.error = "PASSKEY_REQUIRED_TO_REMOVE_PASSWORD";
          return;
        }

        return openDangerConfirm({
          titleKey: "REMOVE_PASSWORD_TITLE",
          messageKey: "CONFIRM_REMOVE_PASSWORD",
          confirmKey: "REMOVE_PASSWORD",
        }).then(
          () => {
            if (destroyed) return;
            return withStepUp(
              { requirePasskey: true, busyFlag: "removingPassword" },
              (stepUpToken) =>
                Passkey.removePassword({ stepUpToken })
                  .then((data) => {
                    if (destroyed) return;
                    clearStepUpCache();
                    this.hasPassword = Boolean(data.hasPassword);
                    this.passkeys = data.passkeys || this.passkeys;
                    this.successMessage = "PASSWORD_REMOVED";
                  })
                  .catch((err) => {
                    if (!destroyed && !Passkey.isUserCanceledError(err)) {
                      handleError(err);
                    }
                  }),
            );
          },
          () => {},
        );
      };

      this.changeEmail = () => {
        if (this.loading || this.loadFailed || this.isBusy()) return;
        resetFeedback();
        this.cancelRename();

        return withStepUp({ busyFlag: "changingEmail" }, (stepUpToken) => {
          ngDialog.open({
            template: requestChangeEmailHtml,
            controller: "requestChangeEmailCtrl as requestChangeEmailCtrl",
            closeByNavigation: true,
            resolve: {
              currentEmail: () => $scope.userCtrl?.email,
              stepUpToken: () => stepUpToken,
              onStepUpExpired: () => () => {
                clearStepUpCache();
                if (!destroyed) {
                  this.error = "STEP_UP_EXPIRED";
                  scrollToTop();
                }
              },
            },
          });
        });
      };

      this.deleteAccount = () => {
        if (this.loading || this.loadFailed || this.isBusy()) return;
        resetFeedback();
        this.cancelRename();
        const userCtrl = $scope.userCtrl;

        return ngDialog
          .openConfirm({
            template: deleteAccountHtml,
            closeByNavigation: true,
            className:
              "ngdialog-theme-default ngdialog-theme-default--danger modal",
          })
          .then(
            () => {
              if (destroyed) return;
              return withStepUp(
                { busyFlag: "deletingAccount", forceFresh: true },
                (stepUpToken) =>
                  User.deleteAccount({ stepUpToken })
                    .then((res) => {
                      clearStepUpCache();
                      if (res?.signal) {
                        Passkey.syncSignals(res.signal, {
                          updateUserDetails: false,
                          syncCredentials: true,
                        });
                      }
                      if (userCtrl?.logout) {
                        return userCtrl.logout();
                      }
                    })
                    .catch((err) => {
                      if (!destroyed && !Passkey.isUserCanceledError(err)) {
                        handleError(err);
                      }
                    }),
              );
            },
            () => {},
          );
      };

      let lastEmail;
      const syncForEmail = (email) => {
        const normalized = email || null;
        if (normalized === lastEmail) return;
        lastEmail = normalized;
        clearStepUpCache();
        if (normalized) {
          loadSecurity();
        } else {
          loadSeq += 1;
          this.loading = false;
          this.loadFailed = false;
          this.passkeys = [];
          this.hasPassword = true;
          resetFeedback();
        }
      };

      const getEmail = () => ($scope.userCtrl ? $scope.userCtrl.email : true);
      syncForEmail(getEmail());
      $scope.$watch(getEmail, syncForEmail);

      $scope.$on("$destroy", () => {
        destroyed = true;
        Passkey.cancelPending();
      });
    },
  );
