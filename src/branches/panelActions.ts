/**
 * What the Branches panel offers (new-way-4): a branch's menu and the buttons
 * on its card, a repository's menu, and the dispatch that runs what was
 * picked.
 *
 * Nothing here is a second implementation of a branch operation. A branch's
 * entries are `branchActions.ts`'s, the registry every branch surface reads;
 * across several repositories they are `COMMON_ACTIONS`, run by the same
 * `runCommonAction` the branches popup uses; a repository's are
 * `repositoryMenu.ts`'s. This module only decides which of them to show, in
 * what order, under which words.
 */
import * as vscode from 'vscode';
import type { Core, RepoHandle } from '../core/core';
import type { RefInfo } from '../core/model/refs';
import { canonicalKey } from '../core/repoDiscovery';
import type {
  BranchPanelButtonDto,
  BranchPanelInViewVerb,
  BranchPanelMenuItemDto,
  BranchPanelRefKind,
  BranchPanelRole,
  BranchPanelRunDto,
  BranchPanelTargetDto,
} from '../shared/protocol';
import {
  applicableBranchActions,
  upstreamOf,
  type BranchAction,
  type BranchActionContext,
} from './branchActions';
import {
  applicableCommonActions,
  COMMON_ACTIONS,
  commonActionLabel,
  refTypeOf,
  runCommonAction,
} from './branchesPopup';
import { checkoutAcross, pickAndCheckoutAcross, refStateOf } from './checkoutAcross';
import { acrossOffer, branchOfRemote, type CheckoutTarget } from './checkoutAcrossModel';
import { oneRepositoryItems } from './oneRepository';
import { LEFT_OUT_OF_BRANCHES_PANEL, REPOSITORY_MENU, repositoryMenuFor } from './repositoryMenu';
import { showInfo } from '../ui/notices';
import { pushOneOpensDialog } from '../scm/dialogs/pushDialogMode';

export interface PanelActionDeps {
  readonly core: Core;
  readonly actions: readonly BranchAction[];
  /** The name the panel shows for a root. */
  readonly labelOf: (root: string) => string;
  /** Local branches whose work has reached the main branch, per root. */
  readonly mergedIn: (root: string) => ReadonlySet<string>;
  readonly isFavorite: (root: string, branch: string) => boolean;
}

/** The ref a target names, in one repository. */
export function refIn(repo: RepoHandle, kind: BranchPanelRefKind, name: string): RefInfo | undefined {
  const type = kind === 'local' ? 'head' : kind;
  return repo.model.snapshot.refs.find(
    (r) => r.type === type && r.name === name && r.symrefTarget === undefined,
  );
}

export function contextIn(
  repo: RepoHandle,
  target: Pick<BranchPanelTargetDto, 'kind' | 'name'>,
): BranchActionContext | undefined {
  const ref = refIn(repo, target.kind, target.name);
  if (!ref) return undefined;
  return {
    repo,
    name: ref.name,
    type: refTypeOf(ref),
    isCurrent: ref.type === 'head' && ref.isHead,
  };
}

/** The repositories `roots` name that are still open, once each, in the order given. */
export function reposOf(core: Core, roots: readonly string[]): RepoHandle[] {
  const seen = new Set<string>();
  const out: RepoHandle[] = [];
  for (const root of roots) {
    const repo = core.getRepo(root);
    if (!repo) continue;
    const key = canonicalKey(repo.root);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(repo);
  }
  return out;
}

interface Pair {
  readonly repo: RepoHandle;
  readonly ctx: BranchActionContext;
}

function pairsOf(core: Core, target: BranchPanelTargetDto): Pair[] {
  const out: Pair[] = [];
  for (const repo of reposOf(core, target.roots)) {
    const ctx = contextIn(repo, target);
    if (ctx) out.push({ repo, ctx });
  }
  return out;
}

/** What HEAD is, in words: the branch, or the short sha when detached. */
export function headName(repo: RepoHandle): string {
  const snap = repo.model.snapshot;
  if (!snap.detached && snap.headRef !== undefined) return snap.headRef;
  return snap.headSha?.slice(0, 8) ?? 'HEAD';
}

// ---------------------------------------------------------------------------
// Menus
// ---------------------------------------------------------------------------

/**
 * `Show in New Log Tab`: the ref's history in a Log tab of its own, so the
 * filters the Log's tabs were set to survive. One already showing exactly
 * that comes forward instead (`geet.branches.showInLog`). It changes
 * nothing, so it needs no registry entry.
 */
function logTabRun(repo: RepoHandle, name: string): BranchPanelRunDto {
  return { type: 'command', command: 'geet.branches.showInLog', root: repo.root, arg: name };
}

/** Where `Show in New Log Tab` goes among a ref's registry entries. */
const SHOW_IN_LOG = 'showInLog';

/**
 * One repository's menu for one ref: the registry's applicable actions, in
 * its order, a rule wherever the group changes. Two entries become something
 * a webview can do better than the registry's QuickPick fallbacks:
 * `New Branch from…` opens the panel's own form, and `Tracked Branch` is a
 * real submenu holding the upstream's own actions, as in IntelliJ.
 *
 * `Show in New Log Tab` leads the group that looks at the ref, beside
 * `Compare with…` and `Show Diff with Working Tree`, right after the checkout
 * group, where IntelliJ keeps its own ways of looking.
 */
function repoRefMenu(
  deps: PanelActionDeps,
  repo: RepoHandle,
  ctx: BranchActionContext,
  target: BranchPanelTargetDto,
  pinRoot: boolean,
): BranchPanelMenuItemDto[] {
  const head = repo.model.snapshot.headRef;
  const items: BranchPanelMenuItemDto[] = [];
  let lastGroup: string | undefined;
  const root = pinRoot ? repo.root : undefined;
  const actions = applicableBranchActions(deps.actions, ctx);
  const lookAt = actions.findIndex((a) => (a.group ?? 'manage') !== 'checkout');
  const entries: Array<BranchAction | typeof SHOW_IN_LOG> = [...actions];
  entries.splice(lookAt === -1 ? entries.length : lookAt, 0, SHOW_IN_LOG);
  for (const action of entries) {
    const group = action === SHOW_IN_LOG ? 'compare' : (action.group ?? 'manage');
    if (lastGroup !== undefined && group !== lastGroup) items.push({ kind: 'separator' });
    lastGroup = group;
    if (action === SHOW_IN_LOG) {
      items.push({
        kind: 'item',
        label: vscode.l10n.t('Show in New Log Tab'),
        icon: 'git-commit',
        run: logTabRun(repo, ctx.name),
      });
      continue;
    }
    if (action.id === 'newFrom') {
      items.push({
        kind: 'item',
        label: action.label(ctx, head),
        icon: 'add',
        run: { type: 'newBranch', from: ctx.name, roots: [repo.root] },
      });
      continue;
    }
    if (action.id === 'trackedBranch') {
      const upstream = upstreamOf(ctx);
      if (upstream === undefined) continue;
      const upTarget: BranchPanelTargetDto = { kind: 'remote', name: upstream, roots: [repo.root] };
      const upCtx = contextIn(repo, upTarget);
      if (!upCtx) continue;
      items.push({
        kind: 'submenu',
        label: vscode.l10n.t("Tracked Branch '{0}'", upstream),
        icon: 'cloud',
        items: repoRefMenu(deps, repo, upCtx, upTarget, pinRoot),
      });
      continue;
    }
    const label =
      action.id === 'toggleFavorite'
        ? deps.isFavorite(repo.root, ctx.name)
          ? vscode.l10n.t('Remove from Favorites')
          : vscode.l10n.t('Add to Favorites')
        : action.label(ctx, head);
    items.push({
      kind: 'item',
      label,
      run: {
        type: 'action',
        target,
        action: action.id,
        ...(root !== undefined ? { root } : {}),
      },
      ...(action.accelerator !== undefined ? { accelerator: action.accelerator } : {}),
      ...(ACTION_ICON[action.id] !== undefined ? { icon: ACTION_ICON[action.id] } : {}),
    });
  }
  return items;
}

/** The branch a row's Checkout across repositories is about, by its own name. */
function acrossTarget(core: Core, target: BranchPanelTargetDto): CheckoutTarget | undefined {
  if (target.kind === 'tag') return undefined;
  if (target.kind === 'local') return { kind: 'branch', name: target.name };
  const remote = reposOf(core, target.roots)
    .map((repo) => refIn(repo, 'remote', target.name)?.remote)
    .find((r) => r !== undefined);
  return remote !== undefined
    ? { kind: 'branch', name: branchOfRemote(target.name, remote), remote }
    : undefined;
}

/**
 * POST-P14ax: Checkout in every repository in view, not only those the row
 * stands for. `release/2.0` is a local branch in one repository and only on
 * `origin` in three more; the local row's Checkout there would leave the three
 * behind. Undefined when it would change nothing, or only the one repository
 * the row stands for (`rowRoots`), whose own Checkout its menu has
 * (`acrossOffer`).
 */
function acrossRun(
  deps: PanelActionDeps,
  target: BranchPanelTargetDto,
  scope: readonly string[] | undefined,
  rowRoots: readonly string[],
): { readonly label: string; readonly changes: number; readonly run: BranchPanelRunDto } | undefined {
  const wanted = acrossTarget(deps.core, target);
  if (wanted === undefined) return undefined;
  const repos = reposOf(deps.core, scope !== undefined && scope.length > 0 ? scope : target.roots);
  const offer = acrossOffer(
    repos.map((repo) => refStateOf(repo, deps.labelOf(repo.root))),
    wanted,
    rowRoots,
  );
  if (offer === undefined) return undefined;
  return {
    label: commonActionLabel(vscode.l10n.t('Checkout'), offer.changes, offer.of),
    changes: offer.changes,
    run: {
      type: 'checkoutAcross',
      roots: repos.map((repo) => repo.root),
      name: wanted.name,
      ...(wanted.remote !== undefined ? { remote: wanted.remote } : {}),
    },
  };
}

/**
 * A branch row's menu. In one repository, that repository's menu. Across
 * several, the operations that run in all of them first — labelled with how
 * many they will touch — then `Show in New Log Tab` naming each repository,
 * then one submenu per repository holding its own: listed under `In one
 * repository` while they are five or fewer, else held in one `In One
 * Repository` row (`oneRepository.ts`).
 *
 * `scope` is every repository in view: a Checkout across them reaches the ones
 * where only a remote has the branch (POST-P14ax).
 */
export function branchMenu(
  deps: PanelActionDeps,
  target: BranchPanelTargetDto,
  scope?: readonly string[],
): BranchPanelMenuItemDto[] {
  const pairs = pairsOf(deps.core, target);
  const only = pairs[0];
  if (only === undefined) return [];
  const across = acrossRun(deps, target, scope, pairs.map((p) => p.repo.root));
  if (pairs.length === 1) {
    const own = repoRefMenu(deps, only.repo, only.ctx, target, false);
    if (across === undefined) return own;
    return [
      { kind: 'item', label: across.label, icon: ACTION_ICON['checkout'] ?? 'arrow-swap', run: across.run },
      { kind: 'separator' },
      ...own,
    ];
  }
  const items: BranchPanelMenuItemDto[] = [];
  if (across !== undefined) {
    items.push({ kind: 'item', label: across.label, icon: ACTION_ICON['checkout'] ?? 'arrow-swap', run: across.run });
  }
  const offer = applicableCommonActions(
    COMMON_ACTIONS,
    deps.actions,
    { kind: target.kind, name: target.name },
    pairs.map((p) => p.ctx),
  );
  for (const { spec, appliesIn } of offer) {
    // A branch's Checkout is the one across every repository in view, above:
    // there whenever it would change any of them, even one.
    if (spec.id === 'checkout' && target.kind !== 'tag') continue;
    items.push({
      kind: 'item',
      label: commonActionLabel(spec.verb, appliesIn, pairs.length),
      run: { type: 'action', target, action: spec.id },
      ...(ACTION_ICON[spec.id] !== undefined ? { icon: ACTION_ICON[spec.id] } : {}),
    });
  }
  items.push({
    kind: 'item',
    label: vscode.l10n.t("New Branch from '{0}' in {1} Repositories…", target.name, pairs.length),
    icon: 'add',
    run: { type: 'newBranch', from: target.name, roots: pairs.map((p) => p.repo.root) },
  });
  // The log draws one repository at a time (D24), so a branch several of them
  // have is shown in the repository picked here, each in a tab of its own.
  items.push({ kind: 'separator' });
  items.push({
    kind: 'submenu',
    label: vscode.l10n.t('Show in New Log Tab'),
    icon: 'git-commit',
    items: pairs.map(({ repo, ctx }) => ({
      kind: 'item',
      label: deps.labelOf(repo.root),
      icon: 'repo',
      run: logTabRun(repo, ctx.name),
    })),
  });
  items.push({ kind: 'separator' });
  // Each repository's own menu: listed while they are few, one row past that.
  items.push(
    ...oneRepositoryItems(
      pairs.map(({ repo, ctx }) => ({
        kind: 'submenu',
        label: deps.labelOf(repo.root),
        icon: 'repo',
        items: repoRefMenu(deps, repo, ctx, target, true),
      })),
      { header: vscode.l10n.t('In one repository'), folded: vscode.l10n.t('In One Repository') },
    ),
  );
  return items;
}

/**
 * A repository's menu: the Repositories (Tree) view's entries, each run with
 * that repository's root. `New Branch…` opens the panel's form instead of the
 * input box, since the form is right there. With one repository in the
 * workspace (`repoCount`), its update is the project's, and says so
 * (POST-P14bx). `shownIn`: the panel that asked (POST-P14eh). The Branches
 * panel's (a detached HEAD's row) leaves out Show Branches, which would show
 * that very panel.
 */
export function repositoryMenu(
  root: string,
  repoCount: number,
  shownIn: BranchPanelRole = 'repositories',
): BranchPanelMenuItemDto[] {
  const items: BranchPanelMenuItemDto[] = [];
  let lastGroup: string | undefined;
  for (const entry of repositoryMenuFor(repoCount, pushOneOpensDialog())) {
    if (shownIn === 'branches' && LEFT_OUT_OF_BRANCHES_PANEL.includes(entry.command)) continue;
    if (lastGroup !== undefined && entry.group !== lastGroup) items.push({ kind: 'separator' });
    lastGroup = entry.group;
    const run: BranchPanelRunDto =
      entry.command === 'geet.branch.new'
        ? { type: 'newBranch', from: 'HEAD', roots: [root] }
        : { type: 'command', command: entry.command, root };
    items.push({ kind: 'item', label: entry.label, run });
  }
  return items;
}

// ---------------------------------------------------------------------------
// The card's buttons
// ---------------------------------------------------------------------------

const ACTION_ICON: Partial<Record<string, string>> = {
  checkout: 'arrow-swap',
  mergeIntoCurrent: 'git-merge',
  update: 'arrow-down',
  push: 'arrow-up',
  stopTracking: 'debug-disconnect',
  delete: 'trash',
  newFrom: 'add',
  compareWithCurrent: 'git-compare',
};

function shortLabel(id: string, head: string): string {
  switch (id) {
    case 'checkout':
      return vscode.l10n.t('Checkout');
    case 'mergeIntoCurrent':
      return vscode.l10n.t('Merge into {0}', head);
    case 'update':
      return vscode.l10n.t('Update');
    case 'push':
      // One repository's: straight away unless `geet.push.dialog` is `always` (POST-P14dj).
      return pushOneOpensDialog() ? vscode.l10n.t('Push…') : vscode.l10n.t('Push');
    case 'delete':
      return vscode.l10n.t('Delete');
    case 'newFrom':
      return vscode.l10n.t('New Branch…');
    default:
      return id;
  }
}

/**
 * The few actions a branch's card puts on buttons — the ones its state makes
 * likely, so the menu is for everything else:
 * - the checked-out branch: Update (when it tracks something), Push;
 * - a branch merged into the main branch, or whose remote branch is gone:
 *   Checkout, and Delete — it is probably done with;
 * - any other branch: Checkout, and Merge it into what is checked out;
 * - a tag: Checkout, or start a branch from it.
 * Across several repositories, the same choice from the all-repositories
 * operations, each labelled with how many repositories it will touch.
 */
export function cardButtons(
  deps: PanelActionDeps,
  target: BranchPanelTargetDto,
  scope?: readonly string[],
): BranchPanelButtonDto[] {
  const pairs = pairsOf(deps.core, target);
  const only = pairs[0];
  if (only === undefined) return [];
  if (pairs.length === 1) {
    const { repo, ctx } = only;
    const head = headName(repo);
    const ref = refIn(repo, target.kind, target.name);
    const finished = deps.mergedIn(repo.root).has(ctx.name) || ref?.upstreamGone === true;
    const ids = ctx.isCurrent
      ? ['update', 'push']
      : ctx.type === 'tag'
        ? ['checkout', 'newFrom']
        : ctx.type === 'remote'
          ? ['checkout', 'mergeIntoCurrent']
          : finished
            ? ['checkout', 'delete']
            : ['checkout', 'mergeIntoCurrent'];
    const out: BranchPanelButtonDto[] = [];
    for (const id of ids) {
      const action = deps.actions.find((a) => a.id === id);
      if (!action?.applies(ctx)) continue;
      out.push({
        label: shortLabel(id, head),
        title: action.label(ctx, repo.model.snapshot.headRef),
        icon: ACTION_ICON[id] ?? 'circle-small',
        run:
          id === 'newFrom'
            ? { type: 'newBranch', from: ctx.name, roots: [repo.root] }
            : { type: 'action', target, action: id },
      });
    }
    // The checked-out branch's card still offers a new branch off it.
    if (ctx.isCurrent) {
      out.push({
        label: vscode.l10n.t('New Branch…'),
        title: vscode.l10n.t("New Branch from '{0}'…", ctx.name),
        icon: 'add',
        run: { type: 'newBranch', from: ctx.name, roots: [repo.root] },
      });
    }
    return out;
  }
  const contexts = pairs.map((p) => p.ctx);
  const everywhere = contexts.every((c) => c.isCurrent);
  const wanted = everywhere ? ['update', 'push'] : ['checkout', 'mergeIntoCurrent', 'update'];
  const offer = applicableCommonActions(
    COMMON_ACTIONS,
    deps.actions,
    { kind: target.kind, name: target.name },
    contexts,
  );
  const out: BranchPanelButtonDto[] = [];
  const across = acrossRun(deps, target, scope, pairs.map((p) => p.repo.root));
  for (const id of wanted) {
    if (out.length === 2) break;
    if (id === 'checkout' && target.kind !== 'tag') {
      // The menu's Checkout, across every repository in view (POST-P14ax).
      if (across !== undefined) {
        out.push({
          label: vscode.l10n.t('{0} in {1}', commonShort(id), across.changes),
          title: across.label,
          icon: ACTION_ICON[id] ?? 'circle-small',
          run: across.run,
        });
      }
      continue;
    }
    const found = offer.find((o) => o.spec.id === id);
    if (!found) continue;
    out.push({
      label:
        id === 'push'
          ? // Several repositories open the dialog; where it applies in one, that
            // one goes straight away unless `geet.push.dialog` is `always` (POST-P14dj).
            found.appliesIn === 1 && !pushOneOpensDialog()
            ? vscode.l10n.t('Push')
            : vscode.l10n.t('Push…')
          : vscode.l10n.t('{0} in {1}', commonShort(id), found.appliesIn),
      title: commonActionLabel(found.spec.verb, found.appliesIn, pairs.length),
      icon: ACTION_ICON[id] ?? 'circle-small',
      run: { type: 'action', target, action: id },
    });
  }
  return out;
}

function commonShort(id: string): string {
  switch (id) {
    case 'checkout':
      return vscode.l10n.t('Checkout');
    case 'mergeIntoCurrent':
      return vscode.l10n.t('Merge');
    case 'update':
      return vscode.l10n.t('Update');
    default:
      return id;
  }
}

// ---------------------------------------------------------------------------
// Running what was picked
// ---------------------------------------------------------------------------

/**
 * Commands a panel row may run, with a root or without. Anything else is
 * refused: the webview names commands by string, and a string from a webview
 * is not a licence to run whatever it says.
 */
export const PANEL_COMMANDS: ReadonlySet<string> = new Set([
  ...REPOSITORY_MENU.map((e) => e.command),
  'geet.fetch',
  // The project's update: in a workspace of one repository, that repository's
  // menu and row run it (POST-P14bx); with several, a repository's run its own.
  'geet.update.dialog',
  'geet.update.withoutFetch',
  'geet.push.dialog',
  'geet.commit',
  'geet.branches.checkoutRevision',
  // POST-P14eh: out of a repository's menu; the Branches panel's `⋯` runs them
  // on the one repository in view.
  'geet.stash.dialog',
  'geet.unstash.dialog',
  'geet.remotes.manage',
  'geet.branches.showInLog',
  'geet.branches.cleanup',
  'geet.rebase.continue',
  'geet.rebase.skip',
  'geet.rebase.abort',
  'geet.merge.continueOp',
  'geet.merge.abortOp',
  'geet.conflicts.focus',
  'geet.conflicts.resolve',
]);

/**
 * What the `⋯` menu's actions run (POST-P14by). Each takes a list of roots for
 * the repositories in view, and nothing for the project. A map, not an object:
 * the verb comes from the webview, and `constructor` is no verb.
 */
export const IN_VIEW_COMMANDS: ReadonlyMap<string, string> = new Map<BranchPanelInViewVerb, string>([
  ['update', 'geet.update.dialog'],
  ['updateWithoutFetch', 'geet.update.withoutFetch'],
  ['commit', 'geet.commit'],
  ['push', 'geet.push.dialog'],
]);

export async function runPanel(deps: PanelActionDeps, run: BranchPanelRunDto): Promise<void> {
  switch (run.type) {
    case 'action': {
      const roots = run.root !== undefined ? [run.root] : run.target.roots;
      const repos = reposOf(deps.core, roots);
      const first = repos[0];
      if (first === undefined) return;
      const action = deps.actions.find((a) => a.id === run.action);
      if (!action) return;
      if (repos.length === 1) {
        const ctx = contextIn(first, run.target);
        if (!ctx) {
          showInfo(
            vscode.l10n.t('{0} is no longer in {1}.', run.target.name, deps.labelOf(first.root)),
          );
          return;
        }
        if (!action.applies(ctx)) return;
        await action.run(ctx);
        return;
      }
      await runCommonAction(repos, { kind: run.target.kind, name: run.target.name }, deps.actions, run.action);
      return;
    }
    case 'command': {
      if (!PANEL_COMMANDS.has(run.command)) return;
      const args: unknown[] = [];
      if (run.root !== undefined) args.push(run.root);
      if (run.arg !== undefined) args.push(run.arg);
      await vscode.commands.executeCommand(run.command, ...args);
      return;
    }
    case 'inView': {
      // POST-P14bx, POST-P14by: the `⋯` menu's Update, Commit and Push, of what
      // is in view. No roots is the project; roots go as a list even when one,
      // so a repository closed since is said to be gone rather than read as no
      // repository named, which is the project.
      const command = IN_VIEW_COMMANDS.get(run.verb);
      if (command === undefined) return;
      const roots = Array.isArray(run.roots) ? run.roots.filter((r): r is string => typeof r === 'string') : [];
      if (roots.length === 0) await vscode.commands.executeCommand(command);
      else await vscode.commands.executeCommand(command, roots);
      return;
    }
    case 'newBranch':
      // The webview's own form; nothing for the host to do.
      return;
    case 'checkoutAcross': {
      const repos = reposOf(deps.core, run.roots);
      if (run.name === undefined) {
        await pickAndCheckoutAcross(deps.core, repos);
        return;
      }
      await checkoutAcross(deps.core, repos, {
        kind: 'branch',
        name: run.name,
        ...(run.remote !== undefined ? { remote: run.remote } : {}),
      });
      return;
    }
  }
}
