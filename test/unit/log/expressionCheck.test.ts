/**
 * POST-P14ey — git asked whether it can read an expression, before the Log
 * starts over for it. Real git, in a repository with no commit: the answer
 * needs none.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeGitError } from '../../../src/core/git/errors';
import { createGitExecutor, type GitExecutorImpl } from '../../../src/core/git/executor';
import { ExpressionCheck } from '../../../src/log/expressionCheck';
import { FixtureRepo } from '../../fixtures/fixtureRepo';

const expression = (q: string) => ({ q, regex: true, matchCase: false });

let fixture: FixtureRepo;
let real: GitExecutorImpl;
let asked: string[][] = [];

/** The real git, noting what it is asked; `refuse` answers in its place. */
function git(refuse?: (args: string[]) => string | undefined): Pick<GitExecutorImpl, 'exec'> {
  asked = [];
  return {
    exec: (repo, args, o) => {
      asked.push(args);
      const stderr = refuse?.(args);
      if (stderr === undefined) return real.exec(repo, args, o);
      return Promise.reject(makeGitError({ args, exitCode: 128, stderr, stdout: '', cwd: repo }));
    },
  };
}

beforeAll(async () => {
  fixture = FixtureRepo.create();
  const found = await createGitExecutor({});
  if (!found) throw new Error('git missing');
  real = found;
}, 60_000);
afterAll(() => fixture.dispose());

describe('ExpressionCheck', () => {
  it('says why git cannot read one, and nothing of one it can', async () => {
    const check = new ExpressionCheck();
    const it = git();
    for (const q of ['jira-(', 'jira-\\d+', '[a', "it's: '("]) await check.ask(it, fixture.root, expression(q));
    expect(check.refusal(expression('jira-('))).toMatch(/^missing closing parenthesis|^Unmatched/u);
    expect(check.refusal(expression('[a'))).toMatch(/\]|bracket/iu);
    // A quote and a colon of its own are not taken for git's words.
    expect(check.refusal(expression("it's: '("))).toBe(check.refusal(expression('jira-(')));
    expect(check.refusal(expression('jira-\\d+'))).toBeUndefined();
  }, 60_000);

  it('asks about each once, and about plain words or none never', async () => {
    const check = new ExpressionCheck();
    const it = git();
    for (const q of ['a(', 'a', 'a(', 'a', '']) await check.ask(it, fixture.root, expression(q));
    expect(asked).toHaveLength(2);
    // Upper and lower case are the same expression.
    await check.ask(it, fixture.root, { ...expression('a('), matchCase: true });
    await check.ask(it, fixture.root, { q: 'b(', regex: false, matchCase: false });
    await check.ask(it, fixture.root, undefined);
    expect(asked).toHaveLength(2);
    expect(check.refusal({ q: 'a(', regex: false, matchCase: false })).toBeUndefined();
    expect(check.refusal(undefined)).toBeUndefined();
  }, 60_000);

  it('asks a git without Perl expressions as the log does, digits spelled out', async () => {
    const check = new ExpressionCheck();
    const it = git((args) =>
      args.includes('--perl-regexp')
        ? 'fatal: cannot use Perl-compatible regexes when not compiled with USE_LIBPCRE\n'
        : undefined,
    );
    await check.ask(it, fixture.root, expression('jira-\\d+'));
    await check.ask(it, fixture.root, expression('jira-('));
    expect(asked.map((a) => a.filter((w) => /regexp|grep/u.test(w)))).toEqual([
      ['--perl-regexp', '--grep=jira-\\d+'],
      ['--extended-regexp', '--grep=jira-[0-9]+'],
      ['--extended-regexp', '--grep=jira-('],
    ]);
    expect(check.refusal(expression('jira-\\d+'))).toBeUndefined();
    expect(check.refusal(expression('jira-('))).toBeDefined();
  }, 60_000);

  it('takes another failure for no answer, and asks again next time', async () => {
    const check = new ExpressionCheck();
    const it = git(() => 'fatal: not a git repository\n');
    await check.ask(it, fixture.root, expression('a('));
    expect(check.refusal(expression('a('))).toBeUndefined();
    await check.ask(it, fixture.root, expression('a('));
    expect(asked).toHaveLength(2);
  });
});
