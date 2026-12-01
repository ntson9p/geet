/**
 * One expandable tree behind both branch surfaces (new-way-2).
 *
 * **What changed and why.** The popup used to *drill in*: picking a repository
 * or a folder replaced the whole list and added a `‹ Back` row, so every step
 * deeper threw away what you were looking at. IntelliJ never does that — its
 * levels are a tree you open in place, with `˅`/`›` on the rows that have
 * children. This module is that tree, and **both** surfaces render it: the
 * popup flattens it against its own expansion set, the opt-in `Branches (Tree)`
 * view hands the same rows to VS Code and lets the tree widget expand them.
 * Neither surface decides anything about content, so they cannot come to
 * disagree. (The sidebar's Branches panel is its own design: `branchPanel.ts`.)
 *
 * VS Code gives no way to float a cascading submenu beside a `QuickPick`, which
 * is what deviation D5 records. What it does allow is indentation and
 * disclosure markers in a single list, so in the popup a level opens
 * **underneath** its parent rather than on top of it. In the sidebar the tree
 * widget does it properly. The only step that still changes surface is a ref's
 * action menu, because that is a menu and not a level.
 *
 * Nothing here imports `vscode`.
 */
import { isValidRefName } from '../core/git/refName';
import type { RefInfo } from '../core/model/refs';

// ---------------------------------------------------------------------------
// Verbs — the rows above the repositories.
// ---------------------------------------------------------------------------

export interface HubVerb {
  readonly command: string;
  readonly label: string;
  readonly accelerator?: string;
  readonly icon: string;
  /** Extra words the search should match (`merge` finding Update Project). */
  readonly keywords?: string;
  /** Verbs that act on the project sit above the rule; the rest below it. */
  readonly group: 'project' | 'branch';
}

export const HUB_VERBS: readonly HubVerb[] = [
  {
    command: 'geet.update.dialog',
    label: 'Update Project…',
    accelerator: 'Ctrl+T',
    icon: 'arrow-down',
    keywords: 'pull fetch merge rebase update',
    group: 'project',
  },
  {
    // POST-P14bm: from each remote branch as it was last fetched.
    command: 'geet.update.withoutFetch',
    label: 'Update Project Without Fetching…',
    icon: 'arrow-down',
    keywords: 'pull merge rebase update offline last fetched',
    group: 'project',
  },
  {
    command: 'geet.commit',
    label: 'Commit…',
    accelerator: 'Ctrl+K',
    icon: 'git-commit',
    keywords: 'commit stage',
    group: 'project',
  },
  {
    command: 'geet.push.dialog',
    label: 'Push…',
    accelerator: 'Ctrl+Shift+K',
    icon: 'arrow-up',
    keywords: 'push upload',
    group: 'project',
  },
  {
    command: 'geet.branch.new',
    label: 'New Branch…',
    accelerator: 'Ctrl+Alt+N',
    icon: 'add',
    keywords: 'branch create new',
    group: 'branch',
  },
  {
    command: 'geet.branches.checkoutRevision',
    label: 'Checkout Tag or Revision…',
    icon: 'tag',
    keywords: 'checkout tag revision detach',
    group: 'branch',
  },
];

/**
 * POST-P14ax: at the project level, one branch checked out in every repository
 * that has it, locally or on a remote. Not inside one repository, where it is
 * that repository's own Checkout.
 */
export const PROJECT_CHECKOUT_VERB: HubVerb = {
  command: 'geet.branches.checkoutEverywhere',
  label: 'Checkout Branch in All Repositories…',
  icon: 'arrow-swap',
  keywords: 'checkout switch branch all every repositories',
  group: 'branch',
};

/**
 * The verbs at the project level. With several repositories (POST-P14bo),
 * `Checkout Tag or Revision…` is left out: it checks out in one repository and
 * from here could not say which, so it ran in the editor's, or the first.
 * Each repository's own verbs keep it, acting there; `Checkout Branch in All
 * Repositories…` stands in its place. One repository keeps the hub's verbs.
 */
export function projectVerbs(repoCount: number): readonly HubVerb[] {
  if (repoCount <= 1) return HUB_VERBS;
  return [...HUB_VERBS.filter((v) => v.command !== 'geet.branches.checkoutRevision'), PROJECT_CHECKOUT_VERB];
}

/**
 * A ref name every root carries, which is what makes it actionable across all
 * of them. IntelliJ calls these `Common Local Branches` / `Common Remote
 * Branches` / `Common Tags`.
 */
export interface CommonRef {
  readonly name: string;
  readonly kind: 'local' | 'remote' | 'tag';
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

export interface RepoRefs {
  readonly root: string;
  /** Folder name, disambiguated — what the row says. */
  readonly name: string;
  readonly currentBranch?: string;
  readonly detached?: boolean;
  readonly headSha?: string;
  readonly ahead?: number;
  readonly behind?: number;
  readonly locals: readonly RefInfo[];
  readonly remotes: readonly RefInfo[];
  readonly tags: readonly RefInfo[];
  readonly favorites: ReadonlySet<string>;
  /**
   * POST-P14du: when each local branch was last checked out (unix seconds, the
   * reflog's switches), for the search's ties. Absent until read; a branch the
   * reflog does not name is absent too.
   */
  readonly used?: ReadonlyMap<string, number>;
}

export interface TreeContext {
  readonly repos: readonly RepoRefs[];
  readonly commonLocals: readonly string[];
  readonly commonRemotes: readonly string[];
  readonly commonTags: readonly string[];
  readonly showInOut: boolean;
}

/**
 * IntelliJ's **Show Tags** turned off (`geet.branches.showTags`): the context
 * every branch surface builds from loses its tags, and with them the `Tags` and
 * `Common Tags` nodes, which are only drawn when non-empty, and the tag hits in
 * a search. Cutting them here, once, keeps the popup and both sidebar trees from
 * disagreeing about what the setting means.
 */
export function applyShowTags(ctx: TreeContext, showTags: boolean): TreeContext {
  if (showTags) return ctx;
  return {
    ...ctx,
    repos: ctx.repos.map((repo) => ({ ...repo, tags: [] })),
    commonTags: [],
  };
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

/**
 * `info` is a line of text — the "no matches" row — and does nothing when picked.
 * `create` (POST-P14du) offers a branch of the name typed, when nothing matched it.
 */
export type RowKind = 'verb' | 'group' | 'repo' | 'ref' | 'common' | 'info' | 'create';
export type SectionKey = 'local' | 'remote' | 'tag';

export interface TreeRow {
  /** Stable identity. The popup keys expansion by it; the tree uses it as `TreeItem.id`. */
  readonly id: string;
  readonly kind: RowKind;
  /** Depth is only meaningful in the flattened popup list. */
  readonly depth: number;
  /** Codicon name, without the `$(…)`. */
  readonly icon: string;
  readonly label: string;
  readonly description?: string;
  readonly expandable: boolean;
  /** Shows the `›` affordance and opens the ref's action menu. */
  readonly actions: boolean;
  readonly searchText: string;
  /** A separator rendered immediately above this row (popup only). */
  readonly separator?: string;
  readonly verb?: HubVerb;
  readonly repoRoot?: string;
  readonly ref?: RefInfo;
  readonly favorite?: boolean;
  readonly common?: CommonRef;
  /**
   * POST-P14du: the repositories a `common` row acts in — a search's row for a
   * branch some of them have. Absent: every repository (the Common sections).
   */
  readonly repoRoots?: readonly string[];
  /** POST-P14du: a `create` row's branch name. */
  readonly createName?: string;
  /** Set on group rows, so children can be recomputed from the row alone. */
  readonly section?: SectionKey;
  readonly prefix?: string;
  readonly commonKind?: CommonRef['kind'];
  /**
   * A repository row whose Fetch, started from the Branches section's menu, is
   * still running: the view spins its icon. Never set by the builders here.
   */
  readonly busy?: boolean;
}

// ---------------------------------------------------------------------------
// Node ids
// ---------------------------------------------------------------------------

export const nodeIds = {
  /** A verb at the project level, or the same verb scoped to one repository. */
  verb: (command: string, root?: string): string =>
    root === undefined ? `verb:${command}` : `verb:${command}|${root}`,
  repo: (root: string): string => `repo:${root}`,
  section: (root: string, section: SectionKey): string => `repo:${root}|${section}`,
  folder: (root: string, section: SectionKey, prefix: string): string =>
    `repo:${root}|${section}|${prefix}`,
  common: (kind: CommonRef['kind']): string => `common:${kind}`,
  /** Convenience for callers that want a repository's local-branch list open. */
  locals: (root: string): string => `repo:${root}|local`,
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Everything before the next `/` under `prefix`, or `undefined` if none. */
export function segmentOf(name: string, prefix: string): string | undefined {
  if (!name.startsWith(prefix)) return undefined;
  const rest = name.slice(prefix.length);
  const slash = rest.indexOf('/');
  return slash === -1 ? undefined : rest.slice(0, slash);
}

export interface FolderBucket {
  readonly prefix: string;
  readonly name: string;
  readonly count: number;
}

/** The folders directly under `prefix`, then the refs that sit in it. */
export function splitLevel(
  refs: readonly RefInfo[],
  prefix: string,
): { folders: FolderBucket[]; refs: RefInfo[] } {
  const scoped = refs.filter((r) => r.name.startsWith(prefix));
  const counts = new Map<string, number>();
  const direct: RefInfo[] = [];
  for (const ref of scoped) {
    const segment = segmentOf(ref.name, prefix);
    if (segment === undefined) direct.push(ref);
    else counts.set(segment, (counts.get(segment) ?? 0) + 1);
  }
  const folders = [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ prefix: `${prefix}${name}/`, name, count }));
  return { folders, refs: direct };
}

function cap(n: number | undefined): string {
  const value = n ?? 0;
  return value > 99 ? '99+' : String(value);
}

/** `↓99+ ↑99+  origin/develop` — the dim half of a ref row. */
export function refDescription(ref: RefInfo, showInOut: boolean): string {
  const parts: string[] = [];
  if (showInOut) {
    if ((ref.behind ?? 0) > 0) parts.push(`↓${cap(ref.behind)}`);
    if ((ref.ahead ?? 0) > 0) parts.push(`↑${cap(ref.ahead)}`);
  }
  if (ref.upstreamGone === true) parts.push('upstream gone');
  else if (ref.upstream !== undefined) parts.push(ref.upstream);
  return parts.join('  ');
}

/**
 * The glyph a ref row leads with. Current wins over favourite wins over type.
 * Remote branches take the branch glyph, as IntelliJ draws them: they sit under
 * `Remote Branches` and an `origin` folder, and in a flat search their label
 * keeps its `origin/` prefix, so a cloud would only repeat what is written.
 */
export function refIcon(ref: RefInfo, favorite: boolean): string {
  if (ref.isHead === true) return 'check';
  if (favorite) return 'star-full';
  if (ref.type === 'tag') return 'tag';
  return 'git-branch';
}

/** Favourites first, then the rest, each alphabetical. IntelliJ's order. */
export function orderRefs(refs: readonly RefInfo[], favorites: ReadonlySet<string>): RefInfo[] {
  return [...refs].sort((a, b) => {
    const fa = favorites.has(a.name) ? 0 : 1;
    const fb = favorites.has(b.name) ? 0 : 1;
    return fa - fb || a.name.localeCompare(b.name);
  });
}

/** `develop  ↓238` — the dim half of a repository row. */
export function repoDescription(repo: RepoRefs, showInOut: boolean): string {
  const parts: string[] = [];
  if (repo.detached === true) parts.push(`detached at ${(repo.headSha ?? '').slice(0, 7)}`);
  else parts.push(repo.currentBranch ?? 'no branch');
  if (showInOut) {
    if ((repo.behind ?? 0) > 0) parts.push(`↓${cap(repo.behind)}`);
    if ((repo.ahead ?? 0) > 0) parts.push(`↑${cap(repo.ahead)}`);
  }
  return parts.join('  ');
}

/**
 * Names carried by every one of `perRepo`, sorted. An empty workspace, or one
 * root with no refs of that kind, yields nothing — "common to all" of an empty
 * set would otherwise be "everything the others have".
 */
export function commonRefNames(perRepo: readonly (readonly string[])[]): string[] {
  const [first, ...rest] = perRepo;
  if (first === undefined || perRepo.length === 0) return [];
  const shared = new Set(first);
  for (const names of rest) {
    const here = new Set(names);
    for (const name of [...shared]) if (!here.has(name)) shared.delete(name);
  }
  return [...shared].sort((a, b) => a.localeCompare(b));
}

const SECTION_LABELS: Record<SectionKey, string> = {
  local: 'Local Branches',
  remote: 'Remote Branches',
  tag: 'Tags',
};

function refsOf(repo: RepoRefs, section: SectionKey): readonly RefInfo[] {
  if (section === 'local') return orderRefs(repo.locals, repo.favorites);
  if (section === 'remote') return orderRefs(repo.remotes, repo.favorites);
  return repo.tags;
}

function repoOf(ctx: TreeContext, root: string | undefined): RepoRefs | undefined {
  return root === undefined ? undefined : ctx.repos.find((r) => r.root === root);
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/**
 * A verb row. With `repoRoot` it is that repository's copy of the verb — the
 * `New Branch…` / `Checkout Tag or Revision…` pair IntelliJ puts at the top of
 * a repository's own level — and it runs against that repository, never
 * against whichever one the editor happens to be in.
 */
function verbRow(verb: HubVerb, separator: boolean, repoRoot?: string, depth = 0): TreeRow {
  return {
    id: nodeIds.verb(verb.command, repoRoot),
    kind: 'verb',
    depth,
    icon: verb.icon,
    label: verb.label,
    // The accelerator stays on `verb`: the surface shows it only when the
    // key is bound (`shownAccelerator`, POST-QA).
    expandable: false,
    actions: false,
    searchText: `${verb.label} ${verb.keywords ?? ''}`,
    ...(separator ? { separator: '' } : {}),
    verb,
    ...(repoRoot !== undefined ? { repoRoot } : {}),
  };
}

/** The verbs that make sense inside one repository. */
const REPO_VERBS = HUB_VERBS.filter((v) => v.group === 'branch');

function repoRow(ctx: TreeContext, repo: RepoRefs, separator: boolean): TreeRow {
  return {
    id: nodeIds.repo(repo.root),
    kind: 'repo',
    depth: 0,
    icon: 'repo',
    label: repo.name,
    description: repoDescription(repo, ctx.showInOut),
    expandable: true,
    actions: true,
    searchText: `${repo.name} ${repo.currentBranch ?? ''}`,
    ...(separator ? { separator: 'Repositories' } : {}),
    repoRoot: repo.root,
  };
}

function sectionRow(
  repo: RepoRefs,
  section: SectionKey,
  count: number,
  depth: number,
  named: boolean,
): TreeRow {
  return {
    id: nodeIds.section(repo.root, section),
    kind: 'group',
    depth,
    icon: 'folder',
    label: named ? `${SECTION_LABELS[section]} in ${repo.name}` : SECTION_LABELS[section],
    description: String(count),
    expandable: true,
    actions: false,
    searchText: SECTION_LABELS[section],
    repoRoot: repo.root,
    section,
    prefix: '',
  };
}

function folderRow(
  repo: RepoRefs,
  section: SectionKey,
  bucket: FolderBucket,
  depth: number,
): TreeRow {
  return {
    id: nodeIds.folder(repo.root, section, bucket.prefix),
    kind: 'group',
    depth,
    icon: 'folder',
    label: bucket.name,
    description: String(bucket.count),
    expandable: true,
    actions: false,
    searchText: bucket.prefix,
    repoRoot: repo.root,
    section,
    prefix: bucket.prefix,
  };
}

function refRow(
  repo: RepoRefs,
  ref: RefInfo,
  prefix: string,
  depth: number,
  showInOut: boolean,
): TreeRow {
  const favorite = repo.favorites.has(ref.name);
  const description = refDescription(ref, showInOut);
  return {
    id: `ref:${repo.root}|${ref.type}|${ref.name}`,
    kind: 'ref',
    depth,
    icon: refIcon(ref, favorite),
    label: ref.name.slice(prefix.length),
    ...(description.length > 0 ? { description } : {}),
    expandable: false,
    actions: true,
    searchText: ref.name,
    ref,
    favorite,
    repoRoot: repo.root,
  };
}

function commonGroupRow(
  kind: CommonRef['kind'],
  label: string,
  count: number,
  separator: boolean,
): TreeRow {
  return {
    id: nodeIds.common(kind),
    kind: 'group',
    depth: 0,
    icon: 'folder',
    label,
    description: String(count),
    expandable: true,
    actions: false,
    searchText: label,
    ...(separator ? { separator: '' } : {}),
    commonKind: kind,
  };
}

function commonRefRow(
  kind: CommonRef['kind'],
  name: string,
  repoCount: number,
  depth: number,
): TreeRow {
  return {
    id: `${nodeIds.common(kind)}|${name}`,
    kind: 'common',
    depth,
    icon: kind === 'tag' ? 'tag' : kind === 'remote' ? 'cloud' : 'git-branch',
    label: name,
    description: `in all ${repoCount} repositories`,
    expandable: false,
    actions: true,
    searchText: name,
    common: { name, kind },
  };
}

// ---------------------------------------------------------------------------
// The tree
// ---------------------------------------------------------------------------

/** The top level: verbs, then repositories (or one root's sections), then common refs. */
export function rootRows(ctx: TreeContext): TreeRow[] {
  const rows: TreeRow[] = [];
  let lastGroup: string | undefined;
  for (const verb of projectVerbs(ctx.repos.length)) {
    rows.push(verbRow(verb, lastGroup !== undefined && lastGroup !== verb.group));
    lastGroup = verb.group;
  }

  if (ctx.repos.length > 1) {
    let first = true;
    for (const repo of ctx.repos) {
      rows.push(repoRow(ctx, repo, first));
      first = false;
    }
    const common: Array<[CommonRef['kind'], string, readonly string[]]> = [
      ['local', 'Common Local Branches', ctx.commonLocals],
      ['remote', 'Common Remote Branches', ctx.commonRemotes],
      ['tag', 'Common Tags', ctx.commonTags],
    ];
    let firstCommon = true;
    for (const [kind, label, names] of common) {
      if (names.length === 0) continue;
      rows.push(commonGroupRow(kind, label, names.length, firstCommon));
      firstCommon = false;
    }
    return rows;
  }

  const only = ctx.repos[0];
  if (only) rows.push(...repoSectionRows(only, 0, false, true));
  return rows;
}

/** A repository's three sections, in IntelliJ's order, skipping the empty ones. */
function repoSectionRows(
  repo: RepoRefs,
  depth: number,
  named: boolean,
  separateFirst = false,
): TreeRow[] {
  const rows: TreeRow[] = [];
  const sections: SectionKey[] = ['local', 'remote', 'tag'];
  let first = true;
  for (const section of sections) {
    const count = refsOf(repo, section).length;
    if (count === 0) continue;
    const row = sectionRow(repo, section, count, depth, named);
    rows.push(first && separateFirst ? { ...row, separator: '' } : row);
    first = false;
  }
  return rows;
}

/** What opens underneath `row`. Recomputed from live data every time. */
export function childRows(ctx: TreeContext, row: TreeRow): TreeRow[] {
  const depth = row.depth + 1;
  if (row.kind === 'repo') {
    const repo = repoOf(ctx, row.repoRoot);
    if (!repo) return [];
    return [
      ...REPO_VERBS.map((verb) => verbRow(verb, false, repo.root, depth)),
      ...repoSectionRows(repo, depth, true),
    ];
  }
  if (row.kind === 'group' && row.commonKind !== undefined) {
    const names =
      row.commonKind === 'local'
        ? ctx.commonLocals
        : row.commonKind === 'remote'
          ? ctx.commonRemotes
          : ctx.commonTags;
    return names.map((name) => commonRefRow(row.commonKind!, name, ctx.repos.length, depth));
  }
  if (row.kind === 'group' && row.section !== undefined) {
    const repo = repoOf(ctx, row.repoRoot);
    if (!repo) return [];
    const prefix = row.prefix ?? '';
    const refs = refsOf(repo, row.section);
    const { folders, refs: direct } = splitLevel(refs, prefix);
    return [
      ...folders.map((bucket) => folderRow(repo, row.section!, bucket, depth)),
      ...direct.map((ref) => refRow(repo, ref, prefix, depth, ctx.showInOut)),
    ];
  }
  return [];
}

/**
 * Every whitespace-separated term must appear, in any order, case-insensitive.
 * `jack son3` finds `#235568-dev-jackfruit-son3`; `origin/#235` finds every
 * `origin/#235…` branch, because remote refs are matched by their full name —
 * which is how the owner's reference search reads.
 */
export function matchesQuery(text: string, query: string): boolean {
  const hay = text.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/u)
    .filter((term) => term.length > 0)
    .every((term) => hay.includes(term));
}

/** A flattened tree, and which of its expandable rows are showing their children. */
export interface FlatTree {
  readonly rows: TreeRow[];
  readonly open: ReadonlySet<string>;
}

export interface FlattenOptions {
  /**
   * The repository a search is confined to — the one the user last opened.
   * Without it, a search in a multi-root workspace covers every repository.
   */
  readonly scope?: string;
}

/**
 * The list the popup renders. Unfiltered, it walks the tree against the
 * popup's expansion set, so a closed repository with 400 refs costs one row.
 * Filtered, it is the search's flat list (`searchRows`, POST-P14du): until
 * then a search kept the tree, and VS Code, sorting by match, lifted the
 * matching leaf above the folders it sat in.
 */
export function flattenTree(
  ctx: TreeContext,
  expanded: ReadonlySet<string>,
  filter = '',
  options: FlattenOptions = {},
): FlatTree {
  const query = filter.trim();
  if (query.length > 0) return { rows: searchRows(ctx, query, options.scope), open: new Set() };

  const out: TreeRow[] = [];
  const open = new Set<string>();
  const walk = (rows: readonly TreeRow[]): void => {
    for (const row of rows) {
      out.push(row);
      if (row.expandable && expanded.has(row.id)) {
        open.add(row.id);
        walk(childRows(ctx, row));
      }
    }
  };
  walk(rootRows(ctx));
  return { rows: out, open };
}

// ---------------------------------------------------------------------------
// Search (POST-P14du): whole names under headings, the best match first
// ---------------------------------------------------------------------------

/**
 * The headings a search's rows sit under, in their order: branches first, then
 * the repositories whose names match, then the actions (the owner's choice).
 */
export const SEARCH_HEADINGS = {
  local: 'Local',
  remote: 'Remote',
  tag: 'Tags',
  repos: 'Repositories',
  actions: 'Actions',
} as const;

/** Where a part of a name starts: after `/`, `-`, `_` or `.`. */
const PART_BREAK = /[/\-_.]/u;

/**
 * How well `name` answers `query`, lower first: 0 the name itself, 1 a name
 * starting with it, 2 a name with a folder level that is it (`feature/login`
 * for `login`, above `bugfix/login-crash`), 3 a part of the name starting with
 * it (`feature/login` for `log`; parts break at `/ - _ .`), 4 anything else
 * that matched. Case is ignored; a query of several words is compared whole,
 * so its matches tie at 4 and the ties decide.
 */
export function matchRank(name: string, query: string): number {
  const q = query.trim().toLowerCase().replace(/\s+/gu, ' ');
  const n = name.toLowerCase();
  if (q.length === 0) return 4;
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  if (n.split('/').includes(q) || n.endsWith(`/${q}`)) return 2;
  for (let i = 1; i < n.length; i++) {
    if (PART_BREAK.test(n[i - 1]!) && n.startsWith(q, i)) return 3;
  }
  return 4;
}

/** A remote branch is matched by its name on the remote too: `login` is `origin/login` exactly. */
function refRank(ref: RefInfo, query: string): number {
  const own = matchRank(ref.name, query);
  if (ref.type !== 'remote' || ref.remote === undefined || !ref.name.startsWith(`${ref.remote}/`)) return own;
  return Math.min(own, matchRank(ref.name.slice(ref.remote.length + 1), query));
}

/**
 * What a row says about where a branch is when several repositories are in
 * the search, in the Branches panel's words (`whereOf`): `in both`, `in all 3`,
 * the names while they are few (up to three), `in 4 of 7` past that.
 */
export function whereText(names: readonly string[], total: number): string {
  if (names.length === total && total > 1) return total === 2 ? 'in both' : `in all ${total}`;
  return names.length <= 3 ? `in ${names.join(', ')}` : `in ${names.length} of ${total}`;
}

/** One name of one kind, as a search finds it, across the repositories that have it. */
export interface Hit {
  readonly name: string;
  readonly section: SectionKey;
  readonly presence: ReadonlyArray<{ readonly repo: RepoRefs; readonly ref: RefInfo }>;
  readonly rank: number;
  readonly current: boolean;
  readonly favorite: boolean;
  readonly used: number | undefined;
}

/**
 * Best match first; then, among matches as good, the branch checked out, the
 * starred ones, the last used, then A–Z.
 */
export function compareHits(a: Hit, b: Hit): number {
  return (
    a.rank - b.rank ||
    (b.current ? 1 : 0) - (a.current ? 1 : 0) ||
    (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) ||
    (b.used ?? -1) - (a.used ?? -1) ||
    a.name.localeCompare(b.name)
  );
}

function hitsOf(repos: readonly RepoRefs[], section: SectionKey, query: string): Hit[] {
  const byName = new Map<string, Array<{ repo: RepoRefs; ref: RefInfo }>>();
  for (const repo of repos) {
    const refs = section === 'local' ? repo.locals : section === 'remote' ? repo.remotes : repo.tags;
    for (const ref of refs) {
      if (!matchesQuery(ref.name, query)) continue;
      const list = byName.get(ref.name);
      if (list) list.push({ repo, ref });
      else byName.set(ref.name, [{ repo, ref }]);
    }
  }
  const hits: Hit[] = [];
  for (const [name, presence] of byName) {
    const used = presence
      .map(({ repo }) => repo.used?.get(name))
      .filter((t): t is number => t !== undefined);
    hits.push({
      name,
      section,
      presence,
      rank: refRank(presence[0]!.ref, query),
      current: presence.some(({ ref }) => ref.isHead === true),
      favorite: section !== 'tag' && presence.some(({ repo }) => repo.favorites.has(name)),
      used: used.length > 0 ? Math.max(...used) : undefined,
    });
  }
  return hits.sort(compareHits);
}

/**
 * A hit as a row. In one repository, or one of several that alone has it, it
 * is that repository's ref row, which opens that ref's actions. Several having
 * it, it is one `common` row whose actions act in all of them.
 */
function hitRow(ctx: TreeContext, hit: Hit, total: number): TreeRow {
  const first = hit.presence[0]!;
  const names = hit.presence.map(({ repo }) => repo.name);
  if (hit.presence.length === 1) {
    const row = refRow(first.repo, first.ref, '', 0, ctx.showInOut);
    if (total < 2) return row;
    return { ...row, description: [whereText(names, total), row.description].filter(Boolean).join('  ·  ') };
  }
  const kind: CommonRef['kind'] = hit.section;
  return {
    id: `search:${kind}|${hit.name}`,
    kind: 'common',
    depth: 0,
    icon: hit.current ? 'check' : hit.favorite ? 'star-full' : kind === 'tag' ? 'tag' : 'git-branch',
    label: hit.name,
    description: whereText(names, total),
    expandable: false,
    actions: true,
    searchText: hit.name,
    ...(hit.favorite ? { favorite: true } : {}),
    common: { name: hit.name, kind },
    repoRoots: hit.presence.map(({ repo }) => repo.root),
  };
}

/** `Create Branch "x"…`, for a name git would take as a branch. */
function createRow(name: string, repoRoot: string | undefined): TreeRow {
  return {
    id: `create:${name}`,
    kind: 'create',
    depth: 0,
    icon: 'add',
    label: `Create Branch "${name}"…`,
    expandable: false,
    actions: false,
    searchText: name,
    createName: name,
    ...(repoRoot !== undefined ? { repoRoot } : {}),
  };
}

/**
 * What a search lists (POST-P14du, the owner's choices): every match as one
 * flat list of whole names — no folder to open — under **Local**, **Remote**
 * and **Tags**, the best match first in each, so the first row, which takes
 * the cursor, is the branch most likely meant; then, across several
 * repositories, the **Repositories** whose names match; then the matching
 * **Actions**, so a branch named `update-deps` is never beaten by Update
 * Project…. With several repositories a branch is one row saying where it is.
 * When nothing at all matches, a name git would take is offered as `Create
 * Branch "x"…`; anything else says nothing matched.
 *
 * `scope` is the repository a search is confined to — the one opened last;
 * one repository is its own scope.
 */
export function searchRows(ctx: TreeContext, query: string, scope?: string): TreeRow[] {
  const scoped = (scope !== undefined ? repoOf(ctx, scope) : undefined) ?? (ctx.repos.length === 1 ? ctx.repos[0] : undefined);
  const repos = scoped !== undefined ? [scoped] : ctx.repos;
  const soloRoot = ctx.repos.length === 1;
  const rows: TreeRow[] = [];
  const under = (heading: string, list: readonly TreeRow[]): void => {
    list.forEach((row, i) => rows.push(i === 0 ? { ...row, separator: heading } : row));
  };

  for (const section of ['local', 'remote', 'tag'] as const) {
    under(
      SEARCH_HEADINGS[section],
      hitsOf(repos, section, query).map((hit) => hitRow(ctx, hit, repos.length)),
    );
  }

  if (scoped === undefined && ctx.repos.length > 1) {
    under(
      SEARCH_HEADINGS.repos,
      ctx.repos.filter((repo) => matchesQuery(repo.name, query)).map((repo) => repoRow(ctx, repo, false)),
    );
  }

  // The verbs as the unfiltered level has them: one repository's own (acting
  // there) inside it; the project's with several, where `revision` finds no
  // checkout that could not say where it would run.
  const verbs = soloRoot ? HUB_VERBS : scoped !== undefined ? REPO_VERBS : projectVerbs(ctx.repos.length);
  const verbRoot = soloRoot ? undefined : scoped?.root;
  under(
    SEARCH_HEADINGS.actions,
    verbs.filter((verb) => matchesQuery(`${verb.label} ${verb.keywords ?? ''}`, query)).map((verb) => verbRow(verb, false, verbRoot)),
  );

  if (rows.length > 0) return rows;
  const name = query.trim();
  // git's own refusal that the shared check leaves to it: `@` alone.
  if (isValidRefName(name) && name !== '@') return [createRow(name, scoped?.root)];
  return [
    {
      id: `info:no-match:${scoped?.root ?? ''}`,
      kind: 'info',
      depth: 0,
      icon: 'info',
      label: scoped !== undefined && !soloRoot ? `No branches in ${scoped.name} match "${name}"` : `No branches match "${name}"`,
      expandable: false,
      actions: false,
      searchText: '',
    },
  ];
}
