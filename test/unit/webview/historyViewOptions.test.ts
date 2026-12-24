/**
 * POST-P14es, POST-P14fb — the History panel's View Options menu, and a row's
 * labels with tag names and branch names on and off.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_HISTORY_VIEW, type HistoryRefDto } from '../../../src/shared/protocol';
import { refChips } from '../../../webview-ui/src/history/model';
import { viewOptionItems, viewOptionToggle } from '../../../webview-ui/src/history/viewOptions';

const tag = (name: string): HistoryRefDto => ({ name, type: 'tag' });
const branch = (name: string): HistoryRefDto => ({ name, type: 'branch' });
const remote = (name: string): HistoryRefDto => ({ name, type: 'remote' });
/** A branch and its copy on origin, at one commit. */
const pair = (name: string): HistoryRefDto => ({ name, type: 'branch', tracked: { remote: 'origin', name: `origin/${name}` } });

describe('View Options', () => {
  it('reads Show · Merge Commits · Branch Names · Tag Names, ticked by default', () => {
    expect(viewOptionItems(DEFAULT_HISTORY_VIEW).map((i) => i.label)).toEqual([
      'Show',
      'Merge Commits',
      'Branch Names',
      'Tag Names',
    ]);
    const ticks = (view = DEFAULT_HISTORY_VIEW) =>
      viewOptionItems(view).flatMap((i) => (i.kind === 'item' ? [i.checked] : []));
    expect(ticks()).toEqual([true, true, true]);
    expect(ticks({ ...DEFAULT_HISTORY_VIEW, tagNames: false })).toEqual([true, true, false]);
    expect(ticks({ ...DEFAULT_HISTORY_VIEW, branchNames: false })).toEqual([true, false, true]);
    expect(ticks({ ...DEFAULT_HISTORY_VIEW, mergeCommits: false })).toEqual([false, true, true]);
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
  const all = { branchNames: true, tagNames: true };
  const noTags = { branchNames: true, tagNames: false };
  const noBranches = { branchNames: false, tagNames: true };
  const none = { branchNames: false, tagNames: false };

  it('names the first two and counts the rest; every hover says what each one is', () => {
    const { chips, rest } = refChips([tag('v2'), tag('v1'), branch('dev'), remote('origin/old')], all);
    expect(chips).toEqual([
      { type: 'tag', text: 'v2', title: 'Tag: v2' },
      { type: 'tag', text: 'v1', title: 'Tag: v1' },
    ]);
    expect(rest).toEqual(['Local branch: dev', 'Remote branch: origin/old']);
    expect(refChips([], all)).toEqual({ chips: [], rest: [] });
  });

  it('a branch and its remote copy are one label, which takes one place (POST-P14fb)', () => {
    expect(refChips([pair('dev'), tag('v1'), pair('next')], all)).toEqual({
      chips: [
        { type: 'branch', text: 'origin & dev', title: 'Local branch: dev\nRemote branch: origin/dev' },
        { type: 'tag', text: 'v1', title: 'Tag: v1' },
      ],
      rest: ['Local branch: next\nRemote branch: origin/next'],
    });
  });

  it('with Tag Names off, draws every tag as one icon without a name, their names its hover', () => {
    expect(refChips([tag('v2'), tag('v1'), branch('dev')], noTags)).toEqual({
      chips: [
        { type: 'tag', text: '', title: 'Tag: v2\nTag: v1' },
        { type: 'branch', text: 'dev', title: 'Local branch: dev' },
      ],
      rest: [],
    });
  });

  it('with Branch Names off, draws every branch as one icon the same way (POST-P14fb)', () => {
    expect(refChips([tag('v1'), pair('dev'), remote('origin/old')], noBranches)).toEqual({
      chips: [
        { type: 'branch', text: '', title: 'Local branch: dev\nRemote branch: origin/dev\nRemote branch: origin/old' },
        { type: 'tag', text: 'v1', title: 'Tag: v1' },
      ],
      rest: [],
    });
    // None of them is local: the remote's cloud.
    expect(refChips([remote('origin/old')], noBranches).chips).toEqual([
      { type: 'remote', text: '', title: 'Remote branch: origin/old' },
    ]);
  });

  it('with both off, one icon for the tags and one for the branches', () => {
    const { chips, rest } = refChips([tag('v2'), tag('v1'), pair('dev'), branch('next')], none);
    expect(chips.map((c) => [c.type, c.text])).toEqual([
      ['tag', ''],
      ['branch', ''],
    ]);
    expect(rest).toEqual([]);
  });

  it('an icon takes no place from the names', () => {
    const { chips, rest } = refChips([tag('v1'), branch('a'), branch('b'), branch('c')], noTags);
    expect(chips.map((c) => c.text)).toEqual(['', 'a', 'b']);
    expect(rest).toEqual(['Local branch: c']);
  });

  it('each option leaves a row without its kind as it was', () => {
    expect(refChips([branch('dev'), remote('origin/old')], noTags)).toEqual(refChips([branch('dev'), remote('origin/old')], all));
    expect(refChips([tag('v1')], noBranches)).toEqual(refChips([tag('v1')], all));
    expect(refChips([], none)).toEqual({ chips: [], rest: [] });
  });
});
