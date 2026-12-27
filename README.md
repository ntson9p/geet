# Geet for Git

**Git the way IntelliJ IDEA users know it, in VS Code.** Changelists and a real Commit window, a Git
log with a fast commit graph, a branches popup that is an action hub,
interactive rebase, a three-pane merge editor, shelve and Local History, for
one repository or many at once.

![Geet in VS Code: the Commit window sorts changes into changelists, the diff preview leaves a console.log out of the commit, one click commits to two repositories, and the new commits show at the top of the Log](docs/images/hero.gif)

Geet brings its own views, so it neither needs nor touches VS Code's
built-in Git extension: leave that one on or turn it off, Geet works the
same.

It works in **Cursor** and **Antigravity** too. Editors built on VS Code can
install it from [Open VSX](https://open-vsx.org/extension/ntson9p/geet).

> **New.** 0.2 is Geet's first stable release. Try it on your projects, and
> [tell us what breaks](https://github.com/ntson9p/geet/issues).

## Highlights

- **Changelists and partial commits.** Sort your changes into named
  changelists, tick the files, or single changes inside a file, that go into a
  commit, and commit to several repositories in one go.
- **The Log you know from IntelliJ.** Branches, commits, changed files and
  details side by side, over a commit graph that stays fast at 100,000
  commits, with filters by branch, user, date and path.
- **Branches.** One popup and one panel for all your repositories: incoming
  and outgoing commits, folders and favorites, and every branch's own menu.
- **Interactive rebase** in an editor: reorder, pick, reword, squash, fixup or
  drop.
- **A merge editor like IntelliJ's**: yours, the result and theirs in one tab,
  every change joined to its place in the result, and the result an editor.
- **Dialogs that show the command.** Push, Merge, Rebase, Reset, Cherry-Pick,
  Stash and the rest expose git's real options and show the exact command
  they will run.
- **Safety nets.** Shelve changes outside `.git`, and get a Local History
  snapshot before every operation that rewrites your files.

## A tour

### The Commit window

Changes are grouped by changelist, then by repository. Tick what goes into the
commit; with the diff preview on, tick or untick each change of a file. Here
the forgotten `console.log` stays out of the commit, and the local proxy
settings never go in at all.

![The Commit window: changelists across two repositories, a file with three of its four changes ticked, and the diff preview with the console.log change unticked](docs/images/commit.png)

### Shelve

Switch tasks without committing half-done work: shelve a changelist, and its
changes leave the worktree and wait on the Shelf. Shelves live outside
`.git`, so they survive deleting the repository. Unshelve all of a shelf or
only some of its files, and import or export them as patches.

![Geet’s Commit window in VS Code: a changelist shelved from its menu, its code gone from the file open beside it and waiting on the Shelf tab, then unshelved back where it was](docs/images/shelve.gif)

### The Log

IntelliJ's Git tool window, in VS Code's panel: Branches, Commits, Changed
Files and Commit Details. Type to filter the commits, or filter them by
branch, user, date and path. Right-click a commit for what you can do with it:
cherry-pick, revert, reset (Keep included), rebase interactively from it,
fixup or squash into it, push up to it, start a branch or a tag there.

![Geet’s Log in VS Code: the branches, the commit graph, a commit’s changed files and details; then the commits filtered as you type, and by author](docs/images/log.gif)

### Branches

The branches popup, a click away on the status bar, starts with the actions
(Update Project, Commit, Push, New Branch), then lists every repository's
branches with their incoming (↓) and outgoing (↑) commits, and the branches
your repositories have in common. Type to search them all at once. Each
branch's `›` menu has the rest: checkout, merge into the current branch,
rebase, compare, push, rename and delete. When your changes are in the way of
a checkout, Smart Checkout offers to stash, check out and unstash.

![Geet’s branches popup in VS Code, opened from the status bar: every repository and its branches, one search across them all, and the actions of one branch](docs/images/branches.gif)

Under the Branches panel in the side bar, **History** lists your branch's own
commits, newest first, each merge folded to one row, with a line where the
branch left `main`, an ↑ on what you have not pushed and Pull for what is
waiting upstream. Open a branch's card in the Branches panel to see its
history instead. `Ctrl+F` there finds commits by any words of their message,
by a regular expression, or by author: type `@` and pick.

### Interactive rebase

Tidy a branch before you push it: start from a commit in the Log, drag
commits into a new order, and pick, reword, squash, fixup or drop each one,
with a click or a key (P, R, S, F, D). Nothing runs until you press Start
Rebasing.

![An interactive rebase started from Geet’s Log in VS Code: each fix folded into the commit it fixes with one key, then the rebase runs and the Log shows the new history](docs/images/rebase.gif)

### Push

Push several repositories at once: every commit that will go, the files each
one changes, and the exact `git push` command for each repository.

![The Push dialog: commits of two repositories, the files and message of the selected commit, and the two git push commands it will run](docs/images/push.png)

### Three-pane merge

When a merge stops on conflicts, Geet lists the files and opens each one as
IntelliJ does: yours, the result and theirs side by side, every change joined
to its place in the result. Take a change with its arrow or leave it with its
cross, apply every change that does not conflict in one go, and type in the
result as in any editor.

![Geet’s merge editor in VS Code on a conflict: yours, the result and theirs side by side and connected; the simple changes taken in one click, a side picked for each conflict, then Apply](docs/images/merge.gif)

For your language's diagnostics and navigation in the result, **Reopen in
Separate Editors** carries the merge over to three of VS Code's own editors;
`geet.merge.editor` opens them every time.

### Blame

Annotate a file with who changed each line and when, shaded by age, with
uncommitted lines marked, and jump from any line to its commit in the Log.

![Blame beside the code: three authors, the age of each line, and an uncommitted line](docs/images/blame.png)

### And more

- **Stash.** Stash and unstash with git's own options, beside the Shelf.
- **Local History.** A snapshot before every reset, rebase, checkout over your
  changes, stash, shelve or rollback, restored byte for byte.
- **Worktrees.** List, add, open, lock, unlock, remove and prune them.
- **Generate Commit Message** with the language model you choose in VS Code,
  such as GitHub Copilot's.
- **Console.** Every git command Geet runs, with secrets redacted.
- **VCS Operations Popup** (`` Alt+` ``): every action that applies right now.
- **An IntelliJ keymap**, if you want one: `geet.keymap.intellij`.

## Getting started

1. Install Geet and open a folder with a git repository, or a folder of
   several.
2. Open **Geet** in the activity bar for the Commit window, the Repositories
   and Branches panels, and History (click its title to open it); the Log is
   in the panel (**Geet: Focus on Log View**).
3. To practise first, run **Geet: Getting Started Walkthrough**: it can make
   a throwaway [playground repository](docs/faq.md) with a commit, a conflict
   and a log to try things on.

Coming from VS Code's built-in Git? Read
[docs/migration-from-builtin.md](docs/migration-from-builtin.md). Every key:
[docs/keyboard.md](docs/keyboard.md). Every setting:
[docs/settings.md](docs/settings.md), or **Geet: Open Settings** in VS Code. Questions:
[docs/faq.md](docs/faq.md).

## How close is it to IntelliJ IDEA?

Geet is measured line by line against IntelliJ IDEA Ultimate's Git
features ([FEATURES.md](FEATURES.md)), where each item has to work the same and
sit in the same kind of place: a tool window, a popup, a dialog. Of the 230
items, **118 are at parity, 33 partly there and 79 not yet**. The audit is
[docs/parity-audit.md](docs/parity-audit.md), the inventory
[docs/intellij-gap-analysis.md](docs/intellij-gap-analysis.md), and the
differences kept on purpose are in [docs/deviations.md](docs/deviations.md).
GitHub and GitLab pull-request review was left out on purpose
([why](docs/plan/PHASE-08-provider-integrations.md)); pushing to and pulling
from any remote, self-hosted ones included, works as usual.

## Requirements and privacy

- git 2.36 or newer is recommended. Older versions work; the few features that
  need a newer git turn themselves off.
- VS Code 1.96 or newer, or an editor built on it.
- No accounts, no tokens, no telemetry: Geet itself sends nothing anywhere.
  Git talks to your remotes when you fetch, pull or push, and **Generate Commit
  Message**, if you use it, sends the changes it describes to the language
  model you choose in VS Code.
- Geet runs only in folders you trust (it stays off in Restricted Mode), as
  VS Code's own Git extension does: git can run programs a repository's own
  configuration names.

## Development

Node.js 22 or later (CI runs 24).

```sh
npm install
npm run watch             # esbuild watch → dist/extension.js  (F5 to debug)
npm run check             # typecheck + lint + unit tests
npm run test:integration  # @vscode/test-electron against fixture repos
npm run test:perf         # §13 performance budgets (run in isolation)
npm run package           # vsce package: a pre-release for an odd minor version
npm run screenshots       # this README's images, taken again in a real VS Code
```

Build blueprint: [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) and
[docs/plan/](docs/plan/). Benchmarks: [docs/perf.md](docs/perf.md). Releasing:
[docs/releasing.md](docs/releasing.md). Screenshots:
[docs/screenshots.md](docs/screenshots.md).

---

Geet is an independent project, not affiliated with or endorsed by JetBrains.
[IntelliJ IDEA](https://www.jetbrains.com/idea/) is a trademark of
[JetBrains s.r.o.](https://www.jetbrains.com/) Geet is also not affiliated with or endorsed by the Git
project; Git is a trademark of Software Freedom Conservancy.
