/**
 * POST-P14dm · the changes of a three-way merge, as IntelliJ's merge window
 * counts them (`ComparisonMergeUtil.FairMergeBuilder`, `MergeRangeUtil`).
 *
 * The base is compared with each side. A line all three keep is common ground;
 * every stretch between two such lines is one **chunk**, with its lines in the
 * left side, the base and the right side. A chunk only one side touched, or
 * both touched the same way, is a *change* (inserted, deleted or modified); a
 * chunk the two sides touched differently is a *conflict*. Two changes on
 * lines next to each other, with no common line between them, are one chunk,
 * as they are one conflict to git.
 *
 * Unlike `mergeCompute.ts` (git's own re-merge, conflicts only), this keeps
 * the changes git would have applied by itself, so the page can show where
 * every line of the result comes from and draw it. See D17.
 *
 * Pure and deterministic.
 */
import { isEmptyRange, sameLines, type LineRange } from './lines';
import { matchLines, type LineMatch } from './lineMatch';

export type ChunkKind = 'inserted' | 'deleted' | 'modified' | 'conflict';
export type Side = 'left' | 'right';
export type ThreeSide = 'left' | 'base' | 'right';

export interface ChunkSpec {
  left: LineRange;
  base: LineRange;
  right: LineRange;
  kind: ChunkKind;
  /** The sides that differ from the base here. A conflict has both. */
  leftChanged: boolean;
  rightChanged: boolean;
}

interface ThreeRange {
  left: LineRange;
  base: LineRange;
  right: LineRange;
}

/**
 * The stretches between lines common to all three, from the two comparisons
 * with the base. `leftMatches` and `rightMatches` have the base as their `a`.
 */
export function mergeRanges(
  leftMatches: readonly LineMatch[],
  rightMatches: readonly LineMatch[],
  leftLength: number,
  baseLength: number,
  rightLength: number,
): ThreeRange[] {
  const out: ThreeRange[] = [];
  let doneLeft = 0;
  let doneBase = 0;
  let doneRight = 0;
  const change = (toLeft: number, toBase: number, toRight: number): void => {
    if (toLeft === doneLeft && toBase === doneBase && toRight === doneRight) return;
    out.push({
      left: { start: doneLeft, end: toLeft },
      base: { start: doneBase, end: toBase },
      right: { start: doneRight, end: toRight },
    });
  };

  let p = 0;
  let q = 0;
  while (p < leftMatches.length && q < rightMatches.length) {
    const l = leftMatches[p] as LineMatch;
    const r = rightMatches[q] as LineMatch;
    const lEnd = l.a + l.len;
    const rEnd = r.a + r.len;
    if (lEnd <= r.a) {
      p++;
      continue;
    }
    if (rEnd <= l.a) {
      q++;
      continue;
    }
    // The base lines both comparisons keep.
    const baseStart = Math.max(l.a, r.a);
    const baseEnd = Math.min(lEnd, rEnd);
    const count = baseEnd - baseStart;
    const leftStart = l.b + (baseStart - l.a);
    const rightStart = r.b + (baseStart - r.a);
    change(leftStart, baseStart, rightStart);
    doneLeft = leftStart + count;
    doneBase = baseEnd;
    doneRight = rightStart + count;
    if (lEnd <= rEnd) p++;
    else q++;
  }
  change(leftLength, baseLength, rightLength);
  return out;
}

/** What a stretch is, by which of its three runs are empty and which are equal. */
export function classifyChunk(
  range: ThreeRange,
  left: readonly string[],
  base: readonly string[],
  right: readonly string[],
): ChunkSpec | undefined {
  const leftEmpty = isEmptyRange(range.left);
  const baseEmpty = isEmptyRange(range.base);
  const rightEmpty = isEmptyRange(range.right);
  const spec = (kind: ChunkKind, leftChanged: boolean, rightChanged: boolean): ChunkSpec => ({
    ...range,
    kind,
    leftChanged,
    rightChanged,
  });

  if (baseEmpty) {
    if (leftEmpty && rightEmpty) return undefined;
    if (leftEmpty) return spec('inserted', false, true);
    if (rightEmpty) return spec('inserted', true, false);
    return sameLines(left, range.left, right, range.right)
      ? spec('inserted', true, true)
      : spec('conflict', true, true);
  }
  if (leftEmpty && rightEmpty) return spec('deleted', true, true);

  const leftUnchanged = sameLines(base, range.base, left, range.left);
  const rightUnchanged = sameLines(base, range.base, right, range.right);
  // Lines a coarse comparison failed to pair: nothing changed here after all.
  if (leftUnchanged && rightUnchanged) return undefined;
  if (leftUnchanged) return spec(rightEmpty ? 'deleted' : 'modified', false, true);
  if (rightUnchanged) return spec(leftEmpty ? 'deleted' : 'modified', true, false);
  return sameLines(left, range.left, right, range.right)
    ? spec('modified', true, true)
    : spec('conflict', true, true);
}

/** Every chunk of the merge of `left` and `right` over `base`, in order. */
export function buildChunks(
  left: readonly string[],
  base: readonly string[],
  right: readonly string[],
): ChunkSpec[] {
  const ranges = mergeRanges(
    matchLines(base, left),
    matchLines(base, right),
    left.length,
    base.length,
    right.length,
  );
  const chunks: ChunkSpec[] = [];
  for (const range of ranges) {
    const chunk = classifyChunk(range, left, base, right);
    if (chunk) chunks.push(chunk);
  }
  return chunks;
}

export function changedOn(chunk: Pick<ChunkSpec, 'leftChanged' | 'rightChanged'>, side: Side): boolean {
  return side === 'left' ? chunk.leftChanged : chunk.rightChanged;
}
