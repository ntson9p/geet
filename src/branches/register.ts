/**
 * Phase 2 registration: RefService per repo, Branches popup (replaces the
 * P1 stub over the same command id), branch op commands, Branches TreeView,
 * Compare view.
 */
import * as vscode from 'vscode';
import type { Core, RepoHandle } from '../core/core';
import { canonicalKey } from '../core/repoDiscovery';
import { setBranchesOpenHandler } from '../scm/syncOps';
import { createBranchActions, findBranchAction, type BranchAction } from './branchActions';
import { BranchOps } from './branchOps';
import {
  refTypeOf,
  runCommonAction,
  showBranchActions,
  showBranchesPopup,
  showCommonBranchActions,
} from './branchesPopup';
import type { CommonRef, TreeRow } from './popupTree';
import { settingsQueries } from './settingsQueries';
import { cleanUpBranches } from './branchCleanup';
import { lastLocalChangesQuestion, pickAndCheckoutAcross } from './checkoutAcross';
import { reposOf } from './panelActions';
import { BranchPanelProvider } from './branchPanel';
import { BranchHubViewProvider } from './branchHubView';
import { BranchesViewProvider, type BranchNode } from './branchesView';
import { CompareService } from './compare';
import { RefService, type FavoritesStorage } from './refService';
import { RepoScope } from './repoScope';
import { ReposInView } from './reposInView';
import { RepositoriesViewProvider } from './repositoriesView';
import { INTELLIJ_KEYMAP_SETTING } from '../ui/accelerators';
import { REPOSITORY_BRANCHES_COMMAND } from '../shared/protocol';
import { askRepo } from '../ui/chooseRepo';
import { untilAllReposOpen, untilEditorRepoOpen } from '../ui/reposOpening';
import { showInfo } from '../ui/notices';
import { repoRootOf } from '../ui/rowContext';
import { writeSetting } from '../ui/writeSetting';
import { CollapseGuard } from '../ui/collapseGuard';
import { registerHistory } from '../history/register';
import type { HistoryViewProvider } from '../history/historyView';

const SCOPE_MEMENTO_KEY = 'geet.sidebar.focusedRepo';
/** POST-P14ce: the repositories picked in the Repositories panel, for the workspace. */
const REPOS_IN_VIEW_KEY = 'geet.reposInView';

export interface Phase02Registry {
  refServices: Map<string, RefService>;
  ops: BranchOps;
  viewProvider: BranchesViewProvider;
  compare: CompareService;
  /** POST-P14u: which repository the sidebar's two sections are showing. */
  scope: RepoScope;
  repositories: RepositoriesViewProvider;
  /** Exposed so an integration test can drive the real view, not just the provider. */
  reposView: vscode.TreeView<string>;
  hub: BranchHubViewProvider;
  /** new-way-4: the sidebar's Repositories and Branches panels (`geet.repositoryList`, `geet.branches`; one panel until POST-P14co). */
  panel: BranchPanelProvider;
  /** POST-P14ce: the repositories picked in that panel, which the Commit window lists and commits. */
  reposInView: ReposInView;
  /**
   * POST-P14ej: undoes the collapse of a side-bar view by a click that only
   * closed one of Geet's menus. The Commit window's view joins it (phase 03).
   */
  collapseGuard: CollapseGuard;
  /** POST-P14en: the side bar's History panel, below Branches, which follows its open card. */
  history: HistoryViewProvider;
  /**
   * P13-T5: the single branch-action registry the popup, the branches tree and
   * the log's Branches pane all consume, so the three cannot drift.
   */
  actions: BranchAction[];
  /**
   * POST-P14ap: an all-repositories branch action, run by the extension's own
   * module — a test importing `runCommonAction` gets a second copy of the
   * notification module, so it could not see what the run said.
   */
  runCommonAction: (repos: readonly RepoHandle[], common: CommonRef, actionId: string) => Promise<void>;
  /** POST-P14ax: what the one local-changes question of a checkout across repositories last said. */
  lastLocalChangesQuestion: typeof lastLocalChangesQuestion;
}

export function registerPhase02(context: vscode.ExtensionContext, core: Core): Phase02Registry {
  const storage: FavoritesStorage = {
    get: (key) => context.globalState.get<string[]>(key),
    update: async (key, value) => {
      await context.globalState.update(key, [...value]);
    },
  };
  const refServices = new Map<string, RefService>();
  const serviceFor = (repo: RepoHandle): RefService => {
    const key = canonicalKey(repo.root);
    let service = refServices.get(key);
    if (!service) {
      service = new RefService(repo, storage, () =>
        vscode.workspace.getConfiguration('geet').get<number>('branches.recentCount', 5),
      );
      refServices.set(key, service);
      repo.disposables.add(service);
      repo.disposables.add({ dispose: () => refServices.delete(key) });
    }
    return service;
  };
  for (const repo of core.repos) serviceFor(repo);
  const addSub = core.onDidAddRepo((repo) => void serviceFor(repo));
  context.subscriptions.push(new vscode.Disposable(() => addSub.dispose()));

  const ops = new BranchOps(core);

  const pickRepo = (repoRoot?: unknown): RepoHandle | undefined => {
    if (typeof repoRoot === 'string') return core.getRepo(repoRoot);
    // POST-P14cb: a Commit-window repository row passes its row, `{ repoRoot }`.
    const fromRow = repoRootOf(repoRoot);
    if (fromRow !== undefined) return core.getRepo(fromRow);
    const uri = vscode.window.activeTextEditor?.document.uri;
    return (uri && core.repoForUri(uri)) ?? core.repos[0];
  };
  /**
   * POST-P14ed: `pickRepo`, once the editor's repository is open when nothing
   * is named and it is still opening — it is opened next — so the editor's is
   * still the one taken, not the first in its place.
   */
  const pickRepoSettled = async (repoRoot?: unknown): Promise<RepoHandle | undefined> => {
    if (repoRoot === undefined || repoRoot === null) await untilEditorRepoOpen(core);
    return pickRepo(repoRoot);
  };

  const actions: BranchAction[] = createBranchActions({
    ops,
    refServiceFor: serviceFor,
    // How the popup's `Tracked Branch 'origin/x'…` row drills in: the upstream
    // gets the very same action list, built from this very same registry, so
    // the two rows can never come to disagree about what a remote ref affords.
    showActionsFor: async (repo, refName) => {
      const ref = repo.model.snapshot.refs.find((r) => r.name === refName);
      if (!ref) return;
      await showBranchActions(core, repo, ops, ref, actions);
    },
  });

  // The real Branches popup replaces the P1 stub (same command id).
  // POST-P14p: the root passed here is the *entry* repository, not the scope —
  // with more than one root the popup opens at the project level and only
  // starts with that repository's row selected.
  setBranchesOpenHandler(async (repoRoot) => {
    const repo = await pickRepoSettled(repoRoot);
    if (!repo) return;
    await showBranchesPopup(core, repo, serviceFor, ops, actions, {
      extensionUri: context.extensionUri,
      // POST-P14dw: the ⚙ menu's two ways into VS Code's Settings, the
      // extension's id read here, at run time.
      settingsQueries: settingsQueries(context.extension.packageJSON, context.extension.id),
    });
  });

  // ---- POST-P14u: the sidebar's repository scope, and the Repositories view -
  const scope = new RepoScope({
    get: () => context.workspaceState.get<string>(SCOPE_MEMENTO_KEY),
    set: (value) => void context.workspaceState.update(SCOPE_MEMENTO_KEY, value),
  });
  scope.setRoots(core.repos.map((r) => r.root));
  context.subscriptions.push({ dispose: () => scope.dispose() });

  const repositories = new RepositoriesViewProvider(core, scope, () =>
    vscode.workspace
      .getConfiguration('geet')
      .get<boolean>('branches.showIncomingOutgoing', true),
  );
  context.subscriptions.push({ dispose: () => repositories.dispose() });

  const reposView = vscode.window.createTreeView('geet.repositories', {
    treeDataProvider: repositories,
  });
  context.subscriptions.push(reposView);

  /**
   * The focused row stays *selected*, which is where its background comes
   * from — a `TreeItem` cannot colour itself. `focus: false` because the
   * selection is a statement about the list, not a request for the keyboard.
   */
  const syncSelection = (): void => {
    const current = scope.current;
    if (current === undefined || !reposView.visible) return;
    void reposView.reveal(current, { select: true, focus: false }).then(undefined, () => undefined);
  };
  const paintRepositories = (): void => {
    // The section exists only where it means something. A single-root
    // workspace has nothing to choose between, and the Branches view below
    // names its repository anyway.
    void vscode.commands.executeCommand('setContext', 'geet.multiRepo', core.repos.length > 1);
    // `REPOSITORIES  7` — the section is collapsed by default, so the count is
    // the only thing it says until someone opens it.
    reposView.description = core.repos.length > 1 ? String(core.repos.length) : undefined;
    repositories.refresh();
    syncSelection();
  };
  paintRepositories();
  const onRoots = (): void => {
    scope.setRoots(core.repos.map((r) => r.root));
    paintRepositories();
  };
  const joinSub = core.onDidAddRepo(onRoots);
  const leaveSub = core.onDidRemoveRepo(onRoots);
  const scopeSub = scope.onDidChange(() => {
    repositories.refresh();
    syncSelection();
  });
  context.subscriptions.push(
    new vscode.Disposable(() => joinSub.dispose()),
    new vscode.Disposable(() => leaveSub.dispose()),
    new vscode.Disposable(() => scopeSub.dispose()),
    reposView.onDidChangeVisibility(() => syncSelection()),
    /**
     * `select`, not `focus`: VS Code auto-registers `<viewId>.focus` for every
     * contributed view, so `geet.repositories.focus` is already taken by the
     * command that reveals this very section — the one the branches popup's
     * last header button uses for `geet.branches`. Squatting on it would
     * shadow one of the two depending on which registry answered first.
     */
    vscode.commands.registerCommand('geet.repositories.select', (arg?: unknown) => {
      const root =
        typeof arg === 'string'
          ? arg
          : typeof arg === 'object' && arg !== null && 'root' in arg
            ? String(arg.root)
            : undefined;
      if (root !== undefined) scope.focus(root);
    }),
  );

  /**
   * The legacy Branches tree, under its own id and gated on
   * `geet.sidebar.extraViews`. POST-P14u replaced what `geet.branches`
   * draws; this keeps the all-repositories tree one setting away, and keeps the
   * provider constructed unconditionally because `phase02` and
   * `phase14branchmenu` assert against it directly.
   */
  const viewProvider = new BranchesViewProvider(core, serviceFor, ops);
  const view = vscode.window.createTreeView('geet.branchesLegacy', {
    treeDataProvider: viewProvider,
    dragAndDropController: viewProvider,
    showCollapseAll: true,
  });
  context.subscriptions.push(view);

  // ---- The Branches view proper --------------------------------------------
  const hub = new BranchHubViewProvider({
    core,
    scope,
    refServiceFor: serviceFor,
    showInOut: () =>
      vscode.workspace
        .getConfiguration('geet')
        .get<boolean>('branches.showIncomingOutgoing', true),
    // The legacy tree's own drop handler: one merge/rebase/compare prompt.
    onDrop: (repo, source, target) => viewProvider.showDropActions(repo, source, target),
  });
  context.subscriptions.push({ dispose: () => hub.dispose() });

  const hubView = vscode.window.createTreeView('geet.branchesTree', {
    treeDataProvider: hub,
    dragAndDropController: hub,
    showCollapseAll: true,
  });
  context.subscriptions.push(hubView);

  // POST-P14ce: what the Repositories panel picks, the Commit window shows. Kept
  // here, where both reach it, and for the workspace, as the panel's pick always was.
  const reposInView = new ReposInView(
    {
      get: () => context.workspaceState.get<unknown>(REPOS_IN_VIEW_KEY),
      set: (value) => void context.workspaceState.update(REPOS_IN_VIEW_KEY, [...value]),
    },
    () => core.repos.map((r) => r.root),
    canonicalKey,
    () => core.pendingRoots,
  );
  context.subscriptions.push({ dispose: () => reposInView.dispose() });
  // POST-P14ed: the repositories picked open next, while the window's others
  // are still opening, so that what the pick shows is soon there.
  for (const root of [...reposInView.picked].reverse()) void core.whenRepoOpen(root);
  // The Command Palette offers Show All Repositories while a pick narrows the
  // list: a repository opening or closing can widen or narrow it too.
  const syncNarrowed = (): void =>
    void vscode.commands.executeCommand('setContext', 'geet.reposNarrowed', reposInView.snapshot().narrowed);
  syncNarrowed();
  const narrowedSubs = [
    reposInView.onDidChange(syncNarrowed),
    core.onDidAddRepo(syncNarrowed),
    core.onDidRemoveRepo(syncNarrowed),
  ];
  context.subscriptions.push(new vscode.Disposable(() => narrowedSubs.forEach((sub) => sub.dispose())));

  /**
   * The Repositories and Branches panels (new-way-4; one panel until POST-P14co
   * split it): every repository's status in one, picked with a click; its
   * branches under Local, Remote and Tags tabs in the other, a card per
   * branch with the actions its state calls for. Webviews, because what they
   * draw — a branch's card under its row, the repository markers, the inline
   * New Branch form, the `@` picker — is more than a tree row can hold. The
   * trees draw the plain tree, one setting away.
   */
  // POST-P14ej: one for the side bar's Geet views, the Commit window's included.
  const collapseGuard = new CollapseGuard();
  const panel = new BranchPanelProvider({
    core,
    context,
    refServiceFor: serviceFor,
    actions,
    // The branch trees' own drop prompt, so the gesture has one implementation.
    onDrop: (repo, source, target) => viewProvider.showDropActions(repo, source, target),
    reposInView,
    collapseGuard,
  });
  context.subscriptions.push({ dispose: () => panel.dispose() });
  // POST-P14en: the History panel, under Branches: the branch checked out, or the one whose card is open.
  const history = registerHistory(context, core, {
    card: {
      get current() {
        return panel.openCard;
      },
      onDidChange: (listener) => panel.onDidChangeCard(listener),
    },
    reposInView: {
      get picked() {
        return reposInView.picked;
      },
      onDidChange: (listener) => reposInView.onDidChange(() => listener()),
    },
    collapseGuard,
  });
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(BranchPanelProvider.viewType, panel.providerFor('branches'), {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.registerWebviewViewProvider(
      BranchPanelProvider.repositoriesViewType,
      panel.providerFor('repositories'),
      { webviewOptions: { retainContextWhenHidden: true } },
    ),
    vscode.commands.registerCommand('geet.branches.newBranchInPanel', (from?: unknown, roots?: unknown) =>
      panel.openNewBranchForm(
        typeof from === 'string' ? from : undefined,
        Array.isArray(roots) ? roots.filter((r): r is string => typeof r === 'string') : undefined,
      ),
    ),
    vscode.commands.registerCommand('geet.branches.filterPanel', () => panel.focusFilter()),
    // POST-P14cb, POST-P14ce: a Commit-window repository row's Show Only This
    // Repository (once Select in Repositories Panel): the panel's pick, which
    // the Commit window follows. The keyboard stays where it was.
    vscode.commands.registerCommand('geet.branches.selectRepository', (arg?: unknown) => {
      const named = typeof arg === 'string' ? arg : repoRootOf(arg);
      const repo = named !== undefined ? core.getRepo(named) : undefined;
      if (repo) reposInView.set([repo.root], 'elsewhere');
    }),
    // POST-P14ce: every repository in view again, in every panel: a repository
    // row's menu when it is the one shown, and the Command Palette.
    vscode.commands.registerCommand('geet.branches.showAllRepositories', () => reposInView.clear('elsewhere')),
    // POST-P14eh: a repository's Show Branches: the Repositories panel's row (its
    // menu, a double-click), a Commit-window repository row, the Repositories
    // (Tree) view. Its branches in the Branches panel, brought into view.
    vscode.commands.registerCommand(REPOSITORY_BRANCHES_COMMAND, async (arg?: unknown) => {
      const named = typeof arg === 'string' ? arg : repoRootOf(arg);
      const repo = named !== undefined ? core.getRepo(named) : undefined;
      if (repo) await panel.showBranches(repo.root);
    }),
    // POST-P14ce: a name on the Commit window's filter bar: the Repositories
    // panel in view, the keyboard on that repository's row, the pick as it is.
    vscode.commands.registerCommand('geet.branches.revealRepository', async (arg?: unknown) => {
      const named = typeof arg === 'string' ? arg : repoRootOf(arg);
      const repo = named !== undefined ? core.getRepo(named) : undefined;
      if (repo) await panel.revealRepository(repo.root);
    }),
    // The Branches panel's Repository Dots, from the palette or a key: the same
    // setting its toolbar button and More Actions menu switch.
    vscode.commands.registerCommand('geet.branches.toggleRepositoryDots', () => {
      const shown = vscode.workspace.getConfiguration('geet.branches').get<boolean>('showRepositoryDots', false);
      return writeSetting('geet.branches', 'showRepositoryDots', !shown);
    }),
  );

  /**
   * new-way-2: the view is project-level, exactly as the popup is, so its
   * header no longer names one repository — naming one would be a lie about
   * what the tree contains. The scope decides only which repository node opens
   * first, which is what the Repositories section above it is now for.
   */
  const paintHub = (): void => {
    hubView.description = undefined;
    hub.refresh();
  };
  paintHub();
  const hubScopeSub = scope.onDidChange(paintHub);
  // A repository joining or leaving can change whether the name is shown at
  // all (it appears only when there is more than one) without moving the scope.
  const hubJoinSub = core.onDidAddRepo(paintHub);
  const hubLeaveSub = core.onDidRemoveRepo(paintHub);
  context.subscriptions.push(
    new vscode.Disposable(() => hubScopeSub.dispose()),
    new vscode.Disposable(() => hubJoinSub.dispose()),
    new vscode.Disposable(() => hubLeaveSub.dispose()),
    // Show Tags is toggled from the log's Branches pane as often as from the
    // Settings editor, so the sidebar trees cannot wait for the next ref change
    // to drop or regain their Tags node. The popup reads it each time it opens.
    // The IntelliJ keymap likewise: its keys are named only while it is on.
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        !e.affectsConfiguration('geet.branches.showTags') &&
        !e.affectsConfiguration(`geet.${INTELLIJ_KEYMAP_SETTING}`)
      ) {
        return;
      }
      hub.refresh();
    }),
  );

  // Compare view + commands.
  const compare = new CompareService(core);
  compare.register(context);

  // Branch commands (from view context menus and the palette).
  // The two trees hand their menus different elements for the same menu: the
  // legacy tree a `BranchNode`, the hub a `TreeRow`. Accepting only the first
  // left every right-click on the hub doing nothing.
  const branchArg = (node: unknown): { repo: RepoHandle; name: string } | undefined => {
    if (typeof node !== 'object' || node === null || !('kind' in node)) return undefined;
    if (node.kind === 'branch') {
      const b = node as Extract<BranchNode, { kind: 'branch' }>;
      return { repo: b.repo, name: b.ref.name };
    }
    if (node.kind === 'ref') {
      const row = node as TreeRow;
      const repo = row.repoRoot !== undefined ? core.getRepo(row.repoRoot) : undefined;
      if (repo !== undefined && row.ref !== undefined) return { repo, name: row.ref.name };
    }
    return undefined;
  };
  const register = (id: string, fn: (...args: unknown[]) => Promise<void> | void): void => {
    context.subscriptions.push(vscode.commands.registerCommand(id, fn));
  };

  register('geet.branches.new', async (repoRoot) => {
    const repo = await pickRepoSettled(repoRoot);
    if (repo) await ops.newBranchFrom(repo, 'HEAD');
  });
  register('geet.branches.checkout', async (node) => {
    const arg = branchArg(node);
    if (!arg) return;
    const isRemote =
      (node as Extract<BranchNode, { kind: 'branch' }>).ref.type === 'remote';
    if (isRemote) await ops.checkoutRemote(arg.repo, arg.name);
    else await ops.checkout(arg.repo, arg.name);
  });
  register('geet.branches.rename', async (node) => {
    const arg = branchArg(node);
    if (arg) await ops.renameBranch(arg.repo, arg.name);
  });
  register('geet.branches.delete', async (node) => {
    const arg = branchArg(node);
    if (arg) await ops.deleteBranch(arg.repo, arg.name);
  });
  register('geet.branches.push', async (node) => {
    const arg = branchArg(node);
    if (arg) await ops.pushBranch(arg.repo, arg.name);
  });
  register('geet.branches.rebaseOntoCurrent', async (node) => {
    const arg = branchArg(node);
    if (arg) await ops.checkoutAndRebaseOntoCurrent(arg.repo, arg.name);
  });
  register('geet.branches.newFrom', async (node) => {
    const arg = branchArg(node);
    if (arg) await ops.newBranchFrom(arg.repo, arg.name);
  });
  register('geet.branches.toggleFavorite', async (node) => {
    const arg = branchArg(node);
    if (!arg) return;
    await serviceFor(arg.repo).toggleFavorite(arg.name);
  });
  register('geet.branches.compareWithCurrentNode', async (node) => {
    const arg = branchArg(node);
    if (arg) {
      await vscode.commands.executeCommand(
        'geet.branches.compareWithCurrent',
        arg.repo.root,
        arg.name,
      );
    }
  });
  register('geet.branches.diffWithWorkingTreeNode', async (node) => {
    const arg = branchArg(node);
    if (arg) {
      await vscode.commands.executeCommand(
        'geet.branches.diffWithWorkingTree',
        arg.repo.root,
        arg.name,
      );
    }
  });

  // ---- P13-T5: the registry's actions as first-class commands ---------------
  // `Merge 'X' into '<current>'` is the headline: `mergeIntoCurrent` had ONE
  // call site — the tree's drag-and-drop handler — so it was reachable only by
  // dragging. Every registry action now dispatches by id from any surface.
  const runAction = async (id: string, repo: RepoHandle, name: string): Promise<void> => {
    const action = findBranchAction(actions, id);
    if (!action) return;
    const ref = repo.model.snapshot.refs.find((r) => r.name === name);
    const ctx = {
      repo,
      name,
      type: ref !== undefined ? refTypeOf(ref) : ('local' as const),
      isCurrent: repo.model.snapshot.headRef === name,
    };
    if (!action.applies(ctx)) {
      showInfo(
        vscode.l10n.t('"{0}" does not apply to {1}.', action.label(ctx, ctx.repo.model.snapshot.headRef), name),
      );
      return;
    }
    await action.run(ctx);
  };
  /** `(node | repoRoot, name)` — both the tree rows and the palette. */
  const actionArgs = async (
    a: unknown,
    b: unknown,
  ): Promise<{ repo: RepoHandle; name: string } | undefined> => {
    const fromNode = branchArg(a);
    if (fromNode) return fromNode;
    const repo = await pickRepoSettled(a);
    if (repo && typeof b === 'string' && b.length > 0) return { repo, name: b };
    return undefined;
  };
  const registerAction = (commandId: string, actionId: string): void => {
    register(commandId, async (a, b) => {
      const arg = await actionArgs(a, b);
      if (arg) await runAction(actionId, arg.repo, arg.name);
    });
  };
  registerAction('geet.branch.mergeIntoCurrent', 'mergeIntoCurrent');
  registerAction('geet.branch.checkoutAndRebase', 'rebaseOntoCurrent');
  registerAction('geet.branch.rebaseCurrentOnto', 'rebaseCurrentOnto');
  registerAction('geet.branch.newWorktree', 'newWorktree');
  registerAction('geet.branch.pullIntoCurrent', 'pullIntoCurrent');
  registerAction('geet.branch.pullIntoCurrentRebase', 'pullIntoCurrentRebase');
  registerAction('geet.branch.update', 'update');
  registerAction('geet.branch.stopTracking', 'stopTracking');
  registerAction('geet.branch.deleteOnRemote', 'deleteOnRemote');

  // ---- The `Tracked Branch` submenu ----------------------------------------
  // Each row is the corresponding registry action re-aimed at the row's
  // upstream, so nothing here is a second implementation of anything — the
  // rows behave exactly as they do on the remote branch itself, which is what
  // IntelliJ's nested menu promises. The submenu is gated on the `:tracked`
  // contextValue, so an absent upstream normally means an absent menu; the
  // guard below is for the window between a fetch dropping the upstream and
  // the tree redrawing.
  const runTrackedAction = async (
    actionId: string,
    repo: RepoHandle,
    branch: string,
  ): Promise<void> => {
    const ref = repo.model.snapshot.refs.find((r) => r.type === 'head' && r.name === branch);
    const upstream = ref?.upstreamGone === true ? undefined : ref?.upstream;
    if (upstream === undefined) {
      void vscode.window.showWarningMessage(
        vscode.l10n.t('"{0}" no longer tracks a remote branch.', branch),
      );
      return;
    }
    await runAction(actionId, repo, upstream);
  };
  const registerTracked = (commandId: string, actionId: string): void => {
    register(commandId, async (a, b) => {
      const arg = await actionArgs(a, b);
      if (arg) await runTrackedAction(actionId, arg.repo, arg.name);
    });
  };
  registerTracked('geet.branch.tracked.checkout', 'checkout');
  registerTracked('geet.branch.tracked.newFrom', 'newFrom');
  registerTracked('geet.branch.tracked.compareWithCurrent', 'compareWithCurrent');
  registerTracked('geet.branch.tracked.diffWithWorkingTree', 'diffWithWorkingTree');
  registerTracked('geet.branch.tracked.pullIntoCurrent', 'pullIntoCurrent');
  registerTracked('geet.branch.tracked.pullIntoCurrentRebase', 'pullIntoCurrentRebase');
  registerTracked('geet.branch.tracked.mergeIntoCurrent', 'mergeIntoCurrent');
  registerTracked('geet.branch.tracked.rebaseCurrentOnto', 'rebaseCurrentOnto');
  registerTracked('geet.branch.tracked.newWorktree', 'newWorktree');
  registerTracked('geet.branch.tracked.deleteOnRemote', 'deleteOnRemote');

  /**
   * A branch's own menu, by repository and ref name.
   *
   * **Nothing dispatches this on a click any more** — that was the tree row's
   * command until branch rows were made inert, and the menu is now reached by
   * the `›` button or a right-click. It stays registered because it is the one
   * addressable way in: a keybinding, another view, or a palette entry can open
   * a named branch's menu without owning a row.
   *
   * The ref is re-resolved from the live snapshot on every dispatch, so a call
   * made after a fetch moved the refs underneath it acts on what is there now or
   * does nothing, rather than on a stale copy. `type` disambiguates: a tag and a
   * local branch can carry the same name.
   */
  register('geet.branches.showActions', async (repoRoot, name, type) => {
    const repo = await pickRepoSettled(repoRoot);
    if (!repo || typeof name !== 'string') return;
    const ref = repo.model.snapshot.refs.find(
      (r) => r.name === name && (typeof type !== 'string' || r.type === type),
    );
    if (!ref) return;
    await showBranchActions(core, repo, ops, ref, actions);
  });
  register('geet.branches.showCommonActions', async (name, kind) => {
    if (typeof name !== 'string') return;
    if (kind !== 'local' && kind !== 'remote' && kind !== 'tag') return;
    // POST-P14ed: a branch common to every repository the window has.
    await untilAllReposOpen(core);
    await showCommonBranchActions(core, { name, kind }, actions);
  });

  // The hub verbs the popup lists need real command ids of their own.
  register('geet.branch.new', async (repoRoot) => {
    const repo = await pickRepoSettled(repoRoot);
    if (repo) await ops.newBranchFrom(repo, 'HEAD');
  });
  register('geet.branches.checkoutRevision', async (repoRoot) => {
    // POST-P14bp: with several repositories and none named — the Command
    // Palette — it asks which, rather than take the editor's, or the first.
    const repo = await askRepo(
      core,
      repoRoot,
      vscode.l10n.t('Check out a tag or revision in which repository?'),
    );
    if (!repo) return;
    const seeded = process.env['GEET_TEST_CHECKOUT_REVISION'];
    const value =
      seeded !== undefined && seeded.length > 0
        ? seeded
        : await vscode.window.showInputBox({
            prompt: vscode.l10n.t('Tag, branch or revision to check out'),
            placeHolder: vscode.l10n.t('e.g. v1.2 or 1a2b3c4'),
            ignoreFocusOut: true,
          });
    if (value === undefined || value.trim().length === 0) return;
    await ops.checkout(repo, value.trim());
  });

  // POST-P14ax: one branch checked out in every repository, from a picker of all of them.
  // The panel's `⋯` passes the repositories in view; the palette, every repository.
  register('geet.branches.checkoutEverywhere', async (roots) => {
    const named =
      typeof roots === 'string'
        ? [roots]
        : Array.isArray(roots)
          ? roots.filter((r): r is string => typeof r === 'string')
          : [];
    // POST-P14ed: the palette's is every repository the window has.
    if (named.length === 0) await untilAllReposOpen(core);
    const repos = named.length > 0 ? reposOf(core, named) : core.repos;
    await pickAndCheckoutAcross(core, repos);
  });

  // new-way-4: the finished branches — merged, or their remote branch gone — in one pick.
  register('geet.branches.cleanup', async (root) => {
    // POST-P14ed: without a root, every repository the window has.
    if (typeof root !== 'string') await untilAllReposOpen(core);
    await cleanUpBranches(core, typeof root === 'string' ? [root] : undefined);
  });

  const registry: Phase02Registry = {
    refServices,
    ops,
    viewProvider,
    compare,
    scope,
    repositories,
    reposView,
    hub,
    panel,
    reposInView,
    collapseGuard,
    history,
    actions,
    runCommonAction: (repos, common, actionId) => runCommonAction(repos, common, actions, actionId),
    lastLocalChangesQuestion,
  };
  core.debugRegistry.set('phase02', registry);
  return registry;
}
