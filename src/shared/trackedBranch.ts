/**
 * A local branch and the remote branch it tracks, when both are at the same
 * commit: one label for the two, `origin & login`, as IntelliJ's log names the
 * pair (`GitRefManager`). The Log's labels (`refLabels.ts`) and the History
 * panel's (`historyModel.ts`, POST-P14fb) both ask here.
 */

/** What a repository says about its branches. */
export interface Tracking {
  /** Local branch → the remote branch it tracks (`main` → `origin/main`). */
  readonly upstreams: ReadonlyMap<string, string>;
  readonly remotes: readonly string[];
}

export interface TrackedBranch {
  /** `origin`. */
  readonly remote: string;
  /** `origin/login`. */
  readonly name: string;
}

/** The remote a remote branch belongs to: the longest configured remote that prefixes it. */
export function remoteOf(branch: string, remotes: readonly string[]): string {
  let best = '';
  for (const remote of remotes) {
    if (branch.startsWith(`${remote}/`) && remote.length > best.length) best = remote;
  }
  return best.length > 0 ? best : (branch.split('/', 1)[0] ?? branch);
}

/**
 * Which of `here`, the remote branches at a commit, pairs with the local branch
 * `local` there: the one it tracks, or failing that, one named `<remote>/<local>`
 * for a configured remote.
 */
export function trackedAmong(
  local: string,
  here: readonly string[],
  { upstreams, remotes }: Tracking,
): TrackedBranch | undefined {
  const upstream = upstreams.get(local);
  if (upstream !== undefined && here.includes(upstream)) return { remote: remoteOf(upstream, remotes), name: upstream };
  const remote = remotes.find((r) => here.includes(`${r}/${local}`));
  return remote !== undefined ? { remote, name: `${remote}/${local}` } : undefined;
}

/** The pair's name on its one label. */
export function pairName(remote: string, local: string): string {
  return `${remote} & ${local}`;
}
