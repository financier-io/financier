angular.module("financier").directive("autofocus", function ($timeout) {
  return {
    restrict: "A",
    link: function ($scope, $element, $attrs) {
      if ($attrs.autofocus && $attrs.autofocus !== "autofocus") {
        if (!$scope.$eval($attrs.autofocus)) {
          $element.removeAttr("autofocus");
          return;
        }
      }
      const timer = $timeout(
        function () {
          $element[0].focus();
        },
        0,
        false,
      );
      $scope.$on("$destroy", function () {
        $timeout.cancel(timer);
      });
    },
  };
});
