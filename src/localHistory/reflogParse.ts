/**
 * Reflog line parsing & destructive-subject classification (P9-T4). Pure — no
 * vscode dependency — so the formats are unit-testable.
 *
 * POST-P14dp: what a move run outside Geet cost is decided here too
 * (`lostWork`), and said in plain words (`lossMessage`). A move that looked
 * destructive was enough before: every switch away from a branch ahead of the
 * one switched to, every `git stash`, every `git reset --soft`, raised the
 * warning, with the reflog's own words, while nothing was lost.
 */

/**
 * The kinds of move that can lose work. `checkout-forced` is any checkout:
 * the reflog says the same for a forced one and an ordinary one, so what it
 * cost is what tells them apart (`lostWork`).
 */
export type DestructionKind = 'reset' | 'checkout-forced' | 'unknown';

/** Reflog line: `<old> <new> <author> <ts> <tz>\t<subject>`. */
export function parseReflogLine(
  line: string,
): { oldSha: string; newSha: string; subject: string; time?: number } | undefined {
  const tab = line.indexOf('\t');
  if (tab === -1) return undefined;
  const head = line.slice(0, tab).split(' ');
  const oldSha = head[0];
  const newSha = head[1];
  if (oldSha === undefined || newSha === undefined) return undefined;
  if (!/^[0-9a-f]{40,64}$/.test(oldSha) || !/^[0-9a-f]{40,64}$/.test(newSha)) return undefined;
  // The identity can hold spaces; the time and its zone are the last two words.
  const ts = head.length >= 4 ? head[head.length - 2] : undefined;
  const time = ts !== undefined && /^\d+$/.test(ts) ? Number(ts) : undefined;
  return { oldSha, newSha, subject: line.slice(tab + 1).trim(), ...(time !== undefined ? { time } : {}) };
}

/** Destructive-looking reflog subjects; undefined = benign (commit, pull, …). */
export function classifyReflogSubject(subject: string): DestructionKind | undefined {
  if (/^reset: moving to /.test(subject)) return 'reset';
  if (/^checkout: moving from /.test(subject)) return 'checkout-forced';
  return undefined;
}

/** A commit's id cut to seven, anything else as it is. */
function shortRef(ref: string): string {
  return /^[0-9a-f]{40,64}$/.test(ref) ? ref.slice(0, 7) : ref;
}

/**
 * The move in plain words, for a sentence that ends `after …`: `a reset to
 * HEAD~1`, `switching from main to feature`. A commit's id is cut to seven.
 */
export function describeMove(subject: string): string {
  const reset = /^reset: moving to (.+)$/.exec(subject);
  if (reset) return `a reset to ${shortRef(reset[1] as string)}`;
  const checkout = /^checkout: moving from (.+) to (\S+)$/.exec(subject);
  if (checkout) return `switching from ${shortRef(checkout[1] as string)} to ${shortRef(checkout[2] as string)}`;
  return `"${subject}"`;
}

/** What a move found, for `lostWork` to judge. */
export interface LossFacts {
  /**
   * The newest commit of the old HEAD that no branch, tag, remote branch or
   * stash holds any more (`git rev-list -n 1 <old> --not --all`); empty when
   * every one is still held. Switching away from a branch leaves its commits
   * on it: nothing is lost.
   */
  readonly orphan: string;
  /**
   * The orphaned commits' work is still in the working tree: a soft or mixed
   * reset (undoing a commit, its changes kept) loses the commit, not the work.
   * A hard reset, or switching away from commits made on a detached HEAD,
   * takes the work out of the files too.
   */
  readonly workKept: boolean;
  /**
   * Tracked files with uncommitted changes just before the move, as the
   * Commit window last saw them while HEAD was where the move started; none
   * when HEAD had moved since (a commit just before, say), which leaves the
   * changes unknown. Untracked files do not count: a reset or a checkout
   * leaves them alone.
   */
  readonly changedBefore: readonly string[];
  /** Tracked files still have uncommitted changes after the move: they came along. */
  readonly changedAfter: boolean;
  /** A stash was made at the moment of the move: `git stash` resets, and the stash holds the changes. */
  readonly stashed: boolean;
}

/** What a move run outside Geet lost, when it lost anything (POST-P14dp). */
export interface LostWork {
  /** The newest commit no ref holds any more. */
  readonly commit?: string;
  /** Tracked files whose uncommitted changes are gone, no stash having taken them. */
  readonly files?: readonly string[];
}

/**
 * Commits no ref holds any more and whose work left the files too, or
 * uncommitted changes gone with no stash to hold them; undefined when the
 * move lost nothing.
 */
export function lostWork(facts: LossFacts): LostWork | undefined {
  const commit = facts.workKept ? '' : facts.orphan.trim();
  const files = facts.changedBefore.length > 0 && !facts.changedAfter && !facts.stashed ? facts.changedBefore : [];
  if (commit.length === 0 && files.length === 0) return undefined;
  return {
    ...(commit.length > 0 ? { commit } : {}),
    ...(files.length > 0 ? { files } : {}),
  };
}

/**
 * What the warning says: what is lost, then the move that lost it.
 * *Commit 5b751d4 "Fix login" is no longer on any branch, after a reset to
 * HEAD~1.* · *Uncommitted changes to 3 files are gone, after switching from
 * main to feature.* · both in one sentence when it lost both.
 */
export function lossMessage(lost: LostWork, subject: string, commitSubject?: string): string {
  const parts: string[] = [];
  if (lost.commit !== undefined) {
    const title = commitSubject !== undefined && commitSubject.length > 0 ? ` "${commitSubject}"` : '';
    parts.push(`commit ${lost.commit.slice(0, 7)}${title} is no longer on any branch`);
  }
  const files = lost.files ?? [];
  if (files.length > 0) {
    const what = files.length === 1 ? (files[0] as string) : `${files.length} files`;
    parts.push(`uncommitted changes to ${what} are gone`);
  }
  const sentence = `${parts.join(', and ')}, after ${describeMove(subject)}.`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}
