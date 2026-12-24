/**
 * POST-P14bq — a Commit-window row shown in the OS file manager, its file or
 * folder selected: **Reveal in File Explorer** on Windows, **Reveal in Finder**
 * on macOS, **Open Containing Folder** on Linux. Those are VS Code's own names
 * for the item in its Explorer, editor tabs and Git view, and its own shortcut
 * (Shift+Alt+R, ⌥⌘R, Ctrl+Alt+R) works on the keyboard's row.
 *
 * Three commands, one per platform, because a menu item's title is fixed: the
 * menus and keys show only the platform's own (`isWindows`, `isMac`,
 * `isLinux`), as VS Code's Git extension does with `git.revealFileInOS.*`.
 * All three run the same thing: VS Code's `revealFileInOS` (see
 * `revealTarget.ts` for what it does on each system).
 *
 * A deleted row has nothing on disk to select, so it offers the folder it was in
 * instead (POST-P14ep): **Reveal Folder in File Explorer** / **in Finder**, and on
 * Linux the same **Open Containing Folder**; or the nearest folder above it still
 * on disk, as *Reveal Folder in Explorer View* does beside it. A row whose file
 * went since the last refresh, or a deleted row reached by the key, shows that
 * folder too and says why, rather than doing nothing, which is what the OS would
 * do with it. The menus hide both in a remote window (`geet.canRevealInOS`).
 *
 * The keys: VS Code resolves ⌥⌘R and Ctrl+Alt+R (while `geet.commitTreeFocus`)
 * and the command, given no row, asks the window for the keyboard's row.
 * Windows' Shift+Alt+R is answered inside the webview and never reaches VS Code,
 * which would also open its Run menu (`webview-ui/src/commit/revealKey.ts`); its
 * keybinding stays for the menu's label and for rebinding.
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Core } from '../core/core';
import { showInfo } from '../ui/notices';
import { canRevealInOS, REPOSITORY_FOLDER, revealPath, revealTargetOf } from '../ui/revealTarget';
import { nearestFolder, onDisk } from './nearestFolder';

/** Set once at start-up: whether this window's files are on this computer. */
export const REVEAL_CONTEXT_KEY = 'geet.canRevealInOS';

/**
 * Whether the Commit window's change tree has the keyboard: the reveal key's
 * `when`. VS Code's own `focusedView` cannot say it: a webview's iframe lives in
 * an overlay outside its view pane, so the pane's focus tracker clears
 * `focusedView` the moment focus goes into the webview. The webview says it
 * itself (`commit/treeFocus`).
 */
export const TREE_FOCUS_CONTEXT_KEY = 'geet.commitTreeFocus';

let treeFocused = false;

/** Sets `geet.commitTreeFocus`; a repeat of the last value sends nothing. */
export function setTreeFocus(focused: boolean): void {
  if (treeFocused === focused) return;
  treeFocused = focused;
  void vscode.commands.executeCommand('setContext', TREE_FOCUS_CONTEXT_KEY, focused);
}

/** One command per platform, each titled as VS Code titles the item there. */
export const REVEAL_COMMANDS = [
  'geet.revealFileInOS.windows',
  'geet.revealFileInOS.mac',
  'geet.revealFileInOS.linux',
] as const;

/** A deleted row's, per platform: the folder it was in, or the nearest one above still on disk. */
export const REVEAL_FOLDER_COMMANDS = [
  'geet.revealFolderInOS.windows',
  'geet.revealFolderInOS.mac',
  'geet.revealFolderInOS.linux',
] as const;

/** What a reveal did. Integration tests read it: under `GEET_TEST` nothing opens. */
export interface RevealRecord {
  /**
   * `revealed`: the row's file or folder; `folder`: the folder it was in (a
   * deleted row, or one gone since the list was drawn); `missing`: nothing of it
   * on disk, its repository included.
   */
  readonly outcome: 'revealed' | 'folder' | 'missing' | 'unsupported';
  /** What was shown, or would have been, absolute; absent for `unsupported`. */
  readonly path?: string;
}

/** The `revealInOS` debug registry. */
export interface RevealRegistry {
  readonly supported: boolean;
  recent(): readonly RevealRecord[];
  clear(): void;
}

const RECENT_LIMIT = 50;
const recent: RevealRecord[] = [];

function record(entry: RevealRecord): void {
  recent.push(entry);
  if (recent.length > RECENT_LIMIT) recent.splice(0, recent.length - RECENT_LIMIT);
}

let supported = false;

/**
 * Shows the row the arguments name (`revealTargetOf`): its file selected in the
 * folder holding it, or a folder row's folder selected in its parent, as VS
 * Code's Explorer reveals a folder. With `folderOnly` (a deleted row), the folder
 * it was in, selected the same way.
 */
export async function revealRow(core: Core, args: readonly unknown[], folderOnly = false): Promise<void> {
  const target = revealTargetOf(args);
  if (target === undefined) return;
  const repo = core.getRepo(target.repoRoot);
  if (!repo) return;
  if (!supported) {
    // The menus and keys are hidden here; only another caller gets this far.
    record({ outcome: 'unsupported' });
    showInfo(vscode.l10n.t("This window's files are not on this computer."));
    return;
  }
  // A repository row's target is its folder, `.`: say the repository's name.
  const shown = target.relPath === REPOSITORY_FOLDER ? path.basename(repo.root) : target.relPath;
  let full = revealPath(repo.root, target);
  let outcome: RevealRecord['outcome'] = 'revealed';
  // A folder row of deleted files is only most likely gone (its unchanged files
  // would keep it): still there, it is shown.
  if ((folderOnly && !target.folder) || !(await onDisk(full))) {
    const folder = await nearestFolder(repo.root, target.relPath);
    if (folder === undefined) {
      record({ outcome: 'missing', path: full });
      showInfo(vscode.l10n.t('{0} is no longer on disk.', shown));
      return;
    }
    // Deleted since the tree was drawn, or a deleted row reached by the key.
    if (!folderOnly) showInfo(vscode.l10n.t('{0} is no longer on disk; the folder it was in is shown.', shown));
    full = folder;
    outcome = 'folder';
  }
  record({ outcome, path: full });
  if (process.env['GEET_TEST'] === '1') return;
  try {
    await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(full));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    core.output.appendLine(`[reveal] ${full}: ${message}`);
    void vscode.window.showWarningMessage(vscode.l10n.t("Couldn't open the file manager: {0}", message));
  }
}

/**
 * Registers the commands. Called from a row's menu they get the row's context;
 * from the key the file ones get nothing, and `keyboardRow` asks the Commit
 * window for the row the keyboard is on, which answers through `revealRow`. The
 * folder ones have no key: the menu of a deleted row is their one caller.
 */
export function registerRevealInOS(
  context: vscode.ExtensionContext,
  core: Core,
  keyboardRow: () => void,
): RevealRegistry {
  supported = canRevealInOS({
    desktop: vscode.env.uiKind === vscode.UIKind.Desktop,
    remoteName: vscode.env.remoteName,
    version: vscode.version,
  });
  void vscode.commands.executeCommand('setContext', REVEAL_CONTEXT_KEY, supported);
  for (const id of REVEAL_COMMANDS) {
    context.subscriptions.push(
      vscode.commands.registerCommand(id, async (...args: unknown[]) => {
        if (revealTargetOf(args) !== undefined) await revealRow(core, args);
        else keyboardRow();
      }),
    );
  }
  for (const id of REVEAL_FOLDER_COMMANDS) {
    context.subscriptions.push(
      vscode.commands.registerCommand(id, (...args: unknown[]) => revealRow(core, args, true)),
    );
  }
  const registry: RevealRegistry = {
    supported,
    recent: () => [...recent],
    clear: () => {
      recent.length = 0;
    },
  };
  core.debugRegistry.set('revealInOS', registry);
  return registry;
}
