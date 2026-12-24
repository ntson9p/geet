/**
 * Copy Path and Copy Relative Path on Geet's file rows: the Log's Changed Files
 * (POST-P14eb) and the Commit window's changes (POST-P14eo). VS Code's Explorer
 * items, and its result: each row's own path, one a line. The words are
 * `pathText.ts`'s; this asks VS Code for the workspace folders and its separator
 * setting, and fills the clipboard. A path needs nothing on disk: a deleted
 * file's is copied too.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { joinCopiedPaths, relativePathText, relativeWithin } from './pathText';

/**
 * The path below its workspace folder, as VS Code's Explorer copies it. A
 * repository's root is its real path; a workspace folder opened through a
 * link or a Windows 8.3 short name spells the same folder otherwise, and
 * VS Code then gives the full path back: the folders' real paths answer.
 */
function relativeToWorkspace(full: string): string {
  const viaVsCode = vscode.workspace.asRelativePath(vscode.Uri.file(full), false);
  if (!path.isAbsolute(viaVsCode)) return viaVsCode;
  const real: string[] = [];
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    if (folder.uri.scheme !== 'file') continue;
    try {
      real.push(fs.realpathSync.native(folder.uri.fsPath));
    } catch {
      // A folder gone from the disk holds nothing.
    }
  }
  return relativeWithin(full, real, path) ?? viaVsCode;
}

/** Copies absolute paths, whole or below their workspace folders; none leaves the clipboard as it was. */
export async function copyPaths(fullPaths: readonly string[], as: 'path' | 'relativePath'): Promise<void> {
  if (fullPaths.length === 0) return;
  const setting = vscode.workspace.getConfiguration('explorer').get('copyRelativePathSeparator');
  const lines =
    as === 'path'
      ? fullPaths
      : fullPaths.map((full) => relativePathText(relativeToWorkspace(full), setting, process.platform));
  await vscode.env.clipboard.writeText(joinCopiedPaths(lines, process.platform));
}
