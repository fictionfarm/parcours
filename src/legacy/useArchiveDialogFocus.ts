import { useEffect, type RefObject } from "react";

/** Keep keyboard navigation inside a reading layer and return to its opener. */
export function useDialogFocus(
  open: boolean,
  ref: RefObject<HTMLElement | null>,
  returnFocusRef?: RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!open || !ref.current) return;
    const dialog = ref.current;
    const opener =
      returnFocusRef?.current ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    const focusable = () =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]',
        ),
      ).filter((element) => !element.closest("[inert], [hidden]"));
    const focusFirst = () =>
      (focusable()[0] ?? dialog).focus({ preventScroll: true });
    focusFirst();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      if (document.activeElement?.closest('[role="dialog"]') !== dialog) return;
      const items = focusable();
      const first = items[0];
      const last = items.at(-1);
      if (!first) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          !dialog.contains(document.activeElement))
      ) {
        event.preventDefault();
        last?.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last ||
          !dialog.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    const onFocus = (event: FocusEvent) => {
      // A nested vocabulary/tutor dialog owns focus until it closes.
      const target = event.target instanceof Element ? event.target : null;
      if (
        target &&
        !dialog.contains(target) &&
        !target.closest('[role="dialog"]')
      )
        focusFirst();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocus);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, ref, returnFocusRef]);
}
