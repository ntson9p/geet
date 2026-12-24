/**
 * POST-P14en — the History panel's rows: where the divider goes, which rows are
 * not pushed, what a fold shows, and the words on them.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HISTORY_VIEW,
  type CommitFileDto,
  type HistoryCommitDto,
  type HistoryRowsDto,
  type HistoryStateDto,
} from '../../../src/shared/protocol';
import {
  appendPage,
  buildRows,
  collapse,
  commitAria,
  commitId,
  commitTitle,
  DIVIDER_ID,
  dividerText,
  dividerTitle,
  fileId,
  fileParts,
  INCOMING_ID,
  incomingText,
  isFoldable,
  isMerge,
  keptIndex,
  longAge,
  MORE_ID,
  parentIndex,
  shortAge,
  type HistoryRow,
  type Loaded,
  type RowsInput,
} from '../../../webview-ui/src/history/model';

const NOW = 1_800_000_000;
const sha = (n: number): string => n.toString(16).padStart(40, '0');

function commit(n: number, extra: Partial<HistoryCommitDto> = {}): HistoryCommitDto {
  return {
    sha: sha(n),
    parents: [sha(n - 1)],
    subject: `Commit ${n}`,
    author: 'Ana',
    authorEmail: 'ana@example.invalid',
    date: NOW - n * 3600,
    ...extra,
  };
}

function state(extra: Partial<HistoryStateDto> = {}): HistoryStateDto {
  return {
    subject: 'web\0refs/heads/login',
    key: 'web\0refs/heads/login\x001',
    now: NOW,
    view: DEFAULT_HISTORY_VIEW,
    multiRepo: false,
    label: 'login',
    kind: 'local',
    unpushed: 0,
    rows: [],
    more: false,
    ...extra,
  };
}

function input(extra: Partial<RowsInput> = {}): RowsInput {
  return {
    state: state(),
    rows: [],
    more: false,
    expanded: new Set(),
    merged: new Map(),
    files: new Map(),
    incoming: undefined,
    ...extra,
  };
}

const kinds = (rows: readonly HistoryRow[]): string[] => rows.map((r) => (r.kind === 'commit' ? `${r.kind}:${r.commit.subject}` : r.kind));

describe('buildRows: the list', () => {
  it('is empty before the host answers, and when it says there is nothing to show', () => {
    expect(buildRows(input({ state: undefined }))).toEqual([]);
    expect(buildRows(input({ state: state({ message: 'No commits yet.' }) }))).toEqual([]);
  });

  it('says so when a branch has no commits to list', () => {
    expect(buildRows(input())).toEqual([{ kind: 'notice', id: 'empty', depth: 0, text: 'No commits' }]);
  });

  it('lists the commits newest first, at the top level, folded', () => {
    const rows = [commit(3), commit(2), commit(1)];
    const out = buildRows(input({ rows }));
    expect(kinds(out)).toEqual(['commit:Commit 3', 'commit:Commit 2', 'commit:Commit 1']);
    expect(out.every((r) => r.depth === 0 && r.kind === 'commit' && !r.expanded)).toBe(true);
    expect(out[0]!.id).toBe(commitId(sha(3)));
  });

  it('ends with a row that reads more while there are more', () => {
    const out = buildRows(input({ rows: [commit(2), commit(1)], more: true }));
    expect(out.at(-1)).toEqual({ kind: 'more', id: MORE_ID, depth: 0 });
  });
});

describe('buildRows: the divider', () => {
  const rows = [commit(5), commit(4), commit(3), commit(2), commit(1)];

  it('sits after the branch’s own commits, dated by the first one below it', () => {
    const out = buildRows(input({ state: state({ base: { name: 'main', own: 2, auto: true } }), rows }));
    expect(kinds(out)).toEqual(['commit:Commit 5', 'commit:Commit 4', 'divider', 'commit:Commit 3', 'commit:Commit 2', 'commit:Commit 1']);
    expect(out[2]).toEqual({ kind: 'divider', id: DIVIDER_ID, depth: 0, base: 'main', own: 2, auto: true, date: commit(3).date });
  });

  it('sits at the top for a branch with nothing of its own', () => {
    const out = buildRows(input({ state: state({ base: { name: 'main', own: 0, auto: false } }), rows }));
    expect(out[0]!.kind).toBe('divider');
    expect(dividerText(out[0] as Extract<HistoryRow, { kind: 'divider' }>)).toBe('All in main');
  });

  it('is not drawn while its place is not loaded yet, nor when every commit is the branch’s own', () => {
    const notYet = buildRows(input({ state: state({ base: { name: 'main', own: 7, auto: true } }), rows, more: true }));
    expect(notYet.some((r) => r.kind === 'divider')).toBe(false);
    const allOwn = buildRows(input({ state: state({ base: { name: 'main', own: 5, auto: true } }), rows }));
    expect(allOwn.some((r) => r.kind === 'divider')).toBe(false);
  });

  it('is not drawn for the main branch (no base)', () => {
    expect(buildRows(input({ rows })).some((r) => r.kind === 'divider')).toBe(false);
  });

  it('shows once the page that holds its place comes in', () => {
    const base = { name: 'main', own: 5, auto: true };
    const more = [commit(0, { parents: [] })];
    const out = buildRows(input({ state: state({ base }), rows: appendPage(rows, more) }));
    expect(kinds(out).slice(-2)).toEqual(['divider', 'commit:Commit 0']);
  });
});

describe('buildRows: not pushed', () => {
  it('marks the first `unpushed` rows, and only them', () => {
    const out = buildRows(input({ state: state({ unpushed: 2 }), rows: [commit(3), commit(2), commit(1)] }));
    expect(out.map((r) => r.kind === 'commit' && r.unpushed)).toEqual([true, true, false]);
  });
});

describe('buildRows: incoming', () => {
  const incoming = { count: 3, from: 'origin/login', action: 'pull' as const };

  it('comes first, folded', () => {
    const out = buildRows(input({ state: state({ incoming }), rows: [commit(1)] }));
    expect(out[0]).toEqual({ kind: 'incoming', id: INCOMING_ID, depth: 0, count: 3, from: 'origin/login', action: 'pull', expanded: false });
  });

  it('unfolded, shows Loading until its commits are read, then them one level in', () => {
    const expanded = new Set([INCOMING_ID]);
    const loading = buildRows(input({ state: state({ incoming }), rows: [commit(1)], expanded }));
    expect(kinds(loading)).toEqual(['incoming', 'loading', 'commit:Commit 1']);
    expect(loading[1]).toMatchObject({ depth: 1, parent: INCOMING_ID });
    const value: HistoryRowsDto = { rows: [commit(12), commit(11)], more: false };
    const done = buildRows(input({ state: state({ incoming }), rows: [commit(1)], expanded, incoming: { status: 'done', value } }));
    expect(kinds(done)).toEqual(['incoming', 'commit:Commit 12', 'commit:Commit 11', 'commit:Commit 1']);
    expect(done[1]).toMatchObject({ depth: 1, parent: INCOMING_ID, unpushed: false });
  });

  it('says when they could not be read, or there were none after all', () => {
    const expanded = new Set([INCOMING_ID]);
    const failed = buildRows(input({ state: state({ incoming }), expanded, incoming: { status: 'failed' } }));
    expect(failed[1]).toMatchObject({ kind: 'notice', text: 'Could not read them' });
    const none = buildRows(input({ state: state({ incoming }), expanded, incoming: { status: 'done', value: { rows: [], more: false } } }));
    expect(none[1]).toMatchObject({ kind: 'notice', text: 'Nothing to bring in' });
  });
});

describe('buildRows: unfolding a commit', () => {
  const files: CommitFileDto[] = [
    { status: 'M', path: 'src/login.ts' },
    { status: 'A', path: 'README.md' },
  ];

  it('lists its files one level in; each knows its commit and the others, for a diff walk', () => {
    const c = commit(2);
    const out = buildRows(
      input({
        rows: [c, commit(1)],
        expanded: new Set([commitId(c.sha)]),
        files: new Map([[c.sha, { status: 'done', value: files }]]),
      }),
    );
    expect(out.map((r) => r.kind)).toEqual(['commit', 'file', 'file', 'commit']);
    expect(out[1]).toMatchObject({ kind: 'file', id: fileId(c.sha, 'src/login.ts'), depth: 1, sha: c.sha, parent: commitId(c.sha) });
    expect((out[1] as Extract<HistoryRow, { kind: 'file' }>).files).toBe(files);
    expect(out[0]).toMatchObject({ expanded: true });
  });

  it('shows Loading, a failure, or that nothing changed', () => {
    const c = commit(2);
    const expanded = new Set([commitId(c.sha)]);
    const at = (loaded: Loaded<readonly CommitFileDto[]> | undefined) =>
      buildRows(input({ rows: [c], expanded, files: loaded === undefined ? new Map() : new Map([[c.sha, loaded]]) }))[1];
    expect(at(undefined)).toMatchObject({ kind: 'loading', depth: 1 });
    expect(at({ status: 'loading' })).toMatchObject({ kind: 'loading' });
    expect(at({ status: 'failed' })).toMatchObject({ kind: 'notice', text: 'Could not read its files' });
    expect(at({ status: 'done', value: [] })).toMatchObject({ kind: 'notice', text: 'No files changed' });
  });

  it('a merge lists the commits it brought in, which unfold to their files in turn', () => {
    const merge = commit(5, { parents: [sha(4), sha(40)], subject: 'Merge side' });
    const brought = [commit(41, { subject: 'Side work' }), commit(40, { subject: 'Side start' })];
    const out = buildRows(
      input({
        rows: [merge, commit(4)],
        expanded: new Set([commitId(merge.sha), commitId(brought[0]!.sha)]),
        merged: new Map([[merge.sha, { status: 'done', value: { rows: brought, more: false } }]]),
        files: new Map([[brought[0]!.sha, { status: 'done', value: files }]]),
      }),
    );
    expect(out.map((r) => `${r.kind}@${r.depth}`)).toEqual(['commit@0', 'commit@1', 'file@2', 'file@2', 'commit@1', 'commit@0']);
    expect(out[1]).toMatchObject({ parent: commitId(merge.sha), unpushed: false });
  });

  it('a merge with more than it lists sends the reader to the Log', () => {
    const merge = commit(5, { parents: [sha(4), sha(40)] });
    const out = buildRows(
      input({
        rows: [merge],
        expanded: new Set([commitId(merge.sha)]),
        merged: new Map([[merge.sha, { status: 'done', value: { rows: [commit(40)], more: true } }]]),
      }),
    );
    expect(out.at(-1)).toMatchObject({ kind: 'notice', text: 'Only the first 1: the Log has the rest', depth: 1 });
  });

  it('a merge whose second parent is already in its first says so', () => {
    const merge = commit(5, { parents: [sha(4), sha(3)] });
    const out = buildRows(
      input({
        rows: [merge],
        expanded: new Set([commitId(merge.sha)]),
        merged: new Map([[merge.sha, { status: 'done', value: { rows: [], more: false } }]]),
      }),
    );
    expect(out[1]).toMatchObject({ kind: 'notice', text: 'Nothing new: all in its first parent' });
  });
});

describe('folding', () => {
  const c = commit(2);
  const merge = commit(5, { parents: [sha(4), sha(40)] });
  const files: CommitFileDto[] = [{ status: 'M', path: 'a.ts' }];
  const list = buildRows(
    input({
      rows: [merge, c],
      expanded: new Set([commitId(merge.sha), commitId(sha(40)), commitId(c.sha)]),
      merged: new Map([[merge.sha, { status: 'done', value: { rows: [commit(40)], more: false } }]]),
      files: new Map([
        [sha(40), { status: 'done', value: files }],
        [c.sha, { status: 'done', value: files }],
      ]),
    }),
  );

  it('folds commits and the incoming row; nothing else', () => {
    expect(list.map(isFoldable)).toEqual([true, true, false, true, false]);
    expect(isFoldable({ kind: 'divider', id: DIVIDER_ID, depth: 0, base: 'main', own: 1, auto: true })).toBe(false);
    expect(isFoldable({ kind: 'incoming', id: INCOMING_ID, depth: 0, count: 1, from: 'o/x', action: 'pull', expanded: false })).toBe(true);
  });

  it('finds the row a row is listed under', () => {
    expect(list.map((_, i) => parentIndex(list, i))).toEqual([-1, 0, 1, -1, 3]);
  });

  it('folding a row folds what is under it too, and nothing beside it', () => {
    const expanded = new Set([commitId(merge.sha), commitId(sha(40)), commitId(c.sha)]);
    const next = collapse(expanded, list, 0);
    expect([...next]).toEqual([commitId(c.sha)]);
    expect([...collapse(expanded, list, 99)]).toEqual([...expanded]);
  });
});

describe('isMerge', () => {
  it('is a commit with more than one parent', () => {
    expect(isMerge(commit(2))).toBe(false);
    expect(isMerge(commit(2, { parents: [] }))).toBe(false);
    expect(isMerge(commit(2, { parents: [sha(1), sha(9)] }))).toBe(true);
  });
});

describe('words', () => {
  it('short ages', () => {
    expect(shortAge(NOW, NOW - 30)).toBe('now');
    expect(shortAge(NOW, NOW - 5 * 60)).toBe('5m');
    expect(shortAge(NOW, NOW - 3 * 3600)).toBe('3h');
    expect(shortAge(NOW, NOW - 2 * 86400)).toBe('2d');
    expect(shortAge(NOW, NOW - 15 * 86400)).toBe('2w');
    expect(shortAge(NOW, NOW - 90 * 86400)).toBe('3mo');
    expect(shortAge(NOW, NOW - 800 * 86400)).toBe('2y');
    expect(shortAge(NOW, NOW + 500)).toBe('now');
    expect(shortAge(NOW, undefined)).toBe('');
  });

  it('long ages', () => {
    expect(longAge(NOW, NOW - 10)).toBe('just now');
    expect(longAge(NOW, NOW - 60)).toBe('1 minute ago');
    expect(longAge(NOW, NOW - 2 * 3600)).toBe('2 hours ago');
    expect(longAge(NOW, NOW - 86400)).toBe('yesterday');
    expect(longAge(NOW, NOW - 3 * 86400)).toBe('3 days ago');
    expect(longAge(NOW, NOW - 14 * 86400)).toBe('2 weeks ago');
    expect(longAge(NOW, NOW - 60 * 86400)).toBe('2 months ago');
    expect(longAge(NOW, NOW - 400 * 86400)).toBe('1 year ago');
  });

  it('the incoming row', () => {
    expect(incomingText(3, 'origin/login')).toBe('3 incoming from origin/login');
  });

  it('the divider and its hover', () => {
    const row = { kind: 'divider', id: DIVIDER_ID, depth: 0, base: 'main', own: 1, auto: true } as const;
    expect(dividerText(row)).toBe('Branched from main');
    expect(dividerTitle(row, 'login')).toBe(
      "The 1 commit above is on 'login' only; the ones below are on 'main' too.\n" +
        "'main' was worked out from where 'login' was made.\nClick to compare with another branch.",
    );
    expect(dividerTitle({ ...row, own: 3, auto: false }, 'login')).toContain("The 3 commits above are on 'login' only");
    expect(dividerTitle({ ...row, own: 3, auto: false }, 'login')).toContain("'main' was picked.");
    expect(dividerTitle({ ...row, own: 0 }, 'login')).toContain("Every commit of 'login' is on 'main' too.");
  });

  it("a commit's hover and what a screen reader hears", () => {
    const c = commit(1, { refs: [{ name: 'v1.0', type: 'tag' }] });
    const title = commitTitle(c, NOW, true, true);
    expect(title.split('\n').slice(0, 3)).toEqual(['Commit 1', '', 'Ana <ana@example.invalid>']);
    expect(title).toContain('1 hour ago');
    expect(title).toContain(sha(1).slice(0, 10));
    expect(title).toContain('HEAD is here.');
    expect(title).toContain('Not pushed yet.');
    expect(title.endsWith('v1.0')).toBe(true);
    expect(commitTitle(commit(2, { parents: [sha(1), sha(9)] }), NOW, false, false)).toContain('A merge');
    // Its labels too: the row can show them as an icon (Tag Names off).
    expect(commitAria(c, NOW, true)).toBe('Commit 1, by Ana, 1 hour ago, not pushed, tag v1.0');
    expect(commitAria(commit(1, { refs: [{ name: 'origin/dev', type: 'remote' }] }), NOW, false)).toBe(
      'Commit 1, by Ana, 1 hour ago, branch origin/dev',
    );
    expect(commitAria(commit(2, { parents: [sha(1), sha(9)] }), NOW, false)).toBe('Commit 2, by Ana, 2 hours ago, merge');
    // One label for a branch and its remote copy; both are named (POST-P14fb).
    const pair = commit(1, { refs: [{ name: 'dev', type: 'branch', tracked: { remote: 'origin', name: 'origin/dev' } }] });
    expect(commitAria(pair, NOW, false)).toBe('Commit 1, by Ana, 1 hour ago, branch dev, branch origin/dev');
    expect(commitTitle(pair, NOW, false, false).endsWith('\ndev, origin/dev')).toBe(true);
  });

  it("a file's name, folder and status", () => {
    expect(fileParts({ status: 'M', path: 'src/a/login.ts' })).toEqual({
      name: 'login.ts',
      dir: 'src/a',
      letter: 'M',
      title: 'src/a/login.ts\nModified',
    });
    expect(fileParts({ status: 'A', path: 'README.md' })).toMatchObject({ name: 'README.md', dir: '', title: 'README.md\nAdded' });
    expect(fileParts({ status: 'D', path: 'x' }).title).toBe('x\nDeleted');
    expect(fileParts({ status: 'R100', path: 'b.ts', origPath: 'a.ts' })).toMatchObject({ letter: 'R', title: 'b.ts\nRenamed from a.ts' });
    expect(fileParts({ status: 'C75', path: 'b.ts', origPath: 'a.ts' }).title).toBe('b.ts\nCopied from a.ts');
    expect(fileParts({ status: 'T', path: 'l' }).title).toBe('l\nType changed');
  });
});

describe('appendPage', () => {
  it('adds a page after the rows, each commit once', () => {
    const out = appendPage([commit(3), commit(2)], [commit(2), commit(1)]);
    expect(out.map((r) => r.subject)).toEqual(['Commit 3', 'Commit 2', 'Commit 1']);
  });
});

describe('merge commits hidden: a flat list (POST-P14et)', () => {
  const flat = (extra: Partial<HistoryStateDto> = {}): HistoryStateDto => state({ flat: true, ...extra });

  it('takes "not pushed" from each row: the ones not pushed need not come first', () => {
    const rows = buildRows(input({ state: flat({ unpushed: 0 }), rows: [commit(5), commit(4, { unpushed: true }), commit(3)] }));
    expect(rows.flatMap((r) => (r.kind === 'commit' ? [r.unpushed] : []))).toEqual([false, true, false]);
  });

  it('draws the divider after its own commits, without an age, and claims nothing of the merges', () => {
    const at = (own: number): Extract<HistoryRow, { kind: 'divider' }> => {
      const rows = buildRows(input({ state: flat({ base: { name: 'main', own, auto: true } }), rows: [commit(5), commit(4), commit(3)] }));
      expect(rows[own]!.kind).toBe('divider');
      return rows[own] as Extract<HistoryRow, { kind: 'divider' }>;
    };
    expect(at(2).date).toBeUndefined();
    expect(dividerText(at(2))).toBe('Branched from main');
    expect(dividerTitle(at(0), 'login')).toContain("All the commits listed are on 'main' too.");
  });

  it('says why nothing comes in when all that would are merges', () => {
    const rows = buildRows(
      input({
        state: flat({ incoming: { count: 1, from: 'origin/login', action: 'pull' } }),
        rows: [commit(1)],
        expanded: new Set([INCOMING_ID]),
        incoming: { status: 'done', value: { rows: [], more: false } },
      }),
    );
    expect(rows[1]).toMatchObject({ kind: 'notice', text: 'Only merge commits, which are hidden' });
  });
});

describe('the commits a filter found (POST-P14eu)', () => {
  const found = (own: number): HistoryStateDto => state({ flat: true, filtered: true, base: { name: 'main', own, auto: true } });

  it('are parted by "Also in main": the branch did not leave its base there', () => {
    const rows = buildRows(input({ state: found(1), rows: [commit(9), commit(2)] }));
    expect(rows.map((r) => r.kind)).toEqual(['commit', 'divider', 'commit']);
    const at = rows[1] as Extract<HistoryRow, { kind: 'divider' }>;
    expect(dividerText(at)).toBe('Also in main');
    expect(dividerTitle(at, 'login')).toContain("The 1 commit above is on 'login' only; the ones below are on 'main' too.");
    const none = buildRows(input({ state: found(0), rows: [commit(2)] }))[0] as Extract<HistoryRow, { kind: 'divider' }>;
    expect(dividerTitle(none, 'login')).toContain("The commits found are all on 'main' too.");
  });

  it('or a line that says none does', () => {
    expect(buildRows(input({ state: found(0), noMatch: 'No commits match' }))).toMatchObject([{ kind: 'notice', text: 'No commits match' }]);
  });

  it('say on hover which line of the message matched', () => {
    expect(commitTitle(commit(1), NOW, false, false, 'The token expired').split('\n').slice(0, 3)).toEqual(['Commit 1', '', 'The token expired']);
  });
});

describe('keptIndex: a row found again when the list is read again', () => {
  it('follows the row itself', () => {
    expect(keptIndex(['a', 'b', 'c'], 1, ['new', 'a', 'b', 'c'])).toBe(2);
  });
  it('goes to the next one down when it is gone, else the next one up, else the first', () => {
    expect(keptIndex(['a', 'merge', 'c'], 1, ['a', 'side', 'c'])).toBe(2);
    expect(keptIndex(['a', 'b', 'merge'], 2, ['a', 'b'])).toBe(1);
    expect(keptIndex(['a', 'b'], 1, ['x', 'y'])).toBe(0);
    expect(keptIndex([], 0, ['x'])).toBe(0);
  });
});
