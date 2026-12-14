/**
 * Phase 5 registration (T1 engine + T2 dialog slice; T3..T6 extend this file
 * with undo/drop, revert/cherry-pick, reword and push safety).
 */
import * as vscode from 'vscode';
import { notifySuccess } from '../ui/notify';
import type { Core, RepoHandle } from '../core/core';
import { resolveShimDir } from '../core/core';
import { canonicalKey } from '../core/repoDiscovery';
import { headSha, PushSafetyService } from './pushSafety';
import { MultiCommitEditService } from './multiCommitEdit';
import { RebaseEngine } from './rebase/rebaseEngine';
import { isRebaseOntoArgs, type RebaseOntoResult } from './rebase/rebaseOnto';
import { oldestOf, RebaseViewController } from './rebase/rebaseView';
import { RebaseStateMonitor } from './rebase/stateMonitor';
import { RevertCherryPickService } from './revertCherryPick';
import { RewordService } from './reword';
import { UndoDropService } from './undoDrop';
import { showInfo } from '../ui/notices';
import { repoRootOf } from '../ui/rowContext';

export function registerPhase05HistoryRewriting(
  context: vscode.ExtensionContext,
  core: Core,
): void {
  const trace = (l: string): void => core.output.appendLine(`[rewrite] ${l}`);
  const shimDir = resolveShimDir(context);
  const engines = new Map<string, RebaseEngine>();
  const monitors = new Map<string, RebaseStateMonitor>();
  // T6: one-time force-with-lease offer after successful rewrites.
  const pushSafety = new PushSafetyService(core);
  context.subscriptions.push(pushSafety);

  const updateContextKey = (): void => {
    const active = core.repos.some((r) => monitors.get(canonicalKey(r.root))?.isRebasing === true);
    void vscode.commands.executeCommand('setContext', 'geet.rebase.active', active);
  };

  const attach = (repo: RepoHandle): void => {
    const key = canonicalKey(repo.root);
    if (engines.has(key)) return;
    const engine = new RebaseEngine(repo, { shimDir, trace });
    const monitor = new RebaseStateMonitor(repo);
    engines.set(key, engine);
    monitors.set(key, monitor);
    repo.disposables.add(engine);
    repo.disposables.add(monitor);
    repo.disposables.add(
      engine.onDidCompleteRewrite((preHead) => void pushSafety.maybeOffer(repo, preHead)),
    );
    repo.disposables.add({
      dispose: () => {
        engines.delete(key);
        monitors.delete(key);
      },
    });

    // A stop on conflicts (the only stop the monitor reports) is the
    // conflicts dialog's to tell, and the Repositories panel's banner offers
    // Continue, Skip and Abort. The interim toast this was made one notice
    // too many — three toasts and a dialog for one stop (POST-QA).
    repo.disposables.add(monitor.onDidPause(() => updateContextKey()));
    repo.disposables.add(monitor.onDidChangeProgress(() => updateContextKey()));
    repo.disposables.add(monitor.onDidEnd(() => updateContextKey()));
  };

  for (const repo of core.repos) attach(repo);
  const addSub = core.onDidAddRepo((repo) => attach(repo));
  context.subscriptions.push(new vscode.Disposable(() => addSub.dispose()));

  const pickRepo = (arg?: unknown): RepoHandle | undefined => {
    if (typeof arg === 'string') return core.getRepo(arg);
    const rebasing = core.repos.find(
      (r) => monitors.get(canonicalKey(r.root))?.isRebasing === true,
    );
    if (rebasing) return rebasing;
    const uri = vscode.window.activeTextEditor?.document.uri;
    return (uri && core.repoForUri(uri)) ?? core.repos[0];
  };
  const engineFor = (repo: RepoHandle | undefined): RebaseEngine | undefined =>
    repo ? engines.get(canonicalKey(repo.root)) : undefined;
  // `unknown`: a command may answer its caller (geet.rebase.interactive answers the Rebase dialog).
  const register = (id: string, fn: (...args: unknown[]) => unknown): void => {
    context.subscriptions.push(vscode.commands.registerCommand(id, fn));
  };

  const reportOutcome = async (
    action: () => Promise<{ status: string; stderr?: string }> | undefined,
  ): Promise<void> => {
    const outcome = await action();
    if (outcome?.status === 'completed') {
      // IntelliJ's `rebase.notification.successful.title`, a notification
      // rather than five seconds of status bar that is easy to miss.
      notifySuccess(vscode.l10n.t('Rebase successful'));
    } else if (outcome?.status === 'failed') {
      void vscode.window.showErrorMessage(
        vscode.l10n.t('Rebase failed: {0}', outcome.stderr?.split('\n')[0] ?? ''),
      );
    }
  };

  register('geet.rebase.continue', async (repoRoot) => {
    const engine = engineFor(pickRepo(repoRoot));
    if (engine) await reportOutcome(() => engine.continueRebase());
  });
  register('geet.rebase.skip', async (repoRoot) => {
    const engine = engineFor(pickRepo(repoRoot));
    if (engine) await reportOutcome(() => engine.skip());
  });
  register('geet.rebase.abort', async (repoRoot) => {
    const engine = engineFor(pickRepo(repoRoot));
    if (engine) {
      await engine.abort();
      notifySuccess(vscode.l10n.t('Abort rebase succeeded'));
    }
  });
  register('geet.rebase.actions', async (repoRoot) => {
    const repo = pickRepo(repoRoot);
    if (!repo) return;
    const items: Array<vscode.QuickPickItem & { cmd: string }> = [
      { label: `$(debug-continue) ${vscode.l10n.t('Continue Rebase')}`, cmd: 'geet.rebase.continue' },
      { label: `$(debug-step-over) ${vscode.l10n.t('Skip Current Commit')}`, cmd: 'geet.rebase.skip' },
      { label: `$(discard) ${vscode.l10n.t('Abort Rebase')}`, cmd: 'geet.rebase.abort' },
    ];
    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: vscode.l10n.t('Rebase in progress — choose an action'),
    });
    if (picked) await vscode.commands.executeCommand(picked.cmd, repo.root);
  });

  // ---- T2: interactive rebase dialog ---------------------------------------
  const rebaseView = new RebaseViewController(
    context,
    core,
    (repo) => engines.get(canonicalKey(repo.root)),
    (repo) => monitors.get(canonicalKey(repo.root)),
  );
  context.subscriptions.push(rebaseView);

  /**
   * The repository a commit command acts in: the one its row names (POST-P14en:
   * the History panel's rows say `repoRoot`), else the log panel's (same seam
   * commitActions uses), else fallbacks.
   */
  const logRepo = (arg?: unknown): RepoHandle | undefined => {
    const named = repoRootOf(arg);
    const fromRow = named !== undefined ? core.getRepo(named) : undefined;
    if (fromRow !== undefined) return fromRow;
    const p4 = core.debugRegistry.get('phase04') as
      | { logView?: { currentSession?: { repoRoot?: string } } }
      | undefined;
    const root = p4?.logView?.currentSession?.repoRoot;
    return (root !== undefined ? core.getRepo(root) : undefined) ?? pickRepo();
  };

  /** From the Log: the editor anchored at the oldest of the commits picked there. */
  const openFromLog = async (arg: unknown): Promise<void> => {
    const ctx = (typeof arg === 'object' && arg !== null ? arg : {}) as {
      sha?: string;
      shas?: string[];
    };
    const repo = logRepo(arg);
    if (!repo) return;
    const candidates =
      ctx.shas !== undefined && ctx.shas.length > 0
        ? ctx.shas
        : typeof ctx.sha === 'string'
          ? [ctx.sha]
          : [];
    if (candidates.length === 0) return;
    const anchor = await oldestOf(repo, candidates);
    if (anchor !== undefined) await rebaseView.open(repo, anchor);
  };

  register('geet.rebase.interactive', async (arg): Promise<RebaseOntoResult | undefined> => {
    // The Rebase dialog's Interactive (POST-P14cw): its repository, a new base and
    // perhaps From, not a commit picked in the Log. It went down the Log's path,
    // found no sha, and opened nothing, while the dialog said it had.
    if (isRebaseOntoArgs(arg)) {
      const repo = core.getRepo(arg.repoRoot);
      if (!repo) {
        return {
          opened: false,
          severity: 'error',
          message: vscode.l10n.t('No repository is open at {0}.', arg.repoRoot),
        };
      }
      return rebaseView.openOnto(repo, arg.onto, arg.from);
    }
    await openFromLog(arg);
    return undefined;
  });
  register('geet.rebase.row.showInLog', async (arg) => {
    const sha = (arg as { sha?: string } | undefined)?.sha;
    if (typeof sha === 'string') {
      // The rebase belongs to a repository; the log shows one at a time and no
      // longer guesses which from the focused editor.
      await vscode.commands.executeCommand(
        'geet.log.revealCommit',
        sha,
        rebaseView.currentRepoRoot,
      );
    }
  });
  register('geet.rebase.row.resetAction', (arg) => {
    const sha = (arg as { sha?: string } | undefined)?.sha;
    if (typeof sha === 'string') rebaseView.resetRowAction(sha);
  });

  // ---- T3: Undo Commit & Drop Commit ---------------------------------------
  const undoDrop = new UndoDropService(core, (repo) => engines.get(canonicalKey(repo.root)));

  const shaOf = (arg: unknown): string | undefined => {
    if (typeof arg === 'object' && arg !== null && 'sha' in arg) {
      const sha = (arg as { sha?: unknown }).sha;
      if (typeof sha === 'string' && /^[0-9a-f]{7,64}$/i.test(sha)) return sha;
    }
    if (typeof arg === 'string' && /^[0-9a-f]{7,64}$/i.test(arg)) return arg;
    return undefined;
  };
  register('geet.commit.undo', async (arg) => {
    const repo = logRepo(arg);
    if (!repo) return;
    // HEAD only — from the log menu the handler validates the clicked sha.
    const sha = shaOf(arg);
    const head = repo.model.snapshot.headSha;
    if (sha !== undefined && head !== undefined && !head.startsWith(sha)) {
      showInfo(
        vscode.l10n.t('Undo Commit only applies to the latest commit (HEAD). Use Drop Commit for older ones.'),
      );
      return;
    }
    const preHead = await headSha(repo);
    const result = await undoDrop.undoCommit(repo);
    if (result.status === 'done') void pushSafety.maybeOffer(repo, preHead);
  });
  register('geet.commit.drop', async (arg) => {
    const repo = logRepo(arg);
    const sha = shaOf(arg);
    if (repo && sha !== undefined) {
      await undoDrop.dropCommit(repo, sha);
    }
  });

  // ---- T4: Revert & Cherry-Pick ---------------------------------------------
  const revertPick = new RevertCherryPickService(core);

  /** {sha, shas} from the log webview, or a Compare view commit node. */
  const shasOf = (arg: unknown): string[] => {
    if (typeof arg === 'object' && arg !== null) {
      const ctx = arg as { sha?: unknown; shas?: unknown; commit?: { sha?: unknown } };
      if (Array.isArray(ctx.shas) && ctx.shas.length > 0) {
        return ctx.shas.filter((s): s is string => typeof s === 'string');
      }
      if (typeof ctx.sha === 'string') return [ctx.sha];
      if (typeof ctx.commit?.sha === 'string') return [ctx.commit.sha];
    }
    const single = shaOf(arg);
    return single !== undefined ? [single] : [];
  };
  /** Compare-view invocations act on the compare session's repo. */
  const repoForArg = (arg: unknown): RepoHandle | undefined => {
    if (typeof arg === 'object' && arg !== null && 'commit' in arg) {
      const p2 = core.debugRegistry.get('phase02') as
        | { compare?: { provider?: { state?: { repo?: RepoHandle } } } }
        | undefined;
      const repo = p2?.compare?.provider?.state?.repo;
      if (repo) return repo;
    }
    return logRepo(arg);
  };
  register('geet.commit.revert', async (arg) => {
    const repo = repoForArg(arg);
    const shas = shasOf(arg);
    if (repo && shas.length > 0) await revertPick.revert(repo, shas);
  });
  register('geet.commit.cherryPick', async (arg) => {
    const repo = repoForArg(arg);
    const shas = shasOf(arg);
    if (repo && shas.length > 0) await revertPick.cherryPick(repo, shas);
  });
  // The log's menu for several selected commits names it in the plural, as
  // IntelliJ's `Revert Commits` does; it is the same revert.
  register('geet.commit.revertCommits', async (arg) => {
    const repo = repoForArg(arg);
    const shas = shasOf(arg);
    if (repo && shas.length > 0) await revertPick.revert(repo, shas);
  });

  // ---- T5: Reword from log --------------------------------------------------
  const reword = new RewordService((repo) => engines.get(canonicalKey(repo.root)));
  context.subscriptions.push(reword);
  register('geet.commit.reword', async (arg) => {
    const repo = logRepo(arg);
    const sha = shaOf(arg);
    if (repo && sha !== undefined) {
      const preHead = await headSha(repo);
      const result = await reword.reword(repo, sha);
      // HEAD rewords bypass the engine; mid-history ones fire its event and
      // the offered-set dedupes the double call.
      if (result === 'done') void pushSafety.maybeOffer(repo, preHead);
    }
  });

  // IntelliJ's Drop Commits and Squash Commits… for a selection of commits.
  const multiEdit = new MultiCommitEditService(
    (repo) => engines.get(canonicalKey(repo.root)),
    (original, acceptTitle) => reword.promptMessage(original, acceptTitle),
  );
  register('geet.commit.dropCommits', async (arg) => {
    const repo = logRepo(arg);
    const shas = shasOf(arg);
    if (!repo || shas.length === 0) return;
    if (shas.length === 1) await undoDrop.dropCommit(repo, shas[0]!);
    else await multiEdit.dropCommits(repo, shas);
  });
  register('geet.log.squashCommits', async (arg) => {
    const repo = logRepo(arg);
    const shas = shasOf(arg);
    if (repo && shas.length > 1) await multiEdit.squashCommits(repo, shas);
  });

  // P12-T6: Apply Patch — mailbox patches replay as commits (`git am -3`),
  // plain diffs content-apply (`git apply --3way`). The P13-T4 dialog will
  // front this same engine with its option matrix.
  register('geet.patch.apply', async (repoRoot) => {
    const repo =
      typeof repoRoot === 'string'
        ? core.repos.find((r) => canonicalKey(r.root) === canonicalKey(repoRoot))
        : (core.repoForUri(vscode.window.activeTextEditor?.document.uri ?? vscode.Uri.file('')) ??
          core.repos[0]);
    if (!repo) return;
    const seeded = process.env['GEET_TEST_APPLY_PATCH'];
    const picked =
      seeded !== undefined
        ? [vscode.Uri.file(seeded)]
        : await vscode.window.showOpenDialog({
            filters: { [vscode.l10n.t('Patch files')]: ['patch', 'diff'] },
            canSelectMany: false,
          });
    if (!picked || picked.length === 0) return;
    const { applyPatchFile } = await import('./patch/applyPatch');
    const result = await applyPatchFile(repo, picked[0]!.fsPath);
    await repo.refresher.refreshNow();
    if (result.status === 'applied') {
      showInfo(
        result.appliedAsCommits
          ? vscode.l10n.t('Patch applied as commits (git am).')
          : vscode.l10n.t('Patch applied to the working tree.'),
      );
    } else if (result.status === 'conflicts') {
      void vscode.window.showWarningMessage(
        vscode.l10n.t('Patch applied with conflicts in: {0}', result.rejected.join(', ')),
      );
    } else {
      void vscode.window.showErrorMessage(
        vscode.l10n.t(
          'Patch failed: {0}{1}',
          result.reason ?? 'unknown',
          result.rejected.length > 0 ? ` (${result.rejected.join(', ')})` : '',
        ),
      );
    }
  });

  core.debugRegistry.set('phase05', {
    getEngine: (repoRoot: string) => engines.get(canonicalKey(repoRoot)),
    getMonitor: (repoRoot: string) => monitors.get(canonicalKey(repoRoot)),
    rebaseView,
    undoDrop,
    revertPick,
    reword,
    multiEdit,
    pushSafety,
  });
}
