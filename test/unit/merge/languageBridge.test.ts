import { describe, expect, it } from 'vitest';
import {
  COMPLETION_KINDS,
  COMPLETION_LIMIT,
  completionItemDto,
  completionListDto,
  hoverTexts,
  MIRROR_MISS_LIMIT,
  MirrorTrack,
  type DocumentPositionDto,
} from '../../../src/merge/languageBridge';

/**
 * POST-P14dm. VS Code's completions and hovers on their way to the Result of
 * the connected merge editor: VS Code's shapes in, plain data out.
 */
const range = (sl: number, sc: number, el: number, ec: number) => ({
  start: { line: sl, character: sc },
  end: { line: el, character: ec },
});

describe('completionItemDto', () => {
  it('carries a plain item: its label is what is inserted', () => {
    expect(completionItemDto({ label: 'max', kind: 1 })).toEqual({
      label: 'max',
      kind: 1,
      insertText: 'max',
      snippet: false,
    });
  });

  it('defaults the kind to Text', () => {
    expect(completionItemDto({ label: 'word' }).kind).toBe(0);
    expect(COMPLETION_KINDS[0]).toBe('Text');
  });

  it('carries a label with its detail and description', () => {
    const dto = completionItemDto({
      label: { label: 'clamp', detail: '(v, lo, hi)', description: './math' },
      kind: 2,
      detail: 'function clamp(v: number, lo: number, hi: number): number',
      documentation: { value: 'Keeps **v** between the two.' },
      sortText: '11',
      filterText: 'clamp',
      preselect: true,
      commitCharacters: ['.', '('],
    });
    expect(dto).toEqual({
      label: 'clamp',
      labelDetail: '(v, lo, hi)',
      labelDescription: './math',
      kind: 2,
      detail: 'function clamp(v: number, lo: number, hi: number): number',
      documentation: 'Keeps **v** between the two.',
      sortText: '11',
      filterText: 'clamp',
      preselect: true,
      insertText: 'clamp',
      snippet: false,
      commitCharacters: ['.', '('],
    });
  });

  it('says a snippet is one, and takes plain documentation as it is', () => {
    const dto = completionItemDto({
      label: 'for',
      kind: 14,
      insertText: { value: 'for (const ${1:item} of ${2:items}) {\n\t$0\n}' },
      documentation: 'A loop.',
    });
    expect(dto.snippet).toBe(true);
    expect(dto.insertText).toBe('for (const ${1:item} of ${2:items}) {\n\t$0\n}');
    expect(dto.documentation).toBe('A loop.');
  });

  it('carries the range an item replaces, and the shorter one it inserts into', () => {
    expect(completionItemDto({ label: 'a', range: range(3, 4, 3, 9) }).replace).toEqual([3, 4, 3, 9]);
    const both = completionItemDto({
      label: 'a',
      range: { inserting: range(3, 4, 3, 6), replacing: range(3, 4, 3, 9) },
    });
    expect(both.insert).toEqual([3, 4, 3, 6]);
    expect(both.replace).toEqual([3, 4, 3, 9]);
    expect(completionItemDto({ label: 'a' }).replace).toBeUndefined();
  });

  it('reads an older provider\'s text edit as the text and its range', () => {
    const dto = completionItemDto({ label: 'shown', textEdit: { range: range(1, 0, 1, 2), newText: 'inserted' } });
    expect(dto.insertText).toBe('inserted');
    expect(dto.replace).toEqual([1, 0, 1, 2]);
  });

  it('carries the edits that come with an item (an import line)', () => {
    const dto = completionItemDto({
      label: 'clamp',
      additionalTextEdits: [{ range: range(0, 0, 0, 0), newText: "import { clamp } from './math';\n" }],
    });
    expect(dto.additionalEdits).toEqual([{ range: [0, 0, 0, 0], text: "import { clamp } from './math';\n" }]);
  });

  it('leaves out what an item does not have', () => {
    const dto = completionItemDto({ label: 'x', documentation: '', commitCharacters: [], additionalTextEdits: [] });
    expect(Object.keys(dto).sort()).toEqual(['insertText', 'kind', 'label', 'snippet']);
  });
});

describe('completionListDto', () => {
  it('carries every item, and whether more would come with more typed', () => {
    expect(completionListDto({ items: [{ label: 'a' }, { label: 'b' }], isIncomplete: true })).toEqual({
      items: [
        { label: 'a', kind: 0, insertText: 'a', snippet: false },
        { label: 'b', kind: 0, insertText: 'b', snippet: false },
      ],
      incomplete: true,
    });
    expect(completionListDto({ items: [{ label: 'a' }] }).incomplete).toBe(false);
  });

  it('answers an empty list for no answer', () => {
    expect(completionListDto(undefined)).toEqual({ items: [], incomplete: false });
  });

  it('cuts a list that is too long, and then says it is not all there is', () => {
    const items = Array.from({ length: 5 }, (_, i) => ({ label: `item${i}` }));
    const cut = completionListDto({ items }, 3);
    expect(cut.items.map((i) => i.label)).toEqual(['item0', 'item1', 'item2']);
    expect(cut.incomplete).toBe(true);
    expect(COMPLETION_LIMIT).toBeGreaterThanOrEqual(1000); // TypeScript's own lists run to a thousand names
  });
});

describe('hoverTexts', () => {
  it('takes Markdown, plain text and code samples, one after another', () => {
    expect(
      hoverTexts([
        { contents: [{ value: '```typescript\nconst a: number\n```' }, 'A number.'] },
        { contents: { language: 'ts', value: 'let b' } },
        { contents: 'plain' },
      ]),
    ).toEqual(['```typescript\nconst a: number\n```', 'A number.', '```ts\nlet b\n```', 'plain']);
  });

  it('drops empty parts, and answers nothing for no hover', () => {
    expect(hoverTexts([{ contents: ['', '   ', { value: '' }] }])).toEqual([]);
    expect(hoverTexts(undefined)).toEqual([]);
    expect(hoverTexts([])).toEqual([]);
  });
});

describe('COMPLETION_KINDS', () => {
  it('names VS Code\'s kinds in VS Code\'s order', () => {
    // The page's editor numbers them differently (Method is 0 there): it maps by these names.
    expect(COMPLETION_KINDS.slice(0, 8)).toEqual([
      'Text',
      'Method',
      'Function',
      'Constructor',
      'Field',
      'Variable',
      'Class',
      'Interface',
    ]);
    expect(COMPLETION_KINDS[14]).toBe('Snippet');
    expect(COMPLETION_KINDS[20]).toBe('Constant');
    expect(COMPLETION_KINDS).toHaveLength(27);
  });
});

/**
 * The host's document that stands in for the Result. The page sends the text
 * only when it changed, so the host keeps count of what it was given.
 */
describe('MirrorTrack', () => {
  const q = (version: number, text?: string): DocumentPositionDto => ({
    version,
    line: 0,
    character: 0,
    ...(text !== undefined ? { text } : {}),
  });

  it('writes the first text, and waits for it on a second question about the same version', () => {
    const m = new MirrorTrack();
    expect(m.seeded).toBe(false);
    expect(m.step(q(1, 'one'))).toEqual({ do: 'seed', text: 'one' });
    expect(m.seeded).toBe(true);
    expect(m.step(q(1))).toEqual({ do: 'wait', text: 'one' });
    expect(m.holds('one')).toBe(true);
    expect(m.step(q(2, 'two'))).toEqual({ do: 'seed', text: 'two' });
    expect(m.holds('one')).toBe(false);
    expect(m.holds('two')).toBe(true);
  });

  it('asks for a text that never came, and forgets what it held', () => {
    const m = new MirrorTrack();
    expect(m.step(q(4))).toEqual({ do: 'ask' });
    expect(m.seeded).toBe(false);
    m.step(q(4, 'four'));
    expect(m.step(q(5))).toEqual({ do: 'ask' });
    expect(m.holds('four')).toBe(false);
    expect(m.step(q(4))).toEqual({ do: 'ask' });
    expect(m.step(q(5, 'five'))).toEqual({ do: 'seed', text: 'five' });
  });

  it('does not write the same text twice when it comes under another version', () => {
    const m = new MirrorTrack();
    m.step(q(7, 'same'));
    expect(m.step(q(9, 'same'))).toEqual({ do: 'wait', text: 'same' });
    expect(m.step(q(9))).toEqual({ do: 'wait', text: 'same' });
    expect(m.step(q(7))).toEqual({ do: 'ask' });
  });

  it('takes the text that comes as the truth: a page loaded again counts from one', () => {
    const m = new MirrorTrack();
    m.step(q(3, 'before'));
    expect(m.step(q(3, 'after'))).toEqual({ do: 'seed', text: 'after' });
    expect(m.holds('before')).toBe(false);
    expect(m.holds('after')).toBe(true);
  });

  it('after a miss asks for the text and writes it again; three in a row and it is left alone', () => {
    expect(MIRROR_MISS_LIMIT).toBe(3);
    const m = new MirrorTrack();
    m.step(q(1, 'a'));
    m.settled('a', false);
    expect(m.step(q(1))).toEqual({ do: 'ask' });
    expect(m.step(q(1, 'a'))).toEqual({ do: 'seed', text: 'a' });
    m.settled('a', false);
    m.step(q(1, 'a'));
    m.settled('a', false);
    expect(m.step(q(1, 'a'))).toEqual({ do: 'off' });
    expect(m.step(q(2, 'b'))).toEqual({ do: 'off' });
    expect(m.step(q(2))).toEqual({ do: 'off' });
  });

  it('counts misses in a row only: a hit starts again', () => {
    const m = new MirrorTrack();
    const miss = (i: number): void => {
      m.step(q(i, `t${i}`));
      m.settled(`t${i}`, false);
    };
    miss(0);
    miss(1);
    m.step(q(2, 't2'));
    m.settled('t2', true);
    miss(3);
    miss(4);
    expect(m.step(q(5, 't5'))).toEqual({ do: 'seed', text: 't5' });
    m.settled('t5', false);
    expect(m.step(q(6, 't6'))).toEqual({ do: 'off' });
  });

  it('does not count a question that a later one overtook (typing asks at every letter)', () => {
    const typed = ['M', 'Ma', 'Mat', 'Math'];
    // The last one answered first, the overtaken ones giving up after it.
    const m = new MirrorTrack();
    typed.forEach((text, i) => m.step(q(i + 1, text)));
    m.settled('Math', true);
    for (const text of typed.slice(0, 3)) m.settled(text, false);
    expect(m.step(q(4))).toEqual({ do: 'wait', text: 'Math' });
    expect(m.holds('Math')).toBe(true);
    // And the overtaken ones giving up before the last one is answered.
    const n = new MirrorTrack();
    typed.forEach((text, i) => n.step(q(i + 1, text)));
    for (const text of typed.slice(0, 3)) n.settled(text, false);
    expect(n.step(q(4))).toEqual({ do: 'wait', text: 'Math' });
  });
});
