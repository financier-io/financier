import Drop from "tether-drop";
import logoutHtml from "./logout.html?raw";

angular.module("financier").directive("logout", ($compile, $timeout) => {
  return {
    restrict: "A",
    controller: function ($scope, $element, $attrs) {
      let dropInstance = null;
      let dropScope = null;
      let destroyTimer = null;

      const destroyDrop = (instance = dropInstance) => {
        if (destroyTimer) {
          $timeout.cancel(destroyTimer);
          destroyTimer = null;
        }
        if (!instance) return;
        const isCurrent = dropInstance === instance;
        if (isCurrent) {
          dropInstance = null;
          if (dropScope) {
            dropScope.$destroy();
            dropScope = null;
          }
        }
        if (instance.drop) {
          instance.destroy();
        }
      };

      const openOrToggle = (event) => {
        if ($element.attr("disabled")) return;
        if (dropInstance) {
          event?.stopImmediatePropagation?.();
          dropInstance.close();
          return;
        }

        const childScope = $scope.$new();
        dropScope = childScope;

        const wrap = angular
          .element('<div class="tooltip"></div>')
          .append(logoutHtml);
        const content = $compile(wrap)(childScope);
        childScope.$evalAsync();

        const instance = new Drop({
          target: $element[0],
          content: content[0],
          classes: "drop-theme-arrows-bounce",
          openOn: "click",
          position: $attrs.position || "top center",
        });
        dropInstance = instance;

        content.on("click", () => {
          instance.close();
        });

        instance.open();

        $timeout(() => {
          if (dropInstance === instance) {
            instance.position();
          }
        });

        instance.on("close", () => {
          destroyTimer = $timeout(() => {
            destroyTimer = null;
            destroyDrop(instance);
          });
        });
      };

      $element.on("click", openOrToggle);
      $element.on("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openOrToggle(event);
        }
      });

      $scope.$on("drop:close", () => {
        if (dropInstance) {
          dropInstance.close();
        }
      });

      $scope.$on("$destroy", () => {
        destroyDrop();
      });
    },
    controllerAs: "logoutCtrl",
    bindToController: {
      manageAccount: "&?",
      logout: "&",
      logoutAndRemove: "&",
    },
  };
});
