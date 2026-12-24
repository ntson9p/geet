# Parity audit — Tier 1 close (P13-T9), updated at P14-T8

Scored against the **rewritten** [FEATURES.md](../FEATURES.md) (P13-T9) and the inventory in
[intellij-gap-analysis.md](intellij-gap-analysis.md) §3. It replaces the 2026-07-16 audit,
which signed off line-by-line against the *old* FEATURES.md — a contract that specified
capabilities without containers, so its ✅ marks were accurate as "matches the spec" and
misleading as "matches IntelliJ".

**What changed in the method.** Every row below is scored on **shape *and* behaviour**: which
container it lives in, which toolbar or menu reaches it, and what it does. A feature that works
but sits in the wrong kind of surface scores 🟡, not ✅. That rule is the whole point of this
rewrite — it is what the previous audit could not express.

Legend: **✅** shipped, shape and behaviour · **🟡** shipped, shape differs (each one is
registered in [deviations.md](deviations.md)) · **❌** absent · **⏭️** intentionally unshipped.

**Verification base (2026-08-24, after Phase 14):** 713 unit tests, 231 integration tests
(+2 pending), 198 Playwright webview tests (+3 skipped), §13 perf budgets green
(`docs/perf.md`) including the new change-bar recompute bound. One known-red integration
assertion is documented in `docs/plan/NIGHTLOG-2026-08-23.md` (a 500 ms stash-view latency
bound that this machine now straddles, most recently at 504 ms); it is a budget question for
the owner, not a product defect. CI matrices are authored but have never executed — no remote
(PHASE-10 deviations).

**Phase 14 changed the containers, so re-read the shape column.** Geet no longer registers
a `vscode.scm` SourceControl, contributes no `scm/*` menus, and hosts its views in its own
activity-bar container. Rows that previously scored ✅ *because* they sat in VS Code's SCM
surfaces now score ✅ on Geet's own, and the gutter rows moved from "VS Code's quick diff"
to Geet's own bars and popup. New deviations D18–D22 cover what that cost.

**Where owning the implementation is strictly better.** VS Code's built-in git extension
serves **no** quick diff and **no** file decorations for repositories under a Windows 8.3 short
path (`C:\Users\ADA~1.LOV\…`) — silently, while still showing the branch in the status bar.
Geet is immune: `src/core/util/paths.ts` canonicalizes both sides before comparing, a rule
established in P0 and now load-bearing for the change bars. Found while building P14-T3.

---

## Headline

| | 2026-08-20 | 2026-08-23 |
| --- | --- | --- |
| ❌ absent | 122 | **79** |
| 🟡 partial | 36 | **33** |
| ✅ at parity | 75 | **118** |

Counted the same way, over the same inventory (`intellij-gap-analysis.md` §3). The remaining
❌ is dominated by two deliberate exclusions — the Differences Viewer (D1) and provider
integrations (D11) — plus IntelliJ-platform features with no VS Code analogue.

---

## §1 Global UI & editor integration

| FEATURES.md item | Status | Shipped as / evidence |
| --- | --- | --- |
| Gutter line tracking, bars track the index live | ✅ | P14-T3 `ChangeBarsController` — Geet-painted decorations against the index or HEAD, invalidated on every status move; `phase14` integration asserts the exact painted rows |
| Hunk actions from the gutter popup | 🟡 | P14-T3 `changePopup`: previous text + Rollback / Stage / Commit View / ↑ ↓, Geet's own content. Opens from `Ctrl+Alt+G H` (hover opt-in via `geet.changeBars.hoverActions`, off by default — POST-P14aa) rather than by clicking the bar — decorations expose no click handler (**D19**) |
| Next/previous change walks into the next file | ✅ | P14-T7 `navigationStep` + `diffSession`: IntelliJ's two-stage gesture and tooltip on VS Code's own ↑ ↓ and `Alt+F5`, asserted end to end over a commit diff and asserted never to wrap. Four small differences (**D20**) |
| Differences Viewer toolbar controls | 🟡 | P14-T7 Route A: side-by-side/inline, ignore whitespace, collapse unchanged, scoped to Geet's diffs. The renderer stays VS Code's, so per-change apply arrows and highlight granularity remain out (**D1**, narrowed) |
| Blame: author · date · sha per line, toggleable | ✅ | `geet.blame.toggle` (`Ctrl+Alt+G B`), inline decorations, `blame --incremental` |
| Blame age heat-map | ✅ | `geet.blame.heatmap` — the cell background on a five-step ramp of contributed colours, newest strongest, ranked within the file as IntelliJ's "Order" mode does. `ageStep` unit-tested; the decoration path benchmarked (`blameAnnotate5k`) |
| Click a blame annotation → the commit in the log | ✅ | `geet.blame.revealCursorCommit` |
| VCS status widget: branch + ahead/behind + fetch spinner | 🟡 | `StatusBarController` — status bar, not a top toolbar (**D4**) |
| Widget click opens the Branches popup | ✅ | `geet.branches.open` |

## §2 Branch management (the popup as an action hub)

| FEATURES.md item | Status | Shipped as / evidence |
| --- | --- | --- |
| Native popup with type-ahead over branches **and actions** | ✅ | P13-T5 `branchesPopup.ts`; `phase13branches` asserts `merge` finds an action |
| Top-level verbs first (Update/Commit/Push/New Branch/Checkout Revision) | ✅ | `HUB_VERBS`; test asserts they precede every branch row |
| Sections Current/Favorites/Recent/Local/Remote-per-remote/Tags | ✅ | `buildPopupItems` |
| Folder rows folding a prefix | ✅ | drill-in with `‹ Back` and a breadcrumb title |
| Typing searches flat across every level | ✅ | folders collapse while filtering — pinned by test |
| Header: new branch · fetch · incoming/outgoing toggle · gear | ✅ | P13-T5 |
| `›` per-row submenu, full reference list, names interpolated | ✅ | `branchActions.ts` → popup, tree view, log pane |
| Irrelevant submenu items hidden, not disabled | ✅ | asserted across local / remote / tag / current |
| **`Merge 'X' into '<current>'` reachable without dragging** | ✅ | `geet.branch.mergeIntoCurrent`; real merge asserted from the command |
| `Rebase '<current>' onto 'X'` | ✅ | `BranchOps.rebaseCurrentOnto` |
| `Pull into '<current>'` | 🟡 | merge variant only; no rebase variant |
| `New Worktree from 'X'…` | ✅ | → P13-T6 dialog |
| Smart Checkout | ✅ | `smartCheckout.ts`, conflicts routed into the merge flow |
| In-place collapsible tree | 🟡 | drill-in instead — `QuickPick` cannot render a tree (**D5**) |

## §3 Commit lifecycle (commit tool window)

| FEATURES.md item | Status | Shipped as / evidence |
| --- | --- | --- |
| One tool window with `Commit \| Shelf` tabs, first in the Geet container | ✅ | P11-T2 `geet.commit` webview; moved out of VS Code's SCM container by P14-T1 |
| Toolbar strip (refresh, rollback, diff, shelve, preview, expand/collapse) | ✅ | P11-T2 |
| Folder rows with single-child chains collapsed | ✅ | `treeModel.buildTree` |
| Tri-state checkboxes on group, folder and file rows | ✅ | P11-T2/T3 — impossible in `TreeView` |
| Unversioned files tickable | ✅ | P11-T3 |
| The changes tree's one context menu (`ChangesViewPopupMenu`), acting on every file under the node | 🟡 | POST-P14bf: Unversioned Files rows offer Add to VCS and Move to Another Changelist… (adding to VCS in the list picked, as `MoveChangesToAnotherListAction` does) and no changelist actions; folder rows offer Add to VCS · Open Changes · Move · Roll Back… · Add to .gitignore; a repository row Add to VCS and Move. POST-P14bq: file and folder rows also have Reveal in File Explorer (Reveal in Finder, Open Containing Folder), which IntelliJ's tree lacks (**D41**). Not offered: Delete, Create Patch, Copy as Patch, Commit… on a selection |
| Per-change inclusion with `N differences, M included` | ✅ | P11-T3 `InlineDiff`; stale selections fall back loudly |
| Message editor with history, template, amend | ✅ | P11-T4 |
| Options gear: author, sign-off, deferred checks | ✅ | P11-T5 |
| Commit checks (reformat, imports, cleanup, analyze, TODO) | 🟡 | no IntelliJ inspection *profiles* — no analogue (**D7**) |
| IME composition in the message editor | 🟡 | event contract covered; **needs one manual pass on a real OS IME** |
| Multi-root: one gesture commits every repository with ticked changes | ✅ | `runCommitAcross` — one message, one commit each, stopped at the first refusal with a report; the button names its targets. Amend stays single-repo and asks first. Was a silent single-repo commit until this fix |
| Multi-root: one `Changes` / `Unversioned Files` with repository rows beneath | ✅ | `assembleCommitTree` merges the same changelist across repositories; actions on a merged row fan out, repository rows keep the scoped ones. A repository row wears its root colour (`rootColorIndices`, the log's `Roots` and the Repositories panel), a filled square with a plain name, then its file count and its current branch in a tinted label, as IntelliJ's `RepositoryChangesBrowserNode` (`appendCurrentBranch`); it had worn its files' status colour, like a folder |
| View Options › Group By (`ChangesView.ViewOptions`), offered with several roots | 🟡 | The eye before Expand all, shown only with several repositories, as IntelliJ's Repository toggle is. It chooses **Changelist › Repository** (IntelliJ's shape, the default) or **Repository › Changelist** (Geet's own) instead of toggling Directory and Repository: Geet always groups by both (**D37**). Saved for the workspace in `geet.commit.groupBy`; a switch keeps the selection, the keyboard's row and the scroll place |
| Multi-root: a changelist is one project-level object | 🟡 | storage stays per repository. The two well-known buckets merge by id (exact); user lists merge by **name**, and the active-list flag stays per repo (**D23**) |

## §4 Git log & history (Git tool window)

| FEATURES.md item | Status | Shipped as / evidence |
| --- | --- | --- |
| Bottom tool window with `Log \| Console` tabs | ✅ | P12-T1, P12-T8 |
| Compare with Current as a log of both branches; Show Files Diff and Show Diff with Working Tree as a list whose files a diff walks | ✅ | POST-P14av; one table rather than two logs, no Swap or Get from Branch yet (**D36**) |
| More than one Log tab: `+`, filter-made titles, `×` and the tab menu; File History / Compare / Show in Log in tabs of their own | ✅ | POST-P14aj; Console and Worktrees cannot close (**D33**) |
| Four panes in persisted splitters, each with a toolbar | ✅ | P12-T1/T2/T3 |
| Branches pane + vertical icon rail | ✅ | P12-T2 |
| Graph, 100k commits, filters, search, Graph Options (By Commit Date / Topologically = IntelliSort, First Parent, No Merges) | ✅ | P4 + P12-T5 + POST-P14ak; perf-gated |
| Presentation & highlight menus | 🟡 | *Presentation Settings* (eye) holds **Compact References View**, **Tag Names**, **References on the Left** and **Columns** (2026-11-01), after Geet's own **Graph** toggle (2026-11-07), and Geet's own **Branch Names** (2026-12-24); *Highlight my commits* is a toolbar toggle and the other highlight modes are absent. *Collapse linear branches* / *Show long edges* need whole-graph edge spans the row-local model cannot give (recorded in PHASE-12). Corrected 2026-10-31: this row used to credit P12-T5 with both menus, which it never shipped |
| Branches Pane Settings · Show Tags | ✅ | The rail's gear; `geet.branches.showTags`, shared with the Branches popup, the sidebar's Repositories panel and the branch trees, as IntelliJ's Show Tags is |
| Go to Hash / Branch / Tag | ✅ | P12-T4 |
| Commit context menu (28 items) | ✅ | P12-T7 — incl. fixup/squash, push-all-up-to-here, reset **Keep**, show-repo-at-revision |
| Changed Files pane with counts, status colors, toolbar | ✅ | P12-T3 |
| Console tab: every git command, redacted | ✅ | P12-T8; read-only by design (**D10**) |
| `Repository` / `Incoming` / `Update Info` tabs | 🟡 | Update Info replaced by a result notification (**D9**); the other two absent |

## §5 Merge & conflict resolution

| FEATURES.md item | Status | Shipped as / evidence |
| --- | --- | --- |
| `Files Merged with Conflicts` gate, tree view retained | ✅ | P13-T8; once per session, `geet.merge.conflictsDialog` to disable |
| Three panes, centre a real editor | ✅ | P6-T3 `TriMergeEditor` — **a win over a webview** (**D14**) |
| `Apply non-conflicting changes` Left · All · Right | ✅ | P13-T8; Left/Right act on the conflict blocks (**D17**) |
| Live counter `No changes. N conflicts.` | ✅ | P13-T8, in the status bar |
| Per-side `Show Details` | ✅ | P13-T8 — sha · author · date · subject |
| `Accept Yours` / `Accept Theirs` as explicit verbs | ✅ | toolbar + tree, distinct from the applies |
| Magic Wand rule cascade | ✅ | P6-T5, property-tested against real git |
| Chevrons, F7 navigation, sync scroll, undo | ✅ | P6-T4 |
| Pane headers naming the actual refs | 🟡 | titles are `(Yours)`/`(Theirs)`; the refs are one click away in Show Details |

## §6 Stash & shelve

| FEATURES.md item | Status | Shipped as / evidence |
| --- | --- | --- |
| Stash **tab in the Commit tool window**, create/apply/pop/drop/clear/branch | ✅ | P7 engine + POST-P14l tab; the P7 tree view stays off behind `geet.sidebar.extraViews` |
| `Combine stashes and shelves in one tab` | ✅ | POST-P14l `geet.stash.combineWithShelf`, off by default as in IntelliJ |
| `Stash Changes` dialog with `--keep-index`, `--all`, `--staged` | ✅ | P13-T4; `--staged` gated on git ≥ 2.35 with the reason stated |
| `Unstash` dialog: list, pop, reinstate index, changelist, inline diff | ✅ | P13-T4 |
| Shelf outside `.git`, Shelf tab, partial shelve, import/export | ✅ | P7 + P11-T6/T7 |
| Silent shelve/unshelve shortcuts, Recently Deleted node | ❌ | IntelliJ-platform conveniences; not planned |

## §7 Provider integrations

| FEATURES.md item | Status | Shipped as / evidence |
| --- | --- | --- |
| Pull requests, in-IDE review, CI status, remote actions | ⏭️ | **Skipped by owner decision** (**D11**). No account, no network calls of any kind |

## §8 Local History

| FEATURES.md item | Status | Shipped as / evidence |
| --- | --- | --- |
| `Show History` opens the view on demand, not a standing pane | ✅ | POST-P14m; `geet.history.show` reveals the hidden view, as IntelliJ's Show History opens its window (**D26**) |
| Snapshot before every destructive operation | ✅ | P9-T2; table-driven coverage test over `SNAPSHOT_LABELS` |
| Byte-exact restore, paranoia snapshot, undo restore | ✅ | P9-T3 |
| Dangling-commit recovery from the reflog | ✅ | P9-T4; POST-P14dp: warns only when work was lost (commits no ref holds, changes no stash took), in plain words, `geet.localHistory.warnAfterExternalLoss` |
| Save-centric timeline (every save, refactoring, test run) | 🟡 | operation-centric by default; save snapshots opt-in (**D12**) |

## §9 Dialogs, popups, action hub

| FEATURES.md item | Status | Shipped as / evidence |
| --- | --- | --- |
| Push · Update Project · Merge · Rebase · Reset · Rollback | ✅ | P13-T1…T3 |
| Cherry-pick · Stash · Unstash · Apply Patch · Clone · Manage Remotes | ✅ | P13-T4 — `Manage Remotes` had **no command at all** before |
| "Modify options" pattern with reasons for rejected combinations | ✅ | `ModifyOptions.tsx`; un-ticking clears the flag |
| Every dialog previews the exact command it runs | ✅ | one argv builder imported by both halves |
| VCS Operations Popup on `` Alt+` `` | ✅ | P13-T7, enumerated from the registries |
| Dialogs are OS-modal | 🟡 | focus-trapped editor-area panels — VS Code has no modal webview (**D2**) |

## §10 Worktrees

| FEATURES.md item | Status | Shipped as / evidence |
| --- | --- | --- |
| Worktrees **tab in the Git tool window**: path, branch, Locked/Prunable | ✅ | POST-P14k; the P13-T6 tree view stays off behind `geet.sidebar.extraViews` |
| New Worktree dialog (existing / new-from / detach, location, options) | ✅ | P13-T6 |
| Open · Remove · Lock · Unlock · Prune | ✅ | P13-T6; dirty removal refused with git's reason |
| Lock/prunable reported by the porcelain | 🟡 | derived from disk on git < 2.36 (**D16**) |

---

## What is still open, and why

| Area | Why |
| --- | --- |
| **Differences Viewer** (S5) | VS Code exposes no API to put controls inside a diff editor. Tier 2; routes A/B/C costed in `deviations.md` (**D1**) |
| **Provider integrations** | Owner decision, standing constraint (**D11**) |
| Graph *Collapse linear branches* / *Show long edges* | Needs whole-graph edge spans; the row-local model exists to hold the 100k-commit perf budget |
| IntelliJ-platform features | Inspection profiles, run configurations before commit, rearrange/copyright, directory-mapping settings — no VS Code analogue |
| Long tail of conveniences | Silent shelve shortcuts, multi-select batch branch ops, protected branches, unshallow, clipboard patches |

Nothing in this table is a regression, and nothing here is claimed as parity elsewhere in the
documentation. Anything not in `deviations.md` is a gap, not a decision.
