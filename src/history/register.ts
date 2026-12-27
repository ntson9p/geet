/**
 * POST-P14en — the side bar's History panel (`historyView.ts`). Registered by
 * phase 02, beside the Branches panel whose open card it follows.
 */
import * as vscode from 'vscode';
import type { Core } from '../core/core';
import { repoRootOf } from '../ui/rowContext';
import { HistoryViewProvider, type HistoryViewDeps } from './historyView';

export function registerHistory(
  context: vscode.ExtensionContext,
  core: Core,
  deps: Pick<HistoryViewDeps, 'card' | 'reposInView' | 'collapseGuard'>,
): HistoryViewProvider {
  const provider = new HistoryViewProvider({ core, context, ...deps });
  context.subscriptions.push(
    provider,
    // Kept while hidden, as the other Geet panels are: its unfolded rows and
    // where it was scrolled survive the side bar showing something else. A
    // hidden panel runs no git (`changed`).
    vscode.window.registerWebviewViewProvider(HistoryViewProvider.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand('geet.branchHistory.filter', () => provider.showFilter()),
    vscode.commands.registerCommand('geet.branchHistory.viewOptions', () => provider.showViewOptions()),
    vscode.commands.registerCommand('geet.branchHistory.refresh', () => provider.changed()),
    vscode.commands.registerCommand('geet.branchHistory.showInLog', () => provider.showInLog()),
    // A row's Show in Log: the commit, selected in the Log, in the row's
    // repository; from a file's row, with that file selected in Changed Files.
    vscode.commands.registerCommand('geet.branchHistory.revealInLog', async (arg: unknown) => {
      const row = typeof arg === 'object' && arg !== null ? (arg as { sha?: unknown; relPath?: unknown }) : {};
      if (typeof row.sha !== 'string') return;
      const file = typeof row.relPath === 'string' ? row.relPath : undefined;
      await vscode.commands.executeCommand('geet.log.revealCommit', row.sha, repoRootOf(arg), file);
    }),
  );
  return provider;
}
