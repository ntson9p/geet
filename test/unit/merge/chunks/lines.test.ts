import { describe, expect, it } from 'vitest';
import { dominantEol, isEmptyRange, rangeLength, sameLines, splitLines } from '../../../../src/merge/chunks/lines';

/**
 * POST-P14dm. The connected merge editor counts lines as the editor in its
 * panes does, so a chunk's line numbers and a pane's agree.
 */
describe('splitLines', () => {
  it('ends a line at \\r\\n, \\n and a lone \\r; a final line end leaves an empty last line', () => {
    expect(splitLines('a\r\nb\rc\n')).toEqual(['a', 'b', 'c', '']);
    expect(splitLines('a\nb')).toEqual(['a', 'b']);
  });

  it('an empty text is one empty line', () => {
    expect(splitLines('')).toEqual(['']);
  });
});

describe('dominantEol', () => {
  it('is \\r\\n when more than half of the line ends carry a \\r', () => {
    expect(dominantEol('a\r\nb\r\nc\n')).toBe('\r\n');
    expect(dominantEol('a\nb\nc\r\n')).toBe('\n');
    expect(dominantEol('a\r\nb\n')).toBe('\n'); // exactly half is not more than half
  });

  it('counts a lone \\r as one', () => {
    expect(dominantEol('a\rb\rc\n')).toBe('\r\n');
  });

  it('falls back when the text has no line end', () => {
    expect(dominantEol('abc')).toBe('\n');
    expect(dominantEol('abc', '\r\n')).toBe('\r\n');
  });
});

describe('line ranges', () => {
  it('compares two runs line for line', () => {
    const a = ['x', 'y', 'z'];
    const b = ['q', 'y', 'z', 'w'];
    expect(sameLines(a, { start: 1, end: 3 }, b, { start: 1, end: 3 })).toBe(true);
    expect(sameLines(a, { start: 0, end: 2 }, b, { start: 0, end: 2 })).toBe(false);
    expect(sameLines(a, { start: 1, end: 3 }, b, { start: 1, end: 4 })).toBe(false); // other lengths
    expect(sameLines(a, { start: 1, end: 1 }, b, { start: 3, end: 3 })).toBe(true); // two places between lines
  });

  it('knows a place between lines from a run', () => {
    expect(isEmptyRange({ start: 4, end: 4 })).toBe(true);
    expect(isEmptyRange({ start: 4, end: 5 })).toBe(false);
    expect(rangeLength({ start: 4, end: 9 })).toBe(5);
  });
});
