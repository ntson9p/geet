import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RepoHandle } from '../../../src/core/core';
import { RefService, reflogStamp, type FavoritesStorage } from '../../../src/branches/refService';

// POST-P14ec: the Branches popup asked git for every repository's reflog each
// time it opened; now a read is kept until HEAD's reflog changes.

const SWITCH = (time: number, from: string, to: string): string =>
  `HEAD@{${time}}\0checkout: moving from ${from} to ${to}\x1e`;

interface Fake {
  repo: RepoHandle;
  /** Every git run's arguments, in order. */
  runs: string[][];
  /** What the next `git reflog` prints, and its exit code. */
  reflog: { stdout: string; exitCode: number };
  branches: string[];
}

let dir: string;
let gitDir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geet-refservice-'));
  gitDir = path.join(dir, '.git');
  fs.mkdirSync(path.join(gitDir, 'logs'), { recursive: true });
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function fake(withGitDir = true): Fake {
  const f: Fake = {
    runs: [],
    reflog: { stdout: SWITCH(200, 'main', 'feature') + SWITCH(100, 'feature', 'main'), exitCode: 0 },
    branches: ['main', 'feature'],
    repo: undefined as unknown as RepoHandle,
  };
  const git = {
    exec: (_repo: unknown, args: string[]) => {
      f.runs.push(args);
      if (args[0] === 'config') return Promise.resolve({ exitCode: 0, stdout: 'https://example.com/r.git\n', stderr: '' });
      return Promise.resolve({ ...f.reflog, stderr: '' });
    },
  };
  const queue = {
    enqueue: (op: { run: (git: unknown, token: unknown) => Promise<unknown> }) =>
      op.run(git, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => undefined }) }),
  };
  f.repo = {
    root: dir,
    ...(withGitDir ? { dirs: { gitDir, commonDir: gitDir } } : {}),
    queue,
    model: {
      get snapshot() {
        return { refs: f.branches.map((name) => ({ type: 'head', name, sha: 'abc', isHead: name === 'feature' })) };
      },
    },
  } as unknown as RepoHandle;
  return f;
}

function storage(): FavoritesStorage {
  const map = new Map<string, readonly string[]>();
  return { get: (k) => map.get(k), update: (k, v) => void map.set(k, v) };
}

const reflogRuns = (f: Fake): number => f.runs.filter((a) => a[0] === 'reflog').length;
const writeHeadLog = (text: string): void => fs.writeFileSync(path.join(gitDir, 'logs', 'HEAD'), text);
const appendHeadLog = (text: string): void => fs.appendFileSync(path.join(gitDir, 'logs', 'HEAD'), text);

describe('RefService.getLastUsed keeps a read while HEAD’s reflog is unchanged (POST-P14ec)', () => {
  it('asks git once for two calls, and gives the same answer', async () => {
    writeHeadLog('a b c\n');
    const f = fake();
    const service = new RefService(f.repo, storage(), () => 5);
    const first = await service.getLastUsed();
    const second = await service.getLastUsed();
    expect(reflogRuns(f)).toBe(1);
    expect(second).toEqual(first);
    expect(first.map((u) => u.name)).toEqual(['feature', 'main']);
  });

  it('asks again once the reflog has grown, and gives what git says now', async () => {
    writeHeadLog('a b c\n');
    const f = fake();
    const service = new RefService(f.repo, storage(), () => 5);
    await service.getLastUsed();
    appendHeadLog('d e f\n');
    f.reflog = { stdout: SWITCH(300, 'feature', 'main') + f.reflog.stdout, exitCode: 0 };
    const now = await service.getLastUsed();
    expect(reflogRuns(f)).toBe(2);
    expect(now[0]).toEqual({ name: 'main', time: 300 });
  });

  it('shares one read among calls made at once', async () => {
    writeHeadLog('a b c\n');
    const f = fake();
    const service = new RefService(f.repo, storage(), () => 5);
    await Promise.all([service.getLastUsed(), service.getLastUsed(), service.getLastUsed()]);
    expect(reflogRuns(f)).toBe(1);
  });

  it('leaves out a branch deleted since the read, without asking git again', async () => {
    writeHeadLog('a b c\n');
    const f = fake();
    const service = new RefService(f.repo, storage(), () => 5);
    await service.getLastUsed();
    f.branches = ['main'];
    expect((await service.getLastUsed()).map((u) => u.name)).toEqual(['main']);
    expect(reflogRuns(f)).toBe(1);
  });

  it('asks git every time when there is no HEAD reflog file to look at', async () => {
    const f = fake();
    const service = new RefService(f.repo, storage(), () => 5);
    await service.getLastUsed();
    await service.getLastUsed();
    expect(reflogRuns(f)).toBe(2);
  });

  it('asks git every time for a repository without a known git folder', async () => {
    writeHeadLog('a b c\n');
    const f = fake(false);
    const service = new RefService(f.repo, storage(), () => 5);
    await service.getLastUsed();
    await service.getLastUsed();
    expect(reflogRuns(f)).toBe(2);
  });

  it('does not keep a read that failed', async () => {
    writeHeadLog('a b c\n');
    const f = fake();
    f.reflog = { stdout: '', exitCode: 128 };
    const service = new RefService(f.repo, storage(), () => 5);
    expect(await service.getLastUsed()).toEqual([]);
    f.reflog = { stdout: SWITCH(200, 'main', 'feature'), exitCode: 0 };
    expect((await service.getLastUsed()).map((u) => u.name)).toEqual(['feature', 'main']);
    expect(reflogRuns(f)).toBe(2);
  });
});

describe('RefService.favoritesNow (POST-P14ec)', () => {
  it('is undefined until the repository’s key is known, then the stars as they are', async () => {
    const f = fake();
    const service = new RefService(f.repo, storage(), () => 5);
    expect(service.favoritesNow()).toBeUndefined();
    expect(f.runs).toEqual([]);
    await service.getFavorites();
    expect(service.favoritesNow()).toEqual(new Set());
    await service.toggleFavorite('feature');
    expect(service.favoritesNow()).toEqual(new Set(['feature']));
    expect(f.runs.filter((a) => a[0] === 'config')).toHaveLength(1);
  });
});

describe('reflogStamp', () => {
  it('changes with the size or the modified time', () => {
    const a = reflogStamp({ size: 10, mtimeMs: 1000.5 });
    expect(reflogStamp({ size: 10, mtimeMs: 1000.5 })).toBe(a);
    expect(reflogStamp({ size: 11, mtimeMs: 1000.5 })).not.toBe(a);
    expect(reflogStamp({ size: 10, mtimeMs: 1000.6 })).not.toBe(a);
  });
});
