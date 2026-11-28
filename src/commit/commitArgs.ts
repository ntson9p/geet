/**
 * Pure commit argv assembly (P3-T5; vscode-free for unit tests).
 * P11-T5 adds the author override (`--author=`) and sign-off (`-s`) — both
 * optional so every pre-P11 call site keeps meaning exactly what it said.
 * POST-P14ck: `--only`'s paths go as literal pathspecs — a ticked `[id].tsx`
 * also committed a changed `i.tsx` (see core/git/pathspec).
 * POST-P14dg: `--amend --only` with no path amends the message alone, leaving
 * out whatever is staged; `amendChangesNothing` says when that would be no change.
 */
import { literalPathspecs } from '../core/git/pathspec';

export interface CommitOptions {
  amend: boolean;
  /** GPG-sign (`-S`) — distinct from `signoff`. */
  sign: boolean;
  /** `Name <email>` for `--author=`; git resolves author-only overrides. */
  author?: string;
  /** DCO trailer via `-s`. */
  signoff?: boolean;
}

export function buildCommitArgs(
  mode: 'staged' | 'only' | 'all',
  message: string,
  options: CommitOptions,
  paths: readonly string[] = [],
): string[] {
  const args = ['commit'];
  if (options.sign) args.push('-S');
  if (options.signoff === true) args.push('-s');
  if (options.author !== undefined && options.author.length > 0) {
    args.push(`--author=${options.author}`);
  }
  if (options.amend) args.push('--amend');
  if (message.length > 0) {
    args.push('-m', message);
  } else if (options.amend) {
    args.push('--no-edit');
  }
  if (mode === 'all') args.push('--all');
  if (mode === 'only') args.push('--only', '--', ...literalPathspecs(paths));
  return args;
}

/**
 * POST-P14dg: a message as git keeps one given with `-m` (its `whitespace`
 * cleanup): no blanks at the end of a line, no blank line at either end, and a
 * run of blank lines kept as one.
 */
export function cleanedMessage(message: string): string {
  const out: string[] = [];
  for (const raw of message.replace(/\r\n?/gu, '\n').split('\n')) {
    const line = raw.replace(/\s+$/u, '');
    if (line.length === 0 && (out.length === 0 || out[out.length - 1] === '')) continue;
    out.push(line);
  }
  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

/**
 * POST-P14dg: an Amend with nothing to add changes the last commit only
 * through its message, or its author, sign-off or signature. One that changes
 * none of them would still rewrite the commit (a new date, a new hash), and a
 * pushed one would then need a force push for nothing. An empty message keeps
 * the last one (`--no-edit`).
 */
export function amendChangesNothing(typed: string, last: string, options: CommitOptions): boolean {
  const author = options.author !== undefined && options.author.length > 0;
  if (author || options.sign || options.signoff === true) return false;
  return typed.length === 0 || cleanedMessage(typed) === cleanedMessage(last);
}
