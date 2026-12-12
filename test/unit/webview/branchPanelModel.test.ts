import { describe, expect, it } from 'vitest';
import {
  LOCAL_SORT_ORDERS,
  REMOTE_SORT_ORDERS,
  TAG_SORT_ORDERS,
  type BranchPanelDetailsDto,
  type BranchPanelRefDto,
  type BranchPanelRepoDto,
  type BranchPanelStateDto,
} from '../../../src/shared/protocol';
import {
  buildEntries,
  buildPanel,
  CARD_BUTTONS,
  CARD_LINE,
  CARD_PAD,
  cardGroups,
  checkoutIn,
  checkoutTitle,
  cardHeight,
  cardLines,
  collapsedAll,
  detachedHeadLabel,
  rebasingBranch,
  compareTags,
  compareVersions,
  entryKey,
  groupLabel,
  HINT,
  isPlausibleBranchName,
  longAge,
  matchRanges,
  queryTokens,
  quickActions,
  relationShort,
  relationText,
  remoteTwin,
  repoColumnsOf,
  repoHint,
  repositoryActionsPanel,
  listOrder,
  pickForRowMenu,
  ROW,
  rowAge,
  scopeReposOf,
  SHORT_WHERE,
  shortAge,
  shownTab,
  SORT_CHOICES,
  SORT_KEY,
  sortHeading,
  sortOf,
  sortTitle,
  TAB_ORDER,
  TABS,
  TABS_ID,
  tabsLabel,
  tabTitle,
  targetOf,
  trackingShort,
  trackingText,
  upstreamElsewhere,
  viewActions,
  whereOf,
  type BranchEntry,
  type BranchTab,
  type CardLine,
  type PanelRow,
  type PanelUiState,
} from '../../../webview-ui/src/branches/model';
import {
  eligibleRepos,
  formProblem,
  fromText,
  startPointNote,
  startPoints,
  trackingNote,
} from '../../../webview-ui/src/branches/newBranch';

const NOW = 1_800_000_000;

function ref(name: string, extra: Partial<BranchPanelRefDto> = {}): BranchPanelRefDto {
  return { name, sha: `${name}-sha`, date: NOW - 3600, subject: `on ${name}`, ...extra };
}

function repo(root: string, extra: Partial<BranchPanelRepoDto> = {}): BranchPanelRepoDto {
  return {
    root,
    label: root.slice(1),
    colorIdx: 0,
    detached: false,
    unborn: false,
    changes: 0,
    fetching: false,
    locals: [],
    remotes: [],
    tags: [],
    favorites: [],
    merged: [],
    ...extra,
  };
}

function state(repos: BranchPanelRepoDto[], extra: Partial<BranchPanelStateDto> = {}): BranchPanelStateDto {
  return {
    repos,
    showTags: true,
    showInOut: true,
    groupByFolder: true,
    showRepositoryDots: false,
    // The settings' defaults (POST-P14do).
    localSortOrder: 'recentlyUsed',
    remoteSortOrder: 'name',
    tagSortOrder: 'newestFirst',
    fetchingAll: false,
    now: NOW,
    palette: 'default',
    ...extra,
  };
}

function ui(extra: Partial<PanelUiState> = {}): PanelUiState {
  return { query: '', scope: [], toggled: new Set(), ...extra };
}

const kinds = (rows: readonly PanelRow[]) => rows.map((r) => r.kind);
const ids = (rows: readonly PanelRow[]) => rows.map((r) => r.id);

const web = repo('/web', {
  head: 'feature/login',
  colorIdx: 0,
  locals: [
    ref('feature/login', { current: true, upstream: 'origin/feature/login', ahead: 2 }),
    // Last used: develop ten minutes ago, main two hours ago; bugfix/header, as far as the reflog says, never.
    ref('main', { upstream: 'origin/main', behind: 4, used: NOW - 7200 }),
    ref('develop', { upstream: 'origin/develop', used: NOW - 600 }),
    ref('bugfix/header'),
  ],
  remotes: [
    ref('origin/main', { remote: 'origin' }),
    ref('origin/feature/login', { remote: 'origin' }),
    ref('upstream/main', { remote: 'upstream' }),
  ],
  tags: [ref('v1.0', { date: NOW - 90 * 86400 }), ref('v1.1', { date: NOW - 30 * 86400 })],
  favorites: ['develop'],
  merged: ['bugfix/header'],
  mainBranch: 'origin/main',
});
const api = repo('/api', {
  head: 'main',
  colorIdx: 1,
  locals: [ref('main', { current: true, upstream: 'origin/main', ahead: 1 }), ref('develop', { used: NOW - 300 })],
  remotes: [ref('origin/main', { remote: 'origin' })],
});

describe('buildEntries: one entry per name, across repositories', () => {
  it('merges a name into one entry with a presence per repository', () => {
    const entries = buildEntries([api, web], 'local');
    const main = entries.find((e) => e.name === 'main')!;
    expect(main.presence.map((p) => p.repo.root)).toEqual(['/api', '/web']);
    expect(main.currentIn).toEqual(['/api']);
    expect(main.ahead).toBe(1);
    expect(main.behind).toBe(4);
    expect(main.key).toBe(entryKey('local', 'main'));
  });

  it('is starred if starred anywhere, merged only if merged everywhere', () => {
    const entries = buildEntries([api, web], 'local');
    expect(entries.find((e) => e.name === 'develop')!.favorite).toBe(true);
    expect(entries.find((e) => e.name === 'bugfix/header')!.merged).toBe(true);
    const both = buildEntries(
      [repo('/a', { locals: [ref('x')], merged: ['x'] }), repo('/b', { locals: [ref('x')] })],
      'local',
    );
    expect(both[0]!.merged).toBe(false);
  });

  it('is unpublished only when no repository tracks it; gone when any lost its upstream', () => {
    const entries = buildEntries(
      [
        repo('/a', { locals: [ref('x', { upstream: 'origin/x', gone: true })] }),
        repo('/b', { locals: [ref('x')] }),
      ],
      'local',
    );
    expect(entries[0]!.gone).toBe(true);
    expect(entries[0]!.unpublished).toBe(false);
  });

  it('takes the newest tip for its date and subject', () => {
    const entries = buildEntries(
      [
        repo('/a', { locals: [ref('x', { date: 100, subject: 'old' })] }),
        repo('/b', { locals: [ref('x', { date: 200, subject: 'new' })] }),
      ],
      'local',
    );
    expect(entries[0]!.date).toBe(200);
    expect(entries[0]!.subject).toBe('new');
  });

  it('targets every repository it is in', () => {
    const main = buildEntries([api, web], 'local').find((e) => e.name === 'main')!;
    expect(targetOf(main)).toEqual({ kind: 'local', name: 'main', roots: ['/api', '/web'] });
  });
});

describe('a branch tracking a remote branch of another name', () => {
  const remotes = [
    ref('origin/develop', { remote: 'origin' }),
    ref('origin/feature/x', { remote: 'origin' }),
    ref('team/eu/feature/x', { remote: 'team/eu' }),
  ];

  it('is named on its entry: its pushes go there', () => {
    const [mine] = buildEntries(
      [repo('/a', { remotes, locals: [ref('mine', { upstream: 'origin/develop', ahead: 1 })] })],
      'local',
    );
    expect(mine!.tracksElsewhere).toBe('origin/develop');
  });

  it('is not one that tracks its own name, nothing, or something deleted', () => {
    const entries = buildEntries(
      [
        repo('/a', {
          remotes,
          locals: [
            ref('develop', { upstream: 'origin/develop' }),
            ref('feature/x', { upstream: 'team/eu/feature/x' }),
            ref('untracked'),
            ref('old', { upstream: 'origin/develop', gone: true }),
          ],
        }),
      ],
      'local',
    );
    for (const entry of entries) expect(entry.tracksElsewhere, entry.name).toBeUndefined();
  });

  it('is said of the entry if any repository has it so', () => {
    const [x] = buildEntries(
      [
        repo('/a', { remotes, locals: [ref('x', { upstream: 'origin/x' })] }),
        repo('/b', { remotes, locals: [ref('x', { upstream: 'origin/develop' })] }),
      ],
      'local',
    );
    expect(x!.tracksElsewhere).toBe('origin/develop');
  });

  it('reads a remote the refs do not list by its first segment', () => {
    // A remote branch not fetched here, or a branch tracking a local one.
    const r = repo('/a');
    expect(upstreamElsewhere(r, 'x', 'origin/x', false)).toBeUndefined();
    expect(upstreamElsewhere(r, 'x', 'origin/y', false)).toBe('origin/y');
    expect(upstreamElsewhere(r, 'x', 'main', undefined)).toBe('main');
    expect(upstreamElsewhere(r, 'x', undefined, undefined)).toBeUndefined();
  });

  it('is never said of a remote branch or a tag', () => {
    const [remote] = buildEntries([repo('/a', { remotes: [ref('origin/x', { remote: 'origin' })] })], 'remote');
    expect(remote!.tracksElsewhere).toBeUndefined();
  });
});

describe('a branch tracking nothing', () => {
  const remotes = [ref('origin/develop', { remote: 'origin' })];

  it('is unpublished only when the remote has no branch of its name', () => {
    const r = repo('/a', { remotes });
    expect(remoteTwin(r, 'develop')).toBe('origin/develop');
    expect(remoteTwin(r, 'mine')).toBeUndefined();
    expect(trackingText(ref('develop'), 'local', undefined, 'origin/develop')).toBe('Not tracking origin/develop');
    expect(trackingText(ref('mine'), 'local')).toBe('Not published');
    expect(trackingShort(ref('develop'), 'local', undefined, 'origin/develop')).toBe('not tracking');
    expect(trackingShort(ref('mine'), 'local')).toBe('not published');
  });
});

// POST-P14do: each tab's order. Recent's tab is gone; Recently Used, Local's first order, does its work.
describe('the orders', () => {
  const names = (rows: readonly PanelRow[]) => rows.flatMap((r) => (r.kind === 'branch' ? [r.entry.name] : []));
  /** One repository's locals, each last committed and last used `[name, minutes ago, minutes ago]`. */
  const dated = (
    locals: ReadonlyArray<readonly [string, number, number | undefined, Partial<BranchPanelRefDto>?]>,
    extra: Partial<BranchPanelRepoDto> = {},
  ): BranchPanelRepoDto =>
    repo('/d', {
      head: locals.find(([, , , x]) => x?.current === true)?.[0] ?? 'main',
      locals: locals.map(([name, commit, used, x]) =>
        ref(name, { date: NOW - commit * 60, ...(used !== undefined ? { used: NOW - used * 60 } : {}), ...x }),
      ),
      ...extra,
    });

  it('lists Local by Recently Used at first: the branch checked out, starred, the last used, then the rest', () => {
    const model = buildPanel(state([web]), ui());
    expect(model.tab).toBe('local');
    expect(names(model.branchRows)).toEqual(['feature/login', 'develop', 'main', 'bugfix/header']);
    // One list of whole names, the folder part dimmed, even with Group by Folder on.
    expect(model.rows.some((r) => r.kind === 'folder')).toBe(false);
    const header = model.rows.find((r) => r.kind === 'branch' && r.entry.name === 'bugfix/header');
    expect(header?.kind === 'branch' && [header.prefix, header.label, header.depth, header.byUse]).toEqual([
      'bugfix/',
      'header',
      0,
      true,
    ]);
  });

  it('puts the branch left an hour ago above one whose last commit is newer, and one never used last', () => {
    const d = dated([
      ['main', 600, 0, { current: true }],
      ['old-but-used', 60 * 24 * 30, 60],
      ['fresh-commit', 5, 120],
      ['never-used', 1, undefined],
      ['never-used-older', 50, undefined],
    ]);
    expect(names(buildPanel(state([d]), ui()).branchRows)).toEqual([
      'main',
      'old-but-used',
      'fresh-commit',
      'never-used',
      'never-used-older',
    ]);
    // POST-P14dr: main, checked out, heads every order.
    expect(names(buildPanel(state([d], { localSortOrder: 'lastCommit' }), ui()).branchRows)).toEqual([
      'main',
      'never-used',
      'fresh-commit',
      'never-used-older',
      'old-but-used',
    ]);
    expect(names(buildPanel(state([d], { localSortOrder: 'name' }), ui()).branchRows)).toEqual([
      'main',
      'fresh-commit',
      'never-used',
      'never-used-older',
      'old-but-used',
    ]);
  });

  // POST-P14dr: IntelliJ's rule, in its Branches popup and its Branches tree alike.
  it('puts the branch checked out first, then the starred ones, in every order', () => {
    const d = dated(
      [
        ['zz-current', 9000, 0, { current: true }],
        ['yy-starred', 8000, undefined],
        ['bb-starred', 7000, undefined],
        ['aa', 2, 5],
      ],
      { favorites: ['yy-starred', 'bb-starred'] },
    );
    for (const localSortOrder of ['recentlyUsed', 'name', 'lastCommit'] as const) {
      expect(names(buildPanel(state([d], { localSortOrder }), ui()).branchRows), localSortOrder).toEqual([
        'zz-current',
        // The starred ones keep the order picked among themselves: by name, last
        // commit, or (neither used) last commit.
        'bb-starred',
        'yy-starred',
        'aa',
      ]);
    }
    // With Group by Folder off, the same.
    expect(names(buildPanel(state([d], { localSortOrder: 'name', groupByFolder: false }), ui()).branchRows)).toEqual([
      'zz-current',
      'bb-starred',
      'yy-starred',
      'aa',
    ]);
  });

  it('pins nothing when no branch is checked out and none is starred, as on a detached HEAD', () => {
    const d = dated([
      ['b', 5, undefined],
      ['a', 1, undefined],
    ]);
    expect(names(buildPanel(state([d], { localSortOrder: 'name' }), ui()).branchRows)).toEqual(['a', 'b']);
    expect(names(buildPanel(state([d], { localSortOrder: 'lastCommit' }), ui()).branchRows)).toEqual(['a', 'b']);
  });

  it('lifts the branch checked out and the starred ones out of their folders, above them by whole name', () => {
    const d = dated(
      [
        ['feature/login', 60, 0, { current: true }],
        ['feature/search', 30, undefined],
        ['release/2.0', 600, undefined],
        ['release/1.9', 900, undefined],
        ['main', 120, 60],
        ['develop', 5, 30],
      ],
      { favorites: ['release/2.0', 'develop'] },
    );
    const model = buildPanel(state([d], { localSortOrder: 'name' }), ui());
    const top = model.branchRows.flatMap((r) =>
      r.kind === 'branch' || r.kind === 'folder'
        ? [r.kind === 'branch' ? [r.entry.name, r.prefix, r.label, r.depth] : [`${r.label}/`, r.count, r.open, r.depth]]
        : [],
    );
    expect(top).toEqual([
      // The branch checked out, then the starred ones by name, each whole, the folder part dimmed.
      ['feature/login', 'feature/', 'login', 0],
      ['develop', '', 'develop', 0],
      ['release/2.0', 'release/', '2.0', 0],
      // Then the folders, holding the rest alone and counting only them, every one shut.
      ['feature/', 1, false, 0],
      ['release/', 1, false, 0],
      ['main', '', 'main', 0],
    ]);
    // Opened by hand, a folder holds what is left of it, not the pinned ones again.
    const opened = buildPanel(
      state([d], { localSortOrder: 'name' }),
      ui({ toggled: new Set(['dir:local:feature/', 'dir:local:release/']) }),
    );
    expect(names(opened.branchRows)).toEqual([
      'feature/login',
      'develop',
      'release/2.0',
      'feature/search',
      'release/1.9',
      'main',
    ]);
    expect(opened.branchRows.filter((r) => r.kind === 'branch' && r.entry.name === 'feature/login')).toHaveLength(1);
  });

  it('a folder whose every branch is pinned is no folder at all', () => {
    const d = dated([
      ['feature/login', 60, 0, { current: true }],
      ['main', 120, 60],
    ]);
    const model = buildPanel(state([d], { localSortOrder: 'name' }), ui());
    expect(model.branchRows.some((r) => r.kind === 'folder')).toBe(false);
    expect(names(model.branchRows)).toEqual(['feature/login', 'main']);
  });

  it('pins a branch checked out in any repository in view, each of them first', () => {
    const a = repo('/a', { head: 'main', locals: [ref('main', { current: true }), ref('x')] });
    const b = repo('/b', { head: 'topic/y', locals: [ref('main'), ref('topic/y', { current: true }), ref('x')] });
    const byName = buildPanel(state([a, b], { localSortOrder: 'name' }), ui());
    expect(names(byName.branchRows)).toEqual(['main', 'topic/y', 'x']);
    // Narrowed to b, main is checked out in no repository in view: just a branch.
    const onlyB = buildPanel(state([a, b], { localSortOrder: 'name' }), ui({ scope: ['/b'] }));
    expect(names(onlyB.branchRows)).toEqual(['topic/y', 'main', 'x']);
  });

  it('pins nothing on Remote: a remote branch is never checked out or starred', () => {
    const r = repo('/r', {
      head: 'main',
      locals: [ref('main', { current: true })],
      remotes: [ref('origin/main', { remote: 'origin' }), ref('origin/a/b', { remote: 'origin' })],
      favorites: ['main'],
    });
    const remote = buildPanel(state([r]), ui({ tab: 'remote' }));
    // Folders first, as ever: a/ shut, then origin/main.
    expect(remote.branchRows.flatMap((row) => (row.kind === 'folder' || row.kind === 'branch' ? [row.id] : []))).toEqual([
      'dir:remote:origin:a/',
      'br:remote:remote:origin/main',
    ]);
  });

  it('takes the newest use across repositories, and counts a branch checked out in any as in use now', () => {
    const a = repo('/a', { head: 'main', locals: [ref('main', { current: true }), ref('x', { used: NOW - 900 })] });
    const b = repo('/b', {
      head: 'y',
      locals: [ref('main', { used: NOW - 50 }), ref('x', { used: NOW - 100 }), ref('y', { current: true })],
    });
    const entries = buildEntries([a, b], 'local');
    expect(entries.find((e) => e.name === 'x')?.used).toBe(NOW - 100);
    expect(names(buildPanel(state([a, b]), ui()).branchRows)).toEqual(['main', 'y', 'x']);
  });

  it('folds Local into folders by Name alone, as Group by Folder says', () => {
    const byName = buildPanel(state([web], { localSortOrder: 'name' }), ui());
    expect(byName.rows.some((r) => r.kind === 'folder')).toBe(true);
    const byCommit = buildPanel(state([web], { localSortOrder: 'lastCommit' }), ui());
    expect(byCommit.rows.some((r) => r.kind === 'folder')).toBe(false);
    expect(byCommit.rows.every((r) => r.kind !== 'branch' || r.byUse === false)).toBe(true);
  });

  it('lists Remote by Last Commit as one list under each remote', () => {
    const r = repo('/r', {
      head: 'main',
      locals: [ref('main', { current: true })],
      remotes: [
        ref('origin/a/old', { remote: 'origin', date: NOW - 9000 }),
        ref('origin/z/new', { remote: 'origin', date: NOW - 10 }),
        ref('upstream/main', { remote: 'upstream', date: NOW - 50 }),
      ],
    });
    const byName = buildPanel(state([r]), ui({ tab: 'remote' }));
    expect(byName.rows.some((row) => row.kind === 'folder')).toBe(true);
    const byCommit = buildPanel(state([r], { remoteSortOrder: 'lastCommit' }), ui({ tab: 'remote' }));
    expect(byCommit.rows.some((row) => row.kind === 'folder')).toBe(false);
    expect(names(byCommit.rows)).toEqual(['origin/z/new', 'origin/a/old', 'upstream/main']);
    const z = byCommit.rows.find((row) => row.kind === 'branch' && row.entry.name === 'origin/z/new');
    expect(z?.kind === 'branch' && [z.prefix, z.label, z.depth]).toEqual(['z/', 'new', 1]);
  });

  it('lists Tags newest first, or by Version: the highest first, a pre-release under its release', () => {
    const t = repo('/t', {
      head: 'main',
      locals: [ref('main', { current: true })],
      tags: [
        ref('v1.9', { date: NOW - 400 }),
        ref('v1.10', { date: NOW - 300 }),
        ref('v2.0.0-rc.1', { date: NOW - 200 }),
        ref('v2.0.0', { date: NOW - 100 }),
        // A hotfix of the old line, tagged after the new release.
        ref('v1.10.1', { date: NOW - 50 }),
      ],
    });
    expect(names(buildPanel(state([t]), ui({ tab: 'tags' })).rows)).toEqual([
      'v1.10.1',
      'v2.0.0',
      'v2.0.0-rc.1',
      'v1.10',
      'v1.9',
    ]);
    expect(names(buildPanel(state([t], { tagSortOrder: 'version' }), ui({ tab: 'tags' })).rows)).toEqual([
      'v2.0.0',
      'v2.0.0-rc.1',
      'v1.10.1',
      'v1.10',
      'v1.9',
    ]);
  });

  it('keeps each kind in its tab’s order while searching', () => {
    const d = dated([
      ['main', 1, 0, { current: true }],
      ['fix-a', 5, 100],
      ['fix-b', 500, 10],
    ]);
    const found = buildPanel(state([d]), ui({ query: 'fix' }));
    expect(names(found.rows)).toEqual(['fix-b', 'fix-a']);
    const byName = buildPanel(state([d], { localSortOrder: 'name' }), ui({ query: 'fix' }));
    expect(names(byName.rows)).toEqual(['fix-a', 'fix-b']);
  });

  it('read each tab’s setting, its choices and its words', () => {
    const s = state([web], { remoteSortOrder: 'lastCommit' });
    expect(SORT_KEY).toEqual({ local: 'localSortOrder', remote: 'remoteSortOrder', tags: 'tagSortOrder' });
    expect(sortOf(s, 'local')).toBe('recentlyUsed');
    expect(sortOf(s, 'remote')).toBe('lastCommit');
    expect(SORT_CHOICES.local.map((c) => c.label)).toEqual(['Recently Used', 'Name', 'Last Commit']);
    expect(SORT_CHOICES.remote.map((c) => c.label)).toEqual(['Name', 'Last Commit']);
    expect(SORT_CHOICES.tags.map((c) => c.label)).toEqual(['Newest First', 'Version']);
    // The settings' own values, defaults first.
    expect(SORT_CHOICES.local.map((c) => c.order)).toEqual([...LOCAL_SORT_ORDERS]);
    expect(SORT_CHOICES.remote.map((c) => c.order)).toEqual([...REMOTE_SORT_ORDERS]);
    expect(SORT_CHOICES.tags.map((c) => c.order)).toEqual([...TAG_SORT_ORDERS]);
    expect(sortHeading('local')).toBe('Sort Local By');
    expect(sortHeading('tags')).toBe('Sort Tags By');
    expect(sortTitle(s, 'local')).toBe('Sort Local By… (Recently Used)');
    expect(sortTitle(s, 'remote')).toBe('Sort Remote By… (Last Commit)');
    expect(listOrder(s, 'local')).toMatchObject({ byName: false, byUse: true });
    expect(listOrder(s, 'remote')).toMatchObject({ byName: false, byUse: false });
    expect(listOrder(state([web], { localSortOrder: 'name' }), 'local')).toMatchObject({ byName: true, byUse: false });
  });
});

describe('compareVersions', () => {
  const sorted = (names: string[]) => [...names].sort(compareVersions);

  it('compares numbers as numbers', () => {
    expect(sorted(['v1.10', 'v1.9', 'v1.2', 'v10.0'])).toEqual(['v1.2', 'v1.9', 'v1.10', 'v10.0']);
  });

  it('puts a pre-release under its release, and above the release before', () => {
    expect(sorted(['v2.0.0', 'v2.0.0-rc.1', 'v1.9.9', 'v2.0.0-beta.2', 'v2.0.0-alpha'])).toEqual([
      'v1.9.9',
      'v2.0.0-alpha',
      'v2.0.0-beta.2',
      'v2.0.0-rc.1',
      'v2.0.0',
    ]);
    expect(compareVersions('v1.0.1', 'v1.0-rc.1')).toBeGreaterThan(0);
  });

  it('puts a longer release above the one it starts with', () => {
    expect(compareVersions('v1.0.1', 'v1.0')).toBeGreaterThan(0);
    // `-1` is a release number (a packaging revision), not a pre-release.
    expect(compareVersions('v1.0-1', 'v1.0')).toBeGreaterThan(0);
  });

  it('reads dates in names, and ignores case', () => {
    expect(sorted(['release-2024-12-01', 'release-2024-05-01'])).toEqual(['release-2024-05-01', 'release-2024-12-01']);
    expect(compareVersions('V1.2', 'v1.10')).toBeLessThan(0);
    expect(compareVersions('v1.0', 'v1.0')).toBe(0);
  });
});

describe('a row’s date (POST-P14do)', () => {
  const local = (extra: Partial<BranchPanelRefDto>) =>
    buildEntries([repo('/x', { locals: [ref('b', { date: NOW - 14 * 86400, ...extra })] })], 'local')[0]!;

  it('is when it was last used while the list is by Recently Used, and says both dates on hover', () => {
    expect(rowAge(local({ used: NOW - 3 * 3600 }), true, NOW)).toEqual({
      text: '3h',
      title: 'Last used 3 hours ago\nLast commit 2 weeks ago',
    });
    expect(rowAge(local({ current: true }), true, NOW)).toEqual({
      text: 'now',
      title: 'Checked out now\nLast commit 2 weeks ago',
    });
    // Never used, as far as the reflog says: no date to show, and the hover says why.
    expect(rowAge(local({}), true, NOW)).toEqual({ text: '', title: 'Not checked out lately\nLast commit 2 weeks ago' });
  });

  it('is its last commit’s in the other orders, as before, the hover saying both', () => {
    expect(rowAge(local({ used: NOW - 3 * 3600 }), false, NOW)).toEqual({
      text: '2w',
      title: 'Last used 3 hours ago\nLast commit 2 weeks ago',
    });
  });

  it('is a remote branch’s or a tag’s last commit, which have no use of their own', () => {
    const remote = buildEntries(
      [repo('/x', { remotes: [ref('origin/b', { remote: 'origin', date: NOW - 7200 })] })],
      'remote',
    )[0]!;
    expect(rowAge(remote, false, NOW)).toEqual({ text: '2h', title: '2 hours ago' });
  });
});

describe('buildPanel: one repository', () => {
  const model = buildPanel(state([web]), ui());
  /** A tab by Name, the order folders belong to. */
  const onTab = (tab: BranchTab, extra: Partial<PanelUiState> = {}) =>
    buildPanel(state([web], { localSortOrder: 'name' }), ui({ tab, ...extra }));
  const names = (rows: readonly PanelRow[]) => rows.flatMap((r) => (r.kind === 'branch' ? [r.entry.name] : []));

  // POST-P14dy: no row of its own above the tabs; Local's ✓ row is the branch checked out.
  it('starts with the tabs, the branch checked out first in Local', () => {
    expect(model.multi).toBe(false);
    expect(model.markers).toBe(false);
    expect(model.rows[0]).toMatchObject({ kind: 'tabs', id: TABS_ID, height: TABS });
    const first = model.rows[1]!;
    expect(first.kind === 'branch' && [first.entry.name, first.entry.currentIn]).toEqual(['feature/login', ['/web']]);
    expect(model.rows.some((r) => r.kind === 'head')).toBe(false);
    // Local, Remote and Tags are tabs, never headings stacked one under another.
    expect(model.rows.some((r) => r.kind === 'section')).toBe(false);
  });

  it('is one list: with one repository there is nothing above the tabs', () => {
    expect(kinds(model.repoRows)).toEqual([]);
    expect(model.branchRows[0]).toMatchObject({ kind: 'tabs', id: TABS_ID });
    expect(model.rows).toEqual([...model.repoRows, ...model.branchRows]);
  });

  it('counts each kind on its tab: Local, Remote and Tags, no Recent', () => {
    const tabs = model.rows[0]!;
    expect(tabs.kind === 'tabs' && tabs.tabs.map((t) => [t.id, t.label, t.count])).toEqual([
      ['local', 'Local', 4],
      ['remote', 'Remote', 3],
      ['tags', 'Tags', 2],
    ]);
  });

  it('opens on Local, the current branch in its list too', () => {
    expect(model.tab).toBe('local');
    expect(model.rows[0]?.kind === 'tabs' && model.rows[0].active).toBe('local');
    expect(model.rows.some((r) => r.kind === 'branch' && r.entry.name === 'feature/login')).toBe(true);
  });

  it('says so when a tab has nothing in it', () => {
    const bare = repo('/bare', { head: 'main', locals: [ref('main', { current: true })] });
    expect(buildPanel(state([bare]), ui({ tab: 'remote' })).rows.at(-1)).toMatchObject({
      kind: 'hint',
      text: 'No remote branches.',
    });
    expect(buildPanel(state([bare]), ui({ tab: 'tags' })).rows.at(-1)).toMatchObject({ kind: 'hint', text: 'No tags.' });
    const unborn = repo('/new', { unborn: true });
    expect(buildPanel(state([unborn]), ui({ tab: 'local' })).rows.at(-1)).toMatchObject({
      kind: 'hint',
      text: 'No branches yet: the first commit creates one.',
    });
  });

  it('folds Local by Name into folders, under the current branch and the starred ones (POST-P14dr)', () => {
    const local = onTab('local');
    // feature/login, checked out, left feature/ for the top: feature/ had nothing else.
    expect(local.rows.some((r) => r.kind === 'folder' && r.label === 'feature')).toBe(false);
    const bugfix = local.rows.find((r) => r.kind === 'folder' && r.label === 'bugfix');
    expect(bugfix?.kind === 'folder' && bugfix.open).toBe(false);
    const login = local.rows.find((r) => r.kind === 'branch' && r.section === 'local' && r.entry.name === 'feature/login');
    expect(login?.kind === 'branch' && [login.prefix, login.label, login.depth]).toEqual(['feature/', 'login', 0]);
    // The current branch, the starred one, then the folders (bugfix/ shut), then by name.
    expect(names(local.rows)).toEqual(['feature/login', 'develop', 'main']);
    expect(local.branchRows.flatMap((r) => (r.kind === 'branch' || r.kind === 'folder' ? [r.id] : []))).toEqual([
      'br:local:local:feature/login',
      'br:local:local:develop',
      'dir:local:bugfix/',
      'br:local:local:main',
    ]);
  });

  it('lists every name flat when folders are off', () => {
    const flat = buildPanel(state([web], { groupByFolder: false, localSortOrder: 'name' }), ui({ tab: 'local' }));
    expect(flat.rows.some((r) => r.kind === 'folder')).toBe(false);
    const bugfix = flat.rows.find((r) => r.kind === 'branch' && r.section === 'local' && r.entry.name === 'bugfix/header');
    expect(bugfix?.kind === 'branch' && [bugfix.prefix, bugfix.label]).toEqual(['bugfix/', 'header']);
  });

  it('groups Remote by remote, each open until shut', () => {
    const remote = onTab('remote');
    expect(remote.rows.filter((r) => r.kind === 'remote').map((r) => (r.kind === 'remote' ? r.remote : ''))).toEqual([
      'origin',
      'upstream',
    ]);
    // feature/ under origin holds no checked-out branch, so it starts shut.
    expect(remote.rows.find((r) => r.id === 'dir:remote:origin:feature/')).toMatchObject({ kind: 'folder', open: false });
    expect(names(remote.rows)).toEqual(['origin/main', 'upstream/main']);
    const shut = onTab('remote', { toggled: new Set(['rem:origin']) });
    expect(names(shut.rows)).toEqual(['upstream/main']);
  });

  it('lists Tags newest first', () => {
    expect(names(onTab('tags').rows)).toEqual(['v1.1', 'v1.0']);
  });

  it('a toggle flips what a node does by default: a folder opens, a remote shuts', () => {
    const toggled = onTab('local', { toggled: new Set(['dir:local:bugfix/']) });
    const bugfix = toggled.rows.find((r) => r.id === 'dir:local:bugfix/');
    expect(bugfix?.kind === 'folder' && bugfix.open).toBe(true);
    expect(names(toggled.rows)).toEqual(['feature/login', 'develop', 'bugfix/header', 'main']);
    const remote = onTab('remote', { toggled: new Set(['rem:origin']) });
    expect(remote.rows.find((r) => r.id === 'rem:origin')).toMatchObject({ kind: 'remote', open: false });
  });

  it('opens a card under the row it belongs to, and sizes it', () => {
    const id = 'br:local:local:main';
    const withCard = onTab('local', { openCard: id });
    const row = withCard.rows.find((r) => r.id === id);
    expect(row?.kind === 'branch' && row.card).toBe(true);
    expect(row?.height).toBe(ROW + CARD_PAD + 3 * CARD_LINE + CARD_BUTTONS);
  });
});

describe('the tabs over the branch list', () => {
  it('show the tab picked; with none, Local', () => {
    expect(shownTab('remote', true)).toBe('remote');
    expect(shownTab(undefined, true)).toBe('local');
    // A panel left on Recent before POST-P14do opens on Local, whose Recently Used took its place.
    expect(shownTab('recent', true)).toBe('local');
    expect(TAB_ORDER).toEqual(['local', 'remote', 'tags']);
  });

  it('leave Tags out while tags are hidden, and show Local in its place', () => {
    expect(shownTab('tags', false)).toBe('local');
    const hidden = buildPanel(state([web], { showTags: false }), ui({ tab: 'tags' }));
    const tabs = hidden.rows.find((r) => r.kind === 'tabs');
    expect(tabs?.kind === 'tabs' && tabs.tabs.map((t) => t.id)).toEqual(['local', 'remote']);
    expect(hidden.tab).toBe('local');
    expect(hidden.rows.some((r) => r.kind === 'branch' && r.entry.kind === 'tag')).toBe(false);
  });

  it('count what each holds in their hover, one or many', () => {
    expect(tabTitle({ id: 'local', label: 'Local', count: 18 })).toBe('18 local branches');
    expect(tabTitle({ id: 'remote', label: 'Remote', count: 1 })).toBe('1 remote branch');
    expect(tabTitle({ id: 'tags', label: 'Tags', count: 1 })).toBe('1 tag');
    expect(tabTitle({ id: 'tags', label: 'Tags', count: 6 })).toBe('6 tags');
  });

  it('tell a screen reader which tab is shown, where it sits, and how to move', () => {
    const local = buildPanel(state([web]), ui({ tab: 'local' }));
    const tabs = local.rows.find((r) => r.kind === 'tabs');
    expect(tabs?.kind === 'tabs' && tabsLabel(tabs)).toBe('Local tab, 1 of 3. Left and Right switch.');
  });

  it('head the branches’ own list when there are several repositories, under theirs', () => {
    const multi = buildPanel(state([api, web]), ui());
    expect(kinds(multi.repoRows)).toEqual(['repo', 'repo']);
    expect(multi.branchRows[0]).toMatchObject({ kind: 'tabs', id: TABS_ID });
    expect(multi.rows).toEqual([...multi.repoRows, ...multi.branchRows]);
  });

  it('step aside while the filter searches every kind, whatever tab is picked', () => {
    const searching = buildPanel(state([web]), ui({ query: 'log', tab: 'tags' }));
    expect(searching.rows.some((r) => r.kind === 'tabs')).toBe(false);
    expect(searching.tab).toBe('tags');
    const hits = searching.rows.flatMap((r) => (r.kind === 'branch' ? [r.entry.name] : []));
    expect(hits).toEqual(['feature/login', 'origin/feature/login']);
  });
});

describe('Collapse All', () => {
  /** Folders are Name's. */
  const byName = state([web], { localSortOrder: 'name' });

  it('shuts every folder and remote in view, opened by hand or by default', () => {
    // bugfix/ opened by hand. (POST-P14dr: no folder opens by itself any more.)
    const toggled = new Set(['dir:local:bugfix/']);
    const local = buildPanel(byName, ui({ tab: 'local', toggled }));
    const after = buildPanel(byName, ui({ tab: 'local', toggled: collapsedAll(local.rows, toggled) }));
    const folders = after.rows.flatMap((r) => (r.kind === 'folder' ? [[r.label, r.open]] : []));
    expect(folders).toEqual([['bugfix', false]]);
    // The remotes are open by default: shutting them takes a toggle each.
    const remote = buildPanel(byName, ui({ tab: 'remote' }));
    const shut = collapsedAll(remote.rows, new Set());
    expect([...shut].sort()).toEqual(['rem:origin', 'rem:upstream']);
    const remotes = buildPanel(byName, ui({ tab: 'remote', toggled: shut })).rows.flatMap((r) =>
      r.kind === 'remote' ? [r.open] : [],
    );
    expect(remotes).toEqual([false, false]);
  });

  it('leaves alone what is out of view, in another tab', () => {
    const remote = buildPanel(byName, ui({ tab: 'remote' }));
    const toggled = collapsedAll(remote.rows, new Set(['dir:local:bugfix/']));
    expect([...toggled].sort()).toEqual(['dir:local:bugfix/', 'rem:origin', 'rem:upstream']);
  });
});

describe('buildPanel: several repositories', () => {
  const model = buildPanel(state([api, web]), ui());

  it('lists the repositories in a list of their own, with a banner under one in the middle of something', () => {
    const busy = repo('/busy', { operation: { kind: 'rebase', conflicts: 1 } });
    const withOp = buildPanel(state([api, busy, web]), ui());
    expect(kinds(withOp.repoRows)).toEqual(['repo', 'repo', 'operation', 'repo']);
    expect(model.multi).toBe(true);
    expect(model.markers).toBe(true);
  });

  it('heads them with the REPOSITORIES pane, not a row: no heading in either list', () => {
    expect(model.rows.some((r) => r.kind === 'section')).toBe(false);
  });

  it('keeps every repository’s row while the pane is folded: the pane hides them, the model does not', () => {
    const folded = buildPanel(state([api, web]), ui({ toggled: new Set(['sec:repos', 'sec:branches']) }));
    expect(kinds(folded.repoRows)).toEqual(['repo', 'repo']);
    expect(folded.branchRows[0]).toMatchObject({ kind: 'tabs' });
  });

  it('searches the branches alone: the repositories stay as they are', () => {
    const searching = buildPanel(state([api, web]), ui({ query: 'main' }));
    expect(ids(searching.repoRows)).toEqual(ids(model.repoRows));
    expect(searching.branchRows[0]).toMatchObject({ kind: 'section', section: 'local' });
  });

  it('draws a name once, however many repositories have it', () => {
    const local = buildPanel(state([api, web]), ui({ tab: 'local' }));
    const mains = local.rows.filter((r) => r.kind === 'branch' && r.section === 'local' && r.entry.name === 'main');
    expect(mains).toHaveLength(1);
    // Recently Used across them: what is checked out somewhere (main, last used in
    // web too, before feature/login), then starred, then the rest (POST-P14dr).
    expect(model.rows.flatMap((r) => (r.kind === 'branch' ? [r.entry.name] : []))).toEqual([
      'main',
      'feature/login',
      'develop',
      'bugfix/header',
    ]);
  });

  it('narrows to the scope, and drops the markers when one repository is left', () => {
    const narrowed = buildPanel(state([api, web]), ui({ scope: ['/api'], tab: 'local' }));
    expect(narrowed.scopeRepos.map((r) => r.root)).toEqual(['/api']);
    expect(narrowed.markers).toBe(false);
    const repos = narrowed.rows.filter((r) => r.kind === 'repo');
    expect(repos.map((r) => (r.kind === 'repo' ? [r.repo.root, r.inScope, r.narrowed, r.only] : []))).toEqual([
      ['/api', true, true, true],
      ['/web', false, true, false],
    ]);
    expect(narrowed.rows.some((r) => r.kind === 'branch' && r.entry.name === 'bugfix/header')).toBe(false);
  });

  it('says which repository the panel shows alone, and what a click on each row does (POST-P14bw)', () => {
    const shared = repo('/shared', { head: 'main', locals: [ref('main', { current: true })] });
    const three = [api, shared, web];
    const repoRowsOf = (scope: readonly string[]) =>
      buildPanel(state(three), ui({ scope })).repoRows.flatMap((r) => (r.kind === 'repo' ? [r] : []));
    const facts = (scope: readonly string[]) =>
      repoRowsOf(scope).map((r) => [r.repo.root, r.inScope, r.narrowed, r.only, repoHint(r)]);

    // Every repository shown: none alone, and a click (or Ctrl+click) shows only that one.
    expect(facts([])).toEqual([
      ['/api', true, false, false, 'Click to show only its branches'],
      ['/shared', true, false, false, 'Click to show only its branches'],
      ['/web', true, false, false, 'Click to show only its branches'],
    ]);
    // Shown alone: a second click shows every repository again.
    expect(facts(['/web'])).toEqual([
      ['/api', false, true, false, 'Click to show only its branches · Ctrl+click to add it'],
      ['/shared', false, true, false, 'Click to show only its branches · Ctrl+click to add it'],
      ['/web', true, true, true, 'Click to show every repository again'],
    ]);
    // Two picked: neither alone, so a click on one shows it alone; Ctrl+click leaves it out.
    expect(facts(['/web', '/api'])).toEqual([
      ['/api', true, true, false, 'Click to show only its branches · Ctrl+click to leave it out'],
      ['/shared', false, true, false, 'Click to show only its branches · Ctrl+click to add it'],
      ['/web', true, true, false, 'Click to show only its branches · Ctrl+click to leave it out'],
    ]);
  });

  it("the ⋯ menu's Update, Commit and Push follow what is in view (POST-P14bx, POST-P14by)", () => {
    const shared = repo('/shared', { head: 'main', locals: [ref('main', { current: true })] });
    const three = [api, shared, web];
    const scoped = (scope: readonly string[]) => buildPanel(state(three), ui({ scope })).scopeRepos;

    // Every repository in view: the project's, as Ctrl+T, Ctrl+K and Ctrl+Shift+K are.
    expect(viewActions(three, scoped([]))).toEqual({
      roots: [],
      project: true,
      update: 'Update Project…',
      updateWithoutFetch: 'Update Project Without Fetching…',
      commit: 'Commit…',
      push: 'Push…',
    });
    // One picked: that one, and the words say so (it was the project's words).
    // Its Push goes straight away, so no `…` (POST-P14dj).
    expect(viewActions(three, scoped(['/web']))).toEqual({
      roots: ['/web'],
      project: false,
      update: 'Update Repository…',
      updateWithoutFetch: 'Update Repository Without Fetching…',
      commit: 'Commit Repository…',
      push: 'Push Repository',
    });
    // With `geet.push.dialog` `always`, one repository's push opens the dialog too.
    expect(viewActions(three, scoped(['/web']), true).push).toBe('Push Repository…');
    expect(viewActions(three, scoped([]), true).push).toBe('Push…');
    // Two of three: those two, in the panel's order (they were every repository).
    expect(viewActions(three, scoped(['/web', '/api']))).toEqual({
      roots: ['/api', '/web'],
      project: false,
      update: 'Update 2 Repositories…',
      updateWithoutFetch: 'Update 2 Repositories Without Fetching…',
      commit: 'Commit 2 Repositories…',
      push: 'Push 2 Repositories…',
    });
    // The workspace's only repository is the project.
    expect(viewActions([web], [web])).toMatchObject({ roots: [], project: true, commit: 'Commit…', push: 'Push…' });
  });

  it('the actions on every repository in view are the Repositories panel’s whenever it is there (POST-P14cq)', () => {
    // Fetch, and the ⋯'s Update, Commit and Push: with several repositories, the
    // Repositories panel's, where the pick they act on is made…
    expect(repositoryActionsPanel(2)).toBe('repositories');
    expect(repositoryActionsPanel(20)).toBe('repositories');
    // …and with one, which has no Repositories panel (`geet.multiRepo`), or none
    // yet, the Branches panel's: exactly one panel has them, never both or neither.
    expect(repositoryActionsPanel(1)).toBe('branches');
    expect(repositoryActionsPanel(0)).toBe('branches');
    // The same line the model draws between one repository and several.
    expect(repositoryActionsPanel(state([api, web]).repos.length)).toBe('repositories');
    expect(buildPanel(state([api, web]), ui()).multi).toBe(true);
    expect(repositoryActionsPanel(state([web]).repos.length)).toBe('branches');
    expect(buildPanel(state([web]), ui()).multi).toBe(false);
  });

  it('a scope naming no open repository means every repository', () => {
    expect(scopeReposOf([api, web], ['/gone']).map((r) => r.root)).toEqual(['/api', '/web']);
  });

  it('a right-click on a repository picks it, unless it is one of those picked (POST-P14ei)', () => {
    // One of those picked: the very same pick, so nothing is sent to the host.
    const two = ['/api', '/web'];
    expect(pickForRowMenu(two, '/web')).toBe(two);
    const alone = ['/web'];
    expect(pickForRowMenu(alone, '/web')).toBe(alone);
    // Not picked: it alone, the others let go.
    expect(pickForRowMenu(['/api'], '/web')).toEqual(['/web']);
    expect(pickForRowMenu(two, '/docs')).toEqual(['/docs']);
    // Every repository shown is no pick: the row right-clicked is picked.
    expect(pickForRowMenu([], '/web')).toEqual(['/web']);
    // A pick of repositories closed since holds no open row: the same.
    expect(pickForRowMenu(['/gone'], '/web')).toEqual(['/web']);
  });

  it('sizes a card by what its repositories say', () => {
    const main = buildEntries([api, web], 'local').find((e) => e.name === 'main')!;
    // api has main checked out and one to push; web is four behind: two lines.
    const lines = cardLines(main, { markers: true, scopeRepos: [api, web] });
    expect(lines.map((l) => l.kind)).toEqual(['commit', 'group', 'group']);
    expect(cardHeight(lines)).toBe(CARD_PAD + 3 * CARD_LINE + CARD_BUTTONS);
  });
});

describe("buildPanel: the Repositories panel's filter (POST-P14cp)", () => {
  const busy = repo('/busy', { head: 'main', operation: { kind: 'rebase', conflicts: 1 } });
  const webApp = repo('/web-app', { head: 'main' });
  const four = [api, busy, web, webApp];
  const repoRowsOf = (repoQuery: string, extra: Partial<PanelUiState> = {}) =>
    buildPanel(state(four), ui({ repoQuery, ...extra })).repoRows;
  const marks = (rows: readonly PanelRow[]) => rows.map((r) => (r.kind === 'repo' ? r.highlights : undefined));

  it('lists only the repositories whose names hold every word, the matched letters marked', () => {
    const rows = repoRowsOf('web');
    expect(ids(rows)).toEqual(['repo:/web', 'repo:/web-app']);
    expect(marks(rows)).toEqual([[[0, 3]], [[0, 3]]]);
    // Each word anywhere in the name, in any order and either case.
    const both = repoRowsOf('APP web');
    expect(ids(both)).toEqual(['repo:/web-app']);
    expect(marks(both)).toEqual([[[0, 3], [4, 7]]]);
  });

  it('lists every repository, nothing marked, while the filter is empty or blank', () => {
    expect(kinds(repoRowsOf(''))).toEqual(['repo', 'repo', 'operation', 'repo', 'repo']);
    expect(ids(repoRowsOf('   '))).toEqual(ids(repoRowsOf('')));
    expect(marks(repoRowsOf('')).filter((m) => m !== undefined && m.length > 0)).toEqual([]);
  });

  it('keeps a banner with its repository: shown with it, hidden with it', () => {
    expect(ids(repoRowsOf('bus'))).toEqual(['repo:/busy', 'op:/busy']);
    expect(ids(repoRowsOf('api'))).toEqual(['repo:/api']);
  });

  it('matches the name the panel shows, not the folder the repository is in', () => {
    const lib = repo('/work/lib', { label: 'lib' });
    expect(kinds(buildPanel(state([api, lib]), ui({ repoQuery: 'work' })).repoRows)).toEqual(['hint']);
    expect(ids(buildPanel(state([api, lib]), ui({ repoQuery: 'LI' })).repoRows)).toEqual(['repo:/work/lib']);
  });

  it('says so when no name matches, and offers nothing to create', () => {
    expect(repoRowsOf(' nope ')).toEqual([
      { kind: 'hint', id: 'hint:repos', text: 'No repository matches “nope”.', height: HINT },
    ]);
  });

  it('picks nothing and hides no branch: the pick, and so the branches, stay as they were', () => {
    const picked = { scope: ['/api'], tab: 'local' as const };
    const plain = buildPanel(state(four), ui(picked));
    const filtered = buildPanel(state(four), ui({ ...picked, repoQuery: 'web' }));
    // api, the one picked, is out of the list and still the one in view.
    expect(ids(filtered.repoRows)).toEqual(['repo:/web', 'repo:/web-app']);
    expect(filtered.scopeRepos.map((r) => r.root)).toEqual(['/api']);
    expect(filtered.branchRows).toEqual(plain.branchRows);
    // A row it lists still says whether it is picked.
    expect(filtered.repoRows.map((r) => (r.kind === 'repo' ? [r.inScope, r.narrowed] : []))).toEqual([
      [false, true],
      [false, true],
    ]);
  });

  it('has no row for one repository for the filter to hide (POST-P14dy)', () => {
    expect(kinds(buildPanel(state([web]), ui({ repoQuery: 'zzz' })).repoRows)).toEqual([]);
  });
});

describe('buildPanel: searching', () => {
  it('lists the matches flat, by whole name, each kind under its heading', () => {
    const model = buildPanel(state([web]), ui({ query: 'log' }));
    expect(ids(model.rows)).toEqual([
      'sec:local',
      'br:local:local:feature/login',
      'sec:remote',
      'br:remote:remote:origin/feature/login',
    ]);
    const hit = model.rows[1]!;
    expect(hit.kind === 'branch' && [hit.prefix, hit.label, hit.highlights]).toEqual([
      'feature/',
      'login',
      [[8, 11]],
    ]);
    expect(model.matches).toBe(2);
  });

  it('every word has to match', () => {
    const model = buildPanel(state([web]), ui({ query: 'origin main' }));
    const names = model.rows.flatMap((r) => (r.kind === 'branch' ? [r.entry.name] : []));
    expect(names).toEqual(['origin/main']);
  });

  it('offers to create what it cannot find', () => {
    const model = buildPanel(state([web]), ui({ query: 'feature/new' }));
    const hint = model.rows[model.rows.length - 1]!;
    expect(hint.kind === 'hint' && hint.create).toBe('feature/new');
    const bad = buildPanel(state([web]), ui({ query: 'no such thing' }));
    const last = bad.rows[bad.rows.length - 1]!;
    expect(last.kind === 'hint' && last.create).toBeUndefined();
  });
});

describe('where a branch is, on its row (POST-P14bt)', () => {
  const shared = repo('/shared', {
    head: 'main',
    locals: [ref('main', { current: true }), ref('refactor/types')],
  });
  /** The three as the panel orders them: by label. */
  const three = [api, shared, web];
  const entryIn = (repos: readonly BranchPanelRepoDto[], name: string, kind: 'local' | 'remote' = 'local'): BranchEntry =>
    buildEntries(repos, kind).find((e) => e.name === name)!;
  /** Twenty repositories, `/r1` to `/r20`, each with main; `develop` in the first `n`. */
  const twenty = (n: number): BranchPanelRepoDto[] =>
    Array.from({ length: 20 }, (_, i) =>
      repo(`/r${i + 1}`, {
        locals: [ref('main', { current: i === 0 }), ...(i < n ? [ref('develop')] : [])],
      }),
    );
  const whereRows = (rows: readonly PanelRow[]) =>
    rows.flatMap((r) => (r.kind === 'branch' ? [[r.entry.name, r.where?.text]] : []));

  it('says nothing while one repository is in view: the scope or the workspace names it', () => {
    expect(whereOf(entryIn([web], 'develop'), [web])).toBeUndefined();
  });

  it('names up to three repositories, in the panel’s order, and says which lack it when few', () => {
    const develop = whereOf(entryIn(three, 'develop'), three)!;
    expect(develop).toEqual({
      text: 'in api, web',
      short: 'in 2',
      title: 'In api and web\nNot in shared',
      spoken: 'in api and web',
    });
    const types = whereOf(entryIn(three, 'refactor/types'), three)!;
    expect([types.text, types.short, types.title, types.spoken]).toEqual([
      'in shared',
      'in shared',
      'In shared\nNot in api and web',
      'in shared',
    ]);
  });

  it('says every one in view rather than leave the row blank: both of two, all of more', () => {
    const both = whereOf(entryIn([api, web], 'main'), [api, web])!;
    expect([both.text, both.short, both.title, both.spoken]).toEqual([
      'in both',
      'in both',
      'In both repositories: api and web\nChecked out in api',
      'in both repositories',
    ]);
    const all = whereOf(entryIn(three, 'main'), three)!;
    expect([all.text, all.title, all.spoken]).toEqual([
      'in all 3',
      'In all 3 repositories: api, shared and web\nChecked out in api and shared',
      'in all 3 repositories',
    ]);
  });

  it('counts past three, naming them all in the hover, and the few without it', () => {
    const many = twenty(13);
    const thirteen = whereOf(entryIn(many, 'develop'), many)!;
    expect([thirteen.text, thirteen.short, thirteen.spoken]).toEqual([
      'in 13 of 20',
      'in 13',
      'in 13 of 20 repositories',
    ]);
    expect(thirteen.title).toBe(
      `In 13 of 20 repositories: ${Array.from({ length: 13 }, (_, i) => `r${i + 1}`).join(', ')}`,
    );
    // Seven without it are too many to list; three are the news.
    const nearly = twenty(17);
    expect(whereOf(entryIn(nearly, 'develop'), nearly)!.title.split('\n')).toEqual([
      `In 17 of 20 repositories: ${Array.from({ length: 17 }, (_, i) => `r${i + 1}`).join(', ')}`,
      'Not in r18, r19 and r20',
    ]);
  });

  it('every one of twenty is "in all 20", and its hover does not list twenty names', () => {
    const many = twenty(20);
    const all = whereOf(entryIn(many, 'develop'), many)!;
    expect([all.text, all.short, all.title, all.spoken]).toEqual([
      'in all 20',
      'in all 20',
      'In all 20 repositories',
      'in all 20 repositories',
    ]);
  });

  it('says where it is checked out only where the row’s check cannot: some of them, not all', () => {
    const many = twenty(20);
    // main is checked out in r1 alone.
    expect(whereOf(entryIn(many, 'main'), many)!.title).toBe('In all 20 repositories\nChecked out in r1');
    // feature/login is checked out in web, the one repository that has it.
    expect(whereOf(entryIn(three, 'feature/login'), three)!.title).toBe('In web\nNot in api and shared');
  });

  it('a narrow sidebar keeps the words while they are short, and counts past that', () => {
    const many = twenty(13);
    const short = (repos: readonly BranchPanelRepoDto[], name: string) => whereOf(entryIn(repos, name), repos)!.short;
    expect(short(three, 'refactor/types')).toBe('in shared');
    expect(short([api, web], 'main')).toBe('in both');
    expect(short(three, 'develop')).toBe('in 2');
    expect(short(many, 'develop')).toBe('in 13');
    expect(short(twenty(20), 'develop')).toBe('in all 20');
    expect('in shared'.length).toBeLessThanOrEqual(SHORT_WHERE);
  });

  it('is on every branch row while several repositories are in view: the tabs and a search alike', () => {
    // Every folder open by hand: bugfix/ and refactor/. Above them, the branches
    // checked out (feature/login in web, main in api and shared), then the starred one.
    const local = buildPanel(
      state(three, { localSortOrder: 'name' }),
      ui({ tab: 'local', toggled: new Set(['dir:local:bugfix/', 'dir:local:refactor/']) }),
    );
    expect(whereRows(local.branchRows)).toEqual([
      ['feature/login', 'in web'],
      ['main', 'in all 3'],
      ['develop', 'in api, web'],
      ['bugfix/header', 'in web'],
      ['refactor/types', 'in shared'],
    ]);
    const found = buildPanel(state(three), ui({ query: 'main' }));
    expect(whereRows(found.branchRows)).toEqual([
      ['main', 'in all 3'],
      ['origin/main', 'in api, web'],
      ['upstream/main', 'in web'],
    ]);
    // Recently Used too, whose rows are the same rows.
    expect(whereRows(buildPanel(state(three), ui()).branchRows)).toEqual([
      ['main', 'in all 3'],
      ['feature/login', 'in web'],
      ['develop', 'in api, web'],
      ['bugfix/header', 'in web'],
      ['refactor/types', 'in shared'],
    ]);
  });

  it('speaks of the repositories in view: none narrowed to one, both narrowed to two', () => {
    const one = buildPanel(state(three), ui({ scope: ['/web'], query: 'e' }));
    expect(one.branchRows.some((r) => r.kind === 'branch' && r.where !== undefined)).toBe(false);
    const two = buildPanel(state(three), ui({ scope: ['/api', '/web'], query: 'main' }));
    expect(whereRows(two.branchRows)).toEqual([
      ['main', 'in both'],
      ['origin/main', 'in both'],
      ['upstream/main', 'in web'],
    ]);
  });
});

describe('ordering, buttons and words', () => {
  it('reads tags newest first', () => {
    const tags = buildEntries([web], 'tag').sort(compareTags);
    expect(tags.map((t) => t.name)).toEqual(['v1.1', 'v1.0']);
  });

  it('offers the obvious buttons for each kind of row', () => {
    const locals = buildEntries([web], 'local');
    const of = (name: string) => quickActions(locals.find((e) => e.name === name)!);
    expect(of('main')).toEqual(['checkout', 'star', 'menu']);
    expect(of('feature/login')).toEqual(['update', 'push', 'star', 'menu']);
    const untracked = buildEntries([repo('/x', { locals: [ref('x', { current: true })] })], 'local')[0]!;
    expect(quickActions(untracked)).toEqual(['push', 'star', 'menu']);
    expect(quickActions(buildEntries([web], 'remote')[0]!)).toEqual(['checkout', 'menu']);
    expect(quickActions(buildEntries([web], 'tag')[0]!)).toEqual(['menu']);
  });

  describe("the row's Checkout says where it checks the branch out (a customer report)", () => {
    // develop is checked out in a and c; b and d are on demo and have develop too.
    const on = (root: string, head: string, locals: string[]): BranchPanelRepoDto =>
      repo(root, {
        head,
        locals: locals.map((n) => ref(n, n === head ? { current: true } : {})),
        remotes: [ref('origin/develop', { remote: 'origin' })],
      });
    const a = on('/a', 'develop', ['develop']);
    const b = on('/b', 'demo', ['demo', 'develop']);
    const c = on('/c', 'develop', ['develop']);
    const d = on('/d', 'demo', ['demo', 'develop']);
    const entry = (repos: BranchPanelRepoDto[], kind: 'local' | 'remote', name: string): BranchEntry =>
      buildEntries(repos, kind).find((e) => e.name === name)!;
    const roots = (e: BranchEntry) => checkoutIn(e).map((p) => p.repo.root);

    it('leaves out the repositories already on it, and names the one left', () => {
      const develop = entry([a, b, c], 'local', 'develop');
      expect(roots(develop)).toEqual(['/b']);
      expect(checkoutTitle(develop)).toBe('Checkout in b');
      expect(quickActions(develop)).toEqual(['checkout', 'star', 'menu']);
    });

    it('counts them when several are left', () => {
      const develop = entry([a, b, c, d], 'local', 'develop');
      expect(roots(develop)).toEqual(['/b', '/d']);
      expect(checkoutTitle(develop)).toBe('Checkout in 2 repositories');
      expect(checkoutTitle(entry([b, d], 'local', 'develop'))).toBe('Checkout in 2 repositories');
    });

    it('says plain Checkout for a branch one repository has', () => {
      expect(checkoutTitle(entry([b], 'local', 'develop'))).toBe('Checkout');
      const lone = on('/e', 'demo', ['demo', 'feature/x']);
      expect(checkoutTitle(entry([a, lone], 'local', 'feature/x'))).toBe('Checkout');
    });

    it('leaves out, on a remote row, the repositories whose local branch of that name is checked out', () => {
      const origin = entry([a, b, c], 'remote', 'origin/develop');
      expect(roots(origin)).toEqual(['/b']);
      expect(checkoutTitle(origin)).toBe('Checkout in b');
      expect(quickActions(origin)).toEqual(['checkout', 'menu']);
    });

    it('offers no Checkout on a remote row whose click would check out nothing', () => {
      // The host's Checkout applies nowhere here, so its click did nothing at all.
      expect(quickActions(entry([a, c], 'remote', 'origin/develop'))).toEqual(['menu']);
      expect(quickActions(entry([web], 'remote', 'origin/feature/login'))).toEqual(['menu']);
      expect(quickActions(entry([web], 'remote', 'origin/main'))).toEqual(['checkout', 'menu']);
    });
  });

  it('says ages short in a row and long in a card', () => {
    expect(shortAge(NOW, NOW - 30)).toBe('now');
    expect(shortAge(NOW, NOW - 5 * 60)).toBe('5m');
    expect(shortAge(NOW, NOW - 3 * 3600)).toBe('3h');
    expect(shortAge(NOW, NOW - 2 * 86400)).toBe('2d');
    expect(shortAge(NOW, NOW - 15 * 86400)).toBe('2w');
    expect(shortAge(NOW, NOW - 100 * 86400)).toBe('3mo');
    expect(shortAge(NOW, NOW - 800 * 86400)).toBe('2y');
    expect(shortAge(NOW, undefined)).toBe('');
    expect(longAge(NOW, NOW - 86400)).toBe('yesterday');
    expect(longAge(NOW, NOW - 3600)).toBe('1 hour ago');
    expect(longAge(NOW, NOW - 3 * 86400)).toBe('3 days ago');
  });

  it('describes tracking and the relation to what is checked out', () => {
    expect(trackingText(ref('x'), 'local')).toBe('Not published');
    expect(trackingText(ref('x', { upstream: 'origin/x', gone: true }), 'local')).toBe(
      'origin/x was deleted on the remote',
    );
    expect(trackingText(ref('x', { upstream: 'origin/x', ahead: 2, behind: 1 }), 'local')).toBe(
      '2 to push, 1 to pull · origin/x',
    );
    expect(trackingText(ref('x', { upstream: 'origin/x' }), 'local')).toBe('Up to date with origin/x');
    expect(trackingText(ref('origin/x'), 'remote', 'x')).toBe('Checked out locally as x');
    expect(trackingShort(ref('x', { upstream: 'origin/x', ahead: 2, behind: 1 }), 'local')).toBe('↓1 ↑2');
    expect(trackingShort(ref('x'), 'local')).toBe('not published');

    const vs = (ahead: number, behind: number) => ({ root: '/r', vsHead: { head: 'main', ahead, behind } });
    expect(relationText(vs(0, 0))).toBe('Same commit as main');
    expect(relationText(vs(0, 3))).toBe('Already in main');
    expect(relationText(vs(1, 0))).toBe('1 commit ahead of main');
    expect(relationText(vs(3, 2))).toBe('3 commits ahead of main, 2 behind');
    expect(relationText(undefined)).toBeUndefined();
    expect(relationShort(vs(3, 2))).toBe('3 ahead, 2 behind current');
    expect(relationShort(vs(0, 1))).toBe('in current');
  });

  it('matches words anywhere, merging overlaps', () => {
    expect(queryTokens('  Feature  LOG ')).toEqual(['feature', 'log']);
    expect(matchRanges('feature/login', ['log', 'feat'])).toEqual([
      [0, 4],
      [8, 11],
    ]);
    expect(matchRanges('feature', ['eat', 'feat'])).toEqual([[0, 4]]);
    expect(matchRanges('main', ['x'])).toBeUndefined();
  });

  it('offers to create only plausible branch names', () => {
    expect(isPlausibleBranchName('feature/x-1')).toBe(true);
    for (const bad of ['', 'has space', '-x', 'x/', 'x.', 'a..b', 'a~b', 'a:b']) {
      expect(isPlausibleBranchName(bad)).toBe(false);
    }
    // POST-P14co: git refuses `@` alone and `@{`; an `@` elsewhere is a name like any.
    for (const bad of ['@', 'a@{b', '@{u}']) expect(isPlausibleBranchName(bad), bad).toBe(false);
    for (const good of ['user@feature', '@team/x']) expect(isPlausibleBranchName(good), good).toBe(true);
  });
});

describe('the New Branch form', () => {
  it('offers a start point only where it exists', () => {
    expect(eligibleRepos([api, web], 'HEAD').map((r) => r.root)).toEqual(['/api', '/web']);
    expect(eligibleRepos([api, web], 'bugfix/header').map((r) => r.root)).toEqual(['/web']);
    expect(eligibleRepos([api, web], 'upstream/main').map((r) => r.root)).toEqual(['/web']);
    expect(eligibleRepos([api, web], 'v1.1').map((r) => r.root)).toEqual(['/web']);
  });

  it('offers one no repository has as a ref everywhere, for the host to resolve: a hash, main~2', () => {
    expect(eligibleRepos([api, web], '1a2b3c4').map((r) => r.root)).toEqual(['/api', '/web']);
    expect(eligibleRepos([api, web], 'main~2').map((r) => r.root)).toEqual(['/api', '/web']);
  });

  it("suggests every start point, the ones most repositories share first (POST-P14ax)", () => {
    const points = startPoints([api, web]);
    expect(points.slice(0, 3)).toEqual([
      { name: 'develop', kind: 'local', count: 2 },
      { name: 'main', kind: 'local', count: 2 },
      { name: 'origin/main', kind: 'remote', count: 2 },
    ]);
    expect(points.map((p) => p.name)).toContain('upstream/main');
    expect(points.map((p) => p.name)).toContain('v1.1');
    expect(points.at(-1)?.kind).toBe('tag');
  });

  it('says beside a suggestion what it is and where', () => {
    expect(startPointNote({ name: 'main', kind: 'local', count: 2 }, 2)).toBe('branch · in all 2');
    expect(startPointNote({ name: 'origin/x', kind: 'remote', count: 1 }, 3)).toBe('remote branch · in 1 of 3');
    expect(startPointNote({ name: 'v1.0', kind: 'tag', count: 1 }, 1)).toBe('tag');
  });

  it('says what would make Create fail, before it does', () => {
    expect(formProblem('', [web], true, 'HEAD')).toBeUndefined();
    expect(formProblem('bad name..', [web], true, 'HEAD')).toBe('Not a valid branch name.');
    expect(formProblem('x', [], true, 'HEAD')).toBe('Choose a repository.');
    expect(formProblem('main', [api, web], true, 'HEAD')).toBe('api, web already have a branch named “main”.');
    expect(formProblem('develop', [web], true, 'HEAD')).toBe('web already has a branch named “develop”.');
    const empty = repo('/new', { unborn: true });
    expect(formProblem('first', [empty], false, 'HEAD')).toMatch(/no commit yet/u);
    expect(formProblem('first', [empty], true, 'HEAD')).toBeUndefined();
    expect(formProblem('feature/fine', [api, web], true, 'HEAD')).toBeUndefined();
  });

  it('says what the branch will track, from a remote branch only', () => {
    expect(trackingNote('mine', 'origin/main', [web])).toBe(
      'It will track nothing: your first push creates a branch of its own on origin.',
    );
    expect(trackingNote('', 'origin/main', [web])).toMatch(/track nothing/u);
    expect(trackingNote('main', 'origin/main', [web])).toBe(
      'It will track origin/main, the remote branch of the same name.',
    );
    expect(trackingNote(' main ', 'origin/main', [web])).toMatch(/It will track origin\/main/u);
    expect(trackingNote('main', 'upstream/main', [web])).toBe(
      'It will track upstream/main, the remote branch of the same name.',
    );
    // A local branch, a tag and HEAD raise no question.
    expect(trackingNote('mine', 'develop', [web])).toBeUndefined();
    expect(trackingNote('mine', 'v1.0', [web])).toBeUndefined();
    expect(trackingNote('mine', 'HEAD', [web])).toBeUndefined();
  });

  it('names the start point', () => {
    expect(fromText('origin/main', [web])).toBe('origin/main');
    expect(fromText('HEAD', [web])).toBe('feature/login');
    expect(fromText('HEAD', [api, web])).toBe('each repository’s current branch');
  });
});

describe("a branch's card: repositories that say the same are one line", () => {
  /** Twenty repositories on main, each with `develop` up to date with its own remote branch. */
  const many: BranchPanelRepoDto[] = Array.from({ length: 20 }, (_, i) =>
    repo(`/r${i + 1}`, {
      head: 'main',
      colorIdx: i % 8,
      locals: [
        ref('main', { current: true, upstream: 'origin/main' }),
        ref('develop', { upstream: 'origin/develop' }),
      ],
      remotes: [ref('origin/develop', { remote: 'origin' })],
    }),
  );
  const developIn = (repos: readonly BranchPanelRepoDto[]): BranchEntry =>
    buildEntries(repos, 'local').find((e) => e.name === 'develop')!;
  /** The host's facts: each repository's develop `ahead` and `behind` its checked-out main. */
  const facts = (repos: readonly BranchPanelRepoDto[], ahead: number, behind: number): BranchPanelDetailsDto => ({
    repos: repos.map((r) => ({ root: r.root, vsHead: { head: 'main', ahead, behind } })),
    buttons: [],
  });
  /** `develop` a step behind its upstream in the repositories at `indices`. */
  const behindIn = (indices: readonly number[]): BranchPanelRepoDto[] =>
    many.map((r, i) =>
      indices.includes(i)
        ? { ...r, locals: r.locals.map((l) => (l.name === 'develop' ? { ...l, behind: 2 } : l)) }
        : r,
    );
  const groupsOf = (lines: readonly CardLine[]) =>
    lines.flatMap((l) => (l.kind === 'group' ? [l] : []));

  it('twenty repositories in step are one line, "All 20", which needs no list', () => {
    const lines = cardLines(developIn(many), { markers: true, scopeRepos: many, details: facts(many, 2, 4) });
    expect(lines.map((l) => l.kind)).toEqual(['commit', 'group']);
    const [all] = groupsOf(lines);
    expect(all!.label).toBe('All 20');
    expect(all!.expandable).toBe(false);
    expect(all!.group.tracking).toBe('up to date');
    expect(all!.group.relation).toBe('2 ahead, 4 behind current');
    expect(cardHeight(lines)).toBe(CARD_PAD + 2 * CARD_LINE + CARD_BUTTONS);
  });

  it('the repositories that differ get a line of their own, after the largest group', () => {
    const repos = behindIn([2, 6]);
    const groups = groupsOf(cardLines(developIn(repos), { markers: true, scopeRepos: repos, details: facts(repos, 2, 4) }));
    expect(groups.map((g) => g.label)).toEqual(['18 repositories', 'r3, r7']);
    expect(groups.map((g) => g.group.tracking)).toEqual(['up to date', '↓2']);
  });

  it('names a group of up to three, and counts a larger one, which opens to list them', () => {
    const repos = behindIn([2, 6]);
    const entry = developIn(repos);
    const shut = groupsOf(cardLines(entry, { markers: true, scopeRepos: repos }));
    expect(shut.map((g) => [g.label, g.expandable, g.open])).toEqual([
      ['18 repositories', true, false],
      ['r3, r7', false, false],
    ]);
    const key = shut[0]!.group.key;
    const lines = cardLines(entry, { markers: true, scopeRepos: repos, open: new Set([key]) });
    const members = lines.flatMap((l) => (l.kind === 'member' ? [l.repo.label] : []));
    expect(members).toHaveLength(18);
    expect(members.slice(0, 3)).toEqual(['r1', 'r2', 'r4']);
    // Listed right under their group, before the next group.
    expect(lines.map((l) => l.kind).slice(0, 3)).toEqual(['commit', 'group', 'member']);
    expect(lines[2 + 18]?.kind).toBe('group');
  });

  it('says which repositories in view lack the branch, named or counted', () => {
    const without = (indices: readonly number[]): BranchPanelRepoDto[] =>
      many.map((r, i) => (indices.includes(i) ? { ...r, locals: r.locals.filter((l) => l.name !== 'develop') } : r));
    const four = without([16, 17, 18, 19]);
    const lines = cardLines(developIn(four), { markers: true, scopeRepos: four, details: facts(four, 0, 0) });
    expect(groupsOf(lines).map((g) => [g.label, g.group.missing, g.expandable])).toEqual([
      ['16 repositories', false, true],
      ['not in 4 repositories', true, true],
    ]);
    const two = without([18, 19]);
    expect(groupsOf(cardLines(developIn(two), { markers: true, scopeRepos: two })).at(-1)?.label).toBe(
      'not in r19, r20',
    );
  });

  it('the branch in one repository of several: its full lines, then the ones without it', () => {
    const only = many.map((r, i) => (i === 0 ? r : { ...r, locals: r.locals.filter((l) => l.name !== 'develop') }));
    const lines = cardLines(developIn(only), { markers: true, scopeRepos: only });
    expect(lines.map((l) => l.kind)).toEqual(['commit', 'tracking', 'relation', 'group']);
    expect(groupsOf(lines)[0]!.label).toBe('not in 19 repositories');
  });

  it('one repository in view: the full tracking and relation, and nothing said of others', () => {
    const one = [many[0]!];
    expect(cardLines(developIn(one), { markers: false, scopeRepos: one }).map((l) => l.kind)).toEqual([
      'commit',
      'tracking',
      'relation',
    ]);
    // Checked out where it is: nothing to relate it to.
    const main = buildEntries(one, 'local').find((e) => e.name === 'main')!;
    expect(cardLines(main, { markers: false, scopeRepos: one }).map((l) => l.kind)).toEqual(['commit', 'tracking']);
  });

  it('groups by what is known until the facts come, which can split a group', () => {
    const entry = developIn(many);
    expect(groupsOf(cardLines(entry, { markers: true, scopeRepos: many })).map((g) => g.label)).toEqual(['All 20']);
    const split: BranchPanelDetailsDto = {
      repos: many.map((r, i) => ({ root: r.root, vsHead: { head: 'main', ahead: i === 4 ? 5 : 2, behind: 0 } })),
      buttons: [],
    };
    const groups = groupsOf(cardLines(entry, { markers: true, scopeRepos: many, details: split }));
    expect(groups.map((g) => [g.label, g.group.relation])).toEqual([
      ['19 repositories', '2 ahead of current'],
      ['r5', '5 ahead of current'],
    ]);
  });

  it('keeps the repositories where it is checked out apart, and says so', () => {
    const repos = many.map((r, i) =>
      i === 0 ? { ...r, head: 'develop', locals: r.locals.map((l) => ({ ...l, current: l.name === 'develop' })) } : r,
    );
    const groups = cardGroups(developIn(repos), repos, facts(repos, 0, 3));
    expect(groups.map((g) => [g.repos.length, g.current])).toEqual([
      [19, false],
      [1, true],
    ]);
    // Checked out, it has no relation to what is checked out.
    expect(groups[1]!.relation).toBeUndefined();
  });

  it("a group's label", () => {
    const g = (n: number, missing = false) => ({
      key: 'k',
      missing,
      repos: many.slice(0, n),
      current: false,
      tracking: 'up to date',
    });
    expect(groupLabel(g(1), false)).toBe('r1');
    expect(groupLabel(g(3), true)).toBe('r1, r2, r3');
    expect(groupLabel(g(4), false)).toBe('4 repositories');
    expect(groupLabel(g(20), true)).toBe('All 20');
    expect(groupLabel(g(2, true), false)).toBe('not in r1, r2');
    expect(groupLabel(g(5, true), false)).toBe('not in 5 repositories');
  });

  it('a detached HEAD has no branch to describe: its two lines', () => {
    expect(cardLines(undefined, { markers: false, scopeRepos: [] }).map((l) => l.kind)).toEqual([
      'detached',
      'detachedHint',
    ]);
  });

  it('the panel sizes an open card by its facts and its opened groups, and hands the row its lines', () => {
    const repos = behindIn([2, 6]);
    const id = 'br:local:local:develop';
    const shut = buildPanel(state(repos), ui({ tab: 'local', openCard: id, detailsOf: () => facts(repos, 2, 4) }));
    const row = shut.rows.find((r) => r.id === id);
    expect(row?.kind === 'branch' && row.cardLines?.map((l) => l.kind)).toEqual(['commit', 'group', 'group']);
    expect(row?.height).toBe(ROW + CARD_PAD + 3 * CARD_LINE + CARD_BUTTONS);

    const key = row?.kind === 'branch' ? (row.cardLines?.[1] as Extract<CardLine, { kind: 'group' }>).group.key : '';
    const open = buildPanel(
      state(repos),
      ui({ tab: 'local', openCard: id, detailsOf: () => facts(repos, 2, 4), openGroups: new Set([key]) }),
    );
    expect(open.rows.find((r) => r.id === id)?.height).toBe(ROW + CARD_PAD + (3 + 18) * CARD_LINE + CARD_BUTTONS);
    // A row whose card is shut carries no lines.
    expect(open.rows.find((r) => r.id === 'br:local:local:main')).not.toHaveProperty('cardLines');
  });
});

// POST-P14dy: the one repository's row above the tabs is gone; what it alone did stays.
describe('one repository without its own row (POST-P14dy)', () => {
  const detached = repo('/web', {
    detached: true,
    headSha: 'abcdef1234567890',
    locals: [ref('main', { upstream: 'origin/main' }), ref('develop')],
    remotes: [ref('origin/main', { remote: 'origin' })],
  });

  it('puts HEAD (detached at …) first in Local when no branch is checked out', () => {
    const model = buildPanel(state([detached], { localSortOrder: 'name' }), ui({ tab: 'local' }));
    expect(kinds(model.repoRows)).toEqual([]);
    const head = model.branchRows[1]!;
    expect(head).toMatchObject({ kind: 'head', id: 'head:/web', height: ROW });
    expect(head.kind === 'head' && detachedHeadLabel(head.repo)).toBe('HEAD (detached at abcdef1)');
    expect(model.branchRows.slice(2).every((r) => r.kind === 'branch' || r.kind === 'folder')).toBe(true);
  });

  it('opens its card, the commit HEAD is on, as a branch row does', () => {
    const shut = buildPanel(state([detached]), ui({ tab: 'local' })).branchRows[1]!;
    const open = buildPanel(state([detached]), ui({ tab: 'local', openCard: 'head:/web' })).branchRows[1]!;
    expect(shut.kind === 'head' && shut.card).toBe(false);
    expect(open.kind === 'head' && open.card).toBe(true);
    expect(open.height).toBeGreaterThan(ROW);
  });

  it('is not there on a branch, on the other tabs, before the first commit, or with several repositories', () => {
    expect(buildPanel(state([web]), ui({ tab: 'local' })).rows.some((r) => r.kind === 'head')).toBe(false);
    expect(buildPanel(state([detached]), ui({ tab: 'remote' })).rows.some((r) => r.kind === 'head')).toBe(false);
    const unborn = repo('/new', { unborn: true, detached: true });
    expect(buildPanel(state([unborn]), ui({ tab: 'local' })).rows.some((r) => r.kind === 'head')).toBe(false);
    const other = repo('/api', { head: 'main', locals: [ref('main', { current: true })] });
    expect(buildPanel(state([detached, other]), ui({ tab: 'local' })).rows.some((r) => r.kind === 'head')).toBe(false);
  });

  it('keeps an operation under way above the tabs, on every tab', () => {
    const busy = { ...detached, operation: { kind: 'rebase' as const, conflicts: 1, step: 1, total: 3 } };
    for (const tab of ['local', 'remote', 'tags'] as const) {
      const model = buildPanel(state([busy]), ui({ tab }));
      expect(kinds(model.repoRows)).toEqual(['operation']);
      expect(model.rows[0]).toMatchObject({ kind: 'operation', id: 'op:/web' });
      expect(model.rows[1]).toMatchObject({ kind: 'tabs' });
    }
  });

  // POST-P14dz: IntelliJ's words mid-rebase: `HEAD (Rebasing clash)`.
  it('says which branch a rebase under way is rebasing, as IntelliJ does', () => {
    const rebasing = { ...detached, operation: { kind: 'rebase' as const, conflicts: 1, branch: 'clash' } };
    expect(rebasingBranch(rebasing)).toBe('clash');
    expect(detachedHeadLabel(rebasing)).toBe('HEAD (Rebasing clash)');
    const head = buildPanel(state([rebasing]), ui({ tab: 'local' })).branchRows[1]!;
    expect(head.kind === 'head' && detachedHeadLabel(head.repo)).toBe('HEAD (Rebasing clash)');
    // A detached HEAD's own rebase names no branch; nor does any other operation.
    const own = { ...detached, operation: { kind: 'rebase' as const, conflicts: 0 } };
    expect(detachedHeadLabel(own)).toBe('HEAD (detached at abcdef1)');
    const merging = { ...detached, operation: { kind: 'merge' as const, conflicts: 1, branch: 'clash' } };
    expect(rebasingBranch(merging)).toBeUndefined();
    expect(detachedHeadLabel(merging)).toBe('HEAD (detached at abcdef1)');
  });
});

// POST-P14ea: the Repositories panel's right-hand columns.
describe('repoColumnsOf', () => {
  const plain = repo('/a', { head: 'main' });
  const ahead = repo('/b', { head: 'main', ahead: 2 });
  const behind = repo('/c', { head: 'main', behind: 1 });
  const changed = repo('/d', { head: 'main', changes: 3 });

  it('has a ↓ ↑ column when any repository has a count, and the counts are shown', () => {
    expect(repoColumnsOf([plain, ahead], true).sync).toBe(true);
    expect(repoColumnsOf([plain, behind], true).sync).toBe(true);
    expect(repoColumnsOf([plain, changed], true).sync).toBe(false);
    // Counts switched off: no column, whatever the repositories have.
    expect(repoColumnsOf([ahead, behind], false).sync).toBe(false);
  });

  it('has a changes column when any repository has a changed file, counts shown or not', () => {
    expect(repoColumnsOf([plain, changed], true).changes).toBe(true);
    expect(repoColumnsOf([plain, changed], false).changes).toBe(true);
    expect(repoColumnsOf([plain, ahead], true).changes).toBe(false);
    expect(repoColumnsOf([], true)).toEqual({ sync: false, changes: false });
  });
});
