/**
 * POST-P14fd — what a file under a commit hands VS Code's native context menu:
 * a Changed Files row's payload (`log/fileMenuContext.ts`), so the menu is the
 * Log's and so are its commands. A row is one file: the list has no selection
 * of several, which is what Show in Log, first in the menu, is for.
 *
 * `geet.logInBranch`: the branch checked out has the commit. Cherry-picking
 * from it would change nothing, or conflict where the lines changed since, so
 * the item is not offered. The Log, which offers it on any commit, says so
 * instead (POST-P14fc). Pure.
 */
import { fileMenuContext } from '../log/fileMenuContext';
import type { HistoryRow } from './model';

export type FileRow = Extract<HistoryRow, { kind: 'file' }>;

export function historyFileContext(row: FileRow, repoRoot: string, inBranch: boolean): Record<string, unknown> {
  const { file, sha } = row;
  const node = { kind: 'file' as const, path: file.path, name: file.path, depth: 0 };
  return {
    // Git's order, as the rows are in: Show Diff walks on through them.
    ...fileMenuContext(node, [node], new Set(), new Map([[file.path, file]]), { repoRoot, sha, grouped: false }),
    ...(inBranch ? { 'geet.logInBranch': true } : {}),
  };
}

/**
 * The commits with files on show that only git can say the branch checked out
 * has: the incoming ones, and another branch's. All others are its own.
 */
export function commitsToAsk(rows: readonly HistoryRow[], ofHead: boolean): string[] {
  const shas = new Set<string>();
  for (const row of rows) if (row.kind === 'file' && (!ofHead || row.incoming === true)) shas.add(row.sha);
  return [...shas];
}
