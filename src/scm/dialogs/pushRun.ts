/**
 * Running a push (POST-P14af): the push itself, IntelliJ's `Push Rejected`
 * question when the remote has commits the branch does not, the update that
 * answers it, the second push, and one report for all of it.
 *
 * IntelliJ never leaves "the remote moved on" as an error for the user to go
 * and fix. It asks Merge or Rebase — with the update method used last time as
 * the default — updates exactly as Update Project would, and pushes again.
 * Geet used to stop at "Pull (or fetch and rebase) before pushing", or,
 * from the Push dialog, at "Push failed: To <url>": the first line of git's
 * output, which names the remote and not the problem.
 *
 * The question is a native modal message box, as Update Project's is (D30),
 * and for the same reason `Remember the update method and update silently in
 * the future` moves to the result as `Don't Ask Again` (D32). What that writes
 * is IntelliJ's own setting, `Auto-update if push of the current branch was
 * rejected` — `geet.push.autoUpdateIfRejected`. The dialog's other
 * checkbox, `Update all repositories`, is `geet.push.updateAllRepositoriesIfRejected`.
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import { filesCount } from '../../ui/counts';
import { writeSetting } from '../../ui/writeSetting';
import type { Core, RepoHandle } from '../../core/core';
import { GitError } from '../../core/git/errors';
import { repoLabels } from '../../core/util/repoLabels';
import { formatGitCommands } from './commandLine';
import { whilePushing } from './pushActivity';
import { splitUpstream } from './pushArgs';
import {
  canUpdateAndRetry,
  isForcePush,
  MAX_PUSH_ATTEMPTS,
  pushFailureLine,
  pushRejectedChoices,
  pushRejectionOf,
  type RejectedRef,
} from './pushRejection';
import { buildUpdatePlan, planSetAside, type UpdateStrategy } from './updateArgs';
import {
  applyUpdateResult,
  rememberedUpdateStrategy,
  rememberStrategy,
  showRangeInLog,
  updateScope,
  type UpdateDialogDeps,
  type UpdateOutcome,
} from './updateDialog';
import { showInfo } from '../../ui/notices';

/** One push to run: a local branch to a branch on a remote, and the argv that does it. */
export interface PushTarget {
  readonly repo: RepoHandle;
  /**
   * The local branch pushed — or, for a commit pushed on its own (Push All up
   * to Here from a detached HEAD), its short hash, which is what the report names.
   */
  readonly branch: string;
  /**
   * What is pushed, when it is not the whole branch: the commit of Push All up
   * to Here. Such a push is never updated and pushed again — the same commit
   * would only be turned away again.
   */
  readonly source?: string;
  readonly remote: string;
  readonly remoteBranch: string;
  /** The whole command, `push` first. Run again as-is after an update. */
  readonly args: readonly string[];
}

/** The update a rejected push ran so that it could go through. */
export interface PushUpdate {
  readonly strategy: UpdateStrategy;
  /**
   * Every round folded into one: `from` is the upstream before the first
   * fetch and `to` the upstream after the last, so `Show in Log` spans all
   * that came in, and `commitsPulled` counts all of it.
   */
  readonly outcome: UpdateOutcome;
  /** The question was put — so `Don't Ask Again` has an answer to keep. */
  readonly asked: boolean;
}

export type PushResult =
  | {
      kind: 'pushed';
      target: PushTarget;
      /** Commits the push sent — including a merge commit the update made. */
      commits: number;
      /** The remote branch did not exist before. */
      newBranch: boolean;
      update?: PushUpdate;
    }
  | {
      kind: 'rejected';
      target: PushTarget;
      ref: RejectedRef;
      /** IntelliJ would have offered Merge or Rebase (`canUpdateAndRetry`). */
      updatable: boolean;
      /**
       * Answered, but not pushed again: the update stopped at this repository
       * first — IntelliJ pushes again only once every update went through.
       */
      stoppedAt?: RepoHandle;
    }
  | { kind: 'update-failed'; target: PushTarget; update: PushUpdate }
  | { kind: 'failed'; target: PushTarget; message: string; error: unknown };

const AUTO_UPDATE_SETTING = 'push.autoUpdateIfRejected';

function autoUpdateIfRejected(): boolean {
  return vscode.workspace.getConfiguration('geet').get<boolean>(AUTO_UPDATE_SETTING, false);
}

/** The persistence half of `Don't Ask Again`, separated so tests drive the same path. */
export async function setAutoUpdateIfRejected(value: boolean): Promise<void> {
  await writeSetting('geet', AUTO_UPDATE_SETTING, value);
}

/**
 * IntelliJ's `Update all repositories` — a checkbox in its dialog, which a
 * message box cannot hold, so a setting here (D32). On by default: the owner's
 * decision, matching the checkbox as IntelliJ first shows it.
 */
const UPDATE_ALL_SETTING = 'push.updateAllRepositoriesIfRejected';

function updateAllRepositoriesIfRejected(): boolean {
  return vscode.workspace.getConfiguration('geet').get<boolean>(UPDATE_ALL_SETTING, true);
}

/** Test seam; `undefined` puts the default back. */
export async function setUpdateAllRepositoriesIfRejected(value: boolean | undefined): Promise<void> {
  await writeSetting('geet', UPDATE_ALL_SETTING, value);
}

function showCommandLine(): boolean {
  return vscode.workspace.getConfiguration('geet').get<boolean>('dialogs.showCommandLine', true);
}

/** Workspace-wide names, so a repository is called here what the sidebar calls it. */
function labelsFor(core: Core): (repo: RepoHandle) => string {
  const labels = repoLabels(core.repos.map((r) => r.root));
  return (repo) => labels.get(repo.root) ?? path.basename(repo.root);
}

/**
 * A local branch pushed to the branch it tracks, or `undefined` when it
 * tracks nothing (or its upstream is gone) — for which the caller keeps its
 * own publish path. The refspec is explicit, as the Push dialog's is:
 * `<branch>:refs/heads/<upstream's name>` on the upstream's own remote, so a
 * branch tracking `upstream/main` is not pushed to some `origin`.
 */
export async function upstreamPushTarget(
  core: Core,
  repo: RepoHandle,
  branch: string,
): Promise<PushTarget | undefined> {
  const ref = repo.model.snapshot.refs.find((r) => r.type === 'head' && r.name === branch);
  const upstream = ref?.upstreamGone === true ? undefined : ref?.upstream;
  if (upstream === undefined) return undefined;
  const res = await core.git.exec(repo.root, ['remote'], { structured: true });
  const remotes = res.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const split = splitUpstream(upstream, remotes);
  if (split === undefined) return undefined;
  return {
    repo,
    branch,
    remote: split.remote,
    remoteBranch: split.branch,
    args: ['push', split.remote, `${branch}:refs/heads/${split.branch}`],
  };
}

/**
 * What the push will send, counted before it runs: `<tracking>..<branch>`, or
 * for a branch the remote does not have yet, whatever that remote has
 * nowhere — the rule the Push dialog's commit list uses.
 */
async function countOutgoing(
  core: Core,
  target: PushTarget,
): Promise<{ commits: number; newBranch: boolean }> {
  const tracking = `refs/remotes/${target.remote}/${target.remoteBranch}`;
  const local = target.source ?? `refs/heads/${target.branch}`;
  const known = await core.git.exec(
    target.repo.root,
    ['rev-parse', '--verify', '--quiet', tracking],
    { allowNonZeroExit: true },
  );
  const newBranch = known.exitCode !== 0;
  const range = newBranch ? [local, '--not', `--remotes=${target.remote}`] : [`${tracking}..${local}`];
  const res = await core.git.exec(target.repo.root, ['rev-list', '--count', ...range], {
    allowNonZeroExit: true,
  });
  return { commits: res.exitCode === 0 ? Number(res.stdout.trim()) || 0 : 0, newBranch };
}

/**
 * What the status bar's spinner, and past two seconds the notification, say
 * while the push runs: `Publish` for a branch new to the remote, and the
 * repository's name when there are several (POST-P14dj: with no dialog to show
 * which push was taken, `Push main` alone named none of thirty).
 */
function pushProgressLabel(core: Core, target: PushTarget, newBranch: boolean): string {
  if (core.repos.length > 1) {
    const name = labelsFor(core)(target.repo);
    return newBranch
      ? vscode.l10n.t('Publish {0} in {1}', target.branch, name)
      : vscode.l10n.t('Push {0} in {1}', target.branch, name);
  }
  return newBranch ? vscode.l10n.t('Publish {0}', target.branch) : vscode.l10n.t('Push {0}', target.branch);
}

async function pushOnce(core: Core, target: PushTarget): Promise<PushResult> {
  return whilePushing(target.repo.root, () => pushOnceMarked(core, target));
}

async function pushOnceMarked(core: Core, target: PushTarget): Promise<PushResult> {
  const { repo } = target;
  const outgoing = await countOutgoing(core, target);
  try {
    await repo.queue.enqueue({
      label: pushProgressLabel(core, target, outgoing.newBranch),
      kind: 'mutate',
      run: async (git, token) => {
        await git.exec(repo.root, [...target.args], { token });
      },
    });
  } catch (err) {
    const stderr = err instanceof GitError ? err.stderr : '';
    const ref = pushRejectionOf(stderr);
    if (ref !== undefined) {
      const snap = repo.model.snapshot;
      return {
        kind: 'rejected',
        target,
        ref,
        updatable: canUpdateAndRetry({
          rejection: ref.rejection,
          force: isForcePush(target.args),
          current:
            target.source === undefined && !snap.detached && snap.headRef === target.branch,
          toUpstream: snap.upstream === `${target.remote}/${target.remoteBranch}`,
          busy: snap.inProgressOp !== undefined,
        }),
      };
    }
    const message =
      stderr.length > 0 ? pushFailureLine(stderr) : err instanceof Error ? err.message : String(err);
    return { kind: 'failed', target, message, error: err };
  }
  await repo.refresher.refreshNow();
  return { kind: 'pushed', target, commits: outgoing.commits, newBranch: outgoing.newBranch };
}

/** Everything one push did, the updates a rejection led to included. */
export interface PushRun {
  results: PushResult[];
  /**
   * Repositories the push did not cover but the update did — IntelliJ's
   * `Update all repositories` — in the order they ran. One that failed is
   * where the run stopped.
   */
  alsoUpdated: Array<{ repo: RepoHandle; outcome: UpdateOutcome }>;
}

export interface PushRunOptions {
  /**
   * What `Update all repositories` covers: the workspace, unless a caller
   * narrows it. The tests do — other suites leave the shared fixture
   * repositories tracking remotes that no longer exist.
   */
  project?: readonly RepoHandle[];
}

/**
 * Runs every push, then answers the rejected ones the IntelliJ way.
 *
 * All pushes go first, as IntelliJ's do, so one question covers every
 * repository the remote turned away. Then IntelliJ's order: **update
 * everything, then push again** — the rejected repositories and, with
 * `geet.push.updateAllRepositoriesIfRejected` on, every other one that can
 * be updated. The updates run in workspace order and stop at the first
 * failure, as Update Project's do, and nothing is pushed again unless every
 * one of them went through.
 */
export async function runPushes(
  deps: UpdateDialogDeps,
  targets: readonly PushTarget[],
  options: PushRunOptions = {},
): Promise<PushRun> {
  const results: PushResult[] = [];
  for (const target of targets) results.push(await pushOnce(deps.core, target));

  const rejected = results.flatMap((r, i) => (r.kind === 'rejected' && r.updatable ? [i] : []));
  if (rejected.length === 0) return { results, alsoUpdated: [] };
  const rejectedTargets = rejected.map((i) => results[i]!.target);
  const rejectedRepos = new Set(rejectedTargets.map((t) => t.repo));

  // Update Project's scope: a repository detached, tracking nothing or
  // mid-operation cannot be updated, so it is not among the others.
  const project = options.project ?? deps.core.repos;
  const others = updateAllRepositoriesIfRejected()
    ? updateScope(project).targets.filter((r) => !rejectedRepos.has(r))
    : [];

  const decision = await decideUpdate(deps, rejectedTargets, others);
  if (decision === undefined) return { results, alsoUpdated: [] };

  const order = [
    ...project.filter((r) => rejectedRepos.has(r) || others.includes(r)),
    ...[...rejectedRepos].filter((r) => !project.includes(r)),
  ];
  const updated = new Map<RepoHandle, UpdateOutcome>();
  let stoppedAt: RepoHandle | undefined;
  for (const repo of order) {
    const outcome = await applyUpdateResult(deps, repo, {
      action: 'update',
      strategy: decision.strategy,
    });
    updated.set(repo, outcome);
    if (!outcome.ok) {
      stoppedAt = repo;
      break;
    }
  }
  const alsoUpdated = others.flatMap((repo) => {
    const outcome = updated.get(repo);
    return outcome === undefined ? [] : [{ repo, outcome }];
  });

  for (const i of rejected) {
    const was = results[i];
    if (was?.kind !== 'rejected') continue;
    const own = updated.get(was.target.repo);
    if (own !== undefined && !own.ok) {
      results[i] = {
        kind: 'update-failed',
        target: was.target,
        update: { strategy: decision.strategy, asked: decision.asked, outcome: own },
      };
    } else if (own === undefined || stoppedAt !== undefined) {
      results[i] = stoppedAt !== undefined ? { ...was, stoppedAt } : was;
    } else {
      results[i] = await pushAgain(deps, was.target, decision, own);
    }
  }
  return { results, alsoUpdated };
}

interface UpdateDecision {
  strategy: UpdateStrategy;
  asked: boolean;
}

/**
 * Unpushed merge commits of the user's own — what a rebase would flatten.
 * IntelliJ checks the same range (`GitRebaseOverMergeProblem`): for a push,
 * its tracking ref up to the branch; for another repository the update
 * covers, its upstream up to HEAD.
 */
async function hasUnpushedMerges(
  core: Core,
  ranges: ReadonlyArray<{ root: string; range: string }>,
): Promise<boolean> {
  for (const { root, range } of ranges) {
    const res = await core.git.exec(root, ['rev-list', '--merges', '--count', range], {
      allowNonZeroExit: true,
    });
    if (res.exitCode === 0 && (Number(res.stdout.trim()) || 0) > 0) return true;
  }
  return false;
}

async function decideUpdate(
  deps: UpdateDialogDeps,
  targets: readonly PushTarget[],
  others: readonly RepoHandle[],
): Promise<UpdateDecision | undefined> {
  const merges = await hasUnpushedMerges(deps.core, [
    ...targets.map((t) => ({
      root: t.repo.root,
      range: `refs/remotes/${t.remote}/${t.remoteBranch}..refs/heads/${t.branch}`,
    })),
    ...others.map((r) => ({ root: r.root, range: '@{upstream}..HEAD' })),
  ]);
  const remembered = rememberedUpdateStrategy(deps.state);
  // Silent only while that is safe: a remembered Rebase over unpushed merge
  // commits would flatten them, so the question comes back for that one case.
  if (autoUpdateIfRejected() && !(merges && remembered === 'rebase')) {
    return { strategy: remembered, asked: false };
  }
  const prompt = buildPushRejectedPrompt(deps, targets, merges, others);
  const choice = await askPushRejected(prompt);
  if (choice === undefined) return undefined;
  // The answer is the update method from now on, as it is in IntelliJ — save
  // for a Merge the merge-commit warning steered the user into, which says
  // nothing about what they want next time. IntelliJ hides its `Remember`
  // checkbox in that case, and `Don't Ask Again` is withheld to match.
  if (!merges) await rememberStrategy(deps.state, choice);
  return { strategy: choice, asked: !merges };
}

/** Folds a later update round into the earlier ones. */
function fold(first: UpdateOutcome, next: UpdateOutcome, total: number): UpdateOutcome {
  return next === first
    ? next
    : {
        ...next,
        from: first.from,
        commitsPulled: total,
        filesChanged: first.filesChanged + next.filesChanged,
        ...((first.restoreConflicts ?? 0) + (next.restoreConflicts ?? 0) > 0
          ? { restoreConflicts: (first.restoreConflicts ?? 0) + (next.restoreConflicts ?? 0) }
          : {}),
      };
}

/**
 * The push again, after `first` updated the branch. If the remote moved again
 * meanwhile, another round of update and push with the same answer — IntelliJ
 * goes round again rather than asking twice.
 */
async function pushAgain(
  deps: UpdateDialogDeps,
  target: PushTarget,
  decision: UpdateDecision,
  first: UpdateOutcome,
): Promise<PushResult> {
  let outcome = first;
  let total = first.commitsPulled;
  for (let attempt = 1; ; attempt++) {
    const update: PushUpdate = {
      strategy: decision.strategy,
      asked: decision.asked,
      outcome: fold(first, outcome, total),
    };
    if (!outcome.ok) return { kind: 'update-failed', target, update };
    const pushed = await pushOnce(deps.core, target);
    if (pushed.kind === 'pushed') return { ...pushed, update };
    if (!(pushed.kind === 'rejected' && pushed.updatable && attempt < MAX_PUSH_ATTEMPTS)) {
      return pushed;
    }
    outcome = await applyUpdateResult(deps, target.repo, {
      action: 'update',
      strategy: decision.strategy,
    });
    total += outcome.commitsPulled;
  }
}

// ---- the question -------------------------------------------------------------

/** The modal as it will be shown — kept whole so tests can read what was asked. */
export interface PushRejectedPrompt {
  message: string;
  detail: string;
  /** Button labels, index-aligned with `choices`. */
  buttons: string[];
  choices: UpdateStrategy[];
}

function choiceLabel(choice: UpdateStrategy, merges: boolean): string {
  if (choice === 'merge') return vscode.l10n.t('Merge');
  return merges ? vscode.l10n.t('Rebase Anyway') : vscode.l10n.t('Rebase');
}

/**
 * IntelliJ's `Push Rejected` dialog as a message box: its sentence, naming
 * the branch — and the repository, in a workspace with more than one — and
 * the other repositories `Update all repositories` will update too, which the
 * dialog shows as a ticked checkbox; then, with
 * `geet.dialogs.showCommandLine` on, what each button runs.
 */
export function buildPushRejectedPrompt(
  deps: UpdateDialogDeps,
  targets: readonly PushTarget[],
  merges: boolean,
  others: readonly RepoHandle[] = [],
): PushRejectedPrompt {
  const label = labelsFor(deps.core);
  const choices = pushRejectedChoices(rememberedUpdateStrategy(deps.state), merges);
  const only = targets.length === 1 ? targets[0] : undefined;
  const lines: string[] = [];
  if (only !== undefined) {
    lines.push(
      deps.core.repos.length > 1
        ? vscode.l10n.t(
            'Push of the current branch "{0}" in {1} was rejected. Remote changes need to be merged before pushing.',
            only.branch,
            label(only.repo),
          )
        : vscode.l10n.t(
            'Push of the current branch "{0}" was rejected. Remote changes need to be merged before pushing.',
            only.branch,
          ),
    );
  } else {
    lines.push(vscode.l10n.t('Push of the current branch was rejected in:'));
    for (const t of targets) {
      lines.push(`${label(t.repo)}: ${t.branch} → ${t.remote}/${t.remoteBranch}`);
    }
    lines.push(vscode.l10n.t('Remote changes need to be merged before pushing.'));
  }
  if (others.length > 0) {
    lines.push(
      vscode.l10n.t(
        'Also updates {0} (Update all repositories: geet.push.updateAllRepositoriesIfRejected).',
        others.map(label).join(', '),
      ),
    );
  }
  if (merges) {
    lines.push(
      '',
      vscode.l10n.t(
        'Merge is highly recommended here: there are merge commits that have not been pushed, and rebasing them can lead to problems.',
      ),
    );
  }
  if (showCommandLine()) {
    lines.push('');
    if (only !== undefined) {
      const upstream = `${only.remote}/${only.remoteBranch}`;
      const entries = only.repo.model.snapshot.statusEntries;
      for (const choice of choices) {
        const aside = planSetAside(entries, choice, deps.core.git.caps.mergeAutostash);
        const plan = [...buildUpdatePlan('update', choice, upstream, only.remote, aside), [...only.args]];
        lines.push(`${choiceLabel(choice, merges)}: ${formatGitCommands(plan)}`);
      }
      if (others.length > 0) {
        lines.push(
          vscode.l10n.t(
            'The others run git fetch --prune <their remote>, then the same merge or rebase onto their upstream.',
          ),
        );
      }
    } else {
      lines.push(
        vscode.l10n.t(
          'Each repository runs git fetch --prune <its remote>, then git merge or git rebase onto its upstream.',
        ),
      );
    }
    if (only === undefined || others.length > 0) {
      lines.push(
        vscode.l10n.t(
          'The updates run in workspace order and stop at the first that fails; nothing is pushed again unless every update goes through.',
        ),
      );
    }
  }
  return {
    message: vscode.l10n.t('Push Rejected'),
    detail: lines.join('\n'),
    buttons: choices.map((c) => choiceLabel(c, merges)),
    choices,
  };
}

let lastPrompt: PushRejectedPrompt | undefined;

/** Test seam: the Push Rejected question most recently put, if any. */
export function lastPushRejectedPrompt(): PushRejectedPrompt | undefined {
  return lastPrompt;
}

/** Test seam: forget it, so a test can prove none was asked. */
export function clearLastPushRejectedPrompt(): void {
  lastPrompt = undefined;
}

/**
 * Puts the question; `undefined` is Cancel, Escape or closing the box. A
 * warning, as IntelliJ's dialog is. `GEET_TEST_PUSH_REJECTED_CHOICE`
 * (`merge` | `rebase` | `cancel`) answers it in tests, the same kind of seam
 * as `GEET_TEST_UPDATE_CHOICE`; the prompt is recorded either way.
 */
async function askPushRejected(prompt: PushRejectedPrompt): Promise<UpdateStrategy | undefined> {
  lastPrompt = prompt;
  const seam = process.env['GEET_TEST_PUSH_REJECTED_CHOICE'];
  if (seam !== undefined) return prompt.choices.find((c) => c === seam);
  const picked = await vscode.window.showWarningMessage(
    prompt.message,
    { modal: true, detail: prompt.detail },
    ...prompt.buttons,
  );
  const index = picked === undefined ? -1 : prompt.buttons.indexOf(picked);
  return index >= 0 ? prompt.choices[index] : undefined;
}

// ---- the report ---------------------------------------------------------------

function firstLineOf(text: string): string {
  return text.split('\n', 1)[0] ?? text;
}

function pushedSentence(r: Extract<PushResult, { kind: 'pushed' }>): string {
  const where = `${r.target.remote}/${r.target.remoteBranch}`;
  if (r.newBranch) return vscode.l10n.t('Pushed {0} to new branch {1}.', r.target.branch, where);
  if (r.commits === 0) return vscode.l10n.t('Nothing to push: {0} is up to date.', where);
  return r.commits === 1
    ? vscode.l10n.t('Pushed 1 commit to {0}.', where)
    : vscode.l10n.t('Pushed {0} commits to {1}.', r.commits, where);
}

function updateSentence(update: PushUpdate): string {
  const n = update.outcome.commitsPulled;
  const parts: string[] = [];
  if (n > 0) {
    if (update.strategy === 'rebase') {
      parts.push(
        n === 1
          ? vscode.l10n.t('Rebased onto 1 incoming commit first.')
          : vscode.l10n.t('Rebased onto {0} incoming commits first.', n),
      );
    } else {
      parts.push(
        n === 1
          ? vscode.l10n.t('Merged 1 incoming commit first.')
          : vscode.l10n.t('Merged {0} incoming commits first.', n),
      );
    }
  }
  const conflicted = update.outcome.restoreConflicts ?? 0;
  if (conflicted > 0) {
    parts.push(
      vscode.l10n.t(
        'Your local changes conflict with what came in, in {0}; a copy is kept in the stash.',
        filesCount(conflicted),
      ),
    );
  }
  return parts.join(' ');
}

/**
 * One push's outcome, in IntelliJ's words where IntelliJ has them. `label`
 * names a repository the way the sidebar does.
 */
export function describePush(r: PushResult, label: (repo: RepoHandle) => string): string {
  const where = `${r.target.remote}/${r.target.remoteBranch}`;
  switch (r.kind) {
    case 'pushed':
      return r.update === undefined
        ? pushedSentence(r)
        : [pushedSentence(r), updateSentence(r.update)].filter((s) => s.length > 0).join(' ');
    case 'rejected':
      if (r.stoppedAt !== undefined) {
        return vscode.l10n.t(
          'Push to {0} was rejected, and not pushed again: the update stopped at {1}.',
          where,
          label(r.stoppedAt),
        );
      }
      if (r.ref.rejection === 'behind') return vscode.l10n.t('Push to {0} was rejected.', where);
      if (r.ref.rejection === 'stale') {
        return vscode.l10n.t(
          'Force push to {0} was rejected: the remote branch moved since your last fetch. Fetch, check the new commits, then decide again.',
          where,
        );
      }
      return vscode.l10n.t('Push to {0} was rejected ({1}).', where, r.ref.reason);
    case 'update-failed':
      return r.update.outcome.conflicts === true
        ? vscode.l10n.t(
            'Push was canceled, because there were conflicts during the update. Check that the conflicts were resolved correctly, then push again.',
          )
        : vscode.l10n.t(
            'Push was canceled, because the update failed: {0}',
            firstLineOf(r.update.outcome.message),
          );
    case 'failed':
      // "failed to push some refs" restates the headline; the console has
      // what actually refused it (a hook's own output, say).
      return r.message.length === 0 || /^failed to push/iu.test(r.message)
        ? vscode.l10n.t('Push to {0} failed.', where)
        : vscode.l10n.t('Push to {0} failed: {1}', where, r.message);
  }
}

/**
 * A repository updated alongside the rejected ones (`Update all
 * repositories`). Nothing to say when nothing came in and nothing went wrong:
 * a line per repository that was already up to date would bury the push.
 */
function describeAlsoUpdated(outcome: UpdateOutcome): string {
  if (!outcome.ok) {
    return outcome.conflicts === true
      ? vscode.l10n.t(
          'The update stopped on conflicts. Check that they were resolved correctly, then push again.',
        )
      : vscode.l10n.t('The update failed: {0}', firstLineOf(outcome.message));
  }
  const parts: string[] = [];
  const n = outcome.commitsPulled;
  if (n > 0) {
    parts.push(
      n === 1
        ? vscode.l10n.t('Updated as well: 1 incoming commit.')
        : vscode.l10n.t('Updated as well: {0} incoming commits.', n),
    );
  }
  const conflicted = outcome.restoreConflicts ?? 0;
  if (conflicted > 0) {
    parts.push(
      vscode.l10n.t(
        'Your local changes conflict with what came in, in {0}; a copy is kept in the stash.',
        filesCount(conflicted),
      ),
    );
  }
  return parts.join(' ');
}

/** The line a test — or a log — reads for one push. Not shown to the user. */
export function pushOutcomeLine(r: PushResult): string {
  const where = `${r.target.branch} → ${r.target.remote}/${r.target.remoteBranch}`;
  switch (r.kind) {
    case 'pushed':
      return `${where}: ${r.update === undefined ? 'pushed' : `pushed after ${r.update.strategy}`}`;
    case 'rejected':
      return r.stoppedAt === undefined
        ? `${where}: rejected (${r.ref.reason})`
        : `${where}: rejected (${r.ref.reason}), not pushed again: the update stopped at ${path.basename(r.stoppedAt.root)}`;
    case 'update-failed':
      return `${where}: not pushed, the update ${r.update.outcome.conflicts === true ? 'stopped on conflicts' : 'failed'}: ${firstLineOf(r.update.outcome.message)}`;
    case 'failed':
      return `${where}: ${r.message}`;
  }
}

export interface PushReportOptions {
  /**
   * One push that failed for a reason Geet classifies — authentication, a
   * locked index — goes to the P10-T4 error dialog with its Help and Report
   * Issue, rather than to a one-line notification.
   */
  presentFailure?: (err: GitError) => Promise<void>;
}

async function rememberAutoUpdate(strategy: UpdateStrategy): Promise<void> {
  await setAutoUpdateIfRejected(true);
  // Say how to undo it: the question will not be there to remind anyone.
  showInfo(
    strategy === 'rebase'
      ? vscode.l10n.t(
          'A rejected push will now rebase and push again without asking. Turn this off with the setting geet.push.autoUpdateIfRejected.',
        )
      : vscode.l10n.t(
          'A rejected push will now merge and push again without asking. Turn this off with the setting geet.push.autoUpdateIfRejected.',
        ),
  );
}

/**
 * One notification for the whole push — IntelliJ's balloon: `Pushed 2
 * commits to origin/main`, `Push to origin/main was rejected`, `Push was
 * canceled, because there were conflicts during the update`. Its links become
 * actions: `Show Details` opens the Console tab (IntelliJ's "Show details in
 * console"), `Show in Log` stands in for "View files updated during the push"
 * (D9: no Update Info tab), and `Don't Ask Again` is the dialog's checkbox.
 */
export function reportPushes(core: Core, run: PushRun, options: PushReportOptions = {}): void {
  const { results, alsoUpdated } = run;
  if (results.length === 0) return;
  const only = results.length === 1 && alsoUpdated.length === 0 ? results[0] : undefined;
  if (
    only?.kind === 'failed' &&
    options.presentFailure !== undefined &&
    only.error instanceof GitError &&
    only.error.kind !== 'unknown'
  ) {
    void options.presentFailure(only.error);
    return;
  }

  const label = labelsFor(core);
  const others = alsoUpdated.flatMap(({ repo, outcome }) => {
    const said = describeAlsoUpdated(outcome);
    return said.length > 0 ? [{ repo, outcome, said }] : [];
  });
  // Each named when there are several, and in a workspace of several
  // (POST-P14dj): a push of one goes straight away, and *Pushed 1 commit to
  // origin/main* alone did not say which of thirty repositories.
  const named = results.length + others.length > 1 || core.repos.length > 1;
  const sentences = [
    ...results.map((r) =>
      named ? `${label(r.target.repo)}: ${describePush(r, label)}` : describePush(r, label),
    ),
    ...others.map((o) => `${label(o.repo)}: ${o.said}`),
  ];
  const failed =
    results.some(
      (r) =>
        r.kind === 'failed' || (r.kind === 'update-failed' && r.update.outcome.conflicts !== true),
    ) || alsoUpdated.some((o) => !o.outcome.ok && o.outcome.conflicts !== true);
  const warned =
    results.some(
      (r) =>
        r.kind === 'rejected' ||
        r.kind === 'update-failed' ||
        (r.kind === 'pushed' && (r.update?.outcome.restoreConflicts ?? 0) > 0),
    ) || alsoUpdated.some((o) => !o.outcome.ok || (o.outcome.restoreConflicts ?? 0) > 0);
  const trouble =
    results.some((r) => r.kind !== 'pushed') || alsoUpdated.some((o) => !o.outcome.ok);
  const updated = [
    ...results.flatMap((r) =>
      (r.kind === 'pushed' || r.kind === 'update-failed') &&
      r.update !== undefined &&
      r.update.outcome.commitsPulled > 0
        ? [{ root: r.target.repo.root, outcome: r.update.outcome }]
        : [],
    ),
    ...alsoUpdated.flatMap((o) =>
      o.outcome.commitsPulled > 0 ? [{ root: o.repo.root, outcome: o.outcome }] : [],
    ),
  ];
  // The log shows one repository at a time (D24): a range spanning several
  // has nowhere to go.
  const single = updated.length === 1 ? updated[0] : undefined;
  const remember = results.find(
    (r): r is Extract<PushResult, { kind: 'pushed' }> =>
      r.kind === 'pushed' && r.update?.asked === true,
  )?.update?.strategy;

  const showInLog = vscode.l10n.t('Show in Log');
  const dontAsk = vscode.l10n.t("Don't Ask Again");
  const details = vscode.l10n.t('Show Details');
  const actions = [
    ...(single !== undefined ? [showInLog] : []),
    ...(remember !== undefined ? [dontAsk] : []),
    ...(trouble ? [details] : []),
  ];
  const message = sentences.join(' ');
  // Not awaited: a notification with actions stays pending until dismissed,
  // and the push is already over — awaiting would hang every caller on it.
  const shown = failed
    ? vscode.window.showErrorMessage(message, ...actions)
    : warned
      ? vscode.window.showWarningMessage(message, ...actions)
      : vscode.window.showInformationMessage(message, ...actions);
  void shown.then(async (choice) => {
    if (choice === showInLog && single !== undefined) {
      await showRangeInLog(single.outcome, single.root);
    } else if (choice === dontAsk && remember !== undefined) {
      await rememberAutoUpdate(remember);
    } else if (choice === details) {
      await vscode.commands.executeCommand('geet.log.showConsole');
    }
  });
}

/** Runs the pushes and reports them — what every push entry point does. */
export async function pushAndReport(
  deps: UpdateDialogDeps,
  targets: readonly PushTarget[],
  options: PushReportOptions & PushRunOptions = {},
): Promise<PushResult[]> {
  const run = await runPushes(deps, targets, options);
  reportPushes(deps.core, run, options);
  return run.results;
}
