/**
 * The open repositories' rebase monitors, and whether any of them is stopped
 * in a rebase: what the Command Palette's Continue, Skip and Abort Rebase wait
 * for (`geet.rebase.active`).
 *
 * A repository's state is read before it is announced, so one opened in the
 * middle of a rebase is rebasing from the start, and its monitor has nothing
 * to report until something changes. The answer is therefore given when a
 * repository joins, and when one leaves, not only when a monitor speaks
 * (POST-P14ez). vscode-free.
 */
import type { RepoHandle } from '../../core/core';
import { canonicalKey } from '../../core/repoDiscovery';
import { RebaseStateMonitor } from './stateMonitor';

export class RebaseMonitors {
  private readonly byRoot = new Map<string, RebaseStateMonitor>();
  /** The last answer given; none at first, for an extension host started again beside an old one's. */
  private told: boolean | undefined;

  /** @param onActive told whether any repository is in a rebase: at the first one, then at each change. */
  constructor(private readonly onActive: (active: boolean) => void) {}

  /** The monitor of the repository at `root`, while it is open. */
  of(root: string): RebaseStateMonitor | undefined {
    return this.byRoot.get(canonicalKey(root));
  }

  /** Watches `repo` until it is closed. */
  attach(repo: RepoHandle): void {
    const key = canonicalKey(repo.root);
    const monitor = new RebaseStateMonitor(repo);
    this.byRoot.set(key, monitor);
    repo.disposables.add(monitor);
    // A rebase that starts has a first step to report. A stop on conflicts is
    // the conflicts dialog's to tell, and the Repositories panel's banner
    // offers Continue, Skip and Abort: a toast here was one notice too many
    // (POST-QA).
    repo.disposables.add(monitor.onDidChangeProgress(() => this.tell()));
    repo.disposables.add(monitor.onDidEnd(() => this.tell()));
    repo.disposables.add({
      dispose: () => {
        this.byRoot.delete(key);
        this.tell();
      },
    });
    this.tell();
  }

  private tell(): void {
    const active = [...this.byRoot.values()].some((m) => m.isRebasing);
    if (active === this.told) return;
    this.told = active;
    this.onActive(active);
  }
}
