/**
 * POST-P14dn · a merge in progress, from the connected panes to the separate
 * editors: `Reopen in Separate Editors`.
 *
 * The connected panes know every change of the file and which of them have
 * been dealt with (`ChunkModel`). The separate editors know blocks, each with
 * its three sides and its place in the Result (`MergeComputation`,
 * `TriMergeEditor`). What crosses is the Result's text as it stands, and a
 * block for every change not yet dealt with on both sides. A change already
 * dealt with is plain text from then on: which side it came from does not
 * cross.
 *
 * Each block keeps the separate editors' own rules:
 *
 * - Its region still holding the base's lines, it is **unresolved**, as every
 *   block there starts. So is a conflict one side of which was taken while its
 *   region holds that side's lines: the other side is still to decide. The
 *   separate editors decide it their way, though: Accept Yours and Accept
 *   Theirs write that side alone and Accept Both the two, yours first, where
 *   the connected panes' arrow would append the side not yet taken.
 * - Its region typed over, it is what the separate editors make of a block
 *   typed in (`reconcileBlock`): yours, theirs, both, or by hand. The magic
 *   wand there writes over unresolved blocks only, and the connected panes'
 *   never wrote over typed lines.
 *
 * A block's lines carry their line ends, as the Result document has them,
 * with the one line end the connected panes write the file with. The lines
 * of a change at the foot of the file are a whole-line region with nothing
 * below it, where taking a side may have to add or remove the line end of the
 * line above (a side that deleted the last lines, one that added lines after
 * a last line with no line end). So such a block starts one line higher, on
 * the line above, which then belongs to all three sides, and says what Accept
 * Both writes (`bothLines`).
 *
 * Pure: no vscode.
 */
import type { OpenChunk } from './chunks/chunkModel';
import { splitLines, type Eol } from './chunks/lines';
import { splitKeepEol, type BlockRange, type ConflictBlock, type MergeComputation, type MergeSegment } from './mergeCompute';

export interface Handover {
  /** The Result as the connected panes show it. */
  text: string;
  /** The changes not yet dealt with, from `ChunkModel.openChunks`. */
  chunks: readonly OpenChunk[];
}

const same = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((line, i) => line === b[i]);

const clamp = (n: number, low: number, high: number): number =>
  Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), low), high) : low;

/**
 * The separate editors' model of the merge `handover` describes. `eol` is the
 * line end the Result is written with; `stages` are the file's three stages,
 * which the separate editors' side panes show.
 */
export function mergeForSeparateEditors(
  handover: Handover,
  eol: Eol,
  stages: MergeComputation['stages'],
): MergeComputation {
  const rows = splitLines(handover.text);
  const n = rows.length;
  // The Result's lines with their ends, as the document numbers them: a final
  // line end leaves no empty last line here.
  const kept = splitKeepEol(handover.text);
  const keptAt = (row: number): number => Math.min(row, kept.length);

  // Top to bottom, and never over one another.
  const ordered = [...handover.chunks].sort((a, b) => a.start - b.start || a.end - b.end);
  const segments: MergeSegment[] = [];
  const blocks: ConflictBlock[] = [];
  const ranges: BlockRange[] = [];
  let floor = 0;
  let cursor = 0;
  ordered.forEach((chunk, id) => {
    const start = clamp(chunk.start, floor, n);
    const end = clamp(chunk.end, start, n);
    const foot = end === n;
    // The line above, for a change at the foot, when no other block has it.
    const above = foot && start > 0 && start - 1 >= floor ? rows[start - 1] : undefined;
    const from = above !== undefined ? start - 1 : start;
    floor = end;

    const sideLines = (lines: readonly string[]): string[] => {
      const all = above !== undefined ? [above, ...lines] : [...lines];
      if (all.length === 0) return [];
      return splitKeepEol(all.join(eol) + (foot ? '' : eol));
    };
    const now = rows.slice(start, end);
    const block: ConflictBlock = {
      id,
      base: sideLines(chunk.base),
      ours: sideLines(chunk.left),
      theirs: sideLines(chunk.right),
    };
    // At the foot, yours then theirs as they stand would run yours' last line
    // into theirs' first (and repeat the line above): both, said whole.
    if (foot) block.bothLines = sideLines([...chunk.left, ...chunk.right]);
    const waiting =
      same(now, chunk.base) ||
      (chunk.conflict && chunk.taken !== undefined && same(now, chunk.taken === 'left' ? chunk.left : chunk.right));
    if (!waiting) {
      if (same(now, chunk.left)) block.resolution = 'ours';
      else if (same(now, chunk.right)) block.resolution = 'theirs';
      else if (same(now, [...chunk.left, ...chunk.right])) block.resolution = 'both';
      else {
        block.resolution = 'manual';
        block.resolvedLines = kept.slice(keptAt(from), keptAt(end));
      }
    }

    const common = kept.slice(keptAt(cursor), keptAt(from));
    if (common.length > 0) segments.push({ kind: 'common', lines: common });
    segments.push({ kind: 'conflict', block });
    blocks.push(block);
    const lift = above !== undefined ? 1 : 0;
    ranges.push({
      blockId: id,
      startLine: keptAt(from),
      endLine: keptAt(end),
      leftStart: Math.max(0, clamp(chunk.leftStart, 0, Number.MAX_SAFE_INTEGER) - lift),
      rightStart: Math.max(0, clamp(chunk.rightStart, 0, Number.MAX_SAFE_INTEGER) - lift),
    });
    cursor = end;
  });
  const tail = kept.slice(keptAt(cursor));
  if (tail.length > 0) segments.push({ kind: 'common', lines: tail });

  return { segments, blocks, initialText: handover.text, initialRanges: ranges, stages };
}

/** Whether a value from the page is a handover: checked before anything is closed. */
export function isHandover(value: unknown): value is Handover {
  if (typeof value !== 'object' || value === null) return false;
  const h = value as { text?: unknown; chunks?: unknown };
  if (typeof h.text !== 'string' || !Array.isArray(h.chunks)) return false;
  const lines = (v: unknown): boolean => Array.isArray(v) && v.every((l) => typeof l === 'string');
  const line = (v: unknown): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0;
  return h.chunks.every((c: unknown) => {
    if (typeof c !== 'object' || c === null) return false;
    const o = c as Record<string, unknown>;
    return (
      line(o['start']) &&
      line(o['end']) &&
      line(o['leftStart']) &&
      line(o['rightStart']) &&
      lines(o['left']) &&
      lines(o['base']) &&
      lines(o['right']) &&
      typeof o['conflict'] === 'boolean' &&
      (o['taken'] === undefined || o['taken'] === 'left' || o['taken'] === 'right')
    );
  });
}
