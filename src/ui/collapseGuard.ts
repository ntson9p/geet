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
 * How long a hide waits before it is judged. When the side bar goes, VS Code
 * hides its views one after another, all of them before even a 0 ms timer runs
 * in VS Code 1.146: judged sooner, the first would pull the side bar back.
 * The view shows folded until it is judged, so the wait is a margin and no more
 * (POST-P14ek: at 40 ms, then 15, the flash was plain to see).
 */
export const SETTLE_MS = 5;

/**
 * How long after a hide the page's word may still come and undo it. A person's
 * click closes the menu on its press, well before the release folds the view;
 * a tap presses and releases at once, and its word came 3 to 10 ms after the
 * hide in VS Code 1.146. Such a word has the hide judged again when it comes,
 * so the view is not held folded waiting for it.
 */
export const LATE_WORD_MS = 50;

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
  /** The hides of the last {@link LATE_WORD_MS}, which a late word may still undo. */
  private recent: { readonly view: GuardedView; readonly at: number }[] = [];

  constructor(private readonly clock: CollapseGuardClock = realClock) {}

  /** Watches `view`; the function returned forgets it (on the view's disposal). */
  add(view: GuardedView): () => void {
    this.views.add(view);
    return () => {
      this.views.delete(view);
      this.recent = this.recent.filter((hide) => hide.view !== view);
      if (this.closed?.origin === view) this.closed = undefined;
    };
  }

  /** A menu or pop-up in `origin`'s page closed because the page lost focus. */
  menuClosedByBlur(origin: GuardedView): void {
    if (!this.views.has(origin)) return;
    const now = this.clock.now();
    this.closed = { at: now, origin };
    // A tap: its word comes after the hide it made. Judged now, or once the
    // hide has waited its margin.
    for (const hide of this.keepRecent(now)) {
      this.clock.later(Math.max(0, hide.at + SETTLE_MS - now), () => this.judge(hide.view, hide.at));
    }
  }

  /** `view` is no longer visible (its `onDidChangeVisibility`). */
  hidden(view: GuardedView): void {
    if (!this.views.has(view)) return;
    const at = this.clock.now();
    this.recent = [...this.keepRecent(at), { view, at }];
    this.clock.later(SETTLE_MS, () => this.judge(view, at));
  }

  /** The hides a word coming `now` may still undo; the older ones are dropped. */
  private keepRecent(now: number): readonly { readonly view: GuardedView; readonly at: number }[] {
    this.recent = this.recent.filter((hide) => hide.at >= now - LATE_WORD_MS);
    return this.recent;
  }

  private judge(view: GuardedView, hiddenAt: number): void {
    const closed = this.closed;
    if (closed === undefined || !this.views.has(view)) return;
    if (closed.at < hiddenAt - SAME_CLICK_MS || closed.at > hiddenAt + LATE_WORD_MS) return;
    // Shown again already, or every view gone with it: the side bar hidden, or
    // another container shown. Not a collapse.
    if (view.visible) return;
    if (![...this.views].some((other) => other !== view && other.visible)) return;
    this.closed = undefined;
    this.recent = this.recent.filter((hide) => hide.view !== view);
    if (closed.origin === view) {
      view.show(false);
      return;
    }
    // Another view's bar: it comes back, and the keyboard goes back to the menu's view.
    view.show(true);
    if (this.views.has(closed.origin) && closed.origin.visible) closed.origin.show(false);
  }
}
