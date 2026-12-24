/**
 * What a row that may be gone still has on disk: itself, or the folder it was
 * in. Reveal in Explorer View (POST-P14dq) and the OS file manager's item
 * (POST-P14ep) both fall back to it. Free of `vscode`.
 */
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { enclosingFolders, REPOSITORY_FOLDER } from '../ui/revealTarget';

/** Whether the file or folder is there; a dangling link counts, both explorers list it. */
export async function onDisk(fullPath: string): Promise<boolean> {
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
export async function nearestFolder(root: string, relPath: string): Promise<string | undefined> {
  for (const rel of enclosingFolders(relPath)) {
    const full = rel === REPOSITORY_FOLDER ? root : path.join(root, ...rel.split('/'));
    if (await isFolder(full)) return full;
  }
  return undefined;
}
