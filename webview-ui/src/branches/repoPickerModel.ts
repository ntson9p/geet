/**
 * The Branches panel's `@` (POST-P14co): typed in its filter, an `@` opens a
 * list of the repositories, each with a square checkbox, and what follows it
 * narrows that list by name. A tick picks a repository: the side bar's one pick
 * (`reposInView.ts`), which the Repositories panel highlights, the filter's pill
 * names and the Commit window follows. None ticked is every repository, as no
 * pill is; the list's first row, *All repositories*, says so and goes back to it.
 *
 * Pure: the `@`'s query (`lib/mention.ts`) in; the rows and the next pick out.
 */
import type { BranchPanelRepoDto } from '../../../src/shared/protocol';
import { matchRanges, queryTokens, scopeReposOf } from './model';

export type PickerRow =
  | {
      /** Every repository, which none ticked is: clears the pick. */
      readonly kind: 'all';
      readonly id: 'all';
      readonly ticked: boolean;
    }
  | {
      readonly kind: 'repo';
      readonly id: string;
      readonly repo: BranchPanelRepoDto;
      /** Picked: its branches are listed. Never while every repository is. */
      readonly ticked: boolean;
      /** Marked ranges of its name, for what was typed after the `@`. */
      readonly highlights: ReadonlyArray<readonly [number, number]>;
    };

/**
 * The picker's rows: *All repositories* while nothing is typed after the `@`,
 * then every repository whose name has each typed word, in the Repositories
 * panel's order. Ticked are the ones picked, and *All repositories* while
 * none is.
 */
export function pickerRows(
  repos: readonly BranchPanelRepoDto[],
  scope: readonly string[],
  query: string,
): PickerRow[] {
  const inView = new Set(scopeReposOf(repos, scope).map((r) => r.root));
  const narrowed = inView.size < repos.length;
  const tokens = queryTokens(query);
  const rows: PickerRow[] = [];
  if (tokens.length === 0) rows.push({ kind: 'all', id: 'all', ticked: !narrowed });
  for (const repo of repos) {
    const highlights = matchRanges(repo.label, tokens);
    if (highlights === undefined) continue;
    rows.push({
      kind: 'repo',
      id: `pick:${repo.root}`,
      repo,
      ticked: narrowed && inView.has(repo.root),
      highlights,
    });
  }
  return rows;
}

/**
 * The pick once `root`'s box is ticked or unticked. Ticked while every
 * repository is shown, it is the only one; unticking the last picked one, or
 * ticking the last not picked, shows every repository again, which is no pick.
 */
export function pickToggled(
  repos: readonly BranchPanelRepoDto[],
  scope: readonly string[],
  root: string,
): string[] {
  const inView = scopeReposOf(repos, scope).map((r) => r.root);
  const picked = inView.length < repos.length ? inView : [];
  const next = picked.includes(root) ? picked.filter((r) => r !== root) : [...picked, root];
  return next.length >= repos.length ? [] : next;
}
