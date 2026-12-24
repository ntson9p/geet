/**
 * POST-P14en — the History panel's facts from git's words: the rows of a
 * first-parent log, the reflog's account of where a branch was made, and the
 * base the divider is drawn against.
 */
import { describe, expect, it } from 'vitest';
import type { RefInfo } from '../../../src/core/model/refs';
import {
  branchNamed,
  clampWant,
  createdFrom,
  firstParentArgs,
  hiddenNames,
  HISTORY_FORMAT,
  HISTORY_MAX_WANT,
  HISTORY_PAGE,
  isTrunk,
  parseCount,
  parseHistoryRows,
  parseReflog,
  resolveBase,
  switchedFrom,
  trackingOf,
} from '../../../src/history/historyModel';

const sha = (n: number): string => n.toString(16).padStart(40, '0');

function local(name: string, extra: Partial<RefInfo> = {}): RefInfo {
  return { name, fullName: `refs/heads/${name}`, type: 'head', sha: sha(1), objectType: 'commit', isHead: false, ...extra };
}
function remote(name: string, extra: Partial<RefInfo> = {}): RefInfo {
  return {
    name,
    fullName: `refs/remotes/${name}`,
    type: 'remote',
    sha: sha(2),
    objectType: 'commit',
    isHead: false,
    remote: name.slice(0, name.indexOf('/')),
    ...extra,
  };
}

/** One record as `HISTORY_FORMAT` writes it. */
function record(f: { sha: string; parents?: string[]; author?: string; email?: string; at?: number; refs?: string; subject: string }): string {
  return [
    f.sha,
    (f.parents ?? []).join(' '),
    f.author ?? 'Ana',
    f.email ?? 'ana@example.invalid',
    String(f.at ?? 1_800_000_000),
    f.refs ?? '',
    f.subject,
  ].join('\0');
}

describe('firstParentArgs', () => {
  it('reads one branch along its first parents, newest first, with full decorations', () => {
    expect(firstParentArgs(['refs/heads/login'], 101)).toEqual([
      'log',
      '--first-parent',
      '--decorate=full',
      '--no-color',
      `--format=${HISTORY_FORMAT}`,
      '--max-count=101',
      'refs/heads/login',
      '--',
    ]);
  });

  it('leaves out what a revision has, and the row a page goes on from', () => {
    const args = firstParentArgs(['abc'], 11, { not: ['refs/heads/login'], skipFirst: true });
    expect(args).toContain('--skip=1');
    expect(args.slice(-3)).toEqual(['abc', '^refs/heads/login', '--']);
  });

  it('ends every revision list with --, so a branch named like a file is never a path', () => {
    expect(firstParentArgs(['HEAD'], 1).at(-1)).toBe('--');
  });
});

describe('parseHistoryRows', () => {
  it('reads each record: sha, parents, author, date, subject', () => {
    const out = [
      record({ sha: sha(3), parents: [sha(2)], subject: 'Add login form', at: 1_800_000_100 }),
      record({ sha: sha(2), parents: [sha(1), sha(9)], author: 'Bo', email: 'bo@example.invalid', subject: "Merge branch 'side'" }),
      record({ sha: sha(1), subject: 'Start' }),
    ].join('\x1e\n');
    const rows = parseHistoryRows(`${out}\x1e\n`);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      sha: sha(3),
      parents: [sha(2)],
      author: 'Ana',
      authorEmail: 'ana@example.invalid',
      date: 1_800_000_100,
      subject: 'Add login form',
    });
    expect(rows[1]!.parents).toEqual([sha(1), sha(9)]);
    expect(rows[1]!.author).toBe('Bo');
    // A root commit has no parents.
    expect(rows[2]!.parents).toEqual([]);
  });

  it('keeps a subject whole, whatever it holds', () => {
    const rows = parseHistoryRows(`${record({ sha: sha(1), subject: 'Fix: a\tb, "c" — d' })}\x1e`);
    expect(rows[0]!.subject).toBe('Fix: a\tb, "c" — d');
  });

  it('skips what is not a record', () => {
    expect(parseHistoryRows('')).toEqual([]);
    expect(parseHistoryRows('\n')).toEqual([]);
    expect(parseHistoryRows(`not a sha\0\0a\0b\0c\0\0s\x1e`)).toEqual([]);
    expect(parseHistoryRows(`${sha(1)}\0only three\0fields\x1e`)).toEqual([]);
  });

  it('labels a row with its tags first, then branches, and leaves out HEAD and the names it is told to hide', () => {
    const refs = 'HEAD -> refs/heads/login, refs/remotes/origin/login, refs/heads/side, tag: refs/tags/v1.0';
    const rows = parseHistoryRows(`${record({ sha: sha(1), refs, subject: 's' })}\x1e`, new Set(['login', 'origin/login']));
    expect(rows[0]!.refs).toEqual([
      { name: 'v1.0', type: 'tag' },
      { name: 'side', type: 'branch' },
    ]);
  });

  it('tells a remote branch from a local one with a slash in its name', () => {
    const refs = 'refs/heads/feature/x, refs/remotes/origin/feature/x';
    const rows = parseHistoryRows(`${record({ sha: sha(1), refs, subject: 's' })}\x1e`);
    expect(rows[0]!.refs).toEqual([
      { name: 'feature/x', type: 'branch' },
      { name: 'origin/feature/x', type: 'remote' },
    ]);
  });

  it('makes one label of a branch and its remote copy, in the place of the branch (POST-P14fb)', () => {
    const tracking = trackingOf([
      local('login', { upstream: 'origin/login' }),
      local('work', { upstream: 'origin/main' }),
      local('alone'),
      remote('origin/login'),
      remote('origin/main'),
      remote('fork/login'),
    ]);
    const refs =
      'refs/remotes/origin/main, refs/remotes/origin/login, refs/remotes/fork/login, tag: refs/tags/v1.0, ' +
      'refs/heads/work, refs/heads/login, refs/heads/alone';
    const rows = parseHistoryRows(`${record({ sha: sha(1), refs, subject: 's' })}\x1e`, new Set(), tracking);
    expect(rows[0]!.refs).toEqual([
      { name: 'v1.0', type: 'tag' },
      { name: 'fork/login', type: 'remote' },
      { name: 'work', type: 'branch', tracked: { remote: 'origin', name: 'origin/main' } },
      { name: 'login', type: 'branch', tracked: { remote: 'origin', name: 'origin/login' } },
      { name: 'alone', type: 'branch' },
    ]);
  });

  it('never pairs a branch with one the row leaves out, nor with a tag of its name', () => {
    const tracking = trackingOf([local('work', { upstream: 'origin/login' }), remote('origin/login')]);
    const refs = 'refs/remotes/origin/login, refs/heads/work, tag: refs/tags/origin/work';
    const rows = parseHistoryRows(`${record({ sha: sha(1), refs, subject: 's' })}\x1e`, new Set(['login', 'origin/login']), tracking);
    expect(rows[0]!.refs).toEqual([
      { name: 'origin/work', type: 'tag' },
      { name: 'work', type: 'branch' },
    ]);
  });

  it('has no refs field on a row with none', () => {
    const rows = parseHistoryRows(`${record({ sha: sha(1), refs: 'HEAD -> refs/heads/main', subject: 's' })}\x1e`, new Set(['main']));
    expect(rows[0]).not.toHaveProperty('refs');
  });

  it('reads a CRLF output as an LF one', () => {
    const rows = parseHistoryRows(`${record({ sha: sha(1), subject: 'one' })}\x1e\r\n${record({ sha: sha(2), subject: 'two' })}\x1e\r\n`);
    expect(rows.map((r) => r.subject)).toEqual(['one', 'two']);
  });
});

describe('parseCount', () => {
  it('reads rev-list --count', () => {
    expect(parseCount('12\n')).toBe(12);
    expect(parseCount('0')).toBe(0);
  });
  it('is undefined for anything else', () => {
    expect(parseCount('')).toBeUndefined();
    expect(parseCount('fatal: bad revision')).toBeUndefined();
    expect(parseCount('-1')).toBeUndefined();
  });
});

describe('parseReflog', () => {
  it('reads `name@{unix}\\0subject` lines, newest first', () => {
    const out = 'login@{1800000300}\0commit: Fix\nlogin@{1800000100}\0branch: Created from HEAD\n';
    expect(parseReflog(out)).toEqual([
      { time: 1_800_000_300, subject: 'commit: Fix' },
      { time: 1_800_000_100, subject: 'branch: Created from HEAD' },
    ]);
  });
  it('reads a name with @ or braces in it by its last braces', () => {
    expect(parseReflog('a@b@{1800000000}\0x\r\n')).toEqual([{ time: 1_800_000_000, subject: 'x' }]);
  });
  it('skips lines without a time', () => {
    expect(parseReflog('login@{0}\0x\nnonsense\nlogin\0y\n')).toEqual([{ time: 0, subject: 'x' }]);
  });
});

describe('createdFrom', () => {
  it("is the oldest entry's `Created from`", () => {
    const entries = [
      { time: 300, subject: 'commit: Fix' },
      { time: 200, subject: 'branch: Created from origin/main' },
    ];
    expect(createdFrom(entries)).toEqual({ from: 'origin/main', time: 200 });
  });
  it('is none when the oldest entry says something else: a clone, a fetch, an expired reflog', () => {
    expect(createdFrom([{ time: 1, subject: 'clone: from https://example.invalid/r.git' }])).toBeUndefined();
    expect(createdFrom([{ time: 1, subject: 'branch: Created from HEAD' }, { time: 0, subject: 'commit: x' }])).toBeUndefined();
    expect(createdFrom([])).toBeUndefined();
  });
  it('keeps HEAD, for switchedFrom to look up', () => {
    expect(createdFrom([{ time: 5, subject: 'branch: Created from HEAD' }])).toEqual({ from: 'HEAD', time: 5 });
  });
});

describe('switchedFrom', () => {
  const head = (entries: Array<[number, string]>) => entries.map(([time, subject]) => ({ time, subject }));

  it('is the branch HEAD left when the branch was made there', () => {
    const entries = head([
      [900, 'checkout: moving from develop to login'],
      [500, 'commit: Login form'],
      [100, 'checkout: moving from main to login'],
      [50, 'checkout: moving from develop to main'],
    ]);
    expect(switchedFrom(entries, 'login', 100)).toBe('main');
  });

  it('allows a second or two between the branch and the switch', () => {
    expect(switchedFrom(head([[102, 'checkout: moving from main to login']]), 'login', 100)).toBe('main');
    expect(switchedFrom(head([[98, 'checkout: moving from main to login']]), 'login', 100)).toBe('main');
  });

  it('is none for a later switch only: it says nothing of where the branch began', () => {
    expect(switchedFrom(head([[900, 'checkout: moving from develop to login']]), 'login', 100)).toBeUndefined();
  });

  it('skips a branch of the same name made and deleted before', () => {
    const entries = head([
      [101, 'checkout: moving from develop to login'],
      [10, 'checkout: moving from main to login'],
    ]);
    expect(switchedFrom(entries, 'login', 100)).toBe('develop');
  });

  it('matches the whole name, not a prefix', () => {
    expect(switchedFrom(head([[100, 'checkout: moving from main to login2']]), 'login', 100)).toBeUndefined();
  });
});

describe('branchNamed', () => {
  const refs = [local('main'), local('login'), remote('origin/main'), remote('origin/HEAD', { symrefTarget: 'refs/remotes/origin/main' })];

  it('finds a local branch first, then a remote one', () => {
    expect(branchNamed('main', refs)?.fullName).toBe('refs/heads/main');
    expect(branchNamed('origin/main', refs)?.fullName).toBe('refs/remotes/origin/main');
    expect(branchNamed('refs/heads/login', refs)?.fullName).toBe('refs/heads/login');
    expect(branchNamed('refs/remotes/origin/main', refs)?.fullName).toBe('refs/remotes/origin/main');
  });

  it('is none for HEAD, a revision expression, a symbolic ref, or nothing', () => {
    expect(branchNamed('HEAD', refs)).toBeUndefined();
    expect(branchNamed('main~2', refs)).toBeUndefined();
    expect(branchNamed('main^', refs)).toBeUndefined();
    expect(branchNamed('main@{1}', refs)).toBeUndefined();
    expect(branchNamed('origin/HEAD', refs)).toBeUndefined();
    expect(branchNamed(sha(5), refs)).toBeUndefined();
    expect(branchNamed(undefined, refs)).toBeUndefined();
  });
});

describe('isTrunk', () => {
  const main = remote('origin/main');
  it('is the main branch itself', () => {
    expect(isTrunk(remote('origin/main'), main)).toBe(true);
    expect(isTrunk(local('main'), local('main'))).toBe(true);
  });
  it('is a local branch tracking it', () => {
    expect(isTrunk(local('main', { upstream: 'origin/main' }), main)).toBe(true);
    expect(isTrunk(local('trunk', { upstream: 'origin/main' }), main)).toBe(true);
  });
  it('is a local branch of its name with no upstream set', () => {
    expect(isTrunk(local('main'), main)).toBe(true);
  });
  it('is not another branch', () => {
    expect(isTrunk(local('login', { upstream: 'origin/login' }), main)).toBe(false);
    expect(isTrunk(local('main', { upstream: 'fork/main' }), main)).toBe(false);
    expect(isTrunk(remote('origin/login'), main)).toBe(false);
    expect(isTrunk(local('login'), undefined)).toBe(false);
  });
});

describe('resolveBase', () => {
  const login = local('login', { upstream: 'origin/login', isHead: true });
  const refs = [local('main', { upstream: 'origin/main' }), local('develop'), login, remote('origin/main'), remote('origin/login')];

  it('takes the branch the user picked first', () => {
    const base = resolveBase({ ref: login, refs, main: 'origin/main', picked: 'refs/heads/develop', createdFrom: 'main' });
    expect(base?.ref.name).toBe('develop');
    expect(base?.auto).toBe(false);
  });

  it('then the branch the reflog says it was made from', () => {
    const base = resolveBase({ ref: login, refs, main: 'origin/main', picked: undefined, createdFrom: 'develop' });
    expect(base?.ref.name).toBe('develop');
    expect(base?.auto).toBe(true);
  });

  it('then the main branch', () => {
    const base = resolveBase({ ref: login, refs, main: 'origin/main', picked: undefined, createdFrom: undefined });
    expect(base?.ref.name).toBe('origin/main');
    expect(base?.auto).toBe(true);
  });

  it('has none for the main branch, or a branch tracking it, unless one is picked', () => {
    const main = refs[0]!;
    expect(resolveBase({ ref: main, refs, main: 'origin/main', picked: undefined, createdFrom: 'develop' })).toBeUndefined();
    expect(resolveBase({ ref: refs[3], refs, main: 'origin/main', picked: undefined, createdFrom: undefined })).toBeUndefined();
    expect(resolveBase({ ref: main, refs, main: 'origin/main', picked: 'refs/heads/develop', createdFrom: undefined })?.ref.name).toBe(
      'develop',
    );
  });

  it('never takes the branch itself, and passes over a pick that is gone', () => {
    expect(resolveBase({ ref: login, refs, main: 'origin/main', picked: 'refs/heads/login', createdFrom: 'login' })?.ref.name).toBe(
      'origin/main',
    );
    expect(resolveBase({ ref: login, refs, main: 'origin/main', picked: 'refs/heads/deleted', createdFrom: undefined })?.ref.name).toBe(
      'origin/main',
    );
  });

  it('passes over what the reflog names that is not a branch', () => {
    expect(resolveBase({ ref: login, refs, main: 'origin/main', picked: undefined, createdFrom: 'HEAD~2' })?.ref.name).toBe(
      'origin/main',
    );
  });

  it('has none when there is no main branch and nothing else says', () => {
    expect(resolveBase({ ref: login, refs, main: undefined, picked: undefined, createdFrom: undefined })).toBeUndefined();
  });

  it('works for detached HEAD (no ref): the main branch', () => {
    expect(resolveBase({ ref: undefined, refs, main: 'origin/main', picked: undefined, createdFrom: undefined })?.ref.name).toBe(
      'origin/main',
    );
  });
});

describe('hiddenNames', () => {
  it('is the branch and its upstream', () => {
    expect([...hiddenNames(local('login', { upstream: 'origin/login' }))]).toEqual(['login', 'origin/login']);
    expect([...hiddenNames(local('login'))]).toEqual(['login']);
    expect([...hiddenNames(undefined)]).toEqual([]);
  });
});

describe('clampWant', () => {
  it('is never less than a page nor more than the most kept', () => {
    expect(clampWant(0)).toBe(HISTORY_PAGE);
    expect(clampWant(250.7)).toBe(250);
    expect(clampWant(1e9)).toBe(HISTORY_MAX_WANT);
  });
  it('reads anything else as nothing', () => {
    expect(clampWant(undefined)).toBe(HISTORY_PAGE);
    expect(clampWant('500')).toBe(HISTORY_PAGE);
    expect(clampWant(Number.NaN)).toBe(HISTORY_PAGE);
  });
});
