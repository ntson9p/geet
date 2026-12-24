/**
 * POST-P14et — the History panel's list with merge commits hidden: what git is
 * asked, and the cursor a page sends back for the next rows.
 */
import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor, flatArgs, sharedStart, type FlatCursor } from '../../../src/history/flatList';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);

describe('flatArgs', () => {
  it('leaves merges out and keeps what each brought in where it was, not among the others by date', () => {
    const args = flatArgs([A], { not: [B], count: 101, skip: 0 });
    expect(args[0]).toBe('log');
    expect(args).toContain('--no-merges');
    expect(args).toContain('--topo-order');
    expect(args).not.toContain('--first-parent');
    expect(args).toContain('--max-count=101');
    expect(args.slice(-3)).toEqual([A, `^${B}`, '--']);
    expect(args.some((a) => a.startsWith('--skip'))).toBe(false);
    expect(args).not.toContain('--ignore-missing');
  });

  it('goes on after the rows listed, and may name a commit that is not there', () => {
    const args = flatArgs([A], { not: [`${A}~100`], count: 11, skip: 100, ignoreMissing: true });
    expect(args).toContain('--skip=100');
    expect(args.indexOf('--ignore-missing')).toBeLessThan(args.indexOf(A));
  });
});

describe('the cursor a page sends back', () => {
  const cursors: FlatCursor[] = [
    { part: 'own', skip: 100 },
    { part: 'shared', from: [A], skip: 0 },
    { part: 'shared', from: [A, B], to: B, skip: 40 },
    { part: 'shared', from: [A], to: null, skip: 7 },
  ];
  it('comes back as it was', () => {
    for (const at of cursors) expect(decodeCursor(encodeCursor(at))).toEqual(at);
  });

  it('is refused when it is anything else: it ends up on a git command line', () => {
    for (const raw of [undefined, 3, '', 'own:', 'own:-1', 'own:1 ', `shared:${A}`, 'shared:--all:?:0', `shared:${A}:HEAD:0`, `shared:${A},:?:0`]) {
      expect(decodeCursor(raw)).toBeUndefined();
    }
  });
});

describe('sharedStart', () => {
  it('is where the branch and its base meet, and nowhere when they share nothing', () => {
    expect(sharedStart({ shared: [A] })).toEqual({ part: 'shared', from: [A], skip: 0 });
    expect(sharedStart({ shared: [] })).toBeUndefined();
  });

  it('is one stretch to the end of the history with a filter, whose order needs no other (POST-P14eu)', () => {
    const filter = { text: 'fix', regex: false, matchCase: false, authors: [] };
    expect(sharedStart({ shared: [A], filter })).toEqual({ part: 'shared', from: [A], to: null, skip: 0 });
  });
});
