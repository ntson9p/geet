/**
 * POST-P14dq — *Reveal in Explorer View* on the Commit window's file, folder and
 * repository rows: the row's file or folder shown in VS Code's own Explorer,
 * the side bar's file tree, its folders opened down to it and it selected.
 * VS Code's words and place for the item: its Git view, editor tabs and search
 * results say *Reveal in Explorer View*, right after the OS file manager's
 * *Reveal in File Explorer*. It runs VS Code's own `revealInExplorer`, which
 * brings the Explorer into the side bar, so the Commit window leaves view there,
 * as VS Code's Git view does; with Geet in the Secondary Side Bar both stay.
 * Unlike the OS item it works in a remote window too: the Explorer is VS Code's.
 *
 * A deleted row has nothing to show, so it offers *Reveal Folder in Explorer
 * View* instead: the folder the file (or folder) was in, or the nearest one
 * above it still on disk. VS Code's Git view offers its item there and then
 * does nothing. A row gone since the list was drawn shows its folder the same
 * way, and says why.
 *
 * The Explorer lists only the folders open in this window. A repository whose
 * root is above the folder opened (Geet finds the repository a folder is in)
 * can have changes outside it: those say so rather than doing nothing, which
 * is what VS Code would do with them.
 *
 * Like the OS item, it shows the row the menu was opened on, never the rest of
 * a selection: the Explorer selects one place, as VS Code's Git view does.
 * IntelliJ's Commit tool window has no such item (its *Select In…*, Alt+F1, does
 * it from anywhere); no key is bound, as in VS Code.
 */
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Core } from '../core/core';
import { showInfo } from '../ui/notices';
import { enclosingFolders, folderHolding, REPOSITORY_FOLDER, revealPath, revealTargetOf } from '../ui/revealTarget';

/** The path with links followed and Windows' 8.3 names expanded, or as it is when it cannot be read. */
function realPathOf(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

/** The row's own file or folder. */
export const REVEAL_IN_EXPLORER = 'geet.revealInExplorer';
/** A deleted row's: the folder it was in, or the nearest one above still on disk. */
export const REVEAL_FOLDER_IN_EXPLORER = 'geet.revealFolderInExplorer';

/** What a reveal did. Integration tests read it: under `GEET_TEST` the Explorer is left as it is. */
export interface ExplorerRevealRecord {
  /**
   * `revealed`: the row's file or folder; `folder`: the folder it was in (a
   * deleted row, or one gone since the list was drawn); `outside`: not in this
   * window's folders; `missing`: nothing of it on disk, its repository included.
   */
  readonly outcome: 'revealed' | 'folder' | 'outside' | 'missing';
  /** What was shown, or would have been, absolute. */
  readonly path?: string;
}

/** The `revealInExplorer` debug registry. */
export interface ExplorerRevealRegistry {
  recent(): readonly ExplorerRevealRecord[];
  clear(): void;
}

const RECENT_LIMIT = 50;
const recent: ExplorerRevealRecord[] = [];

function record(entry: ExplorerRevealRecord): void {
  recent.push(entry);
  if (recent.length > RECENT_LIMIT) recent.splice(0, recent.length - RECENT_LIMIT);
}

/** Whether the file or folder is there; a dangling link counts, the Explorer lists it. */
async function onDisk(fullPath: string): Promise<boolean> {
  try {
    await fsp.lstat(fullPath);
    return true;
  } catch {
    return false;
  }
}

async function isFolder(fullPath: string): Promise<boolean> {
  try {
    return (await fsp.stat(fullPath)).isDirectory();
  } catch {
    return false;
  }
}

/** The nearest folder `relPath` was in that is still on disk, the repository's own last; absolute. */
async function nearestFolder(root: string, relPath: string): Promise<string | undefined> {
  for (const rel of enclosingFolders(relPath)) {
    const full = rel === REPOSITORY_FOLDER ? root : path.join(root, ...rel.split('/'));
    if (await isFolder(full)) return full;
  }
  return undefined;
}

/**
 * Shows the row the arguments name (`revealTargetOf`) in the Explorer: its file
 * or folder, or with `folderOnly` (a deleted row) the folder it was in.
 */
export async function revealRowInExplorer(core: Core, args: readonly unknown[], folderOnly: boolean): Promise<void> {
  const target = revealTargetOf(args);
  if (target === undefined) return;
  const repo = core.getRepo(target.repoRoot);
  if (!repo) return;
  const shown = target.relPath === REPOSITORY_FOLDER ? path.basename(repo.root) : target.relPath;
  let full = revealPath(repo.root, target);
  let outcome: ExplorerRevealRecord['outcome'] = 'revealed';
  // A deleted file has nothing to show. A folder row of deleted files is only
  // most likely gone (its unchanged files would keep it): still there, it is shown.
  const itself = (!folderOnly || target.folder) && (await onDisk(full));
  if (!itself) {
    const folder = await nearestFolder(repo.root, target.relPath);
    if (folder === undefined) {
      record({ outcome: 'missing', path: full });
      showInfo(vscode.l10n.t('{0} is no longer on disk.', shown));
      return;
    }
    // Drawn as there, gone since: its folder, and why.
    if (!folderOnly) showInfo(vscode.l10n.t('{0} is no longer on disk; the folder it was in is shown.', shown));
    full = folder;
    outcome = 'folder';
  }
  // The Explorer knows a file by its folder's own address: the folder as it was
  // opened (an 8.3 name, a link) may be spelled otherwise than the repository.
  const folders = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file');
  const holding = folderHolding(
    realPathOf(full),
    folders.map((f) => realPathOf(f.uri.fsPath)),
  );
  const folder = holding !== undefined ? folders[holding.index] : undefined;
  if (holding === undefined || folder === undefined) {
    record({ outcome: 'outside', path: full });
    showInfo(vscode.l10n.t("{0} is outside this window's folders, so the Explorer can't show it.", shown));
    return;
  }
  const uri = vscode.Uri.joinPath(folder.uri, ...holding.parts);
  record({ outcome, path: full });
  // The tests leave the side bar to the views they drive.
  if (process.env['GEET_TEST'] === '1') return;
  try {
    await vscode.commands.executeCommand('revealInExplorer', uri);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    core.output.appendLine(`[reveal in Explorer] ${full}: ${message}`);
    void vscode.window.showWarningMessage(vscode.l10n.t("Couldn't show it in the Explorer: {0}", message));
  }
}

/** Registers the two commands. They need a row: the menus give theirs, and nothing else calls them. */
export function registerRevealInExplorer(context: vscode.ExtensionContext, core: Core): ExplorerRevealRegistry {
  context.subscriptions.push(
    vscode.commands.registerCommand(REVEAL_IN_EXPLORER, (...args: unknown[]) => revealRowInExplorer(core, args, false)),
    vscode.commands.registerCommand(REVEAL_FOLDER_IN_EXPLORER, (...args: unknown[]) =>
      revealRowInExplorer(core, args, true),
    ),
  );
  const registry: ExplorerRevealRegistry = {
    recent: () => [...recent],
    clear: () => {
      recent.length = 0;
    },
  };
  core.debugRegistry.set('revealInExplorer', registry);
  return registry;
}
