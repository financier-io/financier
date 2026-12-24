import reauthFieldsHtml from "./reauthFields.html?raw";

angular.module("financier").directive("reauthFields", () => {
  return {
    restrict: "E",
    template: reauthFieldsHtml,
    controller: function () {
      this.handleMethodChange = () => {
        this.currentPassword = "";
        if (this.onMethodChange) {
          this.onMethodChange();
        }
      };
    },
    controllerAs: "reauth",
    bindToController: {
      hasPassword: "<",
      canUsePasskey: "<",
      requirePasskey: "<?",
      passkeyRadioKey: "@?",
      passkeyHintKey: "@?",
      autofocusPassword: "<?",
      method: "=",
      currentPassword: "=",
      disabled: "<",
      form: "<",
      onMethodChange: "&?",
    },
    scope: {},
  };
});
