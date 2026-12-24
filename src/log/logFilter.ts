/**
 * LogFilter (P4-T1): canonical filter model → git args + cache key. Pure and
 * vscode-free; every UI surface (filter bar, file history, compare upgrade)
 * funnels through this one shape so filters always intersect.
 */

import { escapePattern, expressionArgs } from '../core/git/patterns';

export interface LogFilter {
  /** Branch/ref selection: explicit refs, all refs, or HEAD's history. */
  refs?: string[] | 'ALL' | 'HEAD';
  /** Two-branch range mode (P2-T5 upgrade): symmetric difference A...B. */
  range?: { a: string; b: string };
  /** OR within; intersects with the other filter kinds (git semantics). */
  authors?: string[];
  dateRange?: { from?: string; to?: string };
  /**
   * Repository-relative pathspecs: as typed (a glob stays a glob), or a picked
   * file's `literalPathspec` — a name like `[id].tsx` carries `:(literal)`.
   * Shown without it (`pathOfPathspec`).
   */
  paths?: string[];
  text?: { q: string; regex: boolean; matchCase: boolean };
  sort: 'topo' | 'date' | 'intelli';
  /** Single-path file-history mode: adds --follow. */
  follow?: boolean;
  /**
   * Graph Options ▸ First Parent: follow only the first parent of a merge
   * (`--first-parent`). IntelliJ makes this a graph mode that stands in for the
   * sort (`PermanentGraph.Options.FirstParent`), so while it is on `sort` is
   * kept but not applied — see `graphSort` — and comes back when it is off.
   */
  firstParent?: boolean;
  /**
   * Graph Options ▸ No Merges: hide merge commits. Not handed to git as
   * `--no-merges`: the host drops them itself, so it still sees where each
   * one led and the graph's lines run through it — see `hidesCommit`.
   */
  noMerges?: boolean;
}

/**
 * POST-P14y: **date order is the default**, as it is in IntelliJ. Topological
 * order groups a branch's commits together wherever they were made, which
 * reads well for archaeology and badly for "what happened this week" — and
 * the second question is the one the log is opened for.
 */
export const DEFAULT_FILTER: LogFilter = { refs: 'HEAD', sort: 'date' };

/**
 * True when this filter hides nothing the repository has — every commit
 * reachable from any ref is in the view.
 *
 * `sort` is excluded on purpose: it reorders the stream, it never shortens it.
 * Note that the DEFAULT filter is *not* unfiltered — `refs: 'HEAD'` shows one
 * branch's history, which is why a commit on an unmerged branch is routinely
 * absent from a log nobody thinks they have filtered.
 */
export function isUnfiltered(f: LogFilter): boolean {
  return (
    f.refs === 'ALL' &&
    f.range === undefined &&
    (f.authors === undefined || f.authors.length === 0) &&
    f.dateRange === undefined &&
    (f.paths === undefined || f.paths.length === 0) &&
    (f.text === undefined || f.text.q.length === 0) &&
    f.follow !== true &&
    f.firstParent !== true &&
    f.noMerges !== true
  );
}

/** Canonical cache key: stable field order, undefineds dropped. */
export function filterKey(f: LogFilter): string {
  const refs = f.refs === undefined ? 'HEAD' : Array.isArray(f.refs) ? [...f.refs].sort() : f.refs;
  return JSON.stringify({
    refs,
    range: f.range ? `${f.range.a}...${f.range.b}` : undefined,
    authors: f.authors ? [...f.authors].sort() : undefined,
    from: f.dateRange?.from,
    to: f.dateRange?.to,
    paths: f.paths ? [...f.paths].sort() : undefined,
    q: f.text?.q,
    rx: f.text?.regex === true,
    mc: f.text?.matchCase === true,
    sort: f.sort,
    follow: f.follow === true,
    fp: f.firstParent === true,
    nm: f.noMerges === true,
  });
}

/**
 * The filter the list is read with: the one asked for, or, while git cannot
 * read its expression, that one with the last text git could (`before`, what
 * the list was read with until now). Half an expression leaves the list as it
 * is, and the other filters go on working beside it.
 */
export function listedFilter(asked: LogFilter, refused: boolean, before: LogFilter | undefined): LogFilter {
  if (!refused) return asked;
  const listed: LogFilter = { ...asked };
  if (before?.text !== undefined) listed.text = before.text;
  else delete listed.text;
  return listed;
}

/**
 * The order the view is drawn in. First Parent replaces the sort while it is
 * on, as it does in IntelliJ, and draws in commit-date order: a first-parent
 * history has no merged-in commits for the topological orders to place.
 */
export function graphSort(f: LogFilter): LogFilter['sort'] {
  return f.firstParent === true ? 'date' : f.sort;
}

/**
 * The parents the graph draws a commit with. Under First Parent only the
 * first: `--first-parent` stops git *walking* the others, but `--parents`
 * still lists them, and a lane opened for a parent that never arrives would
 * run to the bottom of the log.
 */
export function graphParents(f: LogFilter, parents: readonly string[]): readonly string[] {
  return f.firstParent === true ? parents.slice(0, 1) : parents;
}

/**
 * Whether the host leaves this commit out of the view: a merge, under No
 * Merges. git's own `--no-merges` would hide it before the host ever saw its
 * parents, and every line waiting for it would then dangle.
 */
export function hidesCommit(f: LogFilter, parents: readonly string[]): boolean {
  return f.noMerges === true && parents.length > 1;
}

/**
 * Whether git reads `name` as a set of commits rather than one revision:
 * `a..b`, `a...b`, `a^!`, `a^@`, `a^-`. Such a name was typed into the
 * `Branch or tag` box; it is handed to git as it is, unchecked.
 */
export function isRevisionRange(name: string): boolean {
  return name.includes('..') || /\^[!@]$/u.test(name) || /\^-\d*$/u.test(name);
}

/**
 * The single revisions a filter names, each of which a repository may lack: a
 * range's two ends, or the Branch selection's names. HEAD and `All` name
 * nothing — every repository has them.
 */
export function namedRevisions(f: LogFilter): string[] {
  const names = f.range !== undefined ? [f.range.a, f.range.b] : Array.isArray(f.refs) ? f.refs : [];
  return names.filter((n) => !isRevisionRange(n));
}

/**
 * Which of `names` `git cat-file --batch-check=%(objecttype)` said are no
 * commit here. It answers one line per name, in order: `commit` for one that
 * resolves, `<name>^{commit} missing` (or `ambiguous`) for one that does not.
 * A short answer means git stopped early: the names it did not answer are
 * treated as present, so git log has the last word on them, as before.
 */
export function missingFromBatchCheck(names: readonly string[], stdout: string): string[] {
  const lines = stdout.split('\n').map((l) => l.trim());
  return names.filter((name, i) => {
    const line = lines[i];
    return line !== undefined && line.length > 0 && line !== 'commit';
  });
}

/**
 * The filter to read once the names a repository lacks are taken out, or
 * `undefined` when nothing is left to read: a range with a missing end, or a
 * Branch selection of missing names only. Reading the rest as if they were
 * not named is IntelliJ's way — and git would refuse the whole log over one
 * unknown name.
 */
export function withoutMissingRefs(f: LogFilter, missing: readonly string[]): LogFilter | undefined {
  if (missing.length === 0) return f;
  const gone = new Set(missing);
  if (f.range !== undefined) return gone.has(f.range.a) || gone.has(f.range.b) ? undefined : f;
  if (!Array.isArray(f.refs)) return f;
  const kept = f.refs.filter((r) => !gone.has(r));
  if (kept.length === f.refs.length) return f;
  return kept.length === 0 ? undefined : { ...f, refs: kept };
}

export interface LogPage {
  skip: number;
  maxCount: number;
}

/**
 * Builds the argv for one page. `--parents` keeps graph topology correct
 * under pathspec filtering (parent rewriting).
 */
/** `git rev-list --left-right --count a...b` prints the two counts on a line: `2\t3`. */
export function parseRangeCounts(output: string): { left: number; right: number } | undefined {
  const match = /^(\d+)\s+(\d+)\s*$/u.exec(output.trim());
  return match ? { left: Number(match[1]), right: Number(match[2]) } : undefined;
}

/**
 * What "All branches" reads (POST-QA): IntelliJ's `HEAD --branches --remotes`,
 * with tags. `--all` also walks `refs/stash` — every stash's WIP, index and
 * untracked commits showed up in the log as commits — and notes, prefetch and
 * backup refs. HEAD is left out while it is unborn, where git would refuse it.
 */
export function allBranchesArgs(headExists: boolean): string[] {
  return [...(headExists ? ['HEAD'] : []), '--branches', '--remotes', '--tags'];
}

export function buildLogArgs(
  f: LogFilter,
  format: string,
  page: LogPage,
  opts: {
    readonly headExists?: boolean;
    /** False for a git without Perl's regular expressions (`patterns.ts`). */
    readonly perl?: boolean;
  } = {},
): string[] {
  // Full ref names: only they tell a local `feature/x` from a remote branch.
  const args = ['log', `--format=${format}`, '--parents', '--decorate=full'];

  args.push(graphSort(f) === 'date' ? '--date-order' : '--topo-order');
  if (f.firstParent === true) args.push('--first-parent');
  // `noMerges` has no argv on purpose — see `hidesCommit`.

  if (f.range) {
    args.push('--left-right', `${f.range.a}...${f.range.b}`);
  } else if (f.refs === 'ALL') {
    args.push(...allBranchesArgs(opts.headExists !== false));
  } else if (Array.isArray(f.refs) && f.refs.length > 0) {
    args.push(...f.refs);
  }
  // refs === 'HEAD' or undefined → default HEAD history, no extra arg.

  // One kind of pattern for the authors and the text alike, said even without
  // a text: left to git it is an expression, and `dependabot[bot]` finds nobody.
  const text = f.text !== undefined && f.text.q.length > 0 ? f.text : undefined;
  const authors = f.authors ?? [];
  for (const author of authors) {
    args.push(`--author=${text?.regex === true ? escapePattern(author) : author}`);
  }
  if (f.dateRange?.from !== undefined) args.push(`--since=${f.dateRange.from}`);
  if (f.dateRange?.to !== undefined) args.push(`--until=${f.dateRange.to}`);

  if (text?.regex === true) args.push(...expressionArgs(text.q, opts.perl !== false));
  else if (text !== undefined || authors.length > 0) args.push('--fixed-strings');
  if (text !== undefined) {
    if (!text.regex) args.push(`--grep=${text.q}`);
    if (!text.matchCase) args.push('-i');
  }

  args.push(`--skip=${page.skip}`, `--max-count=${page.maxCount}`);

  if (f.follow === true && f.paths?.length === 1) {
    args.push('--follow');
  }
  if (f.paths && f.paths.length > 0) {
    // Pathspecs as the filter holds them: what was typed as "path or glob"
    // stays a pattern, and a file opened or picked was made literal where it
    // was picked (`literalPathspec`, POST-P14ck) — so nothing is added here.
    args.push('--', ...f.paths);
  }
  return args;
}
