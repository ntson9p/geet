/**
 * POST-P14dm · the words that differ inside a modified chunk, for the
 * connected merge editor's `Highlight words`.
 *
 * A changed block is tinted whole; the words that actually differ from the
 * base get the full colour on top, as in IntelliJ (`MergeInnerDifferences`).
 * Text is cut into words, runs of blanks and single other characters, and the
 * exact LCS of `core/patch/lineDiff` pairs them. Blanks are never highlighted
 * by themselves: a re-indented line is not a changed word.
 *
 * Pure.
 */
import { lcsBlocks } from '../../core/patch/lineDiff';

/** `[start, end)` character offsets into the text given. */
export interface TextSpan {
  start: number;
  end: number;
}

interface Token {
  text: string;
  start: number;
}

const WORD = /[\p{L}\p{N}_]/u;

export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const start = i;
    const ch = text[i] as string;
    if (WORD.test(ch)) {
      while (i < text.length && WORD.test(text[i] as string)) i++;
    } else if (ch === ' ' || ch === '\t') {
      while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++;
    } else {
      // Punctuation and line ends stand alone. A surrogate pair stays whole.
      const code = text.codePointAt(i) ?? 0;
      i += code > 0xffff ? 2 : 1;
    }
    tokens.push({ text: text.slice(start, i), start });
  }
  return tokens;
}

const isBlank = (token: Token): boolean => /^[ \t\r\n]+$/.test(token.text);

function spansOf(tokens: readonly Token[], from: number, to: number, out: TextSpan[]): void {
  // Trim blanks at both ends of the run: they are not the change.
  let a = from;
  let b = to;
  while (a < b && isBlank(tokens[a] as Token)) a++;
  while (b > a && isBlank(tokens[b - 1] as Token)) b--;
  if (a >= b) return;
  const first = tokens[a] as Token;
  const last = tokens[b - 1] as Token;
  const start = first.start;
  const end = last.start + last.text.length;
  const prev = out[out.length - 1];
  if (prev && prev.end >= start) prev.end = Math.max(prev.end, end);
  else out.push({ start, end });
}

/**
 * The stretches of `a` and of `b` that the other does not have. `undefined`
 * when the two are too long to compare word by word: the caller then tints
 * the block as a whole.
 */
export function wordDifferences(a: string, b: string): { a: TextSpan[]; b: TextSpan[] } | undefined {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.length * tb.length > 2_000_000) return undefined;
  const blocks = lcsBlocks(
    ta.map((t) => t.text),
    tb.map((t) => t.text),
  );
  const outA: TextSpan[] = [];
  const outB: TextSpan[] = [];
  for (const [aStart, aEnd, bStart, bEnd] of blocks) {
    spansOf(ta, aStart, aEnd, outA);
    spansOf(tb, bStart, bEnd, outB);
  }
  return { a: outA, b: outB };
}

export interface InnerDifferences {
  left: TextSpan[];
  base: TextSpan[];
  right: TextSpan[];
}

function mergeSpans(spans: TextSpan[]): TextSpan[] {
  spans.sort((p, q) => p.start - q.start);
  const out: TextSpan[] = [];
  for (const s of spans) {
    const prev = out[out.length - 1];
    if (prev && prev.end >= s.start) prev.end = Math.max(prev.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

/**
 * The differing words of a chunk's three texts, each against the base (the
 * result's lines). A side given as `undefined` takes no part: it did not
 * change here, or it has been dealt with. With fewer than two texts there is
 * nothing to compare, and with either side empty the block is all change.
 */
export function innerDifferences(
  left: string | undefined,
  base: string | undefined,
  right: string | undefined,
): InnerDifferences | undefined {
  const present = [left, base, right].filter((t) => t !== undefined).length;
  if (present < 2) return undefined;
  if (left !== undefined && base !== undefined && right !== undefined) {
    const l = wordDifferences(base, left);
    const r = wordDifferences(base, right);
    if (!l || !r) return undefined;
    return { left: l.b, base: mergeSpans([...l.a, ...r.a]), right: r.b };
  }
  // Two of the three: compare the pair there is.
  const first = left !== undefined ? left : (base as string);
  const second = right !== undefined ? right : (base as string);
  const d = wordDifferences(first, second);
  if (!d) return undefined;
  return {
    left: left !== undefined ? d.a : [],
    base: base !== undefined ? (left !== undefined ? d.b : d.a) : [],
    right: right !== undefined ? d.b : [],
  };
}
