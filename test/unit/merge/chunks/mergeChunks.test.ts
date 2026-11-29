import { describe, expect, it } from 'vitest';
import { splitLines } from '../../../../src/merge/chunks/lines';
import { buildChunks, changedOn, classifyChunk, type ChunkSpec } from '../../../../src/merge/chunks/mergeChunks';

/**
 * POST-P14dm. The chunks of a three-way merge, as IntelliJ's merge window
 * counts them: every stretch between lines all three texts keep.
 */
const L = (s: string): string[] => s.split('|');
type Row = [kind: string, left: boolean, right: boolean, l: [number, number], b: [number, number], r: [number, number]];
const rows = (chunks: readonly ChunkSpec[]): Row[] =>
  chunks.map((c) => [
    c.kind,
    c.leftChanged,
    c.rightChanged,
    [c.left.start, c.left.end],
    [c.base.start, c.base.end],
    [c.right.start, c.right.end],
  ]);
const chunks = (left: string, base: string, right: string): Row[] => rows(buildChunks(L(left), L(base), L(right)));

describe('buildChunks: one side', () => {
  it('a line only the left side modified', () => {
    expect(chunks('a|B|c', 'a|b|c', 'a|b|c')).toEqual([['modified', true, false, [1, 2], [1, 2], [1, 2]]]);
  });

  it('a line only the right side inserted: a place between two lines on the other two', () => {
    expect(chunks('a|c', 'a|c', 'a|b|c')).toEqual([['inserted', false, true, [1, 1], [1, 1], [1, 2]]]);
  });

  it('a line only the left side deleted', () => {
    expect(chunks('a|c', 'a|b|c', 'a|b|c')).toEqual([['deleted', true, false, [1, 1], [1, 2], [1, 2]]]);
  });

  it('lines added at the very top and after the very end', () => {
    expect(chunks('t|a|b', 'a|b', 'a|b|e')).toEqual([
      ['inserted', true, false, [0, 1], [0, 0], [0, 0]],
      ['inserted', false, true, [3, 3], [2, 2], [2, 3]],
    ]);
  });
});

describe('buildChunks: both sides', () => {
  it('the same change on both sides is a change, not a conflict', () => {
    expect(chunks('a|B|c', 'a|b|c', 'a|B|c')).toEqual([['modified', true, true, [1, 2], [1, 2], [1, 2]]]);
    expect(chunks('a|c', 'a|b|c', 'a|c')).toEqual([['deleted', true, true, [1, 1], [1, 2], [1, 1]]]);
    expect(chunks('a|n|c', 'a|c', 'a|n|c')).toEqual([['inserted', true, true, [1, 2], [1, 1], [1, 2]]]);
  });

  it('different lines inserted at one place are a conflict', () => {
    expect(chunks('a|x|c', 'a|c', 'a|y|c')).toEqual([['conflict', true, true, [1, 2], [1, 1], [1, 2]]]);
  });

  it('a line one side deleted and the other modified is a conflict', () => {
    expect(chunks('a|c', 'a|b|c', 'a|B|c')).toEqual([['conflict', true, true, [1, 1], [1, 2], [1, 2]]]);
  });

  it('changes on lines next to each other are one conflict, as they are to git', () => {
    expect(chunks('a|B|c|d', 'a|b|c|d', 'a|b|C|d')).toEqual([['conflict', true, true, [1, 3], [1, 3], [1, 3]]]);
  });

  it('one line all three keep between two changes makes them two chunks', () => {
    expect(chunks('a|B|c|d|e', 'a|b|c|d|e', 'a|b|c|D|e')).toEqual([
      ['modified', true, false, [1, 2], [1, 2], [1, 2]],
      ['modified', false, true, [3, 4], [3, 4], [3, 4]],
    ]);
  });

  it('no change, no chunk', () => {
    expect(chunks('a|b', 'a|b', 'a|b')).toEqual([]);
  });
});

describe('buildChunks: the reference example', () => {
  // The record class of IntelliJ's own merge demonstration, which its window
  // counts as "6 changes. 1 conflict."
  const base = [
    'import java.util.List;',
    'import java.util.Set;',
    '',
    'public record Book(String title,',
    '                   List<String> author,',
    '                   String publisher,',
    '                   String isbn,',
    '                   int pages) {',
    '',
    '    public boolean containsAuthor(String name) {',
    '        return author.contains(name);',
    '    }',
    '}',
    '',
  ].join('\n');
  const left = [
    'import java.util.List;',
    '',
    'public record Book(String title,',
    '                   List<String> authors,',
    '                   String publisher,',
    '                   String isbn,',
    '                   int pages,',
    '                   boolean illustrated) {',
    '',
    '    public boolean containsAuthor(String author) {',
    '        return authors.contains(author);',
    '    }',
    '}',
    '',
  ].join('\n');
  const right = [
    'import java.time.LocalDate;',
    'import java.util.List;',
    'import java.util.Set;',
    '',
    'public record Book(String title,',
    '                   List<String> author,',
    '                   String publisher,',
    '                   LocalDate publicationDate,',
    '                   String isbn,',
    '                   int pages,',
    '                   int weight) {',
    '',
    '    public boolean containsAuthor(String name) {',
    '        return author.contains(name);',
    '    }',
    '',
    '    public boolean isPreOrder() {',
    '        return publicationDate.isAfter(LocalDate.now());',
    '    }',
    '}',
    '',
  ].join('\n');

  it('has six changes and one conflict, each where IntelliJ shows it', () => {
    const built = buildChunks(splitLines(left), splitLines(base), splitLines(right));
    expect(rows(built)).toEqual([
      ['inserted', false, true, [0, 0], [0, 0], [0, 1]], // import java.time.LocalDate
      ['deleted', true, false, [1, 1], [1, 2], [2, 3]], // import java.util.Set, gone on the left
      ['modified', true, false, [3, 4], [4, 5], [5, 6]], // author → authors
      ['inserted', false, true, [5, 5], [6, 6], [7, 8]], // LocalDate publicationDate
      ['conflict', true, true, [6, 8], [7, 8], [9, 11]], // int pages) { — illustrated / weight
      ['modified', true, false, [9, 11], [9, 11], [12, 14]], // containsAuthor
      ['inserted', false, true, [12, 12], [12, 12], [15, 19]], // isPreOrder, after the brace above it
    ]);
    expect(built.filter((c) => c.kind !== 'conflict')).toHaveLength(6);
    expect(built.filter((c) => c.kind === 'conflict')).toHaveLength(1);
  });
});

describe('classifyChunk', () => {
  const range = (l: [number, number], b: [number, number], r: [number, number]) => ({
    left: { start: l[0], end: l[1] },
    base: { start: b[0], end: b[1] },
    right: { start: r[0], end: r[1] },
  });

  it('answers nothing for a stretch where neither side changed', () => {
    // A coarse comparison can fail to pair equal lines: that is no chunk.
    expect(classifyChunk(range([0, 2], [0, 2], [0, 2]), L('a|b'), L('a|b'), L('a|b'))).toBeUndefined();
    expect(classifyChunk(range([0, 0], [0, 0], [0, 0]), [], [], [])).toBeUndefined();
  });

  it('says which side changed', () => {
    const chunk = classifyChunk(range([0, 1], [0, 1], [0, 1]), L('A'), L('a'), L('a'));
    expect(chunk?.kind).toBe('modified');
    expect(chunk && changedOn(chunk, 'left')).toBe(true);
    expect(chunk && changedOn(chunk, 'right')).toBe(false);
  });
});
