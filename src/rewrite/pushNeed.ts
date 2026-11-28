/**
 * What a history rewrite means for the next push (POST-QA F2). vscode-free so
 * the decision is unit-tested against real git; `PushSafetyService` asks it
 * after every rewrite, and since POST-P14df after an Amend. The Push dialog
 * asks `replacesPushedCommits`, the same question at push time.
 *
 * A force push is needed only when the rewrite replaced commits that were
 * already on the upstream, and that is asked of the commit the branch shared
 * with its upstream before the rewrite. "Is the upstream an ancestor of HEAD"
 * — the old test — is just as false when a teammate has pushed, which made
 * rewording a commit nobody had seen offer a force push over their work.
 */
import type { CancelToken, GitExecutor } from '../core/git/executor';
import { isBranchProtected, remoteBranchName } from '../scm/dialogs/pushModel';

export type PushNeed =
  /** The commits already on the upstream are all still in the branch. */
  | 'none'
  /** Published commits were replaced, and the upstream has nothing the branch lacked. */
  | 'force'
  /** Published commits were replaced, and the upstream also has commits the branch never had. */
  | 'force-would-lose'
  /** Published commits were replaced on a protected branch. */
  | 'protected';

export async function pushNeedAfterRewrite(
  git: GitExecutor,
  root: string,
  upstream: string,
  preHead: string,
  protectedPatterns: readonly string[],
  token?: CancelToken,
): Promise<PushNeed> {
  const run = (args: string[]): Promise<{ stdout: string; exitCode: number }> =>
    git.exec(root, args, { structured: true, noOptionalLocks: true, allowNonZeroExit: true, ...(token ? { token } : {}) });
  const isAncestor = async (a: string, b: string): Promise<boolean> =>
    (await run(['merge-base', '--is-ancestor', a, b])).exitCode === 0;

  const base = await run(['merge-base', preHead, upstream]);
  const shared = base.stdout.trim();
  if (base.exitCode !== 0 || shared.length === 0) return 'none';
  if (await isAncestor(shared, 'HEAD')) return 'none';
  if (isBranchProtected(remoteBranchName(upstream), protectedPatterns)) return 'protected';
  return (await isAncestor(upstream, preHead)) ? 'force' : 'force-would-lose';
}

/** How far back the branch's reflog is read for `replacesPushedCommits`. */
export const REFLOG_ENTRIES_READ = 100;

/**
 * POST-P14df: has `branch` replaced commits it had already pushed to
 * `remoteRef`? Asked when a push starts, with nothing known of how the branch
 * got there, so it is asked of the remote branch as last fetched (no
 * network):
 * - the remote branch has commits that `source` (what the push sends) does
 *   not: a plain push would be refused;
 * - and the branch itself once held the remote branch's tip: its reflog
 *   reaches it. The same test `git push --force-if-includes` makes.
 *
 * That is what an Amend, a Rebase, a Reword, an Undo or a Drop of pushed
 * commits leaves, and what only a force push settles. A teammate's push is
 * not: their commit was never in the branch, and the refused push asks Merge
 * or Rebase, as it should. Nor is a rewrite a teammate has since pushed on
 * top of, which a force push would take from them. With no reflog to read,
 * the answer is no.
 */
export async function replacesPushedCommits(
  git: GitExecutor,
  root: string,
  branch: string,
  source: string,
  remoteRef: string,
  token?: CancelToken,
): Promise<boolean> {
  const run = (args: string[]): Promise<{ stdout: string; exitCode: number }> =>
    git.exec(root, args, { structured: true, noOptionalLocks: true, allowNonZeroExit: true, ...(token ? { token } : {}) });
  // 0: already in what is pushed, a plain push. 1: not. Anything else: no such ref.
  if ((await run(['merge-base', '--is-ancestor', remoteRef, source])).exitCode !== 1) return false;
  // Push All up to Here sends a commit of the branch. A branch that still holds
  // the remote tip replaced nothing: that push is only behind.
  const branchRef = `refs/heads/${branch}`;
  if (source !== branchRef && (await run(['merge-base', '--is-ancestor', remoteRef, branchRef])).exitCode === 0) {
    return false;
  }
  const tip = await run(['rev-parse', '--verify', '--quiet', `${remoteRef}^{commit}`]);
  const remoteTip = tip.stdout.trim();
  if (tip.exitCode !== 0 || remoteTip.length === 0) return false;
  const log = await run(['log', '-g', `--max-count=${REFLOG_ENTRIES_READ}`, '--format=%H', `refs/heads/${branch}`]);
  if (log.exitCode !== 0) return false;
  const held = [
    ...new Set(
      log.stdout
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => /^[0-9a-f]{40,64}$/u.test(l)),
    ),
  ];
  if (held.length === 0) return false;
  if (held.includes(remoteTip)) return true;
  // Reachable from one of them: nothing of the remote tip's history lies outside them all.
  const outside = await run(['rev-list', '--max-count=1', remoteTip, '--not', ...held]);
  return outside.exitCode === 0 && outside.stdout.trim().length === 0;
}
