/**
 * Asks before a repository above the open folders is opened (POST-P14fg): the
 * notification, the two commands, and the host's half of what a panel with no
 * repository shows (`ParentRepos.tsx`). Which ones there are, and what was
 * answered, is `Core`'s (`core/parentRepos.ts`).
 *
 * The notification names the repository's folder, which VS Code's own does
 * not: `C:\Users\ada` is a different question from `C:\work\shop`.
 */
import * as vscode from 'vscode';
import type { Core } from '../core/core';
import { parentRepoMode, type ParentRepoMode } from '../core/parentRepos';
import { canonicalKey } from '../core/repoDiscovery';
import { PARENT_REPOS_METHODS, type ParentReposDto } from '../shared/protocol';
import { showInfo } from '../ui/notices';
import { notifyInfo, staleNotice } from '../ui/notify';
import type { WebviewRpcHost } from '../ui/webviewHost';
import { writeSetting } from '../ui/writeSetting';

const SETTING = 'openRepositoryInParentFolders';

/** On while one is waiting: *Open Repository in Parent Folder* is in the palette. */
const CONTEXT_KEY = 'geet.parentRepos';

function mode(): ParentRepoMode {
  return parentRepoMode(vscode.workspace.getConfiguration('geet').get<unknown>(SETTING));
}

export function registerParentRepos(context: vscode.ExtensionContext, core: Core): void {
  /** Asked about in this window already: a dismissed question is not put again until the next. */
  const asked = new Set<string>();

  const open = async (roots?: readonly string[]): Promise<void> => {
    if (!(await core.openParentRepos(roots))) staleNotice();
  };

  const ask = (): void => {
    if (mode() !== 'prompt') return;
    const roots = core.parentRepos.filter((root) => !asked.has(canonicalKey(root)));
    if (roots.length === 0) return;
    for (const root of roots) asked.add(canonicalKey(root));
    notifyInfo(
      roots.length === 1
        ? vscode.l10n.t('The folder you opened is inside a Git repository: {0}. Open that repository in Geet?', roots[0]!)
        : vscode.l10n.t(
            'The folders you opened are inside Git repositories: {0}. Open those repositories in Geet?',
            roots.join(', '),
          ),
      { title: vscode.l10n.t('Open'), run: () => open(roots) },
      // Core scans again when the setting changes, and opens them.
      { title: vscode.l10n.t('Always'), run: () => writeSetting('geet', SETTING, 'always') },
      { title: vscode.l10n.t('Never'), run: () => writeSetting('geet', SETTING, 'never') },
    );
  };

  const changed = (): void => {
    void vscode.commands.executeCommand('setContext', CONTEXT_KEY, core.parentRepos.length > 0);
    ask();
  };
  changed();
  const sub = core.onDidChangeParentRepos(changed);

  context.subscriptions.push(
    new vscode.Disposable(() => sub.dispose()),
    vscode.commands.registerCommand('geet.openParentRepository', () => open()),
    vscode.commands.registerCommand('geet.askAboutParentRepositories', async () => {
      asked.clear();
      // One that was open is waiting now, and asked about as the scan says so.
      const forgot = await core.forgetOpenedParentRepos();
      // One dismissed earlier is asked about as well.
      ask();
      if (core.parentRepos.length > 0 && mode() === 'prompt') return;
      showInfo(
        forgot
          ? vscode.l10n.t('Geet no longer remembers the repositories you opened from a folder inside them.')
          : vscode.l10n.t('There is no repository in a parent folder to ask about.'),
      );
    }),
  );
}

/**
 * The host's half for one page. Gives the way to stop, for when the page goes.
 * A page that shows a repository asks for nothing here.
 */
export function wireParentRepos(rpc: WebviewRpcHost, core: Core): () => void {
  const state = (): ParentReposDto => ({ waiting: core.parentRepos, opening: core.openingParentRepos });
  rpc.on(PARENT_REPOS_METHODS.state, () => state());
  rpc.on(PARENT_REPOS_METHODS.open, async () => {
    await core.openParentRepos();
  });
  rpc.on(PARENT_REPOS_METHODS.settings, async () => {
    await vscode.commands.executeCommand('workbench.action.openSettings', `@id:geet.${SETTING}`);
  });
  const sub = core.onDidChangeParentRepos(() => rpc.notify(PARENT_REPOS_METHODS.evtChanged, state()));
  return () => sub.dispose();
}
