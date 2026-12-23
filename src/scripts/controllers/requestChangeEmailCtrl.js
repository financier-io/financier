const KNOWN_CHANGE_EMAIL_ERRORS = new Set([
  "existingEmail",
  "sameEmail",
  "invalidEmail",
]);

angular
  .module("financier")
  .controller(
    "requestChangeEmailCtrl",
    function ($scope, User, currentEmail, stepUpToken, onStepUpExpired) {
      this.currentEmail = currentEmail;

      this.submit = (email) => {
        if (this.loading || !email) return;
        this.loading = true;
        this.formDisabled = true;
        this.error = null;

        User.requestChangeEmail(email, { stepUpToken })
          .then(() => {
            this.newEmail = email;
            this.success = true;
            document.activeElement?.blur?.();
          })
          .catch((e) => {
            const code = e?.data?.errorMessage;
            if (code === "stepUpRequired") {
              if (typeof onStepUpExpired === "function") {
                onStepUpExpired();
              }
              if (typeof $scope.closeThisDialog === "function") {
                $scope.closeThisDialog();
                return;
              }
              this.error = "stepUpRequired";
              return;
            }
            if (e?.status === 429 || code === "emailRateLimited") {
              this.error = "rateLimited";
            } else {
              // Surface known field errors (e.g. existingEmail) and fall back
              // to GENERAL for 500s or unrecognized server codes.
              this.error = KNOWN_CHANGE_EMAIL_ERRORS.has(code)
                ? code
                : "GENERAL";
            }
            this.formDisabled = false;
          })
          .finally(() => {
            this.loading = false;
          });
      };

      $scope.$watch(
        () => this.email,
        () => {
          if (this.error !== "stepUpRequired") {
            this.formDisabled = false;
          }
        },
      );
    },
  );
