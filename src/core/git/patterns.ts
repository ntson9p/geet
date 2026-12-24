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

/** An expression to look for in the messages, for a git with Perl's or without. */
export function expressionArgs(pattern: string, perl: boolean): string[] {
  return perl
    ? ['--perl-regexp', `--grep=${pattern}`]
    : ['--extended-regexp', `--grep=${extendedPattern(pattern)}`];
}

/** Whether git has no Perl regular expressions. */
export function lacksPerl(stderr: string): boolean {
  return /cannot use Perl-compatible regexes/iu.test(stderr);
}

/**
 * Why git would not look for a regular expression, in its words, or undefined
 * for another failure: `fatal: command line, 'a(': missing closing parenthesis`.
 */
export function expressionRefusal(stderr: string): string | undefined {
  const line = /^fatal: command line, (.*)$/mu.exec(stderr)?.[1];
  if (line === undefined) return undefined;
  const why = line.slice(line.lastIndexOf("': ") + 1).replace(/^:?\s*/u, '').trim();
  return why.length > 0 ? why : 'not a regular expression';
}
