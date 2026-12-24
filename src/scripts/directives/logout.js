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

        content.on("keydown", (keyEvent) => {
          const items = Array.from(
            content[0].querySelectorAll('[role="menuitem"]'),
          );
          if (keyEvent.key === "Escape") {
            keyEvent.preventDefault();
            instance.close();
            $element[0].focus();
            return;
          }
          if (keyEvent.key === "ArrowDown" || keyEvent.key === "ArrowUp") {
            if (!items.length) return;
            keyEvent.preventDefault();
            const currentIdx = items.indexOf(keyEvent.target);
            const delta = keyEvent.key === "ArrowDown" ? 1 : -1;
            const nextIdx =
              currentIdx === -1
                ? delta === 1
                  ? 0
                  : items.length - 1
                : (currentIdx + delta + items.length) % items.length;
            items[nextIdx].focus();
            return;
          }
          if (
            (keyEvent.key === "Enter" || keyEvent.key === " ") &&
            keyEvent.target?.getAttribute?.("role") === "menuitem"
          ) {
            keyEvent.preventDefault();
            keyEvent.target.click();
          }
        });

        instance.open();

        $timeout(() => {
          if (dropInstance === instance) {
            instance.position();
            if (event?.type === "keydown") {
              content[0].querySelector('[role="menuitem"]')?.focus?.();
            }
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
        if (event.key === "Escape" && dropInstance) {
          event.preventDefault();
          dropInstance.close();
          return;
        }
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
