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
import type { HistoryFilterDto } from '../../../src/shared/protocol';
import type { RefInfo } from '../../../src/core/model/refs';
import { RepositoryModel } from '../../../src/core/model/repositoryModel';
import { OperationQueue } from '../../../src/core/ops/operationQueue';
import { commitFiles } from '../../../src/history/commitFiles';
import type { FlatCursor, FlatPlan } from '../../../src/history/flatList';
import { hiddenNames } from '../../../src/history/historyModel';
import { FilterRefused, HistoryReader, upstreamRef, type HistoryTarget } from '../../../src/history/historyReader';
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

  it('labels a branch and its remote copy as one, in either list (POST-P14fb)', async () => {
    const one = [{ name: 'main', type: 'branch', tracked: { remote: 'origin', name: 'origin/main' } }];
    const fromMain = target('fromMain');
    expect((await new HistoryReader().read(fromMain, 100)).rows[0]!.refs).toEqual(one);
    expect((await new HistoryReader().readFlat({ ...fromMain, noMerges: true }, 100)).rows[0]!.refs).toEqual(one);
  }, 60_000);

  // POST-P14ex: main's commits are not on the branch's upstream then, but they are on origin/main.
  it('after a rebase onto a newer main, only what is on no remote or is the branch’s own is not pushed', async () => {
    const reader = new HistoryReader();
    /** The marked rows, the same with main or origin/main as the base, and with merges hidden. */
    const marks = async (): Promise<string[]> => {
      refreshRefs();
      const all = await Promise.all(
        ['refs/heads/main', 'refs/remotes/origin/main'].flatMap((base) => [
          reader.read(target('topic', base), 100).then((r) => subjects(r.rows.slice(0, r.unpushed))),
          reader
            .readFlat(target('topic', base), 100)
            .then((r) => subjects(r.rows.filter((row) => row.unpushed === true))),
        ]),
      );
      for (const one of all) expect(one).toEqual(all[0]);
      return all[0]!;
    };
    try {
      // topic: one commit from before the newest of main, pushed.
      fixture.git('checkout', '-q', '-b', 'topic', 'main~1');
      fixture.commit('Topic', { 'src/topic.ts': 't\n' });
      fixture.git('push', '-q', '-u', 'origin', 'topic');
      expect(await marks()).toEqual([]);

      fixture.git('rebase', '-q', 'main');
      expect(await marks()).toEqual(['Topic']);
      expect(ref('topic').ahead).toBe(2);

      // main has a commit of its own that is not pushed: on no remote, so it counts.
      fixture.checkout('main');
      fixture.commit('Main: header', { 'src/header.ts': 'h\n' });
      fixture.git('rebase', '-q', 'main', 'topic');
      expect(await marks()).toEqual(['Topic', 'Main: header']);

      // Pushed as it is now, nothing is left.
      fixture.git('push', '-q', '-f', 'origin', 'topic');
      expect(await marks()).toEqual([]);

      // Moved on to main with nothing of its own: main's pushed commit has no mark.
      fixture.git('push', '-q', '-f', 'origin', 'main~2:refs/heads/topic');
      fixture.git('reset', '-q', '--hard', 'main~1');
      expect(await marks()).toEqual([]);
      expect(ref('topic').ahead).toBe(1);
    } finally {
      fixture.git('checkout', '-q', '-f', 'main');
      fixture.git('reset', '-q', '--hard', 'origin/main');
      fixture.checkout('feature');
      fixture.git('branch', '-q', '-D', 'topic');
      fixture.git('push', '-q', 'origin', '--delete', 'topic');
      refreshRefs();
    }
  }, 60_000);

  it("lists a commit's files against its first parent, and a root commit's as added", async () => {
    expect(await commitFiles(handle, shas['Validate']!)).toEqual([{ status: 'M', path: 'src/login.ts' }]);
    expect(await commitFiles(handle, shas['Start']!)).toEqual([{ status: 'A', path: 'README.md' }]);
    expect(await commitFiles(handle, 'f'.repeat(40))).toEqual([]);
  }, 60_000);

  it('says which commits HEAD has: its own and what a merge brought in, not another branch’s (POST-P14fd)', async () => {
    const reader = new HistoryReader();
    const own = [shas['Validate']!, shas['Remember me']!, shas['Start']!];
    const other = fixture.git('rev-parse', 'fromSide').trim();
    const incoming = fixture.git('rev-parse', 'origin/feature').trim();
    expect(fixture.currentBranch()).toBe('feature');
    expect(await reader.inHead(handle, [own[0]!, other, own[1]!, incoming, own[2]!])).toEqual(own);
    expect(await reader.inHead(handle, [other])).toEqual([]);
    expect(await reader.inHead(handle, [])).toEqual([]);
    // One git does not know: it cannot say, so none is said to be there.
    expect(await reader.inHead(handle, [own[0]!, 'f'.repeat(40)])).toEqual([]);
    // HEAD elsewhere: the answer goes with it.
    const tip = fixture.git('rev-parse', 'feature').trim();
    fixture.checkout('fromSide');
    try {
      expect(await reader.inHead(handle, [tip, other, own[1]!])).toEqual([other, own[1]!]);
    } finally {
      fixture.checkout('feature');
    }
  }, 60_000);

  // ---- POST-P14et: merge commits hidden ------------------------------------------

  it('with merges hidden, lists what a merge brought in where the merge was, the divider still after its own', async () => {
    const read = await new HistoryReader().readFlat(target('feature'), 100);
    expect(subjects(read.rows)).toEqual([
      'Log in with Enter',
      'Login tests',
      'Remember me',
      'Validate',
      'Login form',
      'Add index',
      'Start',
    ]);
    expect(read.base).toMatchObject({ auto: true, own: 5 });
    expect(read.base?.ref.name).toBe('main');
    expect(read.more).toBe(false);
    expect(read.flat?.next).toBeUndefined();
  }, 60_000);

  it('with merges hidden, marks the rows not pushed themselves', async () => {
    const unpushed = async (name: string): Promise<string[]> =>
      subjects((await new HistoryReader().readFlat(target(name), 100)).rows.filter((r) => r.unpushed === true));
    expect(await unpushed('feature')).toEqual(['Log in with Enter']);
    // No upstream: what is on no remote.
    expect(await unpushed('fromSide')).toEqual(['On fromSide']);
    expect(await unpushed('main')).toEqual([]);
  }, 60_000);

  it('with merges hidden, main merged into the branch stays below the divider', async () => {
    fixture.git('branch', 'sync', shas['Add index']!);
    fixture.checkout('sync');
    const one = fixture.commit('Sync one', { 'src/sync.ts': '1\n' });
    fixture.merge('main', { noFF: true, message: 'Merge main into sync' });
    fixture.commit('Sync two', { 'src/sync.ts': '2\n' });
    fixture.checkout('feature');
    refreshRefs();
    const flat = await new HistoryReader().readFlat(target('sync', 'refs/heads/main'), 100);
    expect(subjects(flat.rows)).toEqual(['Sync two', 'Sync one', 'Main: footer', 'Add index', 'Start']);
    expect(flat.base?.own).toBe(2);
    expect(flat.rows[1]!.sha).toBe(one);
    fixture.git('branch', '-D', 'sync');
    refreshRefs();
  }, 60_000);

  it('with merges hidden, a branch at its base has nothing of its own, and one with no base has no divider', async () => {
    const same = await new HistoryReader().readFlat(target('fromMain'), 100);
    expect(same.base?.own).toBe(0);
    expect(subjects(same.rows)).toEqual(['Main: footer', 'Add index', 'Start']);
    const main = await new HistoryReader().readFlat(target('main'), 100);
    expect(main.base).toBeUndefined();
    expect(subjects(main.rows)).toEqual(['Main: footer', 'Add index', 'Start']);
  }, 60_000);

  it('with merges hidden, a base with no commit in common: every commit is its own, and the list ends there', async () => {
    fixture.git('checkout', '-q', '--orphan', 'island');
    fixture.commit('Island', { 'island.md': 'i\n' });
    fixture.git('checkout', '-q', '-f', 'feature');
    refreshRefs();
    const read = await new HistoryReader().readFlat(target('island', 'refs/heads/main'), 100);
    expect(subjects(read.rows)).toEqual(['Island']);
    expect(read.base?.own).toBe(1);
    expect(read.more).toBe(false);
    fixture.git('branch', '-D', 'island');
    refreshRefs();
  }, 60_000);

  it('with merges hidden, the incoming commits have none either', async () => {
    const incoming = await new HistoryReader().incoming({ ...target('feature'), noMerges: true });
    expect(subjects(incoming.rows)).toEqual(['Teammate']);
  }, 60_000);

  // ---- POST-P14eu: the filter ----------------------------------------------------

  const find = async (extra: Partial<HistoryFilterDto>, t = target('feature')) => {
    const read = await new HistoryReader().readFlat(t, 100, { text: '', regex: false, matchCase: false, authors: [], ...extra });
    return { subjects: subjects(read.rows), own: read.base?.own, rows: read.rows };
  };

  it('finds words anywhere in the branch, inside merges too, its own commits first', async () => {
    expect((await find({ text: 'login' })).subjects).toEqual(['Login tests', 'Login form']);
    expect((await find({ text: 'login', matchCase: true })).subjects).toEqual([]);
    expect((await find({ text: 'remember' })).subjects).toEqual(['Remember me']);
    const both = await find({ text: 'in' });
    expect(both.subjects).toEqual(['Log in with Enter', 'Login tests', 'Login form', 'Add index']);
    expect(both.own).toBe(3);
    expect(both.rows.map((r) => r.unpushed === true)).toEqual([true, false, false, false]);
  }, 60_000);

  it('a merge that matches is found, unless merges are hidden', async () => {
    expect((await find({ text: 'merge side' })).subjects).toEqual(['Merge side']);
    expect((await find({ text: 'merge side' }, { ...target('feature'), noMerges: true })).subjects).toEqual([]);
  }, 60_000);

  it('reads a regular expression, digits and all, and says why one is none', async () => {
    expect((await find({ text: '^Log(in)? \\w+', regex: true })).subjects).toEqual(['Log in with Enter', 'Login tests', 'Login form']);
    expect((await find({ text: '^Log.*(', regex: false })).subjects).toEqual([]);
    await expect(find({ text: 'a(', regex: true })).rejects.toThrow(FilterRefused);
    await expect(find({ text: 'a(', regex: true })).rejects.toThrow(/parenthesis|Unmatched/u);
  }, 60_000);

  it('finds by author, brackets in the name and all, and by both together; the body tells why', async () => {
    fixture.git('branch', 'people', shas['Add index']!);
    fixture.checkout('people');
    const by = (who: string, ...messages: string[]): void => {
      fixture.git('commit', '-q', '--allow-empty', `--author=${who}`, ...messages.flatMap((m) => ['-m', m]));
    };
    by('dependabot[bot] <49+dependabot[bot]@users.example.invalid>', 'Bump lodash (#3)', 'Fixes JIRA-77.');
    by('Ana <ana@example.invalid>', 'Tidy');
    by('Ana <ana@home.invalid>', 'Bump again');
    fixture.checkout('feature');
    refreshRefs();
    const people = target('people', 'refs/heads/main');
    const authors = await new HistoryReader().authors(people);
    const named = (name: string) => authors.find((a) => a.name === name)!;
    expect(named('Ana')).toMatchObject({ emails: expect.arrayContaining(['ana@example.invalid', 'ana@home.invalid']) as unknown, commits: 2 });
    expect((await find({ authors: [named('dependabot[bot]')] }, people)).subjects).toEqual(['Bump lodash (#3)']);
    expect((await find({ authors: [named('Ana')] }, people)).subjects.sort()).toEqual(['Bump again', 'Tidy']);
    expect((await find({ authors: [named('Ana')], text: 'bump' }, people)).subjects).toEqual(['Bump again']);
    const jira = await find({ authors: [named('Ana'), named('dependabot[bot]')], text: 'jira-\\d+', regex: true }, people);
    expect(jira.subjects).toEqual(['Bump lodash (#3)']);
    expect(jira.rows[0]!.body).toBe('Fixes JIRA-77.');
    fixture.git('branch', '-D', 'people');
    refreshRefs();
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

/**
 * A history of its own, made in one go: 260 commits on the main line, every
 * tenth a merge of two commits; `topic` leaves it 30 commits before the end
 * and has 230 commits, every tenth a merge too.
 */
describe('HistoryReader, merges hidden, page after page (real git)', () => {
  let big: FixtureRepo;
  let repo: RepoHandle;

  beforeAll(async () => {
    big = FixtureRepo.create();
    const lines: string[] = [];
    let mark = 0;
    let time = 1_700_000_000;
    const commit = (branch: string, subject: string, parents: readonly number[]): number => {
      const [from, ...merges] = parents;
      time += 60;
      lines.push(
        `commit refs/heads/${branch}`,
        `mark :${++mark}`,
        `committer Dev <dev@example.invalid> ${time} +0000`,
        `data ${Buffer.byteLength(subject)}`,
        subject,
        ...(from !== undefined ? [`from :${from}`] : []),
        ...merges.map((m) => `merge :${m}`),
        '',
      );
      return mark;
    };
    const line = (branch: string, from: number | undefined, count: number): number[] => {
      const marks: number[] = [];
      let tip = from;
      for (let i = 1; i <= count; i++) {
        if (i % 10 === 0 && tip !== undefined) {
          // Its side leaves four commits back, so its dates run beside the line's.
          const side = commit('scratch', `${branch} side ${i}a`, [marks[marks.length - 4]!]);
          tip = commit(branch, `${branch} merge ${i}`, [tip, commit('scratch', `${branch} side ${i}b`, [side])]);
        } else {
          tip = commit(branch, `${branch} ${i}`, tip === undefined ? [] : [tip]);
        }
        marks.push(tip);
      }
      return marks;
    };
    const trunk = line('trunk', undefined, 260);
    line('topic', trunk[229], 230);
    lines.push('reset refs/heads/scratch', 'from 0000000000000000000000000000000000000000', '');
    execFileSync('git', ['fast-import', '--quiet', '--force'], { cwd: big.root, input: lines.join('\n') });
    const git = await createGitExecutor({});
    if (!git) throw new Error('git missing');
    const bigModel = new RepositoryModel(big.root);
    const queue = new OperationQueue(big.root, git);
    cleanups.push(() => {
      queue.dispose();
      bigModel.dispose();
      big.dispose();
    });
    bigModel.update({
      refs: parseForEachRef(big.git('for-each-ref', `--format=${FOR_EACH_REF_FORMAT}`, ...FOR_EACH_REF_PATTERNS)),
    });
    repo = { id: big.root, root: big.root, model: bigModel, queue } as RepoHandle;
  }, 120_000);

  const bigTarget = (name: string, pickedBase?: string): HistoryTarget => {
    const r = repo.model.snapshot.refs.find((x) => x.name === name)!;
    return { repo, ref: r, pickedBase, hide: hiddenNames(r), noMerges: true };
  };
  const gitSays = (...revs: string[]): string[] =>
    big.git('log', '--no-merges', '--topo-order', '--format=%s', ...revs, '--').trim().split('\n');

  async function pages(t: HistoryTarget, want: number): Promise<{ all: string[]; own: number | undefined; sizes: number[] }> {
    const reader = new HistoryReader();
    const first = await reader.readFlat(t, want);
    const all = subjects(first.rows);
    const sizes = [first.rows.length];
    const plan: FlatPlan = first.flat!.plan;
    let at: FlatCursor | undefined = first.flat!.next;
    for (let i = 0; at !== undefined && i < 30; i++) {
      const page: { rows: Array<{ subject: string }>; next?: FlatCursor } = await reader.moreFlat(t, plan, at);
      all.push(...subjects(page.rows));
      sizes.push(page.rows.length);
      at = page.next;
    }
    return { all, own: first.base?.own, sizes };
  }

  it('lists every commit once, in the order git has for the whole history', async () => {
    const { all, sizes } = await pages(bigTarget('trunk'), 100);
    expect(all).toEqual(gitSays('trunk'));
    expect(sizes[0]).toBe(100);
  }, 60_000);

  it('finds page after page, counting its own even past the first (POST-P14eu)', async () => {
    const t = { ...bigTarget('topic', 'refs/heads/trunk'), noMerges: false };
    const filter: HistoryFilterDto = { text: '1', regex: false, matchCase: false, authors: [] };
    const reader = new HistoryReader();
    const first = await reader.readFlat(t, 40, filter);
    const all = subjects(first.rows);
    let at = first.flat!.next;
    for (let i = 0; at !== undefined && i < 30; i++) {
      const page = await reader.moreFlat(t, first.flat!.plan, at);
      all.push(...subjects(page.rows));
      at = page.next;
    }
    const says = (...revs: string[]): string[] =>
      big.git('log', '--fixed-strings', '--grep=1', '--format=%s', ...revs, '--').trim().split('\n');
    expect(first.rows.length).toBe(40);
    expect(first.base?.own).toBe(says('topic', '^trunk').length);
    expect(all).toEqual([...says('topic', '^trunk'), ...says(big.git('merge-base', 'topic', 'trunk').trim())]);
  }, 60_000);

  it("lists the branch's own first, then what it shares, whatever was loaded before", async () => {
    const expected = [...gitSays('topic', '^trunk'), ...gitSays(big.git('merge-base', 'topic', 'trunk').trim())];
    for (const want of [100, 217, 400]) {
      const { all, own } = await pages(bigTarget('topic', 'refs/heads/trunk'), want);
      expect(all).toEqual(expected);
      expect(own).toBe(gitSays('topic', '^trunk').length);
    }
  }, 60_000);
});
