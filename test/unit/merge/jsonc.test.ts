import { describe, expect, it } from 'vitest';
import { parseJsonc, stripJsonComments } from '../../../src/merge/jsonc';

/**
 * POST-P14dm. A theme and a language configuration are JSON with comments and
 * trailing commas: the connected merge editor reads both.
 */
describe('parseJsonc', () => {
  it('reads past line and block comments and a comma after the last item', () => {
    const text =
      '{\n  // a comment\n  "a": 1, /* block */ "b": [1, 2,], "c": "x // not a comment", "d": "q\\"uote /* no */",\n}';
    expect(parseJsonc(text)).toEqual({
      a: 1,
      b: [1, 2],
      c: 'x // not a comment',
      d: 'q"uote /* no */',
    });
  });

  it('skips a byte order mark, and a comment between a comma and the closing bracket', () => {
    expect(parseJsonc('﻿{"a": [1, /* in */ 2 , ] , }')).toEqual({ a: [1, 2] });
  });

  it('still fails on what is not JSON at all', () => {
    expect(() => parseJsonc('{ nope')).toThrow();
  });
});

describe('stripJsonComments', () => {
  it('leaves strings as they are', () => {
    expect(stripJsonComments('{"a": "//x", /* y */ "b": 2 // z\n}')).toBe('{"a": "//x",  "b": 2 \n}');
  });

  it('leaves plain JSON untouched', () => {
    const text = '{"a":[1,2],"b":{"c":"d"}}';
    expect(stripJsonComments(text)).toBe(text);
  });

  it('ends an unclosed block comment at the end of the text', () => {
    expect(stripJsonComments('{} /* never closed')).toBe('{} ');
  });
});
