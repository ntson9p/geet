import { describe, expect, it } from 'vitest';
import type { CheckoutEvent } from '../../../src/core/git/parsers/reflog';
import { lastUsedBranches, recentOf } from '../../../src/branches/refService';

const DAY = 24 * 60 * 60;
const NOW = 1_700_000_000;

/** A switch `from` → `to`, `daysAgo` days ago. */
function ev(from: string, to: string, daysAgo: number): CheckoutEvent {
  return { from, to, time: NOW - daysAgo * DAY };
}

/** Names, the last used first. */
function order(events: readonly CheckoutEvent[], existing: readonly string[]): string[] {
  return lastUsedBranches(events, new Set(existing)).map((u) => u.name);
}

// POST-P14do: the last time each branch was used, not a score of how often.
describe('lastUsedBranches', () => {
  it('puts the branch left yesterday above one switched between sixteen times two weeks ago', () => {
    // What the Recent tab got wrong: frequency × recency put new-way-8 on top.
    const events: CheckoutEvent[] = [ev('merge-connections', 'main', 0.1), ev('main', 'merge-connections', 1)];
    for (let i = 0; i < 8; i++) {
      events.push(ev('new-way-7', 'new-way-8', 14 + i * 0.01), ev('new-way-8', 'new-way-7', 14.005 + i * 0.01));
    }
    expect(order(events, ['main', 'merge-connections', 'new-way-7', 'new-way-8'])).toEqual([
      'main',
      'merge-connections',
      'new-way-8',
      'new-way-7',
    ]);
  });

  it('dates a branch by when it was left, not by when it was switched to', () => {
    // On `long` for a week, then `short` for an hour, then back to main.
    const events = [ev('short', 'main', 0), ev('long', 'short', 0.05), ev('main', 'long', 7)];
    const used = lastUsedBranches(events, new Set(['main', 'long', 'short']));
    expect(used).toEqual([
      { name: 'main', time: NOW },
      { name: 'short', time: NOW },
      { name: 'long', time: NOW - 0.05 * DAY },
    ]);
  });

  it('includes the branch checked out, first, dated when it was switched to', () => {
    const used = lastUsedBranches([ev('main', 'feature', 2)], new Set(['main', 'feature']));
    expect(used[0]).toEqual({ name: 'feature', time: NOW - 2 * DAY });
  });

  it('counts the branch a clone started on, which is only ever switched away from', () => {
    expect(order([ev('main', 'feature', 1)], ['main', 'feature'])).toEqual(['feature', 'main']);
  });

  it('leaves out branches since deleted, and detached checkouts', () => {
    const events = [
      ev('gone', 'main', 0.5),
      ev('main', '6d93daf906024dea7ada173b685b437088fc686e', 1),
      ev('alive', 'main', 2),
    ];
    expect(order(events, ['main', 'alive'])).toEqual(['main', 'alive']);
  });

  it('keeps the reflog’s order for switches in the same second', () => {
    // A script's switches: one second, newest first as the reflog lists them.
    const events = [ev('b', 'main', 0), ev('a', 'b', 0), ev('main', 'a', 0)];
    expect(order(events, ['main', 'a', 'b'])).toEqual(['main', 'b', 'a']);
  });

  it('sorts by time when a clock set back put an older time first', () => {
    // The panel sorts by these times too, so the popup agrees with it.
    const events = [ev('a', 'b', 3), ev('c', 'd', 1)];
    expect(order(events, ['a', 'b', 'c', 'd'])).toEqual(['d', 'c', 'b', 'a']);
  });

  it('lists each branch once, at its newest use', () => {
    const events = [ev('a', 'b', 0), ev('b', 'a', 1), ev('a', 'b', 2), ev('b', 'a', 3)];
    const used = lastUsedBranches(events, new Set(['a', 'b']));
    expect(used.map((u) => u.name)).toEqual(['b', 'a']);
    expect(used.map((u) => u.time)).toEqual([NOW, NOW]);
  });

  it('has nothing to say without switches', () => {
    expect(lastUsedBranches([], new Set(['main']))).toEqual([]);
  });
});

// POST-P14dv: the Branches popup's Recent beyond the branch checked out, which heads it.
describe('recentOf', () => {
  const uses = [
    { name: 'main', time: 50 },
    { name: 'develop', time: 40 },
    { name: 'feature/a', time: 30 },
    { name: 'feature/b', time: 20 },
  ];

  it('lists the last used first, the branch checked out left out, up to the count', () => {
    expect(recentOf(uses, 'main', 5)).toEqual(['develop', 'feature/a', 'feature/b']);
    expect(recentOf(uses, 'develop', 2)).toEqual(['main', 'feature/a']);
  });

  it('keeps every branch when none is checked out (a detached HEAD), and none for a count of 0', () => {
    expect(recentOf(uses, undefined, 5)).toEqual(['main', 'develop', 'feature/a', 'feature/b']);
    expect(recentOf(uses, 'main', 0)).toEqual([]);
    expect(recentOf(uses, 'main', -1)).toEqual([]);
  });
});
