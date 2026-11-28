/**
 * POST-QA F2: a rewrite needs a force push only when it replaced commits that
 * were already on the upstream — not merely because the upstream moved on.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { GitExecutorImpl } from '../../../src/core/git/executor';
import { pushNeedAfterRewrite, replacesPushedCommits } from '../../../src/rewrite/pushNeed';
import { FixtureRepo } from '../../fixtures/fixtureRepo';

const git = new GitExecutorImpl({ gitPath: 'git', version: '2.43.0' });
const repos: FixtureRepo[] = [];
afterEach(() => {
  for (const r of repos.splice(0)) r.dispose();
});

/**
 * main: base ← pushed (on origin/main) ← local; origin/main optionally one
 * teammate commit further. The remote-tracking ref stands in for a fetch.
 */
function setup(incoming: boolean): { repo: FixtureRepo; pushed: string; local: string } {
  const repo = FixtureRepo.create({ prefix: 'geet-pushneed-' });
  repos.push(repo);
  repo.commit('base', { 'a.txt': 'a\n' });
  const pushed = repo.commit('pushed', { 'b.txt': 'b\n' });
  let upstreamTip = pushed;
  if (incoming) {
    repo.git('checkout', '-q', '-b', 'mate');
    upstreamTip = repo.commit('teammate', { 'm.txt': 'm\n' });
    repo.git('checkout', '-q', 'main');
    repo.git('branch', '-q', '-D', 'mate');
  }
  repo.git('update-ref', 'refs/remotes/origin/main', upstreamTip);
  const local = repo.commit('local', { 'c.txt': 'c\n' });
  return { repo, pushed, local };
}

const reword = (repo: FixtureRepo, message: string): void => {
  repo.git('commit', '-q', '--amend', '-m', message);
};

describe('pushNeedAfterRewrite', () => {
  it('rewording a commit that was never pushed needs no force, even with incoming commits (the QA case)', async () => {
    const { repo, local } = setup(true);
    reword(repo, 'local, reworded');
    expect(await pushNeedAfterRewrite(git, repo.root, 'origin/main', local, [])).toBe('none');
  });

  it('rewriting a pushed commit needs a force push', async () => {
    const { repo, pushed } = setup(false);
    repo.git('reset', '-q', '--hard', pushed);
    const preHead = repo.head();
    reword(repo, 'pushed, reworded');
    expect(await pushNeedAfterRewrite(git, repo.root, 'origin/main', preHead, [])).toBe('force');
  });

  it('says a force push would lose the commits the branch never brought in', async () => {
    const { repo, pushed } = setup(true);
    repo.git('reset', '-q', '--hard', pushed);
    const preHead = repo.head();
    reword(repo, 'pushed, reworded');
    expect(await pushNeedAfterRewrite(git, repo.root, 'origin/main', preHead, [])).toBe('force-would-lose');
  });

  it('a protected branch is never offered a force push', async () => {
    const { repo, pushed } = setup(false);
    repo.git('reset', '-q', '--hard', pushed);
    const preHead = repo.head();
    reword(repo, 'pushed, reworded');
    expect(await pushNeedAfterRewrite(git, repo.root, 'origin/main', preHead, ['master', 'main'])).toBe('protected');
    expect(await pushNeedAfterRewrite(git, repo.root, 'origin/main', preHead, ['release/.*'])).toBe('force');
  });

  it('dropping only unpushed commits needs no force', async () => {
    const { repo, pushed, local } = setup(true);
    repo.git('reset', '-q', '--hard', pushed);
    expect(await pushNeedAfterRewrite(git, repo.root, 'origin/main', local, [])).toBe('none');
  });

  it('an Amend of the pushed commit needs a force push too (POST-P14df)', async () => {
    const { repo, pushed } = setup(false);
    repo.git('reset', '-q', '--hard', pushed);
    const preHead = repo.head();
    repo.git('commit', '-q', '--amend', '--allow-empty', '-m', 'pushed, amended');
    expect(await pushNeedAfterRewrite(git, repo.root, 'origin/main', preHead, [])).toBe('force');
  });
});

/**
 * POST-P14df: the same question asked when a push starts, of the remote branch
 * as last fetched: did the branch replace commits it had pushed there? The
 * branch's own reflog says whether it ever held the remote branch's tip, as
 * `git push --force-if-includes` asks it.
 */
describe('replacesPushedCommits', () => {
  const ask = (repo: FixtureRepo, source = 'refs/heads/main', remoteRef = 'refs/remotes/origin/main') =>
    replacesPushedCommits(git, repo.root, 'main', source, remoteRef);

  it('an Amend of the pushed commit: yes', async () => {
    const { repo, pushed } = setup(false);
    repo.git('reset', '-q', '--hard', pushed);
    repo.git('commit', '-q', '--amend', '-m', 'pushed, amended');
    expect(await ask(repo)).toBe(true);
  });

  it('a rebase that rewrote the pushed commit, deeper in the history: yes', async () => {
    const { repo, pushed } = setup(false);
    // Rewrite `pushed` under `local`: the pushed tip is now only in the reflog.
    repo.git('reset', '-q', '--hard', `${pushed}~1`);
    repo.commit('pushed, redone', { 'b.txt': 'b, again\n' });
    repo.commit('local, again', { 'c.txt': 'c\n' });
    expect(await ask(repo)).toBe(true);
  });

  it('commits undone after the push (an Undo, a Drop): yes', async () => {
    const { repo, pushed } = setup(false);
    repo.git('reset', '-q', '--hard', `${pushed}~1`);
    expect(await ask(repo)).toBe(true);
  });

  it('a branch ahead of what it pushed, nothing replaced: no', async () => {
    const { repo } = setup(false);
    expect(await ask(repo)).toBe(false);
  });

  it('a teammate pushed a commit the branch never had: no, a plain push asks Merge or Rebase', async () => {
    const { repo } = setup(true);
    expect(await ask(repo)).toBe(false);
  });

  it('a rewrite a teammate has since pushed on top of: no, a force push would take their commit', async () => {
    const { repo, pushed } = setup(true);
    repo.git('reset', '-q', '--hard', pushed);
    repo.git('commit', '-q', '--amend', '-m', 'pushed, amended');
    expect(await ask(repo)).toBe(false);
  });

  it('no such remote branch: no', async () => {
    const { repo } = setup(false);
    expect(await ask(repo, 'refs/heads/main', 'refs/remotes/origin/nowhere')).toBe(false);
  });

  it('no reflog to read: no', async () => {
    const { repo, pushed } = setup(false);
    repo.git('reset', '-q', '--hard', pushed);
    repo.git('commit', '-q', '--amend', '-m', 'pushed, amended');
    repo.git('reflog', 'expire', '--expire=now', '--all');
    expect(await ask(repo)).toBe(false);
  });

  it('Push All up to Here of a commit behind the pushed tip, which the branch still holds: no', async () => {
    const { repo, pushed } = setup(false);
    const parent = repo.git('rev-parse', `${pushed}~1`).trim();
    expect(await ask(repo, parent)).toBe(false);
  });

  it('Push All up to Here on a branch that did replace the pushed commit: yes', async () => {
    const { repo, pushed } = setup(false);
    repo.git('reset', '-q', '--hard', pushed);
    repo.git('commit', '-q', '--amend', '-m', 'pushed, amended');
    const amended = repo.head();
    repo.commit('after', { 'd.txt': 'd\n' });
    expect(await ask(repo, amended)).toBe(true);
  });
});
