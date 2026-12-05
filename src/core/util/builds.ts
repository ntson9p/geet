/**
 * POST-P14ed: which of a view's overlapping state builds to show.
 *
 * A view rebuilds its whole state when something changes, and a build waits on
 * git; one started later may finish first. Normally the newest build started
 * wins and an older one finishing late is dropped. While the window's
 * repositories are still opening, each one joining starts a build, so there is
 * nearly always a newer one; dropping every older one would keep the view
 * empty until the last repository opens. Then a finished build is shown unless
 * a newer one already was, so the view fills in as the repositories open.
 *
 * vscode-free.
 */
export class Builds {
  private started = 0;
  private shown = 0;

  /** Numbers a build as it starts. */
  start(): number {
    return ++this.started;
  }

  /**
   * Whether the build numbered `n`, now finished, is to be shown — and marks it
   * shown when it is. `settling`: the window's repositories are still opening.
   */
  show(n: number, settling: boolean): boolean {
    if (n !== this.started && (!settling || n < this.shown)) return false;
    this.shown = n;
    return true;
  }
}
