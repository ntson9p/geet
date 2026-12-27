# Accepted deviations from IntelliJ

Geet's goal is IntelliJ IDEA's Git UI/UX inside VS Code. Some divergences are deliberate:
either the VS Code API cannot express the IntelliJ artifact, or the IntelliJ artifact depends on
an IDE platform feature that has no analogue here.

This file is the **single register** of those divergences. It exists because
`docs/parity-audit.md` previously recorded ✅ against a spec that undercounted IntelliJ's real
surface, which made genuine gaps invisible. Rules:

- Anything not listed here is a **gap to close**, not a deviation — see
  `docs/intellij-gap-analysis.md`.
- Each entry states the API reason. "It was more work" is not a reason.
- `Revisitable` says what would have to change for the deviation to go away.

| # | Deviation | Revisitable |
|---|---|---|
| [D1](#d1--differences-viewer) | Diffs use VS Code's diff editor, not IntelliJ's Differences Viewer | **Narrowed — Route A shipped (P14-T7); the renderer stays deviated** |
| [D2](#d2--dialogs-are-not-os-modal) | Dialogs are editor-area webview panels | No (API) |
| [D3](#d3--no-anchored-popups) | Popups are not anchored to their trigger widget | No (API) |
| [D4](#d4--vcs-widget-location) | Branch widget lives in the status bar, not a top toolbar | No (API) |
| [D5](#d5--branches-popup-drill-in) | Branches popup: a branch's actions take the list's place rather than floating beside it | Only via webview popup (rejected) |
| [D6](#d6--file-status-colors) | File status colors are approximated from theme colors | Partially |
| [D7](#d7--ide-platform-features-omitted) | IDE-platform commit checks and post-commit upload omitted | No (no analogue) |
| [D8](#d8--show-repository-at-revision) | `Show Repository at Revision` opens a tree view, not a project frame | No (API) |
| [D9](#d9--no-update-info-tab) | No `Update Info` tool-window tab | Yes (low value) |
| [D10](#d10--console-tab-is-read-only) | Console tab cannot re-run commands | Deliberate |
| [D11](#d11--no-provider-integrations) | No GitHub/GitLab integration, no accounts, no remote actions | No (project constraint) |
| [D12](#d12--local-history-is-bespoke) | Local History is a bespoke store, not the Timeline API | Yes, if the API stabilizes |
| [D13](#d13--inclusion-is-line-granular) | Per-change inclusion is line-range granular | Yes (small) |
| [D14](#d14--tri-editor-merge-layout) | The three-editor merge cannot draw IntelliJ's connections between its panes: nothing of an extension's reaches the gap between two editors. `geet.merge.editor` chooses it or the connected panes (D52) | Platform |
| [D15](#d15--push-tags-current-branch-means---follow-tags) | `Push tags: Current Branch` maps to `--follow-tags` | No (no git equivalent) |
| [D16](#d16--worktree-lockprunable-flags-are-derived-on-git--236) | Worktree lock/prunable derived from disk on git &lt; 2.36 | Yes (drop when git 2.36 is the floor) |
| [D17](#d17--apply-non-conflicting-changes-acts-on-conflict-blocks-not-the-whole-diff) | `Apply non-conflicting changes` acts on conflict blocks; git pre-applies the rest | Only by dropping git's own re-merge |
| [D18](#d18--change-bars-sit-at-the-content-edge) | Change bars sit at the content edge, ~21px right of VS Code's own lane; not drawn by default (D22) | No (no public API targets that lane) |
| [D19](#d19--the-change-popup-is-keyboard-invoked-hover-is-opt-in) | The change popup opens from a key (hover is opt-in), not by clicking the bar | No (decorations expose no click handler) |
| [D20](#d20--walking-a-list-of-changes-differs-from-intellij-in-small-ways) | Walking a list of changes differs from IntelliJ in small ways | Partly (image diffs); the rest are VS Code's limits |
| [D21](#d21--change-bar-anchoring-can-differ-by-one-line) | Change-bar anchoring can differ from VS Code's by one line | No (inherent to owning the diff) |
| [D22](#d22--explorer-decorations-are-a-setting-not-a-negotiation) | Explorer decorations and change bars are plain settings, not conditioned on the built-in extension, and off by default; Geet's own tree rows carry Geet's own addresses | Deliberate |
| [D23](#d23--changelists-are-stored-per-repository-presented-per-project) | Changelists are stored per repository and merged into one row for display; user lists merge by name | Yes (costly, low value) |
| [D24](#d24--the-log-graph-renders-one-repository-at-a-time) | The log graph renders one repository at a time, so `Paths ▾ · Roots` is a single-select | Yes (a phase of work) |
| [D25](#d25--the-annotation-age-ramp-is-quantised-to-five-steps) | The blame age gradient has five steps instead of a continuous ramp | No (API) |
| [D26](#d26--four-opt-in-sidebar-panes-intellij-has-no-equivalent-of) | Branches, Worktrees, Local History and Stashes are opt-in sidebar panes | Yes (`geet.sidebar.extraViews`) |
| [D27](#d27--all-roots-branch-operations-are-the-ones-that-need-no-per-root-input) | Only branch operations needing no per-root input are offered across all roots | Yes (costly, low value) |
| [D28](#d28--the-status-bar-widget-is-an-action-not-a-readout) | The status-bar widget is a button that opens the popup, not a second branch readout | Yes (`geet.statusBar`) |
| [D29](#d29--a-repositories-section-and-a-branches-view-in-the-sidebar) | A Repositories section, and a Branches view that follows it, in the sidebar | Yes (mechanical) |
| [D30](#d30--update-project-asks-with-a-message-box-not-a-dialog) | Update Project asks Merge or Rebase with a native message box, and only where they differ (a branch with commits of its own); `Don't show again` moves to the result | No (no modal surface can hold a radio button) |
| [D31](#d31--updates-set-local-changes-aside-with-gits-autostash-not-the-shelf) | Updates set local changes aside with git's `--autostash`, not the shelf — and not at all over staged content | Yes (a shelf-based saver) |
| [D32](#d32--push-rejected-asks-with-a-message-box-its-checkboxes-move-out-of-it) | A rejected push asks Merge or Rebase with a native message box; `Remember…` moves to the result, *Update all repositories* to a setting | No (API) |
| [D33](#d33--console-and-worktrees-cannot-be-closed) | In the Git tool window only the extra Log tabs close; Console and Worktrees always stay | Deliberate (owner's decision) |
| [D34](#d34--the-sidebars-repositories-and-branches-panels-are-geets-own-design) | The sidebar's Repositories and Branches panels are Geet's own design: status first, one list for every repository under Local / Remote / Tags tabs, each in an order of its own, a card per branch, an `@` in the filter to pick repositories, a filter of the repositories by name | Deliberate (owner's request) |
| [D35](#d35--a-new-branch-tracks-nothing-by-default-and-stop-tracking-is-a-menu-row) | A new branch tracks a remote branch only when it takes its name, and Stop Tracking is a menu row rather than a checkbox in Rename | Deliberate (owner's report) |
| [D36](#d36--comparing-branches-one-table-the-working-tree-on-the-right) | Comparing branches is one table rather than two logs, and the working tree is on the right | Partly deliberate; Swap and Get from Branch not done |
| [D37](#d37--the-commit-window-can-put-repositories-first) | The Commit window can put repositories first, their changelists beneath; its Group By offers that instead of IntelliJ's Directory and Repository toggles | Deliberate (owner's request) |
| [D38](#d38--every-commit-check-starts-unticked) | Every commit check starts unticked, and so does running the advanced ones after the commit; IntelliJ ticks Analyze code, Check TODO and that | Deliberate (owner's request) |
| [D39](#d39--the-filter-dropdowns-are-compact) | The log's filter dropdowns are small chips naming their value by IntelliJ's rules, a date in the Date column's format; `full` writes every value out | Deliberate (owner's request); `geet.log.filterChips` |
| [D40](#d40--the-date-column-writes-yyyymmdd-hhmm) | The log's Date column writes `YYYY/MM/DD HH:mm`, not the locale's short date and time | Deliberate (owner's request); `geet.log.dateFormat` |
| [D41](#d41--the-commit-windows-rows-open-the-file-manager) | The Commit window's file and folder rows open the system's file manager, under VS Code's names and key | Deliberate (owner's request) |
| [D42](#d42--ctrlenter-commits-from-the-message-box-only) | Ctrl+Enter commits from the Commit window's message box only, as VS Code's Source Control box takes it; IntelliJ takes it anywhere in its Commit window | Deliberate (owner's request) |
| [D43](#d43--the-commit-window-is-compact) | The Commit window's toolbar shares the tabs' row and folds into `⋯`; one full-width Commit button holds Commit and Push… in its ▾ | Deliberate (owner's request) |
| [D44](#d44--the-commit-window-lists-changes-without-changelists-by-default) | By default the Commit window lists every change under its repository, as VS Code's Source Control view does: no changelist rows, a status letter on each file, untracked files among the others in italics | Deliberate (owner's request); View Options › Group By |
| [D45](#d45--the-repositories-panels-pick-narrows-the-commit-window) | The repositories picked in the Repositories panel narrow the Commit window, which says so in a bar over its list, and commits only what it shows | Deliberate (owner's request) |
| [D46](#d46--the-commit-windows-counter-ticks-every-change-and-its-blank-space-has-a-menu) | The Commit window's counter is a box that ticks every change, and the list's blank space has a menu of its own | Deliberate (owner's request) |
| [D47](#d47--date-format-is-in-the-logs-eye-menu) | The log's date format is chosen in its eye menu, not in a settings page; off Windows the "system" format is VS Code's display language's | Deliberate (owner's request); the second, a platform limit |
| [D48](#d48--generate-commit-message-uses-a-model-vs-code-has) | Generate Commit Message is written by a language model VS Code has, chosen in Geet; its button is in the message box's corner and its prompt in a setting | Platform (an extension brings no model); the rest deliberate |
| [D49](#d49--every-push-can-go-without-the-push-dialog) | A push of one repository goes straight away by default, without the Push dialog; the project's Push and a push of several open it. `geet.push.dialog`: *Always*, or *Never* (`Don't show this dialog again`). The dialog still opens, saying why, when a push needs it, a rewrite of pushed commits among them | Deliberate (owner's request) |
| [D50](#d50--the-push-dialog-lists-only-what-has-something-to-push) | The Push dialog lists only the repositories with something to push, and those named; *Show all repositories* lists the rest. The project's Push checks every repository with something to push | Deliberate (owner's request) |
| [D51](#d51--nothing-starts-ticked-in-the-commit-window) | Nothing starts ticked in the Commit window, tracked changes neither; `geet.commit.autoTick` offers IntelliJ's rule (tracked files only) and all changes | Deliberate (owner's request) |
| [D52](#d52--the-connected-merge-editors-panes-are-editors-in-a-page) | The connected merge editor is one webview: its panes are editors in a page. Completions and hovers are carried into the Result from VS Code's language extensions; diagnostics, navigation, semantic colouring and the user's keybindings are not | Platform; Reopen in Separate Editors; `geet.merge.editor: separate` |
| [D53](#d53--the-logs-changed-files-menu-has-vs-codes-file-items) | The log's Changed Files menu has VS Code's Reveal and Copy Path items beside IntelliJ's; Get is *Get from Revision…*, Edit Source is *Open File*; it acts on the working tree only, and IntelliJ's Drop and Extract Selected Changes are not there yet | Deliberate (owner's request) |
| [D54](#d54--a-click-on-a-panels-bar-while-a-menu-is-open-folds-it-for-a-moment) | A click on a side-bar panel's bar while one of Geet's menus is open closes the menu and folds the panel, which Geet then opens again: it flickers for a frame or two (about 0.05 s). The last panel still open stays folded | Platform |
| [D55](#d55--a-submenu-without-room-beside-its-menu-opens-in-its-place) | A submenu without room beside its menu, as in a side bar a menu fills, opens in the menu's place, under a row that leads back, on a click, `→` or `Enter`; the pointer resting on its row only highlights it | Platform |
| [D56](#d56--a-history-panel-in-the-side-bar) | A History panel under Branches lists one branch's first parents with a divider where its own commits end; IntelliJ has the Log filtered to a branch, no such panel | Deliberate |

---

## D1 · Differences Viewer

**The headline deviation.** Every diff in Geet — from the commit window, the log's Changed
Files pane, branch compare, stash/shelf preview, Local History — opens VS Code's native diff
editor (`vscode.diff`). IntelliJ's Differences Viewer is a purpose-built component with its own
toolbar, and none of it is reachable through the VS Code API.

### What IntelliJ has that the native diff editor does not

| IntelliJ control | VS Code equivalent |
|---|---|
| `Side-by-side viewer ▾` — Side-by-side · Unified · Two-side with line-by-line | `diffEditor.renderSideBySide` (boolean only; no line-by-line mode) |
| `Do not ignore ▾` — Do not ignore · Trim whitespaces · Ignore whitespaces · Ignore whitespaces and empty lines · Ignore imports and formatting | `diffEditor.ignoreTrimWhitespace` (boolean only) |
| `Highlight words ▾` — Highlight words · lines · split changes · do not highlight | none |
| `≫` / `≪` per-change apply arrows in the gutter between panes | none in the diff editor (merge editor only, not extensible) |
| Per-change **include checkbox** + `N differences, M included` | none |
| Collapse unchanged fragments (with configurable context) | `diffEditor.hideUnchangedRegions.*` (close) |
| Align changes | none |
| Compare with Clipboard · Switch to three-side | none |
| Annotate (blame) inside the diff | Geet's blame decorations do not apply to diff editors |
| Per-side revision header with lock icon and EOL indicator | diff editor title only |
| Sync-scroll toggle | always on, not toggleable |

The blocking items are the three dropdowns, the per-change arrows and the per-change
checkboxes. VS Code exposes no API to add controls *inside* a diff editor: `editor/title` can
add title-bar buttons and `scm/change/title` can add per-change actions in quick-diff, but
neither can render a dropdown in the diff toolbar or a checkbox on a change.

### What Geet does instead

- All diffs open the native diff editor.
- P11 adds `InlineDiff` — a **scoped** read-only side-by-side renderer used only inside the
  commit window and dialogs, where the per-change include checkbox and the
  `N differences, M included` counter are functionally required (they *are* IntelliJ's commit
  gesture). It is not a general diff viewer and deliberately has no toolbar.

### If you want to build the real thing later

Three routes, cheapest first. They are additive — A is worth doing regardless.

**Route A — dress the native editor (small, ~1 task).**
Add an `editor/title` menu group on Geet diff editors that flips the settings VS Code does
expose: side-by-side/inline, ignore-trim-whitespace, hide-unchanged-regions, plus
`Go to Next/Previous Difference` and `Compare with Clipboard` (open a diff against a temp
document). Buys roughly the top third of the table with no new rendering, no bundle cost, and
no loss of editor features. **Recommended regardless of whether B or C ever happens.**

**Route B — full webview diff viewer (large, a phase of its own).**
Own the rendering: virtualized two-column renderer over `core/patch`'s `LineChange[]`, its own
toolbar, per-change arrows and checkboxes, alignment and collapsing. Costs, all real:

- **Syntax highlighting.** VS Code's TextMate grammars are not accessible from a webview. You
  either ship a highlighter (Shiki with a trimmed grammar/theme set is the realistic choice) or
  render unhighlighted. Shiki collides with the P10-T5 bundle budget — that budget would have to
  be renegotiated, and lazily loading it per-language is the only way to keep it sane.
- **Editor features lost:** find/replace, multi-cursor, folding, go-to-definition, hover, the
  user's editor keybindings, and IME in any editable pane. Read-only diffs feel this less, but
  "diff then edit the result" flows break.
- **Large files.** The native editor is heavily optimized; a webview renderer needs its own
  virtualization plus a size cutoff that falls back to the native editor.
- **Accessibility.** VS Code's Accessible Diff Viewer is a real feature; it would have to be
  reimplemented to keep the P10-T2 commitments.

Do not use Monaco-in-webview: master §6 already rejected it for the merge view (loses LSP), and
it would double the bundle.

**Route C — hybrid (medium).**
Keep the native editor for text; add a companion webview strip (or a `WebviewView` beside it)
carrying the dropdowns, the change list with include checkboxes, and navigation — driving the
native editor through decorations, revealed ranges and CodeLenses. Gets most of the toolbar and
the inclusion model while keeping every editor feature. Awkward in one respect: the controls are
not physically inside the diff's toolbar, so it looks adjacent rather than integrated.

**Recommendation for a future phase:** do **A** first as part of any Tier 2 work, then decide
between C and B based on whether the per-change arrows matter more than editor fidelity.

### Status: Route A shipped in P14-T7 — this deviation is narrowed, not closed

Geet now contributes its own controls to its own diffs (`when: isInDiffEditor &&
geet.diff.active`): previous/next file, side-by-side/inline, ignore-whitespace and
collapse-unchanged. It also has something IntelliJ has and the native editor structurally
cannot: **cross-file change navigation**. VS Code wraps to the top of the same file at the last
change because a diff editor knows two documents and nothing about a sequence; Geet opens
the diffs, so it knows the sequence and reproduces IntelliJ's two-stage gesture on VS Code's own
↑ ↓ buttons and `Alt+F5` — the first press shows IntelliJ's tooltip and names the next file, the
second press crosses, and the end of the last file stops rather than wrapping (D20).

**What is still deviated:** the renderer itself. Side-by-side/unified/two-side-with-line-by-line
as three modes rather than a boolean, the five-way ignore-whitespace list, highlight
granularity (words/lines/split), the `≫`/`≪` per-change apply arrows between panes, per-change
include checkboxes outside the commit window, and "align changes" all remain out of reach
without Route B.

**Route B is gated, not rejected.** It costs a phase of its own and trades away syntax
highlighting (TextMate grammars are unreachable from a webview), find/replace, multi-cursor,
folding, go-to-definition, hover, the user's editor keybindings, IME in editable panes,
large-file performance, and the Accessible Diff Viewer that P10-T2 commits to. Revisit it
behind a spike measuring bundle cost and large-file performance, as above — not as a
refactor.

---

## D2 · Dialogs are not OS-modal

**IntelliJ:** modal dialogs that block interaction with the rest of the IDE.
**Geet:** `dialogHost` (P11-T1) opens a `WebviewPanel` in the editor area, styled as a
dialog, with `aria-modal="true"`, a focus trap, `Esc` to cancel and `Enter` for the default
action. The rest of the window stays interactive.
**Why:** VS Code has no modal webview. `showQuickPick`/`showInputBox` are the only modal
surfaces, and they cannot render a two-pane dialog with an option list.
**Revisitable:** no, absent a new API.

## D3 · No anchored popups

**IntelliJ:** popups anchor to the widget that opened them (branches popup under the branch
widget, gear popup at the gear icon).
**Geet:** QuickPicks appear centered at the top; the commit gear popup renders inside the
commit webview.
**Why:** no API to position a QuickPick or a webview relative to a UI element.
**Revisitable:** no.

**Related (P11):** context menus *inside webviews* with per-row interpolated labels
(`Merge 'feature/f1' into 'master'`) render via the UI kit's own `Menu` component —
`data-vscode-context` can only raise statically-contributed `webview/context` items. Where the
labels are static (the Shelf tab's rows), the native `webview/context` route is used, and
native menus stay in use for all tree views.

## D4 · VCS widget location

**IntelliJ (New UI):** `<project> ▾  ⑂ <branch> ▾` in the **top-left main toolbar**, with
incoming (blue) / outgoing (green) indicators.
**Geet:** status-bar item at the bottom with ahead/behind counts; same information, same
click target behaviour.
**Why:** VS Code extensions cannot contribute to the title bar or a top toolbar.
**Revisitable:** no.

## D5 · Branches popup drill-in

**IntelliJ:** folder nodes expand and collapse in place inside the popup; `Enter`, a click or
`→` on a branch floats its actions in a submenu beside the list, and `←` closes it.
**Geet:** folders open in place too, drawn in one list with indentation and `˅`/`›`
(new-way-2; before it, a folder opened a scoped popup with a `‹ Back` row). A branch's actions
take the list's place (POST-P14du), `Checkout` first and under the cursor, with **Back to
Branches** and the title bar's `←` bringing the list back as it was left; until POST-P14du
they opened from a `›` the mouse alone could reach, and a click on a branch did nothing.
**Why:** a `QuickPick` cannot float a second list beside itself, nor hear `→`/`←`. A webview
popup was rejected in master §6 (loses native search and keyboard parity) and the reference
screenshot supports that call — the field literally reads "Search for branches and actions",
which is what QuickPick is for.
**Revisitable:** only by accepting the webview trade-off.

## D6 · File status colors

**IntelliJ:** 15 named file statuses, each with a per-theme color, editable on a settings page;
directories with modified descendants are highlighted.
**Geet:** the statuses that map onto VS Code's decoration and theme color model, with a
`geet.colors.*` override block and directory highlighting derived from the change tree
(P11-T8). `FileDecorationProvider` is file-level and badge-shaped, so statuses that IntelliJ
distinguishes by color alone may collapse together in the explorer.
**Revisitable:** partially — inside Geet's own webview trees the full palette is achievable;
the file explorer stays limited by the decoration API.

## D7 · IDE-platform features omitted

Commit-options rows with no VS Code analogue are **not implemented and not rendered**
(P11-T5 gear popup): `Update copyright`, `Check malicious dependencies`, `Run Configuration`,
and the entire `After Commit` / `Upload files to <server>` section (IntelliJ's deployment
integration). `Rearrange code` is also omitted: VS Code has no cross-language member-rearrange
code-action kind (`source.organizeImports` is already the Optimize imports row, and
`source.sortMembers` exists only for individual languages with no capability probe that does
not execute every provider), so the row is hidden rather than shown-inert per the plan.
IntelliJ's Cleanup "Choose profile" maps to **which code-action kind the Cleanup check
applies** (`geet.commit.checks.cleanupKind`, default `source.fixAll`, e.g.
`source.fixAll.eslint`) — inspection profiles themselves have no analogue.
The plan's contributions list also names a `geet.commit.author` *setting*; the author
override is per-repo `workspaceState` instead (plan step 2), because a workspace-level setting
cannot differ per repository in a multi-root workspace.
**Why:** these are IntelliJ platform features (copyright profiles, run configurations,
deployment targets, package-checker), not Git features.
**Revisitable:** no, unless the equivalent VS Code ecosystem feature is in scope.

## D8 · Show Repository at Revision

**IntelliJ:** opens a full project frame at that revision.
**Geet:** a read-only tree view backed by a `geet-tree:` `FileSystemProvider` over
`git ls-tree` + `git cat-file` (P12-T7).
**Why:** VS Code has no second project frame; faking one by mutating workspace folders is worse
than a scoped read-only tree.

## D9 · No `Update Info` tab

**IntelliJ:** a tool-window tab summarizing the last Update Project.
**Geet:** a result notification with commits pulled / files changed and a "Show in Log"
action that opens the log filtered to the fetched range (P13-T2).
**Revisitable:** yes, but it duplicates the log for little gain.

## D10 · Console tab is read-only

The Console tab (P12-T8) shows argv, exit code, duration and output for every executed git
command, with secrets redacted. It deliberately offers **no re-run**: re-executing an arbitrary
logged mutation from a log pane is a footgun. **Deliberate, not an API limit.**

## D11 · No provider integrations

No GitHub/GitLab integration, no account sign-in, no pull-request UI, no remote-side actions.
This is a standing project constraint, not an API limitation: Phase 8 was skipped by owner
decision. `Clone` accepts a URL and does not enumerate remote repositories.

## D12 · Local History is bespoke

**Geet:** its own snapshot store plus git-operation and reflog recovery, complementing the
native Timeline rather than implementing it.
**Why:** `TimelineProvider` is a proposed API and cannot ship in a published extension.
**Revisitable:** yes, if it stabilizes — the store would stay, the surface would gain a Timeline
contribution.

## D13 · Inclusion is line-granular

Per-change include checkboxes operate on `LineChange[]` ranges. IntelliJ can include a
word-level change inside a line.
**Revisitable:** yes, and small — it needs a word-level differ feeding `buildPatch`. Deferred
because line-range granularity covers essentially every real commit-shaping case.

## D14 · Tri-editor merge layout

Geet has two merge editors, chosen by `geet.merge.editor`.

**Separate editors** (`separate`, the only one until POST-P14dm): three **real** VS Code
editors side by side (left read-only, center writable, right read-only). The center pane
keeps what language extensions give an editor: autocomplete, diagnostics, formatting. What
it cannot have is IntelliJ's picture of a merge, each change joined across the gaps to its
place in the result, and that is a limit of the platform, measured in VS Code 1.146:

- **Nothing can be drawn between two editors.** Between the text of one editor and the
  text of the next lie 68px that are VS Code's own (the next editor's line numbers and
  margin, the sash). Decorations stop at an editor's edge.
- **A column of its own for the drawing cannot be narrow.** The connections could be drawn
  by a webview in an editor group between each pair of editors, but an editor group is
  never narrower than **220px** (dragged as far as it goes), and has its own tab row.
- **An extension learns of scrolling by whole lines, and afterwards.** The API has
  `TextEditor.visibleRanges` and its change event: line ranges, no pixel offset, after the
  frame that scrolled. A connection that follows the text needs both editors' offsets to
  the pixel in the same frame.

**Connected panes** (`connected`, the default since POST-P14dm): one webview with three
panes of its own and the connections between them, which is how the picture can be had at
all. What it gives up is recorded in D52. Its **Reopen in Separate Editors** (POST-P14dn)
carries one merge in progress over to the separate editors (D52).

P13-T8 closed the three-editor toolbar's gaps (Left/All/Right apply-non-conflicting, live
conflict counter, per-side Show Details).
**Revisitable:** only if VS Code lets an extension draw across editor groups, or gives a
webview the editor's language features.

## D15 · `Push tags: Current Branch` means `--follow-tags`

IntelliJ's push dialog offers `All` / `Current Branch` for tags. Git has no "tags on this
branch" flag; the closest true equivalent is `--follow-tags`, which pushes annotated tags
reachable from the commits being pushed. **Geet uses `--follow-tags` for `Current Branch`
and `--tags` for `All`** (P13-T1), and the dialog's "will run" line always shows which one is
about to run, so the mapping is visible rather than implied.
**Revisitable:** only by enumerating `git tag --merged <branch>` and pushing an explicit refspec
list, which would push lightweight tags IntelliJ also skips. Not worth the divergence.

## D16 · Worktree lock/prunable flags are derived on git < 2.36

`git worktree list --porcelain` only began reporting `locked` and `prunable` in
**git 2.36**. On older builds the porcelain is silent about both, so the Worktrees view
would never show a lock badge and prune's stale records would be invisible.
**Geet derives them from git's own on-disk layout instead** (P13-T6): a linked worktree's
`.git` is a pointer file to its admin directory, a lock is a `locked` file there whose contents
are the reason, and a missing worktree directory is prunable by definition. The derivation only
ever *adds* information — a git that already reports the flags keeps them, and the two agree.
**Revisitable:** it can be deleted once the minimum supported git is 2.36 or newer.

## D17 · `Apply non-conflicting changes` acts on conflict blocks, not the whole diff

IntelliJ's merge viewer models **every** difference between the base and either side as a
"change", so `Apply non-conflicting changes: Left / All / Right` has plenty to apply. Geet's
merge model comes from `git merge-file -p --diff3` over the index stages, and **git applies every
non-overlapping change itself before the tri-editor ever opens** — verified empirically: a change
one side makes with no counterpart on the other never appears inside a conflict block.

So in Geet these three actions operate on what remains *inside* the conflict blocks
(P13-T8): `All` runs the magic-wand cascade — including the two-sided rules (disjoint interleave,
whitespace-only divergence) — while `Left` and `Right` take only a block a single side owns, and
otherwise report `No non-conflicting changes to apply` with the live counter rather than quietly
taking a side. The toolbar shape matches the reference and the semantics stay honest; the
"take my side everywhere" verbs are the separate `Accept Yours` / `Accept Theirs` actions.
**Since POST-P14dm this is the three-editor merge alone.** The connected merge editor does
compute the full three-way difference itself (D52), so there every change one side made is a
change to apply, and Left, All and Right are IntelliJ's.
**Revisitable:** for the three editors, only by abandoning git's own re-merge there too.

## D18 · Change bars sit at the content edge

**IntelliJ:** a narrow change-marker strip between the line numbers and the text.
**VS Code:** its own quick-diff bars render in an internal "line decorations" lane, in the same
place.
**Geet:** an `isWholeLine` decoration with a 3px left border, which lands at the left edge of
the *content* area.

**Why:** no public decoration API targets that lane. Measured on VS Code 1.134 at
`window.zoomLevel: 2`, VS Code's bar sits at x=431–434 and the border technique at x=462–465 —
about 21px right at 100% zoom, at the identical 4px width. The alternative, `gutterIconPath`,
renders in the **glyph margin**: 54px the *other* way, only 2px wide, and sharing a lane with
breakpoints. The border was chosen on width fidelity and to keep breakpoints uncontested.
Since POST-P14cc the bars are not drawn unless `geet.changeBars.enabled` asks (D22).
**Revisitable:** no, absent a new API.

## D19 · The change popup is keyboard-invoked; hover is opt-in

**IntelliJ:** clicking a gutter marker opens a compact popup with the previous text and a
toolbar. Hovering the marker shows nothing.
**Geet:** the same actions — Rollback / Stage / Commit View — open at the cursor from
`geet.change.showActions` (`Ctrl+Alt+G H`). The full popup, previous text included, also
opens on hover over a changed line when `geet.changeBars.hoverActions` is on; it is **off by
default** (POST-P14aa).

**Why:** VS Code exposes no click handler for a `TextEditorDecorationType`, and no API opens a
diff peek widget at a location. Native quick-diff bars are clickable because VS Code core
implements that itself. A `CodeLens` variant was rejected: it costs a text line per change,
which a gutter marker does not. Hover shipped on by default until the owner asked for it gone:
IntelliJ opens nothing on hover, and a popup that appears whenever the pointer crosses an edited
line lands on top of the language server's own hover on exactly the lines being worked on. It
was kept behind a setting rather than deleted because it is the only **mouse** route to hunk
actions — off, they are keyboard-only.
**Revisitable:** no, absent a new API. A click handler on the bar would make both the hover
and this entry unnecessary.

## D20 · Walking a list of changes differs from IntelliJ in small ways

VS Code's own ↑ ↓ buttons and `Alt+F5` do the walk on Geet's diffs. An extension cannot remove a
core menu item, but the button only runs a command, and VS Code's registry hands a command to
whoever registered it last, which its own `CommandService` allows for ("in case an extension wants
to overwrite it"). Geet registers `workbench.action.compareEditor.nextChange` and
`previousChange` while one of its diffs is on screen and releases them otherwise, so no other diff
in the window goes through it. `geet.diff.goToNextFileAfterLastChange` turns this off, like
IntelliJ's *Go to the next file after reaching last change*.

| IntelliJ | Geet | Why |
|---|---|---|
| A file with no text change is a stop | **Next Change skips it.** `←` `→` and clicking it still show it | VS Code greys out its ↓ on such a file, so a stop there would strand the walk in a commit full of renames |
| The next button is disabled at the end of the list | **It stays enabled and says** *This is the last change* | Whether a core button is enabled is not an extension's to decide |
| Images diff side by side | **Any binary file reads as** `Binary file, 79 bytes (7d1ad7a)` on each side | VS Code's image viewer cannot read `geet-rev:`, which is a text content provider. Showing images needs a read-only file system for those revisions |
| The hint names no file | **It names the next file** and its position | An addition, since VS Code's hover has the room |
| A walk over several selected rows leaves the tree as it is, so nothing in it says which one is open | **The name of the file on screen is highlighted in its list**, whatever is selected, the way VS Code highlights a name in a tree. Over the whole list the selection still follows, as IntelliJ's does | An addition. A highlighted name is how a VS Code tree points at a row without selecting it, which is the one thing a walk over a selection must not do |
| The hint is a tooltip wherever the change is | **On the first few lines in view it is a label at the end of the line** | A hover there is drawn over the toolbar, and in a window under about 1200px wide over the ↓ just clicked, so the second click would hit the hover |
| The tooltip says only that | **A language server's own hover can appear under it**, on a line starting with a symbol it knows | The hover cannot be told to leave other providers out, and only a file in the working tree has a language server looking at it |

**Revisitable:** image diffs, at the cost of a `FileSystemProvider`. A viewer of Geet's own (D1's
Route B) would allow the other two, which is no reason to take on that trade.

## D21 · Change-bar anchoring can differ by one line

Geet computes its own hunks, so where an insertion sits between two equally plausible
anchors — most often blank lines — its bar may start one line from where VS Code's did. Both are
correct diffs of the same change; the block covers the same number of lines.

**Why:** inherent to owning the diff instead of reading VS Code's.
**Revisitable:** no.

## D22 · Explorer decorations are a setting, not a negotiation

**Before P14:** Geet skipped explorer decorations in "companion" mode so as not to double up
with the built-in Git extension's.
**Now:** `geet.decorations.fileExplorer`, **off by default since POST-P14bz** (it was on).
Geet does not inspect what other extensions are doing.

A decoration is VS Code's, not a view's: no API keeps it out of VS Code's own Source Control
view, its Explorer or its tabs, and VS Code joins two providers' badges for one file. With the
built-in Git extension running, as it does by default, Geet's on-by-default badges were a
second copy of its own in every one of them (`U, U`, `M, M`). The owner asked for the two to be
independent. Off by default keeps both rules: Geet adds nothing to VS Code's views, and
still does not change what it does by what another extension is doing. Someone who disables
the built-in extension turns it on.

**Change bars, likewise** (`geet.changeBars.enabled`, **off by default since POST-P14cc**). VS
Code's built-in Git draws its own bars in the gutter (`scm.diffDecorations: all`, its default), so
every changed line had two: VS Code's in its lane and Geet's at the text's edge (D18), and they
could disagree, VS Code calling a line modified that Geet called added. Geet's change actions
read the changes, not the bars: `Ctrl+Alt+G H` and Next / Previous Change work with the bars off.

**And the other way round: VS Code's Git does not mark Geet's rows** (POST-P14cd). The rows of
Geet's Stashes, Local History, Conflicts and Worktrees views carried `file:` addresses, which
tell VS Code a row *is* that file on disk, so VS Code's Git marked them with the file's status
now. In a stash or a snapshot that is misleading: of two files a stash changed, the one edited
since read `M` and the other nothing. They now carry Geet's own address (`geet-row:`), as the
Compare view's always have (`geet-compare:`). Geet marks them itself with what is true of
the row: a stash's files with the stash's own change, a conflicted file `!`; Local History and
Worktrees rows carry no mark. The address keeps the file's name, which the icon theme reads.

**Why:** the plan for P14-T6 proposed detecting `vscode.git` and defaulting the setting off once.
That was rejected during implementation: it writes a setting on the user's behalf unprompted,
and it makes Geet's behaviour depend on another extension — the exact coupling this phase
exists to remove, and a contradiction of its own exit criterion that enabling or disabling the
built-in Git extension changes nothing about how Geet behaves. Someone running both who
dislikes the overlap turns one of them off.
**Revisitable:** deliberate.

## D23 · Changelists are stored per repository, presented per project

In IntelliJ a changelist is a *project*-level object: one `Changes` node holds files from every
VCS root, and a list named `Feature X` spans three repositories at once. Geet builds one
`ChangelistService` per repository (`geet.changelists.<root>`).

**The tree reads as IntelliJ's.** `assembleCommitTree` merges the same changelist across
repositories into one row, with a repository row per contributor beneath it — a single `Changes`
and a single `Unversioned Files`, not one of each per repository. Actions on a merged row fan out
to every repository behind it; the repository row keeps the scoped versions. A new changelist is
created in *every* repository, so the merged row is not a facade over lists that exist in only
some of them, and `Move to…` offers the same names everywhere.

**Where the merge is exact, and where it is an approximation.** The default list and Unversioned
Files carry the same id in every repository (module constants), so they merge by **id** — a
repository always has exactly those two, and nothing is being guessed. A user-created list gets a
random per-repo id, so it can only merge by **name**. Two lists that happen to share a name are
therefore treated as one list. That is the deviation.

**What is still per repository.** Storage and the active-list flag — each repository has its own
active changelist, where IntelliJ has one per project. Nothing renders activeness in the tree, so
this is invisible today, but `Set Active` on a merged row sets it in every repository rather than
expressing a single project-level fact. Shelving also stays scoped: a shelf belongs to a
repository, so the action is offered on repository rows, on single-root group rows, and on a row
spanning several repositories whose changes are all in one of them (since POST-P14ef: the list is
in every repository, empty in the others, so the row means that one's). A row with changes in
several repositories has no Shelve Changes…; the repository rows under it each shelve their own.

**What it does *not* affect.** Committing. `Commit` spans every repository with something ticked —
one message, one commit each — and `Commit this changelist` on a merged row does the same,
narrowed to that list.

**Why the storage stays per repository.** `changelistsFor(repo)` is consumed by the shelf, stash,
undo-drop, log commit actions and the SCM dialogs — 38 call sites across 9 modules. Going
project-global changes list membership from a repo-relative path to a `(repoRoot, path)` pair,
makes `reconcile()` watch N repository models instead of one, and needs a migration for the
per-repository persisted state. The presentation merge buys the fidelity without any of that.

**Revisitable:** yes. The remaining reasons to go truly global are the name-collision case above
and a single project-level active list. Neither is visible in ordinary use.

## D24 · The log graph renders one repository at a time

IntelliJ's Log merges every VCS root into **one** graph. Its `Paths ▾` popup therefore opens
with a `Roots` section of checkboxes — all ticked by default — and un-ticking a root removes
that root's commits from the graph. Root filtering is just path filtering at repository
granularity.

Geet's log renders **one** repository. `Paths ▾ · Roots` lists every repository the
workspace has, with the same colour swatches, but the rows are **radios**: picking one moves
the log to that repository. The section answers "which repository am I looking at, and how do
I look at another" — it cannot answer "show me these three at once".

**Why the rows are radios and not checkboxes.** Rendering them as checkboxes and silently
enforcing one tick would look like the reference and behave like nothing at all. A radio says
what the surface can actually do at a glance, which is the point of the section.

**What it would take to remove.** Not a rendering change — a different log. `LogService.getPage`
pages one repository with `--skip`/`--max-count`; N repositories share no commits, so paging
becomes a k-way date merge with a cursor per root and git's own skip arithmetic stops applying.
Every row would need a repository identity (`LogRowDto.repoRoot`), and with it `getDetails`,
`changedFiles`, `openFileDiff`, `containedBranches`, `goTo`, `showFileHistory` and all of
`commitActions` — which resolve their repository from the *session* today — would resolve it per
commit instead. The Branches pane, the Changed Files pane and the Console are each scoped to one
repository as well. `sort: 'topo'` has no meaning across disjoint histories; only date order does.

**What was done instead.** The repository stopped being *guessed*. It used to be re-derived from
the focused editor on every re-init — and a re-init happens on every filter change, refresh and
rehydrate — so a filter change while another repository's file was focused moved the log there
and re-ran a repo-relative filter against it. Now the focused editor seeds the choice once and
only an explicit act moves it: a `Roots` row, or a command that names its repository. Moving root
drops the parts of a filter that name one repository (paths, an explicit ref list, a range) and
keeps the parts that travel.

**A branch several repositories have** (POST-P14ay). IntelliJ's log would show it in all of
them at once. The Branches panel's **Show in New Log Tab ›** names each repository instead, a
tab each. Two tabs that would read the same while showing different repositories each name
theirs, in IntelliJ's words for a root filter: `Log: on main in api` beside `Log: on main in
web`.

**Revisitable:** yes, as a phase of work. Nothing above is blocked by a VS Code API — the graph,
the paging model and the per-commit repository identity are all ours to change.

## D25 · The annotation age ramp is quantised to five steps

**IntelliJ:** the annotation gutter shades each cell by its commit's age, interpolating a
continuous gradient between **five anchor colours** from the colour scheme
(Editor → Color Scheme → Version Control → Annotations) across the revisions the file actually
has.

**Geet:** the same five anchors are contributed as themable colours
(`geet.blame.age1Background` … `age5Background`, newest first) and `ageStep` quantises the
ramp to five steps. The ranking is IntelliJ's — position among the file's own distinct commit
times, not wall-clock age.

**Why:** interpolating needs the anchors' resolved RGB values, and no VS Code API exposes one.
A `ThemeColor` is an opaque handle: the id is resolved inside the renderer when the
decoration's CSS is built, and the extension host never sees a colour. The alternative —
hard-coding literal colours per theme kind — would buy a smooth ramp at the cost of one no
theme and no user could change, which is *further* from IntelliJ, where the anchors are theme
data by design.

**What it costs in practice:** less than it sounds. IntelliJ interpolates, but the eye
resolves roughly four or five bands out of the result, and the label on every row carries the
exact date anyway — the colour orders rows, it does not date them.

**Revisitable:** yes, cheaply. Two independent routes, neither blocked today: contribute more
steps (the only cost is that many more public colour ids — five matches what a user tuning
IntelliJ's scheme actually sees), or interpolate for real if VS Code ever exposes theme-colour
resolution. The ramp is one function and the anchors are already contributed colours.

---

## D26 · Four opt-in sidebar panes IntelliJ has no equivalent of

**IntelliJ:** the Commit tool window holds the `Commit` and `Shelf` tabs (plus `Stash`, and
one merged tab when *Combine stashes and shelves* is on) and **nothing beneath them**. Branches
are reached from the branch widget popup and the Git tool window's Branches pane; worktrees
from the Git tool window's Worktrees tab; Local History from `Show History`, which opens its
own window. None of the four is a permanent section of the commit surface.

**Geet:** the default shape is now the same — POST-P14k moved worktrees to the Git tool
window, POST-P14l gave stashes their `Stash` tab, and POST-P14n gates
`geet.branchesLegacy`, `geet.worktrees`, `geet.localHistory` and `geet.stashes`
behind `geet.sidebar.extraViews` (default `false`). Turning the setting on brings all four
back as collapsed sections.

**Amended by POST-P14u (D29).** Branches is no longer one of the four. `geet.branches` was
promoted to the repository-scoped Branches view, which opens unconditionally; the
all-repositories tree this deviation is about kept its provider and moved to
`geet.branchesLegacy`, still behind the same setting. Everything below still describes
that tree and the other three.

**Why a setting and not `"visibility": "hidden"`, which POST-P14m tried first:** `visibility`
is only a **first-registration default**. VS Code persists a view container's layout the first
time it renders and never consults the default again, so on every existing install the four
panes kept showing — the change reached new profiles only, which is precisely where the tests
run. A `when` clause is evaluated live and removes the view outright, so it reaches an
upgraded user. `phase14` now asserts this against a **live view**: it turns the setting on,
focuses the stashes pane until `TreeView.visible` is true, then turns the setting off and
requires the pane to disappear. A manifest assertion cannot see that difference, which is how
the first attempt shipped broken.

Two of the four are also revealed **on demand**, the way `geet.compare` is, because a view
that is not contributed cannot be focused and the commands that reveal them would otherwise
have become silent no-ops: the branches popup's last header button arms
`geet.branches.active`, and `geet.history.show` arms `geet.localHistory.active`
before focusing. For Local History that is *closer* to IntelliJ than a standing pane —
`Show History` opens the window when you ask for it.

**Why keep them at all:** they are genuinely useful in VS Code's idiom, where a docked tree is
the cheapest way to keep something in view, and the owner asked for them to stay reachable.
Deleting four working surfaces to reach a shape a user can restore in one click is a worse
trade than leaving them off by default. Nothing depends on them: every action they offer is
registered as a command and reachable from the relocated surface.

**What it costs:** one extra surface per registry that has to keep agreeing with the others —
the POST-P14d failure mode, where three surfaces of the branch registry offered four, one and
nine menu rows for the same ref. The mitigation is structural rather than procedural: the
relocated surfaces **dispatch into the same commands** the trees do
(`worktreesPaneBridge`, `stashBridge`, `shelfBridge`, `branchesPaneBridge` all forward to
`geet.*` commands) instead of reimplementing them, so a divergence has to be introduced
deliberately rather than by omission.

**Revisitable:** yes, in either direction. Deleting the four views and their ~34 menu
contributions is a mechanical change; so is promoting one back to visible if the tab it moved
to turns out to be the wrong home.

## D27 · All-roots branch operations are the ones that need no per-root input

**IntelliJ:** in a multi-root project the branches popup is project-level — repository rows
with their current branch, then `Common Local Branches` / `Common Remote Branches` /
`Common Tags`, the refs every root carries. An operation invoked on a common branch runs on
**all** roots, and where it needs input — a new branch's name, a delete confirmation — it is
asked for **once** and applied everywhere.

**Geet (POST-P14p):** the shape is the same, and so is the fan-out, but only for the
operations that need no input: `Checkout`, `Update`, `Merge into the current branch`,
`Rebase the current branch onto it`, `Pull into the current branch using Merge` / `… using
Rebase`, and `Push`. These are `branchActions.ts` entries dispatched by id once per root, so
the behaviour is the registry's and cannot drift; only the *label* is rewritten, because the
registry interpolates the current branch ("Merge 'x' into 'main'") and at the project level
the roots need not share one — a label naming the first root's branch would be wrong about
the others.

**Since then:** `New Branch from…` is offered on a common row of the Branches panel, which
opens the panel's own form (new-way-4): one name, one start point (POST-P14ax: chosen in the
form), the repositories ticked. And `Checkout` is one run across repositories (POST-P14ax): a
remote branch is checked out as a new local branch tracking it wherever no local branch has
the name, and in the panel a branch's row reaches every repository in view that has it, local
or remote. IntelliJ's common rows list only refs every root carries; Geet's checkout also
takes the repositories where only a remote has the branch, since that is the ordinary state of
a release branch that teammates pushed.

**What is not offered on a common row:** `Rename`, `Delete`,
`Delete on Remote`, `New Worktree from…` — each takes its input *inside* the per-repository
call (`BranchOps.newBranchFrom` opens its input box, `deleteBranch` its confirmation), so
fanning them out would ask seven times for one decision. Also absent are
`Compare with '<current>'` and `Show Diff with Working Tree`, which would open a diff editor
per root. All of them stay one click away: pick the repository row, and its own popup is the
full, unchanged action list.

**Why not hoist the prompts:** it is a real refactor, not a wrapper. Every one of those
`BranchOps` methods interleaves its prompt with its git work — `newBranchFrom` asks for a
name, then asks create-or-checkout, then enqueues; `deleteBranch` runs `branch -d`, reads the
"not fully merged" failure, and only then confirms a force-delete. Hoisting the input means
splitting each into a *decide* half and an *apply* half and re-pointing the six existing call
sites (the popup, the tree, the log's Branches pane, the drag-and-drop handler, the command
ids, the tracked-branch submenu) at the pair. That is worth doing; it is not worth doing
silently inside a task about which repository a fetch belongs to.

**Two smaller consequences, both deliberate:**

* **An operation offered by only some roots is still offered, and says so** —
  `Checkout in 5 of 7 repositories`. Requiring every root would hide `Checkout` the moment a
  single root was already on that branch, which is the ordinary state of a project whose
  repositories track one branch and exactly when you want to bring the stragglers across.
  Roots where the action does not apply are skipped, not attempted, and a run where it applies
  nowhere says "nothing to do" rather than appearing to do nothing.
* **The fan-out stops at the first refusal**, reporting which roots were already done — the
  idiom `runCommitAcross` established. Carrying on would start a merge in roots 3…7 while
  root 2 sits in conflict. **Checkout and New Branch no longer do (POST-P14ax).** They change
  nothing a conflict could follow: one repository's refusal leaves the next no less able to
  switch. Local changes in the way are asked about once at the end, for every repository they
  stopped, and one summary says what happened in each. IntelliJ stops there and offers to
  check the repositories already switched back out ("Rollback"); Geet does not, so a
  project can be left with one repository on the old branch, which the summary names and a
  second Checkout finishes.

**Also still per repository:** the project level's `Push…` verb opens its existing
single-repository dialog, which is built per root (`pushDialog`'s `repoLabel`); making it
multi-root is the same decide/apply split as above. `Commit…` and `Fetch` *are* project-wide
from that level, because both already had a no-argument all-roots form (`runCommitAcross`, and
POST-P14o's fan-out). **`Update Project…` joined them in POST-P14ae**: once its question became a
message box (D30) there was no per-root dialog left to split — one question covers every
repository, skipping any it cannot update and naming them in the question. **Since POST-P14aw
it does not stop at the first failure**, unlike the fan-out above: each repository pulls *its
own* upstream into *its own* branch, so a conflict in one makes the next no less safe to update,
and IntelliJ's Update Project goes on past a conflict too. Stopping left the repositories after
it, which had nothing wrong with them, not updated at all. One summary names everything that
happened, conflicts and failures first.

**Revisitable:** yes, and the order is clear — hoisting the input out of `BranchOps` unlocks
`New Branch`, `Rename` and `Delete` on a common row, and the same split unlocks a multi-root
Push dialog.

## D28 · The status-bar widget is an action, not a readout

**IntelliJ (New UI):** `⌥ <branch> ▾` in the top-left toolbar — a *menu opener* that happens
to show the branch, with the divergence counts living in the popup it opens (capped there at
`99+`).
**VS Code:** the built-in Git extension already contributes a branch name **and** ahead/behind
counts to the status bar, and does it well.
**Geet:** a compact button — `$(list-tree) Geet $(chevron-down)`, one constant width — that
opens the branches popup. Branch, upstream and exact counts move to its tooltip. It grows only
for what the built-in widget does *not* show: an in-progress operation, and a conflict count.

**Why it carries the product's name** (POST-P14t). The first cut of this button was
`$(git-branch)$(chevron-down)`: unlabelled, and drawn with *the same codicon VS Code's own branch
widget uses*, two entries away from it in the same strip. Compactness had been read as a licence
to say nothing, and the result failed at both jobs an affordance has — it did not distinguish
itself from the widget it was deliberately not duplicating, and it gave someone who had just
installed the extension nothing to aim at. The name is the cheapest fix for both, and it costs
no information: VS Code is already showing the branch a few centimetres to the left, which is
the same premise this whole deviation rests on. `$(list-tree)` is a placeholder chosen for what
it is *not* — `$(git-branch)`, `$(git-commit)` and `$(source-control)` are all already in this
strip. `media/geet-mark.svg` belongs here instead, once `contributes.icons` carries it as a
font glyph; an SVG cannot reach status-bar text any other way. `full` keeps `$(git-branch)`:
there the widget *is* the branch readout and the branch name is its label.

**Why:** shipping a second readout beside VS Code's own is duplication, not fidelity — four
status-bar items saying the same thing. IntelliJ's widget is compact because it is an
affordance, not a report, and adopting that shape removes the duplication at its source rather
than making a duplicate smaller. It bounds the width as a side effect: `$(arrow-down) 26050
$(arrow-up) 10893` had nothing capping either side.

**What this deviation is *not*:** the fix for "the branch button disappears". That was diagnosed
here as width — a wide widget falling off the end of a crowded status bar — and that diagnosis
was wrong. The real cause was a shared `StatusBarItem` id across per-repository controllers, so
any repository's `hide()` disposed the entry the active one had shown; POST-P14s has it, and
`ui/statusBar.ts` carries the mechanism. This deviation stands on the duplication argument
alone, which is what it was actually argued from.

**The readout is not gone, it is conditional.** `geet.statusBar: auto` (the default) resolves
to `full` — branch name plus counts, capped at `99+` — when the built-in Git extension is absent
or `git.enabled` is false, because then nobody else is drawing one. Detection is deliberately
conservative: VS Code exposes no way to see that a user hid those entries from the status bar's
own context menu, so `button`, `full` and `off` are available explicitly. Geet only ever
*reads* `git.enabled`; it never writes it (`discovery.test.ts` asserts that).

**Revisitable:** yes, that is what the setting is for.

## D29 · A Repositories section, and a Branches view in the sidebar

**IntelliJ:** there is no repositories window. A multi-root project surfaces its roots inside
the branch widget's popup — a row per repository, then `Common Local Branches` /
`Common Remote Branches` / `Common Tags` — and inside the Git tool window's own root filter.
Branches themselves live in two places: that popup, and the Git tool window's Branches pane.
There is no notion of a "current repository" anywhere in the UI; scope is picked per
operation (which is what D27 is about).

**Geet:** the sidebar gains two sections. **Branches** (`geet.branches`) is the popup's
content standing open, scoped to one repository. **Repositories** (`geet.repositories`)
lists every root with its current branch and its distance from upstream, and chooses which
repository Branches shows; it is contributed only when `geet.multiRepo` is set, and starts
collapsed with the root count beside its title.

**Why, against a project whose first principle is IntelliJ fidelity.** Two reasons, and only
the second is about IntelliJ.

The first is that **the status bar cannot carry a primary entry point.** Cursor has no status
bar at all — confirmed from the owner's own window, where Geet's Git tool window and
activity-bar icon are both present and the bottom strip simply does not exist. Everything
POST-P14r through POST-P14t did to that widget is invisible to every Cursor user. A surface
that some IDEs in our supported set do not render is a surface nothing may depend on.

The second is that the persistent branches surface **is** IntelliJ's — P12-T2 built it, as the
Git tool window's Branches pane, where JetBrains keeps it. What POST-P14u changes is where a
VS Code user meets it. That is the Tier-1 failure this project already has a name for from
POST-P14k, *capability specified without container*, pointed the other way: the container was
faithful and nobody found it. Geet's own sidebar is the container a VS Code user opens.

**What this deliberately is not.** Focus is a **view filter, not a mode.** It scopes the two
sections that draw it. `Ctrl+K`, `Ctrl+T`, Push and every other command keep resolving their
repository from the active editor, unchanged. Both references split it exactly this way —
VS Code's Source Control selection filters that view while its status-bar branch follows the
editor; IntelliJ's log has a root filter while its widget follows the editor — and the
alternative is the failure mode: wiring focus into *some* commands lets the sidebar name one
repository while `Ctrl+K` commits another, with nothing on screen to say so. The section
header names its repository, so the filter is never silent. Making focus global is a real
option and a separate one; it is a refactor of the six copies of `pickRepo`, not a side
effect of adding a view.

**Where it differs from VS Code, deliberately.** Three places, because "like the Source
Control view" turns out to describe two different VS Code views:

* **Rows do not expand.** VS Code's *Source Control* view expands a repository to its
  changes; its *Repositories* view does not expand at all. Ours is the selector, so it does
  not expand — changes belong to the Commit view.
* **Selection is single and total.** VS Code's Repositories view is multi-select and its
  selection is a visibility filter; ours focuses exactly one and cannot focus none, because
  the Branches view below it must always have something to draw.
* **Right-click reaches the verbs.** In VS Code the repository verbs are on the row's `⋯`
  button (`scm/repository`, 14 entries) and right-click gives `scm/sourceControl`, which is
  *Close Repository* and two worktree rows. Ours puts the verbs on right-click, where a user
  expects them. They are named Geet's way, not VS Code's — an update, not `Pull` —
  because that is what those commands are called everywhere else in this extension. The
  update was `Update Project…` here until POST-P14bx, though it updated that repository alone,
  and Update Project is every repository everywhere else. It is now **Update Repository…**
  and **Update Repository Without Fetching…**, commands of their own
  (`geet.update.repository`, `…repositoryWithoutFetch`), so the menu, which shows each
  command's own title, can say so. Since POST-P14eh the menu is seven verbs (Show Branches,
  Show in New Log Tab · Update Repository…, Push, Fetch · Commit, New Branch…), the same as
  the Repositories panel's, plus Checkout Branch… (beside the panel, the Branches panel lists
  the branches instead). The update without fetching, the checkout of a tag or revision,
  Stash, Unstash and Manage Remotes are in the panels' `⋯` menus for the repository in view.

**What it costs.** One more surface over the branch-action registry, which is the POST-P14d
failure mode and is mitigated the same structural way: the Branches view emits the **same**
`contextValue`s from the **same** `branchActions.branchContextValue`, so all 21
`view/item/context` clauses serve both trees with no second menu to maintain; its `Actions`
rows are literally `HUB_VERBS`, the popup's own list; its sections come from
`branchHubModel.hubSections`, lifted out of the popup's `buildPopupItems`; and its
drag-and-drop dispatches into the legacy tree's existing `showDropActions`. A unit test
asserts every branch-row clause names both view ids, and fails if one is narrowed back.

**Revisitable:** yes. Deleting the two views is mechanical, and the legacy tree is one setting
away in the meantime. The open question is whether focus should become the global repository
scope — deliberately left for its own task.

**Superseded in part by D34:** the Branches view is no longer the popup standing open, and the
Repositories section joined the opt-in panes, since the Branches panel lists the repositories
itself. That panel is now titled Repositories, and this tree *Repositories (Tree)*.

## D30 · Update Project asks with a message box, not a dialog

**IntelliJ:** `Ctrl+T` opens a small modal dialog — *Merge incoming changes into the current
branch* / *Rebase the current branch on top of incoming changes* as two radio buttons,
`Don't show again`, `OK` / `Cancel`, and in some states `Reset to the Remote Branch`.
**Geet:** a native modal message box titled *Update Project*, or since POST-P14bx, when some
repositories were named rather than the project, titled by them: *Update api* for a repository's
own **Update Repository…**, *Update 2 Repositories* for the Repositories panel's `⋯` with two
picked (the Branches panel's from POST-P14co until POST-P14cq, and before that the one panel's). With only one repository in the workspace it is always *Update Project*. Its text names
what is being updated — `develop ← origin/develop · 3 to pull · 1 to push` — and, with
`geet.dialogs.showCommandLine` on, the exact commands behind each button. The buttons are
`Merge`, `Rebase`, `Reset to the Remote Branch` and VS Code's own `Cancel`; pressing one is
the `OK`. The strategy answered last comes first, so `Enter` repeats it the way IntelliJ's
pre-selected radio does. `Don't show again` moved to the update's result notification as
`Don't Ask Again`.

**Why:** VS Code gives an extension no modal surface that can hold a radio button or a checkbox
(D2). P13 answered with a webview dialog in an editor tab, and for this dialog that was the wrong
trade: a whole tab, pushed into the editor area, for one two-way choice — the owner's word for it
was "a weird page". The message box *is* modal and centred, as IntelliJ's dialog is, and a
two-way choice is exactly what a pair of buttons expresses. A checkbox is the one thing it cannot
hold, so the opt-out moved to the one place the user is looking right after answering. The
other eleven P13 dialogs keep their editor-tab panels: they hold file trees, commit lists and
flag dropdowns, which no message box can.

**Two smaller differences.** IntelliJ shows `Reset to the Remote Branch` only in some states —
it is in one reference screenshot and absent from another, and its rule is not known here — so
Geet always offers it, last, where `Enter` cannot reach it, behind its own confirmation and a
Local History snapshot. And the answer is remembered in workspace *state* rather than in a
setting: it changes on every answer, and writing a setting that often would keep rewriting a
`.vscode/settings.json` that many repositories track. IntelliJ keeps its equivalent in
`workspace.xml` for the same reason.

**Asked after the fetch (POST-P14aw).** IntelliJ asks first and fetches after. Geet fetches
first — every repository at once — so the question can say what each one will pull, where it
used to read the last fetch's `0 behind` and then pull commits anyway; and when nothing is coming
in anywhere it is not asked at all. The cost is that Cancel no longer leaves the remote-tracking
branches where they were, since the fetch has run, which is all a Fetch does in any case. It also
means `Reset to the Remote Branch` is offered only when there is something to pull.

**Asked only where the answer matters (POST-P14dh).** IntelliJ asks Merge or Rebase on every
Update Project until `Don't show again`. Geet asks only when a repository with something to pull
also has commits of its own to push: for one only behind, Merge and Rebase both fast-forward, so
the answer would change nothing. With none such, it updates with the last answer and the result
says what came in. Asked, the question lists only those repositories, `api: develop · 8 to pull ·
3 to push`, and every other on one line (`7 more fast-forward · 24 up to date · skipped tools (no
upstream branch)`); without a fetch, how old the remote branches are is said once at its top. It
used to list every repository, each line ending `· fetched just now` without a fetch, which the
owner found complex and messy across thirty-five repositories. Asked, they chose this over three
others: that list with *N other repositories are up to date* and Merge or Rebase still asked;
that list with a plain *Update* button when nothing differs; and a dialog of its own, like the
Push dialog. The same holds for one repository, whose `Reset to the Remote Branch` is then
offered only when the branch has commits of its own; otherwise the Log's *Reset Current Branch to
Here* does it.

**Revisitable:** only with a new API — a modal webview, or checkboxes in `showInformationMessage`.

## D31 · Updates set local changes aside with git's autostash, not the shelf

**IntelliJ:** Update Project never refuses because you are mid-work. It saves your uncommitted
changes first — to the shelf by default, or a stash (*Settings → Version Control → Git*) —
merges or rebases, and puts them back, opening its merge dialog if putting them back conflicts.
**Geet:** the same guarantee, through git's own `--autostash` on the `merge` or `rebase`.
When putting the changes back conflicts, the files are left conflicted, a copy stays in the stash,
the result is a warning that says so, and Geet's conflict session opens as `stash-pop`.
Before this, a bare `git rebase` refused on any uncommitted change and a bare `git merge`
refused whenever an incoming commit touched a file you had edited.

**Why the stash and not the shelf:** `--autostash` is the one mechanism that survives the
integrate step *stopping*. On a conflicted merge or rebase, git holds the stash and re-applies it
when the user finishes, whichever tool they finish in; a saver of Geet's own would have to
remember a pending unshelve across a conflict resolution it does not control.

**Two refinements, both measured rather than assumed.**
* **Intent-to-add entries** (`git add -N`, which *Add to VCS* and the changelist commit path
  create) make `git stash` fail outright — "Cannot save the current worktree state" — so
  `--autostash` alone would have *broken* updates that plain `git merge` handles. They are taken
  out of the index around the step and put back after; stopped on a conflict, they stay
  untracked until it is finished (they remain in their changelist, and the result says so).
* **Staged content is never stashed.** `--autostash` restores content but not the index — a
  half-staged file comes back wholly unstaged — which would silently undo deliberate staging in
  the staging paradigm. With anything staged, the plain command runs and git either proceeds
  with the index intact or refuses in its own words, before changing anything.

`git merge --autostash` needs git 2.27; below that, the merge half runs as before.

**Revisitable:** yes — a shelf-based saver with its own pending-restore bookkeeping would match
IntelliJ's default exactly. The stash was chosen because git already owns that bookkeeping.

## D32 · Push Rejected asks with a message box; its checkboxes move out of it

**IntelliJ:** a push the remote rejects because it has commits you do not opens *Push
Rejected* — a warning icon, *Push of the current branch "X" was rejected. Remote changes need to
be merged before pushing.*, `☐ Remember the update method and update silently in the future`,
and `[Merge] [Rebase] [Cancel]` with the saved update method as the default. In a project with
several repositories it also has *Update all repositories*.
**Geet:** the same question as a native modal message box, a warning as IntelliJ's is: its
sentence (naming the repository too when the workspace has several), then — with
`geet.dialogs.showCommandLine` on — what each button runs, the update and then the same push
again. The buttons are `Merge`, `Rebase` and VS Code's own `Cancel`, the last answer first; the
answer is shared with Update Project, as IntelliJ keeps one update method for both. `Remember…`
is `Don't Ask Again` on the result, and it writes IntelliJ's own setting — *Auto-update if push
of the current branch was rejected* — as `geet.push.autoUpdateIfRejected`.

**Why:** D30's reason, and D30's answer: no modal surface an extension can open holds a
checkbox, and Geet's two update questions should behave alike.

**Also different:**
* ***Update all repositories* is a setting** (POST-P14ag), `geet.push.updateAllRepositoriesIfRejected`,
  on by default — the owner's decision, matching the checkbox as IntelliJ first shows it. The
  question names the other repositories it will update, where IntelliJ shows the ticked box. As
  in IntelliJ, every update runs before anything is pushed again, and nothing is pushed again
  unless all of them went through; the updates run in workspace order and stop at the first
  failure, as Update Project's do.
* **The result's links.** "Show details in console" is `Show Details`, which opens the Console
  tab. "View files updated during the push" is `Show in Log`, filtered to what came in (D9: no
  Update Info tab). "Create pull request" is absent (D11).
* **Unpushed merge commits.** IntelliJ's warning is kept — Merge first, `Rebase Anyway`, no
  `Remember` — and, since a silent rebase would flatten them, the question is asked even with
  auto-update on while Rebase is the remembered answer.
* **Rounds.** If the remote moves again while Geet updates, it updates and pushes again with
  the same answer, at most three times. IntelliJ also retries; its bound is not known here.

**Revisitable:** only with a new API, as D30 — the two checkboxes would move back into the
question.

## D33 · Console and Worktrees cannot be closed

**IntelliJ:** every tab in the Git tool window but the first Log tab has a `×`, Console and
Worktrees included, and right-clicking one offers Close Tab, Close Other Tabs and Close All Tabs.
**Geet:** the same strip in the same order (Log, Console, Worktrees, then the extra Log tabs
opened by `+`, File History, Compare with Current and an update's Show in Log), with a `×`,
middle-click and that menu, but only the extra Log tabs ever close. The menu opens on every tab,
with Close Tab greyed out on the three that stay.

**Why:** the owner's decision (2026-11-01). A closed Console or Worktrees tab would need a way
back, which IntelliJ provides through its menus and Geet has no surface for, and a tab closed
by accident is lost work for no gain. IntelliJ's `⌄` beside `+` is omitted for the same reason:
it offers nothing Geet's strip lacks.

**Revisitable:** yes, if a reopen route is added (the VCS Operations Popup is the natural one).

## D34 · The sidebar's Repositories and Branches panels are Geet's own design

**IntelliJ:** branches live in the branch widget's popup (transient, search-first, a submenu per
branch) and in the Git tool window's Branches pane (a tree that filters the log). There is no
standing panel that combines every repository's state with its branches.
**Geet:** two panels designed for VS Code's sidebar, the **Repositories** panel
(`geet.repositoryList`) and the **Branches** panel (`geet.branches`). They were one panel
until POST-P14co, titled Branches until POST-P14bb and Repositories after:
* every repository's status first, in the Repositories panel (with several repositories);
* then one list of branches for all of them, under **Local**, **Remote** and **Tags** tabs,
  each in an order of its own (POST-P14do; a **Recent** tab came first until then);
* a card per branch with the actions its state calls for;
* an inline New Branch form, and Clean Up Branches….

**Tabs where IntelliJ stacks groups.** IntelliJ's popup lists Recent, Local, Remote and Tags one
under another, and so did the panel at first. The four overlap — every recent branch is a local
one, most local ones have a remote twin — and a standing panel shows them at once, so the same
names came back two and three times. The owner asked for one list switched in place; tabs beat
a dropdown with four short choices, all in sight and a click away. They stay at the top once
the list scrolls past them, and step aside while the filter searches every kind, as the popup's
search does.

**An order per tab, and no Recent tab (POST-P14do).** IntelliJ lets nobody sort its branches: its
popup and its Branches pane are always the current branch, then the starred, then by name, and
its popup's Recent group is the branches switched to, newest first (`GitRecentCheckoutBranches`,
the last 50 switches in the reflog). Geet's Recent tab was a score of how often and how lately
each branch was switched to, halving every 14 days, under the commits' dates. The owner found it
hard to read: a branch switched to sixteen times two weeks ago sat above the one left yesterday,
its rows' dates said nothing of the order, and the branch checked out was missing. It is gone.
Each tab has an order of its own instead, as VS Code's Git (`git.branchSortOrder`) and git
itself (`branch.sort`, `tag.sort`) let one choose:
* **Local**: Recently Used (the default: the branch checked out, then the one before it, by the
  time it was left), Name, or Last Commit;
* **Remote**: Name (the default) or Last Commit;
* **Tags**: Newest First (the default) or Version (git's `version:refname`, a pre-release under
  its release).

The branch checked out, then the starred branches, come first in every order, as in IntelliJ
(POST-P14dr: before it the starred came first, and the branch checked out only by Recently
Used, after them). One difference: with folders, IntelliJ keeps each at the top of its own
folder, and Geet lifts them out to the top of the list, by whole name. Most branches one works
on live in a folder (`feature/…`), where IntelliJ's rule would leave the branch checked out a
folder down; the owner chose the top. With nothing left for a folder to show, every folder
starts shut, where the one holding the current branch used to open by itself. Folders are Name's alone: a date
order is one list, so the newest is never shut away in a folder. A row's date is what its list
is sorted by. The order is picked from a sort button where the tabs end, which costs the panel
no height, or from the `⋯` menu. The popup keeps IntelliJ's Recent group, now as IntelliJ
orders it: the last used first.

**Repositories, then Branches.** The one panel was titled Repositories, since what it showed
first was each repository: the word VS Code's own Source Control uses for the same list. Split,
each panel is titled by what it lists. The opt-in trees (D29) are *Repositories (Tree)* and
*Branches (Tree)*, so no two views share a title.

**Two views, once two panes** (POST-P14co). With several repositories, the repositories and the
branches were one list at first, and twenty repositories pushed the branches to the foot of the
panel. The owner then asked for BRANCHES as a pane of its own, folding and resizing like
REPOSITORIES, with the repositories picked named in the REPOSITORIES header (new-way-6). A second
VS Code view was offered and the owner chose panes, for that label: VS Code hides a view's header
description while the view is collapsed, so the names would be missing exactly when the list is
folded away. The owner later asked for two panels after all, with no label at all:
* the **Repositories** panel lists the repositories, with no heading and no count. VS Code's
  header names the panel, the rows' highlight names the pick, and the Branches panel's pill
  widens it; the owner chose this over a count in the header and over a summary line. It had no
  toolbar at first; then the owner asked for a filter of its own, by name, at its top, with the
  Fetch button moved to the filter's right (POST-P14cp, below), and later for a `⋯` of its own
  holding Update, Commit and Push (POST-P14cq, below);
* the **Branches** panel has the toolbar (the filter, Repository Dots, New Branch, `⋯`; Fetch
  too with one repository, which has no Repositories panel, and Update, Commit and Push in its
  `⋯`), the form and the branches;
* VS Code folds, sizes and scrolls each. Its divider between them is marked as the one under the
  Commit window is: a line along the Repositories panel's foot (POST-P14bu);
* with one repository there is no Repositories panel (`when: geet.multiRepo`): its current
  branch heads the Branches panel, as it headed the one list;
* one pick for both, kept by the host (`reposInView.ts`), which tells each panel of a pick the
  other made. A repository's New Branch… opens the Branches panel's form. Typing in the
  Repositories panel went to the Branches panel's filter while it had none of its own; it goes
  to its own now.

**The Repositories panel's filter** (POST-P14cp). The owner asked for a search box at the top of
the repositories that filters them by name, and for Fetch (every repository) to move to its
right. Like the panel itself, it is Geet's own. Asked, the owner chose:
* **it only filters the list**: what is picked, and so the Branches panel and the Commit window,
  stays as it was, over a filter that also narrows the branches while it has text, which would
  have been a second pick beside the first;
* **`Enter` shows the first match alone**, as a click on its row does, with the keyboard on its
  row, over Enter only moving there. It never shows every repository again, as a second click
  does: a second `Enter` keeps it. `↓` only moves.

Each word must be in the name (the one the panel shows, not its folder), in either case, as in
the Branches panel's filter; matched letters are marked. With one repository there is no
Repositories panel, so its Fetch stays in the Branches panel's toolbar.

**The Repositories panel's `⋯`** (POST-P14cq). The owner asked whether items of the Branches
panel's `⋯` should move to a menu of the Repositories panel, and agreed to move the four that
act on repositories: Update Project…, Update Project Without Fetching…, Commit… and Push…. They
act on the repositories picked, and their words follow the pick (*Update 2 Repositories…*), so
they are read best beside the highlighted rows they mean. The Branches panel's `⋯` keeps the
work on branches (New Branch…, Checkout Branch in All Repositories…, Clean Up Branches…) and
the switches for its list; Incoming / Outgoing Counts, one setting that also draws the
repositories' `↓ ↑`, is in both menus. The new `⋯` sits after Fetch, and a right-click in the
list's empty space opens it too. As with Fetch, one repository has no Repositories panel and
keeps the four in the Branches panel's `⋯`: one rule (`repositoryActionsPanel`) decides both,
so exactly one panel has them. IntelliJ has no such panel; its Branches popup has Update
Project, Commit and Push at the top, and Geet's popup keeps the four there, unchanged.

**`@` in the filter picks repositories** (POST-P14co). The owner asked for the Branches panel's
filter to pick repositories when `@` is typed, from a dropdown of square checkboxes. IntelliJ's
branch popup and branches tree have no such picker: their search finds branches, not
repositories. An `@` at the start or after a space
opens a list of the repositories; what follows narrows it by name. A tick is the same pick as a
click in the Repositories panel. **Ticked is picked, and none ticked is every repository**: the
owner chose this over boxes that say what is shown, which made showing one of twenty a matter of
nineteen unticks. *All repositories*, the first row, goes back to every one. Enter ticks the
highlighted row and closes the list, so `@api⏎@web⏎` picks two; a click ticks and leaves it open.
Closing takes the `@` and its words out of the filter. An `@` inside a word is searched for,
as before, and so is any `@` with one repository.

**Where each branch is, in words** (POST-P14bt). IntelliJ's Branches tree, when it is not grouped
by repository, writes after a branch that only some repositories have their names in grey,
`feature/x (api, web)`, and nothing after one that all of them have (`BranchesTree.kt`,
`BranchTreeCellRenderer`). The panel's rows name them too, with three differences:
* a branch every repository in view has reads *in all 20* (*in both* of two), not nothing. The
  owner reported rows that said nothing of where they were, and a blank cannot be told from that;
* past three repositories the row counts them (*in 13 of 20*). IntelliJ's tree scrolls
  sideways, but a sidebar row cannot, so the hover names them all instead;
* the words sit in the Repository Dots' place, between the counts and the age, after the hover
  buttons, so they hold still when the buttons show, as the owner chose for the dots
  (POST-P14bj), and line up down the list. IntelliJ's follow the name. A narrow sidebar counts
  (*in 2*).

With Repository Dots on, the dots say the same and take the words' place.

**Why:** the owner's request. The earlier panel copied the popup into a standing view (D29), and
what made the popup good made the panel poor:
* verb rows took the top of the list for good;
* a branch row did nothing on a click;
* a flat menu was the only way to act;
* a repository tree repeated every shared branch once per repository.

A native tree of the same content (kept on the branch `new-way-3-native-tree-demo`) was tried
and judged no better.

**What stays IntelliJ's:**
* every action is the shared registry's, under IntelliJ's names, run the same way;
* the popup is unchanged;
* the log's Branches pane is still the pane IntelliJ has.

What is new is the arrangement:
* status, then relevance, then the full lists;
* one row per branch name across repositories;
* a card instead of a submenu for the common actions.

And one item IntelliJ's branch menu has no counterpart for, **Show in New Log Tab** (POST-P14ay).
IntelliJ's branches tree sits in the log and filters it on a double-click (`Update Branch Filter
in Log`). The panel sits in the sidebar, so it opens the branch in a Log tab of its own.

**Revisitable:** yes — the popup and the opt-in trees (`geet.sidebar.extraViews`) are
untouched.

## D35 · A new branch tracks nothing by default, and Stop Tracking is a menu row

**IntelliJ:** a new branch follows git's default (`GitBranchCheckoutOperation` never touches
tracking), so `mine` created from `origin/develop` tracks `origin/develop`. Its only way to remove
an upstream is the *Unset upstream branch* checkbox in the Rename dialog
(`GitRenameBranchAction`).
**Geet:**
* a new branch tracks a remote branch only when it takes that branch's own name: `develop` from
  `origin/develop` tracks it, `mine` from `origin/develop` tracks nothing;
* the flag is always passed (`--track` or `--no-track`), so `branch.autoSetupMerge` does not
  change the answer;
* **Stop Tracking** is a row in every branch menu and a link on the panel's card;
* a branch tracking a remote branch of another name is marked `→ origin/x` in the panel.

**Why:** the owner's report (2026-11-02). They made a branch from a remote branch and pushed it.
Nothing was created on GitHub, and the commits landed on an existing branch there. The Push
dialog targets what a branch tracks, as IntelliJ's does, so tracking set silently at creation
decides where the first push goes. A wrong guess publishes commits onto someone else's branch.
That cost is out of proportion to what the guess saves: one `-u` on the first push, which the
Push dialog does anyway for a new branch.

The rule is the one git offers as `branch.autoSetupMerge=simple`. A push from a branch that took
the remote branch's own name goes where the name says.

**What stays IntelliJ's:**
* `Checkout` on a remote branch makes the local branch of that name and tracks it;
* the Push dialog still targets the tracked branch when there is one;
* the Rename dialog's question becomes the notification's **Stop Tracking** button.

**Revisitable:** yes. A *Track Remote Branch…* row and a warning in the Push dialog for a target of
another name are the natural additions if a branch needs tracking set by hand.

## D36 · Comparing branches: one table, the working tree on the right

IntelliJ's `Compare with 'X'` is two logs in one editor tab, and its Show Diff with Working Tree and
Show Files Diff are a file tree in a Changes tool window. Geet keeps that split, a log for the first
and a list of files for the other two, with these differences:

| IntelliJ | Geet | Why |
| --- | --- | --- |
| Two logs, one above the other, one per side | **One Log tab**, its commits marked ◀ ▶ under a line saying how many each side has alone | A Log tab is one log, with its own filters, panes and session. It sorts topologically, which keeps each side's commits together |
| An editor tab | **A tab in the Git tool window** | That is where every other log is |
| Show Files Diff needs two branches selected in the tree | **It is on that line**, for the two branches on screen | The Branches panel selects one branch at a time |
| The Changes tool window | **The Compare pane** in Geet's sidebar | Also on the left, also one list that each request replaces |
| The working tree on the left, with a Swap Branches link | **The branch on the left, the working tree on the right**, and no swap | VS Code only lets you edit the right side of a diff, and editing as you walk is the point of having the real file there |
| Get from Branch on the list | **Not offered** | Not done yet |
| Several rows selected: a double click walks them | **Show Diff in the row's menu** | VS Code runs a tree row's command only when one row is selected |

**Revisitable:** Swap Branches and Get from Branch are both ordinary additions to the pane. Two stacked
logs would need a Log tab to hold two sessions, which is a larger piece of work for what the marks and
the counts already say.

## D37 · The Commit window can put repositories first

**IntelliJ:** the Commit tool window always lists changelists at the top. Its View Options ›
Group By ticks **Directory**, **Module** and **Repository** (`ChangesView.GroupBy`); Repository
adds a row per repository under each changelist, and is offered only when the project has
several roots (`SetRepositoryChangesGroupingAction`).
**Geet:** View Options › Group By chooses which comes first instead:

| IntelliJ | Geet | Why |
| --- | --- | --- |
| Changelists always at the top | **Changelist › Repository** or **Repository › Changelist**: a row per repository with changes, its own lists beneath | The owner's request. With many repositories, what changed where reads best per repository, as VS Code's own Source Control lays them out |
| Directory and Repository are toggles | Directory is a toggle too since POST-P14cb (D44); with several repositories, always grouped by repository | A flat list of several repositories' files would need each row to say which |
| The grouping is kept per project | Kept per workspace, in `geet.commit.groupBy` | A setting is where VS Code keeps a view's choice, and the palette commands set it too |

Every row looks as IntelliJ draws it: a repository row is its root colour and its branch, a
changelist row a folder in its files' status colour. In Repository › Changelist a list row under a
repository is that repository's copy of the list (D23), and carries the menu the repository row
under a list has; the repository row's own menu has New Changelist…, Shelve Changes… and
Rollback… for that repository.

**Revisitable:** yes — either is one setting away. Since POST-P14cb changelists are not shown by
default (D44); this choice is the order once they are.

## D38 · Every commit check starts unticked

**IntelliJ:** the commit options' **Analyze code** and **Check TODO** start ticked
(`VcsConfiguration.CHECK_CODE_SMELLS_BEFORE_PROJECT_COMMIT`, on except in PyCharm, RubyMine and
CLion, and `CHECK_NEW_TODO = true`). Reformat code, Rearrange code, Optimize imports and Cleanup
start unticked.
**Geet:** all five of its checks start unticked: `geet.commit.checks.analyze` and
`geet.commit.checks.todo` default to `false`, as `reformat`, `optimizeImports` and `cleanup`
already did. A commit runs no check until the user ticks one in the gear popup or Settings.

**Run advanced checks after a commit is done** starts unticked too (POST-P14bv), where IntelliJ
ticks it (`NON_MODAL_COMMIT_POSTPONE_SLOW_CHECKS = true`): `geet.commit.checks.deferAdvanced`
defaults to `false`. It is no check itself. It says when a ticked Analyze code or Check TODO runs:
unticked, before the commit, where a finding asks *Review…*, *Commit Anyway* or *Cancel*, as the
other checks' findings do. Ticked, after it, reported in a notification, and never stopping it.

Why: the owner's requests, the checks' in POST-P14bg and the timing's in POST-P14bv. Analyze code
waits for the language servers' diagnostics to settle before it reports, and a check nobody asked
for should not run on every commit.

**Revisitable:** yes — the defaults are in package.json and `src/commit/checks/checkDefaults.ts`
(`CHECK_DEFAULTS`, `DEFER_ADVANCED_DEFAULT`).

## D39 · The filter dropdowns are compact

**IntelliJ:** the log's `Branch`, `User`, `Date` and `Paths` filters are flat labels that
name their value by rules of their own: a user by name, without the e-mail, and `me` for you
(`UserFilterPopupComponent`); a date as `Since …` or `Until …` (`DateFilterPopupComponent`);
several values joined with `|` and cut at 20 characters with `…`
(`MultipleValueFilterPopupComponent.MAX_FILTER_VALUE_LENGTH`); the whole value in the tooltip.
**Geet:** `geet.log.filterChips: compact`, the default, names the value by those same
rules. What differs:

| IntelliJ | Geet | Why |
| --- | --- | --- |
| Flat labels | Small filled chips, the `×` inside | Geet's filter row has always been chips; these are the smaller kind |
| A date in the system's short format, `Since 10/31/2026` | In the Date column's format, `Since 2026/10/31` | One way of writing a day in the window (D40) |
| A range of dates `10/31/2026-11/5/2026` | `2026/10/31–2026/11/05` | The same |
| — | `geet.log.filterChips: full`: larger chips, every value written out (`Ben Okafor <ben@example.com>`, `a, b`, `3 refs`, `2026-10-31 → …`) | The look Geet had before, kept as an option at the owner's request |

**Revisitable:** yes — one setting.

## D40 · The Date column writes YYYY/MM/DD HH:mm

**IntelliJ:** the log's Date column is `DateFormatUtil.formatPrettyDateTime`: within the hour
*5 minutes ago*, then *Today 3:07 PM* and *Yesterday 3:07 PM*, and older dates in the system's
short date and time, `9/5/2026 3:07 PM` with US English Region settings on Windows.
**Geet:** `2026/09/05 15:07` by default (`geet.log.dateFormat: YYYY/MM/DD HH:mm`): year
first, two digits for every other field, a 24-hour clock, the same in every language. The
`Date ▾` chip writes its days the same way. *Presentation Settings ▸ Date Format ▸ IntelliJ*
(`pretty`) is IntelliJ's as it ships, and *System* (`locale`) the system's date and time with
pretty formatting off (POST-P14cg, D47).

Why: the owner's request. Every row's date is the same width and lines up, and dates sort by
eye.

**Revisitable:** yes — one setting.

## D41 · The Commit window's rows open the file manager

**IntelliJ:** the Commit tool window's tree has no such item. Its `ChangesViewPopupMenu`
(`VcsActions.xml`) holds Commit File…, Rollback, Move, Show Diff, Jump to Source, the changelist
actions, Shelve and the patch actions, but not `RevealIn`. IntelliJ's reveal (`RevealFileAction`:
*Reveal in Finder* on macOS, *Show in Explorer* on Windows, *Show in* the file manager's name on
Linux, or *Open In ▸ Explorer*) lives in the Project view, the editor and its tabs; from a change
you go through Jump to Source first.
**Geet:** file and folder rows in every list have it, at the owner's request, named and keyed
as VS Code names and keys it everywhere else:

| IntelliJ | Geet | Why |
| --- | --- | --- |
| Not in the Commit tree | After Open File on a file row, after Open Changes on a folder row | The owner's request |
| *Show in Explorer* · *Reveal in Finder* · *Show in Files* | *Reveal in File Explorer* · *Reveal in Finder* · *Open Containing Folder* | VS Code's names for the same item in its Explorer, editor tabs and Git view: one name for one thing in one window |
| No key in the default keymap | `Shift+Alt+R` · `⌥⌘R` · `Ctrl+Alt+R`, VS Code's own, in the Commit window's change tree, the log's Changed Files and the History panel's files (POST-P14fe) | The key VS Code users already press for it; IntelliJ's own VS Code keymap binds `RevealIn` to `Shift+Alt+R` too |
| The lead selection | The row the menu was opened on, alone | One row, one window: a selection over twenty folders must not open twenty. VS Code's Git view reveals the clicked file alone too |
| Offered on what exists | A deleted file's row offers the folder it was in, or the nearest one above still on disk: *Reveal Folder in File Explorer* · *Reveal Folder in Finder* · *Open Containing Folder* (POST-P14ep). None in a remote window (from VS Code 1.113 a WSL window has it) | The owner's request; a remote window's files are on another machine |
| *Select In…* (Alt+F1) › *Project View*, from anywhere; nothing in the Commit tree's menu | **Reveal in Explorer View** right after the file manager's item, on file, folder and repository rows; **Reveal Folder in Explorer View** on a deleted row (POST-P14dq) | The owner's request: the change in VS Code's own file tree, named and placed as VS Code's Git view, editor tabs and search results have it. A deleted row shows the folder it was in, where VS Code's Git view offers its item and does nothing. No key, as in VS Code |
| Not in the menu (*Copy Path*, Ctrl+Shift+C, works in any tree) | **Copy Path** · **Copy Relative Path** after the Reveal items, on file and folder rows, every row selected (POST-P14eo) | The owner's request: VS Code's Explorer items, as the log's Changed Files have them ([D53](#d53--the-logs-changed-files-menu-has-vs-codes-file-items)) |

It runs VS Code's own `revealFileInOS`, so the file manager is the one VS Code opens: Explorer,
Finder, or on Linux whichever answers the file-manager portal or `org.freedesktop.FileManager1`
(with `xdg-open` on the folder when neither does).

**Revisitable:** yes — menu entries and three keybindings in package.json.

## D42 · Ctrl+Enter commits from the message box only

**IntelliJ:** the Commit button's shortcut, `Ctrl+Enter` (and `⌘Enter` on macOS), works
anywhere in the Commit tool window: in the commit message, and in the change tree too.
`ChangesViewManager.setCommitUi` registers it on the tool window's whole panel
(`ChangesViewCommitPanel.registerRootComponent`, `CommitActionsPanel.DEFAULT_COMMIT_ACTION_SHORTCUT`).
**Geet:** `Ctrl+Enter` (`⌘Enter` on macOS) commits from the message box only, as VS Code's
Source Control box takes it. In the change tree the key does nothing. Where it works, it does what
the Commit button does, and nothing when the button is disabled.

Why: the owner's choice, asked when the key was fixed (POST-P14bs).

**Revisitable:** yes. The keybinding's `when` (`geet.commitMessageFocus`) would also take
`geet.commitTreeFocus`, and the webview's `answersCommitAsk` would answer from the tree.

## D43 · The Commit window is compact

**IntelliJ:** the Commit tool window has a row of tabs (Commit, Shelf, Stash), a toolbar row
under it, the change tree, and the commit area: Amend with the message buttons, the message
editor, then **Commit** and **Commit and Push…** side by side. A splitter shares the height
between the tree and the commit area.
**Geet:**

| IntelliJ | Geet | Why |
| --- | --- | --- |
| The toolbar has its own row | It shares the tabs' row; what does not fit there is in `⋯` at its end | The owner's request: in a side bar, every row of chrome is a row of changes fewer |
| Commit and Commit and Push… side by side | One full-width **Commit** button; its ▾ holds Commit and Push… | Side by side they wrapped onto two rows at a side bar's width; one button keeps a long label whole (`Commit to 2 repositories`), as VS Code's Source Control view's does |
| The options gear beside the buttons | On the Amend row | The buttons' row has room for one button only |

As in IntelliJ, a divider shares the height between the tree and the commit area. Geet's moves
the message box's height, remembers it, and when the view is short takes height back in a fixed
order: from the tree down to three rows, from the box down to one line, from the tree again. The
Commit button is never cut off.

Why: the owner asked for a much more compact Commit window that can be resized (POST-P14ca).

**Revisitable:** yes. The toolbar row and the second button are a few lines in
`webview-ui/src/commit/App.tsx` each.

## D44 · The Commit window lists changes without changelists by default

**IntelliJ:** the Commit tool window lists changes by changelist: the default list and any others,
then Unversioned Files. A file's status is its colour. Group By › Directory adds folder rows.
**Geet:** by default it lists every changed file under its repository, as VS Code's Source Control
view lists them (`geet.commit.groupBy: none`):

| IntelliJ | Geet | Why |
| --- | --- | --- |
| Changelist rows | None by default; View Options › Group By › **Changelist** brings them back | The owner's request: a list like VS Code's own, as the default |
| Unversioned Files is a node of its own | Untracked files are among the others, in path order. They wear the colour and icon of the added file they become; their names are in italics and their letter is `U` | The owner's request: an untracked file looks like a tracked one and differs in one thing |
| A file's status is its colour | Its colour, and VS Code's letter at the end of its row (`M`, `A`, `D`, `R`, `U`, `!`); a deleted file's name is struck through | VS Code's own look; a letter reads without colour |
| Folder rows | None by default (`geet.commit.groupByDirectory`): one list, each file naming its folder. Group By › **Directory** adds them, in every grouping | VS Code's Source Control view starts as a list |
| A repository row's menu: New Changelist…, Shelve Changes…, Rollback… | **Show Only This Repository** first (once *Select in Repositories Panel*; D45); then those, Reveal in File Explorer, and the Repositories panel's own menu for the repository, without its Commit: Show Branches, Show in New Log Tab · Update Repository…, Push, Fetch · New Branch… (POST-P14eh) | The owner's request; one repository, one menu |

Changelists still exist underneath: new changes go to the active list, and Move to Another
Changelist… is still on a file's menu. With staging, a repository's Staged, Unstaged and Unversioned
halves stay rows of their own. Merge Conflicts is a row of its own, first under its repository, in
either paradigm. With one repository there is no repository row, as in VS Code.

Why: the owner asked for this mode and for it to be the default (POST-P14cb).

**Revisitable:** yes. View Options' two toggles give IntelliJ's view back, and a grouping someone
set is kept.

## D45 · The Repositories panel's pick narrows the Commit window

**IntelliJ:** the Commit tool window lists the changes of every VCS root; nothing else on screen
narrows it. Which roots a commit reaches is decided by the changes ticked.
**Geet:** the repositories picked in the Repositories panel (D34) are one pick for the side bar.

| IntelliJ | Geet | Why |
| --- | --- | --- |
| Every root's changes are listed | Only the repositories picked: a click on a repository in the Repositories panel, Ctrl+click for several, a right-click on one not picked (POST-P14ei), *Show Only This Repository*, or a tick under the Branches panel's `@` (POST-P14co). None picked: every one | The owner's request: pick a repository, see and commit just its changes |
| — | A bar over the list names the repositories shown, counts the changes left out (as a warning when some are ticked), and has **Show all**; a name brings the Repositories panel up on its row | The pick has to be seen where commits are made, with that panel folded away too |
| Commit commits every ticked change | Commit, Commit and Push…, Ctrl+Enter and *Commit* from the Command Palette (Ctrl+K) commit only the repositories shown. Ticks out of view are kept, and committed once shown | What you see is what you commit |
| One commit message | The message box stays the one of the repository being edited, which may be one left out; Amend, its ▾ list, the options and Shelve act on one the list shows | A message typed before narrowing must not disappear; an Amend must amend a repository being committed |

POST-P14u (`repoScope.ts`) kept a side-bar pick from changing what a command does, because nothing
on screen would have said so. This pick is said where it matters: the bar is over the list, the
Commit button names the repositories, and the commit's notification says where it went. A bare
commit with nothing ticked in the repositories shown, but something elsewhere, says so and offers
*Show All Repositories* rather than committing nothing in silence. Every other command (Update,
Push, the branch actions) still finds its repository as before.

The pick is kept for the workspace (`reposInView.ts`), as the panel's was. With one repository
there is nothing to narrow, and no bar. The Shelf and Stash tabs are not narrowed. The view's badge
still counts every change, as VS Code's Source Control count does.

Why: the owner asked for it, and chose one pick for both panels over a switch to unlink them and
over a filter of the Commit window's own (POST-P14ce).

**Revisitable:** yes. A *Follow the Repositories Panel* switch in View Options was the second
choice: an option, and a branch in `commitWindowView.ts`'s `buildState`.

## D46 · The Commit window's counter ticks every change, and its blank space has a menu

**IntelliJ:** no control ticks every change of its Commit tool window at once. Ctrl+A selects
every row and Space then ticks or unticks the selection (`ChangesTree`'s toggle: anything
unticked, all ticked; else all unticked); a changelist's box ticks that list. A right-click on the
tree's blank space opens its one change menu, most of it disabled with no row selected (New
Changelist… and Refresh are what work).
**Geet:**

| IntelliJ | Geet | Why |
| --- | --- | --- |
| Ctrl+A, then Space | The same keys, and a box in front of the `N of M files` counter: empty, mixed or ticked, drawn as the rows' boxes are. One click ticks every change the list shows; all ticked, one click unticks them all | The owner's request: with twenty repositories, twenty boxes were twenty clicks. The counter already said what the box changes, so it costs no row |
| The change menu, mostly disabled, on the blank space | A menu for the list as a whole: New Changelist… (changelist rows shown), Tick All / Untick All Changes (with staging, Stage All / Unstage All Changes), Expand All / Collapse All, Show All Repositories (narrowed), Refresh | The owner's request: the blank space stood for the list, and showed VS Code's Cut, Copy and Paste |
| — | No menu on the window's chrome (tabs, toolbar, Amend row); the message box and the options' text fields keep VS Code's Cut, Copy and Paste | Nothing there to cut, copy or paste |

What "every change" means: every change the list shows, new files included, since the counter
counts them; not a merge conflict, which has no box. Narrowed to some repositories (D45), only
those. A file with only some of its changes picked keeps its picks when ticked, and loses them
when unticked, as unticking a folder does. With the staging area there is no box: nothing is
ticked, a change goes in by being staged.

VS Code cannot draw a checkmark next to an extension's menu item (an extension's command keeps only
its title, icon, category and enablement in 1.144), so the menu has no Group By toggles; the eye's
menu has them, with their checkmarks.

Why: the owner asked for a way to tick and untick every change, and for a useful menu on the
list's blank space; they chose the counter's box over a header row and a toolbar button (POST-P14cf).

**Revisitable:** yes. The box is a few lines in `webview-ui/src/commit/App.tsx`; the menu is
`package.json`'s `commitList` entries.

## D47 · Date Format is in the log's eye menu

**IntelliJ:** the log writes dates as its *Settings › Appearance & Behavior › System Settings ›
Date Formats* page says (`DateTimeFormatManager`): *Use pretty formatting* (on) writes the last
hour in minutes (*Moments ago*, *5 minutes ago*, *1 hour ago*) and today's and yesterday's as
*Today* and *Yesterday* with the time; *Override system date and time format* (off) swaps the
system's date for a pattern of one's own. The system's formats are the OS's: on Windows the
Region settings (`GetLocaleInfoEx`), on macOS CoreFoundation's, on Linux `LC_TIME`'s.
**Geet:**

| IntelliJ | Geet | Why |
| --- | --- | --- |
| A settings page, two checkboxes and a pattern | *Presentation Settings ▸ Date Format* (the eye over the Commits list), three choices each showing today at 14:19: *Year First* (Geet's default, D40), *IntelliJ* (pretty formatting on), *System* (pretty formatting off); also `geet.log.dateFormat` | The owner's request: change the format from the log itself. Three named choices instead of two checkboxes, since the default (D40) is Geet's own |
| The system's formats on every OS | On Windows the Region settings' short date and time, read from `HKCU\Control Panel\International` and turned into Java's letters as `fixWindowsFormat` does; elsewhere VS Code's display language's short date and time | A webview's `Intl` knows VS Code's display language, not the OS's formats; Node can read Windows' registry, but not CoreFoundation or a C library's `LC_TIME` |
| The table repaints, and so rewrites the minutes, whenever anything moves | The rows are redrawn every half minute while on show | A webview list is drawn only when told |
| — | A Windows format with a character beyond ASCII in it (a literal such as Bulgarian `'г.'`) is not used; the display language's is | `reg` prints in the console's code page; a misread literal would be worse |

The words (*Today*, *Moments ago*) are English whatever the language, as all of Geet's
webviews are. IntelliJ in another language writes its own words and that language's formats.

Why: the owner asked for the format to be chosen in the Commit Graph panel, with the current
format kept as the default and IntelliJ's added (POST-P14cg).

**Revisitable:** yes. The choices are `DATE_FORMAT_CHOICES` in `webview-ui/src/log/presentationMenu.ts`;
the reading is `src/ui/systemDates.ts`.

## D48 · Generate Commit Message uses a model VS Code has

**IntelliJ:** the AI Assistant plugin adds *Generate Commit Message with AI Assistant* to the
Commit tool window: it "can send your diffs to the LLM, which will generate a commit message
describing your changes" (AI Assistant 2026.3 help, *AI in version control*). The prompt is
edited under the Commit tool window's gear (*AI Assistant ▸ Prompt for generation*) or in
*Settings ▸ Tools ▸ AI Assistant ▸ Prompt Library ▸ Commit Message Generation*, where
`$GIT_BRANCH_NAME` stands for the current branch.
**Geet:**

| IntelliJ | Geet | Why |
| --- | --- | --- |
| The model is AI Assistant's own, with a JetBrains AI subscription | A model VS Code has, through its Language Model API (`vscode.lm`): GitHub Copilot's once signed in, or one added under *Chat: Manage Language Models*. With several, Geet asks the first time and keeps the answer (`geet.commit.messageGeneration.model`) | An extension brings no model of its own, and Geet holds no key. VS Code hands an extension the models the user already has, and asks their consent first for Copilot's |
| The prompt is edited under the gear, or in the Prompt Library | `geet.commit.messageGeneration.instructions`: the author's own rules, added to Geet's and coming before them. `$GIT_BRANCH_NAME` is the same | VS Code keeps such text in settings. Geet's own rules (subject length, plain text, the repository's style) stay, so a one-line instruction is enough |
| A button of the Commit tool window | The ✨ in the message box's top right corner; also *Geet: Generate Commit Message* in the palette | Where VS Code's own Source Control input keeps Copilot's. The Amend row has no room for another button at the sidebar's default width (measured: it fills 300 px exactly) |
| — | With **Amend**, the last commit's own changes and message go to the model too | The message written replaces the amended commit's, so it has to describe both. Geet's own |
| — | The message arrives whole, as one edit of the box | One **Ctrl+Z** brings back what it replaced. Geet's own |
| Offered while the plugin is enabled | Offered while `geet.commit.messageGeneration.enabled` is on and VS Code's `chat.disableAIFeatures` is off | Someone who turned VS Code's AI features off has said so once |

What is sent: the diffs of the changes being committed (a large one cut short, a binary file
only named), the repository's name and branch, and the subjects of its last ten commits. It
goes to the provider of the model the user chose, and only on a click or the command: Geet
asks VS Code for a model at no other time, since that is when VS Code may ask for consent.

Why: the owner asked whether Geet could generate commit messages with AI (POST-P14cj).

**Revisitable:** yes. The request is `src/commit/generate/prompt.ts`, what is read from git
`collectChanges.ts`, the model and its failures `messageGenerator.ts`.

## D49 · Every Push can go without the Push dialog

**IntelliJ:** every Push opens the Push dialog (`VcsPushDialog`). Only Commit and Push can do
without it: *Settings › Version Control › Git › Show Push dialog for Commit and Push*, and under it
*Show Push dialog only when committing to protected branches*. The push-after-commit dialog's own
checkbox, *For Commit and Push to non-protected branches, preview commits before push*, turns that
second one on when unticked (`GitPushAfterCommitDialog.push`). Without the dialog it pushes what the
dialog would, and opens it after all when the push is not possible or its target has commits the
source lacks (`shouldShow`; the remote is asked first, `GitPushDivergenceDetector`).
**Geet:**

| IntelliJ | Geet | Why |
| --- | --- | --- |
| Push… always opens the dialog | By default (POST-P14dj) a push of one repository goes straight away, what the dialog would have pushed: a Repositories row's Push, the `⋯` with it alone picked, a branch's Push in one repository, Push All up to Here; their items lose the `…`. The project's `Push…` and a push of several open the dialog, in a workspace of one repository too. `geet.push.dialog` *Always* is IntelliJ's way | The owner's request: as VS Code's Push, with a setting to show the dialog anyway |
| Only Commit and Push can do without it | Every Push dialog has `Don't show this dialog again`: `geet.push.dialog` *Never* (POST-P14cn; the on/off `geet.push.showDialog` until POST-P14dj). Push…, a branch's Push…, Push All up to Here… and Commit and Push then all push straight away | The owner's request: some users do not want the list of commits every time, and want to push or publish at once |
| Unticked after Commit and Push, the dialog still opens for a protected branch | Nothing singles out a protected branch | Asked for: push at once. A protected branch already refuses Force Push, the one push that rewrites it |
| Opens anyway when the push is not possible | Opens anyway and says why at its top (*Shown because …*): a repository with no remote or no commits, a commit on no branch (its target would be a made-up `detached`), commits that could not be listed. Several repositories and nothing named no longer opens it: the project's Push pushes each with something to push (D50) | Each is settled in the dialog: Define remote, the target, the ticks |
| Opens anyway when the target has diverged on the remote | Opens anyway, saying why, when the branch replaced commits it had pushed (POST-P14df), told from the remote branch as last fetched; for new commits on the remote, pushes, and a rejected push asks Merge or Rebase and pushes again (POST-P14af) | A rewrite needs Force Push, which is in the dialog; the Merge or Rebase question would answer it wrongly. New commits on the remote are what that question settles. No remote is asked before the push |

The box shows ticked in a dialog that opened anyway, and unticking it there (then Push) brings the
dialog back for every push. It is kept only on Push and Force Push, as IntelliJ keeps its own.

**A rewrite of pushed commits** (POST-P14df). IntelliJ's detector asks the remote, then calls any
divergence a reason to show the dialog. Geet asks no remote: it reads the remote branch as last
fetched, and opens the dialog only when the branch itself once held that branch's tip (its reflog
reaches it, the test `git push --force-if-includes` makes). That is a rewrite of what it pushed,
an Amend, a Rebase, a Reword, an Undo or a Drop, which only Force Push settles. A dialog open for
any Push warns of it at its top. New commits from someone else are left to the Merge or Rebase
question, where a Force Push would take them away. The same gap was open after an Amend, which,
unlike a Rebase or a Reword, offered no force push: it now offers one.
*Show Push dialog for Commit and Push* (`geet.push.showDialogForCommitAndPush`) still turns the
dialog off for Commit and Push alone, while this one is not *Never*; it decides for one repository
committed as for several.

**One repository straight away** (POST-P14dj). The owner asked that a push of one repository go
at once, as VS Code's does, with a setting to show the dialog anyway. Asked, they chose one setting
of three choices over a second on/off beside the first, which could have contradicted it. The
project's `Push…` keeps the dialog even with one repository, so that Force Push, another target and
the tags stay one click away without changing a setting. With no dialog to show the push was taken,
the row's push button spins while it runs, and the progress and the result name the repository.
The old on/off is still read: off is *Never* until `geet.push.dialog` is set, and setting it clears
the old one.

Why: the owner asked for a way to turn off the list of commits shown before a push, and to push
or publish at once, perhaps by ticking a checkbox (POST-P14cn); then for one repository's push to
go at once by default, with a setting to show the dialog anyway (POST-P14dj).

**Revisitable:** yes. IntelliJ's protected-only variant would be a fourth value of
`geet.push.dialog`; the rules are `opensPushDialog` and `pushWithoutDialog` in
`src/scm/dialogs/pushModel.ts`.

## D50 · The Push dialog lists only what has something to push

**IntelliJ:** the Push dialog (`VcsPushDialog`) lists every repository of the project. It checks
the ones the action named, else the repository of the editor in front
(`PushController.processRepositories`). The advanced setting *push all repositories with commits*
(`vcs.push.all.with.commits`, off by default) checks instead every repository with something to
push: commits, or a new branch (`hasCommitsToPush`).
**Geet:**

| IntelliJ | Geet | Why |
| --- | --- | --- |
| Every repository listed | Listed: each with something to push (IntelliJ's `hasCommitsToPush`), each named, and each whose commits could not be listed. **Show all repositories** (`(31 more)`), left of `Edit all targets`, unticked as it opens, lists the rest | The owner's project has thirty-five repositories: the three with commits were lost among the thirty-two without |
| Checked with none named: the editor's repository | Checked with none named (the project's Push): every repository with something to push, the advanced setting's rule | With the list cut to those, a Push with none of them checked is a dozen clicks; each checked one opens with its commits shown, so nothing goes unseen |
| Opens with nothing to push | Says *Nothing to push: no repository has commits to push or a branch to publish.*; its `Show All Repositories` opens the dialog with every repository listed | An empty dialog to close; the button keeps tags and another target in reach |

A repository ticked while all were listed stays when the box is unticked; one unticked stays in
view, and `Edit all targets` edits only those listed. A Push without the dialog (D49) pushes what
the dialog ticks, so the project's Push without it pushes every repository with something to push.

Why: the owner's request (POST-P14di), with "Show all repositories" unticked by default, and, asked,
"every one listed" checked.

**Revisitable:** yes. `listedAtFirst` and `initiallyChecked` in `src/scm/dialogs/pushModel.ts`.

## D51 · Nothing starts ticked in the Commit window

**IntelliJ:** a change in a changelist is included in the commit; an unversioned file is not, and
sits in its own *Unversioned Files* node until you tick it or add it to Git.
**Geet:** `geet.commit.autoTick` says which changes start ticked:

| Value | Starts ticked |
| --- | --- |
| `all` (**All changes**) | Every change, new files Git does not track yet among them |
| `tracked` (**Tracked files only**) | Changes to files Git tracks, a file added to it (`A`) among them; new untracked files (`U`) unticked. IntelliJ's rule, and Geet's until POST-P14dk |
| `none` (**None**, the default) | Nothing; the file counter ("0 of 5 files") ticks them all |

It decides when a change first appears: a tick the user changes stays, through refreshes and
reloads (the untracked files already seen are remembered), and a file that comes back later is
new again. Changing the setting applies it again to every change listed, so a new choice shows at
once. A move between lists keeps the tick. With staging (`geet.commit.paradigm`), Staged and
Unstaged decide. The first start after updating from a Geet before the setting unticks, with
`none`, the tracked changes its rule had ticked, so the list does not start half ticked; a tick
on an untracked file, which that rule never made, stays.

Why: the owner found the ticks inconsistent. With no *Unversioned Files* node in Geet's default
list (D44), tracked changes ticked and new files unticked looked random. Told that ticking new files
risks committing build output or secrets, they first chose every change ticked by default, with
the rule before and none as the other choices (POST-P14dk), then nothing ticked by default
(POST-P14dl).

**Revisitable:** yes. `AutoTickMode`, `DEFAULT_AUTO_TICK` and `ChangelistService.reconcile`/`retick`/
`untickTrackedForNone` in `src/commit/changelists/changelistService.ts`.

## D52 · The connected merge editor's panes are editors in a page

**IntelliJ:** the merge window's three panes are its own editors, with everything the IDE
gives an editor, and the changes are drawn between them.
**VS Code:** an extension can put real editors side by side, but cannot draw between them
(D14).
**Geet:** the connected merge editor (`geet.merge.editor: connected`, the default) is one
webview. Its panes are Monaco editors, the component VS Code's own editor is built on,
running in the page; the page draws the connections, the line numbers and each change's
buttons between them.

**What that keeps:** the editor's own behaviour (caret, selection, several cursors, word
operations, find and replace, undo and redo, bracket matching, comment toggling,
indentation rules), the window's theme, editor font and `editor.*` settings, and the code's
colours: the page runs the same TextMate grammars with the same engine as VS Code, on the
grammar and theme files of the installed extensions, so a pane and an editor on the same
text agree character for character (measured: 605 of 605).

**IntelliSense is carried over.** Language extensions serve VS Code's documents, and a pane
is not one. But VS Code answers for a document no editor shows, so the host keeps one in
step with the Result (`geet-merge:`, under the file's own name, never dirty, in no tab) and
asks VS Code on the Result's behalf (`languageBridge.ts`): **completions** and **hovers**
in the Result are those of the installed language extensions, in the page's own suggest
widget and hover. Measured with TypeScript in VS Code 1.146: `Math.` offers its members
in the Result, a chosen one is inserted, a hover answers; about 80 ms an answer once the
language server is up; no tab opens and nothing appears under Problems. The Result's text
goes to the host only when it changed since the last question; a document that will not
follow (a window that reads the bytes in another encoding) is left alone after three
tries, and the Result then has the editor's own word list.

**What it gives up, against a real editor:**

- **What a language extension knows of a document that is not a file.** TypeScript answers
  for the hidden document with what the file itself and the language say (its own names,
  its imports' names, `Math.`), not with the rest of the project: a hover on an imported
  name says `import clamp`, not its signature. An extension that serves only files on disk
  answers nothing. (The three-editor merge's Result is the same kind of document, so it
  gets the same answers; its `geet.merge.resultMode: markers` edits the file itself.)
- **A suggestion's details.** The host asks VS Code for the list, not for each item in
  it: what a language works out only when a suggestion is looked at (TypeScript's
  signature and documentation beside the list) does not come across. A hover on the name
  gives them once it is inserted.
- **The other language features**: diagnostics, go to definition, formatting, signature
  help, quick fixes and rename are not carried over. **Semantic colouring**, which a
  language server adds over the grammar's, is not there.
- **The side panes** ask nothing: no hover on Yours or Theirs.
- **The user's keybindings and editor extensions** (a Vim mode, say) do not apply: the
  panes have Monaco's default keys.
- **A closed tab cannot ask first.** A webview tab closes when told to; Geet then says what
  happened, with **Reopen** (the three editors behave the same way).

**The way out, for one merge: Reopen in Separate Editors** (POST-P14dn, in the toolbar and
the Command Palette). The merge goes on in the separate editors (D14), where the Result is a
real editor. What crosses (`handover.ts`): the Result as it stands, typed lines included,
and a block for every change not yet dealt with on both sides, where the Result has it,
unresolved while it holds the base's lines. What does not: which side a change already
dealt with came from (it is plain text there), the undo history, and the connected panes'
way with a conflict one side of which was taken. That conflict stays to decide, holding the
side taken, but the separate editors decide it their way: Accept Yours or Accept Theirs
writes that side alone, Accept Both the two, yours first, where the connected panes' arrow
would append the other side. A change typed over is a block resolved by hand, as typing in
a block is there. Since the separate editors otherwise only ever show conflicts, a change
one side made has no Accept Both there, and `Alt+Enter` on it in the Result takes it.
Measured in VS Code 1.146: the Result arrived line for line, typed line included, while the
host's IntelliSense document had fallen behind it; Accept Both and Apply then wrote and
staged the file.

**What IntelliJ's window has that this one does not yet:**
`Collapse unchanged fragments`; the ignore-whitespace and highlighting policies; a menu on a
selection of changes; conflicts in imports resolved by the language. The left pane has no
scrollbar of its own (IntelliJ puts it at the pane's far edge).

**Also different from the three-editor merge, on purpose:**

- The Result starts as the common ancestor and every difference is a chunk, as in IntelliJ.
  The three editors start from git's own merge and show only conflicts (D17).
- Apply with chunks left **asks**; the three editors refuse. Lines typed over a conflict
  settle it without marking it, so refusing would get in the way.
- A side that only changed its line ends shows no change. The result is written with one
  line end throughout, the user's side's.
- Chunks come from Geet's own comparison of the three texts, not from `git merge-file`. On
  800 random merges full of repeated lines the two gave the same result in 779. In the
  other 21, lines that repeat (`}`) were paired differently: Geet saw a conflict git did
  not in 2 and the reverse in 3. Either reading is a correct merge: no change of either
  side is lost outside a conflict.

**Why:** the owner asked for IntelliJ's connections between the panes (2026-11-28), and a
single page is the only place they can be drawn (D14).
**Revisitable:** the other language features can come across the same way
(`vscode.executeSignatureHelpProvider` and its siblings; diagnostics are not computed for a
document no editor shows). Full project knowledge needs the file's own document, and VS
Code opens a tab for a file with unsaved changes (measured), so that way is not taken. The
size the editor adds to the package (about 1.25 MB, to 1.76 MB of the 2.5 MB budget) could
be trimmed by sharing one icon font and dropping the editor's background worker.

## D53 · The log's Changed Files menu has VS Code's file items

**IntelliJ:** the Git log's changes tree has its own menu (`Vcs.Log.ChangesBrowser.Popup`):
Show Diff, Compare with Local, Compare Before with Local, Edit Source, Show File at
Revision, Revert Selected Changes, Cherry-Pick Selected Changes, Drop Selected Changes,
Extract Selected Changes to Separate Commit…, Create Patch…, Get, History Up to Here, Show
Changes to Parents.
**Geet:** the owner chose the items (2026-12-03, POST-P14eb), with VS Code's own file items
among them:

| IntelliJ | Geet | Why |
| --- | --- | --- |
| *Edit Source* (F4) | **Open File** | VS Code's name for opening the working file, as the Commit window's menu has it |
| *Get* | **Get from Revision…**, after a confirm | "Get" alone does not say what it gets; it overwrites the working copy, so it asks (a Local History snapshot is taken first) |
| Not in the menu (*Select In…*, Alt+F1) | **Reveal in File Explorer** · **Reveal in Explorer View**, the Commit window's items | The owner's request: the file in VS Code's Explorer |
| Not in the menu (*Copy Path*, Ctrl+Shift+C, works in any tree) | **Copy Path** · **Copy Relative Path** | VS Code's Explorer items, as VS Code copies: each row's own path, one a line |
| Cherry-Pick / Revert apply into a changelist, merging in IntelliJ's own merge window | A plain `git apply` to the working tree first; a three-way `git apply` when it does not apply, its conflicts left as merge conflicts | Nothing staged when it applies cleanly; a conflict goes where every other merge conflict in Geet goes |
| *Drop Selected Changes*, *Extract Selected Changes to Separate Commit…* | Not offered yet | They rewrite the commit and every one after it; the owner asked for them later |
| *Show Changes to Parents* | Not offered | It changes the whole list for a merge commit; it is not a file's item |

Folder rows and the repository row have the menu too, acting on the files under them, as
IntelliJ's selection of a folder does; their Reveal and Copy Path act on the folder itself.

The History panel's files ([D56](#d56--a-history-panel-in-the-side-bar)) have the same menu, from
the same entries (POST-P14fd, the owner's choice of 2026-12-27), with **Show in Log** before it and
without *Cherry-Pick Selected Changes* on a commit the branch checked out has.

**Revisitable:** yes — the menu is package.json entries over `src/log/fileActions.ts`.

## D54 · A click on a panel's bar while a menu is open folds it for a moment

**Expected (as with VS Code's own menus):** a click outside an open menu closes it and does
nothing else. VS Code's menus lay a cover over the window while open (`.context-view-block`),
so the closing click reaches nothing under it.
**Geet:** its side-bar menus and pop-ups are drawn inside the panels' webviews. A click on a
panel's bar goes to VS Code, which folds that panel; the webview only hears that it lost focus,
and closes the menu. No API lets an extension stop the fold or cover the window, so Geet undoes
it (POST-P14ej, `src/ui/collapseGuard.ts`): a panel folded just after a menu closed that way
is opened again, and the keyboard goes back to the menu's panel. Measured in VS Code 1.146,
the panel flickers for a frame or two first, about 0.05 s: one frame folded, then one open
while VS Code shows its page again (POST-P14ek; about 0.13 s before).

It is not undone when:

- **Every Geet panel went at once.** The side bar was hidden, or another view (Explorer,
  Search) was shown. So the last panel still open stays folded: its fold cannot be told from
  the side bar being hidden.
- **The fold came well after the menu closed** (over 0.3 s): a click elsewhere closed the
  menu, then the panel was folded on purpose.

**Revisitable:** if VS Code lets an extension keep a view open, or draw a menu over the
window (a native context menu for webview views, `webview/context`, is already used where
its fixed items suffice).

## D55 · A submenu without room beside its menu opens in its place

**Expected (as with VS Code's and IntelliJ's own menus):** a submenu opens beside its menu, out
of the window if need be, once the pointer rests on its row.
**Geet:** its menus are drawn inside a webview and cannot leave it. In the side bar a menu is
about as wide as the panel, so its submenu had no room on either side and was pushed back over
it, hiding the rows under the one that opened it: the pointer could not reach them (POST-P14el).
Now a submenu opens beside its menu only where it fits there (`submenuHasRoom` in
`webview-ui/src/lib/menuPlace.ts`). Where it does not fit, a click on its `›` row, `→` or
`Enter` opens it **in the menu's place**, at least as wide as the menu. A row on top
(`‹ Tracked Branch 'origin/x'`) leads back, as do `←` and `Escape`. Resting the pointer on such
a row only highlights it. The second click of a double-click on the row picks nothing in the
submenu that opened under the pointer.

Where a submenu does fly out, it keeps VS Code's timing: it opens once the pointer has rested
on its row for 250 ms, and stays for 750 ms after the pointer moves to another row, so the
pointer can cross the rows between on the way to it. Before, it opened and closed at once.

**Revisitable:** if VS Code lets a webview draw a menu outside its rectangle, or gives webview
views native context menus with dynamic items (`webview/context` items are fixed).

## D56 · A History panel in the side bar

**IntelliJ:** a branch's story is the Log, filtered to that branch (the Branches popup's *Show in
Log*, or the Log's Branch filter). It is a graph of every commit the branch reaches, ordered by
date or topology.
**Geet:** the same Log, and a **History** panel under Branches in the side bar (POST-P14en). It is
a list, not a graph: the branch's first parents, newest first, each merge one row that unfolds to
what it brought in. A divider marks where the branch's own commits end and its base's begin. The
base is the branch it was made from, read from its reflog, unless one is picked; none for the main
branch. Commits not pushed have an `↑`, and the upstream's new commits wait in a row on top, with
Pull. It shows the current branch, or the branch whose card is open in the Branches panel, in one
repository at a time.

Why: VS Code's own graph (its *Auto* setting) draws a branch, its upstream and a guessed base
together and orders all their commits as one, so commits that reached `main` after the branch
left it appear among the branch's. Following first parents keeps them out. It also reads only
what it shows, a page at a time, so it costs the same on a repository with 200 000 commits.

What its rows show is ticked under **View Options**, the eye in its title bar (POST-P14es), as
the Log's Presentation Settings are. The menu is drawn in the panel, under the button: VS Code
gives an extension's own menu items no tick. With **Merge Commits** unticked (POST-P14et) the
list is no longer the first parents alone: the commits a merge brought in stand where it was
(`--topo-order`), since leaving them out would drop the work of every merged branch, and git's
plain `--no-merges` would mix them with the others by date.

**Filter Commits** (POST-P14eu) also leaves the first parents: it searches everything the branch
has, inside merges too, since a commit is searched for because one does not know where it is.
IntelliJ's Log has a field for text and a menu for users; here one field does both, `@` listing the
authors, as `@` lists the repositories in the Branches panel's filter.

**Revisitable:** if the owner wants a graph here after all (VS Code's *Auto* graph was weighed and
not taken, 2026-12-14), or the Log's Branch filter grows a side-bar form.
