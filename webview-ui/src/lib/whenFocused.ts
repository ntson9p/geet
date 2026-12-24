/**
 * Runs `run` once this page has the keyboard (POST-P14es). A menu a title-bar
 * button opens is drawn in the page, and closes when the page loses focus
 * (`useDismiss`); the click on the button gave the focus to VS Code, and the
 * host's word to open the menu can come before the focus it asked for. No focus
 * within `waitMs`: the user went elsewhere, and nothing opens.
 */
export function whenFocused(run: () => void, waitMs = 1000): void {
  if (document.hasFocus()) {
    run();
    return;
  }
  let timer = 0;
  const onFocus = (): void => {
    window.clearTimeout(timer);
    window.removeEventListener('focus', onFocus);
    run();
  };
  window.addEventListener('focus', onFocus);
  timer = window.setTimeout(() => window.removeEventListener('focus', onFocus), waitMs);
}
