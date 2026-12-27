/**
 * POST-P14en — the History panel's rows, from what the host sent and what the
 * user unfolded. Pure, so it is unit-tested.
 *
 * The list is a tree one row per line, every row the same height (the list
 * windows by it):
 *
 *   ▸ ↓ 3 incoming from origin/login          Pull     (folded; its commits under it)
 *   ▸ ↑ Fix token refresh             you   2m        (not pushed)
 *   ▸   Merge main into login         you   1d        (a merge: its commits under it)
 *   ▸   Add login form                you   2d        (a commit: its files under it)
 *   ── Branched from main · 3d ▾ ──                    (where its own commits end)
 *   ▸   Merge pull request #41        Ana   3d
 *       Loading more…                                  (more as it is scrolled)
 *
 * With View Options ▸ Merge Commits off (POST-P14et) the host's rows are a flat
 * list: no merge has a row, and the commits it brought in are in its place.
 * With a filter on (POST-P14eu) they are the commits that match.
 */
import type {
  CommitFileDto,
  HistoryCommitDto,
  HistoryRefDto,
  HistoryRowsDto,
  HistoryStateDto,
  HistoryViewDto,
} from '../../../src/shared/protocol';
import { pairName } from '../../../src/shared/trackedBranch';

/** One row's height, in pixels. */
export const ROW_HEIGHT = 22;
/** How far a level is indented, in pixels. */
export const INDENT = 12;

/** Something read when a row unfolds. */
export type Loaded<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'done'; readonly value: T }
  | { readonly status: 'failed' };

export type HistoryRow =
  | {
      readonly kind: 'incoming';
      readonly id: string;
      readonly depth: 0;
      readonly count: number;
      readonly from: string;
      readonly action: 'pull' | 'update';
      readonly expanded: boolean;
    }
  | {
      readonly kind: 'commit';
      readonly id: string;
      readonly depth: number;
      readonly commit: HistoryCommitDto;
      readonly unpushed: boolean;
      readonly expanded: boolean;
      /** The row it is listed under; none at the top level. */
      readonly parent?: string;
    }
  | {
      readonly kind: 'file';
      readonly id: string;
      readonly depth: number;
      readonly sha: string;
      readonly file: CommitFileDto;
      readonly files: readonly CommitFileDto[];
      readonly parent: string;
      /** Of a commit under the incoming row, however deep. */
      readonly incoming?: true;
    }
  | {
      readonly kind: 'divider';
      readonly id: string;
      readonly depth: 0;
      readonly base: string;
      readonly own: number;
      readonly auto: boolean;
      /** When the branch left its base: the first commit below's date. Not told in a flat list. */
      readonly date?: number;
      /** Merge commits are left out, so of them the divider says nothing. */
      readonly flat?: true;
      /** It parts the commits a filter found. */
      readonly filtered?: true;
    }
  | { readonly kind: 'loading'; readonly id: string; readonly depth: number; readonly parent?: string }
  | { readonly kind: 'notice'; readonly id: string; readonly depth: number; readonly text: string; readonly parent?: string }
  | { readonly kind: 'more'; readonly id: string; readonly depth: 0 };

export const INCOMING_ID = 'incoming';
export const DIVIDER_ID = 'divider';
export const MORE_ID = 'more';

export const commitId = (sha: string): string => `c:${sha}`;
export const fileId = (sha: string, path: string): string => `f:${sha}:${path}`;

export interface RowsInput {
  readonly state: HistoryStateDto | undefined;
  /** The first-page rows and every page loaded after them. */
  readonly rows: readonly HistoryCommitDto[];
  readonly more: boolean;
  readonly expanded: ReadonlySet<string>;
  /** What each merge brought in, by the merge's sha. */
  readonly merged: ReadonlyMap<string, Loaded<HistoryRowsDto>>;
  /** Each commit's files, by its sha. */
  readonly files: ReadonlyMap<string, Loaded<readonly CommitFileDto[]>>;
  readonly incoming: Loaded<HistoryRowsDto> | undefined;
  /** What the list says when a filter finds nothing. */
  readonly noMatch?: string;
}

export function isMerge(commit: HistoryCommitDto): boolean {
  return commit.parents.length > 1;
}

/** The rows the list shows. */
export function buildRows(input: RowsInput): HistoryRow[] {
  const { state } = input;
  const out: HistoryRow[] = [];
  if (state === undefined || state.message !== undefined) return out;

  if (state.incoming !== undefined) {
    const expanded = input.expanded.has(INCOMING_ID);
    out.push({
      kind: 'incoming',
      id: INCOMING_ID,
      depth: 0,
      count: state.incoming.count,
      from: state.incoming.from,
      action: state.incoming.action,
      expanded,
    });
    if (expanded) {
      const under: HistoryRow[] = [];
      pushLoaded(under, input, input.incoming, INCOMING_ID, 1, state.flat === true ? 'Only merge commits, which are hidden' : 'Nothing to bring in');
      for (const row of under) out.push(row.kind === 'file' ? { ...row, incoming: true } : row);
    }
  }

  // Before the first commit that is on the base too. A base with no commit in
  // common has none: its divider never shows, nothing below it being on it.
  const own = state.base?.own;
  input.rows.forEach((commit, i) => {
    if (own === i) out.push(divider(state, commit.date));
    pushCommit(out, input, commit, 0, state.flat === true ? commit.unpushed === true : i < state.unpushed, undefined);
  });
  if (input.more) out.push({ kind: 'more', id: MORE_ID, depth: 0 });
  else if (input.rows.length === 0) out.push({ kind: 'notice', id: 'empty', depth: 0, text: state.filtered === true ? (input.noMatch ?? 'No commits match') : 'No commits' });
  return out;
}

function divider(state: HistoryStateDto, date: number | undefined): HistoryRow {
  const base = state.base!;
  return {
    kind: 'divider',
    id: DIVIDER_ID,
    depth: 0,
    base: base.name,
    own: base.own,
    auto: base.auto,
    // In a flat list the first commit below may be one a merge brought in, long
    // after or before the branch left: its date says nothing.
    ...(date !== undefined && state.flat !== true ? { date } : {}),
    ...(state.flat === true ? { flat: true } : {}),
    ...(state.filtered === true ? { filtered: true } : {}),
  };
}

function pushCommit(
  out: HistoryRow[],
  input: RowsInput,
  commit: HistoryCommitDto,
  depth: number,
  unpushed: boolean,
  parent: string | undefined,
): void {
  const id = commitId(commit.sha);
  const expanded = input.expanded.has(id);
  out.push({
    kind: 'commit',
    id,
    depth,
    commit,
    unpushed,
    expanded,
    ...(parent !== undefined ? { parent } : {}),
  });
  if (!expanded) return;
  if (isMerge(commit)) {
    pushLoaded(out, input, input.merged.get(commit.sha), id, depth + 1, 'Nothing new: all in its first parent');
    return;
  }
  const files = input.files.get(commit.sha);
  if (files === undefined || files.status === 'loading') {
    out.push({ kind: 'loading', id: `l:${id}`, depth: depth + 1, parent: id });
    return;
  }
  if (files.status === 'failed') {
    out.push({ kind: 'notice', id: `n:${id}`, depth: depth + 1, text: 'Could not read its files', parent: id });
    return;
  }
  if (files.value.length === 0) {
    out.push({ kind: 'notice', id: `n:${id}`, depth: depth + 1, text: 'No files changed', parent: id });
    return;
  }
  for (const file of files.value) {
    out.push({
      kind: 'file',
      id: fileId(commit.sha, file.path),
      depth: depth + 1,
      sha: commit.sha,
      file,
      files: files.value,
      parent: id,
    });
  }
}

/** A folded row's commits, once read: a merge's, or the incoming ones. */
function pushLoaded(
  out: HistoryRow[],
  input: RowsInput,
  loaded: Loaded<HistoryRowsDto> | undefined,
  parent: string,
  depth: number,
  emptyText: string,
): void {
  if (loaded === undefined || loaded.status === 'loading') {
    out.push({ kind: 'loading', id: `l:${parent}`, depth, parent });
    return;
  }
  if (loaded.status === 'failed') {
    out.push({ kind: 'notice', id: `n:${parent}`, depth, text: 'Could not read them', parent });
    return;
  }
  if (loaded.value.rows.length === 0) {
    out.push({ kind: 'notice', id: `n:${parent}`, depth, text: emptyText, parent });
    return;
  }
  for (const commit of loaded.value.rows) pushCommit(out, input, commit, depth, false, parent);
  if (loaded.value.more) {
    out.push({
      kind: 'notice',
      id: `n:${parent}`,
      depth,
      text: `Only the first ${loaded.value.rows.length}: the Log has the rest`,
      parent,
    });
  }
}

/** Whether a row folds and unfolds. */
export function isFoldable(row: HistoryRow): boolean {
  return row.kind === 'incoming' || row.kind === 'commit';
}

/** The index of the row `row` is listed under, or -1 at the top level. */
export function parentIndex(rows: readonly HistoryRow[], index: number): number {
  const row = rows[index];
  const parent = row !== undefined && 'parent' in row ? row.parent : undefined;
  if (parent === undefined) return -1;
  for (let i = index - 1; i >= 0; i--) if (rows[i]!.id === parent) return i;
  return -1;
}

/**
 * The ids still unfolded once a fold is undone: the row's own, and every row
 * under it, so unfolding it again shows it as it was first shown.
 */
export function collapse(expanded: ReadonlySet<string>, rows: readonly HistoryRow[], index: number): Set<string> {
  const next = new Set(expanded);
  const row = rows[index];
  if (row === undefined) return next;
  next.delete(row.id);
  for (let i = index + 1; i < rows.length && rows[i]!.depth > row.depth; i++) next.delete(rows[i]!.id);
  return next;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** `5m`, `3h`, `2d`, `3w`, `4mo`, `2y`. */
export function shortAge(now: number, then: number | undefined): string {
  if (then === undefined) return '';
  const s = Math.max(0, now - then);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d`;
  if (s < 86400 * 30) return `${Math.floor(s / (86400 * 7))}w`;
  if (s < 86400 * 365) return `${Math.floor(s / (86400 * 30))}mo`;
  return `${Math.floor(s / (86400 * 365))}y`;
}

/** `5 minutes ago`, `yesterday`, `3 weeks ago`. */
export function longAge(now: number, then: number): string {
  const s = Math.max(0, now - then);
  const plural = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
  if (s < 60) return 'just now';
  if (s < 3600) return plural(Math.floor(s / 60), 'minute');
  if (s < 86400) return plural(Math.floor(s / 3600), 'hour');
  const days = Math.floor(s / 86400);
  if (days === 1) return 'yesterday';
  if (days < 7) return plural(days, 'day');
  if (days < 30) return plural(Math.floor(days / 7), 'week');
  if (days < 365) return plural(Math.floor(days / 30), 'month');
  return plural(Math.floor(days / 365), 'year');
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The incoming row's words: `3 incoming from origin/login`. */
export function incomingText(count: number, from: string): string {
  return `${count} incoming from ${from}`;
}

/**
 * The divider's words: `Branched from main`, or `All in main` for a branch with
 * nothing of its own. Among the commits a filter found, `Also in main`: the
 * branch did not leave its base right there.
 */
export function dividerText(row: Extract<HistoryRow, { kind: 'divider' }>): string {
  if (row.filtered === true) return `Also in ${row.base}`;
  return row.own > 0 ? `Branched from ${row.base}` : `All in ${row.base}`;
}

/** The divider's hover: what is above it and below it, and that a click picks another base. */
export function dividerTitle(row: Extract<HistoryRow, { kind: 'divider' }>, label: string): string {
  const what =
    row.filtered === true && row.own === 0
      ? `The commits found are all on '${row.base}' too.`
      : row.own > 0
      ? `The ${plural(row.own, 'commit', 'commits')} above ${row.own === 1 ? 'is' : 'are'} on '${label}' only; the ones below are on '${row.base}' too.`
      : row.flat === true
        ? `All the commits listed are on '${row.base}' too.`
        : `Every commit of '${label}' is on '${row.base}' too.`;
  const how = row.auto ? `'${row.base}' was worked out from where '${label}' was made.` : `'${row.base}' was picked.`;
  return `${what}\n${how}\nClick to compare with another branch.`;
}

/** A label on a commit's row. */
export interface RefChip {
  readonly type: HistoryRefDto['type'];
  /** `''` draws the icon alone. */
  readonly text: string;
  /** The hover: what each is and its name, one a line. */
  readonly title: string;
}

/** Most labels with a name a row shows; the rest are counted. */
const NAMES_SHOWN = 2;

const KIND: Readonly<Record<HistoryRefDto['type'], string>> = {
  branch: 'Local branch',
  remote: 'Remote branch',
  tag: 'Tag',
};

/** What a label stands for, a line each: a branch and its remote copy are two. */
function refLines(ref: HistoryRefDto): string[] {
  return [
    `${KIND[ref.type]}: ${ref.name}`,
    ...(ref.tracked !== undefined ? [`${KIND.remote}: ${ref.tracked.name}`] : []),
  ];
}

/**
 * A row's labels: the first two names, and what the rest are, which `+2` stands
 * for. A branch and its remote copy are one, `origin & login` (POST-P14fb). With
 * Tag Names off (POST-P14es) its tags are one icon without a name, and so are its
 * branches with Branch Names off (POST-P14fb), as the Log draws them: the icons
 * come first and take no name's place. The branches' is a cloud when none of
 * them is local.
 */
export function refChips(
  refs: readonly HistoryRefDto[],
  { branchNames, tagNames }: Pick<HistoryViewDto, 'branchNames' | 'tagNames'>,
): { readonly chips: readonly RefChip[]; readonly rest: readonly string[] } {
  const isNamed = (r: HistoryRefDto): boolean => (r.type === 'tag' ? tagNames : branchNames);
  const icon = (type: RefChip['type'], of: readonly HistoryRefDto[]): RefChip[] =>
    of.length > 0 ? [{ type, text: '', title: of.flatMap(refLines).join('\n') }] : [];
  const bare = refs.filter((r) => !isNamed(r));
  const branches = bare.filter((r) => r.type !== 'tag');
  const names = refs.filter(isNamed).map(
    (r): RefChip => ({
      type: r.type,
      text: r.tracked !== undefined ? pairName(r.tracked.remote, r.name) : r.name,
      title: refLines(r).join('\n'),
    }),
  );
  return {
    chips: [
      ...icon('tag', bare.filter((r) => r.type === 'tag')),
      ...icon(branches.some((r) => r.type === 'branch') ? 'branch' : 'remote', branches),
      ...names.slice(0, NAMES_SHOWN),
    ],
    rest: names.slice(NAMES_SHOWN).map((c) => c.title),
  };
}

/** Every branch and tag at a commit, a branch's remote copy too. */
function refNames(commit: HistoryCommitDto): Array<{ readonly name: string; readonly tag: boolean }> {
  return (commit.refs ?? []).flatMap((r) => [
    { name: r.name, tag: r.type === 'tag' },
    ...(r.tracked !== undefined ? [{ name: r.tracked.name, tag: false }] : []),
  ]);
}

/** A commit row's hover; `found` is the line of its message that a filter matched. */
export function commitTitle(
  commit: HistoryCommitDto,
  now: number,
  unpushed: boolean,
  isHead: boolean,
  found?: string,
): string {
  const lines = [
    commit.subject,
    ...(found !== undefined ? ['', found] : []),
    '',
    `${commit.author} <${commit.authorEmail}>`,
    `${longAge(now, commit.date)}, ${new Date(commit.date * 1000).toLocaleString()}`,
    commit.sha.slice(0, 10),
  ];
  if (isMerge(commit)) lines.push('A merge: unfold it for the commits it brought in.');
  if (isHead) lines.push('HEAD is here.');
  if (unpushed) lines.push('Not pushed yet.');
  const names = refNames(commit);
  if (names.length > 0) lines.push(names.map((r) => r.name).join(', '));
  return lines.join('\n');
}

/** What a screen reader hears for a commit row. */
export function commitAria(commit: HistoryCommitDto, now: number, unpushed: boolean): string {
  return [
    commit.subject,
    `by ${commit.author}`,
    longAge(now, commit.date),
    ...(isMerge(commit) ? ['merge'] : []),
    ...(unpushed ? ['not pushed'] : []),
    // Its labels, which the row may show as an icon, or not at all in a narrow panel.
    ...refNames(commit).map((r) => `${r.tag ? 'tag' : 'branch'} ${r.name}`),
  ].join(', ');
}

/** A file row's parts: its name, its folder, and what happened to it. */
export function fileParts(file: CommitFileDto): { name: string; dir: string; letter: string; title: string } {
  const slash = file.path.lastIndexOf('/');
  const name = slash === -1 ? file.path : file.path.slice(slash + 1);
  const dir = slash === -1 ? '' : file.path.slice(0, slash);
  const letter = file.status.charAt(0).toUpperCase();
  const word =
    letter === 'A'
      ? 'Added'
      : letter === 'D'
        ? 'Deleted'
        : letter === 'R'
          ? `Renamed from ${file.origPath ?? ''}`
          : letter === 'C'
            ? `Copied from ${file.origPath ?? ''}`
            : letter === 'T'
              ? 'Type changed'
              : 'Modified';
  return { name, dir, letter, title: `${file.path}\n${word}` };
}

/**
 * Where row `index` of `before` is in `after`, the list read again: itself, or,
 * gone from it (a merge now hidden, an amended commit), the next row down that
 * is still there, else the next one up, else the first.
 */
export function keptIndex(before: readonly string[], index: number, after: readonly string[]): number {
  const at = new Map(after.map((id, i) => [id, i]));
  for (let i = index; i < before.length; i++) {
    const found = at.get(before[i]!);
    if (found !== undefined) return found;
  }
  for (let i = Math.min(index, before.length) - 1; i >= 0; i--) {
    const found = at.get(before[i]!);
    if (found !== undefined) return found;
  }
  return 0;
}

/** Rows loaded so far with the page after them, each commit once. */
export function appendPage(
  rows: readonly HistoryCommitDto[],
  page: readonly HistoryCommitDto[],
): HistoryCommitDto[] {
  const seen = new Set(rows.map((r) => r.sha));
  return [...rows, ...page.filter((r) => !seen.has(r.sha))];
}
