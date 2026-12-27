/**
 * POST-P14eb — what a Changed Files row, or a file under a commit in the
 * History panel (POST-P14fd), hands VS Code's native context menu
 * (`data-vscode-context`): the files the menu acts on, and the keys
 * `package.json`'s `webview/context` entries read.
 *
 * The files follow IntelliJ's change tree: right-click inside the selection and
 * the menu acts on every file the selection stands for (a selected folder
 * stands for all of its own); right-click outside it and it acts on that row
 * alone, a folder or the repository row on the files under it. Reveal and Copy
 * Path act on rows, not files: Reveal on the row clicked, as everywhere in
 * Geet, and Copy Path on each row acted on, its own path, as VS Code's Explorer
 * copies a folder's.
 *
 * Keys:
 * - `webviewSection`: `logFile` for a file row, `logFolder` for a folder or the
 *   repository row (no Open File, Show File at Revision or History Up to Here).
 * - `geet.logFileDeleted`: the clicked file row's change deleted it, so the two
 *   Reveal items become their Reveal Folder ones, as on the Commit window's
 *   deleted rows.
 * - `geet.logHasAfter` / `geet.logHasBefore`: some file acted on exists after /
 *   before the change, which the items reading that end need.
 * - `geet.logOneFile`: the menu acts on one file, for History Up to Here.
 *
 * Built from the selection as it stood before the right-click, because VS Code
 * reads the attribute in the same event. Pure.
 */
import type { CommitFileDto } from '../../../src/shared/protocol';
import { changeRevs } from '../../../src/shared/changeRevs';
import { collectFiles, selectedFiles, walk, type TreeNode } from '../lib/treeModel';

/** The repository row's own path in the pane's tree. */
export const REPO_ROW_PATH = '@repo';

/** What the menu needs besides the row: the tab, its repository and the change set. */
export interface FileMenuScope {
  /** Absent for a History row, whose payload says `inHistory` instead. */
  readonly logTab?: string;
  readonly repoRoot: string;
  /** The change set's newest commit. */
  readonly sha: string;
  /** Several selected commits, newest first; absent for one. */
  readonly shas?: readonly string[];
  /** Folders shown, rather than a flat list: the order Show Diff walks the files in. */
  readonly grouped: boolean;
}

/** A row's own path as the host reads it: the repository row is the repository's folder, `.`. */
function ownPath(path: string): string {
  return path === REPO_ROW_PATH ? '.' : path;
}

export function fileMenuContext(
  node: TreeNode,
  nodes: readonly TreeNode[],
  selection: ReadonlySet<string>,
  byPath: ReadonlyMap<string, CommitFileDto>,
  scope: FileMenuScope,
): Record<string, unknown> | undefined {
  const inSelection = selection.has(node.path);
  const relPaths = (inSelection ? selectedFiles(nodes, selection) : collectFiles(node)).filter((p) =>
    byPath.has(p),
  );
  if (relPaths.length === 0) return undefined;
  // The rows acted on, in the order the tree shows them.
  const rows: string[] = [];
  if (inSelection) {
    walk(nodes, (n) => {
      if (selection.has(n.path)) rows.push(ownPath(n.path));
    });
  } else {
    rows.push(ownPath(node.path));
  }

  const shas = scope.shas !== undefined && scope.shas.length > 1 ? scope.shas : undefined;
  const aggregate = shas !== undefined;
  const revs = relPaths.map((p) => changeRevs(byPath.get(p)!, scope.sha, aggregate));
  const isFile = node.kind === 'file';
  const own = ownPath(node.path);
  const clicked = isFile ? byPath.get(node.path) : undefined;
  const deleted = clicked !== undefined && changeRevs(clicked, scope.sha, aggregate).after === undefined;
  return {
    preventDefaultContextMenuItems: true,
    webviewSection: isFile ? 'logFile' : 'logFolder',
    ...(scope.logTab !== undefined ? { logTab: scope.logTab } : { inHistory: true }),
    repoRoot: scope.repoRoot,
    sha: scope.sha,
    ...(shas !== undefined ? { shas: [...shas] } : {}),
    // The clicked row, which Reveal shows: a folder row names its folder.
    relPath: own,
    ...(isFile ? {} : { folder: own }),
    relPaths,
    rowPaths: rows,
    grouped: scope.grouped,
    ...(deleted ? { 'geet.logFileDeleted': true } : {}),
    ...(revs.some((r) => r.after !== undefined) ? { 'geet.logHasAfter': true } : {}),
    ...(revs.some((r) => r.before !== undefined) ? { 'geet.logHasBefore': true } : {}),
    ...(isFile && relPaths.length === 1 ? { 'geet.logOneFile': true } : {}),
  };
}
