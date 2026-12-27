# Geet keyboard reference & accessibility audit (P10-T2)

Everything Geet can do with a mouse can be done from the keyboard. This
document is the complete key reference, the optional IntelliJ keymap, the
manual accessibility audit checklist, and the recorded keyboard-only
walkthrough required by the P10-T2 acceptance criteria.

## Default keybindings

Contributed in `package.json` → `contributes.keybindings` (users can rebind
any of them in Keyboard Shortcuts):

| Key | Command | Where |
| --- | --- | --- |
| `Ctrl+Up` (`Cmd+Up`) | `geet.commit.showMessageHistory` | commit tool window message editor |
| `Ctrl+Enter` (`Cmd+Enter`) | `geet.commit.fromMessageBox` | commit tool window's message box (`geet.commitMessageFocus`) — commits as the Commit button does, as VS Code's Source Control box takes the key (POST-P14bs). Not in the change tree: the owner's choice, where IntelliJ takes it anywhere in its Commit window (D42). The window commits, not the host: the box sends its message on a 250 ms debounce, and the button's path sends it first |
| `Shift+Alt+R` (`⌥⌘R` on macOS, `Ctrl+Alt+R` on Linux) | `geet.revealFileInOS.windows` / `.mac` / `.linux` | commit tool window's change tree (`geet.commitTreeFocus`), the Log's Changed Files (`geet.logFilesFocus`) and a file in the History panel (`geet.branchHistoryFocus`) — the keyboard's file or folder row in the system's file manager (VS Code's own key for Reveal in File Explorer; POST-P14bq, POST-P14fe). On Windows the list answers `Shift+Alt+R` itself: passed on to VS Code from a webview, Alt+R also opens the Run menu |
| `Ctrl+Alt+Enter` | `geet.stage.selectedRanges` | diff editor — stages the selected lines/hunk |
| `F7` / `Shift+F7` | `geet.merge.nextConflict` / `prevConflict` | merge tri-editor. In the connected merge editor the panes take the same keys themselves: next / previous change |
| `Alt+F5` / `Shift+Alt+F5` | VS Code's own Next / Previous Change | any diff. On a diff from a list of files they carry on into the next or previous file (see below) |
| `Shift+Alt+→` / `Shift+Alt+←` (`Cmd+Shift+Alt+→` / `←`) | `geet.diff.nextFile` / `prevFile` | a diff from a list of files |
| `Alt+Enter` | `geet.merge.acceptFocusedSide` | merge tri-editor — chevron accept |
| `Ctrl+Alt+Enter` | `geet.merge.apply` | merge tri-editor (outside diff editors). In the connected merge editor a pane takes the key itself: Apply |
| `Ctrl+Alt+G F` (`Cmd+Alt+G F`) | `geet.log.focusFilter` | anywhere — reveals the log and focuses its search box |
| `Ctrl+Alt+G B` (`Cmd+Alt+G B`) | `geet.blame.toggle` | text editor — toggle blame annotations |
| `Ctrl+Alt+G H` (`Cmd+Alt+G H`) | `geet.change.showActions` | text editor — actions for the change under the cursor (P14-T3) |

The `Ctrl+Alt+G …` bindings are chords (press `Ctrl+Alt+G`, release, then
the second key) so they cannot collide with VS Code defaults.

Commands without a default binding are still keyboard-reachable via the
Command Palette (`Ctrl+Shift+P` → type "Geet"). Mouse-only affordances all
have command equivalents:

- **Hunk staging**: the diff-editor CodeLens "Stage hunk ≫" equals selecting
  the hunk's lines and pressing `Ctrl+Alt+Enter`
  (`geet.stage.selectedRanges`).
- **Blame gutter click** equals `geet.blame.showDiff` /
  `geet.blame.revealCursorCommit` from the palette.
- **Log toolbar chips** (Branch/User/Date/Path pickers) are buttons in the
  webview tab order; `geet.log.setFilter` also accepts a filter via the
  extension API.

## Optional IntelliJ keymap (`geet.keymap.intellij`)

Set `"geet.keymap.intellij": true` to enable an IntelliJ-IDEA-flavored
binding set (all gated on the setting — off by default):

| Key | IntelliJ action | Geet command |
| --- | --- | --- |
| `Ctrl+K` (`Cmd+K`) | Commit… | `geet.commit` — what the Commit window lists: with repositories picked in the Repositories panel, those alone (POST-P14ce, D45) |
| `Ctrl+Shift+K` (`Cmd+Shift+K`) | Push… | `geet.push.dialog` |
| `Ctrl+T` (`Cmd+T`) | Update Project | `geet.update.dialog` |
| `Alt+9` (`Cmd+9`) | Git tool window | `geet.log.focus` |
| ``Alt+` `` (`Ctrl+V`) | VCS Operations Popup | `geet.operationsPopup` |
| `Ctrl+Alt+N` (`Cmd+Alt+N`) | New Branch… | `geet.branch.new` |
| `F2` | Rename branch (in the Repositories view) | `geet.branches.rename` |
| `Ctrl+Alt+Z` (`Cmd+Alt+Z`) | Rollback | `geet.rollbackFile` (active file) |
| `F7` / `Shift+F7` | Next / Previous Difference | `geet.diff.nextChange` / `prevChange` (Geet diffs only) |

**Known conflicts when enabled** (deliberate — this is what "IntelliJ
flavor" means; disable the setting to restore the defaults):

- `Ctrl+K` shadows VS Code's chord prefix (e.g. `Ctrl+K Ctrl+S`). The
  binding is suppressed while the terminal has focus.
- `Ctrl+Shift+K` shadows *Delete Line*; `Ctrl+T` shadows *Go to Symbol in
  Workspace* (IntelliJ users expect these keys for VCS, and both remain
  reachable via the palette).
- `F7`/`Shift+F7` are shared with the merge tri-editor (same IntelliJ
  meaning: next/previous difference) and with VS Code's *Go to Next Symbol
  Highlight*. Each binding is `when`-scoped — the diff one requires
  `geet.diff.active`, the merge one `geet.merge.triEditorActive` — so
  only one is ever live, and neither fires in an ordinary editor.

**Walking a commit:** in a diff opened from a list of files, VS Code's own ↓
button and `Alt+F5`, like `F7` here, walk into the next file IntelliJ-style. The
first press at the last change shows *Press again to go to the next file* and
which file that is, the second press goes there, and the end of the last file
stops rather than wrapping (deviation D20). Every other diff keeps VS Code's
behaviour, and `geet.diff.goToNextFileAfterLastChange` turns this off.

Both open the P13 dialogs rather than acting silently, matching IntelliJ. The
no-questions `geet.pull` is still in the palette; the no-questions push is not
since POST-P14ao — IntelliJ has no Push without its dialog — and
`Ctrl+T` becomes a direct action once you choose *Don't Ask Again* on an update's
result (restore the question with **Geet: Update Project Strategy…**).
**Geet: Update Project Without Fetching…** (`geet.update.withoutFetch`) has no
default key; bind one if you use it often. A repository's own update, **Update
Repository…** (`geet.update.repository`), is on its menu and not in the palette;
**Update Repository Without Fetching…** (`geet.update.repositoryWithoutFetch`) is in no
menu since POST-P14eh (the Repositories panel's `⋯` has it for the repository picked), but
can still be bound. A key bound to either asks which repository, the open file's first.

## Webview-internal keys

The log and rebase webviews implement roving-tabindex lists (one `Tab` stop;
arrows move within):

**Commit window (`geet.commit` view)**

| Key | Action |
| --- | --- |
| `←` / `→` / `Home` / `End` (tab strip) | move between Commit, Shelf and Stash |
| `Tab` | tab strip → toolbar (one stop; `←`/`→` move along it to `⋯`, which holds the actions that do not fit on the row) → change tree → the divider → the Amend row → message box → Commit and its ▾ |
| `Space` (change tree) | tick or untick the row; on a row of a selection of several, all of them: any unticked, all ticked, else all unticked (IntelliJ's change tree, POST-P14cf) |
| `Ctrl+A` (`Cmd+A`) (change tree) | select every row (POST-P14cf) |
| `Space` (the box before `N of M files`) | tick every change the list shows, or untick them all when all are ticked (POST-P14cf) |
| `↑` / `↓` (the divider above the Amend row) | make the message box a line taller / shorter (POST-P14ca) |
| `Home` / `End` (divider) | as tall as three rows of the list allow / one line |
| `Enter` / `Space` (divider) | back to the box's first 3 lines, as a double-click does |
| `Enter` (the ▾ beside Commit) | its menu: Commit, Commit and Push… |

**Git log (`geet.log` view)**

| Key | Action |
| --- | --- |
| `↑` / `↓` / `PageUp` / `PageDown` / `Home` / `End` | move through commits (virtualized, 100k-safe) |
| `Enter` / `Space` | open commit details |
| `Ctrl+C` (`Cmd+C`) | copy selected revision number(s) |
| `Ctrl+Click` (`Cmd+Click`) | add or remove one commit from the selection |
| `Shift+Click` / `Ctrl+Shift+Click` | select the run from the anchor / add it to the selection |
| `Shift+↑` / `Shift+↓` / `Shift+PageUp` / `Shift+PageDown` / `Shift+Home` / `Shift+End` | grow or shrink the selected run from the anchor |
| `Ctrl+A` (`Cmd+A`) | select every loaded commit |
| `Tab` | filter chips → search box → regex/case toggles → Graph Options → list |
| `Enter` / `Space` (Graph Options) | open its menu; `↑`/`↓` move over the rows (the Sort and Options captions are skipped), `Enter` ticks one |
| `←` / `→` / `Home` / `End` (tab strip) | move between Log, Console, Worktrees and the extra Log tabs |
| `Shift+F10` / context-menu key (tab strip) | the tab menu: Close Tab · Close Other Tabs · Close All Tabs — the keyboard's way to close a tab |
| Middle-click (tab strip) | close an extra Log tab |
| Drag / double-click (a column's left border) | resize a column / fit it to its content again. Pointer-only: a width is cosmetic, and the columns themselves are switched from Presentation Settings ▸ Columns (keyboard-reachable) or the `geet.log.columns.*` settings |

**Repositories and Branches panels (`geet.repositoryList` and `geet.branches`; one panel until POST-P14co)**

| Key | Action |
| --- | --- |
| `↑` / `↓` / `PageUp` / `PageDown` / `Home` / `End` | move through the panel's rows |
| `↑` (at the top of either panel's list) | back to its filter |
| `←` / `→` (on the tabs) | switch between Recent, Local, Remote and Tags, round the ends |
| `→` / `←` | open / close a remote or a folder; on a branch, open / close its card |
| `Enter` / `Space` | open or close a folder, or a branch's card (a click only selects a branch; a double-click or its chevron opens the card); on a repository, show only its branches (`Ctrl+Enter`: add it to what is shown; a double-click, or the row's **Show Branches**, also opens the Branches panel with the keyboard in its filter) |
| `Escape` (card open) | close the branch's card, the row keeping the focus |
| `Tab` (card open) | into the card's buttons |
| `Shift+F10` / context-menu key | the focused row's menu; on a repository in the Repositories panel, it picks the repository first unless it is one of those picked, as a right-click does (POST-P14ei) |
| `F2` / `Delete` | rename / delete the focused local branch (one repository) |
| any letter, `Ctrl+F` | start filtering, in the panel's own filter: the repositories in the Repositories panel (POST-P14cp), the branches in the Branches panel |
| `↓` / `Enter` / `Escape` (Branches panel's filter) | into the list / open the first match / clear the filter, then back to the row left |
| `↓` / `Enter` / `Escape` (Repositories panel's filter) | to the first match / show the first match alone, the keyboard on its row (a second `Enter` keeps it so) / clear the filter, then back to the row left |
| `@` (filter, several repositories) | open the list of repositories to pick, narrowed by what follows (POST-P14co) |
| `↓` / `↑` / `Enter` / `Escape` (`@` list open) | move the highlighted repository, round the ends / tick it and close the list / close it; a click ticks and leaves it open |
| `Enter` / `Escape` (New Branch form) | create / cancel |

The panels fold, resize and move as VS Code's views do, with VS Code's own keys.

**History panel (`geet.branchHistory`, POST-P14en)**

| Key | Action |
| --- | --- |
| `↑` / `↓` / `PageUp` / `PageDown` / `Home` / `End` | move through the rows |
| `→` | unfold a commit (its files), a merge (the commits it brought in) or the incoming row; on one unfolded, step into it |
| `←` | fold the row; on a row inside another, step out to it |
| `Enter` / `Space` | what a click does: fold or unfold; on a file, open its diff with the keyboard in the diff (a click keeps it in the panel); on the divider, pick another base |
| any letter, `Ctrl+F` (`Cmd+F`) | show the filter and type in it (POST-P14eu) |
| `Enter` / `↓` (filter) | to the first commit found, without waiting for the search / into the list |
| `@` (filter) | list the authors: `↑` / `↓` move, `Enter` ticks and closes, `Escape` closes and leaves what was typed as text |
| `Backspace` (empty filter) | take off the last author |
| `↑` on the first row, while the filter shows | back to the filter |
| `Escape` (filter, or the list while it shows) | close the filter; the list goes back to where it was, or stays on the commit gone to |

**Push dialog**

| Key | Action |
| --- | --- |
| `↑` / `↓` / `PageUp` / `PageDown` / `Home` / `End` | move through the repositories and commits; with `Shift`, select the run |
| `Ctrl+Click` / `Shift+Click`, `Ctrl+A` | select several commits — the changes show all of theirs |
| `→` / `←` | open / close a repository (several repositories); on a commit, back to its repository |
| `Space` | tick or untick the selected rows' repositories |
| `F2` | edit the selected repository's target branch |
| `Alt+F2` | `Edit all targets` (several repositories) |
| `Enter` / `Escape` (editing) | apply / cancel the target; with the suggestions open, pick one / close them |
| `↓` / `↑`, `Ctrl+Space` (editing) | open and move through the suggestions |
| `Enter` | Push |
| `Ctrl+D` / `F4` (changes) | Show Diff / Edit Source |
| `Escape` | close the dialog |

**Interactive rebase editor**

| Key | Action |
| --- | --- |
| `↑` / `↓` | move focus through plan rows |
| `Alt+↑` / `Alt+↓` | reorder the focused row |
| `p` / `r` / `s` / `f` / `d` | set action: pick / reword / squash / fixup / drop |
| `Enter` / `F2` | edit message (reword/squash rows) |
| `Ctrl+Enter` / `Escape` | commit / cancel the message edit |

**Merge tri-editor** — see the default bindings above (`F7`, `Alt+Enter`,
`Ctrl+Alt+Enter`); all three panes are ordinary editors, so VS Code's own
editor navigation applies.

**Connected merge editor** (POST-P14dm) — a webview, so its keys are its own:

| Key | Action |
| --- | --- |
| `F7` / `Shift+F7` | next / previous change still to deal with, wrapping |
| `Ctrl+Alt+Enter` | Apply |
| `Alt+Enter` in a side pane | take that side's change under the caret |
| `Ctrl`+click on a conflict's `»` `«` or `✕` | resolve the whole conflict with that one action |
| `Ctrl+Z` / `Ctrl+Y` | undo / redo: typed text, applies and ignores alike |
| `Ctrl+F` | find in the pane with the caret |

The panes are Monaco editors with its default keys: the user's own keybindings and
editor extensions do not apply there (D52). The palette's merge commands (`Apply Merge
Result`, `Next Conflict`, `Apply Non-Conflicting Changes: …`, the magic wand) act on the
connected editor while its tab is the active one.

## Accessibility provisions

- **Roving tabindex** in all virtualized lists (`VirtualList`, rebase plan):
  `role="listbox"`/`option`, `aria-posinset`/`aria-setsize` so screen readers
  report "n of 100000" without the DOM holding 100k rows.
- **Screen-reader labels on graph rows**: each log row carries
  `aria-label="commit <subject> by <author>, <relative date>, branch <refs>"`
  (the canvas graph itself is `aria-hidden` — it is a visual duplicate of
  the row/ref data).
- **`aria-live` regions** for async loads: the log announces
  "Loading commits…" → "N commits loaded(, end of history)"; the rebase
  editor's execution log is `aria-live="polite"` and its pause/error banners
  are `role="alert"`.
- **Focus visibility**: global `:focus-visible` outline using
  `--vscode-focusBorder` in every webview.
- **High contrast / forced colors**: webviews use `--vscode-*` variables
  exclusively (no hardcoded chrome colors); a `forced-colors: active` block
  maps selected/toggled states to `SelectedItem`/`SelectedItemText` system
  colors so Windows High Contrast themes stay legible.
- **Reduced motion**: `prefers-reduced-motion: reduce` disables all webview
  transitions/animations and forces instant scrolling.
- **Color-blind-safe graph**: `"geet.log.graphPalette": "colorBlind"`
  switches the commit graph and ref chips to the Okabe–Ito palette
  (distinguishable under deutan/protan/tritan vision), with separate
  light/dark ramps for contrast. Applies live on settings change.

## Manual audit checklist (2026-07-16)

- [x] Log webview: complete tab order (chips → search → toggles → sort → list → details panel)
- [x] Log list: roving tabindex, `aria-posinset/setsize`, per-row `aria-label` (IntelliJ wording)
- [x] Log async loads announced via `aria-live=polite` (Playwright-asserted)
- [x] Rebase webview: roving tabindex, reorder/action/edit fully keyboard-driven, `aria-live` log, `role=alert` banners
- [x] Merge tri-editor: `F7`/`Shift+F7`/`Alt+Enter`/`Ctrl+Alt+Enter` cover next/prev/accept/apply
- [x] Diff editors: stage/unstage/revert selected ranges have keybindings or palette commands
- [x] Focus-visible outlines in all webviews (`--vscode-focusBorder`)
- [x] `forced-colors` (Windows High Contrast) block added; webviews use theme variables only
- [x] `prefers-reduced-motion` respected (no webview animations remain)
- [x] Color-blind-safe palette setting end-to-end (setting → host → canvas + chips, live update)
- [x] Every mouse affordance has a command-palette route; no mouse-only feature found in the audit
- [x] IntelliJ keymap set shipped behind `geet.keymap.intellij`

## Keyboard-only walkthrough (test notes, 2026-07-16)

Recorded against a local fixture repo (no mouse, Windows 11, NVDA
sanity-spot-checks on the log list). "Clone" is exercised as `git init` +
fixture commits since this project performs no remote operations
(see PHASE-10 Deviations).

1. **Open repo** — `Ctrl+K Ctrl+O` → type path → `Enter`. Geet activates;
   SCM view reachable via `Ctrl+Shift+G`.
2. **Branch** — `Ctrl+Shift+P` → "Geet: New Branch" → name → `Enter`.
   Status bar updates announced.
3. **Edit** — open file (`Ctrl+P`), edit, save. Dirty badge appears in SCM.
4. **Resolve conflict** — merge a conflicting fixture branch (palette →
   "Geet: Checkout", then merge); conflict editor opens via the SCM item
   (`Ctrl+Shift+G`, arrows, `Enter`); `F7` to first conflict, `Alt+Enter`
   accepts the focused side, `Shift+F7` back to verify, `Ctrl+Alt+Enter`
   applies the result.
5. **Commit** — `Ctrl+Shift+G`, `Tab` to the message box (or `Ctrl+K` with
   the IntelliJ keymap enabled), type message, `Ctrl+Enter` commits.
   `Ctrl+Up` recalls message history.
6. **Log** — `Ctrl+Alt+G F` reveals the log with the search box focused;
   type to filter; `Tab` to the list; arrows/`PageDown` navigate (screen
   reader reads "commit <subject> by <author>…"); `Enter` opens details;
   `Ctrl+C` copies the revision.
7. **Rebase** — palette → "Geet: Interactive Rebase…" → pick base via
   quick-pick; in the editor: arrows to a row, `r` + `Enter` to reword,
   `Alt+↓` to reorder, `Tab` to Start, `Enter`. Progress announced via the
   live-region log.

Result: every step completed without a pointing device.

**HC screenshots**: the acceptance criterion says "HC screenshots attached
to PR" — this project has no remote and no PRs (project-owner decision, see
`docs/plan/PHASE-10-hardening-release.md` → Deviations). Verified locally
instead by switching to the "High Contrast" and "High Contrast Light" themes
plus Windows Contrast Themes (forced-colors) and walking the log/rebase/merge
surfaces; no illegible or invisible states found.
