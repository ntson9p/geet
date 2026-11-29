import { describe, expect, it } from 'vitest';
import {
  CHECKOUT_GREP,
  parseCheckoutEvents,
  parseReflog,
  REFLOG_ARGS,
} from '../../../../../src/core/git/parsers/reflog';
import { fixture } from './fixtures';

describe('reflog parsers (captured fixture)', () => {
  const raw = fixture('reflog-checkouts.bin');

  it('parses all reflog entries', () => {
    const entries = parseReflog(raw);
    expect(entries.length).toBe(7);
    expect(entries.every((e) => e.time > 1_700_000_000)).toBe(true);
    expect(entries[entries.length - 1]!.subject).toBe('commit (initial): base');
  });

  it('extracts only checkout events, newest first', () => {
    const events = parseCheckoutEvents(raw);
    expect(events).toHaveLength(4);
    expect(events[0]).toMatchObject({ from: 'feature/one', to: 'main' });
    expect(events[1]).toMatchObject({ from: 'main', to: 'feature/one' });
    // reset/commit entries are filtered out
    expect(events.every((e) => e.to === 'main' || e.to === 'feature/one')).toBe(true);
  });

  it('handles detached-HEAD checkout subjects (synthetic)', () => {
    const out = '1767323045\0checkout: moving from main to 6d93daf906024dea7ada173b685b437088fc686e\x1e\n';
    const [e] = parseCheckoutEvents(out);
    expect(e?.from).toBe('main');
    expect(e?.to).toBe('6d93daf906024dea7ada173b685b437088fc686e');
  });

  it('handles branch names containing " to " in the from side (synthetic)', () => {
    const out = '1767323045\0checkout: moving from how to do it to main\x1e\n';
    const [e] = parseCheckoutEvents(out);
    expect(e?.from).toBe('how to do it');
    expect(e?.to).toBe('main');
  });
});

// POST-P14do: the entry's own time, from its selector under `--date=unix`, not the commit's.
describe('reflog times (POST-P14do)', () => {
  it('asks git for each entry’s selector with its time, and for switches only', () => {
    expect(REFLOG_ARGS).toEqual(['--date=unix', '--format=%gd%x00%gs%x1e']);
    expect(CHECKOUT_GREP).toBe('--grep-reflog=checkout: moving from ');
  });

  it('reads the time in a selector, HEAD@{…}', () => {
    const out =
      'HEAD@{1795950366}\0checkout: moving from main to branches-sort\x1e\n' +
      'HEAD@{1795930010}\0checkout: moving from merge-connections to main\x1e\n';
    expect(parseCheckoutEvents(out)).toEqual([
      { from: 'main', to: 'branches-sort', time: 1795950366 },
      { from: 'merge-connections', to: 'main', time: 1795930010 },
    ]);
  });

  it('reads a worktree’s or a branch’s selector the same way', () => {
    const [e] = parseReflog('refs/heads/main@{1795950366}\0commit: x\x1e\n');
    expect(e).toEqual({ time: 1795950366, subject: 'commit: x' });
  });

  it('skips an entry whose time it cannot read', () => {
    expect(parseReflog('HEAD@{0}\0a\x1eHEAD@{2 days ago}\0b\x1e')).toEqual([{ time: 0, subject: 'a' }]);
  });
});
