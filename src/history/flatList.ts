/**
 * POST-P14et — the History panel's list with merge commits hidden (View
 * Options ▸ Merge Commits off). Free of `vscode` and of git: what is asked of
 * git, and where a page goes on from. `historyReader.ts` asks.
 *
 * The usual list follows first parents, and what a merge brought in is under
 * its row. With merges gone those commits need a place of their own, or the
 * work of every merged branch would vanish with the merge: they take it in the
 * list. `git log --no-merges --topo-order` puts them there, right where the
 * merge was, not among the others by date.
 *
 * **Two parts,** so the divider still holds: the branch's own commits, on it and
 * not on its base (`tip ^base`), then the commits it shares with its base, from
 * where the two meet (`git merge-base`). A commit that reached the base after
 * the branch left it is on neither side; one the branch took in by merging the
 * base is on the base too, and is listed below the divider.
 *
 * **A stretch at a time.** Topological order makes git read a history whole
 * before its first line: 1.5 s on 230 000 commits. The own part is bounded by
 * the base; the shared part is read in stretches of the main line, a hundred
 * first parents each (`X ^X~100`), with everything their merges brought in.
 * Each commit is in one stretch, the one where it first reached the main line.
 *
 * A filter's list (POST-P14eu, `historyFilter.ts`) has the same two parts. Its
 * order is git's own, which needs no stretches: the shared part is one.
 */
import type { HistoryFilterDto } from '../shared/protocol';
import { HISTORY_FORMAT } from './historyModel';

/** Where a list reads from, fixed when it is first read: its later pages are of the same commits. */
export interface FlatPlan {
  /** The commit the branch is at. */
  readonly tip: string;
  /** The base's commit; none for a list with one part. */
  readonly base?: string;
  /**
   * Where the shared part starts: the commits where the branch and its base
   * meet; the tip itself without a base; none when the two share nothing.
   */
  readonly shared: readonly string[];
  /** The commits not pushed yet. */
  readonly unpushed: ReadonlySet<string>;
  /** Only the commits that match. */
  readonly filter?: HistoryFilterDto;
}

/** Where a page goes on from. */
export type FlatCursor =
  | { readonly part: 'own'; readonly skip: number }
  | {
      readonly part: 'shared';
      /** Where the stretch starts. */
      readonly from: readonly string[];
      /** Where it ends: the first commit of the next one; `null`, the history's end; absent, not worked out yet. */
      readonly to?: string | null;
      /** How many of its commits are listed already. */
      readonly skip: number;
    };

/** The shared part from its start; none when there is none. */
export function sharedStart(plan: Pick<FlatPlan, 'shared' | 'filter'>): FlatCursor | undefined {
  if (plan.shared.length === 0) return undefined;
  return { part: 'shared', from: plan.shared, ...(plan.filter !== undefined ? { to: null } : {}), skip: 0 };
}

export interface FlatArgs {
  readonly not: readonly string[];
  readonly count: number;
  readonly skip: number;
  /** A revision may not be there (`X~100` of a shorter history): it bounds nothing then. */
  readonly ignoreMissing?: boolean;
}

/** `git log` for `count` commits that are no merges, on `revs` and none of `not`, a merge's in its place. */
export function flatArgs(revs: readonly string[], { not, count, skip, ignoreMissing }: FlatArgs): string[] {
  return [
    'log',
    '--topo-order',
    '--no-merges',
    '--decorate=full',
    '--no-color',
    `--format=${HISTORY_FORMAT}`,
    `--max-count=${count}`,
    ...(skip > 0 ? [`--skip=${skip}`] : []),
    ...(ignoreMissing === true ? ['--ignore-missing'] : []),
    ...revs,
    ...not.map((r) => `^${r}`),
    '--',
  ];
}

const SHA = '[0-9a-f]{40,64}';
const OWN = /^own:(\d{1,9})$/u;
const SHARED = new RegExp(`^shared:(${SHA}(?:,${SHA})*):(${SHA}|end|\\?):(\\d{1,9})$`, 'u');

/** A cursor as the page holds it, to send back for the next rows. */
export function encodeCursor(at: FlatCursor): string {
  if (at.part === 'own') return `own:${at.skip}`;
  return `shared:${at.from.join(',')}:${at.to === undefined ? '?' : (at.to ?? 'end')}:${at.skip}`;
}

/** What the page sent, as a cursor; undefined for anything else. */
export function decodeCursor(raw: unknown): FlatCursor | undefined {
  if (typeof raw !== 'string') return undefined;
  const own = OWN.exec(raw);
  if (own !== null) return { part: 'own', skip: Number(own[1]) };
  const shared = SHARED.exec(raw);
  if (shared === null) return undefined;
  const [, from, to, skip] = shared;
  return {
    part: 'shared',
    from: from!.split(','),
    ...(to === '?' ? {} : { to: to === 'end' ? null : to! }),
    skip: Number(skip),
  };
}
