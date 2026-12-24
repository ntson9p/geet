/**
 * What git looks for with `--grep` and `--author`. One command has one kind of
 * pattern for both: plain text (`--fixed-strings`) or a regular expression.
 *
 * **Which regular expressions:** Perl's, git permitting. `\d` in an extended
 * one is the letter d, so `JIRA-\d+` finds nothing and says nothing. A git built
 * without them (Apple's) refuses (`lacksPerl`), and is asked again with
 * `extendedPattern`.
 *
 * Pure and vscode-free.
 */

/**
 * Plain text as a regular expression that finds just that, in Perl's or an
 * extended one: an author beside an expression, `dependabot\[bot\]`.
 */
export function escapePattern(text: string): string {
  return text.replace(/[\\^$.|?*+()[\]{}]/gu, '\\$&');
}

/** A Perl pattern's `\d` and `\D` as an extended one has them. */
export function extendedPattern(pattern: string): string {
  let out = '';
  let inSet = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === '\\' && i + 1 < pattern.length) {
      const next = pattern[++i]!;
      if (next === 'd') out += inSet ? '0-9' : '[0-9]';
      else if (next === 'D' && !inSet) out += '[^0-9]';
      else out += c + next;
      continue;
    }
    if (c === '[' && !inSet) inSet = true;
    else if (c === ']' && inSet) inSet = false;
    out += c;
  }
  return out;
}

/** Whether git has no Perl regular expressions. */
export function lacksPerl(stderr: string): boolean {
  return /cannot use Perl-compatible regexes/iu.test(stderr);
}
