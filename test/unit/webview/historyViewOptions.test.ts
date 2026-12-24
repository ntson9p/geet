/**
 * POST-P14es — the History panel's View Options menu, and a row's labels with
 * tag names on and off.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_HISTORY_VIEW, type HistoryRefDto } from '../../../src/shared/protocol';
import { refChips } from '../../../webview-ui/src/history/model';
import { viewOptionItems, viewOptionToggle } from '../../../webview-ui/src/history/viewOptions';

const tag = (name: string): HistoryRefDto => ({ name, type: 'tag' });
const branch = (name: string): HistoryRefDto => ({ name, type: 'branch' });
const remote = (name: string): HistoryRefDto => ({ name, type: 'remote' });

describe('View Options', () => {
  it('reads Show · Merge Commits · Tag Names, ticked by default', () => {
    expect(viewOptionItems(DEFAULT_HISTORY_VIEW).map((i) => i.label)).toEqual(['Show', 'Merge Commits', 'Tag Names']);
    const ticks = (view = DEFAULT_HISTORY_VIEW) =>
      viewOptionItems(view).flatMap((i) => (i.kind === 'item' ? [i.checked] : []));
    expect(ticks()).toEqual([true, true]);
    expect(ticks({ ...DEFAULT_HISTORY_VIEW, tagNames: false })).toEqual([true, false]);
    expect(ticks({ ...DEFAULT_HISTORY_VIEW, mergeCommits: false })).toEqual([false, true]);
  });

  it('every row flips its own option, and nothing else does', () => {
    for (const item of viewOptionItems(DEFAULT_HISTORY_VIEW)) {
      if (item.kind === 'item') {
        expect(viewOptionToggle(DEFAULT_HISTORY_VIEW, item.id)).toEqual({ [item.id]: !item.checked });
      }
    }
    expect(viewOptionToggle(DEFAULT_HISTORY_VIEW, 'show')).toBeUndefined();
    expect(viewOptionToggle(DEFAULT_HISTORY_VIEW, 'longEdges')).toBeUndefined();
  });
});

describe("refChips: a row's labels", () => {
  it('names the first two and counts the rest, whose names the count says', () => {
    const { chips, rest } = refChips([tag('v2'), tag('v1'), branch('dev'), remote('origin/dev')], true);
    expect(chips).toEqual([
      { type: 'tag', text: 'v2', title: 'v2' },
      { type: 'tag', text: 'v1', title: 'v1' },
    ]);
    expect(rest).toEqual(['dev', 'origin/dev']);
    expect(refChips([], true)).toEqual({ chips: [], rest: [] });
  });

  it('with Tag Names off, draws every tag as one icon without a name, their names its hover', () => {
    expect(refChips([tag('v2'), tag('v1'), branch('dev')], false)).toEqual({
      chips: [
        { type: 'tag', text: '', title: 'v2\nv1' },
        { type: 'branch', text: 'dev', title: 'dev' },
      ],
      rest: [],
    });
  });

  it('with Tag Names off, leaves branches named, and a row with no tag as it was', () => {
    const refs = [branch('dev'), remote('origin/dev')];
    expect(refChips(refs, false)).toEqual(refChips(refs, true));
    expect(refChips([], false)).toEqual({ chips: [], rest: [] });
  });
});
