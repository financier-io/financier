const USER_DISMISS_VALUES = new Set(["$escape", "$document", "$closeButton"]);

export function preventDismissWhileLoading(
  isLoading = (ctrl) => Boolean(ctrl?.loading),
) {
  return function preCloseCallback(value) {
    if (!USER_DISMISS_VALUES.has(value)) return true;
    const ctrl = this?.data?.("$ngDialogControllerController");
    return !isLoading(ctrl);
  };
}
