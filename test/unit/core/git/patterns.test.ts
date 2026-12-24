/** POST-P14ev — text as a pattern git finds just that with. */
import { describe, expect, it } from 'vitest';
import { escapePattern } from '../../../../src/core/git/patterns';

describe('escapePattern', () => {
  it('takes every sign of an expression as itself, and leaves the rest alone', () => {
    expect(escapePattern('dependabot[bot] <49+dependabot[bot]@users.invalid>')).toBe(
      'dependabot\\[bot\\] <49\\+dependabot\\[bot\\]@users\\.invalid>',
    );
    expect(escapePattern('a\\b^$|?*(){}')).toBe('a\\\\b\\^\\$\\|\\?\\*\\(\\)\\{\\}');
    expect(escapePattern("Đặng O'Neil-Smith <d_o@x-y>")).toBe("Đặng O'Neil-Smith <d_o@x-y>");
  });

  it.each(['A.B (x) <a.b@x.invalid>', 'C++ {bot} | $HOME ^ \\ ?*'])('finds %s, and not a look-alike', (text) => {
    const pattern = new RegExp(`^${escapePattern(text)}$`, 'u');
    expect(pattern.test(text)).toBe(true);
    expect(pattern.test(text.replace(/[.+]/u, 'x'))).toBe(false);
  });
});
