/**
 * POST-P14dg: an Amend with nothing ticked (with staging, nothing staged)
 * amends the last commit's message alone. Against real git, the argv the
 * commit flow builds for it: the changelists' `commit --amend --only` with no
 * path, and staging's plain `commit --amend`. Neither may take in what is
 * staged or changed, and the commit keeps its files.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { amendChangesNothing, buildCommitArgs } from '../../../src/commit/commitArgs';
import { GitExecutorImpl } from '../../../src/core/git/executor';
import { FixtureRepo } from '../../fixtures/fixtureRepo';

const SLOW = 60_000;
const git = new GitExecutorImpl({ gitPath: 'git', version: '2.43.0' });
const amend = { amend: true, sign: false };

const repos: FixtureRepo[] = [];
afterEach(() => {
  for (const r of repos.splice(0)) r.dispose();
});

/** A last commit of `a.txt`; then `b.txt` staged and `a.txt` changed, neither to be amended in. */
function busy(): FixtureRepo {
  const repo = FixtureRepo.create({ prefix: 'geet-amendmsg-' });
  repos.push(repo);
  repo.commit('base', { 'base.txt': 'base\n' });
  repo.commit('add a', { 'a.txt': 'a\n' });
  repo.writeFiles({ 'b.txt': 'b\n', 'a.txt': 'a\nmore\n' });
  repo.git('add', '--', 'b.txt');
  return repo;
}

const lines = (s: string): string[] => s.split('\n').filter((l) => l.length > 0).sort();
const subject = (r: FixtureRepo): string => r.git('log', '-1', '--format=%s').trim();
const committed = (r: FixtureRepo): string[] => lines(r.git('show', '--name-only', '--format=', 'HEAD'));
const staged = (r: FixtureRepo): string[] => lines(r.git('diff', '--cached', '--name-only'));
const changed = (r: FixtureRepo): string[] => lines(r.git('diff', '--name-only'));

describe('an Amend of the message alone (POST-P14dg)', () => {
  it('changelists: --amend --only with no path takes in neither the staged nor the changed', { timeout: SLOW }, async () => {
    const r = busy();
    const parent = r.git('rev-parse', 'HEAD~1').trim();
    await git.exec(r.root, buildCommitArgs('only', 'add a, reworded', amend, []));
    expect(subject(r)).toBe('add a, reworded');
    expect(committed(r)).toEqual(['a.txt']);
    expect(r.git('rev-parse', 'HEAD~1').trim()).toBe(parent);
    expect(staged(r)).toEqual(['b.txt']);
    expect(changed(r)).toEqual(['a.txt']);
  });

  it('staging: a plain --amend with nothing staged changes the message alone', { timeout: SLOW }, async () => {
    const r = busy();
    r.git('reset', '-q', '--', 'b.txt');
    await git.exec(r.root, buildCommitArgs('staged', 'add a, reworded', amend));
    expect(subject(r)).toBe('add a, reworded');
    expect(committed(r)).toEqual(['a.txt']);
    expect(changed(r)).toEqual(['a.txt']);
  });

  it('the message git keeps is the one compared: an Amend that would change nothing is told', { timeout: SLOW }, () => {
    const r = busy();
    r.git('commit', '-q', '--amend', '--only', '-m', 'Subject\n\nBody line\n');
    const last = r.git('log', '-1', '--format=%B');
    expect(amendChangesNothing('Subject\n\nBody line', last, amend)).toBe(true);
    expect(amendChangesNothing('  \nSubject  \n\n\n\nBody line\n\n', last, amend)).toBe(true);
    expect(amendChangesNothing('Subject\n\nBody line, edited', last, amend)).toBe(false);
  });
});
