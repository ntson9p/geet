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
