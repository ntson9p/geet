import * as crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { RepoHandle } from '../../../../src/core/core';
import { repoIdentityHash } from '../../../../src/core/util/repoIdentity';
import { RefService, type FavoritesStorage } from '../../../../src/branches/refService';

// POST-P14ed: the Branches panel, its popup and the message history all ask a
// repository's identity as a window opens; one `git config` run answers them.

let next = 0;

interface Fake {
  repo: RepoHandle;
  /** `git config` runs so far. */
  reads: number;
  /** What the next read prints; `fail` makes it throw. */
  answer: { stdout: string; exitCode: number } | 'fail';
  /** Holds the reads until released, so that several can ask at once. */
  release: () => void;
}

function fake(): Fake {
  let open: () => void = () => undefined;
  let gate = new Promise<void>((resolve) => (open = resolve));
  const f: Fake = {
    reads: 0,
    answer: { stdout: 'https://example.com/team/app.git\n', exitCode: 0 },
    release: () => open(),
    repo: undefined as unknown as RepoHandle,
  };
  const git = {
    exec: async () => {
      f.reads++;
      await gate;
      gate = new Promise<void>((resolve) => (open = resolve));
      if (f.answer === 'fail') throw new Error('cancelled');
      return { ...f.answer, stderr: '' };
    },
  };
  f.repo = {
    root: `/fake/identity-${++next}`,
    queue: { enqueue: (op: { run: (g: unknown, token: unknown) => Promise<unknown> }) => op.run(git, {}) },
    model: { snapshot: { refs: [] } },
  } as unknown as RepoHandle;
  return f;
}

const hashOf = (text: string): string => crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);

describe('repoIdentityHash', () => {
  it('hashes the origin URL, as it always has', async () => {
    const f = fake();
    f.release();
    expect(await repoIdentityHash(f.repo)).toBe(hashOf('https://example.com/team/app.git'));
  });

  it('falls back to the root without an origin', async () => {
    const f = fake();
    f.answer = { stdout: '', exitCode: 1 };
    f.release();
    expect(await repoIdentityHash(f.repo)).toBe(hashOf(f.repo.root));
  });

  it('reads once for every caller, even those asking while the read runs', async () => {
    const f = fake();
    const asks = [repoIdentityHash(f.repo), repoIdentityHash(f.repo), repoIdentityHash(f.repo)];
    f.release();
    const answers = await Promise.all(asks);
    expect(new Set(answers).size).toBe(1);
    expect(await repoIdentityHash(f.repo)).toBe(answers[0]);
    expect(f.reads).toBe(1);
  });

  it('forgets a read that failed: the next caller asks again', async () => {
    const f = fake();
    f.answer = 'fail';
    const first = repoIdentityHash(f.repo);
    f.release();
    await expect(first).rejects.toThrow('cancelled');
    f.answer = { stdout: 'https://example.com/x.git\n', exitCode: 0 };
    const second = repoIdentityHash(f.repo);
    f.release();
    expect(await second).toBe(hashOf('https://example.com/x.git'));
    expect(f.reads).toBe(2);
  });
});

describe('RefService favourites key (POST-P14ed)', () => {
  function storage(): FavoritesStorage & { keys: string[] } {
    const map = new Map<string, readonly string[]>();
    return {
      keys: [],
      get(k) {
        return map.get(k);
      },
      update(k, v) {
        this.keys.push(k);
        map.set(k, v);
      },
    };
  }

  it('keeps its key, `geet.favorites.<identity>`, and shares the identity read', async () => {
    const f = fake();
    const kept = storage();
    const service = new RefService(f.repo, kept, () => 5);
    const both = Promise.all([service.toggleFavorite('main'), repoIdentityHash(f.repo)]);
    f.release();
    const [, hash] = await both;
    expect(kept.keys).toEqual([`geet.favorites.${hash}`]);
    expect(hash).toBe(hashOf('https://example.com/team/app.git'));
    expect(f.reads).toBe(1);
    expect(await service.getFavorites()).toEqual(new Set(['main']));
  });
});
