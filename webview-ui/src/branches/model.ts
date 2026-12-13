/**
 * The Repositories and Branches panels' rows, from the host's state and a
 * panel's own view state (new-way-4). Pure: no React, no DOM, so every rule
 * is unit-tested.
 *
 * **Two lists, with several repositories** (new-way-6): the repositories' rows
 * and the branches' rows. Each was a pane of one panel; since POST-P14co each
 * is a panel of its own, so twenty repositories no longer push the branches
 * out of sight. With one repository there is nothing to split: its current
 * branch heads the one list, the Branches panel's.
 *
 * **One list for every repository.** A branch name is one row however many
 * repositories have it; the row says which of the repositories in view those
 * are (`whereOf`: `in api, web`, `in all 20`), or with Repository Dots on, a
 * dot per repository says it, and whatever the row does, it does in the
 * repositories it stands for. Narrowing the view to some repositories (the
 * scope) narrows both the rows and what they act on.
 *
 * **Where you are, then where you can go**: the repositories and what each has
 * checked out, then the branches, one kind at a time under tabs: Local, Remote
 * and Tags. The three overlap — most local branches have a remote twin — so the
 * panel shows one of them, never all three stacked.
 *
 * **Each tab has its order** (POST-P14do): Local by Recently Used (the branch
 * you are on, then the one you were on before), Name or Last Commit; Remote by
 * Name or Last Commit; Tags Newest First or by Version. The branch checked out
 * heads Local, then the starred branches, in every order (POST-P14dr, IntelliJ's
 * rule): with folders, they leave their folders for the top, by whole name, and
 * every folder starts shut. Folders are Name's alone: a date order is one list of
 * whole names, so the newest is never shut away in a folder. A row's date is
 * what its list is sorted by. Until POST-P14do a fourth tab, Recent, held the
 * starred branches and a score of how often and how lately each was switched
 * to, which the rows' dates did not explain and which left out the branch
 * checked out; Recently Used, the Local tab's first order, does its work.
 *
 * **Searching looks everywhere.** With text in the filter the tabs give way:
 * every kind holds its matches, as one flat list of whole names under a
 * heading, matched letters marked, each kind in its tab's order.
 *
 * **The Repositories panel has a filter of its own** (POST-P14cp): it lists the
 * repositories whose names match, letters marked, and nothing else. What is
 * picked, and so the branches and the Commit window, stays as it was.
 */
import type {
  BranchPanelDetailsDto,
  BranchPanelRefDto,
  BranchPanelRefKind,
  BranchPanelRepoDetailsDto,
  BranchPanelRepoDto,
  BranchPanelRole,
  BranchPanelSortKey,
  BranchPanelStateDto,
  BranchPanelTargetDto,
} from '../../../src/shared/protocol';

// ---------------------------------------------------------------------------
// Metrics — every row's height is decided here, so the list can window them.
// ---------------------------------------------------------------------------

export const ROW = 22;
export const SECTION = 26;
export const REPO = 24;
export const OPERATION = 26;
export const HINT = 44;
/** One line of a branch card. */
export const CARD_LINE = 20;
/** The card's row of buttons. */
export const CARD_BUTTONS = 30;
export const CARD_PAD = 12;
/** The tabs over the branch list. */
export const TABS = 30;

/** A heading over a kind's matches, while the filter searches every kind. */
export type SectionId = 'local' | 'remote' | 'tags';

/** The kinds of branch the list shows, one at a time. */
export type BranchTab = 'local' | 'remote' | 'tags';

/** The tabs, in the strip's order: what a tab kept from before is checked against. */
export const TAB_ORDER: readonly BranchTab[] = ['local', 'remote', 'tags'];

/** The tabs row's id: the one row the list keeps at its top once scrolled past. */
export const TABS_ID = 'tabs';

// ---------------------------------------------------------------------------
// Branch entries: one per name, across the repositories in view.
// ---------------------------------------------------------------------------

export interface Presence {
  readonly repo: BranchPanelRepoDto;
  readonly ref: BranchPanelRefDto;
}

export interface BranchEntry {
  /** `local:feature/x`, `remote:origin/main`, `tag:v1.0`. */
  readonly key: string;
  readonly kind: BranchPanelRefKind;
  readonly name: string;
  /** The repositories in view that have it, in the panel's repository order. */
  readonly presence: readonly Presence[];
  /** Roots where it is the checked-out branch. */
  readonly currentIn: readonly string[];
  readonly favorite: boolean;
  /** Merged into the main branch in every repository that has it. */
  readonly merged: boolean;
  /** Its upstream is gone in some repository. */
  readonly gone: boolean;
  /** Published nowhere: a local branch with no upstream in any repository. */
  readonly unpublished: boolean;
  /** The remote branch it tracks under another name, in the first repository where it does. */
  readonly tracksElsewhere?: string;
  readonly ahead: number;
  readonly behind: number;
  /** The newest tip's date, unix seconds. */
  readonly date?: number;
  readonly subject?: string;
  /**
   * POST-P14do, local branches: the last time HEAD was on it in any repository
   * that has it, unix seconds. Absent when no repository's reflog says.
   */
  readonly used?: number;
}

export function entryKey(kind: BranchPanelRefKind, name: string): string {
  return `${kind}:${name}`;
}

/** True when the branch is checked out everywhere it exists. */
export function isCurrentEverywhere(entry: BranchEntry): boolean {
  return entry.currentIn.length > 0 && entry.currentIn.length === entry.presence.length;
}

export function targetOf(entry: BranchEntry): BranchPanelTargetDto {
  return { kind: entry.kind, name: entry.name, roots: entry.presence.map((p) => p.repo.root) };
}

function refsOf(repo: BranchPanelRepoDto, kind: BranchPanelRefKind): readonly BranchPanelRefDto[] {
  return kind === 'local' ? repo.locals : kind === 'remote' ? repo.remotes : repo.tags;
}

/** Every distinct name of `kind` across `repos`, merged into entries. */
export function buildEntries(
  repos: readonly BranchPanelRepoDto[],
  kind: BranchPanelRefKind,
): BranchEntry[] {
  const byName = new Map<string, Presence[]>();
  for (const repo of repos) {
    for (const ref of refsOf(repo, kind)) {
      const list = byName.get(ref.name);
      if (list) list.push({ repo, ref });
      else byName.set(ref.name, [{ repo, ref }]);
    }
  }
  const out: BranchEntry[] = [];
  for (const [name, presence] of byName) out.push(toEntry(kind, name, presence));
  return out;
}

/**
 * The remote branch a local branch tracks under another name: `mine` tracking
 * `origin/develop`. A push goes there rather than to a branch of its own, which
 * is worth saying wherever the branch is shown. Undefined when it tracks its own
 * name, nothing, or something the remote has deleted.
 */
export function upstreamElsewhere(
  repo: BranchPanelRepoDto,
  name: string,
  upstream: string | undefined,
  gone: boolean | undefined,
): string | undefined {
  if (upstream === undefined || gone === true) return undefined;
  const remote = repo.remotes.find((r) => r.name === upstream)?.remote;
  const cut = remote !== undefined ? remote.length + 1 : upstream.indexOf('/') + 1;
  return upstream.slice(cut) === name ? undefined : upstream;
}

/** The remote branch of a local branch's own name, whether or not it tracks it. */
export function remoteTwin(repo: BranchPanelRepoDto, name: string): string | undefined {
  return repo.remotes.find((r) => r.remote !== undefined && r.name === `${r.remote}/${name}`)?.name;
}

function toEntry(kind: BranchPanelRefKind, name: string, presence: readonly Presence[]): BranchEntry {
  let newest: BranchPanelRefDto | undefined;
  let ahead = 0;
  let behind = 0;
  let used: number | undefined;
  for (const { ref } of presence) {
    ahead += ref.ahead ?? 0;
    behind += ref.behind ?? 0;
    if (ref.date !== undefined && (newest?.date === undefined || ref.date > newest.date)) newest = ref;
    if (ref.used !== undefined && (used === undefined || ref.used > used)) used = ref.used;
  }
  newest ??= presence[0]?.ref;
  const local = kind === 'local';
  const elsewhere = local
    ? presence
        .map((p) => upstreamElsewhere(p.repo, name, p.ref.upstream, p.ref.gone))
        .find((upstream) => upstream !== undefined)
    : undefined;
  return {
    key: entryKey(kind, name),
    kind,
    name,
    presence,
    currentIn: presence.filter((p) => p.ref.current === true).map((p) => p.repo.root),
    favorite: local && presence.some((p) => p.repo.favorites.includes(name)),
    merged: local && presence.length > 0 && presence.every((p) => p.repo.merged.includes(name)),
    gone: local && presence.some((p) => p.ref.gone === true),
    unpublished: local && presence.every((p) => p.ref.upstream === undefined),
    ...(elsewhere !== undefined ? { tracksElsewhere: elsewhere } : {}),
    ahead,
    behind,
    ...(newest?.date !== undefined ? { date: newest.date } : {}),
    ...(newest?.subject !== undefined ? { subject: newest.subject } : {}),
    ...(local && used !== undefined ? { used } : {}),
  };
}

// ---------------------------------------------------------------------------
// Orders (POST-P14do): each tab's, as its `geet.branches.*SortOrder` says
// ---------------------------------------------------------------------------

/** Newer first; an unknown time after every known one. */
function newerFirst(a: number | undefined, b: number | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  return b - a;
}

/**
 * POST-P14dr: what heads its list whatever the order, IntelliJ's rule (its
 * Branches popup and its Branches tree alike): the branch checked out, in any
 * repository in view, then the starred ones. A remote branch or a tag is
 * neither, so this is Local's.
 */
export function isPinned(entry: BranchEntry): boolean {
  return entry.currentIn.length > 0 || entry.favorite;
}

/** The branch checked out first, then the starred ones, then the rest. */
function pinnedFirst(a: BranchEntry, b: BranchEntry): number {
  return (
    (b.currentIn.length > 0 ? 1 : 0) - (a.currentIn.length > 0 ? 1 : 0) ||
    (a.favorite ? 0 : 1) - (b.favorite ? 0 : 1)
  );
}

/** Name: the branch checked out, then the starred ones, then by name, IntelliJ's order inside a level. */
export function compareEntries(a: BranchEntry, b: BranchEntry): number {
  return pinnedFirst(a, b) || a.name.localeCompare(b.name);
}

/** Last Commit: the branch checked out, then the starred ones, then the newest last commit first. */
export function compareByLastCommit(a: BranchEntry, b: BranchEntry): number {
  return pinnedFirst(a, b) || newerFirst(a.date, b.date) || a.name.localeCompare(b.name);
}

/**
 * Recently Used: the branch checked out (in any repository in view), in use
 * now; then the starred ones; then the last used first; then the ones no
 * reflog says were used, the newest last commit first.
 */
export function compareByUse(a: BranchEntry, b: BranchEntry): number {
  return (
    pinnedFirst(a, b) ||
    newerFirst(a.used, b.used) ||
    newerFirst(a.date, b.date) ||
    a.name.localeCompare(b.name)
  );
}

/** Newest First: the newest tag first, an annotated tag by when it was made. */
export function compareTags(a: BranchEntry, b: BranchEntry): number {
  return (b.date ?? 0) - (a.date ?? 0) || b.name.localeCompare(a.name);
}

/** Runs of digits, as numbers, and of everything else: `v1.10-rc.2` is `v`, 1, `.`, 10, `-rc.`, 2. */
function versionParts(name: string): Array<string | number> {
  return (name.match(/\d+|\D+/g) ?? []).map((part) => (/^\d/.test(part) ? Number(part) : part.toLowerCase()));
}

/** A run that starts a pre-release, semver's `-` and what follows: `-rc.`, `-beta`. */
function isPreRelease(part: string | number | undefined): boolean {
  return typeof part === 'string' && part.startsWith('-') && part.length > 1;
}

/**
 * Version order, lower first, as git's `version:refname` reads tags: numbers as
 * numbers (`v1.9` below `v1.10`), and a pre-release below its release (semver:
 * `v2.0.0-rc.1` below `v2.0.0`, but above `v1.9`). Pre-releases of one release
 * order by their words, then their numbers: `-alpha`, `-beta`, `-rc`.
 */
export function compareVersions(a: string, b: string): number {
  const pa = versionParts(a);
  const pb = versionParts(b);
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const x = pa[i]!;
    const y = pb[i]!;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x - y;
    // One goes on as a release (`.1`), the other as a pre-release (`-rc.1`): the release is higher.
    if (isPreRelease(x) !== isPreRelease(y)) return isPreRelease(x) ? -1 : 1;
    return String(x).localeCompare(String(y));
  }
  if (pa.length === pb.length) return a.localeCompare(b);
  // One goes on where the other ends: a pre-release is below it, anything else above.
  const longer = pa.length > pb.length ? pa : pb;
  const sign = isPreRelease(longer[Math.min(pa.length, pb.length)]) ? -1 : 1;
  return pa.length > pb.length ? sign : -sign;
}

/** Version: the highest version first; the same version, the newest first. */
export function compareTagVersions(a: BranchEntry, b: BranchEntry): number {
  return compareVersions(b.name, a.name) || newerFirst(a.date, b.date);
}

/** A tab's order, as a list builds it. */
export interface ListOrder {
  readonly compare: (a: BranchEntry, b: BranchEntry) => number;
  /** Name: folders may group the names. A date order lists whole names, newest first. */
  readonly byName: boolean;
  /** Recently Used: each row's date is when it was last used, not its last commit's. */
  readonly byUse: boolean;
}

/** Which setting each tab's order is. */
export const SORT_KEY: Readonly<Record<BranchTab, BranchPanelSortKey>> = {
  local: 'localSortOrder',
  remote: 'remoteSortOrder',
  tags: 'tagSortOrder',
};

type SortState = Pick<BranchPanelStateDto, 'localSortOrder' | 'remoteSortOrder' | 'tagSortOrder'>;

/** The order a tab is set to. */
export function sortOf(state: SortState, tab: BranchTab): string {
  return state[SORT_KEY[tab]];
}

/** How a tab's branches are listed, by its setting. */
export function listOrder(state: SortState, tab: BranchTab): ListOrder {
  const order = sortOf(state, tab);
  switch (tab) {
    case 'local':
      if (order === 'recentlyUsed') return { compare: compareByUse, byName: false, byUse: true };
      if (order === 'lastCommit') return { compare: compareByLastCommit, byName: false, byUse: false };
      return { compare: compareEntries, byName: true, byUse: false };
    case 'remote':
      if (order === 'lastCommit') return { compare: compareByLastCommit, byName: false, byUse: false };
      return { compare: compareEntries, byName: true, byUse: false };
    case 'tags':
      return { compare: order === 'version' ? compareTagVersions : compareTags, byName: false, byUse: false };
  }
}

export interface SortChoice {
  /** The setting's value. */
  readonly order: string;
  /** What the menus call it. */
  readonly label: string;
}

/** Each tab's orders, its default first, as the `⋯` menu and the sort button list them. */
export const SORT_CHOICES: Readonly<Record<BranchTab, readonly SortChoice[]>> = {
  local: [
    { order: 'recentlyUsed', label: 'Recently Used' },
    { order: 'name', label: 'Name' },
    { order: 'lastCommit', label: 'Last Commit' },
  ],
  remote: [
    { order: 'name', label: 'Name' },
    { order: 'lastCommit', label: 'Last Commit' },
  ],
  tags: [
    { order: 'newestFirst', label: 'Newest First' },
    { order: 'version', label: 'Version' },
  ],
};

/** The menus' caption over a tab's orders: `Sort Local By`, each tab has its own. */
export function sortHeading(tab: BranchTab): string {
  return `Sort ${SECTION_LABEL[tab]} By`;
}

/** The sort button's hover: what it changes, and the order now. `Sort Local By… (Recently Used)`. */
export function sortTitle(state: SortState, tab: BranchTab): string {
  const order = sortOf(state, tab);
  const label = SORT_CHOICES[tab].find((c) => c.order === order)?.label ?? order;
  return `${sortHeading(tab)}… (${label})`;
}

/** A branch row's date, and the hover that says which date it is. */
export interface RowAge {
  readonly text: string;
  readonly title: string;
}

/**
 * The date a row shows is what its list is sorted by (POST-P14do). Listed by
 * last use, when it was last used: `now` for the branch checked out, nothing
 * for one no reflog says was used. Otherwise its last commit's, as before. A
 * local branch's hover says both.
 */
export function rowAge(entry: BranchEntry, byUse: boolean, now: number): RowAge {
  const commit = entry.date !== undefined ? longAge(now, entry.date) : undefined;
  if (entry.kind !== 'local') return { text: shortAge(now, entry.date), title: commit ?? '' };
  const current = entry.currentIn.length > 0;
  const used = current
    ? 'Checked out now'
    : entry.used !== undefined
      ? `Last used ${longAge(now, entry.used)}`
      : 'Not checked out lately';
  const title = [used, ...(commit !== undefined ? [`Last commit ${commit}`] : [])].join('\n');
  if (!byUse) return { text: shortAge(now, entry.date), title };
  return { text: current ? 'now' : shortAge(now, entry.used), title };
}

// ---------------------------------------------------------------------------
// Searching
// ---------------------------------------------------------------------------

/** Lower-cased words; a name matches when it holds every one of them. */
export function queryTokens(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/u)
    .filter((t) => t.length > 0);
}

/** `[start, end)` ranges of `text` to mark, merged, or `undefined` when it does not match. */
export function matchRanges(text: string, tokens: readonly string[]): Array<[number, number]> | undefined {
  if (tokens.length === 0) return [];
  const lower = text.toLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const token of tokens) {
    const at = lower.indexOf(token);
    if (at === -1) return undefined;
    ranges.push([at, at + token.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  return merged;
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export type PanelRow =
  | {
      readonly kind: 'section';
      readonly id: string;
      readonly section: SectionId;
      readonly label: string;
      readonly count: number;
      readonly open: boolean;
      readonly height: number;
    }
  | {
      /** A repository, in a workspace with several. */
      readonly kind: 'repo';
      readonly id: string;
      readonly repo: BranchPanelRepoDto;
      /** In the scope: its branches are listed and acted on. */
      readonly inScope: boolean;
      /** The user narrowed the scope (some repositories are out of it). */
      readonly narrowed: boolean;
      /**
       * Narrowed to this repository alone: a click shows every repository again.
       * Picked among several, a click shows it alone (POST-P14bw).
       */
      readonly only: boolean;
      /** Marked ranges of its name, for the Repositories panel's filter (POST-P14cp). */
      readonly highlights: ReadonlyArray<readonly [number, number]>;
      readonly height: number;
    }
  | {
      /**
       * The only repository's HEAD when no branch is checked out (POST-P14dy):
       * `HEAD (detached at 1a2b3c4)`, first in Local, with its commit's card.
       * Until POST-P14dy it was the current branch, whatever HEAD was on, on
       * its own above the tabs, with its card and the repository's buttons.
       */
      readonly kind: 'head';
      readonly id: string;
      readonly repo: BranchPanelRepoDto;
      readonly card: boolean;
      /** What its open card says, line by line: what its height was sized from. */
      readonly cardLines?: readonly CardLine[];
      readonly height: number;
    }
  | {
      /** Git is in the middle of a merge, rebase, cherry-pick or revert here. */
      readonly kind: 'operation';
      readonly id: string;
      readonly repo: BranchPanelRepoDto;
      readonly height: number;
    }
  | {
      readonly kind: 'remote';
      readonly id: string;
      readonly remote: string;
      readonly count: number;
      readonly open: boolean;
      readonly depth: number;
      readonly height: number;
    }
  | {
      readonly kind: 'folder';
      readonly id: string;
      readonly label: string;
      readonly count: number;
      readonly open: boolean;
      readonly depth: number;
      readonly height: number;
    }
  | {
      readonly kind: 'branch';
      readonly id: string;
      readonly entry: BranchEntry;
      readonly section: SectionId;
      readonly depth: number;
      /** Dimmed lead of the shown name (`feature/`), when the whole name is shown. */
      readonly prefix: string;
      /** The rest of the shown name. */
      readonly label: string;
      /** Marked ranges over `prefix + label`. */
      readonly highlights: ReadonlyArray<readonly [number, number]>;
      /** Its card is open beneath it. */
      readonly card: boolean;
      /** What its open card says, line by line: what its height was sized from. */
      readonly cardLines?: readonly CardLine[];
      /** Which repositories in view have it: set while several are in view. */
      readonly where?: RowWhere;
      /** POST-P14do: listed by last use (Recently Used), so its date is when it was last used. */
      readonly byUse: boolean;
      readonly height: number;
    }
  | {
      readonly kind: 'hint';
      readonly id: string;
      readonly text: string;
      /** A name the search offers to create. */
      readonly create?: string;
      readonly height: number;
    }
  | {
      /** Which kind of branch the list below shows. Not while searching. */
      readonly kind: 'tabs';
      readonly id: string;
      readonly tabs: readonly TabCount[];
      readonly active: BranchTab;
      readonly height: number;
    };

export interface TabCount {
  readonly id: BranchTab;
  readonly label: string;
  /** Branches of that kind in view. */
  readonly count: number;
}

export interface PanelUiState {
  /** The Branches panel's filter: which branches are listed. */
  readonly query: string;
  /**
   * The Repositories panel's filter (POST-P14cp): which repositories are
   * listed there. It picks none and hides no branch.
   */
  readonly repoQuery?: string;
  /** Roots the panel is narrowed to; empty means every repository. */
  readonly scope: readonly string[];
  /** Ids whose open state differs from their default. */
  readonly toggled: ReadonlySet<string>;
  /** The row whose card is open. */
  readonly openCard?: string;
  /**
   * A card's facts, once the host has sent them: they say how far each
   * repository's branch is from what that repository has checked out, which
   * decides how its repositories group, and so how tall the card is.
   */
  readonly detailsOf?: (entry: BranchEntry) => BranchPanelDetailsDto | undefined;
  /** The open card's groups opened to list their repositories, by `CardGroup.key`. */
  readonly openGroups?: ReadonlySet<string>;
  /** The tab picked. None: Local. */
  readonly tab?: BranchTab;
}

export interface PanelModel {
  /**
   * Where you are: with several repositories, a row for each whose name the
   * Repositories panel's filter matches (and a banner under one mid-operation),
   * that panel's list; with one, its current branch, the first rows of the
   * Branches panel's list.
   */
  readonly repoRows: readonly PanelRow[];
  /** Where you can go: the tabs and the branches under them, or a search's matches. */
  readonly branchRows: readonly PanelRow[];
  /** Both, in order: the one list of a single repository, and what a lookup by id searches. */
  readonly rows: readonly PanelRow[];
  /** Repositories whose branches are listed and acted on. */
  readonly scopeRepos: readonly BranchPanelRepoDto[];
  /** More than one repository in the workspace. */
  readonly multi: boolean;
  /** More than one repository in view: rows carry repository markers. */
  readonly markers: boolean;
  /** Matches across every section, while searching. */
  readonly matches: number;
  /** The tab whose branches are listed, or would be once the search is cleared. */
  readonly tab: BranchTab;
}

const SECTION_LABEL: Record<SectionId, string> = {
  local: 'Local',
  remote: 'Remote',
  tags: 'Tags',
};

function isOpen(id: string, byDefault: boolean, ui: PanelUiState): boolean {
  return ui.toggled.has(id) ? !byDefault : byDefault;
}

/**
 * Collapse All: every folder and remote in view shut, whatever it was by
 * default. A folder opened by hand is open because it is toggled, so shutting
 * it drops the toggle; one open by default (a remote's group) gains one. What
 * is out of view (another tab, a shut folder) stays as it was.
 */
export function collapsedAll(rows: readonly PanelRow[], toggled: ReadonlySet<string>): ReadonlySet<string> {
  const next = new Set(toggled);
  for (const row of rows) {
    if ((row.kind !== 'folder' && row.kind !== 'remote') || !row.open) continue;
    if (next.has(row.id)) next.delete(row.id);
    else next.add(row.id);
  }
  return next;
}

/** What a screen reader hears on the tabs row: the tab shown, where it sits, and how to move. */
export function tabsLabel(row: Extract<PanelRow, { kind: 'tabs' }>): string {
  const at = row.tabs.findIndex((t) => t.id === row.active);
  return `${row.tabs[at]?.label ?? ''} tab, ${at + 1} of ${row.tabs.length}. Left and Right switch.`;
}

/** A tab's hover, which still counts its branches when the strip is too narrow to. */
export function tabTitle(tab: TabCount): string {
  const noun =
    tab.id === 'tags' ? (tab.count === 1 ? 'tag' : 'tags') : `${tab.id} ${tab.count === 1 ? 'branch' : 'branches'}`;
  return `${tab.count} ${noun}`;
}

/**
 * The tab whose branches are listed: the one picked, else Local. Tags is no
 * choice while tags are hidden. A tab kept from before POST-P14do may be
 * Recent, which is gone: Local, whose Recently Used order took its place.
 */
export function shownTab(picked: string | undefined, showTags: boolean): BranchTab {
  if (picked === 'tags') return showTags ? 'tags' : 'local';
  return picked === 'remote' ? 'remote' : 'local';
}

/** Repositories in view: the scope, or every one when the scope names none that are open. */
export function scopeReposOf(
  repos: readonly BranchPanelRepoDto[],
  scope: readonly string[],
): BranchPanelRepoDto[] {
  if (scope.length === 0) return [...repos];
  const wanted = new Set(scope);
  const kept = repos.filter((r) => wanted.has(r.root));
  return kept.length > 0 ? kept : [...repos];
}

/**
 * The pick once a repository's row in the Repositories panel is right-clicked
 * (POST-P14ei), as a file explorer selects the row right-clicked: the same
 * `scope` when it holds `root`, so the repositories picked stay picked; else
 * `root` alone. Every repository shown is no pick, so it holds none: the row
 * right-clicked is picked. The same rule as the menu's Show Branches
 * (`pickForShowBranches`, reposInView.ts).
 */
export function pickForRowMenu(scope: readonly string[], root: string): readonly string[] {
  return scope.includes(root) ? scope : [root];
}

// ---------------------------------------------------------------------------
// A branch's card: what it says, line by line
// ---------------------------------------------------------------------------

/**
 * Repositories in view that say the same about a branch: one line of its
 * card, however many there are. Twenty repositories in step are one line, not
 * twenty; the ones that differ get a line each. `missing` is the repositories
 * in view that lack the branch.
 */
export interface CardGroup {
  /** Tells the group from the card's others: what its repositories share, or `missing`. */
  readonly key: string;
  readonly missing: boolean;
  /** In the panel's order. */
  readonly repos: readonly BranchPanelRepoDto[];
  /** The branch is checked out in each of them. */
  readonly current: boolean;
  /** They track a remote branch of another name, `origin/x`: a push goes there. */
  readonly elsewhere?: string;
  /** Where the branch stands against what it tracks: `up to date`, `↑2`, `not published`. */
  readonly tracking: string;
  /** Against each repository's checked-out branch, once the card's facts arrive. */
  readonly relation?: string;
}

/** A card's line. Every kind is one `CARD_LINE` tall: the model sizes the card by counting them. */
export type CardLine =
  /** HEAD is detached: there is no branch to describe. */
  | { readonly kind: 'detached' }
  | { readonly kind: 'detachedHint' }
  /** The branch's last commit. */
  | { readonly kind: 'commit' }
  /** Where it stands against what it tracks, in full: one repository has it. */
  | { readonly kind: 'tracking' }
  /** Where it stands against what is checked out, in full. */
  | { readonly kind: 'relation' }
  /** A group of repositories, one line. */
  | {
      readonly kind: 'group';
      readonly group: CardGroup;
      /** `All 20`, `api, web`, `13 repositories`, `not in 4 repositories`. */
      readonly label: string;
      /** Large enough to list its repositories on demand. */
      readonly expandable: boolean;
      readonly open: boolean;
    }
  /** One repository of a group opened to list them. */
  | { readonly kind: 'member'; readonly group: CardGroup; readonly repo: BranchPanelRepoDto };

/** What a card's lines depend on besides its branch. */
export interface CardContext {
  /** More than one repository in view: the card speaks of repositories. */
  readonly markers: boolean;
  /** The repositories in view, the ones that lack the branch included. */
  readonly scopeRepos: readonly BranchPanelRepoDto[];
  readonly details?: BranchPanelDetailsDto;
  /** Groups opened to list their repositories, by key. */
  readonly open?: ReadonlySet<string>;
}

/** A group names up to this many repositories; past it, it counts them and lists them on demand. */
export const NAMED_REPOS = 3;

function names(repos: readonly BranchPanelRepoDto[]): string {
  return repos.map((r) => r.label).join(', ');
}

/**
 * The branch's repositories grouped by what they say about it, largest group
 * first (the panel's order among equals), then the repositories in view that
 * lack it. A repository's facts that have not arrived yet group it by what
 * the panel already knows; they can split a group when they come.
 */
export function cardGroups(
  entry: BranchEntry,
  scopeRepos: readonly BranchPanelRepoDto[],
  details: BranchPanelDetailsDto | undefined,
): CardGroup[] {
  const groups: CardGroup[] = [];
  const byKey = new Map<string, { group: CardGroup; repos: BranchPanelRepoDto[] }>();
  for (const p of entry.presence) {
    const d = details?.repos.find((r) => r.root === p.repo.root);
    const current = p.ref.current === true;
    const elsewhere = upstreamElsewhere(p.repo, entry.name, p.ref.upstream, p.ref.gone);
    const twin = entry.kind === 'local' ? remoteTwin(p.repo, entry.name) : undefined;
    const tracking = trackingShort(p.ref, entry.kind, d?.trackedBy, twin);
    const relation = current ? undefined : relationShort(d);
    const key = JSON.stringify([current, elsewhere ?? '', tracking, relation ?? '']);
    const known = byKey.get(key);
    if (known) {
      known.repos.push(p.repo);
      continue;
    }
    const repos: BranchPanelRepoDto[] = [p.repo];
    const group: CardGroup = {
      key,
      missing: false,
      repos,
      current,
      ...(elsewhere !== undefined ? { elsewhere } : {}),
      tracking,
      ...(relation !== undefined ? { relation } : {}),
    };
    byKey.set(key, { group, repos });
    groups.push(group);
  }
  // Largest first: the state most repositories share, then the exceptions.
  const ordered = groups
    .map((group, i) => ({ group, i }))
    .sort((a, b) => b.group.repos.length - a.group.repos.length || a.i - b.i)
    .map(({ group }) => group);
  const has = new Set(entry.presence.map((p) => p.repo.root));
  const lacking = scopeRepos.filter((r) => !has.has(r.root));
  if (scopeRepos.length > 1 && lacking.length > 0) {
    ordered.push({ key: 'missing', missing: true, repos: lacking, current: false, tracking: '' });
  }
  return ordered;
}

/** A group's label: its repositories named while few, else counted. */
export function groupLabel(group: CardGroup, all: boolean): string {
  const n = group.repos.length;
  if (group.missing) return n <= NAMED_REPOS ? `not in ${names(group.repos)}` : `not in ${n} repositories`;
  if (n <= NAMED_REPOS) return names(group.repos);
  return all ? `All ${n}` : `${n} repositories`;
}

/**
 * Everything a card says, a line each: its commit; then, with one repository
 * in view (or the branch in one only), where it stands in full; with several,
 * a line per group of repositories that say the same; then the repositories
 * that lack it. A group too large to name lists its repositories, a line
 * each, once opened.
 */
export function cardLines(entry: BranchEntry | undefined, ctx: CardContext): CardLine[] {
  if (entry === undefined) return [{ kind: 'detached' }, { kind: 'detachedHint' }];
  const lines: CardLine[] = [{ kind: 'commit' }];
  const groups = ctx.markers ? cardGroups(entry, ctx.scopeRepos, ctx.details) : [];
  const pushGroup = (group: CardGroup, all: boolean): void => {
    const expandable = !all && group.repos.length > NAMED_REPOS;
    const open = expandable && ctx.open?.has(group.key) === true;
    lines.push({ kind: 'group', group, label: groupLabel(group, all), expandable, open });
    if (open) for (const repo of group.repos) lines.push({ kind: 'member', group, repo });
  };
  if (ctx.markers && entry.presence.length > 1) {
    const found = groups.filter((g) => !g.missing);
    const all = found.length === 1 && groups.length === 1;
    for (const group of found) pushGroup(group, all);
  } else {
    lines.push({ kind: 'tracking' });
    if (!isCurrentEverywhere(entry)) lines.push({ kind: 'relation' });
  }
  const missing = groups.find((g) => g.missing);
  if (missing !== undefined) pushGroup(missing, false);
  return lines;
}

/** A card's height, from its lines: the frame, a `CARD_LINE` each, and the row of buttons. */
export function cardHeight(lines: readonly CardLine[]): number {
  return CARD_PAD + lines.length * CARD_LINE + CARD_BUTTONS;
}

/**
 * What a click on a repository's row does, as its hover says it (POST-P14bw). A click
 * shows only that repository's branches, or every repository's again on the one the panel
 * shows alone. A Ctrl+click adds a repository or leaves one out; with every repository
 * shown, it shows only that one, as a click does, so the hover says nothing of it there.
 */
export function repoHint(row: Pick<Extract<PanelRow, { kind: 'repo' }>, 'inScope' | 'narrowed' | 'only'>): string {
  if (!row.narrowed) return 'Click to show only its branches';
  if (row.only) return 'Click to show every repository again';
  return row.inScope
    ? 'Click to show only its branches · Ctrl+click to leave it out'
    : 'Click to show only its branches · Ctrl+click to add it';
}

/**
 * Which panel has the actions on every repository in view (POST-P14cq): Fetch, beside
 * its filter or in its toolbar (POST-P14cp), and Update, Update Without Fetching, Commit
 * and Push, in its `⋯`. The Repositories panel's, where the repositories are and the pick
 * those four act on is made, whenever there is one: with several repositories. One
 * repository has no Repositories panel, so the Branches panel's.
 */
export function repositoryActionsPanel(repoCount: number): BranchPanelRole {
  return repoCount > 1 ? 'repositories' : 'branches';
}

/**
 * What a `⋯` menu's Update, Update Without Fetching, Commit and Push act on, and what each
 * is called (`viewActions`): the menu of the panel `repositoryActionsPanel` names.
 */
export interface ViewActions {
  /** The repositories they act on; none for the project. */
  readonly roots: readonly string[];
  /** The project's, which `Ctrl+T`, `Ctrl+K` and `Ctrl+Shift+K` run, so the items may name those keys. */
  readonly project: boolean;
  /** `Update Project…`, `Update Repository…`, `Update 2 Repositories…`. */
  readonly update: string;
  /** The same, `… Without Fetching…`. */
  readonly updateWithoutFetch: string;
  /** `Commit…`, `Commit Repository…`, `Commit 2 Repositories…`. */
  readonly commit: string;
  /**
   * `Push…`, `Push Repository` (straight away, POST-P14dj; `Push Repository…`
   * when `geet.push.dialog` is `always`), `Push 2 Repositories…`.
   */
  readonly push: string;
}

/**
 * A `⋯` menu's Update (POST-P14bx), Commit and Push (POST-P14by) act on what is
 * in view. Every repository in view, the workspace's only one included, is the
 * project, as `Ctrl+T`, `Ctrl+K` and `Ctrl+Shift+K` are: `Update Project…`,
 * `Commit…`, `Push…`. Some picked are those, and the items say so: `… Repository…`
 * for one, `… 2 Repositories…` for two. Commit acts at once, so its words must say
 * where; Push's dialog lists every repository, with those checked. Before, one
 * picked was that one under the project's words, and two of four were all four.
 */
export function viewActions(
  repos: readonly BranchPanelRepoDto[],
  scopeRepos: readonly BranchPanelRepoDto[],
  /**
   * POST-P14dj: a push of one repository opens the Push dialog
   * (`geet.push.dialog` `always`). Otherwise one picked is `Push Repository`,
   * no `…`: it goes straight away.
   */
  pushOneOpensDialog = false,
): ViewActions {
  if (scopeRepos.length === 0 || scopeRepos.length >= repos.length) {
    return {
      roots: [],
      project: true,
      update: 'Update Project…',
      updateWithoutFetch: 'Update Project Without Fetching…',
      commit: 'Commit…',
      push: 'Push…',
    };
  }
  const what = scopeRepos.length === 1 ? 'Repository' : `${scopeRepos.length} Repositories`;
  return {
    roots: scopeRepos.map((r) => r.root),
    project: false,
    update: `Update ${what}…`,
    updateWithoutFetch: `Update ${what} Without Fetching…`,
    commit: `Commit ${what}…`,
    push: scopeRepos.length === 1 && !pushOneOpensDialog ? `Push ${what}` : `Push ${what}…`,
  };
}

// ---------------------------------------------------------------------------
// Where a branch is: its row's words, with several repositories in view
// ---------------------------------------------------------------------------

/**
 * Which repositories in view have a branch, said on its row (POST-P14bt). A name is one
 * row however many repositories have it, so without these words a search's matches said
 * nothing of where they were, unless the Repository Dots were on.
 */
export interface RowWhere {
  /** What the row says: `in api, web`, `in both`, `in all 20`, `in 13 of 20`. */
  readonly text: string;
  /** What a narrow sidebar's row says: `text` while that is short, else a count, `in 2`. */
  readonly short: string;
  /** The row's hover: every repository it is in, those it is not when few, where it is checked out. */
  readonly title: string;
  /** What a screen reader hears after the name: `in api and web`, `in 13 of 20 repositories`. */
  readonly spoken: string;
}

/** A narrow sidebar's row keeps `text` up to this many characters, and counts instead past it. */
export const SHORT_WHERE = 10;

/** `api`, `api and web`, `api, shared and web`. */
function inWords(labels: readonly string[]): string {
  if (labels.length <= 1) return labels.join('');
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

/**
 * What a branch's row says about where it is, or nothing while one repository is in view
 * (the scope pill, or the workspace, names it then). The repositories in view that have it
 * are named while they are few (up to `NAMED_REPOS`, as a card's lines name them) and
 * counted past that. Every one of them reads `in all 20` (`in both` of two), not a row left
 * blank: a blank cannot be told from a row that says nothing.
 */
export function whereOf(
  entry: BranchEntry,
  scopeRepos: readonly BranchPanelRepoDto[],
): RowWhere | undefined {
  const total = scopeRepos.length;
  if (total < 2) return undefined;
  const has = new Set(entry.presence.map((p) => p.repo.root));
  // In the panel's order, as the REPOSITORIES pane lists them.
  const named = scopeRepos.filter((r) => has.has(r.root)).map((r) => r.label);
  const lacking = scopeRepos.filter((r) => !has.has(r.root)).map((r) => r.label);
  const n = named.length;
  if (n === 0) return undefined;
  const everywhere = lacking.length === 0;
  const few = n <= NAMED_REPOS;

  const text = everywhere
    ? total === 2
      ? 'in both'
      : `in all ${total}`
    : few
      ? `in ${named.join(', ')}`
      : `in ${n} of ${total}`;
  const spoken = everywhere
    ? total === 2
      ? 'in both repositories'
      : `in all ${total} repositories`
    : few
      ? `in ${inWords(named)}`
      : `in ${n} of ${total} repositories`;

  const title: string[] = [];
  if (everywhere) {
    title.push(
      few
        ? `In ${total === 2 ? 'both' : `all ${total}`} repositories: ${inWords(named)}`
        : `In all ${total} repositories`,
    );
  } else {
    title.push(few ? `In ${inWords(named)}` : `In ${n} of ${total} repositories: ${named.join(', ')}`);
    // The few without it, when they are few: in 17 of 20, the three are the news.
    if (lacking.length <= NAMED_REPOS) title.push(`Not in ${inWords(lacking)}`);
  }
  const current = scopeRepos
    .filter((r) => entry.currentIn.includes(r.root))
    .map((r) => r.label);
  // Checked out everywhere it is, the row's check says it all; in some, the check is dim.
  if (current.length > 0 && current.length < n) title.push(`Checked out in ${inWords(current)}`);

  return {
    text,
    short: text.length <= SHORT_WHERE ? text : `in ${n}`,
    title: title.join('\n'),
    spoken,
  };
}

interface Level {
  readonly folders: Array<{ readonly name: string; readonly prefix: string; readonly count: number }>;
  readonly entries: BranchEntry[];
}

/** One folder level: the folders directly under `prefix` (of `relative` names), then its entries. */
function splitLevel(
  entries: readonly BranchEntry[],
  prefix: string,
  relative: (e: BranchEntry) => string,
): Level {
  const counts = new Map<string, number>();
  const direct: BranchEntry[] = [];
  for (const entry of entries) {
    const name = relative(entry);
    if (!name.startsWith(prefix)) continue;
    const rest = name.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash === -1) direct.push(entry);
    else {
      const folder = rest.slice(0, slash);
      counts.set(folder, (counts.get(folder) ?? 0) + 1);
    }
  }
  return {
    folders: [...counts.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, count]) => ({ name, prefix: `${prefix}${name}/`, count })),
    entries: direct,
  };
}

export function buildPanel(state: BranchPanelStateDto, ui: PanelUiState): PanelModel {
  const multi = state.repos.length > 1;
  const scopeRepos = scopeReposOf(state.repos, ui.scope);
  const markers = scopeRepos.length > 1;
  const narrowed = multi && scopeRepos.length < state.repos.length;
  const tokens = queryTokens(ui.query);
  const searching = tokens.length > 0;
  const repoRows: PanelRow[] = [];
  const branchRows: PanelRow[] = [];

  const locals = buildEntries(scopeRepos, 'local');

  const branchRow = (
    entry: BranchEntry,
    section: SectionId,
    depth: number,
    whole: boolean,
    shownName: string,
    byUse: boolean,
  ): PanelRow => {
    const id = `br:${section}:${entry.key}`;
    const card = ui.openCard === id;
    const lines = card
      ? cardLines(entry, { markers, scopeRepos, details: ui.detailsOf?.(entry), open: ui.openGroups })
      : undefined;
    const cut = whole ? shownName.lastIndexOf('/') + 1 : 0;
    const prefix = whole ? shownName.slice(0, cut) : '';
    const label = whole ? shownName.slice(cut) : shownName;
    const highlights = searching ? (matchRanges(prefix + label, tokens) ?? []) : [];
    // Several repositories in view: the row says which have it, in a search and in the tabs alike.
    const where = markers ? whereOf(entry, scopeRepos) : undefined;
    return {
      kind: 'branch',
      id,
      entry,
      section,
      depth,
      prefix,
      label,
      highlights,
      card,
      ...(lines !== undefined ? { cardLines: lines } : {}),
      ...(where !== undefined ? { where } : {}),
      byUse,
      height: ROW + (lines !== undefined ? cardHeight(lines) : 0),
    };
  };

  // ---- Repositories, or the one repository's current branch ---------------
  // Every repository's row whose name holds each word of the Repositories
  // panel's filter (POST-P14cp), with its banner. A repository the filter
  // leaves out is still picked or not as it was: its branches stay as they are.
  if (multi) {
    const repoTokens = queryTokens(ui.repoQuery ?? '');
    for (const repo of state.repos) {
      const highlights = matchRanges(repo.label, repoTokens);
      if (highlights === undefined) continue;
      repoRows.push({
        kind: 'repo',
        id: `repo:${repo.root}`,
        repo,
        inScope: scopeRepos.includes(repo),
        narrowed,
        only: narrowed && scopeRepos.length === 1 && scopeRepos[0] === repo,
        highlights,
        height: REPO,
      });
      if (repo.operation !== undefined) {
        repoRows.push({ kind: 'operation', id: `op:${repo.root}`, repo, height: OPERATION });
      }
    }
    if (repoRows.length === 0) {
      repoRows.push({
        kind: 'hint',
        id: 'hint:repos',
        text: `No repository matches “${(ui.repoQuery ?? '').trim()}”.`,
        height: HINT,
      });
    }
  } else {
    // POST-P14dy: the one repository has no row of its own above the tabs any
    // more — its branch checked out is Local's ✓ row, first in the list, with
    // the same card. Only the banner of an operation under way stays here,
    // over every tab.
    const repo = state.repos[0];
    if (repo?.operation !== undefined) {
      repoRows.push({ kind: 'operation', id: `op:${repo.root}`, repo, height: OPERATION });
    }
  }

  /**
   * POST-P14dy: the one repository with no branch checked out — a detached
   * HEAD, as git is during a rebase. Local has no ✓ row then, so this row,
   * `HEAD (detached at 1a2b3c4)`, heads it, with the commit's card and the
   * repository's menu.
   */
  const detachedRow = (): PanelRow | undefined => {
    const repo = multi ? undefined : state.repos[0];
    if (repo === undefined || repo.unborn || !repo.detached) return undefined;
    const id = `head:${repo.root}`;
    const card = ui.openCard === id;
    const lines = card ? cardLines(undefined, { markers: false, scopeRepos, open: ui.openGroups }) : undefined;
    return {
      kind: 'head',
      id,
      repo,
      card,
      ...(lines !== undefined ? { cardLines: lines } : {}),
      height: ROW + (lines !== undefined ? cardHeight(lines) : 0),
    };
  };

  let matches = 0;

  /**
   * A section of branch entries, in its tab's order. Searching lists the
   * matches flat, by whole name; otherwise names fold into folders on `/` when
   * the setting says so and the order is by name (POST-P14do: a date order is
   * one list, so the newest is never shut away in a folder).
   */
  const pushSection = (
    section: SectionId,
    entries: readonly BranchEntry[],
    listed: ListOrder,
    relative: (e: BranchEntry) => string = (e) => e.name,
    depth = 0,
    idPrefix: string = section,
  ): void => {
    const order = listed.compare;
    const fold = listed.byName && state.groupByFolder;
    if (searching) {
      const hits = entries.filter((e) => matchRanges(e.name, tokens) !== undefined).sort(order);
      if (hits.length === 0) return;
      matches += hits.length;
      const id = `sec:${section}`;
      branchRows.push({
        kind: 'section',
        id,
        section,
        label: SECTION_LABEL[section],
        count: hits.length,
        open: true,
        height: SECTION,
      });
      for (const entry of hits) branchRows.push(branchRow(entry, section, 0, true, entry.name, listed.byUse));
      return;
    }
    if (!fold) {
      for (const entry of [...entries].sort(order)) {
        branchRows.push(branchRow(entry, section, depth, true, relative(entry), listed.byUse));
      }
      return;
    }
    // POST-P14dr: the branch checked out and the starred ones head the list, by
    // whole name, above the folders, and leave their folders: the top of the
    // list is where they are, whatever their names. With them gone, nothing a
    // folder holds needs it open, so every folder starts shut.
    for (const entry of entries.filter(isPinned).sort(order)) {
      branchRows.push(branchRow(entry, section, depth, true, relative(entry), listed.byUse));
    }
    const rest = entries.filter((e) => !isPinned(e));
    const walk = (prefix: string, level: number): void => {
      const { folders, entries: direct } = splitLevel(rest, prefix, relative);
      for (const folder of folders) {
        const id = `dir:${idPrefix}:${folder.prefix}`;
        const open = isOpen(id, false, ui);
        branchRows.push({
          kind: 'folder',
          id,
          label: folder.name,
          count: folder.count,
          open,
          depth: level,
          height: ROW,
        });
        if (open) walk(folder.prefix, level + 1);
      }
      for (const entry of direct.sort(order)) {
        branchRows.push(branchRow(entry, section, level, false, relative(entry).slice(prefix.length), listed.byUse));
      }
    };
    walk('', depth);
  };

  const remotes = buildEntries(scopeRepos, 'remote');
  const tags = state.showTags ? buildEntries(scopeRepos, 'tag') : [];
  const tab = shownTab(ui.tab, state.showTags);
  const localOrder = listOrder(state, 'local');
  const remoteOrder = listOrder(state, 'remote');
  const tagOrder = listOrder(state, 'tags');

  /** What the model hands back: the two lists, and both in order. */
  const done = (): PanelModel => ({
    repoRows,
    branchRows,
    rows: [...repoRows, ...branchRows],
    scopeRepos,
    multi,
    markers,
    matches,
    tab,
  });

  // ---- Searching: every kind at once, each under its heading --------------
  if (searching) {
    pushSection('local', locals, localOrder);
    pushSection('remote', remotes, remoteOrder);
    if (state.showTags) pushSection('tags', tags, tagOrder);
    if (matches === 0) {
      const name = ui.query.trim();
      branchRows.push({
        kind: 'hint',
        id: 'hint:nomatch',
        text: `No branch matches “${name}”.`,
        ...(isPlausibleBranchName(name) ? { create: name } : {}),
        height: HINT,
      });
    }
    return done();
  }

  // ---- The tabs, then the one kind they show ------------------------------
  const counts: TabCount[] = [
    { id: 'local', label: SECTION_LABEL.local, count: locals.length },
    { id: 'remote', label: SECTION_LABEL.remote, count: remotes.length },
    ...(state.showTags ? [{ id: 'tags' as const, label: SECTION_LABEL.tags, count: tags.length }] : []),
  ];
  branchRows.push({ kind: 'tabs', id: TABS_ID, tabs: counts, active: tab, height: TABS });
  const hint = (id: string, text: string): void => {
    branchRows.push({ kind: 'hint', id: `hint:${id}`, text, height: HINT });
  };

  switch (tab) {
    case 'local': {
      // POST-P14dy: no branch checked out, a row says where HEAD is instead.
      const detached = detachedRow();
      if (detached !== undefined) branchRows.push(detached);
      if (locals.length === 0) {
        hint(
          'local',
          scopeRepos.every((r) => r.unborn) ? 'No branches yet: the first commit creates one.' : 'No local branches.',
        );
      }
      pushSection('local', locals, localOrder);
      break;
    }
    case 'remote': {
      // One group per remote, each folded the way Local is.
      if (remotes.length === 0) hint('remote', 'No remote branches.');
      const names = [...new Set(remotes.map((e) => remoteOf(e)))].sort((a, b) => a.localeCompare(b));
      for (const remote of names) {
        const mine = remotes.filter((e) => remoteOf(e) === remote);
        const id = `rem:${remote}`;
        const open = isOpen(id, true, ui);
        branchRows.push({ kind: 'remote', id, remote, count: mine.length, open, depth: 0, height: ROW });
        if (!open) continue;
        pushSection('remote', mine, remoteOrder, (e) => e.name.slice(remote.length + 1), 1, `remote:${remote}`);
      }
      break;
    }
    case 'tags':
      if (tags.length === 0) hint('tags', 'No tags.');
      pushSection('tags', tags, tagOrder);
      break;
  }

  return done();
}

/**
 * POST-P14ea: which of the Repositories panel's right-hand columns any
 * repository fills: `↓ ↑` (while the counts are shown) and the changed files.
 * A column no repository fills is left out, gap and all; one that some fill is
 * on every row, empty where a repository has nothing, so the columns line up.
 */
export interface RepoColumns {
  readonly sync: boolean;
  readonly changes: boolean;
}

export function repoColumnsOf(repos: readonly BranchPanelRepoDto[], showInOut: boolean): RepoColumns {
  return {
    sync: showInOut && repos.some((r) => (r.ahead ?? 0) > 0 || (r.behind ?? 0) > 0),
    changes: repos.some((r) => r.changes > 0),
  };
}

/**
 * POST-P14dz: the branch a rebase under way is rebasing. Git detaches HEAD
 * until the rebase ends, then checks the branch out again.
 */
export function rebasingBranch(repo: BranchPanelRepoDto): string | undefined {
  return repo.operation?.kind === 'rebase' ? repo.operation.branch : undefined;
}

/**
 * POST-P14dy: what Local's first row says when no branch is checked out —
 * IntelliJ's word for it (its Branches tree's top item), and the commit. In
 * the middle of a rebase, as IntelliJ says it, the branch being rebased
 * (POST-P14dz): `HEAD (Rebasing clash)`.
 */
export function detachedHeadLabel(repo: BranchPanelRepoDto): string {
  const rebasing = rebasingBranch(repo);
  if (rebasing !== undefined) return `HEAD (Rebasing ${rebasing})`;
  return `HEAD (detached at ${repo.headSha?.slice(0, 7) ?? 'an unknown commit'})`;
}

/** The remote a remote-branch entry belongs to: `origin` of `origin/x`. */
export function remoteOf(entry: BranchEntry): string {
  const declared = entry.presence.find((p) => p.ref.remote !== undefined)?.ref.remote;
  if (declared !== undefined) return declared;
  const slash = entry.name.indexOf('/');
  return slash === -1 ? entry.name : entry.name.slice(0, slash);
}

/** Cheap pre-check before offering "Create branch 'x'": no spaces, no git-forbidden characters. */
export function isPlausibleBranchName(name: string): boolean {
  return (
    name.length > 0 &&
    // Git's own refusals (`check-ref-format`): `@` alone, which the filter's
    // `@` (POST-P14co) makes a common thing to have typed, and `@{`.
    name !== '@' &&
    !name.includes('@{') &&
    !/[\s~^:?*[\\]/u.test(name) &&
    !name.startsWith('-') &&
    !name.startsWith('/') &&
    !name.endsWith('/') &&
    !name.endsWith('.') &&
    !name.includes('..')
  );
}

// ---------------------------------------------------------------------------
// The row's own buttons (shown on hover) and the card's text
// ---------------------------------------------------------------------------

export type QuickAction = 'checkout' | 'update' | 'push' | 'star' | 'menu';

/**
 * The repositories the row's own Checkout (its hover button) checks the branch
 * out in: those where the host's Checkout applies (`branchActions.ts`), which
 * its click runs in, skipping the rest. A repository already on the branch is
 * not one of them; for a remote branch, neither is one whose local branch of
 * the same name is checked out, since Checkout there would land where it is.
 */
export function checkoutIn(entry: BranchEntry): Presence[] {
  return entry.presence.filter(({ repo, ref }) => {
    if (entry.kind === 'local') return ref.current !== true;
    if (entry.kind === 'tag' || ref.remote === undefined) return true;
    const prefix = `${ref.remote}/`;
    const local = ref.name.startsWith(prefix) ? ref.name.slice(prefix.length) : ref.name;
    return !repo.locals.some((l) => l.name === local && l.current === true);
  });
}

/**
 * What the row's Checkout button says: where its click checks the branch out.
 * The repositories already on it are left out: `develop`, checked out in `a`
 * and `c` and not in `b`, says `Checkout in b`, not `Checkout in 3
 * repositories`.
 */
export function checkoutTitle(entry: BranchEntry): string {
  const where = checkoutIn(entry);
  if (where.length > 1) return `Checkout in ${where.length} repositories`;
  const only = where[0];
  return only !== undefined && entry.presence.length > 1 ? `Checkout in ${only.repo.label}` : 'Checkout';
}

/**
 * The buttons a branch row shows under the pointer, decided without asking the
 * host so they appear the moment the pointer arrives. The card's buttons and
 * the menu come from the host, which knows every rule; these are the obvious
 * cases only. Checkout is there only where its click would check something
 * out (`checkoutIn`).
 */
export function quickActions(entry: BranchEntry): QuickAction[] {
  const out: QuickAction[] = [];
  const everywhere = isCurrentEverywhere(entry);
  if (entry.kind === 'remote' && checkoutIn(entry).length > 0) out.push('checkout');
  if (entry.kind === 'local') {
    if (!everywhere) out.push('checkout');
    else {
      const tracked = entry.presence.some((p) => p.ref.upstream !== undefined && p.ref.gone !== true);
      if (tracked) out.push('update');
      out.push('push');
    }
    out.push('star');
  }
  out.push('menu');
  return out;
}

/** `5m`, `3h`, `2d`, `3w`, `4mo`, `2y` — a row's age column. */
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

/** `5 minutes ago`, `yesterday`, `3 weeks ago` — a card's age. */
export function longAge(now: number, then: number | undefined): string {
  if (then === undefined) return '';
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

function commits(n: number): string {
  return `${n} commit${n === 1 ? '' : 's'}`;
}

/**
 * Where a ref stands against what it tracks, in a few words: `↑2 to push`,
 * `↓3 to pull`, `Up to date with origin/main`, `Not published`,
 * `origin/x was deleted`. `twin` is the remote branch of a local branch's own
 * name: a branch with no upstream is not unpublished while one exists.
 */
export function trackingText(
  ref: BranchPanelRefDto,
  kind: BranchPanelRefKind,
  trackedBy?: string,
  twin?: string,
): string {
  if (kind === 'tag') return 'Tag';
  if (kind === 'remote') {
    return trackedBy !== undefined ? `Checked out locally as ${trackedBy}` : 'Not checked out locally';
  }
  if (ref.upstream === undefined) return twin !== undefined ? `Not tracking ${twin}` : 'Not published';
  if (ref.gone === true) return `${ref.upstream} was deleted on the remote`;
  const parts: string[] = [];
  if ((ref.ahead ?? 0) > 0) parts.push(`${ref.ahead} to push`);
  if ((ref.behind ?? 0) > 0) parts.push(`${ref.behind} to pull`);
  return parts.length > 0 ? `${parts.join(', ')} · ${ref.upstream}` : `Up to date with ${ref.upstream}`;
}

/** How a ref relates to what is checked out: `3 commits ahead of main`, `Already in main`. */
export function relationText(details: BranchPanelRepoDetailsDto | undefined): string | undefined {
  const vs = details?.vsHead;
  if (vs === undefined) return undefined;
  if (vs.ahead === 0 && vs.behind === 0) return `Same commit as ${vs.head}`;
  if (vs.ahead === 0) return `Already in ${vs.head}`;
  if (vs.behind === 0) return `${commits(vs.ahead)} ahead of ${vs.head}`;
  return `${commits(vs.ahead)} ahead of ${vs.head}, ${vs.behind} behind`;
}

/**
 * The few words a repository's line in a multi-repository card has room for:
 * `↑2 ↓4`, `up to date`, `not published`, `upstream gone`; for a remote
 * branch, the local branch that tracks it.
 */
export function trackingShort(
  ref: BranchPanelRefDto,
  kind: BranchPanelRefKind,
  trackedBy?: string,
  twin?: string,
): string {
  if (kind === 'tag') return 'tag';
  if (kind === 'remote') return trackedBy !== undefined ? `local ${trackedBy}` : 'not checked out';
  if (ref.upstream === undefined) return twin !== undefined ? 'not tracking' : 'not published';
  if (ref.gone === true) return 'upstream gone';
  const parts: string[] = [];
  if ((ref.behind ?? 0) > 0) parts.push(`↓${ref.behind}`);
  if ((ref.ahead ?? 0) > 0) parts.push(`↑${ref.ahead}`);
  return parts.length > 0 ? parts.join(' ') : 'up to date';
}

/** The same relation as `relationText`, against "current", for a line that names its repository. */
export function relationShort(details: BranchPanelRepoDetailsDto | undefined): string | undefined {
  const vs = details?.vsHead;
  if (vs === undefined) return undefined;
  if (vs.ahead === 0 && vs.behind === 0) return 'same as current';
  if (vs.ahead === 0) return 'in current';
  if (vs.behind === 0) return `${vs.ahead} ahead of current`;
  return `${vs.ahead} ahead, ${vs.behind} behind current`;
}
