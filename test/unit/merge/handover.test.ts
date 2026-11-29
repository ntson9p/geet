import { describe, expect, it } from 'vitest';
import { ArrayDocument, ChunkModel } from '../../../src/merge/chunks/chunkModel';
import type { Eol } from '../../../src/merge/chunks/lines';
import { buildChunks } from '../../../src/merge/chunks/mergeChunks';
import { isHandover, mergeForSeparateEditors } from '../../../src/merge/handover';
import {
  bothLines,
  serializeResult,
  splitKeepEol,
  type MergeComputation,
} from '../../../src/merge/mergeCompute';

/**
 * POST-P14dn · `Reopen in Separate Editors`: the connected panes' merge so
 * far, as the separate editors' blocks. A block is a change not yet dealt
 * with; its region is where the Result has it; taking a side there writes
 * what the connected panes' arrow writes.
 */
const L = (s: string): string[] => s.split('|');

type Prepare = (model: ChunkModel, doc: ArrayDocument) => void;

function connected(left: string[], base: string[], right: string[], prepare?: Prepare) {
  const doc = new ArrayDocument(base);
  const model = new ChunkModel(buildChunks(left, base, right), { left, base, right }, doc);
  prepare?.(model, doc);
  return { doc, model };
}

function handOver(
  left: string[],
  base: string[],
  right: string[],
  eol: Eol = '\n',
  prepare?: Prepare,
): { merge: MergeComputation; model: ChunkModel } {
  const { doc, model } = connected(left, base, right, prepare);
  const merge = mergeForSeparateEditors(
    { text: doc.all().join(eol), chunks: model.openChunks() },
    eol,
    { base: base.join(eol), ours: left.join(eol), theirs: right.join(eol) },
  );
  return { merge, model };
}

/** A block's region in the Result, as the separate editors read it. */
function region(merge: MergeComputation, id: number): string {
  const range = merge.initialRanges.find((r) => r.blockId === id);
  if (!range) throw new Error(`no block ${id}`);
  return splitKeepEol(merge.initialText).slice(range.startLine, range.endLine).join('');
}

/** What the separate editors write when a block's side is accepted: its region's lines replaced. */
function accept(merge: MergeComputation, id: number, side: 'ours' | 'theirs' | 'both'): string {
  const range = merge.initialRanges.find((r) => r.blockId === id);
  const block = merge.blocks.find((b) => b.id === id);
  if (!range || !block) throw new Error(`no block ${id}`);
  const lines = side === 'ours' ? block.ours : side === 'theirs' ? block.theirs : bothLines(block);
  const kept = splitKeepEol(merge.initialText);
  return [...kept.slice(0, range.startLine), ...lines, ...kept.slice(range.endLine)].join('');
}

// Four chunks: a line only the left modified (B), a line only the right
// inserted (x), a conflict (e: E1 / E2), a last line only the right deleted (g).
const LEFT = L('a|B|c|d|E1|f|g');
const BASE = L('a|b|c|d|e|f|g');
const RIGHT = L('a|b|c|x|d|E2|f');

describe('mergeForSeparateEditors: nothing done yet', () => {
  it('makes every change a block, unresolved, where the Result has it', () => {
    const { merge } = handOver(LEFT, BASE, RIGHT);
    expect(merge.initialText).toBe('a\nb\nc\nd\ne\nf\ng');
    expect(merge.blocks.map((b) => b.resolution)).toEqual([undefined, undefined, undefined, undefined]);
    expect(merge.initialRanges).toEqual([
      { blockId: 0, startLine: 1, endLine: 2, leftStart: 1, rightStart: 1 },
      { blockId: 1, startLine: 3, endLine: 3, leftStart: 3, rightStart: 3 },
      { blockId: 2, startLine: 4, endLine: 5, leftStart: 4, rightStart: 5 },
      // The deleted last line is at the foot: its block starts on the line above.
      { blockId: 3, startLine: 5, endLine: 7, leftStart: 5, rightStart: 6 },
    ]);
    expect(merge.blocks[2]).toMatchObject({ base: ['e\n'], ours: ['E1\n'], theirs: ['E2\n'] });
    expect(merge.blocks[3]).toMatchObject({ base: ['f\n', 'g'], ours: ['f\n', 'g'], theirs: ['f'] });
  });

  it('is put together from its segments as the Result is', () => {
    const { merge } = handOver(LEFT, BASE, RIGHT);
    expect(serializeResult(merge.segments)).toBe(merge.initialText);
    expect(merge.segments.map((s) => (s.kind === 'common' ? s.lines : s.block.id))).toEqual([
      ['a\n'],
      0,
      ['c\n'],
      1,
      ['d\n'],
      2,
      3,
    ]);
    expect(merge.stages).toEqual({ base: BASE.join('\n'), ours: LEFT.join('\n'), theirs: RIGHT.join('\n') });
  });
});

describe('mergeForSeparateEditors: what was done', () => {
  it('leaves a change already taken as text; the blocks below are where the Result has them', () => {
    const { merge } = handOver(LEFT, BASE, RIGHT, '\n', (m) => m.replaceChange(0, 'left'));
    expect(merge.initialText).toBe('a\nB\nc\nd\ne\nf\ng');
    expect(merge.blocks).toHaveLength(3);
    expect(merge.initialRanges.map((r) => [r.startLine, r.endLine])).toEqual([
      [3, 3],
      [4, 5],
      [5, 7],
    ]);
  });

  it('keeps a conflict one side of which was taken unresolved, holding that side', () => {
    const { merge } = handOver(LEFT, BASE, RIGHT, '\n', (m) => m.replaceChange(2, 'left'));
    expect(merge.blocks[2]?.resolution).toBeUndefined();
    expect(region(merge, 2)).toBe('E1\n');
    // Accept Both writes the two, yours first: what the connected panes' arrow on the right appends.
    const { doc, model } = connected(LEFT, BASE, RIGHT, (m) => m.replaceChange(2, 'left'));
    model.replaceChange(2, 'right');
    expect(accept(merge, 2, 'both')).toBe(doc.all().join('\n'));
    expect(accept(merge, 2, 'both')).toBe('a\nb\nc\nd\nE1\nE2\nf\ng');
    // Accept Theirs there writes theirs alone, as it always does in the separate editors.
    expect(accept(merge, 2, 'theirs')).toBe('a\nb\nc\nd\nE2\nf\ng');
  });

  it('makes a conflict typed over a block resolved by hand; typed as one side, that side', () => {
    const typed = (line: string): Prepare => (model, doc) => {
      doc.replaceLines(4, 5, [line]);
      model.documentChanged(4, 5, 0);
    };
    const byHand = handOver(LEFT, BASE, RIGHT, '\n', typed('Q')).merge.blocks[2];
    expect(byHand?.resolution).toBe('manual');
    expect(byHand?.resolvedLines).toEqual(['Q\n']);
    expect(handOver(LEFT, BASE, RIGHT, '\n', typed('E2')).merge.blocks[2]?.resolution).toBe('theirs');
    expect(handOver(LEFT, BASE, RIGHT, '\n', typed('E1')).merge.blocks[2]?.resolution).toBe('ours');
  });
});

describe('mergeForSeparateEditors: taking a side writes what the connected panes write', () => {
  const cases: Array<[string, string[], string[], string[], Eol]> = [
    ['changes and a conflict in the middle', LEFT, BASE, RIGHT, '\n'],
    ['the left deletes the last line', L('a|b'), L('a|b|x'), L('a|b|x'), '\n'],
    ['the left adds a line after a last line with no line end', L('a|b|y'), L('a|b'), L('a|b'), '\n'],
    ['a conflict on the last line, with no line end', L('a|B1'), L('a|b'), L('a|B2'), '\n'],
    ['the left drops the final line end', L('a|b'), L('a|b|'), L('a|b|'), '\n'],
    ['a conflict on the only line', L('L'), L('b'), L('R'), '\n'],
    ['\\r\\n, a change in the middle', L('a|B|c|'), L('a|b|c|'), L('a|b|c|'), '\r\n'],
    ['\\r\\n, the left deletes the last line', L('a|b'), L('a|b|x'), L('a|b|x'), '\r\n'],
    ['the left adds lines to an empty file', L('p|q|'), L(''), L(''), '\n'],
    ['both add after a last line with no line end', L('a|L1|L2'), L('a'), L('a|R1'), '\n'],
    ['one side deletes the last line, the other changes it', L('a'), L('a|b'), L('a|B'), '\n'],
    ['a two-line file both sides changed', L('A|'), L('a|'), L('Z|'), '\n'],
  ];

  for (const [name, left, base, right, eol] of cases) {
    it(name, () => {
      const { merge, model } = handOver(left, base, right, eol);
      expect(merge.blocks).toHaveLength(model.chunks.length);
      model.chunks.forEach((chunk, i) => {
        // Unresolved: the region holds the base's lines.
        expect(region(merge, i), `block ${i}`).toBe(merge.blocks[i]?.base.join(''));
        const takes: Array<['left' | 'right' | 'both', 'ours' | 'theirs' | 'both']> = [
          ['left', 'ours'],
          ['right', 'theirs'],
        ];
        if (chunk.kind === 'conflict') takes.push(['both', 'both']);
        for (const [arrow, side] of takes) {
          const { doc, model: m } = connected(left, base, right);
          if (arrow === 'both') {
            m.replaceChange(i, 'left');
            m.replaceChange(i, 'right');
          } else {
            m.replaceChange(i, arrow, true);
          }
          expect(accept(merge, i, side), `block ${i}, ${arrow}`).toBe(doc.all().join(eol));
        }
      });
    });
  }

  it('gives a block at the foot the lines Accept Both writes, the sides\' last lines kept apart', () => {
    const { merge } = handOver(L('a|B1'), L('a|b'), L('a|B2'));
    expect(merge.blocks[0]).toMatchObject({
      base: ['a\n', 'b'],
      ours: ['a\n', 'B1'],
      theirs: ['a\n', 'B2'],
      bothLines: ['a\n', 'B1\n', 'B2'],
    });
    expect(merge.initialRanges[0]).toEqual({ blockId: 0, startLine: 0, endLine: 2, leftStart: 0, rightStart: 0 });
    // In the middle of the file, yours then theirs is right as it stands.
    expect(handOver(LEFT, BASE, RIGHT).merge.blocks[2]?.bothLines).toBeUndefined();
  });

  it('writes every line with the line end the Result has', () => {
    const { merge } = handOver(L('a|b'), L('a|b|x'), L('a|b|x'), '\r\n');
    expect(merge.initialText).toBe('a\r\nb\r\nx');
    expect(merge.blocks[0]).toMatchObject({ base: ['b\r\n', 'x'], ours: ['b'], theirs: ['b\r\n', 'x'] });
  });
});

describe('mergeForSeparateEditors: what the page sends', () => {
  it('puts the chunks in order and keeps them apart', () => {
    const text = 'a\nb\nc\nd\ne\n';
    const chunk = (start: number, end: number) => ({
      start,
      end,
      leftStart: start,
      rightStart: start,
      left: ['L'],
      base: ['B'],
      right: ['R'],
      conflict: true,
    });
    const merge = mergeForSeparateEditors({ text, chunks: [chunk(2, 4), chunk(1, 3)] }, '\n', {
      base: '',
      ours: '',
      theirs: '',
    });
    expect(merge.initialRanges.map((r) => [r.startLine, r.endLine])).toEqual([
      [1, 3],
      [3, 4],
    ]);
  });

  it('is told apart from anything else before anything is closed', () => {
    const open = { start: 0, end: 1, leftStart: 0, rightStart: 0, left: ['a'], base: ['b'], right: ['c'], conflict: true };
    expect(isHandover({ text: 'b', chunks: [open], modified: true })).toBe(true);
    expect(isHandover({ text: 'b', chunks: [{ ...open, taken: 'left' }] })).toBe(true);
    expect(isHandover({ text: 'b', chunks: [] })).toBe(true);
    expect(isHandover(undefined)).toBe(false);
    expect(isHandover({ text: 1, chunks: [] })).toBe(false);
    expect(isHandover({ text: 'b' })).toBe(false);
    expect(isHandover({ text: 'b', chunks: [{ ...open, start: -1 }] })).toBe(false);
    expect(isHandover({ text: 'b', chunks: [{ ...open, left: [1] }] })).toBe(false);
    expect(isHandover({ text: 'b', chunks: [{ ...open, taken: 'base' }] })).toBe(false);
    expect(isHandover({ text: 'b', chunks: [{ ...open, conflict: 'yes' }] })).toBe(false);
  });
});
