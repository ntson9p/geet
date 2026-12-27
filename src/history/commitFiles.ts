/**
 * POST-P14fd — one commit's changed files as the History panel lists them: for
 * the panel, and for its file rows' menu, whose items are the Log's
 * (`src/log/fileActions.ts`). Free of `vscode`, so it is unit-tested.
 */
import { parseNameStatusZ } from '../branches/parsing';
import type { RepoHandle } from '../core/core';
import type { CommitFileDto } from '../shared/protocol';

/** A commit's changed files, against its first parent; a root commit's, all added. None when git cannot say. */
export async function commitFiles(repo: RepoHandle, sha: string): Promise<CommitFileDto[]> {
  try {
    const res = await repo.queue.enqueue({
      label: 'history files',
      kind: 'read',
      run: (git, token) =>
        git.exec(
          repo.root,
          ['diff-tree', '--no-commit-id', '-r', '-z', '-M', '--name-status', '--root', sha, '--'],
          { structured: true, noOptionalLocks: true, token },
        ),
    });
    return parseNameStatusZ(res.stdout).map((f) => ({
      status: f.status,
      path: f.path,
      ...(f.origPath !== undefined ? { origPath: f.origPath } : {}),
    }));
  } catch {
    return [];
  }
}
