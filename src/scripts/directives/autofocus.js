angular.module("financier").directive("autofocus", function ($timeout) {
  return {
    restrict: "A",
    link: function ($scope, $element, $attrs) {
      if ($attrs.autofocus && $attrs.autofocus !== "autofocus") {
        if (!$scope.$eval($attrs.autofocus)) return;
      }
      $timeout(function () {
        $element[0].focus();
      });
    },
  };
});
