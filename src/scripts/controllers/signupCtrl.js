angular
  .module("financier")
  .controller("signupCtrl", function ($scope, $q, User, Passkey) {
    this.passkeySupported = Passkey.isSupported();
    this.method = "password";
    this.loading = false;

    let destroyed = false;
    let activeSignupCancel = null;

    const cancelPendingPasswordSignup = () => {
      if (activeSignupCancel) {
        const toCancel = activeSignupCancel;
        activeSignupCancel = null;
        toCancel.resolve();
      }
    };

    const handleSignupError = (e, fallbackKey = "INTERNAL_ERROR") => {
      if (e?.data?.errorMessage === "existingEmail") {
        if (this.form?.email) {
          this.form.email.$setDirty();
          this.form.email.$setTouched();
          this.form.email.$setValidity("duplicate", false);
        }
      } else if (Passkey.isAlreadyRegisteredError(e)) {
        this.serverError = "PASSKEY_ALREADY_REGISTERED";
      } else if (Passkey.isUnsupportedAuthenticatorError(e)) {
        this.serverError = "PASSKEY_AUTHENTICATOR_UNSUPPORTED";
      } else if (e?.status === 429) {
        this.serverError = "TOO_MANY_ACCOUNT_REQUESTS";
      } else {
        this.serverError = fallbackKey;
      }
    };

    this.setMethod = (method) => {
      if (this.loading || this.success || this.method === method) return;
      if (method !== "password" && method !== "passkey") return;
      if (method === "passkey" && !this.passkeySupported) return;
      this.method = method;
      this.serverError = null;
      if (!this.email && this.form?.email?.$pristine) {
        this.form.email.$setUntouched();
      }
      if (method === "passkey") {
        this.password = "";
      }
    };

    this.submit = () => {
      if (this.loading || this.success) return;
      if (!this.email || this.form?.$invalid) {
        if (this.form?.email) {
          this.form.email.$setDirty();
          this.form.email.$setTouched();
        }
        if (this.method === "password" && this.form?.password) {
          this.form.password.$setDirty();
          this.form.password.$setTouched();
        }
        return;
      }

      this.serverError = null;
      this.loading = true;

      if (this.method === "passkey") {
        Passkey.signUp(this.email)
          .then(() => {
            if (destroyed) return;
            this.success = true;
            document.activeElement?.blur?.();
          })
          .catch((e) => {
            if (destroyed || Passkey.isUserCanceledError(e)) return;
            handleSignupError(e, "PASSKEY_SETUP_ERROR");
          })
          .finally(() => {
            if (!destroyed) this.loading = false;
          });
        return;
      }

      cancelPendingPasswordSignup();
      const cancelDefer = $q.defer();
      activeSignupCancel = cancelDefer;

      User.create(this.email, this.password, { timeout: cancelDefer.promise })
        .then(() => {
          this.password = "";
          if (destroyed) return;
          this.success = true;
          this.form?.$setPristine?.();
          this.form?.$setUntouched?.();
          document.activeElement?.blur?.();
        })
        .catch((e) => {
          if (!destroyed) handleSignupError(e);
        })
        .finally(() => {
          if (activeSignupCancel === cancelDefer) {
            activeSignupCancel = null;
          }
          if (!destroyed) this.loading = false;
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
      },
    );

    $scope.$on("$destroy", () => {
      destroyed = true;
      this.password = "";
      cancelPendingPasswordSignup();
      Passkey.cancelPending();
    });
  });
