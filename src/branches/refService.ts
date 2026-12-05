/**
 * RefService (P2-T1): branch metadata on top of the RepositoryModel — when each
 * branch was last used, from the reflog's switches, and favorites persisted per
 * repo-identity (remote-URL hash so favorites survive re-clones). vscode-free:
 * storage is injected.
 */
import * as crypto from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { RepoHandle } from '../core/core';
import { CHECKOUT_GREP, parseCheckoutEvents, REFLOG_ARGS, type CheckoutEvent } from '../core/git/parsers/reflog';
import type { RefInfo } from '../core/model/refs';
import { Emitter, type Event } from '../core/util/events';

export interface FavoritesStorage {
  get(key: string): readonly string[] | undefined;
  update(key: string, value: readonly string[]): Promise<void> | void;
}

/** Branch switches read from the reflog: months of them for most people. */
export const RECENT_SWITCHES_READ = 1000;

export interface BranchUse {
  readonly name: string;
  /** Unix seconds: the last time HEAD was on it, as the reflog's switches say. */
  readonly time: number;
}

/**
 * POST-P14do: the last time each branch was used, the last used first. Until
 * then a score of how often and how lately each was switched to (halving every
 * 14 days), which put branches switched between sixteen times two weeks ago
 * above the one left yesterday, while the list's dates said nothing of it.
 *
 * A branch is in use from a switch to it until the switch away from it, so its
 * last use is its newest switch either way: away (when it was left), or to it,
 * for the branch checked out now. The branch a clone started on is only ever
 * switched away from, and so counts too. Each switch is newest first in
 * `events`, as the reflog lists them; a switch in the same second as another
 * keeps that order. Branches since deleted are left out (`existing`).
 */
export function lastUsedBranches(
  events: readonly CheckoutEvent[],
  existing: ReadonlySet<string>,
): BranchUse[] {
  const seen = new Set<string>();
  const out: BranchUse[] = [];
  for (const e of events) {
    // The branch left, then the one arrived at: the arrival is the newer of the two.
    for (const name of [e.to, e.from]) {
      if (seen.has(name) || !existing.has(name)) continue;
      seen.add(name);
      out.push({ name, time: e.time });
    }
  }
  // Newest first already, unless a clock was set back between switches: then by
  // time, as the panel sorts them, so the popup agrees with it. The reflog's
  // order breaks ties: switches a script makes in the same second.
  return out
    .map((use, i) => ({ use, i }))
    .sort((a, b) => b.use.time - a.use.time || a.i - b.i)
    .map(({ use }) => use);
}

/**
 * The Branches popup's Recent, beyond the branch checked out (which heads the
 * section, POST-P14dv): the last used other branches, the last used first,
 * `count` of them.
 */
export function recentOf(uses: readonly BranchUse[], current: string | undefined, count: number): string[] {
  return uses
    .map((u) => u.name)
    .filter((name) => name !== current)
    .slice(0, Math.max(0, count));
}

/**
 * POST-P14ec: what a size and a modified time say of HEAD's reflog — the same
 * stamp, the same switches. Git appends a line for every move of HEAD and
 * rewrites the file to expire it, so either changes the size or the time.
 */
export function reflogStamp(stat: { size: number; mtimeMs: number }): string {
  return `${stat.size}:${stat.mtimeMs}`;
}

export class RefService {
  private readonly _onDidChangeFavorites = new Emitter<void>();
  readonly onDidChangeFavorites: Event<void> = this._onDidChangeFavorites.event;
  private favoritesKeyCache: string | undefined;
  /** The last read of the reflog's switches, and the stamp of HEAD's reflog before it. */
  private switches: { stamp: string; events: Promise<readonly CheckoutEvent[] | undefined> } | undefined;

  constructor(
    private readonly repo: RepoHandle,
    private readonly storage: FavoritesStorage,
    private readonly recentCount: () => number,
  ) {}

  get localBranches(): RefInfo[] {
    return this.repo.model.snapshot.refs.filter((r) => r.type === 'head');
  }

  get remoteBranches(): RefInfo[] {
    return this.repo.model.snapshot.refs.filter(
      (r) => r.type === 'remote' && r.symrefTarget === undefined,
    );
  }

  get tags(): RefInfo[] {
    return this.repo.model.snapshot.refs.filter((r) => r.type === 'tag');
  }

  get currentBranch(): RefInfo | undefined {
    return this.repo.model.snapshot.refs.find((r) => r.type === 'head' && r.isHead);
  }

  /**
   * POST-P14do: every local branch the reflog's switches name, the last used
   * first, the checked-out one included: what the Branches panel's Recently
   * Used order and its dates read. None when there is no reflog yet.
   */
  async getLastUsed(): Promise<BranchUse[]> {
    const events = await this.checkoutEvents();
    if (events === undefined) return [];
    const existing = new Set(this.localBranches.map((b) => b.name));
    return lastUsedBranches(events, existing);
  }

  /**
   * The reflog's branch switches. POST-P14ec: git reads them again only once
   * HEAD's reflog has changed — one `stat` says so, no process — so the
   * Branches popup asks git once per switch, not every time it opens (it
   * asked every repository's, and 20 git processes at once kept it empty for
   * seconds). Calls with the same stamp share one read. Without the file (a
   * reftable repository, `core.logAllRefUpdates` off) every call asks git, as
   * before; a read that fails is not kept.
   */
  private async checkoutEvents(): Promise<readonly CheckoutEvent[] | undefined> {
    const stamp = await this.headReflogStamp();
    if (stamp !== undefined && this.switches?.stamp === stamp) return this.switches.events;
    const events = this.readCheckoutEvents();
    if (stamp === undefined) return events;
    const entry = { stamp, events };
    this.switches = entry;
    const forget = (): void => {
      if (this.switches === entry) this.switches = undefined;
    };
    events.then((read) => {
      if (read === undefined) forget();
    }, forget);
    return events;
  }

  /** The stamp of this worktree's HEAD reflog, or undefined when it cannot be read. */
  private async headReflogStamp(): Promise<string | undefined> {
    try {
      return reflogStamp(await fs.stat(path.join(this.repo.dirs.gitDir, 'logs', 'HEAD')));
    } catch {
      return undefined;
    }
  }

  private async readCheckoutEvents(): Promise<readonly CheckoutEvent[] | undefined> {
    const result = await this.repo.queue.enqueue({
      label: 'read reflog',
      kind: 'read',
      run: (git, token) =>
        git.exec(this.repo.root, ['reflog', ...REFLOG_ARGS, CHECKOUT_GREP, '-n', String(RECENT_SWITCHES_READ)], {
          structured: true,
          noOptionalLocks: true,
          allowNonZeroExit: true,
          token,
        }),
    });
    return result.exitCode === 0 ? parseCheckoutEvents(result.stdout) : undefined;
  }

  /** `geet.branches.recentCount`: how many branches Recent lists beyond the one checked out. */
  get recentLimit(): number {
    return this.recentCount();
  }

  /**
   * The Branches popup's Recent beyond the branch checked out: the last used
   * branches, the last used first, up to `geet.branches.recentCount`
   * (`recentOf`). The checked-out one heads the section, so it is left out here.
   */
  async getRecentBranches(): Promise<string[]> {
    return recentOf(await this.getLastUsed(), this.currentBranch?.name, this.recentCount());
  }

  // ---- Favorites -----------------------------------------------------------

  /** Stable per-repo identity: first remote URL hashed, else the root path. */
  private async favoritesKey(): Promise<string> {
    if (this.favoritesKeyCache) return this.favoritesKeyCache;
    const result = await this.repo.queue.enqueue({
      label: 'read remote url',
      kind: 'read',
      run: (git, token) =>
        git.exec(this.repo.root, ['config', '--get', 'remote.origin.url'], {
          structured: true,
          noOptionalLocks: true,
          allowNonZeroExit: true,
          token,
        }),
    });
    const identity = result.exitCode === 0 && result.stdout.trim().length > 0
      ? result.stdout.trim()
      : this.repo.root;
    this.favoritesKeyCache = `geet.favorites.${crypto
      .createHash('sha256')
      .update(identity)
      .digest('hex')
      .slice(0, 16)}`;
    return this.favoritesKeyCache;
  }

  async getFavorites(): Promise<Set<string>> {
    const key = await this.favoritesKey();
    return new Set(this.storage.get(key) ?? []);
  }

  /**
   * POST-P14ec: the starred branches without waiting — once this repository's
   * key is known (`getFavorites` asks git for it once); before that, undefined.
   */
  favoritesNow(): Set<string> | undefined {
    const key = this.favoritesKeyCache;
    return key !== undefined ? new Set(this.storage.get(key) ?? []) : undefined;
  }

  async toggleFavorite(branch: string): Promise<boolean> {
    const key = await this.favoritesKey();
    const favorites = new Set(this.storage.get(key) ?? []);
    let nowFavorite: boolean;
    if (favorites.has(branch)) {
      favorites.delete(branch);
      nowFavorite = false;
    } else {
      favorites.add(branch);
      nowFavorite = true;
    }
    await this.storage.update(key, [...favorites]);
    this._onDidChangeFavorites.fire();
    return nowFavorite;
  }

  dispose(): void {
    this._onDidChangeFavorites.dispose();
  }
}
