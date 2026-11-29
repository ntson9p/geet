import { describe, expect, it } from 'vitest';
import { LCS_CELL_CAP, matchLines, type LineMatch } from '../../../../src/merge/chunks/lineMatch';

/**
 * POST-P14dm. Which lines two texts share: the comparison under every chunk of
 * the connected merge editor.
 */
const L = (s: string): string[] => s.split('|');

/** Every match pairs equal lines, in order, without overlap. */
function expectValid(a: readonly string[], b: readonly string[], matches: readonly LineMatch[]): void {
  let pa = 0;
  let pb = 0;
  for (const m of matches) {
    expect(m.len).toBeGreaterThan(0);
    expect(m.a).toBeGreaterThanOrEqual(pa);
    expect(m.b).toBeGreaterThanOrEqual(pb);
    for (let k = 0; k < m.len; k++) expect(a[m.a + k]).toBe(b[m.b + k]);
    pa = m.a + m.len;
    pb = m.b + m.len;
  }
  expect(pa).toBeLessThanOrEqual(a.length);
  expect(pb).toBeLessThanOrEqual(b.length);
}

describe('matchLines', () => {
  it('pairs two equal texts as one run, and two unlike texts not at all', () => {
    expect(matchLines(L('a|b|c'), L('a|b|c'))).toEqual([{ a: 0, b: 0, len: 3 }]);
    expect(matchLines(L('a|b'), L('x|y'))).toEqual([]);
    expect(matchLines([], L('a'))).toEqual([]);
    expect(matchLines(L('a'), [])).toEqual([]);
  });

  it('leaves an inserted, a deleted and a replaced line between two runs', () => {
    expect(matchLines(L('1|2|3'), L('1|x|2|3'))).toEqual([
      { a: 0, b: 0, len: 1 },
      { a: 1, b: 2, len: 2 },
    ]);
    expect(matchLines(L('1|2|3|4'), L('1|4'))).toEqual([
      { a: 0, b: 0, len: 1 },
      { a: 3, b: 1, len: 1 },
    ]);
    expect(matchLines(L('1|2|3'), L('1|x|3'))).toEqual([
      { a: 0, b: 0, len: 1 },
      { a: 2, b: 2, len: 1 },
    ]);
  });

  it('reads a function added after another as a blank line, its body and its brace', () => {
    // The other reading ("the brace above, a blank line, its body") would glue
    // the new function to the last line of the one above: a change to that line
    // on the other side of a merge would then be a conflict with it.
    const a = L('f() {|  a|}|end');
    const b = L('f() {|  a|}||g() {|  b|}|end');
    expect(matchLines(a, b)).toEqual([
      { a: 0, b: 0, len: 3 },
      { a: 3, b: 7, len: 1 },
    ]);
  });

  it('moves a block that could sit one line higher as far down as it goes', () => {
    // Added: `}` `y` after the first `}`, or `y` `}` after it. The second.
    expect(matchLines(L('x|}|z'), L('x|}|y|}|z'))).toEqual([
      { a: 0, b: 0, len: 2 },
      { a: 2, b: 4, len: 1 },
    ]);
    // And the same for lines removed.
    expect(matchLines(L('x|}|y|}|z'), L('x|}|z'))).toEqual([
      { a: 0, b: 0, len: 2 },
      { a: 4, b: 2, len: 1 },
    ]);
  });

  it('pairs a repeated line with its first twin, on either side', () => {
    // Of two `E` lines the first is the one kept, as `diff` and git read it.
    expect(matchLines(L('X|E|E|C'), L('Y|E|Z'))).toEqual([{ a: 1, b: 1, len: 1 }]);
    expect(matchLines(L('Y|E|Z'), L('X|E|E|C'))).toEqual([{ a: 1, b: 1, len: 1 }]);
  });

  it('keeps a long file with a change at each end as two changes, not one', () => {
    // 3 000 × 3 000 lines is past what one table holds: the lines that occur
    // once on both sides cut it down first.
    const a: string[] = [];
    for (let i = 0; i < 3000; i++) a.push(`line ${i}`);
    const b = [...a];
    b[0] = 'first changed';
    b[2999] = 'last changed';
    expect(matchLines(a, b)).toEqual([{ a: 1, b: 1, len: 2998 }]);
  });

  it('leaves a gap too large to compare, with no line to cut it by, as one change', () => {
    const a = ['p'];
    const b = ['p'];
    for (let i = 0; i < 1100; i++) {
      a.push('a', 'b');
      b.push('b', 'a');
    }
    a.push('s');
    b.push('s');
    expect(2200 * 2200).toBeGreaterThan(LCS_CELL_CAP);
    expect(matchLines(a, b)).toEqual([
      { a: 0, b: 0, len: 1 },
      { a: 2201, b: 2201, len: 1 },
    ]);
  });

  it('answers a valid pairing for texts full of repeated lines', () => {
    const words = ['{', '}', '', 'x++;', 'return;'];
    let seed = 7;
    const next = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed;
    };
    for (let round = 0; round < 50; round++) {
      const a: string[] = [];
      const b: string[] = [];
      for (let i = 0; i < 40; i++) a.push(next() % 3 === 0 ? `u${i}` : (words[next() % words.length] as string));
      for (const line of a) {
        const r = next() % 10;
        if (r === 0) continue; // dropped
        if (r === 1) b.push(`n${next() % 100}`); // one added before it
        b.push(r === 2 ? 'changed' : line);
      }
      expectValid(a, b, matchLines(a, b));
    }
  });
});
