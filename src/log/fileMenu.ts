/**
 * POST-P14eb — the log's Changed Files row menu, the parts free of `vscode`:
 * what a row's `data-vscode-context` payload names (`fileMenuContext` in the
 * webview builds it), and the git each change item runs. Unit-tested.
 *
 * The items that change the working tree read each file's two ends
 * (`changeRevs`): Cherry-Pick and Revert Selected Changes apply the files' own
 * diff, forwards or backwards; Get from Revision writes the files as they are
 * after the change. None of them commits, stages or moves HEAD, as IntelliJ's
 * do not.
 */
import { changeRevs } from '../shared/changeRevs';
import type { CommitFileDto } from '../shared/protocol';
import { allFiles, buildTree } from '../shared/treeModel';

/** The menu's commands, one per item. */
export const LOG_FILE_COMMANDS = {
  showDiff: 'geet.log.file.showDiff',
  open: 'geet.log.file.open',
  showAtRevision: 'geet.log.file.showAtRevision',
  compareWithLocal: 'geet.log.file.compareWithLocal',
  compareBeforeWithLocal: 'geet.log.file.compareBeforeWithLocal',
  copyPath: 'geet.log.file.copyPath',
  copyRelativePath: 'geet.log.file.copyRelativePath',
  cherryPick: 'geet.log.file.cherryPick',
  revert: 'geet.log.file.revert',
  get: 'geet.log.file.get',
  createPatch: 'geet.log.file.createPatch',
  historyUpToHere: 'geet.log.file.historyUpToHere',
} as const;

/** What a row's menu hands its command. */
export interface FileMenuArgs {
  readonly logTab: string;
  readonly repoRoot: string;
  /** The change set's newest commit. */
  readonly sha: string;
  /** Several selected commits, newest first; absent for one. */
  readonly shas?: readonly string[];
  /** The clicked row: a file, a folder, or `.` for the repository row. */
  readonly relPath: string;
  /** The files acted on, repository-relative, `/`-separated, in the tree's order. */
  readonly relPaths: readonly string[];
  /** The rows acted on, their own paths: what Copy Path copies. */
  readonly rowPaths: readonly string[];
  /** The pane shows folders (rather than a flat list): the order a diff walks. */
  readonly grouped: boolean;
}

const SHA = /^[0-9a-f]{7,64}$/iu;

/** A repository-relative path cleaned to `/`, or undefined when it would leave the repository. */
function insideRepo(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.replace(/\\/gu, '/').replace(/^\/+|\/+$/gu, '');
  if (clean.length === 0 || /^[A-Za-z]:/u.test(clean)) return undefined;
  return clean.split('/').includes('..') ? undefined : clean;
}

function paths(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.map(insideRepo).filter((p): p is string => p !== undefined) : [];
}

/** The payload a command was called with, checked; undefined when it is not a Changed Files row's. */
export function fileMenuArgsOf(arg: unknown): FileMenuArgs | undefined {
  if (typeof arg !== 'object' || arg === null || Array.isArray(arg)) return undefined;
  const a = arg as Record<string, unknown>;
  if (typeof a['logTab'] !== 'string' || typeof a['repoRoot'] !== 'string' || a['repoRoot'].length === 0) {
    return undefined;
  }
  if (typeof a['sha'] !== 'string' || !SHA.test(a['sha'])) return undefined;
  const relPaths = paths(a['relPaths']);
  if (relPaths.length === 0) return undefined;
  const shas = Array.isArray(a['shas'])
    ? a['shas'].filter((s): s is string => typeof s === 'string' && SHA.test(s))
    : [];
  const relPath = insideRepo(a['relPath']) ?? relPaths[0]!;
  const rowPaths = paths(a['rowPaths']);
  return {
    logTab: a['logTab'],
    repoRoot: a['repoRoot'],
    sha: a['sha'],
    ...(shas.length > 1 ? { shas } : {}),
    relPath,
    relPaths,
    rowPaths: rowPaths.length > 0 ? rowPaths : [relPath],
    grouped: a['grouped'] !== false,
  };
}

/** Every file of the change set in the order the pane lists them: by folder, or as git lists them. */
export function paneOrder(files: readonly CommitFileDto[], grouped: boolean): string[] {
  const paths = files.map((f) => f.path);
  return grouped ? allFiles(buildTree(paths, { root: { path: '@repo', name: '' } })) : paths;
}

/**
 * Show Diff's walk, as a click's (`diffWalk`): the files acted on when they are
 * several, every file of the change set otherwise; it opens at the row clicked,
 * a folder row's first file.
 */
export function showDiffWalk(
  args: Pick<FileMenuArgs, 'relPath' | 'relPaths'>,
  all: readonly string[],
): { readonly files: readonly string[]; readonly start: string } {
  const start = args.relPaths.includes(args.relPath) ? args.relPath : args.relPaths[0]!;
  return { files: args.relPaths.length > 1 ? args.relPaths : all, start };
}

/** The change set's records for the files acted on, in the payload's order; files the set lacks are left out. */
export function filesActedOn(files: readonly CommitFileDto[], relPaths: readonly string[]): CommitFileDto[] {
  const byPath = new Map(files.map((f) => [f.path, f]));
  return relPaths.map((p) => byPath.get(p)).filter((f): f is CommitFileDto => f !== undefined);
}

/** `git diff <before> <after> -- <paths>`: the files whose change has these two ends. */
export interface DiffGroup {
  readonly before: string;
  readonly after: string;
  /** Each file's paths: a renamed file's two, so that git sees the rename. */
  readonly files: readonly (readonly string[])[];
}

/**
 * The diffs that make up the files' changes. A missing end (an added file's
 * before, a deleted one's after) is `emptyTree`, git's empty tree, where no
 * file is: a root commit has no parent to read, and several commits' added file
 * has no one revision before it. Files sharing both ends share one diff.
 */
export function diffGroups(
  files: readonly CommitFileDto[],
  sha: string,
  aggregate: boolean,
  emptyTree: string,
): DiffGroup[] {
  const groups = new Map<string, { before: string; after: string; files: string[][] }>();
  for (const file of files) {
    const revs = changeRevs(file, sha, aggregate);
    const before = revs.before ?? emptyTree;
    const after = revs.after ?? emptyTree;
    const key = `${before} ${after}`;
    const group = groups.get(key) ?? { before, after, files: [] };
    group.files.push(revs.beforePath === revs.afterPath ? [revs.afterPath] : [revs.beforePath, revs.afterPath]);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/**
 * A group's paths, split so that one git call stays under Windows' command-line
 * limit (200 a call, as Rollback runs them), never parting a rename's two.
 */
export function diffPathSlices(group: DiffGroup, size = 200): string[][] {
  const out: string[][] = [];
  let slice: string[] = [];
  for (const paths of group.files) {
    if (slice.length > 0 && slice.length + paths.length > size) {
      out.push(slice);
      slice = [];
    }
    slice.push(...paths);
  }
  if (slice.length > 0) out.push(slice);
  return out;
}

/** One `git restore --source=<rev> --worktree -- <paths>`: Get from Revision's files at one revision. */
export interface RestoreGroup {
  readonly rev: string;
  readonly paths: readonly string[];
}

/**
 * Get from Revision: each file as it is after the change, grouped by the
 * revision it comes from. A file the change deleted has nothing to get, and is
 * left as it is (`skipped`); the menu offers Get only when some file has more.
 */
export function restoreGroups(
  files: readonly CommitFileDto[],
  sha: string,
  aggregate: boolean,
): { readonly groups: RestoreGroup[]; readonly skipped: string[] } {
  const groups = new Map<string, string[]>();
  const skipped: string[] = [];
  for (const file of files) {
    const revs = changeRevs(file, sha, aggregate);
    if (revs.after === undefined) {
      skipped.push(file.path);
      continue;
    }
    const list = groups.get(revs.after) ?? [];
    list.push(revs.afterPath);
    groups.set(revs.after, list);
  }
  return { groups: [...groups].map(([rev, p]) => ({ rev, paths: p })), skipped };
}

/** A revision as a title shows it: seven characters, a parent's `^` kept. */
export function shortRev(rev: string): string {
  return rev.endsWith('^') ? `${rev.slice(0, 7)}^` : rev.slice(0, 7);
}

/**
 * Copy Relative Path's text for one path, as VS Code's Explorer copies it: the
 * path below the workspace folder holding it, with the separator its
 * `explorer.copyRelativePathSeparator` setting names (`auto`: the system's).
 */
export function relativePathText(relative: string, setting: unknown, platform: NodeJS.Platform): string {
  const sep = setting === '/' || setting === '\\' ? setting : platform === 'win32' ? '\\' : '/';
  return relative.replace(/[\\/]/gu, sep);
}

/**
 * The path of `full` below the innermost of `folders` holding it, as VS Code
 * picks the workspace folder, or undefined when none does (nor for a folder
 * itself). Copy Relative Path asks VS Code
 * first; this answers when the workspace folder was opened by another
 * spelling of the same folder than the repository's root — through a link
 * (macOS's `/var` for `/private/var`) or a Windows 8.3 short name — once the
 * caller has given the folders' real paths. `p`: the platform's `path`.
 */
export function relativeWithin(
  full: string,
  folders: readonly string[],
  p: { relative(from: string, to: string): string; isAbsolute(path: string): boolean },
): string | undefined {
  let best: string | undefined;
  for (const folder of folders) {
    const rel = p.relative(folder, full);
    const inside = rel !== '' && rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !p.isAbsolute(rel);
    // The innermost folder leaves the shortest path below it.
    if (inside && (best === undefined || rel.length < best.length)) best = rel;
  }
  return best;
}

/** Several copied paths, one a line, as VS Code joins them: `\r\n` on Windows. */
export function joinCopiedPaths(lines: readonly string[], platform: NodeJS.Platform): string {
  return lines.join(platform === 'win32' ? '\r\n' : '\n');
}
