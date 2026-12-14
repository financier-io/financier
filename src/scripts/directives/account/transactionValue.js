angular
  .module("financier")
  .directive("transactionValue", ($filter, $locale) => {
    const numberFilter = $filter("number");
    const intCurrencyFilter = $filter("intCurrency");

    return {
      restrict: "A",
      require: "ngModel",
      link: (scope, element, attrs, ngModelCtrl) => {
        //format text going to user (model to view)
        ngModelCtrl.$formatters.push(function (value) {
          if (!value) {
            return null;
          }

          return numberFilter(
            intCurrencyFilter(value, true, scope.$parent.dbCtrl.currencyDigits),
            scope.$parent.dbCtrl.currencyDigits,
          );
        });

        //format text from the user (view to model)
        ngModelCtrl.$parsers.push(function (value) {
          const groupSep = $locale.NUMBER_FORMATS.GROUP_SEP;
          const decimalSep = $locale.NUMBER_FORMATS.DECIMAL_SEP;

          if (value === decimalSep) {
            return;
          }

          if (groupSep) {
            value = value.replaceAll(groupSep, "");
          }
          if (decimalSep && decimalSep !== ".") {
            value = value.replaceAll(decimalSep, ".");
          }

          const num = +value;

          if (num === 0) {
            return;
          }

          if (isNaN(num)) {
            return 0;
          }

          return Math.round(
            num * Math.pow(10, scope.$parent.dbCtrl.currencyDigits),
          );
        });
      },
    };
  });
