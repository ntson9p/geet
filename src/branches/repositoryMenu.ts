/**
 * A repository's right-click menu: in the Repositories panel (its row's menu
 * and `⋯`), the Branches panel's detached-HEAD row, the Commit window's
 * repository rows (POST-P14cb, which add their own entries before these) and
 * the Repositories (Tree) view, so a repository has one menu wherever its name
 * is. Each entry runs its command with the repository's root, which every one
 * of them reads as "this repository only" — `geet.fetch` included, which with
 * no argument fetches every root.
 *
 * The Repositories (Tree) view's menu lives in `package.json`
 * (`view/item/context`); a unit test holds this list to it, entry for entry, so
 * the two cannot drift.
 *
 * POST-P14eh (the owner's choice): only what is done to one repository often.
 * Update Without Fetching, Checkout Tag or Revision, Stash, Unstash and Manage
 * Remotes left it. With the repository picked (a click on its row), the
 * Repositories panel's `⋯` has the first, and the Branches panel's `⋯` the rest.
 * Show Only This Repository left the Repositories panel's menu too: a click on
 * the row does it. Pure and vscode-free.
 */
import { REPOSITORY_BRANCHES_COMMAND, REPOSITORY_LOG_TAB_COMMAND } from '../shared/protocol';
import type { BranchesActionDto } from '../shared/protocol';

export interface RepositoryMenuEntry {
  readonly command: string;
  /** The command's title, as the Repositories (Tree) view shows it. */
  readonly label: string;
  /** Entries of one group sit together; a rule separates the groups. */
  readonly group: 'view' | 'update' | 'work';
}

export const REPOSITORY_MENU: readonly RepositoryMenuEntry[] = [
  // POST-P14eh: the repository's branches, in the Branches panel brought into view.
  { command: REPOSITORY_BRANCHES_COMMAND, label: 'Show Branches', group: 'view' },
  // The repository's history at HEAD, in a Log tab of its own.
  { command: REPOSITORY_LOG_TAB_COMMAND, label: 'Show in New Log Tab', group: 'view' },
  // POST-P14bx: this repository's update, named so. It was Update Project…,
  // which elsewhere updates every repository, and here updated this one alone.
  { command: 'geet.update.repository', label: 'Update Repository…', group: 'update' },
  // POST-P14dj: one repository's Push goes straight away, so `Push`; with
  // `geet.push.dialog` `always` it is `Push…` (`repositoryMenuFor`), as the
  // Repositories (Tree) view's menu switches on that setting.
  { command: 'geet.push.now', label: 'Push', group: 'update' },
  { command: 'geet.fetch', label: 'Fetch', group: 'update' },
  { command: 'geet.commit', label: 'Commit', group: 'work' },
  { command: 'geet.branch.new', label: 'New Branch…', group: 'work' },
];

/**
 * In the Repositories (Tree) view's menu but not in this one: `Checkout
 * Branch…` opens the branch list for the repository, which the Repositories
 * panel's Show Branches shows, and in the Branches panel is the very thing
 * right-clicked in.
 */
export const LEFT_OUT_OF_BRANCHES_VIEW: readonly string[] = ['geet.branches.open'];

/**
 * POST-P14eh: left out of the Branches panel's own repository menu (a detached
 * HEAD's row): Show Branches would show the panel it is in.
 */
export const LEFT_OUT_OF_BRANCHES_PANEL: readonly string[] = [REPOSITORY_BRANCHES_COMMAND];

/**
 * POST-P14bx: with one repository, the repository is the project, so its menu
 * updates under the project's name, as `Ctrl+T` and the panel's own buttons do
 * there. Only the Branches panel ever shows it so: the Repositories panel and
 * the Repositories (Tree) view are there only with several repositories.
 */
const AS_PROJECT: Readonly<Record<string, RepositoryMenuEntry>> = {
  'geet.update.repository': { command: 'geet.update.dialog', label: 'Update Project…', group: 'update' },
};

/** POST-P14dj: Push as it reads while a push of one repository opens the dialog (`geet.push.dialog` `always`). */
const PUSH_WITH_DIALOG: RepositoryMenuEntry = { command: 'geet.push.dialog', label: 'Push…', group: 'update' };

/**
 * A repository's menu in a workspace of `repoCount` repositories:
 * `REPOSITORY_MENU`, or with one, `AS_PROJECT`'s. `pushOpensDialog`: a push of
 * one repository opens the Push dialog, so its entry is `Push…` (POST-P14dj).
 */
export function repositoryMenuFor(
  repoCount: number,
  pushOpensDialog = false,
): readonly RepositoryMenuEntry[] {
  if (repoCount > 1 && !pushOpensDialog) return REPOSITORY_MENU;
  return REPOSITORY_MENU.map((entry) =>
    pushOpensDialog && entry.command === 'geet.push.now'
      ? PUSH_WITH_DIALOG
      : repoCount > 1
        ? entry
        : (AS_PROJECT[entry.command] ?? entry),
  );
}

/** The menu as the view draws it: ids are the commands, a rule before each new group. */
export function repositoryMenuDto(): BranchesActionDto[] {
  let lastGroup: string | undefined;
  return REPOSITORY_MENU.map((entry) => {
    const separator = lastGroup !== undefined && entry.group !== lastGroup;
    lastGroup = entry.group;
    return { id: entry.command, label: entry.label, ...(separator ? { separator: true } : {}) };
  });
}

export function repositoryMenuEntry(command: unknown): RepositoryMenuEntry | undefined {
  return typeof command === 'string' ? REPOSITORY_MENU.find((e) => e.command === command) : undefined;
}
