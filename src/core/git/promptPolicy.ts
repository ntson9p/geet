/**
 * POST-P14dt: which git runs may ask the user for credentials.
 *
 * git asks for credentials only when it talks to a remote and the user's own
 * credential helper has nothing. The runs that talk to a remote on purpose —
 * Fetch, Pull, Push, Update Project, Clone, a remote branch deleted — are
 * things the user just asked for, and a sign-in there is expected. Two kinds
 * of run are not, and must never put a sign-in on screen out of nowhere:
 * - auto-fetch, every few minutes in the background (`ExecOpts.interactive`
 *   false, set by its caller);
 * - git's read commands, which Geet runs to draw the log, a diff, a blame or
 *   the status. They never need the remote, except in a partial clone, where
 *   git fetches a missing file as it is read.
 *
 * Such a run gets `NO_PROMPT_ENV`: Geet's askpass answers only from what it
 * already has (a GitHub account Geet may use, remembered credentials) and Git
 * Credential Manager shows no window; otherwise git fails with an
 * authentication error, which the caller reports as it reports any failure.
 */

/**
 * git's read commands. Anything else may ask, as before: a checkout or a
 * stash can download Git LFS files, a commit runs hooks, and those are the
 * user's own acts.
 */
const READS: ReadonlySet<string> = new Set([
  'annotate',
  'blame',
  'cat-file',
  'check-attr',
  'check-ignore',
  'check-ref-format',
  'cherry',
  'count-objects',
  'describe',
  'diff',
  'diff-files',
  'diff-index',
  'diff-tree',
  'for-each-ref',
  'grep',
  'log',
  'ls-files',
  'ls-tree',
  'merge-base',
  'merge-tree',
  'name-rev',
  'range-diff',
  'reflog',
  'rev-list',
  'rev-parse',
  'shortlog',
  'show',
  'show-branch',
  'show-ref',
  'status',
  'symbolic-ref',
  'var',
  'version',
  'whatchanged',
]);

/** git's global options that take their value as the next argument. */
const TAKES_VALUE: ReadonlySet<string> = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env']);

/** The git command `args` runs (`log` of `-c x=y log -1`), or undefined when there is none. */
export function subcommandOf(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (TAKES_VALUE.has(arg)) {
      i++;
      continue;
    }
    if (arg.startsWith('-')) continue;
    return arg;
  }
  return undefined;
}

/**
 * Whether a run may ask the user for credentials. `interactive` decides when
 * the caller said; otherwise every run may, except git's read commands.
 */
export function mayPrompt(args: readonly string[], interactive: boolean | undefined): boolean {
  if (interactive !== undefined) return interactive;
  const command = subcommandOf(args);
  return command === undefined || !READS.has(command);
}

/**
 * What keeps a run from asking: Geet's askpass shows nothing
 * (`GEET_ASKPASS_INTERACTIVE`, read by `shims/askpass.cjs`), and Git
 * Credential Manager shows no window (`GCM_INTERACTIVE`; git's own
 * `GIT_TERMINAL_PROMPT=0`, set on every run, stops only its terminal prompts).
 */
export const NO_PROMPT_ENV: Readonly<Record<string, string>> = {
  GEET_ASKPASS_INTERACTIVE: '0',
  GCM_INTERACTIVE: 'never',
};

/** The environment a run adds for prompting: `NO_PROMPT_ENV` when it may not ask, else nothing. */
export function promptEnv(args: readonly string[], interactive: boolean | undefined): Record<string, string> {
  return mayPrompt(args, interactive) ? {} : { ...NO_PROMPT_ENV };
}
