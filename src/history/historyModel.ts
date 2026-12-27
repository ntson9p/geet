/**
 * POST-P14en — the History panel's facts, worked out from git's words. Free of
 * `vscode`, so it is unit-tested.
 *
 * The panel shows one branch's story, newest first: `git log --first-parent`,
 * which at each merge stays on the branch that received it. Commits a merge
 * brought in are not in the list; they sit under the merge's row. So a commit
 * that landed on main after the branch left it can never appear among the
 * branch's own, which is what VS Code's graph (its "Auto" setting) does: it
 * draws the branch, its upstream and a guessed base together, and orders all
 * their commits as one.
 *
 * **The base** is the branch this one started from. The divider goes where the
 * branch's own commits end. It is, in this order:
 * 1. the branch the user picked for it (the divider's `▾`);
 * 2. none, for the main branch itself (or a branch tracking it);
 * 3. the branch it was created from: its reflog's first entry,
 *    `branch: Created from <x>`, or for `Created from HEAD` (`checkout -b`,
 *    `switch -c`) the branch HEAD left to go to it at that moment. VS Code takes
 *    the last time HEAD came to the branch, so a later switch from another
 *    branch changes its guess.
 * 4. the main branch: `origin/HEAD`'s, else `origin/main`, `origin/master`,
 *    `main`, `master` (the Branches panel's `mainBranchOf`).
 */
import { parseDecorations } from '../core/git/parsers/logFormat';
import type { RefInfo } from '../core/model/refs';
import type { HistoryCommitDto, HistoryRefDto } from '../shared/protocol';
import { trackedAmong, type Tracking } from '../shared/trackedBranch';

/** A page of rows; the panel asks for more as it is scrolled. */
export const HISTORY_PAGE = 100;
/** Most rows a refresh keeps loaded, however far the list was scrolled. */
export const HISTORY_MAX_WANT = 2000;
/** Most commits listed under a merge, or as incoming; the Log shows the rest. */
export const HISTORY_NESTED_MAX = 200;

/** 7 fields: H P an ae at D s. */
export const HISTORY_FIELDS = '%H%x00%P%x00%an%x00%ae%x00%at%x00%D%x00%s';
/** The fields, then the record separator. */
export const HISTORY_FORMAT = `${HISTORY_FIELDS}%x1e`;

/**
 * `git log` for `count` commits along the first parents of `revs` (and none
 * reachable from `not`), newest first. `skipFirst` leaves out the first commit
 * (a page that goes on from the last row shown).
 */
export function firstParentArgs(
  revs: readonly string[],
  count: number,
  opts: { readonly not?: readonly string[]; readonly skipFirst?: boolean } = {},
): string[] {
  return [
    'log',
    '--first-parent',
    '--decorate=full',
    '--no-color',
    `--format=${HISTORY_FORMAT}`,
    `--max-count=${count}`,
    ...(opts.skipFirst === true ? ['--skip=1'] : []),
    ...revs,
    ...(opts.not ?? []).map((r) => `^${r}`),
    '--',
  ];
}

/**
 * The rows of `firstParentArgs`' output. `hide` holds the short names the row
 * should not repeat: the branch shown and its upstream. `tracking` says which
 * branches are one label with their remote copy. `withBody`: the rest of each
 * message follows its subject (`filteredArgs`).
 */
export function parseHistoryRows(
  stdout: string,
  hide: ReadonlySet<string> = new Set(),
  tracking: Tracking = NO_TRACKING,
  withBody = false,
): HistoryCommitDto[] {
  const rows: HistoryCommitDto[] = [];
  for (const frame of stdout.split('\x1e')) {
    const record = frame.replace(/^\r?\n/u, '');
    if (record.length === 0) continue;
    const f = record.split('\0');
    if (f.length < 7) continue;
    const sha = f[0]!;
    if (!/^[0-9a-f]{40,64}$/u.test(sha)) continue;
    const date = Number.parseInt(f[4]!, 10);
    const refs = refsOf(f[5]!, hide, tracking);
    const body = withBody ? bodyOf(f.slice(7).join('\0')) : undefined;
    rows.push({
      sha,
      parents: f[1]!.length > 0 ? f[1]!.split(' ') : [],
      author: f[2]!,
      authorEmail: f[3]!,
      date: Number.isFinite(date) ? date : 0,
      subject: (withBody ? f[6]! : f.slice(6).join('\0')).replace(/\r?\n$/u, ''),
      ...(refs.length > 0 ? { refs } : {}),
      ...(body !== undefined ? { body } : {}),
    });
  }
  return rows;
}

const NO_TRACKING: Tracking = { upstreams: new Map(), remotes: [] };

/** Which remote branch each local one tracks, and the remotes there are. */
export function trackingOf(refs: readonly RefInfo[]): Tracking {
  const upstreams = new Map<string, string>();
  const remotes = new Set<string>();
  for (const ref of refs) {
    if (ref.type === 'head' && ref.upstream !== undefined) upstreams.set(ref.name, ref.upstream);
    if (ref.type === 'remote' && ref.remote !== undefined) remotes.add(ref.remote);
  }
  return { upstreams, remotes: [...remotes] };
}

function refsOf(raw: string, hide: ReadonlySet<string>, tracking: Tracking): HistoryRefDto[] {
  if (raw.length === 0) return [];
  const out: HistoryRefDto[] = [];
  for (const d of parseDecorations(raw.split(', ')).decorations) {
    if (d.type === 'head' || hide.has(d.name)) continue;
    out.push({ name: d.name, type: d.type === 'tag' ? 'tag' : d.type === 'remote-branch' ? 'remote' : 'branch' });
  }
  // A branch and its remote copy at the same commit are one label, as in the Log (POST-P14fb).
  const here = out.flatMap((r) => (r.type === 'remote' ? [r.name] : []));
  const taken = new Set<string>();
  const branches = out.flatMap((r): HistoryRefDto[] => {
    const tracked = r.type === 'branch' ? trackedAmong(r.name, here, tracking) : undefined;
    if (tracked !== undefined) taken.add(tracked.name);
    return r.type === 'tag' ? [] : [tracked !== undefined ? { ...r, tracked } : r];
  });
  // Tags first: a release is what a reader looks for; then branches, as git lists them.
  return [
    ...out.filter((r) => r.type === 'tag'),
    ...branches.filter((r) => r.type !== 'remote' || !taken.has(r.name)),
  ];
}

/** How much of a message the page is given to show where it matched. */
const BODY_MAX = 4000;

/** A message's body as the page gets it; none for an empty one. */
function bodyOf(raw: string): string | undefined {
  const body = raw.trim().slice(0, BODY_MAX);
  return body.length > 0 ? body : undefined;
}

/** `rev-list --count`'s answer, or undefined. */
export function parseCount(stdout: string): number | undefined {
  const n = Number.parseInt(stdout.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

// ---------------------------------------------------------------------------
// The base
// ---------------------------------------------------------------------------

/** Reflog entries, read with `--format=%gd%x00%gs --date=unix`. */
export const REFLOG_FORMAT = '%gd%x00%gs';

export interface ReflogEntry {
  /** Unix seconds. */
  readonly time: number;
  readonly subject: string;
}

/** `git log -g` output, newest first: `name@{<unix>}\0<subject>` per line. */
export function parseReflog(stdout: string): ReflogEntry[] {
  const out: ReflogEntry[] = [];
  for (const line of stdout.split('\n')) {
    const nul = line.indexOf('\0');
    if (nul === -1) continue;
    const time = /@\{(\d+)\}$/u.exec(line.slice(0, nul))?.[1];
    if (time === undefined) continue;
    out.push({ time: Number.parseInt(time, 10), subject: line.slice(nul + 1).replace(/\r$/u, '') });
  }
  return out;
}

/**
 * What a branch's reflog (newest first) says it was made from, and when:
 * its oldest entry, `branch: Created from <x>`. Undefined when the reflog no
 * longer goes back that far, or the branch came from a clone or a fetch.
 */
export function createdFrom(entries: readonly ReflogEntry[]): { readonly from: string; readonly time: number } | undefined {
  const oldest = entries[entries.length - 1];
  if (oldest === undefined) return undefined;
  const from = /^branch: Created from (.+)$/u.exec(oldest.subject)?.[1]?.trim();
  return from !== undefined && from.length > 0 ? { from, time: oldest.time } : undefined;
}

/** How far apart, in seconds, a branch's creation and HEAD's move to it can be and still be one gesture. */
const SAME_GESTURE_S = 2;

/**
 * The branch HEAD left to go to `branch` when it was made there (`checkout -b`,
 * `switch -c`): in HEAD's reflog (newest first), the oldest
 * `checkout: moving from <x> to <branch>` made with the branch. A later one is
 * a switch, which says nothing about where the branch began.
 */
export function switchedFrom(
  headEntries: readonly ReflogEntry[],
  branch: string,
  createdAt: number,
): string | undefined {
  for (let i = headEntries.length - 1; i >= 0; i--) {
    const e = headEntries[i]!;
    const m = /^checkout: moving from (\S+) to (\S+)$/u.exec(e.subject);
    if (m === null || m[2] !== branch) continue;
    // A branch of the same name, deleted since.
    if (e.time < createdAt - SAME_GESTURE_S) continue;
    return e.time <= createdAt + SAME_GESTURE_S ? m[1] : undefined;
  }
  return undefined;
}

/** A revision the reflog names, as a branch: `main`, `origin/main`; anything else (a sha, `HEAD~2`) is none. */
export function branchNamed(name: string | undefined, refs: readonly RefInfo[]): RefInfo | undefined {
  if (name === undefined) return undefined;
  const short = name.replace(/^refs\/(heads|remotes)\//u, '');
  if (short === 'HEAD' || /[~^@:]/u.test(short)) return undefined;
  return (
    refs.find((r) => r.type === 'head' && r.name === short) ??
    refs.find((r) => r.type === 'remote' && r.name === short && r.symrefTarget === undefined)
  );
}

/** Whether `ref` is the main branch: the one `main` names, or a local branch of it. */
export function isTrunk(ref: RefInfo, main: RefInfo | undefined): boolean {
  if (main === undefined) return false;
  if (ref.fullName === main.fullName) return true;
  if (ref.type !== 'head' || main.type !== 'remote') return false;
  if (ref.upstream === main.name) return true;
  // `main` of `origin/main`, with no upstream set.
  return ref.upstream === undefined && main.name.slice(main.name.indexOf('/') + 1) === ref.name;
}

export interface BaseInputs {
  readonly ref: RefInfo | undefined;
  readonly refs: readonly RefInfo[];
  /** The main branch's short name (`mainBranchOf`). */
  readonly main: string | undefined;
  /** The full name the user picked for this branch, if any. */
  readonly picked: string | undefined;
  /** What the reflog says the branch came from (`createdFrom`, then `switchedFrom`). */
  readonly createdFrom: string | undefined;
}

/** The base, and whether it was worked out rather than picked; none for the main branch itself. */
export function resolveBase(input: BaseInputs): { readonly ref: RefInfo; readonly auto: boolean } | undefined {
  const { ref, refs } = input;
  const differs = (b: RefInfo | undefined): b is RefInfo => b !== undefined && b.fullName !== ref?.fullName;
  const picked = input.picked !== undefined ? refs.find((r) => r.fullName === input.picked) : undefined;
  if (differs(picked)) return { ref: picked, auto: false };
  const main = branchNamed(input.main, refs);
  if (ref !== undefined && isTrunk(ref, main)) return undefined;
  const from = branchNamed(input.createdFrom, refs);
  if (differs(from)) return { ref: from, auto: true };
  return differs(main) ? { ref: main, auto: true } : undefined;
}

/** The short names a row should not repeat: the branch shown and its upstream. */
export function hiddenNames(ref: RefInfo | undefined): Set<string> {
  const out = new Set<string>();
  if (ref === undefined) return out;
  out.add(ref.name);
  if (ref.upstream !== undefined) out.add(ref.upstream);
  return out;
}

/**
 * How many rows to read for a page that has `want` loaded: never fewer than a
 * page, never more than `HISTORY_MAX_WANT`.
 */
export function clampWant(want: unknown): number {
  const n = typeof want === 'number' && Number.isFinite(want) ? Math.floor(want) : 0;
  return Math.min(HISTORY_MAX_WANT, Math.max(HISTORY_PAGE, n));
}
