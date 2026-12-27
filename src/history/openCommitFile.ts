/**
 * POST-P14fd — the diff a click on a file under a commit opens in the History
 * panel, and its menu's Show Diff (`src/log/fileActions.ts`).
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Core, RepoHandle } from '../core/core';
import { makeRevUri } from '../core/vdocs/revContentProvider';
import type { DiffEntry, DiffSessionRegistry } from '../diff/diffSession';
import { hasIdenticalSides } from '../diff/navigationStep';
import type { CommitFileDto } from '../shared/protocol';

/** A commit's file, against the commit's parent; the diff walks on through its other files. */
export async function openCommitFile(
  core: Core,
  repo: RepoHandle,
  sha: string,
  filePath: string,
  files: readonly CommitFileDto[],
  preserveFocus: boolean,
): Promise<void> {
  const { root } = repo;
  const entries: DiffEntry[] = files.map((f) => ({
    original: makeRevUri(root, f.origPath ?? f.path, `${sha}^`),
    modified: makeRevUri(root, f.path, sha),
    title: `${path.posix.basename(f.path)} (${sha.slice(0, 7)})`,
    label: f.path,
    identical: hasIdenticalSides(f.status),
  }));
  const index = Math.max(
    0,
    files.findIndex((f) => f.path === filePath),
  );
  const entry = entries[index];
  if (entry === undefined) return;
  const p14 = core.debugRegistry.get('phase14') as { sessions: Pick<DiffSessionRegistry, 'open'> } | undefined;
  if (p14 !== undefined) {
    await p14.sessions.open(entries, index, { preserveFocus });
    return;
  }
  await vscode.commands.executeCommand('vscode.diff', entry.original, entry.modified, entry.title, { preserveFocus });
}
