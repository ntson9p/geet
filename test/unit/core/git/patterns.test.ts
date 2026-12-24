/** POST-P14ev, POST-P14ew — text and expressions as git is given them. */
import { describe, expect, it } from 'vitest';
import { escapePattern, extendedPattern, lacksPerl } from '../../../../src/core/git/patterns';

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

describe('a git without Perl expressions', () => {
  it('is known by what it says', () => {
    expect(lacksPerl('fatal: cannot use Perl-compatible regexes when not compiled with USE_LIBPCRE')).toBe(true);
    expect(lacksPerl("fatal: command line, 'a(': missing closing parenthesis")).toBe(false);
  });

  it('is given the digits spelled out, in a set and out of one, and the rest as it was', () => {
    expect(extendedPattern('[\\d.]+\\D\\.\\\\d')).toBe('[0-9.]+[^0-9]\\.\\\\d');
    expect(extendedPattern('^fix(es)? \\w+$')).toBe('^fix(es)? \\w+$');
  });
});
