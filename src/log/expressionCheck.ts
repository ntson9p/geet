/**
 * POST-P14ey — whether git can read a regular expression, asked before the Log
 * starts over for it: half of one is typed on the way to every whole one, and
 * `jira-(` left the list blank without a word.
 *
 * git reads the expression before it looks for a commit, so a `git log` of no
 * commits answers in the time a process takes to start, whatever the size of
 * the history. It reads nothing a git operation changes, so it needs no place
 * in the repository's queue. The answers are kept: an expression is the same
 * one in every repository. vscode-free.
 */
import { GitError } from '../core/git/errors';
import type { GitExecutor } from '../core/git/executor';
import { expressionArgs, expressionRefusal, lacksPerl } from '../core/git/patterns';
import type { LogFilter } from './logFilter';

/** `git log` of no commits: no refs match the glob, so it needs none, HEAD included. */
const NOTHING = ['log', '--max-count=0', '--glob=refs/geet-none/*'];

export class ExpressionCheck {
  /** What git said of each expression: why it cannot read it, or undefined when it can. */
  private readonly answers = new Map<string, string | undefined>();
  /** This git has Perl's regular expressions, until it says it does not. */
  private perl = true;

  /** Why git cannot read the text's expression, as far as it was asked. */
  refusal(text: LogFilter['text']): string | undefined {
    return text?.regex === true ? this.answers.get(text.q) : undefined;
  }

  /** Asks git about the text's expression, if it is one and it was not asked before. */
  async ask(git: Pick<GitExecutor, 'exec'>, root: string, text: LogFilter['text']): Promise<void> {
    if (text?.regex !== true || text.q.length === 0 || this.answers.has(text.q)) return;
    const perl = this.perl;
    try {
      await git.exec(root, [...NOTHING, ...expressionArgs(text.q, perl)], { structured: true, noOptionalLocks: true });
      this.answers.set(text.q, undefined);
    } catch (err) {
      const words = err instanceof GitError ? err.stderr : '';
      if (perl && lacksPerl(words)) {
        this.perl = false;
        return this.ask(git, root, text);
      }
      // Any other failure is no answer: the log's own read will meet it, and say so.
      const refusal = expressionRefusal(words);
      if (refusal !== undefined) this.answers.set(text.q, refusal);
    }
  }
}
