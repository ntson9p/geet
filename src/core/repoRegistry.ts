/**
 * POST-P14ed: which repositories are open, which are still opening, and the
 * order the list shows them in.
 *
 * Geet used to show nothing until every repository of the window had been
 * opened; a folder of twenty checkouts kept its views empty for seconds. Now
 * it shows once the first ones are open and the rest join one by one, the way
 * a repository cloned later always has. For that to change nothing else:
 *
 * - a repository is in the list (and found by key or path) only once it is
 *   open — the moment `Core` announces it — so a feature never meets one
 *   twice, nor one it has not been told about;
 * - the list keeps the order it always had, the order the repositories were
 *   found in, however the opening finishes: each key's place is reserved
 *   when it is found, and a repository that goes away gives its place up;
 * - a repository still opening is found only by `forPath(…, true)`, which
 *   routes file events to it as before, so an edit made meanwhile is read;
 * - a path inside a repository not open yet is in no repository
 *   (`openForPath`), rather than in the one around it, which a nested
 *   repository's files would otherwise be taken for meanwhile;
 * - what is still to open is known (`isPending`, `pendingRoots`), so a
 *   feature that remembers a repository waits for it rather than forgetting
 *   it, or taking another in its place.
 *
 * vscode-free; keys are canonical (`canonicalKey`).
 */

export interface RegistryHandle {
  readonly disposables: { dispose(): void };
}

export class RepoRegistry<H extends RegistryHandle> {
  private readonly open = new Map<string, H>();
  private readonly opening = new Map<string, H>();
  /** Every key with a place in the list, in list order. */
  private order: string[] = [];
  /** The root each placed key was found as. */
  private readonly roots = new Map<string, string>();

  /** The open repositories, in list order. */
  list(): H[] {
    const out: H[] = [];
    for (const key of this.order) {
      const handle = this.open.get(key);
      if (handle) out.push(handle);
    }
    return out;
  }

  /** The open repository with this key. */
  get(key: string): H | undefined {
    return this.open.get(key);
  }

  /** Whether the key is open or opening. */
  has(key: string): boolean {
    return this.open.has(key) || this.opening.has(key);
  }

  /** Whether the key has a place in the list but is not open: opening, or waiting to. */
  isPending(key: string): boolean {
    return !this.open.has(key) && this.roots.has(key);
  }

  /** The roots that have a place in the list and are not open yet, in list order. */
  pendingRoots(): string[] {
    const out: string[] = [];
    for (const key of this.order) {
      if (this.open.has(key)) continue;
      const root = this.roots.get(key);
      if (root !== undefined) out.push(root);
    }
    return out;
  }

  /** The key of the innermost repository with a place in the list that holds the path with this key. */
  holderKey(key: string): string | undefined {
    let best: string | undefined;
    for (const rootKey of this.order) {
      if ((key === rootKey || key.startsWith(rootKey + '/')) && (best === undefined || rootKey.length > best.length)) {
        best = rootKey;
      }
    }
    return best;
  }

  /**
   * The repository that holds the path with this key, the innermost one, when
   * it is open; none while that one is still to open — not the one around it.
   */
  openForPath(key: string): H | undefined {
    const holder = this.holderKey(key);
    return holder === undefined ? undefined : this.open.get(holder);
  }

  /**
   * The open repository whose root holds the path with this key, the
   * innermost one; with `includeOpening`, one still opening counts too.
   */
  forPath(key: string, includeOpening = false): H | undefined {
    let best: H | undefined;
    let bestLen = -1;
    const consider = (map: ReadonlyMap<string, H>): void => {
      for (const [rootKey, handle] of map) {
        if ((key === rootKey || key.startsWith(rootKey + '/')) && rootKey.length > bestLen) {
          best = handle;
          bestLen = rootKey.length;
        }
      }
    };
    consider(this.open);
    if (includeOpening) consider(this.opening);
    return best;
  }

  /**
   * Forgets every repository whose key is not in `keep`. One still opening
   * is disposed here — nobody was told about it; the open ones are returned
   * in list order, for the caller to dispose and announce.
   */
  retain(keep: ReadonlySet<string>): H[] {
    const gone: H[] = [];
    for (const key of this.order) {
      if (keep.has(key)) continue;
      const handle = this.open.get(key);
      if (handle) gone.push(handle);
    }
    for (const key of [...this.open.keys()]) {
      if (!keep.has(key)) this.open.delete(key);
    }
    for (const [key, handle] of [...this.opening]) {
      if (keep.has(key)) continue;
      this.opening.delete(key);
      handle.disposables.dispose();
    }
    this.order = this.order.filter((key) => keep.has(key));
    for (const key of [...this.roots.keys()]) {
      if (!keep.has(key)) this.roots.delete(key);
    }
    return gone;
  }

  /** Gives each root a place at the end of the list, unless its key has one. */
  reserve(entries: ReadonlyArray<{ readonly key: string; readonly root: string }>): void {
    for (const { key, root } of entries) {
      if (this.roots.has(key)) continue;
      this.roots.set(key, root);
      this.order.push(key);
    }
  }

  /** Gives up a key's place: it did not open. */
  release(key: string): void {
    if (this.open.has(key) || this.opening.has(key)) return;
    this.order = this.order.filter((k) => k !== key);
    this.roots.delete(key);
  }

  startOpening(key: string, handle: H): void {
    this.opening.set(key, handle);
  }

  /** Whether `handle` is still the one opening at `key` (not removed meanwhile). */
  stillOpening(key: string, handle: H): boolean {
    return this.opening.get(key) === handle;
  }

  /**
   * Makes the repository opening at `key` open: in the list from now on.
   * False, and nothing changes, when it is no longer the one opening there.
   */
  finishOpening(key: string, handle: H): boolean {
    if (this.opening.get(key) !== handle) return false;
    this.opening.delete(key);
    this.open.set(key, handle);
    return true;
  }

  /** Drops a repository that turned out not to open: disposed, its place given up. */
  abandon(key: string, handle: H): void {
    if (this.opening.get(key) !== handle) return;
    this.opening.delete(key);
    handle.disposables.dispose();
    this.release(key);
  }

  /** Disposes everything, open or opening. */
  disposeAll(): void {
    for (const handle of this.open.values()) handle.disposables.dispose();
    for (const handle of this.opening.values()) handle.disposables.dispose();
    this.open.clear();
    this.opening.clear();
    this.order = [];
    this.roots.clear();
  }
}

/**
 * The repositories waiting to open, opened `width` at a time in queue order —
 * a new one starts as soon as one finishes. `bump` moves one still waiting to
 * the front: a view that remembers it is waiting for it.
 */
export class OpenQueue<T> {
  private readonly waiting: T[];

  constructor(
    items: readonly T[],
    private readonly keyOf: (item: T) => string,
  ) {
    this.waiting = [...items];
  }

  /** Opens them all; `open` must not throw. Stops starting new ones once `stopped()`. */
  async run(width: number, open: (item: T) => Promise<void>, stopped: () => boolean): Promise<void> {
    const worker = async (): Promise<void> => {
      for (;;) {
        if (stopped()) return;
        const next = this.waiting.shift();
        if (next === undefined) return;
        await open(next);
      }
    };
    // Counted first: each worker takes its first item as it starts.
    const count = Math.min(Math.max(1, width), this.waiting.length);
    const workers: Array<Promise<void>> = [];
    for (let i = 0; i < count; i++) workers.push(worker());
    await Promise.all(workers);
  }

  /** Moves the item with this key to the front, if it is still waiting. */
  bump(key: string): void {
    const i = this.waiting.findIndex((item) => this.keyOf(item) === key);
    if (i <= 0) return;
    const [item] = this.waiting.splice(i, 1);
    this.waiting.unshift(item as T);
  }
}

/**
 * The repositories a window opens before Geet shows itself, from `pending`
 * (in list order): the first one listed — what a view shows when nothing
 * says otherwise — and, when there are several, also the one holding the
 * active editor's file, else the next one listed. Two, so that a window of
 * several repositories shows as one from its first paint (the Repositories
 * view, the status-bar item), and the editor's repository is there at once.
 */
export function firstToOpen<T>(
  pending: readonly T[],
  keyOf: (item: T) => string,
  activeKey: string | undefined,
): T[] {
  const first = pending[0];
  if (first === undefined) return [];
  if (pending.length === 1) return [first];
  let active: T | undefined;
  if (activeKey !== undefined) {
    let bestLen = -1;
    for (const item of pending) {
      const key = keyOf(item);
      if ((activeKey === key || activeKey.startsWith(key + '/')) && key.length > bestLen) {
        active = item;
        bestLen = key.length;
      }
    }
  }
  const second = active !== undefined && active !== first ? active : pending[1];
  return second === undefined ? [first] : [first, second];
}
