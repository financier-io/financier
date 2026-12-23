angular
  .module("financier")
  .controller("manageSecurityCtrl", function (Passkey, $scope) {
    this.passkeySupported = Passkey.isSupported();
    this.loading = true;
    this.loadFailed = false;
    this.error = null;
    this.successMessage = null;
    this.hasPassword = true;
    this.passkeys = [];

    this.newPasskeyName = "";
    this.addingPasskey = false;
    this.editingId = null;
    this.editingName = "";
    this.savingRename = false;
    this.confirmRemoveId = null;
    this.removingId = null;

    this.showStepUpPrompt = false;
    this.stepUpAllowPasskey = false;
    this.stepUpPassword = "";
    this.verifyingStepUp = false;
    this.readyToCreatePasskey = false;

    this.showPasswordForm = false;
    this.confirmRemovePassword = false;
    this.passwordMethod = "current";
    this.currentPassword = "";
    this.newPassword = "";
    this.savingPassword = false;
    this.removingPassword = false;

    let destroyed = false;
    let cachedStepUpToken = null;
    let cachedStepUpMethod = null;
    let cachedStepUpExpiresAt = 0;
    let pendingStepUpAction = null;

    const resetFeedback = () => {
      this.error = null;
      this.successMessage = null;
    };

    const clearStepUpCache = () => {
      cachedStepUpToken = null;
      cachedStepUpMethod = null;
      cachedStepUpExpiresAt = 0;
    };

    const hasValidStepUp = (requirePasskey = false) => {
      if (!cachedStepUpToken || Date.now() >= cachedStepUpExpiresAt) {
        return false;
      }
      if (requirePasskey && cachedStepUpMethod !== "passkey") {
        return false;
      }
      return true;
    };

    const cacheStepUp = (res) => {
      cachedStepUpToken = res.stepUpToken;
      cachedStepUpMethod = res.method;
      const ttlMs = ((res.expiresIn || 300) - 10) * 1000;
      cachedStepUpExpiresAt = Date.now() + Math.max(ttlMs, 10000);
    };

    this.cancelStepUpPrompt = () => {
      this.showStepUpPrompt = false;
      this.stepUpAllowPasskey = false;
      this.stepUpPassword = "";
      pendingStepUpAction = null;
    };

    this.cancelReadyToCreatePasskey = () => {
      this.readyToCreatePasskey = false;
    };

    this.isBusy = () =>
      Boolean(
        this.addingPasskey ||
        this.savingRename ||
        this.removingId ||
        this.savingPassword ||
        this.removingPassword ||
        this.verifyingStepUp,
      );

    const loadSecurity = ({ preserveFeedback = false } = {}) => {
      this.loading = true;
      this.loadFailed = false;
      this.cancelStepUpPrompt();
      this.readyToCreatePasskey = false;
      this.confirmRemoveId = null;
      this.confirmRemovePassword = false;
      if (!preserveFeedback) {
        resetFeedback();
      }

      return Passkey.getSecurity()
        .then((data) => {
          if (destroyed) return;
          this.hasPassword = Boolean(data.hasPassword);
          this.passkeys = data.passkeys || [];
        })
        .catch(() => {
          if (destroyed) return;
          this.loadFailed = true;
          this.error = "PASSKEY_LOAD_ERROR";
        })
        .finally(() => {
          if (!destroyed) {
            this.loading = false;
          }
        });
    };

    this.retryLoad = () => loadSecurity();
    loadSecurity();

    this.canRemovePasskey = () => {
      return (
        this.hasPassword || (this.passkeys.length > 1 && this.passkeySupported)
      );
    };

    // Obtain a short-lived step-up token via passkey or current password.
    // - Hybrid accounts (!requirePasskey && hasPassword) always get the choice
    //   of passkey OR current password so a lost/unavailable passkey never
    //   locks out passkey management.
    // - Passkey creation sets deferToClick: true so navigator.credentials.create
    //   always starts from a fresh direct click gesture (Safari/iOS WebKit
    //   expires user activation across an async step-up ceremony).
    const withStepUp = (
      {
        requirePasskey = false,
        busyFlag,
        busyValue = true,
        idleValue = false,
        deferToClick = false,
      },
      actionFn,
      onError,
    ) => {
      if (hasValidStepUp(requirePasskey)) {
        return actionFn(cachedStepUpToken);
      }

      const canUsePasskey = this.passkeySupported && this.passkeys.length > 0;
      if (requirePasskey || !this.hasPassword) {
        if (!this.passkeySupported) {
          this.error = "PASSKEYS_NOT_SUPPORTED";
          return;
        }
        if (this.passkeys.length < 1) {
          this.error = "PASSKEY_REQUIRED_TO_REMOVE_PASSWORD";
          return;
        }
        this[busyFlag] = busyValue;
        return Passkey.stepUpWithPasskey()
          .then((res) => {
            if (destroyed) return;
            cacheStepUp(res);
            if (deferToClick) {
              this.readyToCreatePasskey = true;
              return;
            }
            return actionFn(res.stepUpToken);
          })
          .catch((err) => {
            if (destroyed || Passkey.isUserCanceledError(err)) return;
            onError(err);
          })
          .finally(() => {
            if (!destroyed) {
              this[busyFlag] = idleValue;
            }
          });
      }

      // Account has a password (password-only or hybrid): prompt inline with
      // both passkey (when available) and current-password fallback.
      this.showStepUpPrompt = true;
      this.stepUpAllowPasskey = canUsePasskey;
      this.stepUpPassword = "";
      pendingStepUpAction = {
        busyFlag,
        busyValue,
        idleValue,
        deferToClick,
        actionFn,
        onError,
      };
      return;
    };

    this.submitStepUpPasskey = () => {
      if (
        this.verifyingStepUp ||
        !pendingStepUpAction ||
        !this.stepUpAllowPasskey
      ) {
        return;
      }
      resetFeedback();
      this.verifyingStepUp = true;

      return Passkey.stepUpWithPasskey()
        .then((res) => {
          if (destroyed) return;
          cacheStepUp(res);
          const next = pendingStepUpAction;
          this.cancelStepUpPrompt();
          this.verifyingStepUp = false;
          if (next.deferToClick) {
            this.readyToCreatePasskey = true;
            return;
          }
          return next.actionFn(res.stepUpToken);
        })
        .catch((err) => {
          if (destroyed || Passkey.isUserCanceledError(err)) return;
          if (pendingStepUpAction?.onError) {
            pendingStepUpAction.onError(err);
          } else {
            this.error = "PASSKEY_SIGNIN_FAILED";
          }
        })
        .finally(() => {
          if (!destroyed) {
            this.verifyingStepUp = false;
          }
        });
    };

    this.submitStepUpPassword = () => {
      if (
        this.verifyingStepUp ||
        !this.stepUpPassword ||
        !pendingStepUpAction
      ) {
        return;
      }
      resetFeedback();
      this.verifyingStepUp = true;

      return Passkey.stepUpWithPassword(this.stepUpPassword)
        .then((res) => {
          if (destroyed) return;
          cacheStepUp(res);
          const next = pendingStepUpAction;
          this.cancelStepUpPrompt();
          this.verifyingStepUp = false;
          if (next.deferToClick) {
            this.readyToCreatePasskey = true;
            return;
          }
          return next.actionFn(res.stepUpToken);
        })
        .catch((err) => {
          if (destroyed) return;
          if (
            err?.status === 429 ||
            err?.data?.errorMessage === "accountLocked"
          ) {
            this.error = "TOO_MANY_ACCOUNT_REQUESTS";
          } else if (err?.data?.errorMessage === "invalidCurrentPassword") {
            this.error = "INVALID_CURRENT_PASSWORD";
          } else {
            this.error = "INTERNAL_ERROR";
          }
        })
        .finally(() => {
          if (!destroyed) {
            this.verifyingStepUp = false;
          }
        });
    };

    this.addPasskey = () => {
      if (this.isBusy()) return;
      resetFeedback();
      this.cancelStepUpPrompt();
      this.confirmRemoveId = null;
      this.confirmRemovePassword = false;

      const handleAddError = (err) => {
        if (err?.data?.errorMessage === "stepUpRequired") {
          clearStepUpCache();
          this.readyToCreatePasskey = false;
          this.error = "STEP_UP_EXPIRED";
        } else if (err?.status === 429) {
          this.error = "TOO_MANY_ACCOUNT_REQUESTS";
        } else if (Passkey.isAlreadyRegisteredError(err)) {
          this.error = "PASSKEY_ALREADY_REGISTERED";
        } else if (Passkey.isUnsupportedAuthenticatorError(err)) {
          this.error = "PASSKEY_AUTHENTICATOR_UNSUPPORTED";
        } else if (err?.data?.errorMessage === "passkeyLimitReached") {
          this.error = "PASSKEY_LIMIT_REACHED";
        } else {
          this.error = "PASSKEY_ADD_ERROR";
        }
      };

      return withStepUp(
        {
          requirePasskey: false,
          busyFlag: "addingPasskey",
          deferToClick: true,
        },
        (stepUpToken) => {
          this.readyToCreatePasskey = false;
          this.addingPasskey = true;
          return Passkey.register({
            name: (this.newPasskeyName || "").trim(),
            stepUpToken,
          })
            .then((data) => {
              if (destroyed) return;
              this.hasPassword = Boolean(data.hasPassword);
              this.passkeys = data.passkeys || [];
              this.newPasskeyName = "";
              this.successMessage = "PASSKEY_ADDED";
            })
            .catch((err) => {
              if (destroyed || Passkey.isUserCanceledError(err)) return;
              handleAddError(err);
            })
            .finally(() => {
              if (!destroyed) {
                this.addingPasskey = false;
              }
            });
        },
        handleAddError,
      );
    };

    this.startRename = (passkey) => {
      if (this.isBusy()) return;
      resetFeedback();
      this.cancelStepUpPrompt();
      this.readyToCreatePasskey = false;
      this.confirmRemoveId = null;
      this.confirmRemovePassword = false;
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
          this.editingId = null;
          this.editingName = "";
          this.successMessage = "PASSKEY_RENAMED";
        })
        .catch((err) => {
          if (destroyed) return;
          if (
            err?.status === 404 ||
            err?.data?.errorMessage === "passkeyNotFound"
          ) {
            this.editingId = null;
            this.editingName = "";
            this.error = "PASSKEY_NOT_FOUND";
            loadSecurity({ preserveFeedback: true });
          } else {
            this.error =
              err?.status === 429
                ? "TOO_MANY_ACCOUNT_REQUESTS"
                : "INTERNAL_ERROR";
          }
        })
        .finally(() => {
          if (!destroyed) {
            this.savingRename = false;
          }
        });
    };

    this.requestRemovePasskey = (passkey) => {
      if (!this.canRemovePasskey() || this.isBusy()) return;
      resetFeedback();
      this.cancelStepUpPrompt();
      this.readyToCreatePasskey = false;
      this.confirmRemovePassword = false;
      this.editingId = null;
      this.confirmRemoveId = passkey.id;
    };

    this.cancelRemovePasskey = () => {
      this.confirmRemoveId = null;
    };

    this.removePasskey = (passkey) => {
      if (!this.canRemovePasskey() || this.isBusy()) return;
      resetFeedback();
      this.cancelStepUpPrompt();
      this.readyToCreatePasskey = false;

      const handleRemoveError = (err) => {
        if (err?.data?.errorMessage === "stepUpRequired") {
          clearStepUpCache();
          this.error = "STEP_UP_EXPIRED";
        } else if (err?.status === 429) {
          this.error = "TOO_MANY_ACCOUNT_REQUESTS";
        } else if (err?.data?.errorMessage === "cannotRemoveLastAuthMethod") {
          this.error = "PASSKEY_CANNOT_REMOVE_LAST";
        } else if (err?.data?.errorMessage === "passkeyVerificationFailed") {
          this.error = "PASSKEY_SIGNIN_FAILED";
        } else if (
          err?.status === 404 ||
          err?.data?.errorMessage === "passkeyNotFound"
        ) {
          this.confirmRemoveId = null;
          this.error = "PASSKEY_NOT_FOUND";
          loadSecurity({ preserveFeedback: true });
        } else {
          this.error = "INTERNAL_ERROR";
        }
      };

      return withStepUp(
        {
          requirePasskey: !this.hasPassword,
          busyFlag: "removingId",
          busyValue: passkey.id,
          idleValue: null,
        },
        (stepUpToken) => {
          this.removingId = passkey.id;
          return Passkey.remove(passkey.id, { stepUpToken })
            .then((data) => {
              if (destroyed) return;
              this.hasPassword = Boolean(data.hasPassword);
              this.passkeys = data.passkeys || [];
              this.confirmRemoveId = null;
              if (this.editingId === passkey.id) {
                this.cancelRename();
              }
              if (this.passkeys.length === 0 && this.hasPassword) {
                this.passwordMethod = "current";
              }
              if (!this.hasPassword) {
                clearStepUpCache();
              }
              this.successMessage = "PASSKEY_REMOVED";
            })
            .catch((err) => {
              if (destroyed || Passkey.isUserCanceledError(err)) return;
              handleRemoveError(err);
            })
            .finally(() => {
              if (!destroyed) {
                this.removingId = null;
              }
            });
        },
        handleRemoveError,
      );
    };

    this.openPasswordForm = () => {
      if (this.isBusy()) return;
      resetFeedback();
      this.cancelStepUpPrompt();
      this.readyToCreatePasskey = false;
      this.confirmRemoveId = null;
      this.confirmRemovePassword = false;
      this.showPasswordForm = true;
      this.currentPassword = "";
      this.newPassword = "";
      this.passwordMethod =
        !this.hasPassword || (this.passkeySupported && this.passkeys.length > 0)
          ? "passkey"
          : "current";
    };

    this.cancelPasswordForm = () => {
      this.showPasswordForm = false;
      this.currentPassword = "";
      this.newPassword = "";
    };

    this.requestRemovePassword = () => {
      if (this.isBusy() || !this.hasPassword || this.passkeys.length < 1) {
        return;
      }
      resetFeedback();
      this.cancelStepUpPrompt();
      this.readyToCreatePasskey = false;
      this.confirmRemoveId = null;
      this.showPasswordForm = false;
      this.confirmRemovePassword = true;
    };

    this.cancelRemovePassword = () => {
      this.confirmRemovePassword = false;
    };

    this.savePassword = () => {
      if (this.isBusy() || !this.newPassword || this.newPassword.length < 6) {
        return;
      }
      const usePasskeyReauth =
        !this.hasPassword || this.passwordMethod === "passkey";
      if (!usePasskeyReauth && !this.currentPassword) {
        return;
      }

      resetFeedback();
      this.savingPassword = true;

      const action = usePasskeyReauth
        ? hasValidStepUp(true)
          ? Passkey.setPassword({
              newPassword: this.newPassword,
              stepUpToken: cachedStepUpToken,
            })
          : Passkey.stepUpWithPasskey().then((res) => {
              if (destroyed) return;
              return Passkey.setPassword({
                newPassword: this.newPassword,
                stepUpToken: res.stepUpToken,
              });
            })
        : Passkey.setPassword({
            newPassword: this.newPassword,
            currentPassword: this.currentPassword,
          });

      return action
        .then((data) => {
          if (destroyed || !data) return;
          clearStepUpCache();
          this.hasPassword = Boolean(data.hasPassword);
          this.passkeys = data.passkeys || this.passkeys;
          this.showPasswordForm = false;
          this.currentPassword = "";
          this.newPassword = "";
          this.successMessage = "PASSWORD_SAVED";
        })
        .catch((err) => {
          if (destroyed || Passkey.isUserCanceledError(err)) {
            return;
          }
          if (err?.data?.errorMessage === "stepUpRequired") {
            clearStepUpCache();
            this.error = "STEP_UP_EXPIRED";
          } else if (
            err?.status === 429 ||
            err?.data?.errorMessage === "accountLocked"
          ) {
            this.error = "TOO_MANY_ACCOUNT_REQUESTS";
          } else if (err?.data?.errorMessage === "invalidCurrentPassword") {
            this.error = "INVALID_CURRENT_PASSWORD";
          } else if (err?.data?.errorMessage === "passkeyVerificationFailed") {
            this.error = "PASSKEY_SIGNIN_FAILED";
          } else {
            this.error = "INTERNAL_ERROR";
          }
        })
        .finally(() => {
          if (!destroyed) {
            this.savingPassword = false;
          }
        });
    };

    this.removePassword = () => {
      if (this.isBusy() || !this.hasPassword || this.passkeys.length < 1) {
        return;
      }
      resetFeedback();
      this.cancelStepUpPrompt();
      this.readyToCreatePasskey = false;

      const handleError = (err) => {
        if (err?.data?.errorMessage === "stepUpRequired") {
          clearStepUpCache();
          this.error = "STEP_UP_EXPIRED";
        } else if (err?.status === 429) {
          this.error = "TOO_MANY_ACCOUNT_REQUESTS";
        } else if (
          err?.data?.errorMessage === "passkeyRequiredToRemovePassword"
        ) {
          this.error = "PASSKEY_REQUIRED_TO_REMOVE_PASSWORD";
        } else if (err?.data?.errorMessage === "passkeyVerificationFailed") {
          this.error = "PASSKEY_SIGNIN_FAILED";
        } else {
          this.error = "INTERNAL_ERROR";
        }
      };

      return withStepUp(
        { requirePasskey: true, busyFlag: "removingPassword" },
        (stepUpToken) => {
          this.removingPassword = true;
          return Passkey.removePassword({ stepUpToken })
            .then((data) => {
              if (destroyed) return;
              clearStepUpCache();
              this.hasPassword = Boolean(data.hasPassword);
              this.passkeys = data.passkeys || this.passkeys;
              this.showPasswordForm = false;
              this.confirmRemovePassword = false;
              this.successMessage = "PASSWORD_REMOVED";
            })
            .catch((err) => {
              if (destroyed || Passkey.isUserCanceledError(err)) return;
              handleError(err);
            })
            .finally(() => {
              if (!destroyed) {
                this.removingPassword = false;
              }
            });
        },
        handleError,
      );
    };

    $scope.$on("$destroy", () => {
      destroyed = true;
      Passkey.cancelPending();
    });
  });
