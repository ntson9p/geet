/**
 * POST-P14ej: a click on a side-bar view's bar while one of Geet's menus is
 * open only closes the menu. The guard undoes the fold that click made, and
 * leaves alone the side bar going, another container shown, and a fold made
 * on purpose.
 */
import { describe, expect, it } from 'vitest';
import {
  CollapseGuard,
  LATE_WORD_MS,
  SAME_CLICK_MS,
  SETTLE_MS,
  type CollapseGuardClock,
  type GuardedView,
} from '../../../src/ui/collapseGuard';

class FakeClock implements CollapseGuardClock {
  t = 1_000_000;
  private timers: { at: number; run: () => void }[] = [];
  now(): number {
    return this.t;
  }
  later(ms: number, run: () => void): void {
    this.timers.push({ at: this.t + ms, run });
  }
  /** Moves time on, running each timer that falls due, in order. */
  advance(ms: number): void {
    const end = this.t + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at);
      const next = this.timers[0];
      if (next === undefined || next.at > end) break;
      this.timers.shift();
      this.t = next.at;
      next.run();
    }
    this.t = end;
  }
}

/** A view as the guard sees it; `shows` lists each `show` call's `preserveFocus`. */
class FakeView implements GuardedView {
  visible = true;
  readonly shows: (boolean | undefined)[] = [];
  constructor(readonly name: string) {}
  show(preserveFocus?: boolean): void {
    this.shows.push(preserveFocus);
    this.visible = true;
  }
  hide(guard: CollapseGuard): void {
    this.visible = false;
    guard.hidden(this);
  }
}

function setup() {
  const clock = new FakeClock();
  const guard = new CollapseGuard(clock);
  const repositories = new FakeView('Repositories');
  const branches = new FakeView('Branches');
  const commit = new FakeView('Commit');
  const forget = new Map<FakeView, () => void>();
  for (const v of [commit, repositories, branches]) forget.set(v, guard.add(v));
  return { clock, guard, repositories, branches, commit, forget };
}

describe('CollapseGuard (POST-P14ej)', () => {
  it("brings back another view folded by a click on its bar, and gives the keyboard back to the menu's view", () => {
    const { clock, guard, repositories, branches } = setup();
    guard.menuClosedByBlur(repositories);
    clock.advance(150); // a person's press, then the release folds Branches
    branches.hide(guard);
    expect(branches.shows).toEqual([]);
    clock.advance(SETTLE_MS);
    expect(branches.visible).toBe(true);
    expect(branches.shows).toEqual([true]);
    expect(repositories.shows).toEqual([false]);
  });

  it('brings back the view whose own bar was clicked, with the keyboard', () => {
    const { clock, guard, repositories } = setup();
    guard.menuClosedByBlur(repositories);
    repositories.hide(guard);
    clock.advance(SETTLE_MS);
    expect(repositories.visible).toBe(true);
    expect(repositories.shows).toEqual([false]);
  });

  it("takes the page's word when it comes after the hide was first judged, as after a tap", () => {
    const { clock, guard, repositories, branches } = setup();
    branches.hide(guard);
    clock.advance(SETTLE_MS + 5);
    expect(branches.shows).toEqual([]);
    guard.menuClosedByBlur(repositories);
    clock.advance(0);
    expect(branches.shows).toEqual([true]);
    expect(repositories.shows).toEqual([false]);
  });

  it('judges a hide no sooner than its margin, even when the word comes at once', () => {
    const { clock, guard, repositories, branches } = setup();
    branches.hide(guard);
    clock.advance(1);
    guard.menuClosedByBlur(repositories);
    clock.advance(SETTLE_MS - 2);
    expect(branches.shows).toEqual([]);
    clock.advance(1);
    expect(branches.shows).toEqual([true]);
  });

  it('leaves the fold alone when the word comes too long after the hide', () => {
    const { clock, guard, repositories, branches } = setup();
    branches.hide(guard);
    clock.advance(LATE_WORD_MS + 1);
    guard.menuClosedByBlur(repositories);
    clock.advance(1000);
    expect(branches.visible).toBe(false);
    expect(branches.shows).toEqual([]);
  });

  it('leaves a fold made on purpose after the menu was closed elsewhere', () => {
    const { clock, guard, repositories, branches } = setup();
    guard.menuClosedByBlur(repositories); // a click in the editor closed it
    clock.advance(SAME_CLICK_MS + 1);
    branches.hide(guard);
    clock.advance(SETTLE_MS);
    expect(branches.visible).toBe(false);
    expect(branches.shows).toEqual([]);
    expect(repositories.shows).toEqual([]);
  });

  it('still takes a hide that comes as late as a held press may', () => {
    const { clock, guard, repositories, branches } = setup();
    guard.menuClosedByBlur(repositories);
    clock.advance(SAME_CLICK_MS);
    branches.hide(guard);
    clock.advance(SETTLE_MS);
    expect(branches.shows).toEqual([true]);
  });

  it('leaves a fold alone when no menu closed', () => {
    const { clock, guard, branches } = setup();
    branches.hide(guard);
    clock.advance(SETTLE_MS);
    expect(branches.visible).toBe(false);
    expect(branches.shows).toEqual([]);
  });

  it('leaves every view hidden when they all go: the side bar hidden, or another container shown', () => {
    const { clock, guard, repositories, branches, commit } = setup();
    guard.menuClosedByBlur(repositories);
    // One after another, each while the others still read as shown.
    repositories.hide(guard);
    clock.advance(2);
    branches.hide(guard);
    clock.advance(2);
    commit.hide(guard);
    clock.advance(SETTLE_MS);
    for (const v of [repositories, branches, commit]) {
      expect(v.visible).toBe(false);
      expect(v.shows).toEqual([]);
    }
  });

  it('leaves every view hidden when the word comes after they all went', () => {
    const { clock, guard, repositories, branches, commit } = setup();
    repositories.hide(guard);
    branches.hide(guard);
    commit.hide(guard);
    clock.advance(20);
    guard.menuClosedByBlur(repositories);
    clock.advance(LATE_WORD_MS);
    for (const v of [repositories, branches, commit]) expect(v.shows).toEqual([]);
  });

  it('leaves the last view shown folded: that cannot be told from the side bar going', () => {
    const { clock, guard, repositories, branches, commit } = setup();
    commit.visible = false;
    repositories.visible = false;
    guard.menuClosedByBlur(branches);
    branches.hide(guard);
    clock.advance(SETTLE_MS);
    expect(branches.shows).toEqual([]);
  });

  it('does nothing for a view shown again before the hide is judged', () => {
    const { clock, guard, repositories, branches } = setup();
    guard.menuClosedByBlur(repositories);
    branches.hide(guard);
    branches.visible = true;
    clock.advance(SETTLE_MS);
    expect(branches.shows).toEqual([]);
    expect(repositories.shows).toEqual([]);
  });

  it('undoes one fold per menu closed', () => {
    const { clock, guard, repositories, branches } = setup();
    guard.menuClosedByBlur(repositories);
    branches.hide(guard);
    clock.advance(SETTLE_MS);
    expect(branches.shows).toEqual([true]);
    // The next click on the bar is a fold on purpose.
    clock.advance(100);
    branches.hide(guard);
    clock.advance(SETTLE_MS);
    expect(branches.visible).toBe(false);
    expect(branches.shows).toEqual([true]);
  });

  it('brings back the folded view without moving the keyboard when the menu’s view is gone', () => {
    const { clock, guard, repositories, branches } = setup();
    guard.menuClosedByBlur(repositories);
    repositories.visible = false; // folded without a word to the guard
    branches.hide(guard);
    clock.advance(SETTLE_MS);
    expect(branches.shows).toEqual([true]);
    expect(repositories.shows).toEqual([]);
  });

  it('ignores a word from a page it does not watch', () => {
    const { clock, guard, branches } = setup();
    guard.menuClosedByBlur(new FakeView('Log'));
    branches.hide(guard);
    clock.advance(SETTLE_MS);
    expect(branches.shows).toEqual([]);
  });

  it('forgets a disposed view: its hide, and the menu closed in it', () => {
    const { clock, guard, repositories, branches, forget } = setup();
    guard.menuClosedByBlur(repositories);
    forget.get(repositories)?.();
    branches.hide(guard);
    clock.advance(SETTLE_MS);
    expect(branches.shows).toEqual([]);

    guard.menuClosedByBlur(branches);
    forget.get(branches)?.();
    branches.hide(guard);
    clock.advance(SETTLE_MS);
    expect(branches.shows).toEqual([]);
  });

  it('forgets the hides of a disposed view, which a late word then leaves alone', () => {
    const { clock, guard, repositories, branches, forget } = setup();
    branches.hide(guard);
    forget.get(branches)?.();
    clock.advance(SETTLE_MS + 5);
    guard.menuClosedByBlur(repositories);
    clock.advance(LATE_WORD_MS);
    expect(branches.shows).toEqual([]);
  });
});
