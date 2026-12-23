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

    this.addingPasskey = false;
    this.editingId = null;
    this.editingName = "";
    this.savingRename = false;
    this.confirmRemoveId = null;
    this.removingId = null;

    this.showStepUpPrompt = false;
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
    let stepUpCache = null;
    let pendingStepUp = null;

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

    const closeTransientPanels = ({
      keepConfirm = false,
      keepPasswordForm = false,
      keepRename = false,
    } = {}) => {
      this.showStepUpPrompt = false;
      this.stepUpPassword = "";
      pendingStepUp = null;
      this.readyToCreatePasskey = false;
      if (!keepConfirm) {
        this.confirmRemoveId = null;
        this.confirmRemovePassword = false;
      }
      if (!keepPasswordForm) {
        this.showPasswordForm = false;
        this.currentPassword = "";
        this.newPassword = "";
      }
      if (!keepRename) {
        this.editingId = null;
        this.editingName = "";
      }
    };

    const handleError = (
      err,
      fallbackKey = "INTERNAL_ERROR",
      { treat404AsPasskeyNotFound = false } = {},
    ) => {
      const code = err?.data?.errorMessage;
      if (code === "stepUpRequired") {
        clearStepUpCache();
        this.readyToCreatePasskey = false;
        this.error = "STEP_UP_EXPIRED";
      } else if (err?.status === 429 || code === "accountLocked") {
        this.error = "TOO_MANY_ACCOUNT_REQUESTS";
      } else if (code === "invalidCurrentPassword") {
        this.error = "INVALID_CURRENT_PASSWORD";
      } else if (code === "passkeyVerificationFailed") {
        this.error = "PASSKEY_SIGNIN_FAILED";
      } else if (code === "cannotRemoveLastAuthMethod") {
        this.error = "PASSKEY_CANNOT_REMOVE_LAST";
      } else if (code === "passkeyRequiredToRemovePassword") {
        this.error = "PASSKEY_REQUIRED_TO_REMOVE_PASSWORD";
      } else if (code === "passkeyLimitReached") {
        this.error = "PASSKEY_LIMIT_REACHED";
      } else if (
        code === "passkeyNotFound" ||
        (treat404AsPasskeyNotFound && err?.status === 404)
      ) {
        this.editingId = null;
        this.editingName = "";
        this.confirmRemoveId = null;
        this.error = "PASSKEY_NOT_FOUND";
        loadSecurity({ preserveFeedback: true });
      } else if (Passkey.isAlreadyRegisteredError(err)) {
        this.error = "PASSKEY_ALREADY_REGISTERED";
      } else if (Passkey.isUnsupportedAuthenticatorError(err)) {
        this.error = "PASSKEY_AUTHENTICATOR_UNSUPPORTED";
      } else {
        this.error = fallbackKey;
      }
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

    this.cancelStepUpPrompt = () => {
      this.showStepUpPrompt = false;
      this.stepUpPassword = "";
      pendingStepUp = null;
    };

    this.cancelReadyToCreatePasskey = () => {
      this.readyToCreatePasskey = false;
    };

    const loadSecurity = ({ preserveFeedback = false } = {}) => {
      this.loading = true;
      this.loadFailed = false;
      closeTransientPanels();
      if (!preserveFeedback) resetFeedback();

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
          if (!destroyed) this.loading = false;
        });
    };

    this.retryLoad = () => loadSecurity();
    loadSecurity();

    const promptPasswordStepUp = (actionFn) => {
      this.confirmRemoveId = null;
      this.showStepUpPrompt = true;
      this.stepUpPassword = "";
      pendingStepUp = actionFn;
    };

    // Reuse cached step-up token, try passkey step-up directly when available
    // (falling back to inline password on hybrid accounts if canceled or
    // unavailable), or prompt for current password on password-only accounts.
    const withStepUp = (
      {
        requirePasskey = false,
        busyFlag,
        busyValue = true,
        idleValue = false,
        fallbackError = "INTERNAL_ERROR",
      },
      actionFn,
    ) => {
      if (hasValidStepUp(requirePasskey)) {
        return actionFn(stepUpCache.token, { freshStepUp: false });
      }

      const canUsePasskey = this.passkeySupported && this.passkeys.length > 0;
      if (requirePasskey || !this.hasPassword || canUsePasskey) {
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
            this[busyFlag] = idleValue;
            return actionFn(res.stepUpToken, { freshStepUp: true });
          })
          .catch((err) => {
            if (destroyed) return;
            if (Passkey.isUserCanceledError(err)) {
              if (!requirePasskey && this.hasPassword) {
                promptPasswordStepUp(actionFn);
              }
              return;
            }
            handleError(err, fallbackError);
            const isRateLimited =
              err?.status === 429 ||
              err?.data?.errorMessage === "accountLocked";
            if (!requirePasskey && this.hasPassword && !isRateLimited) {
              promptPasswordStepUp(actionFn);
            }
          })
          .finally(() => {
            if (!destroyed && this[busyFlag] === busyValue) {
              this[busyFlag] = idleValue;
            }
          });
      }

      promptPasswordStepUp(actionFn);
    };

    this.submitStepUpPassword = () => {
      if (this.verifyingStepUp || !this.stepUpPassword || !pendingStepUp) {
        return;
      }
      resetFeedback();
      this.verifyingStepUp = true;

      return Passkey.stepUpWithPassword(this.stepUpPassword)
        .then((res) => {
          if (destroyed) return;
          cacheStepUp(res);
          const next = pendingStepUp;
          this.cancelStepUpPrompt();
          this.verifyingStepUp = false;
          return next(res.stepUpToken, { freshStepUp: true });
        })
        .catch((err) => {
          if (!destroyed) {
            handleError(err);
          }
        })
        .finally(() => {
          if (!destroyed) this.verifyingStepUp = false;
        });
    };

    this.addPasskey = () => {
      if (this.isBusy()) return;
      resetFeedback();
      closeTransientPanels();

      return withStepUp(
        { busyFlag: "addingPasskey", fallbackError: "PASSKEY_ADD_ERROR" },
        (stepUpToken, { freshStepUp = false } = {}) => {
          this.addingPasskey = true;
          return Passkey.register({ stepUpToken })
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
                // offer a 1-tap retry using the cached step-up token.
                if (freshStepUp && hasValidStepUp(false)) {
                  this.readyToCreatePasskey = true;
                }
                return;
              }
              handleError(err, "PASSKEY_ADD_ERROR");
            })
            .finally(() => {
              if (!destroyed) this.addingPasskey = false;
            });
        },
      );
    };

    this.startRename = (passkey) => {
      if (this.isBusy()) return;
      resetFeedback();
      closeTransientPanels({ keepRename: true });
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
            handleError(err);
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

    this.requestRemovePasskey = (passkey) => {
      if (this.isBusy()) return;
      resetFeedback();
      closeTransientPanels();
      this.editingId = null;
      const reason = cannotRemovePasskeyReason();
      if (reason) {
        this.error = reason;
        return;
      }
      this.confirmRemoveId = passkey.id;
    };

    this.cancelRemovePasskey = () => {
      this.confirmRemoveId = null;
    };

    this.removePasskey = (passkey) => {
      if (this.isBusy()) return;
      const reason = cannotRemovePasskeyReason();
      if (reason) {
        this.confirmRemoveId = null;
        this.error = reason;
        return;
      }
      resetFeedback();
      closeTransientPanels({ keepConfirm: true });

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
              if (this.editingId === passkey.id) this.cancelRename();
              if (this.passkeys.length === 0 && this.hasPassword) {
                this.passwordMethod = "current";
              }
              if (!this.hasPassword) clearStepUpCache();
              this.successMessage = "PASSKEY_REMOVED";
            })
            .catch((err) => {
              if (!destroyed && !Passkey.isUserCanceledError(err)) {
                handleError(err, "INTERNAL_ERROR", {
                  treat404AsPasskeyNotFound: true,
                });
              }
            })
            .finally(() => {
              if (!destroyed) this.removingId = null;
            });
        },
      );
    };

    this.openPasswordForm = () => {
      if (this.isBusy()) return;
      resetFeedback();
      closeTransientPanels({ keepPasswordForm: true });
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
      if (this.isBusy() || !this.hasPassword) {
        return;
      }
      resetFeedback();
      closeTransientPanels();
      this.showPasswordForm = false;
      if (this.passkeys.length < 1) {
        this.error = "PASSKEY_REQUIRED_TO_REMOVE_PASSWORD";
        return;
      }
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
      if (!usePasskeyReauth && !this.currentPassword) return;

      resetFeedback();
      const persist = (payload) => {
        this.savingPassword = true;
        return Passkey.setPassword(payload)
          .then((data) => {
            if (destroyed || !data) return;
            clearStepUpCache();
            this.hasPassword = Boolean(data.hasPassword);
            this.passkeys = data.passkeys || this.passkeys;
            this.cancelPasswordForm();
            this.successMessage = "PASSWORD_SAVED";
          })
          .catch((err) => {
            if (!destroyed && !Passkey.isUserCanceledError(err)) {
              handleError(err);
            }
          })
          .finally(() => {
            if (!destroyed) this.savingPassword = false;
          });
      };

      if (!usePasskeyReauth) {
        return persist({
          newPassword: this.newPassword,
          currentPassword: this.currentPassword,
        });
      }

      return withStepUp(
        { requirePasskey: true, busyFlag: "savingPassword" },
        (stepUpToken) =>
          persist({ newPassword: this.newPassword, stepUpToken }),
      );
    };

    this.removePassword = () => {
      if (this.isBusy() || !this.hasPassword || this.passkeys.length < 1) {
        return;
      }
      resetFeedback();
      closeTransientPanels({ keepConfirm: true });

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
              if (!destroyed && !Passkey.isUserCanceledError(err)) {
                handleError(err);
              }
            })
            .finally(() => {
              if (!destroyed) this.removingPassword = false;
            });
        },
      );
    };

    $scope.$on("$destroy", () => {
      destroyed = true;
      Passkey.cancelPending();
    });
  });
