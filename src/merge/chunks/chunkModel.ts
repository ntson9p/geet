/**
 * POST-P14dm · the state of a merge in the connected merge editor: where each
 * chunk now is in the result, and which of its sides have been dealt with.
 *
 * The rules are IntelliJ's (`MergeConflictModel`, `MergeModelBase`), read from
 * its source rather than guessed:
 *
 * - The result starts as the **base**. Nothing is applied until asked for.
 * - A *change* (one side differs, or both the same way) is resolved by taking
 *   it (`replaceChange`) or by ignoring it. Either way it is then done.
 * - A *conflict* has two sides. Taking one puts its lines in the result and
 *   leaves the other side open: taking that one too **appends** its lines.
 *   Ignoring a side closes that side alone. With `resolveChange` (Ctrl+click
 *   in IntelliJ) the whole conflict is closed by the one action.
 * - `Apply non-conflicting changes` and the magic wand only touch a chunk
 *   whose lines in the result are still the base's: never over typed text.
 *
 * The result's text lives in the editor. The model reaches it through
 * `ResultDocument` and is told of the user's own typing through
 * `documentChanged`, which moves the chunks as IntelliJ moves its ranges
 * (`DiffUtil.updateRangeOnModification`).
 *
 * Pure: no vscode, no DOM, no editor.
 */
import { isEmptyRange, type LineRange } from './lines';
import { changedOn, type ChunkSpec, type Side, type ThreeSide } from './mergeChunks';

/** The result text, as lines. An empty text is one empty line, as in the editor. */
export interface ResultDocument {
  lineCount(): number;
  /** Lines `[start, end)`, 0-based. */
  lines(start: number, end: number): string[];
  /**
   * Replaces lines `[start, end)` with `lines`. `start === end` inserts before
   * line `start` (at `lineCount()`: after the last line); no `lines` deletes.
   */
  replaceLines(start: number, end: number, lines: readonly string[]): void;
}

export interface ChunkState {
  /** The chunk's lines in the result, now. */
  start: number;
  end: number;
  resolvedLeft: boolean;
  resolvedRight: boolean;
  /** A conflict one side of which was taken: the other side's arrow appends. */
  onesideApplied: boolean;
}

export interface Chunk extends ChunkSpec, ChunkState {
  index: number;
}

export interface SourceLines {
  left: readonly string[];
  base: readonly string[];
  right: readonly string[];
}

/** Resolves a conflict by itself, or answers `undefined` when a person must. */
export type ConflictResolver = (
  left: readonly string[],
  base: readonly string[],
  right: readonly string[],
) => string[] | undefined;

export interface MergeCounts {
  /** Unresolved chunks that are not conflicts. */
  changes: number;
  /** Unresolved conflicts. */
  conflicts: number;
}

/**
 * POST-P14dn · a chunk not yet dealt with on both sides, as the separate
 * editors take it over (`Reopen in Separate Editors`, `handover.ts`).
 */
export interface OpenChunk {
  /** Its lines in the result now, `[start, end)`. */
  start: number;
  end: number;
  /** The line its lines start at in the left side and in the right side. */
  leftStart: number;
  rightStart: number;
  /** Its lines in the left side, the base and the right side, without their ends. */
  left: string[];
  base: string[];
  right: string[];
  conflict: boolean;
  /** A conflict one side of which was taken: that side's lines are in the result, the other side is still to decide. */
  taken?: Side;
}

export interface UpdatedRange {
  start: number;
  end: number;
  /** The edit cut through the range: its new place is a best guess. */
  damaged: boolean;
}

/**
 * Where a range `[start, end)` is after lines `[changeStart, changeEnd)` were
 * edited and the text below them moved by `shift` lines. IntelliJ's
 * `DiffUtil.updateRangeOnModification`, not greedy.
 */
export function updateRangeOnModification(
  start: number,
  end: number,
  changeStart: number,
  changeEnd: number,
  shift: number,
): UpdatedRange {
  if (end <= changeStart) return { start, end, damaged: false }; // the edit is below
  if (start >= changeEnd) return { start: start + shift, end: end + shift, damaged: false }; // above
  if (start <= changeStart && end >= changeEnd) {
    return { start, end: end + shift, damaged: false }; // inside the range
  }
  const newChangeEnd = changeEnd + shift;
  if (start >= changeStart && end <= changeEnd) {
    return { start: newChangeEnd, end: newChangeEnd, damaged: true }; // the range is inside the edit
  }
  if (start < changeStart) return { start, end: changeStart, damaged: true }; // its foot was cut
  return { start: newChangeEnd, end: end + shift, damaged: true }; // its head was cut
}

const other = (side: Side): Side => (side === 'left' ? 'right' : 'left');

export class ChunkModel {
  readonly chunks: Chunk[];
  private readonly resolvable = new Map<number, string[] | null>();
  /** Counts every change of state, so a caller can tell "nothing moved". */
  private stamp = 0;

  constructor(
    specs: readonly ChunkSpec[],
    private readonly source: SourceLines,
    private readonly doc: ResultDocument,
    private readonly resolver: ConflictResolver = () => undefined,
  ) {
    this.chunks = specs.map((spec, index) => ({
      ...spec,
      index,
      start: spec.base.start,
      end: spec.base.end,
      resolvedLeft: false,
      resolvedRight: false,
      onesideApplied: false,
    }));
  }

  /** Changes on every mutation of a chunk's place or state. */
  get version(): number {
    return this.stamp;
  }

  // ---- queries ---------------------------------------------------------------

  private at(index: number): Chunk {
    const chunk = this.chunks[index];
    if (!chunk) throw new Error(`no chunk ${index}`);
    return chunk;
  }

  isResolved(index: number): boolean {
    const c = this.at(index);
    return c.resolvedLeft && c.resolvedRight;
  }

  isResolvedOn(index: number, side: ThreeSide): boolean {
    const c = this.at(index);
    if (side === 'left') return c.resolvedLeft;
    if (side === 'right') return c.resolvedRight;
    return c.resolvedLeft && c.resolvedRight;
  }

  /** The lines a side holds for this chunk. */
  sideLines(index: number, side: ThreeSide): string[] {
    const c = this.at(index);
    if (side === 'left') return this.source.left.slice(c.left.start, c.left.end);
    if (side === 'right') return this.source.right.slice(c.right.start, c.right.end);
    return this.source.base.slice(c.base.start, c.base.end);
  }

  /** Whether the chunk's lines in the result are no longer the base's. */
  isRangeModified(index: number): boolean {
    const c = this.at(index);
    const now = this.doc.lines(c.start, c.end);
    const base = this.sideLines(index, 'base');
    if (now.length !== base.length) return true;
    for (let i = 0; i < now.length; i++) if (now[i] !== base[i]) return true;
    return false;
  }

  /** What the magic wand would write for a conflict, or `undefined`. Remembered: the three sides never change. */
  private resolution(index: number): string[] | undefined {
    let known = this.resolvable.get(index);
    if (known === undefined) {
      const c = this.at(index);
      // IntelliJ never weaves a conflict one side of which is empty.
      known =
        isEmptyRange(c.left) || isEmptyRange(c.right)
          ? null
          : (this.resolver(
              this.sideLines(index, 'left'),
              this.sideLines(index, 'base'),
              this.sideLines(index, 'right'),
            ) ?? null);
      this.resolvable.set(index, known);
    }
    return known ?? undefined;
  }

  /**
   * Whether a chunk can be dealt with without asking: `side` is the side the
   * changes are taken from, `base` meaning both.
   */
  canResolveAutomatically(index: number, side: ThreeSide): boolean {
    const c = this.at(index);
    if (c.kind === 'conflict') {
      return (
        side === 'base' &&
        !c.resolvedLeft &&
        !c.resolvedRight &&
        this.resolution(index) !== undefined &&
        !this.isRangeModified(index)
      );
    }
    if (this.isResolved(index)) return false;
    if (side !== 'base' && !changedOn(c, side)) return false;
    return !this.isRangeModified(index);
  }

  hasNonConflicted(side: ThreeSide): boolean {
    return this.chunks.some((c) => c.kind !== 'conflict' && this.canResolveAutomatically(c.index, side));
  }

  hasResolvableConflicts(): boolean {
    return this.chunks.some((c) => c.kind === 'conflict' && this.canResolveAutomatically(c.index, 'base'));
  }

  counts(): MergeCounts {
    let changes = 0;
    let conflicts = 0;
    for (const c of this.chunks) {
      if (c.resolvedLeft && c.resolvedRight) continue;
      if (c.kind === 'conflict') conflicts++;
      else changes++;
    }
    return { changes, conflicts };
  }

  /**
   * The chunks not yet dealt with, top to bottom: what is left of the merge
   * when the separate editors take it over. A conflict one side of which was
   * taken says which: an open chunk can only have the side that was taken
   * resolved (ignoring the other side as well would have closed it).
   */
  openChunks(): OpenChunk[] {
    const out: OpenChunk[] = [];
    for (const c of this.chunks) {
      if (c.resolvedLeft && c.resolvedRight) continue;
      const open: OpenChunk = {
        start: c.start,
        end: c.end,
        leftStart: c.left.start,
        rightStart: c.right.start,
        left: this.sideLines(c.index, 'left'),
        base: this.sideLines(c.index, 'base'),
        right: this.sideLines(c.index, 'right'),
        conflict: c.kind === 'conflict',
      };
      if (c.kind === 'conflict' && c.onesideApplied) open.taken = c.resolvedLeft ? 'left' : 'right';
      out.push(open);
    }
    return out;
  }

  // ---- state -----------------------------------------------------------------

  private markResolved(c: Chunk): void {
    if (c.resolvedLeft && c.resolvedRight) return;
    c.resolvedLeft = true;
    c.resolvedRight = true;
    this.stamp++;
  }

  private markResolvedOn(c: Chunk, side: Side): void {
    if (c.resolvedLeft && c.resolvedRight) return;
    if (side === 'left') c.resolvedLeft = true;
    else c.resolvedRight = true;
    this.stamp++;
  }

  /**
   * Writes `lines` over result lines `[from, to)` inside chunk `c`, and moves
   * the chunks below. Exact, where `documentChanged` has to guess: the model
   * knows which chunk it wrote for.
   */
  private write(c: Chunk, from: number, to: number, lines: readonly string[]): void {
    const delta = lines.length - (to - from);
    if (to > from || lines.length > 0) this.doc.replaceLines(from, to, lines);
    c.end += delta;
    for (let i = c.index + 1; i < this.chunks.length; i++) {
      const below = this.chunks[i] as Chunk;
      below.start += delta;
      below.end += delta;
    }
    this.stamp++;
  }

  // ---- actions ---------------------------------------------------------------

  /**
   * Takes one side's lines for a chunk (the arrow in the gutter). Answers the
   * lines written, or `undefined` when there was nothing to take.
   */
  replaceChange(index: number, side: Side, resolveChange = false): LineRange | undefined {
    const c = this.at(index);
    if (side === 'left' ? c.resolvedLeft : c.resolvedRight) return undefined;
    if (!changedOn(c, side)) {
      this.markResolved(c);
      return undefined;
    }
    const lines = this.sideLines(index, side);
    let from: number;
    if (c.kind === 'conflict') {
      if (c.onesideApplied) {
        from = c.end;
        this.write(c, c.end, c.end, lines);
      } else {
        from = c.start;
        this.write(c, c.start, c.end, lines);
      }
      if (resolveChange || isEmptyRange(c[other(side)])) {
        this.markResolved(c);
      } else {
        c.onesideApplied = true;
        this.markResolvedOn(c, side);
      }
    } else {
      from = c.start;
      this.write(c, c.start, c.end, lines);
      this.markResolved(c);
    }
    return { start: from, end: c.end };
  }

  /** The cross in the gutter: this side's change is not wanted. */
  ignoreChange(index: number, side: Side, resolveChange = false): void {
    const c = this.at(index);
    if (c.kind !== 'conflict' || resolveChange) this.markResolved(c);
    else this.markResolvedOn(c, side);
  }

  /** Deals with one chunk without asking, if `canResolveAutomatically`. */
  resolveAutomatically(index: number, side: ThreeSide): LineRange | undefined {
    if (!this.canResolveAutomatically(index, side)) return undefined;
    const c = this.at(index);
    if (c.kind === 'conflict') {
      const lines = this.resolution(index);
      if (!lines) return undefined;
      this.write(c, c.start, c.end, lines);
      this.markResolved(c);
      return { start: c.start, end: c.end };
    }
    const from: Side = side === 'base' ? (c.leftChanged ? 'left' : 'right') : side;
    return this.replaceChange(index, from, false);
  }

  /** `Apply non-conflicting changes`: Left, All (`base`) or Right. Answers how many it applied. */
  applyNonConflicted(side: ThreeSide): number {
    let applied = 0;
    for (const c of this.chunks) {
      if (c.kind === 'conflict') continue;
      if (this.canResolveAutomatically(c.index, side)) {
        this.resolveAutomatically(c.index, side);
        applied++;
      }
    }
    return applied;
  }

  /**
   * The magic wand: every chunk that needs no person, the conflicts that
   * weave among them. Answers how many it resolved.
   */
  resolveSimple(): number {
    let resolved = 0;
    for (const c of this.chunks) {
      if (this.canResolveAutomatically(c.index, 'base')) {
        this.resolveAutomatically(c.index, 'base');
        resolved++;
      }
    }
    return resolved;
  }

  /** Apply with chunks left: they are taken as dealt with, as they stand. */
  markAllResolved(): void {
    for (const c of this.chunks) this.markResolved(c);
  }

  /** One chunk back to the base's lines, unresolved. */
  resetChange(index: number): void {
    const c = this.at(index);
    this.write(c, c.start, c.end, this.sideLines(index, 'base'));
    c.resolvedLeft = false;
    c.resolvedRight = false;
    c.onesideApplied = false;
    this.stamp++;
  }

  /** Everything back to the start: the result is the base again, typed text gone. */
  resetAll(): void {
    this.doc.replaceLines(0, this.doc.lineCount(), this.source.base);
    for (const c of this.chunks) {
      c.start = c.base.start;
      c.end = c.base.end;
      c.resolvedLeft = false;
      c.resolvedRight = false;
      c.onesideApplied = false;
    }
    this.stamp++;
  }

  // ---- the user's own edits --------------------------------------------------

  /**
   * The user edited result lines `[oldStart, oldEnd)` (as numbered before the
   * edit), and the text below moved by `shift` lines. Several edits at once
   * are told from the last line up, so one does not move the next.
   */
  documentChanged(oldStart: number, oldEnd: number, shift: number): void {
    for (const c of this.chunks) {
      const next = updateRangeOnModification(c.start, c.end, oldStart, oldEnd, shift);
      if (next.start !== c.start || next.end !== c.end) {
        c.start = next.start;
        c.end = next.end;
        this.stamp++;
      }
      // The lines a side deleted, deleted by hand: that is the change, made.
      if (c.start === c.end && c.kind === 'deleted' && !(c.resolvedLeft && c.resolvedRight)) {
        this.markResolved(c);
      }
    }
  }

  // ---- undo ------------------------------------------------------------------

  snapshot(): ChunkState[] {
    return this.chunks.map((c) => ({
      start: c.start,
      end: c.end,
      resolvedLeft: c.resolvedLeft,
      resolvedRight: c.resolvedRight,
      onesideApplied: c.onesideApplied,
    }));
  }

  restore(states: readonly ChunkState[]): void {
    for (const c of this.chunks) {
      const s = states[c.index];
      if (!s) continue;
      c.start = s.start;
      c.end = s.end;
      c.resolvedLeft = s.resolvedLeft;
      c.resolvedRight = s.resolvedRight;
      c.onesideApplied = s.onesideApplied;
    }
    this.stamp++;
  }
}

/** A plain array of lines as a `ResultDocument`: the tests' document, and the host's. */
export class ArrayDocument implements ResultDocument {
  private readonly rows: string[];

  constructor(lines: readonly string[]) {
    this.rows = lines.length > 0 ? [...lines] : [''];
  }

  lineCount(): number {
    return this.rows.length;
  }

  lines(start: number, end: number): string[] {
    return this.rows.slice(start, end);
  }

  replaceLines(start: number, end: number, lines: readonly string[]): void {
    this.rows.splice(start, end - start, ...lines);
    if (this.rows.length === 0) this.rows.push('');
  }

  all(): string[] {
    return [...this.rows];
  }
}
