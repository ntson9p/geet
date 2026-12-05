/**
 * POST-P14ed: Geet shows once a window's first repositories are open, and the
 * rest open behind it. Until they all are, `core.repos` lists the ones open so
 * far. A command that picks a repository itself, or acts on every one, waits
 * here first — it could not run at all before then — so it means what it
 * meant: the editor's repository, the only one, every one, a pick of them all.
 *
 * A command whose argument names an open repository never waits.
 */
import * as vscode from 'vscode';
import type { Core } from '../core/core';

/** Every repository the window found is open; the status bar says why meanwhile. */
export async function untilAllReposOpen(core: Core): Promise<void> {
  if (core.initialScanDone) return;
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Window, title: vscode.l10n.t('Geet: opening repositories…') },
    () => core.initialScan,
  );
}

/**
 * The active editor's repository is open, when it is one still opening — it
 * is opened next. A command that takes the editor's repository, else the
 * first, then finds it, as it would have.
 */
export async function untilEditorRepoOpen(core: Core): Promise<void> {
  if (core.initialScanDone) return;
  const uri = vscode.window.activeTextEditor?.document.uri;
  if (uri?.scheme !== 'file') return;
  await core.repoForPathSettled(uri.fsPath);
}
