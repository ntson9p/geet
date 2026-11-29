import { describe, expect, it } from 'vitest';
import { innerDifferences, tokenize, wordDifferences } from '../../../../src/merge/chunks/wordDiff';

/**
 * POST-P14dm. The words that differ inside a modified chunk: what the
 * connected merge editor picks out in full colour on a lighter block.
 */
describe('tokenize', () => {
  it('cuts text into words, runs of blanks and single other characters', () => {
    expect(tokenize('foo(bar_1,  baz)\n').map((t) => t.text)).toEqual([
      'foo',
      '(',
      'bar_1',
      ',',
      '  ',
      'baz',
      ')',
      '\n',
    ]);
  });

  it('remembers where each token starts', () => {
    expect(tokenize('a + b').map((t) => t.start)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('wordDifferences', () => {
  it('finds the one word that changed', () => {
    expect(wordDifferences('List<String> author,', 'List<String> authors,')).toEqual({
      a: [{ start: 13, end: 19 }],
      b: [{ start: 13, end: 20 }],
    });
  });

  it('does not count blanks alone as a difference', () => {
    expect(wordDifferences('return a + b;', 'return a  +  b;')).toEqual({ a: [], b: [] });
  });

  it('joins what was added across a line end into one stretch', () => {
    // `) {` is kept; `,` a line end and `boolean illustrated` came in before it.
    expect(wordDifferences('int pages) {', 'int pages,\nboolean illustrated) {')).toEqual({
      a: [],
      b: [{ start: 9, end: 30 }],
    });
  });

  it('gives up on texts too long to compare word by word', () => {
    expect(wordDifferences('a '.repeat(1500), 'b '.repeat(1500))).toBeUndefined();
  });
});

describe('innerDifferences', () => {
  it('compares each side with the base, and marks in the base what either changed', () => {
    expect(innerDifferences('x = left;', 'x = base;', 'y = base;')).toEqual({
      left: [{ start: 4, end: 8 }],
      base: [
        { start: 0, end: 1 },
        { start: 4, end: 8 },
      ],
      right: [{ start: 0, end: 1 }],
    });
  });

  it('with one side out of it, compares the other with the base', () => {
    expect(innerDifferences('x = left;', 'x = base;', undefined)).toEqual({
      left: [{ start: 4, end: 8 }],
      base: [{ start: 4, end: 8 }],
      right: [],
    });
    expect(innerDifferences(undefined, 'x = base;', 'x = right;')).toEqual({
      left: [],
      base: [{ start: 4, end: 8 }],
      right: [{ start: 4, end: 9 }],
    });
  });

  it('with no base lines, compares the two sides', () => {
    expect(innerDifferences('one two', undefined, 'one three')).toEqual({
      left: [{ start: 4, end: 7 }],
      base: [],
      right: [{ start: 4, end: 9 }],
    });
  });

  it('has nothing to compare one text with', () => {
    expect(innerDifferences('only', undefined, undefined)).toBeUndefined();
    expect(innerDifferences(undefined, undefined, undefined)).toBeUndefined();
  });
});
