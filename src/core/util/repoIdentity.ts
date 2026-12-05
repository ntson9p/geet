/**
 * Stable per-repo identity for global-state keys (favorites, message
 * history): the origin remote URL hashed — survives re-clones — falling back
 * to the repo root path.
 */
import * as crypto from 'node:crypto';
import type { RepoHandle } from '../core';

/**
 * POST-P14ed: the read itself is kept, so that the Branches panel, its popup
 * and the message history — all of which ask as a window opens — share one
 * `git config` run per repository instead of one each. A read that fails is
 * forgotten: the next one asks again.
 */
const cache = new Map<string, Promise<string>>();

export function repoIdentityHash(repo: RepoHandle): Promise<string> {
  const cached = cache.get(repo.root);
  if (cached !== undefined) return cached;
  const read = readIdentityHash(repo);
  cache.set(repo.root, read);
  read.catch(() => {
    if (cache.get(repo.root) === read) cache.delete(repo.root);
  });
  return read;
}

async function readIdentityHash(repo: RepoHandle): Promise<string> {
  const result = await repo.queue.enqueue({
    label: 'read remote url',
    kind: 'read',
    run: (git, token) =>
      git.exec(repo.root, ['config', '--get', 'remote.origin.url'], {
        structured: true,
        noOptionalLocks: true,
        allowNonZeroExit: true,
        token,
      }),
  });
  const identity =
    result.exitCode === 0 && result.stdout.trim().length > 0 ? result.stdout.trim() : repo.root;
  return crypto.createHash('sha256').update(identity).digest('hex').slice(0, 16);
}
