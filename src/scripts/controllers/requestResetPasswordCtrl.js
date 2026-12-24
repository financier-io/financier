angular
  .module("financier")
  .controller("requestResetPasswordCtrl", function ($scope, User, userEmail) {
    let destroyed = false;
    this.email = userEmail;
    this.errorKey = null;
    this.errorReason = null;

    this.submit = (email) => {
      if (this.loading || this.success || !email) return;
      this.loading = true;
      this.formDisabled = true;
      this.errorKey = null;
      this.errorReason = null;

      User.requestResetPassword(email)
        .then(() => {
          if (destroyed) return;
          this.success = true;
          document.activeElement?.blur?.();
        })
        .catch((e) => {
          if (destroyed) return;
          this.formDisabled = false;
          if (e?.status === 429) {
            this.errorKey = "TOO_MANY_ACCOUNT_REQUESTS";
          } else if (e?.data && typeof e.data.reason === "string") {
            this.errorReason = e.data.reason;
          } else {
            this.errorKey = "INTERNAL_ERROR";
          }
        })
        .finally(() => {
          if (!destroyed) this.loading = false;
        });
    };

    $scope.$watch(
      () => this.email,
      (newVal, oldVal) => {
        if (newVal === oldVal) return;
        this.formDisabled = false;
        this.errorKey = null;
        this.errorReason = null;
      },
    );

    $scope.$on("$destroy", () => {
      destroyed = true;
    });
  });
