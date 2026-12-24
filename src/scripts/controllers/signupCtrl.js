angular
  .module("financier")
  .controller("signupCtrl", function ($scope, User, Passkey) {
    this.passkeySupported = Passkey.isSupported();
    this.loading = false;
    this.passkeyLoading = false;

    let destroyed = false;

    const handleSignupError = (
      e,
      fallbackKey = "INTERNAL_ERROR",
      source = "password",
    ) => {
      if (e?.data?.errorMessage === "existingEmail") {
        if (this.form?.email) {
          this.form.email.$setDirty();
          this.form.email.$setTouched();
          this.form.email.$setValidity("duplicate", false);
        }
      } else {
        this.serverErrorSource = source;
        if (Passkey.isAlreadyRegisteredError(e)) {
          this.serverError = "PASSKEY_ALREADY_REGISTERED";
        } else if (Passkey.isUnsupportedAuthenticatorError(e)) {
          this.serverError = "PASSKEY_AUTHENTICATOR_UNSUPPORTED";
        } else if (e?.status === 429) {
          this.serverError = "TOO_MANY_ACCOUNT_REQUESTS";
        } else {
          this.serverError = fallbackKey;
        }
      }
    };

    this.submit = (email, password) => {
      if (this.loading || this.passkeyLoading) return;
      this.serverError = null;
      this.serverErrorSource = null;
      this.loading = true;

      User.create(email, password)
        .then(() => {
          if (destroyed) return;
          this.success = true;
          document.activeElement?.blur?.();
        })
        .catch((e) => {
          if (!destroyed) handleSignupError(e, "INTERNAL_ERROR", "password");
        })
        .finally(() => {
          if (!destroyed) this.loading = false;
        });
    };

    this.signupWithPasskey = () => {
      if (this.loading || this.passkeyLoading) return;
      this.serverError = null;
      this.serverErrorSource = null;

      if (!this.email || this.form?.email?.$invalid) {
        if (this.form?.email) {
          this.form.email.$setDirty();
          this.form.email.$setTouched();
        }
        return;
      }

      this.passkeyLoading = true;

      Passkey.signUp(this.email)
        .then(() => {
          if (destroyed) return;
          this.success = true;
          document.activeElement?.blur?.();
        })
        .catch((e) => {
          if (destroyed || Passkey.isUserCanceledError(e)) return;
          handleSignupError(e, "PASSKEY_SETUP_ERROR", "passkey");
        })
        .finally(() => {
          if (!destroyed) this.passkeyLoading = false;
        });
    };

    $scope.$watch(
      () => this.email,
      () => {
        if (this.form?.email) {
          this.form.email.$setValidity("duplicate", true);
        }
      },
    );

    $scope.$watch(
      () => `${this.email}${this.password}`,
      () => {
        this.serverError = null;
        this.serverErrorSource = null;
      },
    );

    $scope.$on("$destroy", () => {
      destroyed = true;
      Passkey.cancelPending();
    });
  });
