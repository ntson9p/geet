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
 */
import type { RepoHandle } from '../core/core';
import type { RefInfo } from '../core/model/refs';
import { parseNameStatusZ } from '../branches/parsing';
import type { CommitFileDto, HistoryCommitDto, HistoryRowsDto } from '../shared/protocol';
import {
  branchNamed,
  createdFrom,
  firstParentArgs,
  HISTORY_NESTED_MAX,
  HISTORY_PAGE,
  isTrunk,
  parseCount,
  parseHistoryRows,
  parseReflog,
  REFLOG_FORMAT,
  resolveBase,
  switchedFrom,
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
}

export interface HistoryRead {
  readonly rows: HistoryCommitDto[];
  readonly more: boolean;
  readonly base?: { readonly ref: RefInfo; readonly auto: boolean; readonly own: number };
  readonly unpushed: number;
}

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

  /** The rows from the tip, `want` of them, with the base and the counts. */
  async read(target: HistoryTarget, want: number): Promise<HistoryRead> {
    const { repo } = target;
    const tip = revOf(target);
    const pageRead = this.page(repo, firstParentArgs([tip], want + 1), target.hide);
    const unpushedRead = this.unpushedOf(target);
    const base = await this.baseOf(target);
    const [page, own, unpushed] = await Promise.all([
      pageRead,
      base === undefined
        ? Promise.resolve(undefined)
        : base.ref.sha === target.ref?.sha
          ? Promise.resolve(0)
          : this.count(repo, ['rev-list', '--count', '--first-parent', tip, `^${base.ref.fullName}`, '--']),
      unpushedRead,
    ]);
    const rows = page.slice(0, want);
    return {
      rows,
      more: page.length > want,
      ...(base !== undefined && own !== undefined ? { base: { ref: base.ref, auto: base.auto, own } } : {}),
      unpushed,
    };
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
      firstParentArgs([upstream.fullName], HISTORY_NESTED_MAX + 1, { not: [revOf(target)] }),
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
    return out === undefined ? [] : parseHistoryRows(out, hide);
  }

  private async count(repo: RepoHandle, args: string[]): Promise<number | undefined> {
    const out = await this.run(repo, 'history count', args);
    return out === undefined ? undefined : parseCount(out);
  }

  /**
   * How many of the first rows are not pushed: not on the upstream, or, for a
   * branch with none, on no remote at all. None for a remote branch, a tag or a
   * detached HEAD, and none in a repository with no remote.
   */
  private async unpushedOf(target: HistoryTarget): Promise<number> {
    const { repo, ref } = target;
    if (ref?.type !== 'head') return 0;
    const upstream = upstreamRef(target);
    if (upstream !== undefined) {
      if (ref.ahead === 0) return 0;
      return (await this.count(repo, ['rev-list', '--count', '--first-parent', ref.fullName, `^${upstream.fullName}`, '--'])) ?? 0;
    }
    if (!repo.model.snapshot.refs.some((r) => r.type === 'remote')) return 0;
    return (
      (await this.count(repo, ['rev-list', '--count', '--first-parent', ref.fullName, '--not', '--remotes', '--'])) ?? 0
    );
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
  private async runOrThrow(repo: RepoHandle, label: string, args: string[]): Promise<string> {
    const res = await repo.queue.enqueue({
      label,
      kind: 'read',
      run: (git, token) =>
        git.exec(repo.root, args, { structured: true, noOptionalLocks: true, allowNonZeroExit: true, token }),
    });
    if (res.exitCode === 0) return res.stdout;
    if (args[1] === '-g') return '';
    throw new Error(res.stderr);
  }
}

/** The ref a local branch tracks, as the snapshot has it; none when it is gone. */
export function upstreamRef(target: Pick<HistoryTarget, 'repo' | 'ref'>): RefInfo | undefined {
  const { ref } = target;
  if (ref?.type !== 'head' || ref.upstream === undefined || ref.upstreamGone === true) return undefined;
  return target.repo.model.snapshot.refs.find((r) => r.type === 'remote' && r.name === ref.upstream);
}
