/**
 * Core assembly (master §7: "extension.ts stays thin — builds Core"). One
 * Core per window: executor, discovery, and a RepoHandle
 * (model + queue + refresher + watchers) per repository. Later phases receive
 * this object through their registerPhaseXX(context, core) entry points.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createCredentialResolver } from './git/askpass/credentialResolver';
import { AskpassServer } from './git/askpass/server';
import {
  createGitExecutor,
  type GitExecutorImpl,
  type RepoId,
} from './git/executor';
import { CommandLog } from './git/commandLog';
import { migrateUnsetGitEnabled } from './migrations/unsetGitEnabled';
import { RepositoryModel } from './model/repositoryModel';
import { OperationQueue } from './ops/operationQueue';
import { StatusRefresher } from './ops/statusRefresher';
import { OpenedParents, parentRepoMode } from './parentRepos';
import { canonicalKey, RepoDiscovery, type ScanOptions, type ScanResult } from './repoDiscovery';
import { firstToOpen, OpenQueue, RepoRegistry } from './repoRegistry';
import { DisposableStore, Emitter, type Event } from './util/events';
import { GitDirWatcher, resolveGitDir, type ResolvedGitDir } from './watch/gitDirWatcher';
import { createWorkspaceWatcher } from './watch/workspaceWatcher';
import { vscodeProgressAdapter } from '../ui/progress';

/** Repositories opened at once during discovery — each costs several spawns. */
const OPEN_CONCURRENCY = 4;

/** A clone writes many paths; one rediscovery at the end of the burst is enough. */
const RESCAN_DEBOUNCE_MS = 500;

export interface RepoHandle {
  id: RepoId;
  root: string;
  dirs: ResolvedGitDir;
  model: RepositoryModel;
  queue: OperationQueue;
  refresher: StatusRefresher;
  disposables: DisposableStore;
}

export class Core implements vscode.Disposable {
  /** Open repositories (in the list) and those still opening — POST-P14ed. */
  private readonly registry = new RepoRegistry<RepoHandle>();
  private readonly store = new DisposableStore();
  /**
   * POST-P14ed: settles once the window's first scan has opened every
   * repository it found. `initialize` returns before — once the first ones are
   * open — so that Geet shows while the rest join through `onDidAddRepo`.
   */
  initialScan: Promise<void> = Promise.resolve();
  /** True from `initialize` until `initialScan` settles. */
  private scanning = false;
  /** The repositories the running scan has still to open, while it runs. */
  private openQueue: OpenQueue<string> | undefined;
  /** Per-phase registries for integration tests (reachable via getCore()). */
  readonly debugRegistry = new Map<string, unknown>();
  /** P10-T4: recent trace lines — feeds the sanitized issue report. */
  getTraceTail: () => readonly string[] = () => [];
  /** P12-T8: the structured (redacted) git-command ring behind the Console tab. */
  commandLog: CommandLog = new CommandLog(0);
  private readonly _onDidAddRepo = new Emitter<RepoHandle>();
  private readonly _onDidRemoveRepo = new Emitter<RepoHandle>();
  readonly onDidAddRepo: Event<RepoHandle> = this._onDidAddRepo.event;
  readonly onDidRemoveRepo: Event<RepoHandle> = this._onDidRemoveRepo.event;
  /** POST-P14fg: the repositories above the open folders, found and not opened. */
  private parents: readonly string[] = [];
  /** POST-P14fg: those of them being opened now: a home folder's first status takes a while. */
  private parentsOpening: readonly string[] = [];
  /** POST-P14fg: those the user said to open; none before `initialize`. */
  private openedParents: OpenedParents | undefined;
  private readonly _onDidChangeParentRepos = new Emitter<void>();
  readonly onDidChangeParentRepos: Event<void> = this._onDidChangeParentRepos.event;
  private readonly discovery: RepoDiscovery;
  private rescanning: Promise<void> = Promise.resolve();
  private rescanTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(
    readonly git: GitExecutorImpl,
    readonly output: vscode.OutputChannel,
    private readonly trace: (line: string) => void,
  ) {
    this.discovery = new RepoDiscovery({
      getRepoRoot: (dir) => this.getRepoRoot(dir),
      trace,
    });
  }

  /** The open repositories, in the order they were found. */
  get repos(): RepoHandle[] {
    return this.registry.list();
  }

  getRepo(id: RepoId): RepoHandle | undefined {
    return this.registry.get(canonicalKey(id));
  }

  /** Longest-root match so nested open repos resolve to the inner one. */
  repoForUri(uri: vscode.Uri): RepoHandle | undefined {
    if (uri.scheme !== 'file') return undefined;
    return this.repoForPath(uri.fsPath);
  }

  /**
   * POST-P14ed: none while the repository holding the path is still to open —
   * not the one around it, which a nested repository's files would otherwise
   * be taken for meanwhile.
   */
  repoForPath(fsPath: string): RepoHandle | undefined {
    return this.registry.openForPath(canonicalKey(fsPath));
  }

  /**
   * POST-P14ed: whether the window's first scan has opened every repository
   * it found. Until then `repos` lists the ones open so far, and a command
   * that would pick one itself, or act on every one, waits for `initialScan`.
   */
  get initialScanDone(): boolean {
    return !this.scanning;
  }

  /** POST-P14ed: whether `root` is a repository found and not open yet. */
  isPending(root: string): boolean {
    return this.registry.isPending(canonicalKey(root));
  }

  /** POST-P14ed: the roots found and not open yet, in list order. */
  get pendingRoots(): string[] {
    return this.registry.pendingRoots();
  }

  /**
   * POST-P14ed: the repository at `root` — at once when it is open; when it
   * is still to open, once it is, opened ahead of the others waiting. None
   * when Geet found no repository there, or it did not open.
   */
  whenRepoOpen(root: string): Promise<RepoHandle | undefined> {
    return this.whenKeyOpen(canonicalKey(root));
  }

  /** POST-P14ed: as `repoForPath`, waiting for the repository holding the path while it is still to open. */
  repoForPathSettled(fsPath: string): Promise<RepoHandle | undefined> {
    const holder = this.registry.holderKey(canonicalKey(fsPath));
    return holder === undefined ? Promise.resolve(undefined) : this.whenKeyOpen(holder);
  }

  private whenKeyOpen(key: string): Promise<RepoHandle | undefined> {
    const open = this.registry.get(key);
    if (open) return Promise.resolve(open);
    if (!this.registry.isPending(key)) return Promise.resolve(undefined);
    this.openQueue?.bump(key);
    return new Promise((resolve) => {
      let settled = false;
      const settle = (): void => {
        if (settled) return;
        settled = true;
        sub.dispose();
        resolve(this.registry.get(key));
      };
      const sub = this.onDidAddRepo((handle) => {
        if (this.registry.get(key) === handle) settle();
      });
      // It may not open — a failure, a removal: the rescans queued so far settle that.
      void this.rescanning.then(settle);
    });
  }

  /**
   * POST-P14fg: the repositories above the open folders, which Geet found and
   * did not open: it asks first (`geet.openRepositoryInParentFolders`).
   */
  get parentRepos(): readonly string[] {
    return this.parents;
  }

  /** POST-P14fg: the ones that were waiting and are being opened, until they are. */
  get openingParentRepos(): readonly string[] {
    return this.parentsOpening;
  }

  /**
   * POST-P14fg: opens the ones named that are still waiting, or all of them,
   * and remembers them for every window. False when none was waiting.
   */
  async openParentRepos(roots?: readonly string[]): Promise<boolean> {
    const named = roots && new Set(roots.map((root) => canonicalKey(root)));
    const open = this.parents.filter((root) => named === undefined || named.has(canonicalKey(root)));
    if (open.length === 0) return false;
    await this.openedParents?.add(open);
    await this.queueRescan();
    return true;
  }

  /**
   * POST-P14fg: forgets which were opened, so that they are asked about again;
   * one that is open now closes. False when there was nothing to forget.
   */
  async forgetOpenedParentRepos(): Promise<boolean> {
    if (this.openedParents === undefined || this.openedParents.size === 0) return false;
    await this.openedParents.clear();
    await this.queueRescan();
    return true;
  }

  async initialize(context: vscode.ExtensionContext): Promise<void> {
    this.openedParents = new OpenedParents(context.globalState);
    // POST-P14ed: returns once the first repositories are open (`firstToOpen`)
    // — or the scan found none — so that Geet shows while the others open;
    // `initialScan` settles when they all have.
    let firstOpen!: () => void;
    const firstOpened = new Promise<void>((resolve) => (firstOpen = resolve));
    this.scanning = true;
    this.initialScan = this.queueRescan(firstOpen).then(() => {
      this.scanning = false;
    });
    await Promise.race([firstOpened, this.initialScan]);

    this.store.add(
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        void this.queueRescan();
      }),
    );

    // Re-scan when the search depth or the ignore list changes, so the setting
    // takes effect where the user changed it rather than on the next reload.
    this.store.add(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (
          e.affectsConfiguration('geet.repositoryScan') ||
          e.affectsConfiguration('geet.openRepositoryInParentFolders')
        ) {
          void this.queueRescan();
        }
      }),
    );

    // One workspace-wide watcher routes worktree events to the owning repo —
    // and reports a `.git` entry appearing or vanishing, so a repository
    // cloned or `init`-ed after startup joins without a window reload. It is
    // deliberately the same watcher: a second one over the same folders costs
    // event-routing latency on every file change in the workspace, and this
    // one already sees them all.
    this.store.add(
      createWorkspaceWatcher(
        (fsPath) => {
          // A repository still opening counts: an edit made while it opens is read.
          const handle = this.registry.forPath(canonicalKey(fsPath), true);
          if (!handle) return undefined;
          return {
            root: handle.root,
            gitDir: handle.dirs.gitDir,
            onWorktreeEvent: (_p: string, ts: number) => {
              handle.model.bumpWorkdirGeneration();
              handle.refresher.poke('worktree', ts);
            },
          };
        },
        { onGitEntryChanged: () => this.pokeRescan() },
      ),
    );

    if (this.git.caps.belowFloor) {
      this.trace(
        `git ${this.git.version} is below the supported floor (2.36); some features degrade`,
      );
    }
  }

  /**
   * Rescans are serialized. They used to have exactly one trigger
   * (`onDidChangeWorkspaceFolders`); now a filesystem watcher and a
   * configuration listener can fire too, and two interleaved runs would both
   * see a key as missing, both call `addRepo`, and leak the first handle's
   * watchers when the second overwrote it in the map.
   */
  /** Coalesces a burst of `.git` events into one rediscovery. */
  private pokeRescan(): void {
    if (this.rescanTimer) clearTimeout(this.rescanTimer);
    this.rescanTimer = setTimeout(() => {
      this.rescanTimer = undefined;
      if (!this.disposed) void this.queueRescan();
    }, RESCAN_DEBOUNCE_MS);
  }

  /** `onFirstOpen`: see `rescan`. */
  private queueRescan(onFirstOpen?: () => void): Promise<void> {
    const next = this.rescanning.then(
      () => this.rescan(onFirstOpen),
      () => this.rescan(onFirstOpen),
    );
    // Triggers call this as `void queueRescan()`; a rejection here must not
    // surface as an unhandled one, nor fail activation over a single repo.
    this.rescanning = next.catch((err: unknown) => {
      this.trace(`rescan failed: ${String(err)}`);
    });
    return this.rescanning;
  }

  private scanOptions(): ScanOptions {
    const cfg = vscode.workspace.getConfiguration('geet');
    const parents = parentRepoMode(cfg.get<unknown>('openRepositoryInParentFolders'));
    return {
      maxDepth: cfg.get<number>('repositoryScan.maxDepth', 1),
      ignoredFolders: cfg.get<string[]>('repositoryScan.ignoredFolders', ['node_modules']),
      // An Open is an answer about that repository, so it holds under `never` too.
      openAbove: (root) => parents === 'always' || (this.openedParents?.has(root) ?? false),
    };
  }

  /**
   * Finds the repositories and opens the new ones. With `onFirstOpen` (the
   * window's first scan), the first ones (`firstToOpen`) open alone, then
   * `onFirstOpen` is called — Geet shows — and the rest follow. It is called
   * however the scan ends.
   */
  private async rescan(onFirstOpen?: () => void): Promise<void> {
    try {
      await this.rescanInner(onFirstOpen);
    } finally {
      onFirstOpen?.();
    }
  }

  private async rescanInner(onFirstOpen?: () => void): Promise<void> {
    const folders = (vscode.workspace.workspaceFolders ?? [])
      .filter((f) => f.uri.scheme === 'file')
      .map((f) => f.uri.fsPath);
    let found: ScanResult;
    try {
      found = await this.discovery.scanDetailed(folders, this.scanOptions());
    } catch (err) {
      // Never let a failed rediscovery tear down the repositories already open.
      this.trace(`rescan failed, keeping the current repositories: ${String(err)}`);
      return;
    }
    const roots = found.roots;
    const nextKeys = new Set(roots.map((r) => canonicalKey(r)));
    const opts = this.scanOptions();
    this.trace(
      `discovery: ${roots.length} repo(s) from ${folders.length} folder(s) ` +
        `(maxDepth ${String(opts.maxDepth)}): ${roots.join(', ') || '(none)'}`,
    );
    if (found.above.length > 0) {
      this.trace(`discovery: above the open folders, not opened: ${found.above.join(', ')}`);
    }
    if (found.unconfirmed.size > 0) {
      this.trace(`discovery: ${found.unconfirmed.size} of them read from their .git, without git`);
    }

    for (const handle of this.registry.retain(nextKeys)) {
      handle.disposables.dispose();
      this._onDidRemoveRepo.fire(handle);
      this.trace(`repo removed: ${handle.root}`);
    }
    this.setParents(
      found.above,
      this.parents.filter((root) => nextKeys.has(canonicalKey(root)) && !this.registry.has(canonicalKey(root))),
    );
    // Opening a repository costs several git invocations, and a folder of
    // checkouts can now yield dozens, so they open a few at a time rather than
    // strictly one after another — the difference between a window that is
    // ready in a moment and one that is ready in several seconds. The list
    // keeps `roots` order whatever order they finish in: each one's place is
    // reserved now (POST-P14ed).
    const keys = new Map<string, string>();
    for (const root of roots) keys.set(root, canonicalKey(root));
    const keyOf = (root: string): string => keys.get(root) ?? canonicalKey(root);
    const pending = roots.filter((root) => !this.registry.has(keyOf(root)));
    this.registry.reserve(pending.map((root) => ({ key: keyOf(root), root })));
    const open = async (root: string): Promise<void> => {
      const key = keyOf(root);
      try {
        await this.addRepo(key, root, !found.unconfirmed.has(key));
      } catch (err) {
        // One repository that will not open (permissions, a corrupt git
        // dir) must not hide the rest.
        this.trace(`repo at ${root} failed to open: ${String(err)}`);
        this.registry.release(key);
      }
    };
    const first = onFirstOpen ? firstToOpen(pending, keyOf, activeEditorKey()) : [];
    // The rest open `OPEN_CONCURRENCY` at a time, a new one as soon as one is
    // done; one a view is waiting for (`whenRepoOpen`) goes first.
    const queue = new OpenQueue(
      pending.filter((root) => !first.includes(root)),
      keyOf,
    );
    this.openQueue = queue;
    try {
      if (onFirstOpen) {
        if (first.length > 0) {
          if (this.disposed) return;
          await Promise.all(first.map(open));
        }
        onFirstOpen();
      }
      await queue.run(OPEN_CONCURRENCY, open, () => this.disposed);
    } finally {
      if (this.openQueue === queue) this.openQueue = undefined;
      this.setParents(found.above, []);
    }
  }

  /** POST-P14fg: the ones waiting to be asked about, and those being opened; says so when they changed. */
  private setParents(waiting: readonly string[], opening: readonly string[]): void {
    const same = (a: readonly string[], b: readonly string[]): boolean =>
      a.length === b.length && a.every((root, i) => root === b[i]);
    if (same(waiting, this.parents) && same(opening, this.parentsOpening)) return;
    this.parents = waiting;
    this.parentsOpening = opening;
    this._onDidChangeParentRepos.fire();
  }

  /**
   * Opens the repository at `root` and, once its state is read, announces it
   * (`onDidAddRepo`) — the moment it enters `repos`. `confirmed`: git found
   * it; one taken from its `.git` alone that git then cannot read is asked
   * about as discovery used to, and dropped unless git calls it this root
   * (an ownership `safe.directory` refuses, say).
   */
  private async addRepo(key: string, root: string, confirmed = true): Promise<void> {
    const dirs = resolveGitDir(root);
    if (!dirs) {
      this.trace(`repo at ${root} has no resolvable git dir; skipped`);
      this.registry.release(key);
      return;
    }
    const disposables = new DisposableStore();
    const model = disposables.add(new RepositoryModel(root));
    const queue = disposables.add(
      new OperationQueue(root, this.git, {
        progress: vscodeProgressAdapter(),
        trace: (l) => this.trace(`[queue] ${l}`),
      }),
    );
    const refresher = disposables.add(
      new StatusRefresher({
        repo: root,
        gitDir: dirs.gitDir,
        git: this.git,
        model,
        queue,
        trace: (l) => this.trace(`[watch] ${l}`),
      }),
    );
    const watcher = disposables.add(new GitDirWatcher(dirs));
    disposables.add(watcher.onDidChange((e) => refresher.poke('gitdir', e.ts)));

    const handle: RepoHandle = { id: root, root, dirs, model, queue, refresher, disposables };
    this.registry.startOpening(key, handle);
    try {
      model.update({ capabilities: this.git.caps });
      await refresher.refreshNow();
      if (!this.registry.stillOpening(key, handle)) return; // removed meanwhile
      if (!confirmed && refresher.refreshCount === 0) {
        let top: string | undefined;
        try {
          top = await this.getRepoRoot(root);
        } catch {
          top = undefined;
        }
        if (!this.registry.stillOpening(key, handle)) return;
        if (top === undefined || canonicalKey(top) !== key) {
          this.registry.abandon(key, handle);
          this.trace(`repo at ${root} is not a repository git will read; skipped`);
          return;
        }
      }
    } catch (err) {
      this.registry.abandon(key, handle);
      throw err;
    }
    if (!this.registry.finishOpening(key, handle)) return;
    this._onDidAddRepo.fire(handle);
    this.trace(`repo added: ${root} (git dir ${dirs.gitDir})`);
  }

  private async getRepoRoot(dir: string): Promise<string | undefined> {
    const result = await this.git.exec(dir, ['rev-parse', '--show-toplevel'], {
      structured: true,
      noOptionalLocks: true,
      allowNonZeroExit: true,
    });
    if (result.exitCode !== 0) return undefined;
    const top = result.stdout.trim();
    return top.length > 0 ? path.normalize(top) : undefined;
  }

  dispose(): void {
    // A rescan already in flight must not re-add handles after teardown.
    this.disposed = true;
    if (this.rescanTimer) clearTimeout(this.rescanTimer);
    this.registry.disposeAll();
    this.store.dispose();
    this._onDidAddRepo.dispose();
    this._onDidRemoveRepo.dispose();
    this._onDidChangeParentRepos.dispose();
  }
}

/** The canonical key of the active editor's file, when it has one on disk. */
function activeEditorKey(): string | undefined {
  const uri = vscode.window.activeTextEditor?.document.uri;
  return uri?.scheme === 'file' ? canonicalKey(uri.fsPath) : undefined;
}

export async function createCore(context: vscode.ExtensionContext): Promise<Core | undefined> {
  const output = vscode.window.createOutputChannel('Geet');
  context.subscriptions.push(output);
  const traceEnabled = (): boolean =>
    vscode.workspace.getConfiguration('geet').get<boolean>('trace', false);
  // P10-T4: ring buffer of recent trace lines (kept even with tracing off) —
  // feeds the sanitized "Report issue" body; paths are hashed at report time.
  const traceTail: string[] = [];
  const trace = (line: string): void => {
    traceTail.push(line);
    if (traceTail.length > 50) traceTail.shift();
    if (traceEnabled()) output.appendLine(`[${new Date().toISOString()}] ${line}`);
  };

  // Askpass bridge (P0-T8): best-effort — auth degrades to GitError('auth')
  // if the pipe server cannot start.
  let askpass: AskpassServer | undefined;
  try {
    askpass = await AskpassServer.start(createCredentialResolver(context, trace), {
      shimDir: resolveShimDir(context),
      trace,
    });
    context.subscriptions.push(askpass);
  } catch (err) {
    trace(`askpass server failed to start: ${String(err)}`);
  }
  const applyTerminalAuth = (): void => {
    const enabled = vscode.workspace.getConfiguration('geet').get<boolean>('terminalAuth', false);
    const collection = context.environmentVariableCollection;
    collection.clear();
    if (enabled && askpass) {
      collection.description = vscode.l10n.t('Geet git authentication');
      for (const [key, value] of Object.entries(askpass.env)) {
        collection.replace(key, value);
      }
    }
  };
  applyTerminalAuth();
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('geet.terminalAuth')) applyTerminalAuth();
    }),
  );

  const cfg = vscode.workspace.getConfiguration();
  // P14-T5: the built-in extension's `git.path` is no longer consulted. It was
  // only ever a convenience fallback and reading a *setting* is harmless, but
  // "Geet reads no `git.*` configuration" is a rule that can be checked;
  // "reads exactly one key" is not.
  // P12-T8: every git run lands (redacted) in the Console tab's ring. The
  // limit is read once at activation — resizing a ring live has churn for no
  // one, and the setting exists for constrained hosts, not live tuning.
  const consoleLimit = cfg.get<number>('geet.log.console.limit', 2000);
  const commandLog = new CommandLog(
    Number.isFinite(consoleLimit) && consoleLimit >= 100 ? Math.floor(consoleLimit) : 2000,
  );
  const executor = await createGitExecutor(
    { geetGitPath: cfg.get<string | null>('geet.gitPath') ?? undefined },
    {
      trace: (l) => trace(`[exec] ${l}`),
      baseEnv: () => askpass?.env ?? {},
      onDidRun: (run) => commandLog.push(run),
    },
  );
  if (!executor) {
    void vscode.window.showErrorMessage(
      vscode.l10n.t(
        'Geet could not find a git installation. Set "geet.gitPath" or install git.',
      ),
    );
    return undefined;
  }
  output.appendLine(`[exec] Geet using git ${executor.version} at ${executor.gitPath}`);

  // P14-T6: the coexistence state machine is gone. Geet no longer competes
  // for VS Code's SCM surfaces, so there is nothing to negotiate — but a
  // workspace that consented to takeover still carries the `git.enabled: false`
  // this extension wrote, and that has to be handed back.
  void migrateUnsetGitEnabled({
    workspaceState: context.workspaceState,
    clearBuiltinGitEnabled: async () => {
      await vscode.workspace
        .getConfiguration('git')
        .update('enabled', undefined, vscode.ConfigurationTarget.Workspace);
    },
    notify: (message) => {
      void vscode.window.showInformationMessage(message);
    },
    trace,
  }).catch((err: unknown) => {
    // Never fail activation over this; the next launch retries.
    trace(`takeover migration deferred: ${String(err)}`);
  });

  const core = new Core(executor, output, trace);
  core.commandLog = commandLog;
  context.subscriptions.push(new vscode.Disposable(() => commandLog.dispose()));
  core.getTraceTail = () => [...traceTail];
  context.subscriptions.push(core);
  await core.initialize(context);
  return core;
}

/** Packaged builds carry shims in dist/shims (esbuild copy); dev falls back to source. */
/** Packaged shims in dist/shims; source checkout falls back to shims/. */
export function resolveShimDir(context: vscode.ExtensionContext): string {
  const packaged = path.join(context.extensionPath, 'dist', 'shims');
  if (fs.existsSync(path.join(packaged, 'askpass.cjs'))) return packaged;
  return path.join(context.extensionPath, 'shims');
}
