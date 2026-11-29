import { describe, expect, it } from 'vitest';
import {
  ArrayDocument,
  ChunkModel,
  updateRangeOnModification,
  type ConflictResolver,
} from '../../../../src/merge/chunks/chunkModel';
import { buildChunks } from '../../../../src/merge/chunks/mergeChunks';

/**
 * POST-P14dm. The state of a merge in the connected merge editor, by
 * IntelliJ's rules (`MergeConflictModel`): the result starts as the base; a
 * change is taken or ignored; a conflict has two sides, and the second one
 * taken is appended.
 */
const L = (s: string): string[] => s.split('|');

// Four chunks: a line only the left modified (B), a line only the right
// inserted (x), a conflict (e: E1 / E2), a line only the right deleted (g).
const LEFT = L('a|B|c|d|E1|f|g');
const BASE = L('a|b|c|d|e|f|g');
const RIGHT = L('a|b|c|x|d|E2|f');

function fresh(resolver?: ConflictResolver, left = LEFT, base = BASE, right = RIGHT) {
  const doc = new ArrayDocument(base);
  const model = new ChunkModel(buildChunks(left, base, right), { left, base, right }, doc, resolver);
  return { doc, model };
}
const places = (model: ChunkModel): Array<[number, number]> => model.chunks.map((c) => [c.start, c.end]);

describe('ChunkModel: the start', () => {
  it('has the base as the result, every chunk on the base\'s lines, nothing resolved', () => {
    const { doc, model } = fresh();
    expect(doc.all()).toEqual(BASE);
    expect(model.chunks.map((c) => c.kind)).toEqual(['modified', 'inserted', 'conflict', 'deleted']);
    expect(places(model)).toEqual([
      [1, 2],
      [3, 3],
      [4, 5],
      [6, 7],
    ]);
    expect(model.counts()).toEqual({ changes: 3, conflicts: 1 });
  });
});

describe('ChunkModel: taking a change', () => {
  it('writes the side\'s lines, resolves the chunk and moves the chunks below', () => {
    const { doc, model } = fresh();
    expect(model.replaceChange(0, 'left')).toEqual({ start: 1, end: 2 });
    expect(doc.all()).toEqual(L('a|B|c|d|e|f|g'));
    expect(model.isResolved(0)).toBe(true);

    expect(model.replaceChange(1, 'right')).toEqual({ start: 3, end: 4 });
    expect(doc.all()).toEqual(L('a|B|c|x|d|e|f|g'));
    // The inserted line pushed the conflict and the deletion down by one.
    expect(places(model)).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
      [7, 8],
    ]);
  });

  it('does nothing for a side already dealt with', () => {
    const { doc, model } = fresh();
    model.replaceChange(0, 'left');
    expect(model.replaceChange(0, 'left')).toBeUndefined();
    expect(doc.all()).toEqual(L('a|B|c|d|e|f|g'));
  });

  it('asked for the side that did not change, just closes the chunk', () => {
    const { doc, model } = fresh();
    expect(model.replaceChange(0, 'right')).toBeUndefined();
    expect(model.isResolved(0)).toBe(true);
    expect(doc.all()).toEqual(BASE);
  });
});

describe('ChunkModel: a conflict', () => {
  it('stays open after one side is taken; the other side then appends', () => {
    const { doc, model } = fresh();
    expect(model.replaceChange(2, 'left')).toEqual({ start: 4, end: 5 });
    expect(doc.all()).toEqual(L('a|b|c|d|E1|f|g'));
    expect(model.chunks[2]?.onesideApplied).toBe(true);
    expect(model.isResolved(2)).toBe(false);
    expect(model.isResolvedOn(2, 'left')).toBe(true);
    expect(model.counts()).toEqual({ changes: 3, conflicts: 1 });

    expect(model.replaceChange(2, 'right')).toEqual({ start: 5, end: 6 });
    expect(doc.all()).toEqual(L('a|b|c|d|E1|E2|f|g'));
    expect(model.isResolved(2)).toBe(true);
    expect(model.counts()).toEqual({ changes: 3, conflicts: 0 });
  });

  it('is closed by one side at once when asked to resolve (Ctrl+click)', () => {
    const { doc, model } = fresh();
    model.replaceChange(2, 'right', true);
    expect(doc.all()).toEqual(L('a|b|c|d|E2|f|g'));
    expect(model.isResolved(2)).toBe(true);
  });

  it('whose other side has no lines is closed by the side that has', () => {
    // The left deleted the line, the right modified it.
    const { doc, model } = fresh(undefined, L('a|c'), L('a|b|c'), L('a|B|c'));
    expect(model.chunks.map((c) => c.kind)).toEqual(['conflict']);
    model.replaceChange(0, 'right');
    expect(doc.all()).toEqual(L('a|B|c'));
    expect(model.isResolved(0)).toBe(true);
  });

  it('whose deleting side is taken first still offers the other side\'s lines', () => {
    const { doc, model } = fresh(undefined, L('a|c'), L('a|b|c'), L('a|B|c'));
    model.replaceChange(0, 'left');
    expect(doc.all()).toEqual(L('a|c'));
    expect(model.isResolved(0)).toBe(false);
    expect(model.chunks[0]?.onesideApplied).toBe(true);
    model.replaceChange(0, 'right');
    expect(doc.all()).toEqual(L('a|B|c'));
    expect(model.isResolved(0)).toBe(true);
  });
});

describe('ChunkModel: ignoring', () => {
  it('closes a change, and one side of a conflict', () => {
    const { doc, model } = fresh();
    model.ignoreChange(0, 'left');
    model.ignoreChange(2, 'left');
    expect(model.isResolved(0)).toBe(true);
    expect(model.isResolved(2)).toBe(false);
    expect(model.isResolvedOn(2, 'left')).toBe(true);
    expect(model.counts()).toEqual({ changes: 2, conflicts: 1 });
    expect(doc.all()).toEqual(BASE); // nothing written

    model.ignoreChange(2, 'right');
    expect(model.isResolved(2)).toBe(true);
    expect(model.counts()).toEqual({ changes: 2, conflicts: 0 });
  });

  it('closes the whole conflict when asked to resolve', () => {
    const { model } = fresh();
    model.ignoreChange(2, 'left', true);
    expect(model.isResolved(2)).toBe(true);
  });
});

describe('ChunkModel: apply non-conflicting changes', () => {
  it('Left takes the left side\'s changes, Right the right side\'s; conflicts stay', () => {
    const { doc, model } = fresh();
    expect([
      model.hasNonConflicted('left'),
      model.hasNonConflicted('right'),
      model.hasNonConflicted('base'),
      model.hasResolvableConflicts(),
    ]).toEqual([true, true, true, false]);

    expect(model.applyNonConflicted('left')).toBe(1);
    expect(doc.all()).toEqual(L('a|B|c|d|e|f|g'));
    expect(model.counts()).toEqual({ changes: 2, conflicts: 1 });

    expect(model.applyNonConflicted('right')).toBe(2);
    expect(doc.all()).toEqual(L('a|B|c|x|d|e|f'));
    expect(model.counts()).toEqual({ changes: 0, conflicts: 1 });

    expect(model.applyNonConflicted('base')).toBe(0);
    expect(model.hasNonConflicted('base')).toBe(false);
  });

  it('never writes over lines the user typed', () => {
    const { doc, model } = fresh();
    doc.replaceLines(1, 2, ['typed']);
    model.documentChanged(1, 2, 0);
    expect(model.isRangeModified(0)).toBe(true);
    expect(model.canResolveAutomatically(0, 'left')).toBe(false);
    expect(model.applyNonConflicted('base')).toBe(2);
    expect(doc.all()).toEqual(L('a|typed|c|x|d|e|f'));
    // Its own arrow still does, on request.
    model.replaceChange(0, 'left');
    expect(doc.all()).toEqual(L('a|B|c|x|d|e|f'));
  });
});

describe('ChunkModel: the magic wand', () => {
  const both: ConflictResolver = (l, _b, r) => [...l, ...r];

  it('resolves a conflict the resolver can weave, and only from both sides', () => {
    const { doc, model } = fresh(both);
    expect(model.canResolveAutomatically(2, 'base')).toBe(true);
    expect(model.canResolveAutomatically(2, 'left')).toBe(false);
    expect(model.hasResolvableConflicts()).toBe(true);
    expect(model.resolveAutomatically(2, 'base')).toEqual({ start: 4, end: 6 });
    expect(doc.all()).toEqual(L('a|b|c|d|E1|E2|f|g'));
    expect(model.isResolved(2)).toBe(true);
  });

  it('takes every chunk that needs no person', () => {
    const { doc, model } = fresh(both);
    expect(model.resolveSimple()).toBe(4);
    expect(doc.all()).toEqual(L('a|B|c|x|d|E1|E2|f'));
    expect(model.counts()).toEqual({ changes: 0, conflicts: 0 });
  });

  it('leaves a conflict the resolver cannot weave', () => {
    const { model } = fresh(() => undefined);
    expect(model.canResolveAutomatically(2, 'base')).toBe(false);
    expect(model.resolveAutomatically(2, 'base')).toBeUndefined();
    expect(model.resolveSimple()).toBe(3);
    expect(model.counts()).toEqual({ changes: 0, conflicts: 1 });
  });

  it('never weaves a conflict one side of which is empty, whatever the resolver says', () => {
    const { model } = fresh(() => ['never'], L('a|c'), L('a|b|c'), L('a|B|c'));
    expect(model.canResolveAutomatically(0, 'base')).toBe(false);
  });

  it('leaves a conflict one side of which was already taken', () => {
    const { model } = fresh(both);
    model.replaceChange(2, 'left');
    expect(model.canResolveAutomatically(2, 'base')).toBe(false);
  });
});

describe('ChunkModel: all at once', () => {
  it('marks what is left as done, as it stands', () => {
    const { model } = fresh();
    model.applyNonConflicted('base');
    model.markAllResolved();
    expect(model.counts()).toEqual({ changes: 0, conflicts: 0 });
  });

  it('puts one chunk back to the base, and everything back to the start', () => {
    const { doc, model } = fresh();
    model.applyNonConflicted('base');
    model.resetChange(0);
    expect(doc.all()).toEqual(L('a|b|c|x|d|e|f'));
    expect(model.isResolved(0)).toBe(false);
    expect(places(model)).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
      [7, 7],
    ]);

    model.resetAll();
    expect(doc.all()).toEqual(BASE);
    expect(model.counts()).toEqual({ changes: 3, conflicts: 1 });
    expect(places(model)).toEqual([
      [1, 2],
      [3, 3],
      [4, 5],
      [6, 7],
    ]);
  });
});

describe('ChunkModel: the user\'s own typing', () => {
  it('a line added above moves every chunk down', () => {
    const { doc, model } = fresh();
    doc.replaceLines(0, 0, ['new']);
    model.documentChanged(0, 1, 1);
    expect(places(model)).toEqual([
      [2, 3],
      [4, 4],
      [5, 6],
      [7, 8],
    ]);
  });

  it('a line added inside a chunk makes the chunk longer', () => {
    const { doc, model } = fresh();
    doc.replaceLines(2, 2, ['in']);
    model.documentChanged(1, 2, 1); // Enter at the end of line 1, the chunk's
    expect(places(model)).toEqual([
      [1, 3],
      [4, 4],
      [5, 6],
      [7, 8],
    ]);
  });

  it('the lines a side deleted, deleted by hand, close that chunk', () => {
    const { doc, model } = fresh(undefined, L('a|c'), L('a|b|c'), L('a|b|c'));
    doc.replaceLines(1, 2, []);
    model.documentChanged(0, 2, -1);
    expect(model.chunks.map((c) => [c.kind, c.start, c.end])).toEqual([['deleted', 1, 1]]);
    expect(model.isResolved(0)).toBe(true);
  });
});

describe('ChunkModel: undo', () => {
  it('a snapshot brings places and states back, and counts as a change of state', () => {
    const { model } = fresh();
    const snapshot = model.snapshot();
    model.applyNonConflicted('base');
    const version = model.version;
    model.restore(snapshot);
    expect(model.counts()).toEqual({ changes: 3, conflicts: 1 });
    expect(places(model)).toEqual([
      [1, 2],
      [3, 3],
      [4, 5],
      [6, 7],
    ]);
    expect(model.version).toBeGreaterThan(version);
  });
});

/** POST-P14dn: what is left of a merge when the separate editors take it over. */
describe('ChunkModel: the chunks still open', () => {
  it('at the start: every chunk, with its place and its lines on each side', () => {
    const { model } = fresh();
    expect(model.openChunks()).toEqual([
      { start: 1, end: 2, leftStart: 1, rightStart: 1, left: ['B'], base: ['b'], right: ['b'], conflict: false },
      { start: 3, end: 3, leftStart: 3, rightStart: 3, left: [], base: [], right: ['x'], conflict: false },
      { start: 4, end: 5, leftStart: 4, rightStart: 5, left: ['E1'], base: ['e'], right: ['E2'], conflict: true },
      { start: 6, end: 7, leftStart: 6, rightStart: 7, left: ['g'], base: ['g'], right: [], conflict: false },
    ]);
  });

  it('leaves out what was taken or ignored; the rest are where the result has them now', () => {
    const { model } = fresh();
    model.replaceChange(0, 'left');
    model.replaceChange(1, 'right');
    model.ignoreChange(3, 'right');
    // The inserted line moved the conflict down by one in the result, not in the sides.
    expect(model.openChunks()).toEqual([
      { start: 5, end: 6, leftStart: 4, rightStart: 5, left: ['E1'], base: ['e'], right: ['E2'], conflict: true },
    ]);
  });

  it('says which side of a conflict was taken; one ignored side is not taken', () => {
    const taken = fresh().model;
    taken.replaceChange(2, 'right');
    expect(taken.openChunks()[2]?.taken).toBe('right');

    const ignored = fresh().model;
    ignored.ignoreChange(2, 'left');
    expect(ignored.openChunks()[2]?.conflict).toBe(true);
    expect(ignored.openChunks()[2]?.taken).toBeUndefined();
  });
});

describe('updateRangeOnModification', () => {
  // A range [5, 7) or [5, 9), and an edit of lines [changeStart, changeEnd) that moves the text below by `shift`.
  it('an edit below leaves the range; an edit above moves it', () => {
    expect(updateRangeOnModification(5, 7, 9, 10, 1)).toEqual({ start: 5, end: 7, damaged: false });
    expect(updateRangeOnModification(5, 7, 2, 3, 2)).toEqual({ start: 7, end: 9, damaged: false });
  });

  it('an edit inside grows or shrinks it', () => {
    expect(updateRangeOnModification(5, 7, 6, 7, 1)).toEqual({ start: 5, end: 8, damaged: false });
  });

  it('an edit that swallows the range leaves a place where the edit ends', () => {
    expect(updateRangeOnModification(5, 7, 4, 8, -1)).toEqual({ start: 7, end: 7, damaged: true });
  });

  it('an edit across its foot or its head cuts it there', () => {
    expect(updateRangeOnModification(5, 9, 7, 11, -2)).toEqual({ start: 5, end: 7, damaged: true });
    expect(updateRangeOnModification(5, 9, 3, 6, -1)).toEqual({ start: 5, end: 8, damaged: true });
  });

  it('a place between lines stays put for an edit of the line after it, and moves for one before', () => {
    expect(updateRangeOnModification(5, 5, 5, 6, 0)).toEqual({ start: 5, end: 5, damaged: false });
    expect(updateRangeOnModification(5, 5, 4, 5, 1)).toEqual({ start: 6, end: 6, damaged: false });
  });
});

describe('ArrayDocument', () => {
  it('is one empty line when empty, as a text in an editor is', () => {
    const doc = new ArrayDocument([]);
    expect(doc.lineCount()).toBe(1);
    expect(doc.all()).toEqual(['']);
    doc.replaceLines(0, 1, []);
    expect(doc.all()).toEqual(['']);
  });

  it('inserts before a line, and after the last', () => {
    const doc = new ArrayDocument(['']);
    doc.replaceLines(1, 1, ['x']);
    expect(doc.all()).toEqual(['', 'x']);
    doc.replaceLines(0, 0, ['y']);
    expect(doc.all()).toEqual(['y', '', 'x']);
    expect(doc.lines(1, 3)).toEqual(['', 'x']);
  });
});
