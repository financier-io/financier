angular
  .module("financier")
  .controller(
    "verifyEmailCtrl",
    function (User, $state, $stateParams, $rootScope) {
      this.loading = true;

      User.verifyEmail($stateParams.token)
        .then(() => {
          this.verified = true;
        })
        .catch((err) => {
          this.error = err?.status === 429 ? "TOO_MANY_ATTEMPTS" : "GENERAL";
        })
        .finally(() => {
          this.loading = false;
        });

      this.login = () => {
        $state.go("user.budget").then(() => {
          $rootScope.$broadcast("signin");
        });
      };
    },
  );
