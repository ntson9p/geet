/**
 * P13-T8 · §2A per-side `Show Details`: the revision behind one pane of a
 * merge — hash, author and date, which the pane's title alone cannot carry.
 * Shared by the three-editor merge and the connected merge editor
 * (POST-P14dm), which used to be the only caller's own method.
 */
import * as vscode from 'vscode';
import type { RepoHandle } from '../core/core';
import { sideRef } from './conflictKinds';
import type { ConflictSession } from './conflictSession';

export async function describeSide(
  repo: RepoHandle,
  session: ConflictSession,
  side: 'left' | 'right',
): Promise<string> {
  const label = side === 'left' ? vscode.l10n.t('Yours') : vscode.l10n.t('Theirs');
  const ref = sideRef(side, session.reversed, repo.model.snapshot.inProgressOp?.kind);
  if (ref === undefined) {
    return side === 'left'
      ? vscode.l10n.t('{0}: your working copy.', label)
      : vscode.l10n.t('{0}: the changes being applied (stash or shelf), which have no commit of their own.', label);
  }
  const res = await repo.queue.enqueue({
    label: 'merge side details',
    kind: 'read',
    run: (git, token) =>
      git.exec(repo.root, ['log', '-1', '--format=%H%x00%an%x00%ad%x00%s', '--date=short', ref], {
        allowNonZeroExit: true,
        structured: true,
        noOptionalLocks: true,
        token,
      }),
  });
  if (res.exitCode !== 0) {
    return vscode.l10n.t('{0}: revision unavailable ({1} not found).', label, ref);
  }
  const [sha, author, date, subject] = res.stdout.trim().split('\0');
  return vscode.l10n.t(
    '{0} — {1} · {2} · {3} · {4}',
    label,
    (sha ?? '').slice(0, 7),
    author ?? '',
    date ?? '',
    subject ?? '',
  );
}
