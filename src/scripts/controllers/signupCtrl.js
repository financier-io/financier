angular
  .module("financier")
  .controller("signupCtrl", function ($scope, User, Passkey) {
    this.passkeySupported = Passkey.isSupported();
    this.mode = "password";

    this.setMode = (mode) => {
      if (this.loading) return;
      this.mode = mode;
      this.serverError = null;
      this.form?.$setUntouched?.();
    };

    this.submit = (email, password) => {
      if (this.loading) return;
      this.serverError = null;
      this.loading = true;

      const submittingPasskey = this.mode === "passkey";
      const request = submittingPasskey
        ? User.create(email, undefined, { authMethod: "passkey" })
        : User.create(email, password);

      request
        .then(() => {
          this.success = true;
          document.activeElement?.blur?.();
        })
        .catch((e) => {
          if (e?.data?.errorMessage === "existingEmail") {
            if (this.form?.email) {
              this.form.email.$setTouched();
              this.form.email.$setValidity("duplicate", false);
            }
          } else if (
            submittingPasskey &&
            e?.status === 422 &&
            (e?.data?.errorMessage === "invalidPassword" ||
              e?.data?.errorMessage === "invalidAuthMethod")
          ) {
            // Graceful fallback if frontend deploys ahead of backend support.
            this.mode = "password";
            this.serverError = "PASSKEY_SIGNUP_FALLBACK_PASSWORD";
          } else {
            this.serverError =
              e?.status === 429
                ? "TOO_MANY_ACCOUNT_REQUESTS"
                : "INTERNAL_ERROR";
          }
        })
        .finally(() => {
          this.loading = false;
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
  });
