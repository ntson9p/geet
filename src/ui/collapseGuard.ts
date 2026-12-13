/**
 * POST-P14ej: a click on a side-bar view's bar while one of Geet's menus is
 * open only closes the menu, as a click outside VS Code's own menus does.
 *
 * Geet's menus and pop-ups in the side bar (the Repositories and Branches
 * panels', the Commit window's toolbar menus and options) are drawn inside their
 * webviews. A click on a view's bar goes to VS Code, which collapses that view;
 * the webview only hears that it lost focus, which closes the menu
 * (`useDismiss.ts`). VS Code's own menus lay a cover over the window while open
 * (`contextMenuHandler.ts`, `.context-view-block`), so the click that closes
 * them reaches nothing else. No API lets an extension stop a collapse, so this
 * undoes it: a Geet view hidden just after one of Geet's menus closed that way
 * is shown again, and the keyboard goes back to the view whose menu it was.
 *
 * A view is hidden for other reasons too: the side bar hidden, another view
 * container shown. Then every view of the container goes, so a hide counts as
 * a collapse only while another of Geet's views stays shown. A collapse of the
 * last one shown is left as it is: nothing tells it apart from the side bar
 * going.
 *
 * Free of `vscode`: the views, the clock and the timer come in, so it is
 * unit-tested.
 */

/** What the guard needs of a view: a `vscode.WebviewView` has it. */
export interface GuardedView {
  readonly visible: boolean;
  /** Shows the view, expanding it; with `preserveFocus`, the keyboard stays where it is. */
  show(preserveFocus?: boolean): void;
}

export interface CollapseGuardClock {
  now(): number;
  later(ms: number, run: () => void): void;
}

/**
 * How long a hide may come after the menu closed, and still be taken for the
 * same click: the menu closes on its press, the bar folds the view on its
 * release. A person's press lasts about 150 ms. Longer, and a deliberate fold
 * just after a click elsewhere closed the menu would be undone: moving from
 * the editor to a bar and clicking it took over 300 ms in VS Code 1.146.
 */
export const SAME_CLICK_MS = 300;

/**
 * How long a hide waits before it is judged. When the side bar goes, its views
 * are hidden one after another, within 5 ms in VS Code 1.146: by then all of
 * them are. A tap's press and release come together, and then the page's word
 * that its menu closed comes after the hide: 3 to 10 ms after it there. The
 * view shows folded until then, so the wait is kept short.
 */
export const SETTLE_MS = 40;

const realClock: CollapseGuardClock = {
  now: () => Date.now(),
  later: (ms, run) => {
    setTimeout(run, ms);
  },
};

export class CollapseGuard {
  private readonly views = new Set<GuardedView>();
  /** The last menu closed by its page losing focus, until a collapse is undone for it. */
  private closed: { readonly at: number; readonly origin: GuardedView } | undefined;

  constructor(private readonly clock: CollapseGuardClock = realClock) {}

  /** Watches `view`; the function returned forgets it (on the view's disposal). */
  add(view: GuardedView): () => void {
    this.views.add(view);
    return () => {
      this.views.delete(view);
      if (this.closed?.origin === view) this.closed = undefined;
    };
  }

  /** A menu or pop-up in `origin`'s page closed because the page lost focus. */
  menuClosedByBlur(origin: GuardedView): void {
    if (!this.views.has(origin)) return;
    this.closed = { at: this.clock.now(), origin };
  }

  /** `view` is no longer visible (its `onDidChangeVisibility`). */
  hidden(view: GuardedView): void {
    if (!this.views.has(view)) return;
    const at = this.clock.now();
    this.clock.later(SETTLE_MS, () => this.judge(view, at));
  }

  private judge(view: GuardedView, hiddenAt: number): void {
    const closed = this.closed;
    if (closed === undefined || !this.views.has(view)) return;
    if (closed.at < hiddenAt - SAME_CLICK_MS || closed.at > hiddenAt + SETTLE_MS) return;
    // Shown again already, or every view gone with it: the side bar hidden, or
    // another container shown. Not a collapse.
    if (view.visible) return;
    if (![...this.views].some((other) => other !== view && other.visible)) return;
    this.closed = undefined;
    if (closed.origin === view) {
      view.show(false);
      return;
    }
    // Another view's bar: it comes back, and the keyboard goes back to the menu's view.
    view.show(true);
    if (this.views.has(closed.origin) && closed.origin.visible) closed.origin.show(false);
  }
}
