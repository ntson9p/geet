/**
 * What git looks for with `--grep` and `--author`. One command has one kind of
 * pattern for both: plain text (`--fixed-strings`) or a regular expression.
 * Pure and vscode-free.
 */

/**
 * Plain text as a regular expression that finds just that, in Perl's or an
 * extended one: an author beside an expression, `dependabot\[bot\]`.
 */
export function escapePattern(text: string): string {
  return text.replace(/[\\^$.|?*+()[\]{}]/gu, '\\$&');
}
