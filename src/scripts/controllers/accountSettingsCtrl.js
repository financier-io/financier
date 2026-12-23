import confirmPasswordStepUpHtml from "../../views/modal/confirmPasswordStepUp.html?raw";
import changePasswordHtml from "../../views/modal/changePassword.html?raw";
import confirmDangerActionHtml from "../../views/modal/confirmDangerAction.html?raw";
import renamePasskeyHtml from "../../views/modal/renamePasskey.html?raw";
import requestChangeEmailHtml from "../../views/modal/requestChangeEmail.html?raw";
import deleteAccountHtml from "../../views/modal/deleteAccount.html?raw";

const USER_DISMISS_VALUES = new Set(["$escape", "$document", "$closeButton"]);

function preventDismissWhileLoading(value) {
  if (!USER_DISMISS_VALUES.has(value)) return true;
  const ctrl = this?.data?.("$ngDialogControllerController");
  return !ctrl?.loading;
}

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
    function (User, Passkey, ngDialog, $q, $scope, $state) {
      this.passkeySupported = Passkey.isSupported();
      this.loading = true;
      this.loadFailed = false;
      this.error = null;
      this.successMessage = null;
      this.hasPassword = true;
      this.passkeys = [];
      this.addingPasskey = false;

      let destroyed = false;
      let modalOpen = false;
      let stepUpCache = null;
      let loadSeq = 0;

      const scrollToFeedback = () => {
        if (typeof document !== "undefined") {
          const el = document.getElementById("account-security-feedback");
          if (el && typeof el.scrollIntoView === "function") {
            el.scrollIntoView({ behavior: "smooth", block: "nearest" });
            return;
          }
        }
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

      const hasValidStepUp = () =>
        Boolean(stepUpCache && Date.now() < stepUpCache.expiresAt);

      const cacheStepUp = (res) => {
        const ttlMs = Math.max(((res.expiresIn || 300) - 10) * 1000, 10000);
        stepUpCache = {
          token: res.stepUpToken,
          method: res.method,
          expiresAt: Date.now() + ttlMs,
        };
      };

      const canUsePasskey = () =>
        this.passkeySupported && this.passkeys.length > 0;

      const hasOpenModal = () =>
        modalOpen ||
        (typeof ngDialog.getOpenDialogs === "function" &&
          ngDialog.getOpenDialogs().length > 0);

      const openDialogConfirm = (opts) => {
        modalOpen = true;
        return ngDialog
          .openConfirm({
            preCloseCallback: preventDismissWhileLoading,
            ...opts,
          })
          .finally(() => {
            modalOpen = false;
          });
      };

      const openDialog = (opts) => {
        modalOpen = true;
        const dialog = ngDialog.open({
          preCloseCallback: preventDismissWhileLoading,
          ...opts,
        });
        $q.when(dialog?.closePromise).finally(() => {
          modalOpen = false;
        });
        return dialog;
      };

      const ensureCanReauth = ({ requirePasskey = false } = {}) => {
        if (requirePasskey || !this.hasPassword) {
          if (!this.passkeySupported) {
            this.error = "PASSKEYS_NOT_SUPPORTED";
            scrollToFeedback();
            return false;
          }
          if (this.passkeys.length < 1) {
            this.error =
              requirePasskey && this.hasPassword
                ? "PASSKEY_REQUIRED_TO_REMOVE_PASSWORD"
                : "PASSKEY_SIGNIN_FAILED";
            scrollToFeedback();
            return false;
          }
        }
        return true;
      };

      const handleError = (err, fallbackKey = "INTERNAL_ERROR") => {
        const code = err?.data?.errorMessage;
        if (code === "stepUpRequired") {
          clearStepUpCache();
          this.error = "STEP_UP_EXPIRED";
        } else {
          this.error = mapSecurityErrorKey(err, fallbackKey, Passkey);
        }
        scrollToFeedback();
      };

      this.isBusy = () => Boolean(this.addingPasskey || hasOpenModal());

      const loadSecurity = ({ preserveFeedback = false } = {}) => {
        const seq = ++loadSeq;
        this.loading = true;
        this.loadFailed = false;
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
        openDialogConfirm({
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
        }).then((res) => {
          cacheStepUp(res);
          return res;
        });

      // Open a native danger confirmation modal with unified reauth inside the
      // same dialog. The modal stays open (spinning its submit button) until
      // reauth and the destructive action both finish.
      const openReauthDangerModal = ({
        titleKey,
        messageKey,
        messageValues = {},
        confirmKey,
        requirePasskey = false,
        onConfirm,
        onDetachedSuccess,
        treat404AsPasskeyNotFound = false,
      }) => {
        const hasPassword = this.hasPassword;
        const passkeyAvailable = canUsePasskey();

        return openDialogConfirm({
          template: confirmDangerActionHtml,
          controllerAs: "dangerCtrl",
          closeByNavigation: true,
          className:
            "ngdialog-theme-default ngdialog-theme-default--danger modal",
          controller: [
            "$scope",
            function ($dialogScope) {
              let modalDestroyed = false;
              this.titleKey = titleKey;
              this.messageKey = messageKey;
              this.messageValues = messageValues;
              this.confirmKey = confirmKey;
              this.hasPassword = hasPassword;
              this.canUsePasskey = passkeyAvailable;
              this.requirePasskey = requirePasskey;
              this.method =
                requirePasskey || !hasPassword || passkeyAvailable
                  ? "passkey"
                  : "current";
              this.currentPassword = "";
              this.loading = false;
              this.error = null;

              this.submit = () => {
                if (this.loading) return;
                const usePasskey =
                  requirePasskey || !hasPassword || this.method === "passkey";
                if (!usePasskey && !this.currentPassword) return;

                let stepUpDone = false;
                this.loading = true;
                this.error = null;

                const stepUpPromise = usePasskey
                  ? Passkey.stepUpWithPasskey()
                  : Passkey.stepUpWithPassword(this.currentPassword);

                return stepUpPromise
                  .then((res) => {
                    if (modalDestroyed) return;
                    stepUpDone = true;
                    return onConfirm(res.stepUpToken).then((data) => {
                      clearStepUpCache();
                      if (!modalDestroyed) {
                        $dialogScope.confirm(data);
                      } else if (!destroyed && onDetachedSuccess) {
                        onDetachedSuccess(data);
                      }
                    });
                  })
                  .catch((err) => {
                    if (modalDestroyed || Passkey.isUserCanceledError(err)) {
                      return;
                    }
                    const code = err?.data?.errorMessage;
                    if (
                      code === "passkeyNotFound" ||
                      (stepUpDone &&
                        treat404AsPasskeyNotFound &&
                        err?.status === 404)
                    ) {
                      $dialogScope.confirm({ passkeyNotFound: true });
                      return;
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
        });
      };

      // Step-up flow for Add passkey (which runs a WebAuthn registration
      // ceremony itself, so caching the step-up token enables 1-click Safari
      // retry if WebKit drops transient activation after step-up).
      this.addPasskey = () => {
        if (this.isBusy()) return;
        resetFeedback();

        const runRegister = (stepUpToken, freshStepUp) => {
          this.error = null;
          this.addingPasskey = true;
          return $q
            .when(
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
                    if (freshStepUp && hasValidStepUp()) {
                      this.successMessage = "STEP_UP_READY_CREATE_PASSKEY";
                    }
                    return;
                  }
                  handleError(err, "PASSKEY_ADD_ERROR");
                }),
            )
            .finally(() => {
              if (!destroyed) this.addingPasskey = false;
            });
        };

        const fallbackToPasswordModal = () =>
          openPasswordStepUpModal().then(
            (res) =>
              destroyed ? undefined : runRegister(res.stepUpToken, true),
            () => {},
          );

        if (hasValidStepUp()) {
          return runRegister(stepUpCache.token, false);
        }

        if (!this.hasPassword || canUsePasskey()) {
          if (!ensureCanReauth({ requirePasskey: !this.hasPassword })) {
            return $q.when();
          }

          this.addingPasskey = true;
          return Passkey.stepUpWithPasskey().then(
            (res) => {
              if (destroyed) return;
              cacheStepUp(res);
              // Keep addingPasskey continuously true across step-up + register.
              return runRegister(res.stepUpToken, true);
            },
            (err) => {
              if (destroyed) return;
              this.addingPasskey = false;
              if (Passkey.isUserCanceledError(err)) {
                if (this.hasPassword) return fallbackToPasswordModal();
                return;
              }
              handleError(err, "PASSKEY_ADD_ERROR");
              const isRateLimited =
                err?.status === 429 ||
                err?.data?.errorMessage === "accountLocked";
              if (this.hasPassword && !isRateLimited) {
                return fallbackToPasswordModal();
              }
            },
          );
        }

        return fallbackToPasswordModal();
      };

      this.openRenameModal = (passkey) => {
        if (this.isBusy()) return;
        resetFeedback();

        const applyRename = (data) => {
          if (destroyed || !data) return;
          if (data.passkeyNotFound) {
            this.error = "PASSKEY_NOT_FOUND";
            scrollToFeedback();
            loadSecurity({ preserveFeedback: true });
            return;
          }
          this.passkeys = data.passkeys || [];
          this.successMessage = "PASSKEY_RENAMED";
        };

        return openDialogConfirm({
          template: renamePasskeyHtml,
          controllerAs: "renamePasskeyCtrl",
          closeByNavigation: true,
          controller: [
            "$scope",
            function ($dialogScope) {
              let modalDestroyed = false;
              this.name = passkey.name;
              this.loading = false;
              this.error = null;

              this.submit = () => {
                const trimmed = (this.name || "").trim();
                if (this.loading || !trimmed) return;
                this.loading = true;
                this.error = null;

                return Passkey.rename(passkey.id, trimmed)
                  .then((data) => {
                    if (!modalDestroyed) {
                      $dialogScope.confirm(data);
                    } else {
                      applyRename(data);
                    }
                  })
                  .catch((err) => {
                    if (modalDestroyed) return;
                    const code = err?.data?.errorMessage;
                    if (code === "passkeyNotFound" || err?.status === 404) {
                      $dialogScope.confirm({ passkeyNotFound: true });
                      return;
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
              });
            },
          ],
        }).then(applyRename, () => {});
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

        const reason = cannotRemovePasskeyReason();
        if (reason) {
          this.error = reason;
          scrollToFeedback();
          return;
        }

        const applyRemove = (data) => {
          if (destroyed || !data) return;
          if (data.passkeyNotFound) {
            this.error = "PASSKEY_NOT_FOUND";
            scrollToFeedback();
            loadSecurity({ preserveFeedback: true });
            return;
          }
          this.hasPassword = Boolean(data.hasPassword);
          this.passkeys = data.passkeys || [];
          this.successMessage = "PASSKEY_REMOVED";
        };

        return openReauthDangerModal({
          titleKey: "REMOVE_PASSKEY_TITLE",
          messageKey: "REMOVE_PASSKEY_CONFIRM_MESSAGE",
          messageValues: { name: passkey.name },
          confirmKey: "REMOVE",
          requirePasskey: !this.hasPassword,
          treat404AsPasskeyNotFound: true,
          onConfirm: (stepUpToken) =>
            Passkey.remove(passkey.id, { stepUpToken }),
          onDetachedSuccess: applyRemove,
        }).then(applyRemove, () => {});
      };

      this.openPasswordModal = () => {
        if (this.isBusy()) return;
        resetFeedback();

        if (!this.hasPassword && !ensureCanReauth({ requirePasskey: true })) {
          return;
        }

        const hasPassword = this.hasPassword;
        const passkeyAvailable = canUsePasskey();

        const applyPasswordUpdate = (data) => {
          if (destroyed || !data) return;
          this.hasPassword = Boolean(data.hasPassword);
          this.passkeys = data.passkeys || this.passkeys;
          this.successMessage = "PASSWORD_SAVED";
        };

        return openDialogConfirm({
          template: changePasswordHtml,
          controllerAs: "changePasswordCtrl",
          closeByNavigation: true,
          controller: [
            "$scope",
            function ($dialogScope) {
              let modalDestroyed = false;
              this.hasPassword = hasPassword;
              this.canUsePasskey = passkeyAvailable;
              this.method =
                !hasPassword || passkeyAvailable ? "passkey" : "current";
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
                    if (!data) return;
                    if (!modalDestroyed) {
                      $dialogScope.confirm(data);
                    } else {
                      applyPasswordUpdate(data);
                    }
                  });

                let promise;
                if (!usePasskeyReauth) {
                  promise = persist({
                    newPassword: this.newPassword,
                    currentPassword: this.currentPassword,
                  });
                } else {
                  promise = Passkey.stepUpWithPasskey().then((res) => {
                    if (modalDestroyed) return;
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
        }).then(applyPasswordUpdate, () => {});
      };

      this.removePassword = () => {
        if (this.isBusy() || !this.hasPassword) return;
        resetFeedback();

        if (this.passkeys.length < 1) {
          this.error = "PASSKEY_REQUIRED_TO_REMOVE_PASSWORD";
          scrollToFeedback();
          return;
        }
        if (!ensureCanReauth({ requirePasskey: true })) return;

        const applyRemovePassword = (data) => {
          if (destroyed || !data) return;
          this.hasPassword = Boolean(data.hasPassword);
          this.passkeys = data.passkeys || this.passkeys;
          this.successMessage = "PASSWORD_REMOVED";
        };

        return openReauthDangerModal({
          titleKey: "REMOVE_PASSWORD_TITLE",
          messageKey: "CONFIRM_REMOVE_PASSWORD",
          confirmKey: "REMOVE_PASSWORD",
          requirePasskey: true,
          onConfirm: (stepUpToken) => Passkey.removePassword({ stepUpToken }),
          onDetachedSuccess: applyRemovePassword,
        }).then(applyRemovePassword, () => {});
      };

      this.changeEmail = () => {
        if (this.loading || this.loadFailed || this.isBusy()) return;
        resetFeedback();

        if (!ensureCanReauth()) return;

        const hasPassword = this.hasPassword;
        const passkeyAvailable = canUsePasskey();

        openDialog({
          template: requestChangeEmailHtml,
          controller: "requestChangeEmailCtrl as requestChangeEmailCtrl",
          closeByNavigation: true,
          resolve: {
            currentEmail: () => $scope.userCtrl?.email,
            hasPassword: () => hasPassword,
            canUsePasskey: () => passkeyAvailable,
          },
        });
      };

      this.deleteAccount = () => {
        if (this.loading || this.loadFailed || this.isBusy()) return;
        resetFeedback();

        if (!ensureCanReauth()) return;

        const hasPassword = this.hasPassword;
        const passkeyAvailable = canUsePasskey();
        const userCtrl = $scope.userCtrl;

        return openDialogConfirm({
          template: deleteAccountHtml,
          controllerAs: "deleteAccountCtrl",
          closeByNavigation: true,
          className:
            "ngdialog-theme-default ngdialog-theme-default--danger modal",
          controller: [
            "$scope",
            "$translate",
            function ($dialogScope, $translate) {
              let modalDestroyed = false;
              this.confirmText = "";
              this.hasPassword = hasPassword;
              this.canUsePasskey = passkeyAvailable;
              this.method =
                !hasPassword || passkeyAvailable ? "passkey" : "current";
              this.currentPassword = "";
              this.loading = false;
              this.error = null;

              const finishSignOut = () => {
                const logoutPromise = userCtrl?.logout
                  ? userCtrl.logout()
                  : $q.when();
                return $q.when(logoutPromise).catch(() => {
                  if (userCtrl) {
                    userCtrl.email = null;
                    userCtrl.subscription = null;
                    userCtrl.source = null;
                    userCtrl.isFree = true;
                  }
                  return $state.go("user.budget");
                });
              };

              this.submit = () => {
                const expectedPhrase = $translate.instant(
                  "DELETE_ACCOUNT_CONFIRM_PHRASE",
                );
                if (this.loading || this.confirmText !== expectedPhrase) {
                  return;
                }
                const usePasskey = !hasPassword || this.method === "passkey";
                if (!usePasskey && !this.currentPassword) return;

                this.loading = true;
                this.error = null;

                const stepUpPromise = usePasskey
                  ? Passkey.stepUpWithPasskey()
                  : Passkey.stepUpWithPassword(this.currentPassword);

                return stepUpPromise
                  .then(({ stepUpToken }) => {
                    if (modalDestroyed) return;
                    return User.deleteAccount({ stepUpToken }).then((res) => {
                      clearStepUpCache();
                      if (res?.signal) {
                        Passkey.syncSignals(res.signal, {
                          updateUserDetails: false,
                          syncCredentials: true,
                        });
                      }
                      return finishSignOut().then(() => {
                        if (!modalDestroyed) {
                          $dialogScope.confirm(res);
                        }
                      });
                    });
                  })
                  .catch((err) => {
                    if (modalDestroyed || Passkey.isUserCanceledError(err)) {
                      return;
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
        }).catch(() => {});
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
