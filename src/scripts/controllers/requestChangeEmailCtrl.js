function mapChangeEmailErrorKey(err, Passkey) {
  const code = err?.data?.errorMessage;
  if (code === "existingEmail") return "EMAIL_ADDRESS_ALREADY_REGISTERED";
  if (code === "sameEmail") return "EMAIL_SAME_AS_CURRENT";
  if (code === "invalidEmail") return "INVALID_EMAIL_ADDRESS";
  if (code === "invalidCurrentPassword") return "INVALID_CURRENT_PASSWORD";
  if (code === "passkeyVerificationFailed") return "PASSKEY_SIGNIN_FAILED";
  if (code === "stepUpRequired") return "STEP_UP_EXPIRED";
  if (
    err?.status === 429 ||
    code === "emailRateLimited" ||
    code === "accountLocked"
  ) {
    return "TOO_MANY_ACCOUNT_REQUESTS";
  }
  if (Passkey.isUnsupportedAuthenticatorError?.(err)) {
    return "PASSKEY_AUTHENTICATOR_UNSUPPORTED";
  }
  return "INTERNAL_ERROR";
}

angular
  .module("financier")
  .controller(
    "requestChangeEmailCtrl",
    function ($scope, User, Passkey, currentEmail, hasPassword, canUsePasskey) {
      let destroyed = false;

      this.currentEmail = currentEmail;
      this.hasPassword = Boolean(hasPassword);
      this.canUsePasskey = Boolean(canUsePasskey);
      this.method =
        !this.hasPassword || this.canUsePasskey ? "passkey" : "current";
      this.currentPassword = "";
      this.loading = false;
      this.error = null;

      this.submit = (email) => {
        if (this.loading || !email) return;
        const usePasskey = !this.hasPassword || this.method === "passkey";
        if (!usePasskey && !this.currentPassword) return;

        this.loading = true;
        this.error = null;

        const stepUpPromise = usePasskey
          ? Passkey.stepUpWithPasskey()
          : Passkey.stepUpWithPassword(this.currentPassword);

        return stepUpPromise
          .then(({ stepUpToken }) => {
            if (destroyed) return;
            return User.requestChangeEmail(email, { stepUpToken });
          })
          .then(() => {
            this.currentPassword = "";
            if (destroyed) return;
            this.newEmail = email;
            this.success = true;
            document.activeElement?.blur?.();
          })
          .catch((err) => {
            if (destroyed || Passkey.isUserCanceledError(err)) return;
            this.error = mapChangeEmailErrorKey(err, Passkey);
          })
          .finally(() => {
            if (!destroyed) this.loading = false;
          });
      };

      $scope.$on("$destroy", () => {
        destroyed = true;
        this.currentPassword = "";
        Passkey.cancelPending();
      });
    },
  );
