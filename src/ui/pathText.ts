/**
 * Copy Path and Copy Relative Path, the parts free of `vscode`: how a copied
 * path is written. As VS Code's Explorer writes it: several one a line, a
 * relative one below its workspace folder, with the separator VS Code's own
 * setting names. The Log's Changed Files menu (POST-P14eb) and the Commit
 * window's (POST-P14eo) share it, through `copyPaths.ts`. Unit-tested.
 */

/**
 * Copy Relative Path's text for one path, as VS Code's Explorer copies it: the
 * path below the workspace folder holding it, with the separator its
 * `explorer.copyRelativePathSeparator` setting names (`auto`: the system's).
 */
export function relativePathText(relative: string, setting: unknown, platform: NodeJS.Platform): string {
  const sep = setting === '/' || setting === '\\' ? setting : platform === 'win32' ? '\\' : '/';
  return relative.replace(/[\\/]/gu, sep);
}

/**
 * The path of `full` below the innermost of `folders` holding it, as VS Code
 * picks the workspace folder, or undefined when none does (nor for a folder
 * itself). Copy Relative Path asks VS Code
 * first; this answers when the workspace folder was opened by another
 * spelling of the same folder than the repository's root — through a link
 * (macOS's `/var` for `/private/var`) or a Windows 8.3 short name — once the
 * caller has given the folders' real paths. `p`: the platform's `path`.
 */
export function relativeWithin(
  full: string,
  folders: readonly string[],
  p: { relative(from: string, to: string): string; isAbsolute(path: string): boolean },
): string | undefined {
  let best: string | undefined;
  for (const folder of folders) {
    const rel = p.relative(folder, full);
    const inside = rel !== '' && rel !== '..' && !rel.startsWith('../') && !rel.startsWith('..\\') && !p.isAbsolute(rel);
    // The innermost folder leaves the shortest path below it.
    if (inside && (best === undefined || rel.length < best.length)) best = rel;
  }
  return best;
}

/** Several copied paths, one a line, as VS Code joins them: `\r\n` on Windows. */
export function joinCopiedPaths(lines: readonly string[], platform: NodeJS.Platform): string {
  return lines.join(platform === 'win32' ? '\r\n' : '\n');
}
