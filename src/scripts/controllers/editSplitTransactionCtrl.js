angular
  .module("financier")
  .controller("editSplitTransactionCtrl", function ($scope) {
    const getRemainingAmount = () =>
      ($scope.transactionCtrl.value.value || 0) -
      $scope.transactionCtrl.splits.reduce((prev, current) => {
        return prev + (current.value.value || 0);
      }, 0);

    $scope.$watchCollection(
      () => {
        const amount = getRemainingAmount();

        let inflow = 0,
          outflow = 0;

        if (amount < 0) {
          outflow = Math.abs(amount);
        } else {
          inflow = amount;
        }

        return [inflow, outflow];
      },
      ([inflow, outflow]) => {
        this.inflow = inflow;
        this.outflow = outflow;
      },
    );

    this.fillLastSplit = () => {
      const splits = $scope.transactionCtrl.splits;
      if (!splits || !splits.length) {
        return;
      }

      const amount = getRemainingAmount();
      if (!amount) {
        return;
      }

      const lastSplit = splits[splits.length - 1];
      lastSplit.value.value = (lastSplit.value.value || 0) + amount;
    };
  });
