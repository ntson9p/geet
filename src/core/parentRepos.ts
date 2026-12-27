/**
 * Repositories above the open folders (POST-P14fg).
 *
 * `git rev-parse` looks upward, so a folder with no repository of its own is
 * found to belong to the one around it, however far up. That is right for a
 * package of a monorepo opened by itself, and wrong for someone who keeps
 * their home folder in git (dotfiles): every loose folder they open brought in
 * the whole home folder, its status read over everything they own. From the
 * folder alone the two look the same, so Geet asks first, as VS Code's own Git
 * does (`git.openRepositoryInParentFolders`), and remembers a yes for that
 * repository.
 *
 * vscode-free: the setting's value and the storage are handed in.
 */
import { canonicalKey } from './repoDiscovery';

/** `geet.openRepositoryInParentFolders`. */
export type ParentRepoMode = 'prompt' | 'always' | 'never';

/** The setting as read: anything it does not know asks, which opens nothing by itself. */
export function parentRepoMode(value: unknown): ParentRepoMode {
  return value === 'always' || value === 'never' ? value : 'prompt';
}

/** Where the repositories opened with *Open* are kept (`globalState`), as canonical keys. */
export const OPENED_PARENTS_KEY = 'geet.parentRepos.opened';

export interface ParentRepoStore {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void> | Promise<void>;
}

/**
 * The repositories the user said to open from a folder inside them. For every
 * window, as the answer is about the repository: opening another package of
 * the same monorepo does not ask again.
 */
export class OpenedParents {
  constructor(private readonly store: ParentRepoStore) {}

  has(root: string): boolean {
    return this.keys().includes(canonicalKey(root));
  }

  get size(): number {
    return this.keys().length;
  }

  async add(roots: readonly string[]): Promise<void> {
    const next = new Set([...this.keys(), ...roots.map((root) => canonicalKey(root))]);
    await this.store.update(OPENED_PARENTS_KEY, [...next].sort());
  }

  async clear(): Promise<void> {
    await this.store.update(OPENED_PARENTS_KEY, undefined);
  }

  private keys(): string[] {
    const kept = this.store.get<unknown>(OPENED_PARENTS_KEY);
    return Array.isArray(kept) ? kept.filter((key): key is string => typeof key === 'string') : [];
  }
}
