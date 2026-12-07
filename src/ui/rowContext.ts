/**
 * The repository a webview row's native context menu was opened on. VS Code
 * hands a `webview/context` command the row's `data-vscode-context` object, so
 * a row standing for one repository passes `{ repoRoot }` (the Commit window's
 * repository rows do). Free of `vscode`, so it is unit-tested.
 */
export function repoRootOf(arg: unknown): string | undefined {
  if (typeof arg !== 'object' || arg === null || Array.isArray(arg)) return undefined;
  const root = (arg as { repoRoot?: unknown }).repoRoot;
  return typeof root === 'string' && root.length > 0 ? root : undefined;
}

/**
 * The one repository's changelist a Commit-window list row stands for, for an
 * action on one repository's list (Shelve Changes…, a shelf being one
 * repository's). A row of one repository passes `{ repoRoot, listId }`. A
 * changelist row standing for the list in several repositories passes neither,
 * and its `changedTargets` the copies with changes (POST-P14ef): with one, the
 * row means that one, the others being empty. Otherwise, none.
 */
export function listTargetOf(arg: unknown): { repoRoot: string; listId: string } | undefined {
  if (typeof arg !== 'object' || arg === null || Array.isArray(arg)) return undefined;
  const c = arg as { repoRoot?: unknown; listId?: unknown; changedTargets?: unknown };
  if (c.repoRoot !== undefined || c.listId !== undefined) {
    return typeof c.repoRoot === 'string' && c.repoRoot.length > 0 && typeof c.listId === 'string'
      ? { repoRoot: c.repoRoot, listId: c.listId }
      : undefined;
  }
  if (!Array.isArray(c.changedTargets) || c.changedTargets.length !== 1) return undefined;
  const only: unknown = c.changedTargets[0];
  if (typeof only !== 'object' || only === null) return undefined;
  const t = only as { repoRoot?: unknown; listId?: unknown };
  return typeof t.repoRoot === 'string' && t.repoRoot.length > 0 && typeof t.listId === 'string'
    ? { repoRoot: t.repoRoot, listId: t.listId }
    : undefined;
}

/**
 * The folder a Commit-window folder row stands for, repository-relative with
 * `/` separators, among the arguments a command was called with. Its files
 * travel beside it in `relPaths`; the folder itself is what lets Add to
 * .gitignore write one rule for it.
 */
export function folderOf(args: readonly unknown[]): string | undefined {
  for (const arg of args) {
    if (typeof arg !== 'object' || arg === null || Array.isArray(arg)) continue;
    const folder = (arg as { folder?: unknown }).folder;
    if (typeof folder !== 'string') continue;
    const clean = folder.replace(/\\/gu, '/').replace(/^\/+|\/+$/gu, '');
    if (clean.length > 0 && !clean.split('/').includes('..')) return clean;
  }
  return undefined;
}
