/**
 * Repo discovery (master P0-T7): maps workspace folders to repository roots
 * via `git rev-parse --show-toplevel` (which walks parents natively), plus an
 * optional breadth-first walk *below* each folder so that opening one plain
 * directory full of checkouts finds them all.
 *
 * The parent-walk alone cannot see that arrangement: `rev-parse` only ever
 * looks upward, so a folder that merely *contains* repositories resolves to
 * nothing and the window comes up empty. The downward walk is the same shape
 * VS Code's built-in git uses for `git.repositoryScanMaxDepth`, with one
 * difference: candidates are pre-filtered on a `.git` entry (one stat) instead
 * of spawning git for every subdirectory, so the probe count equals the real
 * repository count.
 *
 * The nested-repo rule then applies: a repo nested inside another discovered
 * repo is dropped unless it was found *directly* — the probed directory is
 * itself the root. That covers an open workspace folder and a scan hit alike,
 * and on the no-scan path it is exactly the older "unless both open" rule,
 * because probing an open folder returns that folder iff it is a root.
 *
 * POST-P14ed: a directory whose own `.git` plainly makes it a repository's
 * root is taken as one without spawning git (`plainRepoRoot`), which is
 * every checkout the walk finds and the open folder of a one-repository
 * window. A folder of twenty checkouts used to cost twenty-one processes
 * before anything could open; now it costs one. Git is still asked wherever
 * its answer could differ — no `.git` of its own, a `.git` that is not
 * plainly a repository, a configured work tree, a bare flag, an include, an
 * environment that moves the repository — and the roots taken without it are
 * reported (`unconfirmed`) so that opening one git then cannot read is asked
 * about as before (`Core`).
 *
 * POST-P14fg: a repository *above* the open folders is opened only when
 * `ScanOptions.openAbove` says so; the others are reported (`above`) for Geet
 * to ask about (`parentRepos.ts`).
 *
 * vscode-free: the rev-parse probe and the directory reads are injected.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface RepoDiscoveryDeps {
  /** Innermost enclosing repo root for a directory, or undefined. */
  getRepoRoot: (dir: string) => Promise<string | undefined>;
  /** Subdirectory names of `dir`, or undefined when unreadable. */
  listDirs?: (dir: string) => Promise<readonly string[] | undefined>;
  /** True when `dir` carries a `.git` entry (directory or gitfile). */
  hasGitEntry?: (dir: string) => Promise<boolean>;
  /**
   * The root `dir` is, when its own `.git` plainly makes it one — no process;
   * undefined to ask `getRepoRoot` instead. Defaults to `plainRepoRoot`.
   */
  plainRoot?: (dir: string) => Promise<string | undefined>;
  trace?: (line: string) => void;
}

/** What a scan found, and which of it git has not been asked about. */
export interface ScanResult {
  /** Repo roots (native path form), sorted, the nested-repo rule applied. */
  roots: string[];
  /** Canonical keys of the roots taken from their `.git` alone (`plainRoot`). */
  unconfirmed: ReadonlySet<string>;
  /** Repositories above the folders that `openAbove` did not let in, sorted. Not in `roots`. */
  above: string[];
}

/** Environment that moves where git looks for a repository: with any set, git is asked. */
const DISCOVERY_ENV = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_CEILING_DIRECTORIES',
  'GIT_DISCOVERY_ACROSS_FILESYSTEM',
];

/** A HEAD git accepts: a symbolic ref, or a SHA-1 or SHA-256 object name. */
const HEAD_LINE = /^(?:ref: refs\/\S+|[0-9a-f]{40}|[0-9a-f]{64})$/u;

/**
 * Whether a repository's config could make git answer differently from the
 * folder holding `.git`: a configured work tree, a bare flag that is not
 * plainly false, or an include (which could carry either).
 */
export function configAsksGit(text: string): boolean {
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim().toLowerCase();
    if (/^worktree(?:\s*=|\s*$|\s*[;#])/u.test(line) || /^\[\s*include/u.test(line)) return true;
    // A key with no `=` is true in git's config: `bare` alone is a bare repository.
    const bare = /^bare(?:\s*=\s*(.*)|\s*(?:[;#].*)?)$/u.exec(line);
    if (bare) {
      const value = (bare[1] ?? 'true').replace(/\s*[;#].*$/u, '').trim();
      if (!['false', 'no', 'off', '0'].includes(value)) return true;
    }
  }
  return false;
}

async function readText(file: string): Promise<string | undefined> {
  try {
    return await fs.promises.readFile(file, 'utf8');
  } catch {
    return undefined;
  }
}

async function isDirectory(dir: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The root `dir` is when its own `.git` is plainly a repository git would
 * take it for — what `git rev-parse --show-toplevel` answers there, read from
 * the disk: the folder's real path (as git gives it: real case, junctions and
 * short names resolved). Undefined whenever git could answer otherwise, so
 * that git is asked: no `.git` here, a `.git` that is neither a directory nor
 * a `gitdir:` file, no valid HEAD, no `objects` or `refs`, a config that
 * names a work tree, a bare flag or an include, or an environment that moves
 * the repository. An ownership git refuses (`safe.directory`) cannot be seen
 * here; `Core` asks git about a root taken this way that git then cannot read.
 */
export async function plainRepoRoot(
  dir: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
  if (DISCOVERY_ENV.some((name) => (env[name] ?? '') !== '')) return undefined;
  try {
    const dotGit = path.join(dir, '.git');
    const st = await fs.promises.lstat(dotGit);
    let gitDir: string;
    if (st.isDirectory()) {
      gitDir = dotGit;
    } else if (st.isFile()) {
      const m = /^gitdir:\s*(.+?)\s*$/mu.exec(await fs.promises.readFile(dotGit, 'utf8'));
      if (!m?.[1]) return undefined;
      gitDir = path.resolve(dir, m[1]);
    } else {
      return undefined;
    }
    const common = (await readText(path.join(gitDir, 'commondir')))?.trim();
    const commonDir = common ? path.resolve(gitDir, common) : gitDir;

    const head = await readText(path.join(gitDir, 'HEAD'));
    if (head === undefined || !HEAD_LINE.test(head.trim())) return undefined;
    if (!(await isDirectory(path.join(commonDir, 'objects')))) return undefined;
    if (!(await isDirectory(path.join(commonDir, 'refs')))) return undefined;
    for (const config of [path.join(commonDir, 'config'), path.join(gitDir, 'config.worktree')]) {
      const text = await readText(config);
      if (text !== undefined && configAsksGit(text)) return undefined;
    }
    return path.normalize(await fs.promises.realpath(dir));
  } catch {
    return undefined;
  }
}

export interface ScanOptions {
  /**
   * Directory levels to search below each workspace folder. `0` disables the
   * downward walk (folders and their parents only); `-1` is unlimited.
   */
  maxDepth?: number;
  /** Folder-name globs never descended into (`*` and `?` supported). */
  ignoredFolders?: readonly string[];
  /** Safety valve: directories visited per scan before the walk gives up. */
  visitLimit?: number;
  /**
   * POST-P14fg: whether to open this repository, which lies above the folders
   * (`isAboveFolders`). Absent: every one is opened.
   */
  openAbove?: (root: string) => boolean;
}

/** Bound on the downward walk so an unlimited depth cannot run away. */
export const SCAN_VISIT_LIMIT = 2000;

/** rev-parse probes run in bounded parallel — one process each. */
const PROBE_CONCURRENCY = 8;

/**
 * Canonical comparison key: absolute, forward slashes, case-folded on win32.
 * Existing paths are realpath'd — on Windows this expands 8.3 short names
 * (`ADA~1.LOV`) so they compare equal to git's long-form output.
 */
export function canonicalKey(p: string, platform: NodeJS.Platform = process.platform): string {
  let abs = path.resolve(p);
  try {
    abs = fs.realpathSync.native(abs);
  } catch {
    // Nonexistent path (e.g. a deleted file event) — resolve textually.
  }
  let key = abs.replace(/\\/g, '/');
  if (key.length > 1 && key.endsWith('/')) key = key.slice(0, -1);
  return platform === 'win32' ? key.toLowerCase() : key;
}

/**
 * Matches one folder *name* (never a path) against an ignore pattern.
 * `*` and `?` are the only metacharacters, which is the whole of what folder
 * names need; case-folded on win32 like every other path comparison here.
 */
export function matchesFolderName(
  name: string,
  pattern: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const fold = platform === 'win32';
  const n = fold ? name.toLowerCase() : name;
  const p = fold ? pattern.toLowerCase() : pattern;
  if (!/[*?]/.test(p)) return n === p;
  const rx = new RegExp(
    `^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`,
  );
  return rx.test(n);
}

/**
 * Whether the repository at `rootKey` is above the open folders: it holds one
 * of them, and is itself in none. Keys as `canonicalKey` gives them. One that
 * is elsewhere altogether (a `.git` whose configured work tree is another
 * folder) is not above: nothing was found by walking up.
 */
export function isAboveFolders(rootKey: string, folderKeys: readonly string[]): boolean {
  const within = (key: string, holder: string): boolean =>
    key === holder || key.startsWith(holder.endsWith('/') ? holder : `${holder}/`);
  return (
    !folderKeys.some((folder) => within(rootKey, folder)) &&
    folderKeys.some((folder) => within(folder, rootKey))
  );
}

interface Discovered {
  root: string;
  /** The probed directory *was* the root — an open folder, or a scan hit. */
  direct: boolean;
}

export class RepoDiscovery {
  constructor(private readonly deps: RepoDiscoveryDeps) {}

  /**
   * Returns repo roots (native path form) for the given workspace folders,
   * deduplicated and with the nested-repo rule applied.
   */
  async scan(folders: readonly string[], options: ScanOptions = {}): Promise<string[]> {
    return (await this.scanDetailed(folders, options)).roots;
  }

  /** `scan`, saying also which roots were taken from their `.git` alone. */
  async scanDetailed(folders: readonly string[], options: ScanOptions = {}): Promise<ScanResult> {
    const maxDepth = options.maxDepth ?? 0;

    const candidates: string[] = [];
    const seen = new Set<string>();
    const addCandidate = (dir: string): void => {
      const key = canonicalKey(dir);
      if (seen.has(key)) return;
      seen.add(key);
      candidates.push(dir);
    };

    for (const folder of folders) addCandidate(folder);
    if (maxDepth !== 0) {
      for (const hit of await this.walk(folders, options)) addCandidate(hit);
    }

    // A candidate whose own `.git` plainly makes it a root needs no process;
    // git is asked about the rest, as before.
    const plainRoot = this.deps.plainRoot ?? ((dir: string) => plainRepoRoot(dir));
    const plain = await Promise.all(
      candidates.map(async (dir) => ({ dir, root: await plainRoot(dir).catch(() => undefined) })),
    );
    const rootsByKey = new Map<string, Discovered>();
    const fromPlain = new Set<string>();
    const toProbe: string[] = [];
    for (const { dir, root } of plain) {
      if (root === undefined) toProbe.push(dir);
      else fromPlain.add(foldRoot(rootsByKey, dir, root));
    }
    const confirmed = new Set<string>();
    for (const { dir, root } of await this.probe(toProbe)) {
      confirmed.add(foldRoot(rootsByKey, dir, root));
    }

    // POST-P14fg: one above the folders is Geet's to ask about, unless it may
    // open. Before the nested rule: one that stays closed hides nothing.
    const above: string[] = [];
    if (options.openAbove) {
      const folderKeys = folders.map((folder) => canonicalKey(folder));
      for (const [key, entry] of [...rootsByKey]) {
        if (!isAboveFolders(key, folderKeys) || options.openAbove(entry.root)) continue;
        rootsByKey.delete(key);
        above.push(entry.root);
      }
    }

    // Nested-repo rule: drop a root nested inside another discovered root
    // unless that root was discovered directly.
    const keep: string[] = [];
    for (const [key, entry] of rootsByKey) {
      const nestedInAnother = [...rootsByKey.keys()].some(
        (otherKey) => otherKey !== key && key.startsWith(otherKey + '/'),
      );
      if (nestedInAnother && !entry.direct) {
        this.deps.trace?.(`nested repo dropped (outermost wins): ${entry.root}`);
        continue;
      }
      keep.push(entry.root);
    }
    const unconfirmed = new Set<string>();
    for (const root of keep) {
      const key = canonicalKey(root);
      if (fromPlain.has(key) && !confirmed.has(key)) unconfirmed.add(key);
    }
    return { roots: keep.sort(), unconfirmed, above: above.sort() };
  }

  /**
   * Breadth-first walk below each folder, yielding the directories that carry
   * a `.git` entry. The folders themselves are already candidates, so only
   * their descendants are reported.
   */
  private async walk(folders: readonly string[], options: ScanOptions): Promise<string[]> {
    const listDirs = this.deps.listDirs ?? defaultListDirs;
    const hasGitEntry = this.deps.hasGitEntry ?? defaultHasGitEntry;
    const maxDepth = options.maxDepth ?? 0;
    const ignored = options.ignoredFolders ?? [];
    const visitLimit = options.visitLimit ?? SCAN_VISIT_LIMIT;

    const hits: string[] = [];
    const queue: Array<{ dir: string; depth: number }> = folders.map((dir) => ({ dir, depth: 0 }));
    let visited = 0;
    let capped = false;

    while (queue.length > 0) {
      const cur = queue.shift();
      if (!cur) break;
      if (visited >= visitLimit) {
        capped = true;
        break;
      }
      visited++;

      if (cur.depth > 0 && (await hasGitEntry(cur.dir))) hits.push(cur.dir);
      if (maxDepth !== -1 && cur.depth >= maxDepth) continue;

      const names = await listDirs(cur.dir);
      if (!names) {
        this.deps.trace?.(`scan: unreadable directory skipped: ${cur.dir}`);
        continue;
      }
      for (const name of names) {
        if (name === '.git') continue;
        if (ignored.some((pattern) => matchesFolderName(name, pattern))) continue;
        queue.push({ dir: path.join(cur.dir, name), depth: cur.depth + 1 });
      }
    }

    if (capped) {
      this.deps.trace?.(
        `scan: stopped after ${visitLimit} directories with ${queue.length} still queued; ` +
          'repositories below that point were not found — lower ' +
          'geet.repositoryScan.maxDepth or extend geet.repositoryScan.ignoredFolders',
      );
    }
    return hits;
  }

  /** Probes candidates in bounded parallel; the directories git found a root for. */
  private async probe(candidates: readonly string[]): Promise<Array<{ dir: string; root: string }>> {
    const found: Array<{ dir: string; root: string }> = [];
    for (let i = 0; i < candidates.length; i += PROBE_CONCURRENCY) {
      const slice = candidates.slice(i, i + PROBE_CONCURRENCY);
      const results = await Promise.all(
        slice.map(async (dir) => {
          try {
            return { dir, root: await this.deps.getRepoRoot(dir) };
          } catch (err) {
            this.deps.trace?.(`discovery failed for ${dir}: ${String(err)}`);
            return { dir, root: undefined };
          }
        }),
      );
      for (const { dir, root } of results) {
        if (root) found.push({ dir, root });
      }
    }
    return found;
  }
}

/**
 * Records that `dir` belongs to `root`, folding duplicates by root key: the
 * root is direct when some directory that led to it *was* it. Gives the key.
 */
function foldRoot(rootsByKey: Map<string, Discovered>, dir: string, root: string): string {
  const normalized = path.normalize(root);
  const key = canonicalKey(normalized);
  const direct = key === canonicalKey(dir);
  const prev = rootsByKey.get(key);
  rootsByKey.set(key, { root: normalized, direct: direct || (prev?.direct ?? false) });
  return key;
}

async function defaultListDirs(dir: string): Promise<readonly string[] | undefined> {
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return undefined;
  }
}

async function defaultHasGitEntry(dir: string): Promise<boolean> {
  try {
    await fs.promises.stat(path.join(dir, '.git'));
    return true;
  } catch {
    return false;
  }
}
