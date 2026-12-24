/**
 * POST-P14en — the History panel's git reads, one repository at a time. Free of
 * `vscode`: the panel's view (`historyView.ts`) hands it the repository, the
 * ref and the base the user picked, if any.
 *
 * Every read goes along first parents only, a page at a time: `git log
 * --first-parent -n 100` costs about what git's own start-up does, however
 * long the history (on a 230 000-commit repository, as much as `git rev-parse`),
 * while a graph's `--topo-order` over several refs took 1.5 s there without a
 * commit-graph file. The counts (`rev-list --count --first-parent`) walk only
 * from the tip to where the branch meets its base or its upstream.
 *
 * With merge commits hidden the list is another one (`readFlat`, POST-P14et):
 * `flatList.ts` says how it is put together. With a filter on it is that one
 * too, of the commits that match (POST-P14eu, `historyFilter.ts`).
 */
import type { RepoHandle } from '../core/core';
import type { RefInfo } from '../core/model/refs';
import { parseNameStatusZ } from '../branches/parsing';
import type { CancelToken } from '../core/git/executor';
import { lacksPerl } from '../core/git/patterns';
import { anyToken } from '../core/util/cancellation';
import type {
  CommitFileDto,
  HistoryAuthorDto,
  HistoryCommitDto,
  HistoryFilterDto,
  HistoryRowsDto,
} from '../shared/protocol';
import { flatArgs, sharedStart, type FlatArgs, type FlatCursor, type FlatPlan } from './flatList';
import { filteredArgs, filteredCountArgs, parseAuthors, refusalOf } from './historyFilter';
import {
  branchNamed,
  createdFrom,
  firstParentArgs,
  HISTORY_MAX_WANT,
  HISTORY_NESTED_MAX,
  HISTORY_PAGE,
  isTrunk,
  parseCount,
  parseHistoryRows,
  parseReflog,
  REFLOG_FORMAT,
  resolveBase,
  switchedFrom,
  trackingOf,
} from './historyModel';
import { mainBranchOf } from '../branches/panelState';

/** What the panel shows in one repository: a ref, or HEAD when it is detached. */
export interface HistoryTarget {
  readonly repo: RepoHandle;
  /** Undefined: HEAD, detached. */
  readonly ref: RefInfo | undefined;
  /** The full name of the base the user picked for it, if any. */
  readonly pickedBase: string | undefined;
  /** The short names its rows leave out: itself and its upstream. */
  readonly hide: ReadonlySet<string>;
  /** Merge commits are hidden: what they brought in stands in their place. */
  readonly noMerges?: boolean;
}

export interface HistoryRead {
  readonly rows: HistoryCommitDto[];
  readonly more: boolean;
  readonly base?: { readonly ref: RefInfo; readonly auto: boolean; readonly own: number };
  readonly unpushed: number;
  /** A flat list's: what its next pages are read from, and where the next one starts. */
  readonly flat?: { readonly plan: FlatPlan; readonly next?: FlatCursor };
}

/** git would not search for the filter's regular expression; the message says why. */
export class FilterRefused extends Error {}

/** Most stretches of the main line read for one page: a run of merges that brought nothing shows no row. */
const STRETCHES_A_PAGE = 5;

/** The revision git reads for a target: the ref's full name, or HEAD. */
export function revOf(target: Pick<HistoryTarget, 'ref'>): string {
  return target.ref?.fullName ?? 'HEAD';
}

export class HistoryReader {
  /**
   * What each branch was made from, per repository and branch. A branch's
   * first reflog entry never changes; a branch deleted and made again is
   * dropped with `forget`.
   */
  private readonly createdFromCache = new Map<string, Promise<string | undefined>>();
  /** Who committed, per repository, as of the commit last asked about. */
  private readonly authorsCache = new Map<string, { readonly tip: string; readonly read: Promise<HistoryAuthorDto[]> }>();
  /** This git has Perl regular expressions, until it says it does not. */
  private perl = true;

  /** The rows from the tip, `want` of them, with the base and the counts. */
  async read(target: HistoryTarget, want: number): Promise<HistoryRead> {
    const { repo } = target;
    const tip = revOf(target);
    const baseRead = this.baseOf(target);
    const ownRead = baseRead.then((base) => {
      if (base === undefined) return undefined;
      if (base.ref.sha === target.ref?.sha) return 0;
      return this.count(repo, ['rev-list', '--count', '--first-parent', tip, `^${base.ref.fullName}`, '--']);
    });
    const [page, base, own, unpushed] = await Promise.all([
      this.page(repo, firstParentArgs([tip], want + 1), target.hide),
      baseRead,
      ownRead,
      this.unpushedOf(target, ownRead),
    ]);
    const rows = page.slice(0, want);
    return {
      rows,
      more: page.length > want,
      ...(base !== undefined && own !== undefined ? { base: { ref: base.ref, auto: base.auto, own } } : {}),
      unpushed,
    };
  }

  // ---- merge commits hidden (POST-P14et), or a filter on (POST-P14eu) ----------

  /**
   * The rows from the tip with merges hidden, or the ones `filter` finds, `want`
   * of them, and what the next pages need. The own commits are read while git
   * looks for where the branch meets its base; what it shares follows, a stretch
   * at a time. Rejects with `FilterRefused` for a regular expression git cannot
   * read. `token` gives up a search another one replaced.
   */
  async readFlat(target: HistoryTarget, want: number, filter?: HistoryFilterDto, token?: CancelToken): Promise<HistoryRead> {
    const { repo } = target;
    const tip = target.ref?.sha ?? repo.model.snapshot.headSha ?? 'HEAD';
    const base = await this.baseOf(target);
    const apart = base !== undefined && base.ref.sha !== tip ? base.ref.sha : undefined;
    const [shared, own, unpushed] = await Promise.all([
      apart === undefined ? [tip] : this.meet(repo, tip, apart),
      apart === undefined
        ? undefined
        : this.flatPage(target, filter, [tip], { not: [apart], count: want + 1, skip: 0 }, token),
      this.unpushedShas(target, tip, base?.ref.sha),
    ]);
    const plan: FlatPlan = {
      tip,
      ...(apart !== undefined ? { base: apart } : {}),
      shared,
      unpushed,
      ...(filter !== undefined ? { filter } : {}),
    };
    const first = own?.slice(0, want).map((row) => marked(plan, row)) ?? [];
    const ownLeft = own !== undefined && own.length > want;
    const [rest, ownCount] = await Promise.all([
      ownLeft
        ? { rows: [], next: { part: 'own', skip: want } satisfies FlatCursor }
        : this.flatRows(target, plan, sharedStart(plan), want - first.length, token),
      ownLeft ? this.countOwn(target, plan, token) : Promise.resolve(first.length),
    ]);
    return {
      rows: [...first, ...rest.rows],
      more: rest.next !== undefined,
      ...(base !== undefined && ownCount !== undefined
        ? { base: { ref: base.ref, auto: base.auto, own: ownCount } }
        : {}),
      unpushed: 0,
      flat: { plan, ...(rest.next !== undefined ? { next: rest.next } : {}) },
    };
  }

  /** The page of a flat list that goes on from `at`. */
  async moreFlat(
    target: HistoryTarget,
    plan: FlatPlan,
    at: FlatCursor,
    token?: CancelToken,
  ): Promise<{ rows: HistoryCommitDto[]; next?: FlatCursor }> {
    return this.flatRows(target, plan, at, HISTORY_PAGE, token);
  }

  /** Who committed to what is shown, you first; kept until its tip moves. */
  authors(target: HistoryTarget): Promise<HistoryAuthorDto[]> {
    const { repo } = target;
    const tip = target.ref?.sha ?? repo.model.snapshot.headSha ?? 'HEAD';
    const kept = this.authorsCache.get(repo.root);
    if (kept?.tip === tip) return kept.read;
    const setting = (name: string): Promise<string | undefined> =>
      this.run(repo, `read ${name}`, ['config', '--get', name]);
    const read = Promise.all([
      this.runOrThrow(repo, 'history authors', ['shortlog', '-s', '-n', '-e', tip, '--']),
      setting('user.name'),
      setting('user.email'),
    ]).then(([out, name, email]) =>
      parseAuthors(out, { ...(name !== undefined ? { name } : {}), ...(email !== undefined ? { email } : {}) }),
    );
    this.authorsCache.set(repo.root, { tip, read });
    read.catch(() => {
      if (this.authorsCache.get(repo.root)?.read === read) this.authorsCache.delete(repo.root);
    });
    return read;
  }

  /** One read of a flat list: every commit that is no merge, or the ones the filter finds. */
  private async flatPage(
    target: HistoryTarget,
    filter: HistoryFilterDto | undefined,
    revs: readonly string[],
    args: FlatArgs,
    token: CancelToken | undefined,
  ): Promise<HistoryCommitDto[]> {
    const { repo, hide } = target;
    if (filter === undefined) return this.page(repo, flatArgs(revs, args), hide);
    const out = await this.search(filter, token, repo, (perl) =>
      filteredArgs(revs, { filter, not: args.not, count: args.count, skip: args.skip, noMerges: target.noMerges === true, perl }),
    );
    return out === undefined ? [] : parseHistoryRows(out, hide, trackingOf(repo.model.snapshot.refs), filter.text.length > 0);
  }

  /** How many commits the branch has of its own, when a page does not hold them all. */
  private async countOwn(target: HistoryTarget, plan: FlatPlan, token: CancelToken | undefined): Promise<number | undefined> {
    const { repo } = target;
    const { filter, tip } = plan;
    const not = plan.base !== undefined ? [plan.base] : [];
    if (filter === undefined) {
      return this.count(repo, ['rev-list', '--count', '--no-merges', tip, ...not.map((r) => `^${r}`), '--']);
    }
    const out = await this.search(filter, token, repo, (perl) =>
      filteredCountArgs([tip], { filter, not, noMerges: target.noMerges === true, perl }),
    );
    return out === undefined ? undefined : shaLines(out).length;
  }

  /** A filtered read: undefined when it failed or was given up, `FilterRefused` for a pattern git cannot read. */
  private async search(
    filter: HistoryFilterDto,
    token: CancelToken | undefined,
    repo: RepoHandle,
    args: (perl: boolean) => string[],
  ): Promise<string | undefined> {
    const perl = this.perl;
    try {
      return await this.runOrThrow(repo, 'history filter', args(perl), token);
    } catch (err) {
      const words = err instanceof Error ? err.message : String(err);
      if (perl && lacksPerl(words)) {
        this.perl = false;
        return this.search(filter, token, repo, args);
      }
      const refusal = refusalOf(words, filter);
      if (refusal !== undefined) throw new FilterRefused(refusal);
      return undefined;
    }
  }

  private async flatRows(
    target: HistoryTarget,
    plan: FlatPlan,
    from: FlatCursor | undefined,
    count: number,
    token: CancelToken | undefined,
  ): Promise<{ rows: HistoryCommitDto[]; next?: FlatCursor }> {
    const rows: HistoryCommitDto[] = [];
    let at = from;
    for (let i = 0; at !== undefined && rows.length < count && i < STRETCHES_A_PAGE; i++) {
      const read: { rows: HistoryCommitDto[]; next?: FlatCursor } = await this.stretch(target, plan, at, count - rows.length, token);
      rows.push(...read.rows);
      at = read.next;
    }
    return { rows: rows.map((row) => marked(plan, row)), ...(at !== undefined ? { next: at } : {}) };
  }

  /** At most `count` rows of one part from `at` on, and where the list goes on after them. */
  private async stretch(
    target: HistoryTarget,
    plan: FlatPlan,
    at: FlatCursor,
    count: number,
    token: CancelToken | undefined,
  ): Promise<{ rows: HistoryCommitDto[]; next?: FlatCursor }> {
    const read = (revs: readonly string[], args: FlatArgs): Promise<HistoryCommitDto[]> =>
      this.flatPage(target, plan.filter, revs, args, token);
    const cut = (page: HistoryCommitDto[], more: FlatCursor, after: FlatCursor | undefined) => {
      const next = page.length > count ? more : after;
      return { rows: page.slice(0, count), ...(next !== undefined ? { next } : {}) };
    };
    if (at.part === 'own') {
      const page = await read([plan.tip], {
        not: plan.base !== undefined ? [plan.base] : [],
        count: count + 1,
        skip: at.skip,
      });
      return cut(page, { part: 'own', skip: at.skip + count }, sharedStart(plan));
    }
    const { from, to: known, skip } = at;
    const main = from[0]!;
    // The stretch's end is named to git before it is known: X~100 may not be there.
    const length = Math.max(count, HISTORY_PAGE);
    const not = known === undefined ? [`${main}~${length}`] : known === null ? [] : [known];
    const [page, to] = await Promise.all([
      read(from, { not, count: count + 1, skip, ignoreMissing: known === undefined }),
      known !== undefined ? known : this.firstParentAt(target.repo, main, length),
    ]);
    return cut(page, { part: 'shared', from, to, skip: skip + count }, to === null ? undefined : { part: 'shared', from: [to], skip: 0 });
  }

  /** The commit `n` first parents down from `rev`; `null` past the history's end. */
  private async firstParentAt(repo: RepoHandle, rev: string, n: number): Promise<string | null> {
    const out = await this.run(repo, 'history', ['rev-list', '--first-parent', `--skip=${n}`, '--max-count=1', rev, '--']);
    return shaLines(out)[0] ?? null;
  }

  /** Where two commits' histories meet: usually one commit; none when they share nothing. */
  private async meet(repo: RepoHandle, a: string, b: string): Promise<string[]> {
    return shaLines(await this.run(repo, 'history base', ['merge-base', '--all', a, b]));
  }

  /**
   * The commits not pushed: not on the upstream, or, for a branch with none, on
   * no remote. Of what the branch shares with its base, those on no remote at
   * all: main's commits, there since a rebase or a merge, are on origin/main.
   */
  private async unpushedShas(target: HistoryTarget, tip: string, base: string | undefined): Promise<Set<string>> {
    const { repo, ref } = target;
    if (ref?.type !== 'head' || !repo.model.snapshot.refs.some((r) => r.type === 'remote')) return new Set();
    const upstream = upstreamRef(target);
    if (upstream !== undefined && ref.ahead === 0) return new Set();
    const list = async (...revs: string[]): Promise<string[]> =>
      shaLines(await this.run(repo, 'history unpushed', ['rev-list', `--max-count=${HISTORY_MAX_WANT}`, ...revs, '--']));
    const nowhere = list(tip, '--not', '--remotes');
    const notThere =
      upstream !== undefined ? list(tip, `^${upstream.fullName}`, ...(base !== undefined ? [`^${base}`] : [])) : [];
    return new Set([...(await nowhere), ...(await notThere)]);
  }

  /**
   * The branch the divider compares with (see `historyModel.ts`): the one the
   * user picked, none for the main branch, the one it was made from, the main
   * branch. The reflog is read only when it can decide.
   */
  async baseOf(target: Pick<HistoryTarget, 'repo' | 'ref' | 'pickedBase'>): Promise<{ ref: RefInfo; auto: boolean } | undefined> {
    const { repo, ref } = target;
    const refs = repo.model.snapshot.refs;
    const main = mainBranchOf(refs);
    const asks =
      ref?.type === 'head' &&
      (target.pickedBase === undefined || !refs.some((r) => r.fullName === target.pickedBase)) &&
      !isTrunk(ref, branchNamed(main, refs));
    const createdFromName = asks ? await this.createdFromOf(repo, ref.name).catch(() => undefined) : undefined;
    return resolveBase({ ref, refs, main, picked: target.pickedBase, createdFrom: createdFromName });
  }

  /** The page after `after`, a row the panel shows. */
  async more(target: HistoryTarget, after: string): Promise<HistoryRowsDto> {
    const page = await this.page(
      target.repo,
      firstParentArgs([after], HISTORY_PAGE + 1, { skipFirst: true }),
      target.hide,
    );
    return { rows: page.slice(0, HISTORY_PAGE), more: page.length > HISTORY_PAGE };
  }

  /** What a merge brought in: its other parents' first parents, back to where they meet the first. */
  async merged(target: HistoryTarget, parents: readonly string[]): Promise<HistoryRowsDto> {
    const [first, ...others] = parents;
    if (first === undefined || others.length === 0) return { rows: [], more: false };
    const page = await this.page(
      target.repo,
      firstParentArgs(others, HISTORY_NESTED_MAX + 1, { not: [first] }),
      target.hide,
    );
    return { rows: page.slice(0, HISTORY_NESTED_MAX), more: page.length > HISTORY_NESTED_MAX };
  }

  /** The commits on the upstream that the branch does not have yet. */
  async incoming(target: HistoryTarget): Promise<HistoryRowsDto> {
    const upstream = upstreamRef(target);
    if (upstream === undefined) return { rows: [], more: false };
    const page = await this.page(
      target.repo,
      target.noMerges === true
        ? flatArgs([upstream.fullName], { not: [revOf(target)], count: HISTORY_NESTED_MAX + 1, skip: 0 })
        : firstParentArgs([upstream.fullName], HISTORY_NESTED_MAX + 1, { not: [revOf(target)] }),
      target.hide,
    );
    return { rows: page.slice(0, HISTORY_NESTED_MAX), more: page.length > HISTORY_NESTED_MAX };
  }

  /** A commit's changed files, against its first parent; a root commit's, all added. */
  async files(repo: RepoHandle, sha: string): Promise<CommitFileDto[]> {
    const res = await this.run(repo, 'history files', [
      'diff-tree',
      '--no-commit-id',
      '-r',
      '-z',
      '-M',
      '--name-status',
      '--root',
      sha,
      '--',
    ]);
    if (res === undefined) return [];
    return parseNameStatusZ(res).map((f) => ({
      status: f.status,
      path: f.path,
      ...(f.origPath !== undefined ? { origPath: f.origPath } : {}),
    }));
  }

  /** Forgets what is known of branches no longer in `repo`. */
  forget(repo: RepoHandle): void {
    const prefix = `${repo.root}\0`;
    const live = new Set(repo.model.snapshot.refs.filter((r) => r.type === 'head').map((r) => r.name));
    for (const key of [...this.createdFromCache.keys()]) {
      if (key.startsWith(prefix) && !live.has(key.slice(prefix.length))) this.createdFromCache.delete(key);
    }
  }

  // ---- reads -----------------------------------------------------------------

  private async page(repo: RepoHandle, args: string[], hide: ReadonlySet<string>): Promise<HistoryCommitDto[]> {
    const out = await this.run(repo, 'history', args);
    return out === undefined ? [] : parseHistoryRows(out, hide, trackingOf(repo.model.snapshot.refs));
  }

  private async count(repo: RepoHandle, args: string[]): Promise<number | undefined> {
    const out = await this.run(repo, 'history count', args);
    return out === undefined ? undefined : parseCount(out);
  }

  /**
   * How many of the first rows are not pushed: not on the upstream, or, for a
   * branch with none, on no remote at all. None for a remote branch, a tag or a
   * detached HEAD, and none in a repository with no remote.
   *
   * After a rebase onto a newer main, main's commits are not on the branch's
   * upstream either, but they are on origin/main: past the branch's `own`
   * commits only those on no remote count (POST-P14ex, as `unpushedShas` has
   * it). Down the first parents each of these sets is the first rows, so the
   * longer one is both.
   */
  private async unpushedOf(target: HistoryTarget, ownRead: Promise<number | undefined>): Promise<number> {
    const { repo, ref } = target;
    if (ref?.type !== 'head') return 0;
    const firstNotOn = (...refs: string[]): Promise<number | undefined> =>
      this.count(repo, ['rev-list', '--count', '--first-parent', ref.fullName, '--not', ...refs, '--']);
    const upstream = upstreamRef(target);
    if (upstream === undefined) {
      if (!repo.model.snapshot.refs.some((r) => r.type === 'remote')) return 0;
      return (await firstNotOn('--remotes')) ?? 0;
    }
    if (ref.ahead === 0) return 0;
    const [ahead = 0, own] = await Promise.all([firstNotOn(upstream.fullName), ownRead]);
    if (own === undefined || own >= ahead) return ahead;
    return Math.max(own, (await firstNotOn('--remotes')) ?? 0);
  }

  /**
   * What `branch` was made from: its reflog's first entry, or the branch HEAD
   * left for it then. Rejects when git could not be asked (a mutation got in
   * the way), so the next refresh asks again; an answer of none is kept.
   */
  private createdFromOf(repo: RepoHandle, branch: string): Promise<string | undefined> {
    const key = `${repo.root}\0${branch}`;
    const cached = this.createdFromCache.get(key);
    if (cached !== undefined) return cached;
    const read = (async (): Promise<string | undefined> => {
      const reflog = (rev: string): Promise<string> =>
        this.runOrThrow(repo, 'history base', ['log', '-g', `--format=${REFLOG_FORMAT}`, '--date=unix', rev, '--']);
      const created = createdFrom(parseReflog(await reflog(`refs/heads/${branch}`)));
      if (created === undefined) return undefined;
      if (created.from !== 'HEAD') return created.from;
      return switchedFrom(parseReflog(await reflog('HEAD')), branch, created.time);
    })();
    read.catch(() => this.createdFromCache.delete(key));
    this.createdFromCache.set(key, read);
    return read;
  }

  /** git's output, or undefined when it failed. */
  private async run(repo: RepoHandle, label: string, args: string[]): Promise<string | undefined> {
    try {
      return await this.runOrThrow(repo, label, args);
    } catch {
      return undefined;
    }
  }

  /**
   * git's output. A reflog git has no entries for is an empty answer, not a
   * failure: a branch made by a clone, or with `core.logAllRefUpdates` off.
   */
  private async runOrThrow(repo: RepoHandle, label: string, args: string[], giveUp?: CancelToken): Promise<string> {
    const res = await repo.queue.enqueue({
      label,
      kind: 'read',
      run: async (git, queued) => {
        const both = giveUp !== undefined ? anyToken(queued, giveUp) : undefined;
        try {
          return await git.exec(repo.root, args, {
            structured: true,
            noOptionalLocks: true,
            allowNonZeroExit: true,
            token: both?.token ?? queued,
          });
        } finally {
          both?.dispose();
        }
      },
    });
    if (res.exitCode === 0) return res.stdout;
    if (args[1] === '-g') return '';
    throw new Error(res.stderr);
  }
}

/** A flat list's row, saying itself whether it is pushed. */
function marked(plan: FlatPlan, row: HistoryCommitDto): HistoryCommitDto {
  return plan.unpushed.has(row.sha) ? { ...row, unpushed: true } : row;
}

/** The shas git printed, one a line. */
function shaLines(out: string | undefined): string[] {
  return (out ?? '').split(/\r?\n/u).filter((line) => /^[0-9a-f]{40,64}$/u.test(line));
}

/** The ref a local branch tracks, as the snapshot has it; none when it is gone. */
export function upstreamRef(target: Pick<HistoryTarget, 'repo' | 'ref'>): RefInfo | undefined {
  const { ref } = target;
  if (ref?.type !== 'head' || ref.upstream === undefined || ref.upstreamGone === true) return undefined;
  return target.repo.model.snapshot.refs.find((r) => r.type === 'remote' && r.name === ref.upstream);
}
