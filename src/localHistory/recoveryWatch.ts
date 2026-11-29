/**
 * Destruction detection & recovery prompts (P9-T4): tails .git/logs/HEAD for
 * resets and checkouts run outside Geet (a terminal, another tool) and, when
 * one lost work, says what and offers to get it back. Our own destructive ops
 * leave a quiet, frequency-capped status-bar hint instead: they take a Local
 * History snapshot first.
 *
 * POST-P14dp: a move warns only when it lost something (`lostWork`): commits
 * no branch, tag, remote branch or stash holds any more, or uncommitted
 * changes to tracked files gone with no stash to hold them. Before, a move
 * warned when its old HEAD was not an ancestor of the new one, or for a reset
 * with any file changed, untracked ones included: every switch away from a
 * branch ahead of the one switched to, every `git stash`, every
 * `git reset --soft`, while a forced checkout over changes went unnoticed.
 * The warning says what was lost in plain words, offers only what can get it
 * back, and can be turned off (`geet.localHistory.warnAfterExternalLoss`,
 * its Don't Show Again).
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Core, RepoHandle } from '../core/core';
import { parseReflog, REFLOG_ARGS } from '../core/git/parsers/reflog';
import { Emitter, type Event } from '../core/util/events';
import {
  classifyReflogSubject,
  lossMessage,
  lostWork,
  parseReflogLine,
  type DestructionKind,
  type LostWork,
} from './reflogParse';
import { ReflogTail } from './reflogTail';
import { showInfo } from '../ui/notices';
import { notifyWarning, type NotificationAction } from '../ui/notify';
import { writeSetting } from '../ui/writeSetting';

/** POST-P14dp: `geet.localHistory.warnAfterExternalLoss`, on unless turned off. */
export const WARN_SETTING = 'warnAfterExternalLoss';

function warningsOn(): boolean {
  return vscode.workspace.getConfiguration('geet.localHistory').get<boolean>(WARN_SETTING, true);
}

/** How near in time a stash must be to a reset to have taken its changes: `git stash` makes both at once. */
const STASH_WINDOW_SECONDS = 5;

/** Status kinds of a tracked file with uncommitted changes; untracked and ignored ones are left alone by a move. */
const TRACKED_CHANGE = new Set(['ordinary', 'renamed', 'copied', 'unmerged']);

/** The tracked files with uncommitted changes the model holds, and where HEAD was when it read them. */
interface ChangedFiles {
  readonly files: readonly string[];
  readonly head: string | undefined;
}

function changedFilesOf(repo: RepoHandle): ChangedFiles {
  const snap = repo.model.snapshot;
  return {
    files: snap.statusEntries.filter((e) => TRACKED_CHANGE.has(e.kind)).map((e) => e.path),
    head: snap.headSha,
  };
}

export interface DestructionEvent {
  repo: RepoHandle;
  kind: DestructionKind;
  oldSha: string;
  newSha: string;
  subject: string;
  /** True when tracked files had uncommitted changes just before the move. */
  hadDirtyFiles: boolean;
  /** POST-P14dp: what the move lost. */
  lost: LostWork;
}

export class RecoveryWatch implements vscode.Disposable {
  private readonly _onDidDetect = new Emitter<DestructionEvent>();
  readonly onDidDetectDestruction: Event<DestructionEvent> = this._onDidDetect.event;
  private readonly watchers: fs.FSWatcher[] = [];
  private readonly tails = new Map<string, ReflogTail>();
  /** Each repository's tracked files with uncommitted changes, as last seen: what a move may have lost. */
  private readonly changedByRepo = new Map<string, ChangedFiles>();
  private readonly hintShown = new Set<string>();
  private disposed = false;

  constructor(private readonly core: Core) {
    for (const repo of core.repos) this.attach(repo);
    core.onDidAddRepo((repo) => this.attach(repo));

    // Quiet hint after our own destructive ops (frequency-capped per label).
    for (const repo of core.repos) this.hookHints(repo);
    core.onDidAddRepo((repo) => this.hookHints(repo));
  }

  private hookHints(repo: RepoHandle): void {
    repo.disposables.add(
      repo.queue.onDidFinishMutation((e) => {
        if (!e.isDestructive || !e.succeeded) return;
        const capKey = e.snapshotLabel ?? e.label;
        if (this.hintShown.has(capKey)) return;
        this.hintShown.add(capKey);
        void vscode.window.setStatusBarMessage(
          vscode.l10n.t('$(history) Local History snapshot saved — Geet: Show Local History'),
          5000,
        );
      }),
    );
  }

  get hintCount(): number {
    return this.hintShown.size;
  }

  private attach(repo: RepoHandle): void {
    const logsHead = path.join(repo.dirs.gitDir, 'logs', 'HEAD');
    const tail = new ReflogTail(sizeOf(logsHead));
    this.tails.set(repo.root, tail);
    // What Geet's own mutations wrote is announced by the hint path, not the
    // toast: skipped when each finishes, all of it written by then.
    repo.disposables.add(repo.queue.onDidFinishMutation(() => tail.ownUpTo(sizeOf(logsHead))));
    // The changes as last seen, and where HEAD was then: what a move may have lost.
    this.changedByRepo.set(repo.root, changedFilesOf(repo));
    repo.disposables.add(
      repo.model.onDidChange((sections) => {
        if (sections.has('status') || sections.has('head')) this.changedByRepo.set(repo.root, changedFilesOf(repo));
      }),
    );
    const logsDir = path.dirname(logsHead);
    try {
      fs.mkdirSync(logsDir, { recursive: true });
      const watcher = fs.watch(logsDir, { persistent: false }, (_evt, name) => {
        if (name === 'HEAD') void this.onHeadLogChange(repo, logsHead);
      });
      this.watchers.push(watcher);
      repo.disposables.add({ dispose: () => watcher.close() });
    } catch {
      // best effort
    }
  }

  private async onHeadLogChange(repo: RepoHandle, logsHead: string): Promise<void> {
    if (this.disposed) return;
    const tail = this.tails.get(repo.root);
    if (!tail) return;
    // As seen before the move: the model reads the files again soon after it.
    const before = this.changedByRepo.get(repo.root);
    let text: string;
    try {
      const range = tail.takeExternal(fs.statSync(logsHead).size, repo.queue.isMutationActive);
      if (!range) return;
      const fd = fs.openSync(logsHead, 'r');
      try {
        const buf = Buffer.alloc(range.to - range.from);
        fs.readSync(fd, buf, 0, buf.length, range.from);
        text = buf.toString('utf8');
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return;
    }

    // Turned off (POST-P14dp): what was read stays read, and nothing is asked of git.
    if (!warningsOn()) return;

    for (const line of text.split('\n')) {
      if (line.trim().length === 0) continue;
      const parsed = parseReflogLine(line);
      if (!parsed) continue;
      const kind = classifyReflogSubject(parsed.subject);
      if (kind === undefined) continue;
      const lost = await this.lostBy(repo, parsed, before);
      if (lost === undefined) continue;
      const event: DestructionEvent = {
        repo,
        kind,
        oldSha: parsed.oldSha,
        newSha: parsed.newSha,
        subject: parsed.subject,
        hadDirtyFiles: before !== undefined && before.head === parsed.oldSha && before.files.length > 0,
        lost,
      };
      this._onDidDetect.fire(event);
      void this.prompt(event);
    }
  }

  /**
   * What one move lost (POST-P14dp): commits no ref holds any more, and the
   * uncommitted changes the model saw, if they are gone and no stash took
   * them. The changes are judged only while the model saw them with HEAD where
   * the move started: a commit just before, in the same breath, would
   * otherwise make the changes it committed look discarded.
   */
  private async lostBy(
    repo: RepoHandle,
    entry: { oldSha: string; newSha: string; time?: number },
    before: ChangedFiles | undefined,
  ): Promise<LostWork | undefined> {
    const orphan = /^0+$/.test(entry.oldSha) ? '' : await this.orphanOf(repo, entry.oldSha);
    const workKept = orphan.length > 0 ? await this.workKept(repo, entry.oldSha, entry.newSha) : false;
    const changedBefore = before !== undefined && before.head === entry.oldSha ? before.files : [];
    let changedAfter = false;
    let stashed = false;
    if (changedBefore.length > 0) {
      [changedAfter, stashed] = await Promise.all([this.hasTrackedChanges(repo), this.stashedAt(repo, entry.time)]);
    }
    return lostWork({ orphan, workKept, changedBefore, changedAfter, stashed });
  }

  /**
   * The work of the commits a move left behind is still in the files: every
   * path where the old HEAD differs from the new one reads as the old HEAD has
   * it. A soft or mixed reset keeps it (undoing a commit); a mixed one leaves a
   * file the commit added out of the index, but on disk. A hard reset, or a
   * switch away from a detached HEAD, puts the new HEAD's files in its place.
   */
  private async workKept(repo: RepoHandle, oldSha: string, newSha: string): Promise<boolean> {
    const [atStake, differs] = await Promise.all([
      this.read(repo, 'recovery: what the move changed', ['diff', '--name-only', '-z', '--no-renames', newSha, oldSha]),
      this.read(repo, 'recovery: what the files lack', ['diff', '--name-status', '-z', '--no-renames', oldSha]),
    ]);
    if (atStake.exitCode !== 0 || differs.exitCode !== 0) return false;
    const stake = new Set(atStake.stdout.split('\0').filter((p) => p.length > 0));
    const tokens = differs.stdout.split('\0').filter((t) => t.length > 0);
    for (let i = 0; i + 1 < tokens.length; i += 2) {
      const status = tokens[i] as string;
      const file = tokens[i + 1] as string;
      if (!stake.has(file)) continue;
      if (status === 'D' && fs.existsSync(path.join(repo.root, file))) continue;
      return false;
    }
    return true;
  }

  private read(repo: RepoHandle, label: string, args: string[]) {
    return repo.queue.enqueue({
      label,
      kind: 'read',
      run: (git, token) =>
        git.exec(repo.root, args, { structured: true, noOptionalLocks: true, allowNonZeroExit: true, token }),
    });
  }

  /** The newest commit of `sha` that no ref holds (HEAD, branches, tags, remote branches, the stash), or ''. */
  private async orphanOf(repo: RepoHandle, sha: string): Promise<string> {
    const result = await this.read(repo, 'recovery: commits no ref holds', ['rev-list', '-n', '1', sha, '--not', '--all']);
    return result.exitCode === 0 ? result.stdout.trim() : '';
  }

  /** Tracked files have uncommitted changes now. */
  private async hasTrackedChanges(repo: RepoHandle): Promise<boolean> {
    const result = await this.read(repo, 'recovery: changes left', ['status', '--porcelain', '--untracked-files=no']);
    return result.exitCode === 0 && result.stdout.trim().length > 0;
  }

  /** A stash was made within a few seconds of `time` (the move's): `git stash` resets as it stashes. */
  private async stashedAt(repo: RepoHandle, time: number | undefined): Promise<boolean> {
    if (time === undefined) return false;
    const result = await this.read(repo, 'recovery: the last stash', ['reflog', 'show', ...REFLOG_ARGS, '-n', '1', 'refs/stash']);
    const last = result.exitCode === 0 ? parseReflog(result.stdout)[0] : undefined;
    return last !== undefined && Math.abs(last.time - time) <= STASH_WINDOW_SECONDS;
  }

  /**
   * The warning (POST-P14dp): what was lost and the move that lost it, in plain
   * words, and only the buttons that apply. A lost commit gets a branch of its
   * own; lost changes are looked for in VS Code's Local History, which keeps
   * every save (Geet's snapshots are taken around its own operations, not one
   * run in a terminal), or in Geet's when VS Code's is off.
   */
  private async prompt(event: DestructionEvent): Promise<void> {
    const { lost, repo } = event;
    const commit = lost.commit;
    let commitSubject: string | undefined;
    if (commit !== undefined) {
      const log = await this.read(repo, 'recovery: the lost commit', ['log', '-1', '--format=%s', commit]);
      commitSubject = log.exitCode === 0 ? log.stdout.trim() : undefined;
    }
    const actions: NotificationAction[] = [];
    if (commit !== undefined) {
      actions.push({
        title: vscode.l10n.t('Create Branch {0}', recoveryBranch(commit)),
        run: () => this.recoverCommit(repo, commit),
      });
    }
    if ((lost.files?.length ?? 0) > 0) {
      actions.push({ title: vscode.l10n.t('Restore from Local History…'), run: () => restoreFromLocalHistory(repo) });
    }
    actions.push({
      title: vscode.l10n.t("Don't Show Again"),
      run: () => writeSetting('geet.localHistory', WARN_SETTING, false),
    });
    notifyWarning(lossMessage(lost, event.subject, commitSubject), ...actions);
  }

  /** `git branch recovered/<short> <sha>` after a liveness check. */
  async recoverCommit(repo: RepoHandle, sha: string): Promise<string | undefined> {
    const alive = await repo.queue.enqueue({
      label: 'check commit liveness',
      kind: 'read',
      run: (git, token) =>
        git.exec(repo.root, ['cat-file', '-e', `${sha}^{commit}`], {
          structured: true,
          noOptionalLocks: true,
          allowNonZeroExit: true,
          token,
        }),
    });
    if (alive.exitCode !== 0) {
      void vscode.window.showErrorMessage(
        vscode.l10n.t('Commit {0} is no longer in the object store.', sha.slice(0, 7)),
      );
      return undefined;
    }
    const branch = recoveryBranch(sha);
    await repo.queue.enqueue({
      label: vscode.l10n.t('Recover commit {0}', sha.slice(0, 7)),
      kind: 'mutate',
      run: async (git, token) => {
        await git.exec(repo.root, ['branch', '-f', '--', branch, sha], { token });
      },
    });
    showInfo(
      vscode.l10n.t('Created branch {0} at {1}.', branch, sha.slice(0, 7)),
    );
    return branch;
  }

  dispose(): void {
    this.disposed = true;
    for (const w of this.watchers) w.close();
    this._onDidDetect.dispose();
  }
}

/** The branch a lost commit is recovered on: `recovered/5b751d4`. */
function recoveryBranch(sha: string): string {
  return `recovered/${sha.slice(0, 7)}`;
}

/**
 * Lost changes, looked for where they are: VS Code's Local History keeps every
 * file saved in VS Code (its Find Entry to Restore asks which file, then which
 * version). Geet's own keeps snapshots around its operations (and saves, if
 * `geet.localHistory.snapshotOnSave` is on): shown when VS Code's is off.
 */
async function restoreFromLocalHistory(repo: RepoHandle): Promise<void> {
  if (vscode.workspace.getConfiguration('workbench.localHistory').get<boolean>('enabled', true)) {
    await vscode.commands.executeCommand('workbench.action.localHistory.restoreViaPicker');
  } else {
    await vscode.commands.executeCommand('geet.history.show', repo.root);
  }
}

/** The file's size in bytes, or 0 when it is not there (yet). */
function sizeOf(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}
