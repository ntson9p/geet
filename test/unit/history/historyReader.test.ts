/**
 * POST-P14en — the History panel's reads against a real repository: one
 * branch's first parents, where its own commits end, what is not pushed, what
 * is incoming, a merge's commits and a commit's files.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RepoHandle } from '../../../src/core/core';
import { createGitExecutor } from '../../../src/core/git/executor';
import { FOR_EACH_REF_FORMAT, FOR_EACH_REF_PATTERNS, parseForEachRef } from '../../../src/core/git/parsers/refs';
import type { RefInfo } from '../../../src/core/model/refs';
import { RepositoryModel } from '../../../src/core/model/repositoryModel';
import { OperationQueue } from '../../../src/core/ops/operationQueue';
import { hiddenNames } from '../../../src/history/historyModel';
import { HistoryReader, upstreamRef, type HistoryTarget } from '../../../src/history/historyReader';
import { FixtureRepo } from '../../fixtures/fixtureRepo';

const cleanups: Array<() => void> = [];
afterAll(() => {
  while (cleanups.length) cleanups.pop()?.();
});

let fixture: FixtureRepo;
let handle: RepoHandle;
let model: RepositoryModel;
const shas: Record<string, string> = {};

/** Reads the refs as the model would, ahead/behind included. */
function refreshRefs(): void {
  const out = fixture.git('for-each-ref', `--format=${FOR_EACH_REF_FORMAT}`, ...FOR_EACH_REF_PATTERNS);
  model.update({ refs: parseForEachRef(out) });
}

function ref(name: string): RefInfo {
  const found = model.snapshot.refs.find((r) => r.name === name && r.type !== 'tag');
  if (found === undefined) throw new Error(`no ref ${name}`);
  return found;
}

function target(name: string, pickedBase?: string): HistoryTarget {
  const r = ref(name);
  return { repo: handle, ref: r, pickedBase, hide: hiddenNames(r) };
}

const subjects = (rows: ReadonlyArray<{ subject: string }>): string[] => rows.map((r) => r.subject);

beforeAll(async () => {
  // main: Start, Add index. feature forks there (checkout -b), merges a side
  // branch, and is pushed; a teammate pushes one more to origin/feature; one
  // local commit is not pushed; main moves on afterwards.
  fixture = FixtureRepo.create();
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'geet-history-origin-'));
  execFileSync('git', ['init', '-q', '--bare', bare]);
  cleanups.push(() => fs.rmSync(bare, { recursive: true, force: true }));
  shas['Start'] = fixture.commit('Start', { 'README.md': '# web\n' });
  shas['Add index'] = fixture.commit('Add index', { 'src/index.ts': 'export {};\n' });
  fixture.git('remote', 'add', 'origin', bare);
  fixture.git('push', '-q', '-u', 'origin', 'main');
  fixture.branch('feature', { checkout: true });
  shas['Login form'] = fixture.commit('Login form', { 'src/login.ts': 'a\n' });
  shas['Validate'] = fixture.commit('Validate', { 'src/login.ts': 'b\n' });
  fixture.branch('side', { checkout: true });
  shas['Remember me'] = fixture.commit('Remember me', { 'src/remember.ts': 'r\n' });
  fixture.checkout('feature');
  fixture.merge('side', { noFF: true, message: 'Merge side' });
  shas['Merge side'] = fixture.head();
  shas['Login tests'] = fixture.commit('Login tests', { 'test/login.test.ts': 't\n' });
  fixture.git('push', '-q', '-u', 'origin', 'feature');
  fixture.branch('tmp', { checkout: true });
  shas['Teammate'] = fixture.commit('Teammate', { 'src/errors.ts': 'e\n' });
  fixture.git('push', '-q', 'origin', 'tmp:feature');
  fixture.checkout('feature');
  fixture.git('branch', '-D', 'tmp');
  fixture.checkout('main');
  shas['Main: footer'] = fixture.commit('Main: footer', { 'src/footer.ts': 'f\n' });
  fixture.git('push', '-q', 'origin', 'main');
  // Made from main, by name, without switching to it.
  fixture.git('branch', 'fromMain', 'main');
  // Made from side with checkout -b, one commit, never pushed.
  fixture.checkout('side');
  fixture.branch('fromSide', { checkout: true });
  shas['On fromSide'] = fixture.commit('On fromSide', { 'src/side2.ts': 's\n' });
  fixture.checkout('feature');
  shas['Log in with Enter'] = fixture.commit('Log in with Enter', { 'src/login.ts': 'c\n' });

  const git = await createGitExecutor({});
  if (!git) throw new Error('git missing');
  model = new RepositoryModel(fixture.root);
  const queue = new OperationQueue(fixture.root, git);
  cleanups.push(() => {
    queue.dispose();
    model.dispose();
    fixture.dispose();
  });
  handle = { id: fixture.root, root: fixture.root, model, queue } as RepoHandle;
  refreshRefs();
}, 120_000);

describe('HistoryReader (real git)', () => {
  it("reads a branch's first parents only: none of main's later commits, none of what a merge brought in", async () => {
    const read = await new HistoryReader().read(target('feature'), 100);
    expect(subjects(read.rows)).toEqual([
      'Log in with Enter',
      'Login tests',
      'Merge side',
      'Validate',
      'Login form',
      'Add index',
      'Start',
    ]);
    expect(read.more).toBe(false);
    expect(read.rows[2]!.parents).toEqual([shas['Validate'], shas['Remember me']]);
  }, 60_000);

  it('finds the base the branch was made from with checkout -b, and how many commits are its own', async () => {
    const read = await new HistoryReader().read(target('feature'), 100);
    expect(read.base?.ref.name).toBe('main');
    expect(read.base?.auto).toBe(true);
    expect(read.base?.own).toBe(5);
  }, 60_000);

  it('counts what is not pushed: the commits ahead of the upstream', async () => {
    expect(ref('feature').ahead).toBe(1);
    const read = await new HistoryReader().read(target('feature'), 100);
    expect(read.unpushed).toBe(1);
  }, 60_000);

  it('for a branch with no upstream, counts what is on no remote', async () => {
    const read = await new HistoryReader().read(target('fromSide'), 100);
    expect(subjects(read.rows).slice(0, 2)).toEqual(['On fromSide', 'Remember me']);
    // Remember me went to origin with feature's merge of side: only one is not pushed.
    expect(read.unpushed).toBe(1);
    expect(read.base?.ref.name).toBe('side');
    expect(read.base?.own).toBe(1);
  }, 60_000);

  it("takes `git branch x main`'s main as the base, with nothing of its own", async () => {
    const read = await new HistoryReader().read(target('fromMain'), 100);
    expect(read.base?.ref.name).toBe('main');
    expect(read.base?.own).toBe(0);
  }, 60_000);

  it('a picked base wins, and the count follows it', async () => {
    const read = await new HistoryReader().read(target('feature', 'refs/heads/side'), 100);
    expect(read.base?.ref.name).toBe('side');
    expect(read.base?.auto).toBe(false);
    // Validate and Login form are on side too.
    expect(read.base?.own).toBe(3);
  }, 60_000);

  it('has no base for the main branch', async () => {
    const read = await new HistoryReader().read(target('main'), 100);
    expect(read.base).toBeUndefined();
    expect(subjects(read.rows)).toEqual(['Main: footer', 'Add index', 'Start']);
    expect(read.unpushed).toBe(0);
  }, 60_000);

  it('reads a page at a time, going on from the last row shown', async () => {
    const reader = new HistoryReader();
    const first = await reader.read(target('feature'), 3);
    expect(subjects(first.rows)).toEqual(['Log in with Enter', 'Login tests', 'Merge side']);
    expect(first.more).toBe(true);
    const next = await reader.more(target('feature'), first.rows[2]!.sha);
    expect(subjects(next.rows)).toEqual(['Validate', 'Login form', 'Add index', 'Start']);
    expect(next.more).toBe(false);
  }, 60_000);

  it('lists what a merge brought in', async () => {
    const merge = (await new HistoryReader().read(target('feature'), 100)).rows[2]!;
    const brought = await new HistoryReader().merged(target('feature'), merge.parents);
    expect(subjects(brought.rows)).toEqual(['Remember me']);
    expect(await new HistoryReader().merged(target('feature'), [shas['Validate']!])).toEqual({ rows: [], more: false });
  }, 60_000);

  it('lists the incoming commits: on the upstream, not on the branch', async () => {
    expect(upstreamRef(target('feature'))?.name).toBe('origin/feature');
    const incoming = await new HistoryReader().incoming(target('feature'));
    expect(subjects(incoming.rows)).toEqual(['Teammate']);
    expect(await new HistoryReader().incoming(target('fromSide'))).toEqual({ rows: [], more: false });
  }, 60_000);

  it("leaves the branch's own name and its upstream's off its rows, and labels the others", async () => {
    const read = await new HistoryReader().read(target('feature'), 100);
    expect(read.rows[0]!.refs).toBeUndefined();
    const login = read.rows.find((r) => r.subject === 'Login tests')!;
    expect(login.refs).toBeUndefined();
    const start = read.rows.find((r) => r.subject === 'Add index')!;
    expect(start.refs).toBeUndefined();
    const onMain = await new HistoryReader().read(target('main'), 100);
    expect(onMain.rows[0]!.refs).toEqual([{ name: 'fromMain', type: 'branch' }]);
  }, 60_000);

  it("lists a commit's files against its first parent, and a root commit's as added", async () => {
    const reader = new HistoryReader();
    expect(await reader.files(handle, shas['Validate']!)).toEqual([{ status: 'M', path: 'src/login.ts' }]);
    expect(await reader.files(handle, shas['Start']!)).toEqual([{ status: 'A', path: 'README.md' }]);
  }, 60_000);

  it('forgets what it knew of a branch that is gone', async () => {
    const reader = new HistoryReader();
    expect((await reader.read(target('fromMain'), 100)).base?.ref.name).toBe('main');
    // Made again, from side this time.
    fixture.git('branch', '-D', 'fromMain');
    refreshRefs();
    reader.forget(handle);
    fixture.git('branch', 'fromMain', 'side');
    refreshRefs();
    const again = await reader.read(target('fromMain'), 100);
    expect(again.base?.ref.name).toBe('side');
  }, 60_000);
});
