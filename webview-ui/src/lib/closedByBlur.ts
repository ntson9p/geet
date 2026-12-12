/**
 * POST-P14ej: a popup closed because its page lost focus, said to the host.
 *
 * In the side bar that may be a click on a view's bar, which VS Code takes as
 * "fold this view" while the user only meant to close the menu. The host
 * (`collapseGuard.ts`) undoes such a fold. Only the side bar's pages (the
 * Repositories and Branches panels, the Commit window) set a reporter; in
 * the others (the Log, the dialogs) a popup closes without a word.
 */

let reporter: (() => void) | undefined;

/** Sets, or with `undefined` clears, what a popup closed by a blur calls. */
export function setClosedByBlurReporter(next: (() => void) | undefined): void {
  reporter = next;
}

/** A popup just closed because the page lost focus. */
export function closedByBlur(): void {
  reporter?.();
}

/**
 * How long the page's own blur may come after one of its fields lost focus.
 * A click outside the page blurs the field first, while `document.hasFocus()`
 * still says yes, and the page a moment later: 3 ms later in VS Code 1.146.
 */
export const PAGE_BLUR_WAIT_MS = 100;

/**
 * A popup closed because a field lost focus (the `@` list, with the Branches
 * filter): said to the host only if the page loses focus too, now or within
 * {@link PAGE_BLUR_WAIT_MS}. A click elsewhere in the page says nothing.
 */
export function closedIfPageBlurs(): void {
  if (reporter === undefined) return;
  if (!document.hasFocus()) {
    closedByBlur();
    return;
  }
  let timer = 0;
  const onBlur = (e: Event): void => {
    if (e.target !== window) return;
    window.clearTimeout(timer);
    window.removeEventListener('blur', onBlur);
    closedByBlur();
  };
  window.addEventListener('blur', onBlur);
  timer = window.setTimeout(() => window.removeEventListener('blur', onBlur), PAGE_BLUR_WAIT_MS);
}
