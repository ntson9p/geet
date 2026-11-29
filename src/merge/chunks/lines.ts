/**
 * POST-P14dm · the connected merge editor's line model.
 *
 * The editor in the page (Monaco) counts lines as VS Code does: every `\r\n`,
 * `\n` and lone `\r` ends a line, so a text with N line ends has N + 1 lines
 * and a final newline shows as an empty last line. The chunks are computed on
 * the same lines the panes show, which keeps a chunk's line numbers and the
 * panes' in step. Line ends are not part of a line: a side that only changed
 * its line ends shows no change, as in IntelliJ, and the result is written
 * with one line end throughout (`dominantEol` of the user's side).
 *
 * Pure: no vscode, no DOM. The page and the unit tests both import it.
 */

export type Eol = '\n' | '\r\n';

/** Half-open line range `[start, end)`, 0-based. `start === end` is a point between lines. */
export interface LineRange {
  start: number;
  end: number;
}

export function splitLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/);
}

/**
 * The line end a text mostly uses, by the rule the editor itself applies to a
 * text it opens: `\r\n` when more than half of the line ends have a `\r`.
 */
export function dominantEol(text: string, fallback: Eol = '\n'): Eol {
  let cr = 0;
  let total = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      cr++;
      total++;
      if (text.charCodeAt(i + 1) === 10) i++;
    } else if (c === 10) {
      total++;
    }
  }
  if (total === 0) return fallback;
  return cr > total / 2 ? '\r\n' : '\n';
}

export function rangeLength(range: LineRange): number {
  return range.end - range.start;
}

export function isEmptyRange(range: LineRange): boolean {
  return range.start === range.end;
}

/** Whether two line runs hold the same lines. */
export function sameLines(
  a: readonly string[],
  aRange: LineRange,
  b: readonly string[],
  bRange: LineRange,
): boolean {
  const n = aRange.end - aRange.start;
  if (bRange.end - bRange.start !== n) return false;
  for (let i = 0; i < n; i++) {
    if (a[aRange.start + i] !== b[bRange.start + i]) return false;
  }
  return true;
}
