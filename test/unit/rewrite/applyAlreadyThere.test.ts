/**
 * POST-P14fc — `applyPatchFile` over files that have the change already,
 * against real git: what the log's Cherry-Pick and Revert Selected Changes say
 * they did. git's three-way merge ends with success there and writes nothing.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RepoHandle } from '../../../src/core/core';
import { createGitExecutor, type GitExecutor } from '../../../src/core/git/executor';
import { OperationQueue } from '../../../src/core/ops/operationQueue';
import { applyPatchFile, type ApplyPatchResult } from '../../../src/rewrite/patch/applyPatch';
import { contentsOf, unchangedSince } from '../../../src/rewrite/patch/worktreeContents';
import { FixtureRepo } from '../../fixtures/fixtureRepo';

let fixture: FixtureRepo;
let git: GitExecutor;
let queue: OperationQueue;
let repo: RepoHandle;
let base = '';
let change = '';

const lines = (n: number, put: Readonly<Record<number, string>> = {}): string =>
  Array.from({ length: n }, (_, i) => `${put[i + 1] ?? i + 1}\n`).join('');
const write = (rel: string, content: string): void => fs.writeFileSync(path.join(fixture.root, rel), content);
const read = (rel: string): string => fs.readFileSync(path.join(fixture.root, rel), 'utf8');
const status = (): string => fixture.git('status', '--porcelain').trimEnd();

/** The change's own patch of `touches`, applied as the log's two items apply it. */
async function apply(touches: readonly string[], reverse = false): Promise<ApplyPatchResult> {
  const patch = path.join(fixture.root, '.git', 'test.patch');
  fixture.git('diff', '--binary', '--full-index', '-M', `--output=${patch}`, base, change, '--', ...touches);
  return applyPatchFile(repo, patch, { worktreeFirst: true, reverse, touches });
}

beforeAll(async () => {
  fixture = FixtureRepo.create();
  base = fixture.commit('Base', { 'a.txt': lines(30), 'gone.txt': 'g\n', 'old.txt': lines(9) });
  fixture.git('rm', '-q', 'gone.txt');
  fixture.git('mv', 'old.txt', 'new.txt');
  change = fixture.commit('Change', { 'a.txt': lines(30, { 5: 'five' }), 'added.txt': 'n\n' });
  const found = await createGitExecutor({});
  if (!found) throw new Error('git missing');
  git = found;
  queue = new OperationQueue(fixture.root, git);
  repo = { root: fixture.root, queue } as unknown as RepoHandle;
});
afterAll(() => {
  queue.dispose();
  fixture.dispose();
});

/** The branch the change is applied to. */
const on = (sha: string): void => {
  fixture.git('checkout', '-q', '-f', '--detach', sha);
  fixture.git('clean', '-fdq');
};

describe('cherry-picking what is there already (POST-P14fc)', () => {
  beforeEach(() => on(change));

  it('an edited file: nothing is written, and it says so', async () => {
    expect((await apply(['a.txt'])).status).toBe('already');
    expect(status()).toBe('');
  });

  it('an added file, a deleted one, a renamed one', async () => {
    expect((await apply(['added.txt'])).status).toBe('already');
    expect((await apply(['gone.txt'])).status).toBe('already');
    expect((await apply(['old.txt', 'new.txt'])).status).toBe('already');
    expect(status()).toBe('');
  });

  it('a file with an edit of its own not staged, which git would not merge', async () => {
    const mine = lines(30, { 5: 'five', 20: 'mine' });
    write('a.txt', mine);
    expect((await apply(['a.txt'])).status).toBe('already');
    expect(read('a.txt')).toBe(mine);
    expect(status()).toBe(' M a.txt');
  });

  it('the line changed again since: a conflict, as before, not `already`', async () => {
    fixture.commit('Again', { 'a.txt': lines(30, { 5: 'FIVE' }) });
    const res = await apply(['a.txt']);
    expect(res.status).toBe('conflicts');
    expect(res.rejected).toEqual(['a.txt']);
    expect(read('a.txt')).toContain('<<<<<<<');
  });

  it('undone since: it is applied again', async () => {
    fixture.commit('Undo', { 'a.txt': lines(30) });
    const res = await apply(['a.txt']);
    expect(res.status).toBe('applied');
    expect(res.unchanged).toBeUndefined();
    expect(read('a.txt')).toBe(lines(30, { 5: 'five' }));
  });
});

describe('cherry-picking onto a branch without it', () => {
  beforeEach(() => on(base));

  it('one of two files has it: the other is changed, and only that one counts', async () => {
    fixture.commit('Half', { 'a.txt': lines(30, { 5: 'five' }) });
    const res = await apply(['a.txt', 'added.txt']);
    expect(res.status).toBe('applied');
    expect(res.unchanged).toEqual(['a.txt']);
    expect(read('added.txt')).toBe('n\n');
  });

  it('a file git merges, which did not have it, is changed', async () => {
    fixture.commit('Beside', { 'a.txt': lines(30, { 3: 'three' }) });
    const res = await apply(['a.txt']);
    expect(res.status).toBe('applied');
    expect(res.unchanged).toBeUndefined();
    expect(read('a.txt')).toBe(lines(30, { 3: 'three', 5: 'five' }));
  });

  it('a file git cannot merge and that lacks it fails, with git’s reason', async () => {
    write('a.txt', lines(30, { 4: 'mine' }));
    const res = await apply(['a.txt']);
    expect(res.status).toBe('failed');
    expect(res.reason).toContain('a.txt');
    expect(read('a.txt')).toBe(lines(30, { 4: 'mine' }));
  });
});

describe('reverting', () => {
  it('a change the branch does not have: nothing is written, and it says so', async () => {
    on(base);
    expect((await apply(['a.txt'], true)).status).toBe('already');
    expect((await apply(['added.txt'], true)).status).toBe('already');
    expect((await apply(['gone.txt'], true)).status).toBe('already');
    expect((await apply(['old.txt', 'new.txt'], true)).status).toBe('already');
    expect(status()).toBe('');
  });

  it('a change it has is undone', async () => {
    on(change);
    expect((await apply(['a.txt'], true)).status).toBe('applied');
    expect(read('a.txt')).toBe(lines(30));
  });
});

describe('without `touches`', () => {
  it('nothing is compared: git’s word is taken, as Apply Patch takes it', async () => {
    on(change);
    const patch = path.join(fixture.root, '.git', 'test.patch');
    fixture.git('diff', '--full-index', `--output=${patch}`, base, change, '--', 'a.txt');
    expect((await applyPatchFile(repo, patch, { worktreeFirst: true })).status).toBe('applied');
  });
});

describe('contentsOf', () => {
  it('is git’s content: a line ending git leaves out is no change; a file gone or a folder is told apart', async () => {
    on(base);
    fixture.git('config', 'core.autocrlf', 'true');
    try {
      write('a.txt', 'x\ny\n');
      const before = await contentsOf(git, fixture.root, ['a.txt', 'gone.txt', 'nope.txt', 'nope/in.txt', '.git']);
      expect(before.get('nope.txt')).toBe(before.get('nope/in.txt'));
      expect(before.get('.git')).toBeUndefined();
      write('a.txt', 'x\r\ny\r\n');
      fs.rmSync(path.join(fixture.root, 'gone.txt'));
      const now = await contentsOf(git, fixture.root, [...before.keys()]);
      expect(unchangedSince(before, now)).toEqual(['a.txt', 'nope.txt', 'nope/in.txt']);
      expect(now.get('gone.txt')).toBe(now.get('nope.txt'));
    } finally {
      fixture.git('config', 'core.autocrlf', 'false');
    }
  });
});
