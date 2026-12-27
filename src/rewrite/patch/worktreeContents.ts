/**
 * POST-P14fc — what files in the working tree hold, as git would store them, to
 * tell whether running a git command changed any. By git's own `hash-object`,
 * so a line ending or a filter git leaves out of a file's content is no change.
 */
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import type { CancelToken, GitExecutor } from '../../core/git/executor';

/** A path with nothing at it. */
const NOTHING = 'nothing';

/** What is at the path when that takes no git: a link's target, or nothing. `undefined`: cannot tell. */
async function plainContent(full: string): Promise<{ readonly known?: string; readonly file?: { readonly runs: boolean } }> {
  try {
    const stat = await fsp.lstat(full);
    if (stat.isSymbolicLink()) return { known: `link ${await fsp.readlink(full)}` };
    // Not a file: a submodule's folder, whose commit git keeps in the index.
    return stat.isFile() ? { file: { runs: (stat.mode & 0o100) !== 0 } } : {};
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    return code === 'ENOENT' || code === 'ENOTDIR' ? { known: NOTHING } : {};
  }
}

/**
 * Each path's content, as a string equal for equal content. `undefined` for one
 * that cannot be told: a folder, a file git could not read.
 */
export async function contentsOf(
  git: Pick<GitExecutor, 'exec'>,
  root: string,
  relPaths: readonly string[],
  token?: CancelToken,
): Promise<Map<string, string | undefined>> {
  const out = new Map<string, string | undefined>();
  const files: Array<{ readonly relPath: string; readonly runs: boolean }> = [];
  for (const relPath of new Set(relPaths)) {
    const { known, file } = await plainContent(path.join(root, ...relPath.split('/')));
    out.set(relPath, known);
    // One path a line is how git is told them; a name it would read otherwise stays untold.
    if (file !== undefined && !/[\r\n]|^"/u.test(relPath)) files.push({ relPath, runs: file.runs });
  }
  if (files.length === 0) return out;
  const res = await git.exec(root, ['hash-object', '--stdin-paths'], {
    stdin: `${files.map((f) => f.relPath).join('\n')}\n`,
    structured: true,
    allowNonZeroExit: true,
    noOptionalLocks: true,
    ...(token !== undefined ? { token } : {}),
  });
  const hashes = res.stdout.split('\n').filter((line) => line.length > 0);
  if (res.exitCode !== 0 || hashes.length !== files.length) return out;
  files.forEach((f, i) => out.set(f.relPath, `${f.runs ? 'program' : 'file'} ${hashes[i]!}`));
  return out;
}

/** The paths whose content is known to be the same as `before`. */
export function unchangedSince(
  before: ReadonlyMap<string, string | undefined>,
  now: ReadonlyMap<string, string | undefined>,
): string[] {
  return [...before].flatMap(([relPath, was]) => (was !== undefined && now.get(relPath) === was ? [relPath] : []));
}
