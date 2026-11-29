import { describe, expect, it } from 'vitest';
import { syncPoints, transferLine } from '../../../../src/merge/chunks/syncScroll';

/**
 * POST-P14dm. Which line of one pane sits beside a line of another: what
 * keeps the connected merge editor's three panes level while they scroll.
 */
describe('syncPoints', () => {
  it('lists both tops, each chunk\'s top and foot, both ends', () => {
    const points = syncPoints(
      [
        [{ start: 2, end: 4 }, { start: 2, end: 9 }],
        [{ start: 6, end: 6 }, { start: 11, end: 12 }],
      ],
      10,
      16,
    );
    expect(points).toEqual([
      [0, 0],
      [2, 2],
      [4, 9],
      [6, 11],
      [6, 12],
      [10, 16],
    ]);
  });
});

describe('transferLine', () => {
  // Pane A's lines 2–3 are a chunk that is lines 2–8 in pane B; at A's line 6
  // B has one line A lacks.
  const points = syncPoints(
    [
      [{ start: 2, end: 4 }, { start: 2, end: 9 }],
      [{ start: 6, end: 6 }, { start: 11, end: 12 }],
    ],
    10,
    16,
  );

  it('keeps a line beside its twin outside the chunks', () => {
    expect(transferLine(points, 0)).toBe(0);
    expect(transferLine(points, 1)).toBe(1);
    expect(transferLine(points, 4)).toBe(9); // the first line after the chunk
    expect(transferLine(points, 5)).toBe(10);
    expect(transferLine(points, 9)).toBe(15);
  });

  it('walks a chunk line for line while both sides have lines', () => {
    expect(transferLine(points, 2)).toBe(2);
    expect(transferLine(points, 3)).toBe(3);
  });

  it('lets the shorter side wait at the chunk\'s foot while the longer one passes', () => {
    // From B, lines 2–8 are all inside the chunk; A has only two lines for it.
    expect([2, 5, 8].map((line) => transferLine(points, line, false))).toEqual([2, 4, 4]);
    expect(transferLine(points, 9, false)).toBe(4);
  });

  it('skips a line the other pane does not have', () => {
    expect(transferLine(points, 6)).toBe(12);
    expect(transferLine(points, 7)).toBe(13);
    expect([10, 11, 12].map((line) => transferLine(points, line, false))).toEqual([5, 6, 6]);
  });

  it('keeps the distance from the end past the last point', () => {
    expect(transferLine(points, 10)).toBe(16);
    expect(transferLine(points, 12)).toBe(18);
    expect([15, 16].map((line) => transferLine(points, line, false))).toEqual([9, 10]);
  });

  it('never goes back as the line goes forward', () => {
    let last = -1;
    for (let line = 0; line < 10; line++) {
      const to = transferLine(points, line);
      expect(to).toBeGreaterThanOrEqual(last);
      last = to;
    }
  });
});
