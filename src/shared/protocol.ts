/**
 * Host ⇄ webview RPC protocol (master §8). Single source of truth compiled
 * into both the extension host and every webview bundle. No `any` (lint-
 * enforced). Every request must be idempotent or guarded — webviews reload
 * and re-send pending requests on rehydrate.
 */

// The P13 dialogs' option shapes live with their argv builders (which are
// vscode-free and unit-tested); importing the types here keeps one definition
// instead of a hand-mirrored copy that can drift from what actually runs.
import type { CherryPickOptions } from '../scm/dialogs/cherryPickArgs';
import type { CloneOptions } from '../scm/dialogs/cloneArgs';
import type { MergeOptions } from '../scm/dialogs/mergeArgs';
import type { RebaseOptions } from '../scm/dialogs/rebaseArgs';
import type { ResetMode } from '../scm/dialogs/resetArgs';
import type { RollbackKind } from '../scm/dialogs/rollbackPlan';
import type { StashPushArgsOptions } from '../scm/dialogs/stashArgs';
import type { NewWorktreeOptions } from '../branches/worktreeArgs';
import type { OpenChunk } from '../merge/chunks/chunkModel';
import type { TrackedBranch } from './trackedBranch';

export type {
  CherryPickOptions,
  CloneOptions,
  MergeOptions,
  NewWorktreeOptions,
  RebaseOptions,
  ResetMode,
  RollbackKind,
  StashPushArgsOptions,
};

export const PROTOCOL_VERSION = 1 as const;

export interface RpcError {
  code: string;
  message: string;
}

export type Msg =
  | { v: 1; id: string; kind: 'req'; method: string; params: unknown }
  | { v: 1; id: string; kind: 'res'; result?: unknown; error?: RpcError }
  | { v: 1; id: string; kind: 'evt'; method: string; params: unknown };

export function isMsg(x: unknown): x is Msg {
  if (typeof x !== 'object' || x === null) return false;
  const m = x as Record<string, unknown>;
  if (m['v'] !== PROTOCOL_VERSION) return false;
  if (m['kind'] === 'req' || m['kind'] === 'evt') {
    return typeof m['id'] === 'string' && typeof m['method'] === 'string';
  }
  if (m['kind'] === 'res') {
    return typeof m['id'] === 'string';
  }
  return false;
}

/** Host→webview event fired when a hidden/restored view should rehydrate. */
export const EVT_REHYDRATE = '$rehydrate';

/** Built-in demo methods (P0-T9 acceptance surface). */
export const DEMO_METHODS = {
  echo: 'demo/echo',
  rows: 'demo/rows',
} as const;

// ---------------------------------------------------------------------------
// Webview dialogs (P11-T1) — the frame contract every P11-P13 dialog speaks
// ---------------------------------------------------------------------------

/**
 * Structurally identical to `core/patch/patchBuilder.LineChange`, so a change
 * list crosses the RPC boundary without mapping. Kept declared here because
 * webviews may not import from `src/core`. 1-based; `originalEndLineNumber`
 * of 0 marks an insertion, `modifiedEndLineNumber` of 0 a deletion.
 */
export interface LineChangeDto {
  originalStartLineNumber: number;
  originalEndLineNumber: number;
  modifiedStartLineNumber: number;
  modifiedEndLineNumber: number;
}

// ---------------------------------------------------------------------------
// Commit tool window (P11-T2) — host ⇄ webview DTOs
// ---------------------------------------------------------------------------

export interface CommitChangeDto {
  /** Repo-relative, forward slashes — the identity for checked/selected sets. */
  path: string;
  /** Two-char porcelain code (`M.`, `.M`, `??`, `R.`, `UU`). */
  code: string;
  /** Coarse class driving the row colour. */
  kind: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'conflicted';
  checked: boolean;
  origPath?: string;
  /**
   * P11-T3: only some of this file's changes are included. Absent means the
   * whole file, which is the case for all but a handful of rows — computing it
   * requires a diff per file, so the host ships it only where one exists.
   */
  partial?: { total: number; included: number };
}

/**
 * The Unversioned Files bucket's group id. It lives here rather than beside the
 * changelist service because the webview has to recognise the bucket too — it
 * merges the same changelist across repositories, and the two well-known
 * buckets merge by id where user-created lists can only merge by name.
 * `changelistService.UNVERSIONED_ID` re-exports this so there is one literal.
 */
export const UNVERSIONED_GROUP_ID = '__unversioned__';

/**
 * POST-QA F5: the staging paradigm's groups — IntelliJ's staging-area nodes.
 * A file staged in part is in both Staged and Unstaged; nothing is ticked, a
 * file is in the commit by being staged.
 */
export const STAGED_GROUP_ID = '__staged__';
export const UNSTAGED_GROUP_ID = '__unstaged__';
export const CONFLICTS_GROUP_ID = '__conflicts__';

/** Which half of the index a staging-mode row stands for. */
export type StagingSide = 'staged' | 'unstaged' | 'unversioned' | 'conflicted';

export const STAGING_SIDES: readonly StagingSide[] = ['staged', 'unstaged', 'unversioned', 'conflicted'];

const SIDE_BY_GROUP: ReadonlyMap<string, StagingSide> = new Map<string, StagingSide>([
  [STAGED_GROUP_ID, 'staged'],
  [UNSTAGED_GROUP_ID, 'unstaged'],
  [UNVERSIONED_GROUP_ID, 'unversioned'],
  [CONFLICTS_GROUP_ID, 'conflicted'],
]);

/** The half a staging-mode group stands for; undefined for a changelist. */
export function stagingSideOf(groupId: string | undefined): StagingSide | undefined {
  return groupId !== undefined ? SIDE_BY_GROUP.get(groupId) : undefined;
}

export interface CommitGroupDto {
  /** Changelist id, or the sentinel for the Unversioned Files group. */
  id: string;
  name: string;
  comment?: string;
  isActive: boolean;
  isDefault: boolean;
  /** False only for a group that cannot take part in a commit at all. */
  checkable: boolean;
  changes: CommitChangeDto[];
}

/**
 * How the Commit window arranges its changes (`geet.commit.groupBy`):
 * - `none`, the default (POST-P14cb, D44): no changelist rows. Every changed
 *   file is listed under its repository, as VS Code's Source Control view lists
 *   them; with one repository, at the top.
 * - `changelist`: IntelliJ's changelists at the top, each repository's share
 *   beneath them.
 * - `repository`: Geet's own repositories at the top, their changelists
 *   beneath (D37).
 * One repository has no repository rows to arrange, so `changelist` and
 * `repository` read the same with one.
 */
export type CommitGroupBy = 'none' | 'changelist' | 'repository';

/** The setting's value, or the default for anything else: it crosses `postMessage` and settings files. */
export function commitGroupByOf(raw: unknown): CommitGroupBy {
  return raw === 'repository' || raw === 'changelist' ? raw : 'none';
}

/** What a repository has checked out, for the label on its row (IntelliJ's branch label). */
export interface CommitRepoHeadDto {
  /** The checked-out branch; absent when HEAD is detached. */
  branch?: string;
  /** HEAD's commit, which names a detached HEAD. */
  sha?: string;
  /** The branch it tracks. */
  upstream?: string;
  /** No commits yet. */
  unborn?: boolean;
}

export interface CommitRepoDto {
  root: string;
  /** Its name in every list of repositories (`repoLabels`), the Repositories panel's included. */
  label: string;
  /**
   * The repository's palette slot (`rootColorIndices`): its colour in the log's
   * `Roots` and the Repositories panel, which its row in the tree wears too.
   */
  colorIdx: number;
  /** What it has checked out, which its row says, as IntelliJ's repository row does. */
  head?: CommitRepoHeadDto;
  groups: CommitGroupDto[];
}

export interface CommitDiffFileDto {
  repoRoot: string;
  path: string;
  /**
   * POST-QA F5, staging paradigm: the row's node. A staged row compares HEAD
   * with the index, an unstaged one the index with the file — one file can be
   * both rows, each with its own diff.
   */
  side?: StagingSide;
}

export interface CommitOpenDiffParamsDto extends CommitDiffFileDto {
  /** The files to walk, as the tree shows them. */
  files: CommitDiffFileDto[];
}

/** The row a diff opened from this list is showing. No `file`: none is on screen. */
export interface CommitDiffOnScreenDto {
  file?: CommitDiffFileDto;
}

/**
 * POST-P14ce: one repository as the Commit window's filter bar names it, with
 * what it has: what the bar counts of the repositories it leaves out.
 */
export interface CommitFilterRepoDto {
  root: string;
  label: string;
  colorIdx: number;
  /** Its changed files. */
  changes: number;
  /** How many of its rows are ticked: staged, with staging. */
  ticked: number;
}

/**
 * POST-P14ce: the list is narrowed to the repositories picked in the
 * Repositories panel. `CommitStateDto.repos` holds only those; this says which
 * they are and what is left out.
 */
export interface CommitRepoFilterDto {
  /** The repositories listed, in the list's order. */
  shown: CommitFilterRepoDto[];
  /** Every other repository, in the same order. */
  hidden: CommitFilterRepoDto[];
}

export interface CommitStateDto {
  /**
   * In the order the user reads: by name, as the Repositories panel lists them.
   * Only the repositories in view while `filter` says the list is narrowed.
   */
  repos: CommitRepoDto[];
  /**
   * Repo the message box acts on: the active editor's, even when the list is
   * narrowed to others (POST-P14ce), so a message typed stays on screen.
   */
  activeRepo?: string;
  /**
   * POST-P14ce: the repo Amend, the Amend ▾ list, the options and Shelve act on:
   * one the list shows. `activeRepo` unless the list is narrowed to others.
   */
  commitRepo?: string;
  /** POST-P14ce: present while the list is narrowed to the repositories picked in the Repositories panel. */
  filter?: CommitRepoFilterDto;
  /**
   * Labels of the repositories a commit would actually touch, host-computed
   * through the same predicate the commit path uses. The button renders this
   * rather than deriving it from the tree, so what it promises and what the
   * flow does cannot drift apart.
   */
  targets: string[];
  message: string;
  amend: boolean;
  /** Subject of the commit being amended, shown beside the checkbox. */
  amendSubject?: string;
  signing: boolean;
  /** A mutation is running — the action buttons disable rather than queue. */
  busy: boolean;
  /** The `N modified` counter above the message editor: what the list shows. */
  modifiedCount: number;
  checkedCount: number;
  paradigm: 'changelists' | 'staging';
  error?: string;
  /**
   * P11-T8: `geet.colors.<status>` overrides (validated host-side). Absent
   * statuses fall back to Geet's own `geet.color.*` theme colors (P14-T5).
   */
  colors?: Record<string, string>;
  /** `geet.log.graphPalette`, which the repositories' colours follow, as the log's do. */
  palette?: 'default' | 'colorBlind';
  /** `geet.log.dateFormat`: stash, shelf and message-history dates past a day are written as the log writes them. */
  dateFormat?: LogDateFormat;
  /** `geet.commit.groupBy`: whether changelists are rows, and what comes first when they are. */
  groupBy?: CommitGroupBy;
  /** POST-P14cb: `geet.commit.groupByDirectory`, folder rows over the files; a flat list without. */
  groupByDirectory?: boolean;
  /** `CommitDiffOnScreenDto.file`, for a view that starts again while the diff is up. */
  diffOnScreen?: CommitDiffFileDto;
  /**
   * POST-P14cj: Generate Commit Message. Absent while it is not offered:
   * `geet.commit.messageGeneration.enabled` off, or VS Code's AI features
   * (`chat.disableAIFeatures`). `running` while a model writes the message.
   */
  messageGeneration?: CommitMessageGeneration;
}

/** POST-P14cj: whether a commit message is being generated. */
export type CommitMessageGeneration = 'idle' | 'running';

/**
 * One file's HEAD↔worktree diff for the commit window's preview pane (P11-T3).
 * `included` is `null` when the whole file is in — the state every file starts
 * in — and an index list once the user has excluded something.
 */
export interface CommitFileDiffDto {
  repoRoot: string;
  path: string;
  originalText: string;
  modifiedText: string;
  changes: LineChangeDto[];
  included: number[] | null;
  /**
   * Whether the file itself is ticked. An unticked file contributes nothing, so
   * its changes must render unticked too — otherwise the pane would show three
   * included changes for a file that is not in the commit.
   */
  checked: boolean;
  /** Binary, or one side missing: per-change inclusion is not offered. */
  wholeFileOnly: boolean;
  /** Identifies the change list this diff describes; guards a racing toggle. */
  signature: string;
}

export const COMMIT_METHODS = {
  /** webview → host */
  init: 'commit/init',
  setChecked: 'commit/setChecked',
  fileDiff: 'commit/fileDiff',
  setIncluded: 'commit/setIncluded',
  setMessage: 'commit/setMessage',
  commit: 'commit/commit',
  toggleAmend: 'commit/toggleAmend',
  refresh: 'commit/refresh',
  /** `CommitOpenDiffParamsDto`: a file's diff, and the files to walk from it. */
  openDiff: 'commit/openDiff',
  /** The list changed under a walk over all of it: `{ files: CommitDiffFileDto[] }`. */
  diffChain: 'commit/diffChain',
  /** host → webview: the walk moved to another file (`CommitDiffFileDto`). */
  evtDiffFile: 'commit/diffFile',
  /** host → webview: the file whose diff is on screen, or none (`CommitDiffOnScreenDto`). */
  evtDiffOnScreen: 'commit/diffOnScreen',
  /** host → webview: `Open Changes` from a row's menu (`CommitDiffFileDto`). */
  evtOpenDiff: 'commit/openDiffAt',
  rollback: 'commit/rollback',
  shelve: 'commit/shelve',
  /** P11-T5: the gear popup's snapshot — author, sign-off, checks, defer. */
  options: 'commit/options',
  /** P11-T5: apply one option change from the gear popup. */
  setOption: 'commit/setOption',
  /** P11-T4: the 50-entry message ring, rendered as an in-webview dropdown. */
  messageHistory: 'commit/messageHistory',
  /** P11-T4: recent commits for the `Amend ▾` reuse-message dropdown. */
  recentCommits: 'commit/recentCommits',
  /** P11-T6: the Shelf tab's snapshot. */
  shelfState: 'commit/shelfState',
  /** P11-T6: one shelf action (unshelve/rename/delete/…) from the tab. */
  shelfAction: 'commit/shelfAction',
  /** POST-P14l: the Stash tab's snapshot. */
  stashState: 'commit/stashState',
  /** POST-P14l: a stash's file list, read on expand (git runs per stash). */
  stashFiles: 'commit/stashFiles',
  /** POST-P14l: one stash action (apply/pop/drop/branch/…) from the tab. */
  stashAction: 'commit/stashAction',
  /** View Options › Group By: `CommitSetGroupByParamsDto`, saved for the workspace. */
  setGroupBy: 'commit/setGroupBy',
  /** POST-QA: the failure banner's Show Output — the Geet output channel. */
  showOutput: 'commit/showOutput',
  /** POST-QA: the failure banner's ✕. */
  dismissError: 'commit/dismissError',
  /** POST-QA F5, staging paradigm: `CommitStageParamsDto` — stage these files. */
  stage: 'commit/stage',
  /** POST-QA F5, staging paradigm: `CommitStageParamsDto` — unstage these files. */
  unstage: 'commit/unstage',
  /** POST-QA: the Merge Conflicts row's Resolve — `{ repoRoot?: string }`. */
  resolveConflicts: 'commit/resolveConflicts',
  /**
   * POST-P14bq: show a row in the OS file manager — `CommitRevealParamsDto`,
   * the keyboard's row, answering `evtRevealRow`.
   */
  reveal: 'commit/reveal',
  /**
   * host → webview, POST-P14bq: the reveal shortcut was pressed in the window;
   * the webview answers with `reveal` for the keyboard's row, the only side
   * that knows it. No params.
   */
  evtRevealRow: 'commit/revealRow',
  /**
   * POST-P14bq: `CommitTreeFocusParamsDto`, the change tree gained or lost the
   * keyboard. It sets `geet.commitTreeFocus`, the reveal key's `when`: VS
   * Code clears `focusedView` once focus is inside a webview, whose iframe lives
   * outside its view pane.
   */
  treeFocus: 'commit/treeFocus',
  /**
   * POST-P14bs: `CommitMessageFocusParamsDto`, the message box gained or lost
   * the keyboard. It sets `geet.commitMessageFocus`, the commit key's `when`,
   * for the same reason as `treeFocus`.
   */
  messageFocus: 'commit/messageFocus',
  /**
   * host → webview, POST-P14bs: the commit key (Ctrl+Enter, ⌘Enter) was
   * pressed in the message box. The webview commits as its Commit button does:
   * only it has the message as typed this instant (the host's copy trails it by
   * the persist debounce) and knows whether that button is enabled. No params.
   */
  evtCommitKey: 'commit/commitKey',
  /**
   * POST-P14cf: the tick-all box on the counter: every change of these
   * repositories ticked, or unticked (`CommitSetAllCheckedParamsDto`).
   */
  setAllChecked: 'commit/setAllChecked',
  /**
   * POST-P14cf: one gesture's ticks in several repositories, applied together
   * with one state push (`CommitSetCheckedManyParamsDto`): a row standing for
   * several repositories, Space on a selection of several.
   */
  setCheckedMany: 'commit/setCheckedMany',
  /** host → webview, POST-P14cf: the list menu's Expand All. No params. */
  evtExpandAll: 'commit/expandAll',
  /** host → webview, POST-P14cf: the list menu's Collapse All. No params. */
  evtCollapseAll: 'commit/collapseAll',
  /** POST-P14ce: the filter bar's Show all: every repository in view again, in both panels. No params. */
  showAllRepositories: 'commit/showAllRepositories',
  /** POST-P14ce: a name on the filter bar: the Repositories panel, its row under the keyboard (`{ root }`). */
  revealRepository: 'commit/revealRepository',
  /**
   * POST-P14cj: Generate Commit Message (`CommitGenerateParamsDto`): a language
   * model writes the message for what Commit would commit. Answers at once;
   * `messageGeneration` in the state says while it is being written, and the
   * message arrives as a programmatic write (`evtMessage`).
   */
  generateMessage: 'commit/generateMessage',
  /** POST-P14cj: stop the message being generated. No params. */
  stopGenerating: 'commit/stopGenerating',
  /** host → webview */
  evtState: 'commit/state',
  /** P11-T6: pushed whenever a shelf store or the show-unshelved toggle changes. */
  evtShelf: 'commit/shelf',
  /** POST-P14l: pushed whenever a stash list or the combine setting changes. */
  evtStash: 'commit/stash',
  /**
   * Host → webview: a *programmatic* message write — history pick, amend
   * prefill, post-commit clear. This is deliberately not part of `evtState`:
   * a generic state push can be built from a snapshot that predates the
   * user's latest keystrokes (the editor persists on a debounce), so the
   * editor ignores `CommitStateDto.message` after init and only ever adopts
   * text from this event. That is what keeps the host from fighting the
   * textarea's native undo stack (master §6's "undo quirks" objection).
   */
  evtMessage: 'commit/message',
} as const;

/**
 * POST-P14bq: the row to show in the OS file manager: a file row names its file,
 * a folder row its folder, both repository-relative with `/`. The menu passes a
 * row's whole context instead, which has the same keys.
 */
export interface CommitRevealParamsDto {
  repoRoot: string;
  relPath?: string;
  folder?: string;
}

/** POST-P14bq: whether the Commit window's change tree has the keyboard. */
export interface CommitTreeFocusParamsDto {
  focused: boolean;
}

/** POST-P14bs: whether the Commit window's message box has the keyboard. */
export interface CommitMessageFocusParamsDto {
  focused: boolean;
}

/** Files of one repository to stage or unstage (POST-QA F5). */
export interface CommitStageParamsDto {
  repoRoot: string;
  paths: string[];
}

export interface CommitSetCheckedParamsDto {
  repoRoot: string;
  paths: string[];
  checked: boolean;
}

/** POST-P14cf: one gesture's ticks across repositories, one part per repository. */
export interface CommitSetCheckedManyParamsDto {
  parts: CommitSetCheckedParamsDto[];
}

/**
 * POST-P14cf: the tick-all box. `roots`: the repositories the list shows, every
 * change of which is ticked or unticked; absent, those the Repositories
 * panel's pick leaves in view.
 */
export interface CommitSetAllCheckedParamsDto {
  checked: boolean;
  roots?: string[];
}

/** POST-P14cj: Generate Commit Message, for the box of `repoRoot`. */
export interface CommitGenerateParamsDto {
  /** The repository whose message box is on screen: the message goes there. */
  repoRoot: string;
  /** The repositories the list showed, when it was narrowed, as `CommitRunParamsDto.roots`. */
  roots?: string[];
}

export interface CommitRunParamsDto {
  repoRoot: string;
  andPush: boolean;
  /**
   * POST-P14ce: the repositories the list showed, when it was narrowed: those
   * alone are committed, whatever is ticked elsewhere. Absent: every one.
   */
  roots?: string[];
}

/** View Options › Group By: the grouping, the folder rows, or both; what is absent stays. */
export interface CommitSetGroupByParamsDto {
  groupBy?: CommitGroupBy;
  /** POST-P14cb: `geet.commit.groupByDirectory`. */
  directory?: boolean;
}

export interface CommitSetIncludedParamsDto {
  repoRoot: string;
  path: string;
  included: number[];
  /**
   * The signature the webview was looking at. The host recomputes the diff and
   * drops the toggle if it no longer matches, so a status refresh landing
   * mid-click cannot apply indices to a renumbered change list.
   */
  signature: string;
}

/** P11-T4 — one entry of the per-repo message ring. */
export interface CommitHistoryDto {
  entries: Array<{ message: string; ts: number }>;
}

/** P11-T4 — recent commits whose message can be reused from the Amend ▾ menu. */
export interface CommitRecentCommitsDto {
  commits: Array<{ sha: string; shortSha: string; subject: string; message: string }>;
}

/** P11-T4 — payload of `commit/message` (see `COMMIT_METHODS.evtMessage`). */
export interface CommitMessageEvtDto {
  repoRoot: string;
  message: string;
}

// ---------------------------------------------------------------------------
// Shelf tab (P11-T6)
// ---------------------------------------------------------------------------

export interface CommitShelfFileDto {
  relPath: string;
  status: 'modified' | 'added' | 'deleted' | 'untracked';
  isBinary: boolean;
}

export interface CommitShelfEntryDto {
  id: string;
  name: string;
  comment: string;
  /** Epoch milliseconds. */
  createdAt: number;
  branch: string;
  baseShort: string;
  files: CommitShelfFileDto[];
  /** False when changes.patch no longer matches its recorded sha256 — the row
   *  renders damaged and every unshelve path refuses to touch it. */
  valid: boolean;
  /** Applied-but-kept (IntelliJ's greyed "already unshelved" state). */
  unshelved: boolean;
}

export interface CommitShelfStateDto {
  repos: Array<{ root: string; label: string; entries: CommitShelfEntryDto[] }>;
  /** The eye toggle: whether applied-but-kept entries are listed at all. */
  showUnshelved: boolean;
}

export type CommitShelfActionDto =
  | 'unshelve'
  | 'unshelveSilently'
  | 'unshelveFiles'
  | 'compareWithLocal'
  | 'openDiff'
  | 'showPatch'
  | 'export'
  | 'rename'
  | 'delete'
  | 'import'
  | 'toggleShowUnshelved';

export interface CommitShelfActionParamsDto {
  action: CommitShelfActionDto;
  repoRoot?: string;
  id?: string;
  relPath?: string;
}

// ---------------------------------------------------------------------------
// Stash tab (POST-P14l)
// ---------------------------------------------------------------------------

export interface CommitStashFileDto {
  relPath: string;
  /** Mirrors `StashFileStatus` — kept literal so the row colours typecheck. */
  status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked';
}

/**
 * One stash row. `sha` is the identity every action carries: `index` shifts
 * under the list whenever a stash is pushed or dropped, so acting on
 * `stash@{N}` captured at render time can hit a different stash entirely.
 * The index is still sent, because it is what `stash@{N}` displays.
 */
export interface CommitStashEntryDto {
  sha: string;
  index: number;
  selector: string;
  message: string;
  branch?: string;
  /** Epoch ms, matching `CommitShelfEntryDto.createdAt`. */
  createdAt: number;
}

export interface CommitStashStateDto {
  repos: Array<{ root: string; label: string; entries: CommitStashEntryDto[] }>;
  /**
   * IntelliJ's *Combine stashes and shelves in one tab* (Settings | Version
   * Control | Git | Stash). Off by default there and here: stashes get their
   * own `Stash` tab beside `Shelf`, and turning this on merges the two.
   */
  combined: boolean;
}

export type CommitStashActionDto =
  | 'push'
  | 'apply'
  | 'pop'
  | 'drop'
  | 'branch'
  | 'clear'
  | 'copyMessage'
  | 'diffAll'
  | 'openFileDiff';

export interface CommitStashActionParamsDto {
  action: CommitStashActionDto;
  repoRoot?: string;
  /** Stash identity — never the index. */
  sha?: string;
  /** Set only by `openFileDiff`. */
  relPath?: string;
}

// ---------------------------------------------------------------------------
// Commit options gear popup (P11-T5)
// ---------------------------------------------------------------------------

/** Snapshot behind the gear popup. One request on open; writes go one-by-one. */
export interface CommitOptionsDto {
  repoRoot: string;
  /** `Name <email>` override, or '' when committing as the configured user. */
  author: string;
  /** Deduped `Name <email>` list from recent history, for completion. */
  authorSuggestions: string[];
  signoff: boolean;
  checks: {
    reformat: boolean;
    optimizeImports: boolean;
    cleanup: boolean;
    analyze: boolean;
    todo: boolean;
  };
  analyzeSeverity: 'error' | 'warning';
  todoPattern: string;
  /** The `source.fixAll`-style code-action kind Cleanup applies (its "profile"). */
  cleanupKind: string;
  /** IntelliJ's "Run advanced checks after a commit is done". */
  deferAdvanced: boolean;
}

export type CommitOptionChangeDto =
  | { kind: 'author'; value: string }
  | { kind: 'signoff'; value: boolean }
  | { kind: 'check'; id: 'reformat' | 'optimizeImports' | 'cleanup' | 'analyze' | 'todo'; value: boolean }
  | { kind: 'analyzeSeverity'; value: 'error' | 'warning' }
  | { kind: 'todoPattern'; value: string }
  | { kind: 'cleanupKind'; value: string }
  | { kind: 'deferAdvanced'; value: boolean };

export interface CommitSetOptionParamsDto {
  repoRoot: string;
  option: CommitOptionChangeDto;
}

/**
 * `Name <email>` shape check for the author override — shared so the popup can
 * validate as the user types and the host can refuse what slips past. Kept
 * permissive the way git itself is: any non-angle-bracket name (commas and
 * non-ASCII included), any `local@domain` inside the brackets.
 */
export function isValidAuthor(value: string): boolean {
  return /^[^<>]*[^<>\s][^<>]*\s<[^<>\s@]+@[^<>\s]+>$/.test(value);
}

// ---------------------------------------------------------------------------
// Shelve Changes dialog (P11-T7)
// ---------------------------------------------------------------------------

/** One selectable group in the `Changelist:` dropdown. */
export interface ShelveDialogListDto {
  id: string;
  name: string;
  isActive: boolean;
  files: CommitChangeDto[];
}

export interface ShelveDialogParamsDto {
  repoRoot: string;
  repoLabel: string;
  lists: ShelveDialogListDto[];
  /** Initially selected list (the active one, or the invoking node's). */
  listId: string;
  /** Prefill: the commit-window draft, else the selected list's name. */
  message: string;
  /** P11-T8: status color overrides, same contract as `CommitStateDto.colors`. */
  colors?: Record<string, string>;
}

/** Lazy per-file diff for the collapsible `∨ Diff` section. */
export interface ShelveFileDiffDto {
  path: string;
  originalText: string;
  modifiedText: string;
  changes: LineChangeDto[];
  /** Untracked / deleted / binary: shelves whole, no per-change checkboxes. */
  wholeFileOnly: boolean;
  signature: string;
}

export interface ShelveDialogPartialDto {
  relPath: string;
  included: number[];
  /** Guards staleness — the host re-diffs and falls back to whole-file. */
  signature: string;
}

export interface ShelveDialogResultDto {
  listId: string;
  message: string;
  /** Ticked files shelving whole (partially-included files are NOT in here). */
  paths: string[];
  partials: ShelveDialogPartialDto[];
  removeFromWorktree: boolean;
}

export const SHELVE_DIALOG_METHODS = {
  /** webview → host request: one file's HEAD↔worktree diff. */
  fileDiff: 'shelveDialog/fileDiff',
  /** webview → host request: fresh params (the toolbar's refresh). */
  refresh: 'shelveDialog/refresh',
} as const;

export const DIALOG_METHODS = {
  /** webview→host, request: returns the dialog's initial params. */
  init: 'dialog/init',
  /** webview→host, event: user accepted; params carry the dialog's result. */
  accept: 'dialog/accept',
  /** webview→host, event: user cancelled, closed or pressed Escape. */
  cancel: 'dialog/cancel',
  /** webview→host, event: open this dialog's documentation. */
  help: 'dialog/help',
} as const;

// ---------------------------------------------------------------------------
// Push dialog (P13-T1; IntelliJ's layout since POST-P14ao) — host ⇄ webview DTOs
// ---------------------------------------------------------------------------

/** What a row pushes: a branch, or the commit of Push All up to Here. */
export interface PushSourceDto {
  kind: 'branch' | 'revision' | 'detached';
  /** Left of the arrow: the branch, or the commit's short hash. */
  presentation: string;
  /** What `git push` sends: `refs/heads/<branch>` or a commit hash. */
  revision: string;
  /** The local branch behind it, when there is one. */
  branch?: string;
}

/** Where it goes: `remote : branch`, `New` when the remote has no such branch. */
export interface PushTargetDto {
  remote: string;
  /** As `git push` names it: `main` — or a whole ref, Gerrit's `refs/for/master`. */
  branch: string;
  isNew: boolean;
  /** A push-spec ref outside `refs/heads/`. */
  special?: boolean;
  type: 'tracking' | 'pushSpec' | 'custom';
}

/** One outgoing commit — a row of the left tree, and its tooltip. */
export interface PushCommitDto {
  sha: string;
  subject: string;
  /** The whole message, for the tooltip. */
  body: string;
  authorName: string;
  authorEmail: string;
  /** Unix seconds. */
  authorTime: number;
}

/** One repository of the dialog — a node of the left tree. */
export interface PushRepoDto {
  root: string;
  label: string;
  source: PushSourceDto;
  /** `git remote`; empty means the row offers `Define remote`. */
  remotes: string[];
  /** Absent with no remote, or for an empty repository. */
  target?: PushTargetDto;
  /** The target the dialog opened with: `Set upstream` compares with it. */
  defaultTarget?: PushTargetDto;
  /** The source branch tracks something already, so a new target does not become its upstream on its own. */
  sourceTracks: boolean;
  /** `Empty repository`: shown in red; the repository cannot be pushed. */
  error?: string;
  /** Listing the outgoing commits failed: git's reason, as the row's child. */
  loadError?: string;
  /** Outgoing commits, newest first, at most 1000. */
  commits: PushCommitDto[];
  /** Every remote branch — the target field's suggestions. */
  remoteBranches: Array<{ remote: string; branch: string }>;
  /** Where this source branch was pushed lately, most recent first. */
  recentTargets: Array<{ sourceBranch: string; remote: string; branch: string }>;
  checked: boolean;
  /**
   * POST-P14df: the branch replaced commits it had pushed to the target (an
   * Amend, a Rebase, a Reword of them): a plain push would be refused, and
   * only Force Push settles it (`replacesPushedCommits`).
   */
  rewritten?: boolean;
}

/** What the dialog keeps between openings, as IntelliJ's push settings do. */
export interface PushDialogUiDto {
  showDetails: boolean;
  groupByDirectory: boolean;
  /** Left tree : right side. */
  treeRatio: number;
  /** Changes : details. */
  detailsRatio: number;
}

export interface PushDialogParamsDto {
  title: string;
  repos: PushRepoDto[];
  /** One repository: no checkboxes, no `Edit all targets`. */
  single: boolean;
  /** The repository row selected first, when nothing was asked for. */
  highlight?: string;
  tags: 'none' | 'all' | 'follow';
  /** `Run Git hooks` is shown only when some repository has a pre-push hook. */
  showRunHooks: boolean;
  /** Render the dim "will run: git push …" line. */
  showCommandLine: boolean;
  /** `git push --force-if-includes` supported — the preview line must be exact. */
  forceIfIncludes: boolean;
  /** Branch patterns Force Push refuses (`geet.protectedBranches`). */
  protectedBranches: string[];
  /** Targets force-pushed to with `Don't warn about this target`. */
  silentForceTargets: Array<{ remote: string; branch: string }>;
  ui: PushDialogUiDto;
  /** P11-T8 status color overrides for the file tree. */
  colors?: Record<string, string>;
  /** Issue links in the commit details. */
  issue?: { pattern: string; url: string };
  /**
   * POST-P14cn: `Don't show this dialog again`, ticked when the setting
   * `geet.push.showDialog` is off: every Push then pushes straight away.
   */
  dontShowAgain: boolean;
  /**
   * POST-P14cn: why the dialog opened for a Push that was to go straight
   * away: a sentence the dialog shows at its top.
   */
  openedBecause?: string;
  /**
   * POST-P14df: a warning the dialog shows at its top however it opened,
   * where `openedBecause` does not already say it: a repository it opens
   * ticked replaced commits it had pushed, so Push would be refused.
   */
  notice?: string;
  /**
   * POST-P14di: opened with `Show all repositories` ticked, every repository
   * listed — from *Nothing to push*'s `Show All Repositories`. Otherwise only
   * those with something to push are, and those named (`listedAtFirst`).
   */
  showAll?: boolean;
}

/** The outgoing commits for an edited target. */
export interface PushRetargetDto {
  target: PushTargetDto;
  commits: PushCommitDto[];
  loadError?: string;
}

export interface PushDialogResultDto {
  /** The checked repositories that can be pushed, each with its target. */
  repos: Array<{
    root: string;
    source: PushSourceDto;
    target: { remote: string; branch: string };
    /** `Set upstream` ticked for this target. */
    setUpstream: boolean;
  }>;
  tags: 'none' | 'all' | 'follow';
  runHooks: boolean;
  /** Force Push — confirmed in the dialog already. */
  force: boolean;
  /** `Don't warn about this target`, ticked when confirming. */
  dontWarnForce?: { remote: string; branch: string };
  /**
   * POST-P14cn: `Don't show this dialog again`, as it was when Push was
   * pressed. Absent changes nothing.
   */
  dontShowAgain?: boolean;
}

export type PushDefineRemoteResultDto =
  | { ok: true; repo: PushRepoDto }
  | { ok: false; field: 'name' | 'url'; message: string };

export const PUSH_DIALOG_METHODS = {
  /**
   * webview → host request: the commits for an edited target. Params
   * `{root, remote, branch}`; returns `PushRetargetDto`.
   */
  retarget: 'pushDialog/retarget',
  /**
   * webview → host request: the merged changes of some commits of one
   * repository (IntelliJ's `zipChanges`). Params `{root, shas}`, oldest first;
   * returns `{files: CommitFileDto[]}`, each file with its two revisions.
   */
  changes: 'pushDialog/changes',
  /** webview → host request: one commit's details. Params `{root, sha}`; returns `CommitDetailsDto`. */
  details: 'pushDialog/details',
  /**
   * webview → host request: `Show Diff` for some files of one repository.
   * Params `{root, files: CommitFileDto[], index}`; returns `{ok: boolean}`.
   */
  openDiff: 'pushDialog/openDiff',
  /**
   * webview → host request: the toolbar's `Edit Source` — open the worktree
   * file. Params `{root, path}`; returns `{ok: boolean}`.
   */
  openFile: 'pushDialog/openFile',
  /**
   * webview → host request: IntelliJ's Define Remote — check the URL with
   * `git ls-remote`, add the remote, fetch it when asked. Params
   * `{root, name, url, fetch}`; returns `PushDefineRemoteResultDto`.
   */
  defineRemote: 'pushDialog/defineRemote',
  /** webview → host event: remember `Show Details`, grouping and splitter positions. */
  saveUi: 'pushDialog/saveUi',
} as const;

// ---------------------------------------------------------------------------
// Merge · Rebase · Reset · Rollback dialogs (P13-T3) — host ⇄ webview DTOs
// ---------------------------------------------------------------------------

/** One entry in a dialog's ref picker. */
export interface DialogRefDto {
  name: string;
  kind: 'local' | 'remote' | 'tag';
  upstream?: string;
}

/** Fields every T3 dialog's params carry. */
export interface OpDialogBaseDto {
  repoRoot: string;
  repoLabel: string;
  currentBranch: string;
  showCommandLine: boolean;
}

export interface MergeDialogParamsDto extends OpDialogBaseDto {
  refs: DialogRefDto[];
  defaultRef: string;
}

export interface MergeDialogResultDto {
  options: MergeOptions;
}

export interface RebaseDialogParamsDto extends OpDialogBaseDto {
  refs: DialogRefDto[];
  defaultOnto: string;
}

export interface RebaseDialogResultDto {
  options: RebaseOptions;
}

export interface ResetDialogParamsDto extends OpDialogBaseDto {
  refs: DialogRefDto[];
  defaultRef: string;
  /** Dirty entries right now — the live "will discard N local changes" line. */
  dirtyCount: number;
  stagedCount: number;
}

export interface ResetDialogResultDto {
  ref: string;
  mode: ResetMode;
}

export interface RollbackFileDto {
  path: string;
  /** Two-char porcelain code, for the badge. */
  code: string;
  kind: RollbackKind;
  origPath?: string;
}

export interface RollbackDialogParamsDto extends OpDialogBaseDto {
  files: RollbackFileDto[];
  /** Pre-ticked paths — the selection the command was invoked with. */
  checked: string[];
  deleteAddedLocalCopies: boolean;
  colors?: Record<string, string>;
}

export interface RollbackDialogResultDto {
  paths: string[];
  deleteAddedLocalCopies: boolean;
}

export const ROLLBACK_DIALOG_METHODS = {
  /** webview → host request: one file's HEAD↔worktree diff for the preview. */
  fileDiff: 'rollbackDialog/fileDiff',
} as const;

/** The preview pane's payload — same shape the Shelve dialog's diff uses. */
export interface RollbackFileDiffDto {
  path: string;
  originalText: string;
  modifiedText: string;
  changes: LineChangeDto[];
  /** Binary, too large, or otherwise not line-diffable. */
  wholeFileOnly: boolean;
}

// ---------------------------------------------------------------------------
// Cherry-pick · Stash · Unstash · Apply Patch · Clone · Remotes (P13-T4)
// ---------------------------------------------------------------------------

export interface CherryPickCommitDto {
  sha: string;
  subject: string;
  authorName: string;
  authorTime: number;
  /** Merge commits need `-m <parent>`; the dialog only offers it for these. */
  parentCount: number;
  /** Branch/ref the commit was found on, for the list's dim suffix. */
  ref?: string;
}

export interface CherryPickDialogParamsDto extends OpDialogBaseDto {
  commits: CherryPickCommitDto[];
  /** `geet.cherryPick.recordOrigin` — the `-x` default. */
  recordOrigin: boolean;
}

export interface CherryPickDialogResultDto {
  options: CherryPickOptions;
}

export interface StashDialogParamsDto extends OpDialogBaseDto {
  /** git ≥ 2.35 — `--staged` is offered only when the build supports it. */
  canStashStaged: boolean;
  dirtyCount: number;
  untrackedCount: number;
  stagedCount: number;
  includeUntrackedDefault: boolean;
}

export interface StashDialogResultDto {
  options: StashPushArgsOptions;
}

export interface UnstashEntryDto {
  index: number;
  message: string;
  branch?: string;
  /** Unix seconds. */
  date?: number;
}

export interface UnstashFileDto {
  path: string;
  status: string;
}

export interface UnstashDialogParamsDto extends OpDialogBaseDto {
  entries: UnstashEntryDto[];
  /** Changelists the restored work can land in (P3) — IntelliJ's target selector. */
  changelists: Array<{ id: string; name: string }>;
  activeChangelistId: string;
}

export interface UnstashDialogResultDto {
  index: number;
  pop: boolean;
  reinstateIndex: boolean;
  changelistId: string;
}

export const UNSTASH_DIALOG_METHODS = {
  /** webview → host request: the files in one stash entry. Params `{index}`. */
  files: 'unstashDialog/files',
  /** webview → host request: one file's diff inside a stash. Params `{index, relPath}`. */
  fileDiff: 'unstashDialog/fileDiff',
} as const;

export interface PatchFileSummaryDto {
  relPath: string;
  hunks: number;
  status: string;
  /** The patch touches a file that is not in the worktree. */
  missing: boolean;
}

export interface ApplyPatchDialogParamsDto extends OpDialogBaseDto {
  /** Empty until the user picks a file. */
  patchPath: string;
  summary: PatchFileSummaryDto[];
  isMailbox: boolean;
  /** Parse/read failure, shown instead of the summary. */
  error?: string;
}

export interface ApplyPatchDialogResultDto {
  patchPath: string;
  threeWay: boolean;
  reverse: boolean;
  pDepth: number;
  whitespaceFix: boolean;
  /** Force a content-only apply even for a mailbox patch. */
  contentOnly: boolean;
}

export const PATCH_DIALOG_METHODS = {
  /** webview → host request: open the file picker; returns fresh params. */
  choose: 'patchDialog/choose',
  /** webview → host request: re-read the summary for `{patchPath}`. */
  inspect: 'patchDialog/inspect',
} as const;

export interface CloneDialogParamsDto {
  /** Directory the destination field starts in. */
  defaultParent: string;
  showCommandLine: boolean;
}

export interface CloneDialogResultDto {
  options: CloneOptions;
  /** What to do with the clone once it exists. */
  openAfter: 'window' | 'add' | 'none';
}

export const CLONE_DIALOG_METHODS = {
  /** webview → host request: native folder picker; returns `{directory}`. */
  browse: 'cloneDialog/browse',
  /** webview → host request: is `{directory}` usable? Returns `{ok, reason?}`. */
  checkDirectory: 'cloneDialog/checkDirectory',
} as const;

export interface RemoteRowDto {
  name: string;
  fetchUrl: string;
  /** Empty means "same as fetch". */
  pushUrl: string;
}

export interface RemotesDialogParamsDto extends OpDialogBaseDto {
  remotes: RemoteRowDto[];
}

export interface RemotesOpResultDto {
  ok: boolean;
  message?: string;
  /** The table after the operation — the dialog re-renders from this. */
  remotes: RemoteRowDto[];
}

// ---------------------------------------------------------------------------
// New Worktree dialog (P13-T6)
// ---------------------------------------------------------------------------

export interface NewWorktreeDialogParamsDto {
  repoRoot: string;
  repoLabel: string;
  branches: string[];
  /** The remotes, for what a new branch would track: the dialog previews the real command. */
  remoteNames: string[];
  seedBranch: string;
  /**
   * The seed is this worktree's checked-out branch, so git will refuse to
   * check it out again — the dialog opens in "create a new branch" mode
   * instead of presenting a choice that cannot succeed. Branches held by
   * *other* worktrees are not detectable here (that needs `worktree list`)
   * and stay the `--force` case they always were.
   */
  seedBranchIsHead: boolean;
  /** Sibling `../<repo>-<branch>`, IntelliJ's default location. */
  defaultPath: string;
  showCommandLine: boolean;
}

export interface NewWorktreeDialogResultDto {
  options: NewWorktreeOptions;
  openInNewWindow: boolean;
}

// ---------------------------------------------------------------------------
// Files Merged with Conflicts dialog (P13-T8 · S7)
// ---------------------------------------------------------------------------

export interface ConflictsDialogFileDto {
  path: string;
  /** `text`, `both-added`, `deleted-by-us`, … — the classified conflict kind. */
  kind: string;
  /** Special conflicts have no line-level merge to open. */
  mergeable: boolean;
}

export interface ConflictsDialogParamsDto {
  repoRoot: string;
  repoLabel: string;
  /** `merge`, `rebase`, `cherry-pick`… — what produced the conflicts. */
  operation: string;
  files: ConflictsDialogFileDto[];
  colors?: Record<string, string>;
}

export interface ConflictsDialogResultDto {
  action: 'acceptYours' | 'acceptTheirs' | 'resolveSimple' | 'merge';
  /** The ticked files the action applies to. */
  paths: string[];
}

export const REMOTES_DIALOG_METHODS = {
  /** webview → host request: add or edit. Params `{before?, after}`. */
  save: 'remotesDialog/save',
  /** webview → host request: `{name}`. */
  remove: 'remotesDialog/remove',
  /** webview → host request: `git remote prune <name>`. */
  prune: 'remotesDialog/prune',
} as const;

// ---------------------------------------------------------------------------
// Log view (P4-T3/T4) — host ⇄ webview DTOs
// ---------------------------------------------------------------------------

export interface LogFilterDto {
  refs?: string[] | 'ALL' | 'HEAD';
  range?: { a: string; b: string };
  authors?: string[];
  dateRange?: { from?: string; to?: string };
  paths?: string[];
  text?: { q: string; regex: boolean; matchCase: boolean };
  sort: 'topo' | 'date' | 'intelli';
  follow?: boolean;
  /** Graph Options ▸ First Parent; replaces the sort while on (see `LogFilter`). */
  firstParent?: boolean;
  /** Graph Options ▸ No Merges. */
  noMerges?: boolean;
}

export interface GraphLaneDto {
  lane: number;
  colorIdx: number;
}

export interface GraphForkDto extends GraphLaneDto {
  kind: 'first' | 'extra';
  joinsExisting?: boolean;
}

export interface GraphRowDto {
  nodeLane: number;
  colorIdx: number;
  lanesBefore: GraphLaneDto[];
  joins: GraphLaneDto[];
  forks: GraphForkDto[];
  continues: GraphLaneDto[];
}

export interface RefChipDto {
  name: string;
  type: 'branch' | 'remote-branch' | 'tag' | 'head';
  isHeadTarget?: boolean;
}

export interface LogRowDto {
  sha: string;
  subject: string;
  authorName: string;
  /** Unix seconds. */
  authorTime: number;
  parents: string[];
  refs: RefChipDto[];
  /**
   * Someone other than the author committed it (a rebase, a cherry-pick):
   * the Author column adds IntelliJ's `*`.
   */
  committedByOther?: boolean;
  side?: 'left' | 'right';
  graph: GraphRowDto;
}

export interface LogPageDto {
  page: number;
  rows: LogRowDto[];
  eof: boolean;
  /** The Log tab these rows are for; absent means the main tab. */
  logTab?: string;
  /**
   * Branches, tags or revisions the tab's filter names that its repository
   * does not have. The rows leave them out; with nothing left the log is
   * empty, and the view says which were missing. Absent when none are.
   */
  missingRefs?: string[];
  /**
   * The page to ask for next, when it is not `page + 1`: a replay sends every
   * row the host holds as page 0, however many pages they came from.
   */
  next?: number;
}

/**
 * One workspace repository in the `Paths ▾ · Roots` section. `colorIdx` indexes
 * the graph palette so a repository keeps the same swatch across re-inits.
 */
export interface LogRootDto {
  root: string;
  /** Basename, or `parent/basename` where two roots would otherwise collide. */
  label: string;
  colorIdx: number;
}

/**
 * How the Git tool window draws refs. IntelliJ splits this across two menus: the
 * Commits pane's `Presentation Settings ▾ · Show · Tag Names` and the Branches
 * pane's `Branches Pane Settings · Show Tags`. Both are real settings, so they also
 * sit in VS Code's Settings editor, where IntelliJ's sit on its Version Control
 * pages.
 */
export interface LogPresentationDto {
  /**
   * `geet.log.showBranchNames` (POST-P14eq): a commit's branches are named, or
   * their icon alone, whose names are a hover away.
   */
  showBranchNames: boolean;
  /**
   * `geet.log.showTagNames`: a commit's tags are named chips, or one tag icon
   * whose names are a hover away.
   */
  showTagNames: boolean;
  /** `geet.branches.showTags`: the Branches pane lists a `Tags` node. */
  showTags: boolean;
  /**
   * `geet.log.compactReferences`, IntelliJ's Compact References View: a
   * commit's refs are one label, named after the first, with every ref's
   * colour stacked in its icon.
   */
  compactReferences: boolean;
  /** `geet.log.referencesOnLeft`: the labels go before the message, not at its end. */
  referencesOnLeft: boolean;
  /** `geet.log.columns.author`: Presentation Settings ▸ Columns ▸ Author. */
  showAuthorColumn: boolean;
  /** `geet.log.columns.date`: Presentation Settings ▸ Columns ▸ Date. */
  showDateColumn: boolean;
  /** `geet.log.columns.hash`: Presentation Settings ▸ Columns ▸ Hash. */
  showHashColumn: boolean;
  /**
   * `geet.log.showGraph`: Presentation Settings ▸ Graph. Off, the rows are
   * the message and the columns alone, with no lanes or commit dots.
   */
  showGraph: boolean;
  /**
   * `geet.log.dateFormat`: how the Date column writes a commit's date and
   * time. Presentation Settings ▸ Date Format (POST-P14cg), and the Settings editor.
   */
  dateFormat: LogDateFormat;
  /** `geet.log.filterChips`: how the Branch, User, Date and Paths dropdowns show what they filter. */
  filterChips: LogFilterChips;
}

/**
 * The Date column's formats. `YYYY/MM/DD HH:mm` is Geet's own (D40).
 * `pretty` is IntelliJ's log as it ships (`DateFormatUtil.formatPrettyDateTime`):
 * `5 minutes ago`, `Today 2:19 PM`, `Yesterday 2:19 PM`, and older dates in the
 * system's short date and time. `locale` is that short date and time always,
 * IntelliJ's with its "Use pretty formatting" off (POST-P14cg).
 */
export const LOG_DATE_FORMATS = ['YYYY/MM/DD HH:mm', 'pretty', 'locale'] as const;
export type LogDateFormat = (typeof LOG_DATE_FORMATS)[number];

/**
 * The system's own short date and short time, as IntelliJ reads them
 * (`DateFormatUtil.getSystemFormats`): patterns in Java's letters (`M/d/yyyy`,
 * `h:mm a`), and the locale that names months and writes AM and PM. Read once
 * by the host (on Windows, the Region settings) and handed to every webview
 * with its page as `window.__geetSystemDates`; without it a webview writes
 * the short date and time of VS Code's display language.
 */
export interface SystemDatesDto {
  /** The short date, e.g. `M/d/yyyy` (Windows' `sShortDate`, IntelliJ's letters). */
  readonly date: string;
  /** The short time, e.g. `h:mm a` (Windows' `sShortTime`, `tt` written `a`). */
  readonly time: string;
  /** BCP 47, e.g. `en-US`: month and day names, AM and PM. */
  readonly locale?: string;
}

/**
 * The filter dropdowns' looks. `compact` is Geet's own (D39): smaller, each
 * value cut short; `full` is the look before it, every value written out.
 */
export const LOG_FILTER_CHIPS = ['compact', 'full'] as const;
export type LogFilterChips = (typeof LOG_FILTER_CHIPS)[number];

/** The presentation settings a menu can flip: the ones that are on or off. */
export type LogPresentationToggle = {
  [K in keyof LogPresentationDto]: LogPresentationDto[K] extends boolean ? K : never;
}[keyof LogPresentationDto];

/**
 * What a view draws before the host has said otherwise: IntelliJ's own
 * defaults, except the two Geet chose for itself — the date format (D40)
 * and the compact filter dropdowns (D39).
 */
export const DEFAULT_LOG_PRESENTATION: LogPresentationDto = {
  showBranchNames: true,
  showTagNames: false,
  showTags: true,
  compactReferences: true,
  referencesOnLeft: false,
  showAuthorColumn: true,
  showDateColumn: true,
  showHashColumn: false,
  showGraph: true,
  dateFormat: 'YYYY/MM/DD HH:mm',
  filterChips: 'compact',
};

export interface LogInitDto {
  repoRoot: string;
  repoLabel: string;
  /**
   * Every repository the workspace has. The log renders one of them —
   * `repoRoot` says which — and the `Roots` section switches between them.
   */
  roots?: LogRootDto[];
  filter: LogFilterDto;
  laneWidth: number;
  /** P10-T2: graph palette variant (`geet.log.graphPalette`). */
  graphPalette?: 'default' | 'colorBlind';
  /** P11-T8 palette overrides, same contract as `CommitStateDto.colors`. */
  colors?: Record<string, string>;
  /** P12-T4: issue-key linkification (`geet.log.issuePattern`/`issueUrl`). */
  issue?: { pattern: string; url: string };
  /** P12-T5: saved filter presets (`geet.log.filterPresets`). */
  presets?: Array<{ name: string; filter: LogFilterDto }>;
  /** How refs are drawn — see `LogPresentationDto`. */
  presentation?: LogPresentationDto;
  /** The Log tab this init is for (`LogTabDto.id`); absent means the main tab. */
  logTab?: string;
  /** `LogDiffOnScreenDto.file`, for a view that starts again while the diff is up. */
  diffOnScreen?: { sha: string; path: string };
  /**
   * Set only on an `evtReset` the *host* raised because history moved (a
   * commit, checkout, rebase, pull…), never on one the user asked for. The
   * webview keeps its place across it — re-anchoring on the focused commit,
   * or on the row that was at the top when nothing was selected — instead of
   * clearing the panes and jumping to the newest commit.
   */
  preserve?: boolean;
  /**
   * Why git cannot read the filter's regular expression, in its words. The rows
   * are then those of the last text it could read. Absent when it can.
   */
  refused?: string;
}

/** A tab's filter changed and its rows did not: `LogInitDto.filter` and `refused`, anew. */
export interface LogFilterStateDto {
  filter: LogFilterDto;
  refused?: string;
  /** The Log tab this is for; absent means the main tab. */
  logTab?: string;
}

/** One Log tab in the Git tool window's strip. */
export interface LogTabDto {
  id: string;
  /** What the tab shows; its title is made from this (`Log`, `Log: main`, `History: a.ts`). */
  filter: LogFilterDto;
  /** Every tab but the first, which is the log itself. */
  closable: boolean;
  /**
   * The repository the tab shows, by the name `Roots` gives it, when the
   * workspace has more than one. Two tabs that would read the same, each
   * showing its own repository, add it to their titles.
   */
  repo?: string;
}

/** The Log tabs, and which one commands act on. */
export interface LogTabsDto {
  /** The main tab first, then the extra tabs in the order they were opened. */
  tabs: LogTabDto[];
  active: string;
  /**
   * A strip item to bring forward: a Log tab id, `console` or `worktrees`.
   * Set when a command opened or picked a tab, and on the first `log/tabs`
   * when something asked for a tab (`evtShowTab`) before this view could hear
   * the event itself (POST-P14af).
   */
  show?: string;
}

export interface CommitFileDto {
  status: string;
  path: string;
  origPath?: string;
  /**
   * Set when the file comes from several selected commits: the revision its
   * diff starts from (`<sha>^` of the earliest selected commit that touched
   * it; absent for a file those commits added) and the one it ends at (the
   * latest such commit; absent for a file they deleted).
   */
  before?: string;
  after?: string;
}

/**
 * P12-T3 — the Changed Files pane's data. One commit ships its own files.
 * Several selected commits ship IntelliJ's merge of **their** changes: the
 * files they touched, each with its own `before`/`after` revisions — not the
 * whole `<oldest>^..<newest>` range, which would pull in commits nobody
 * selected.
 */
export interface LogChangedFilesDto {
  files: CommitFileDto[];
  /** The newest commit shown. */
  newest?: string;
  /** Present for several commits: the ones the files come from, newest first. */
  shas?: string[];
}

/**
 * The file a diff opened from one Log tab's Changed Files is showing. `sha` is
 * the `newest` of the change set it was opened from. No `file`: none is on screen.
 */
export interface LogDiffOnScreenDto {
  logTab: string;
  file?: { sha: string; path: string };
}

/** P12-T8 — one Console row: a redacted, structured git run. */
export interface LogConsoleEntryDto {
  seq: number;
  /** Epoch ms. */
  ts: number;
  argv: string[];
  exitCode: number;
  durationMs: number;
  output: string;
  /** The repository's name, with several open — IntelliJ's console says `[root] git …`. */
  repo?: string;
}

// ---------------------------------------------------------------------------
// Branches pane (P12-T2)
// ---------------------------------------------------------------------------

export interface LogBranchesDto {
  /** Current branch name; undefined when detached. */
  current?: string;
  detached: boolean;
  /**
   * `upstream` is the branch's tracked remote branch (`origin/main`): a row
   * that carries both draws them as one label, as IntelliJ does.
   */
  locals: Array<{ name: string; favorite: boolean; upstream?: string }>;
  remotes: Array<{ remote: string; branches: string[] }>;
  tags: string[];
  /** user.email — what "Show my commits" filters the log by. */
  myAuthor?: string;
  /** user.name — what "Highlight my commits" matches row authors against. */
  myName?: string;
}

export interface LogBranchActionParamsDto {
  /** A `branchActions.ts` id, or 'new' (the rail's `+`, no ref needed). */
  action: string;
  name?: string;
  type?: 'local' | 'remote' | 'tag';
}

// ---------------------------------------------------------------------------
// Worktrees pane (POST-P14k)
// ---------------------------------------------------------------------------

/**
 * One worktree row. `path` is the identity the host resolves back to a
 * `WorktreeInfo` — the pane never holds a live handle, so a row acted on after
 * the list moved underneath it fails on the host's own lookup rather than on a
 * stale object.
 */
export interface LogWorktreeDto {
  path: string;
  /** Branch name, or undefined when detached or bare. */
  branch?: string;
  /** Short HEAD sha, for the detached label. */
  head?: string;
  isMain: boolean;
  bare: boolean;
  locked: boolean;
  lockReason?: string;
  prunable: boolean;
  prunableReason?: string;
}

export interface LogWorktreesDto {
  /** One group per workspace repository, in `core.repos` order. */
  repos: Array<{ root: string; label: string; worktrees: LogWorktreeDto[] }>;
}

export interface LogWorktreeActionParamsDto {
  action: 'add' | 'open' | 'remove' | 'lock' | 'unlock' | 'prune' | 'refresh';
  /** The repository the row belongs to; required for every action but none is trusted blindly. */
  repoRoot?: string;
  /** The acted-on worktree; absent for `add` / `prune` / `refresh`. */
  path?: string;
}

export interface CommitDetailsDto {
  sha: string;
  parents: string[];
  authorName: string;
  authorEmail: string;
  authorTime: number;
  committerName: string;
  committerEmail: string;
  committerTime: number;
  /** P12-T4: `%G?` GPG state (G/B/U/X/Y/R/E/N). Absent from older hosts. */
  signature?: string;
  refs: string[];
  body: string;
  files: CommitFileDto[];
}

/**
 * Requests and events about one Log tab carry its id as `logTab` (absent means
 * the main tab, `MAIN_LOG_TAB`): init, page, details, commitMessage, setFilter,
 * the pickers, setRoot, the diffs, select, branches, branchAction,
 * changedFiles, showFileHistory, containedBranches, goTo, rangeCounts,
 * showFilesDiff, authors, refresh and goToRef; and back, rows, reset, reveal,
 * branchesChanged and focusFilter.
 */
/** `git rev-list --left-right --count a...b`. */
export interface LogRangeCountsDto {
  /** Commits only on `a`. */
  readonly left: number;
  /** Commits only on `b`. */
  readonly right: number;
}

export const LOG_METHODS = {
  /** webview → host */
  /** The Log tabs (`LogTabsDto`), asked for once before any tab starts. */
  tabs: 'log/tabs',
  /** The strip's `+`: a new tab copying `{ from }`'s filters; answers `{ logTab }`. */
  openTab: 'log/openTab',
  /** `{ tabs }`: × and the tab menu's Close Tab / Close Other Tabs / Close All Tabs. */
  closeTabs: 'log/closeTabs',
  /** `{ logTab }`: the user brought a Log tab forward; commands act on it from now on. */
  activateTab: 'log/activateTab',
  init: 'log/init',
  page: 'log/page',
  details: 'log/details',
  /**
   * POST-P14x: one commit's full message, for the row hover. Deliberately not
   * a field on `LogRowDto` — a 100k-commit page would carry every body it
   * will never show, and `details` costs a `--name-status` nobody hovering
   * has asked for.
   */
  commitMessage: 'log/commitMessage',
  setFilter: 'log/setFilter',
  pickAuthors: 'log/pickAuthors',
  pickDates: 'log/pickDates',
  pickPaths: 'log/pickPaths',
  /** `Paths ▾ · Select in Tree…` — a tree-ordered pick over the tracked paths. */
  pickPathsInTree: 'log/pickPathsInTree',
  /** `Paths ▾ · Roots` — show a different workspace repository. */
  setRoot: 'log/setRoot',
  openFileDiff: 'log/openFileDiff',
  openAllDiffs: 'log/openAllDiffs',
  copy: 'log/copy',
  /** P12-T1: the one host-side selection model every pane and command reads. */
  select: 'log/select',
  /** P12-T2: the Branches pane's ref snapshot. */
  branches: 'log/branches',
  /** P12-T2: one rail/context action on a ref, run through the shared registry. */
  branchAction: 'log/branchAction',
  /** P12-T3: the Changed Files pane — single commit or a multi-select aggregate. */
  changedFiles: 'log/changedFiles',
  /** P12-T3: `Show History for Revision` on a file row. */
  showFileHistory: 'log/showFileHistory',
  /** P12-T4: lazy `git branch --contains` — on click, never on selection. */
  containedBranches: 'log/containedBranches',
  /** P12-T4: parent-link navigation — reveal + select a sha in the graph. */
  goTo: 'log/goTo',
  /** How many commits are only on each side of the tab's range (`LogRangeCountsDto`). */
  rangeCounts: 'log/rangeCounts',
  /** Show Files Diff: every file that differs between the two ends of the tab's range. */
  showFilesDiff: 'log/showFilesDiff',
  /** P12-T5: author list for the User ▾ dropdown. */
  authors: 'log/authors',
  /** P12-T5: the toolbar's refresh. */
  refresh: 'log/refresh',
  /** P12-T5: Go to Hash/Branch/Tag — resolve a ref and reveal it. */
  goToRef: 'log/goToRef',
  /** P12-T5: persist the current filter as a named preset. */
  savePreset: 'log/savePreset',
  /** P12-T5: delete a named preset. */
  deletePreset: 'log/deletePreset',
  /** P12-T8: the Console tab's ring (delta read via afterSeq). */
  consoleEntries: 'log/console',
  /** P12-T8: clear the ring. */
  consoleClear: 'log/consoleClear',
  /** POST-P14k: the Worktrees tab's list, every repository at once. */
  worktrees: 'log/worktrees',
  /** POST-P14k: one row/toolbar action, dispatched to the `geet.worktree.*` commands. */
  worktreeAction: 'log/worktreeAction',
  /**
   * A toggle in `Presentation Settings ▾` or `Branches Pane Settings`:
   * `Partial<LogPresentationDto>` in, the resulting `LogPresentationDto` out.
   */
  setPresentation: 'log/setPresentation',
  /** host → webview events */
  evtRows: 'log/rows',
  evtReset: 'log/reset',
  /**
   * The tab's text became an expression git cannot read, or stopped being one:
   * the rows on show are still the right ones (`LogFilterStateDto`, POST-P14ey).
   */
  evtFilter: 'log/filterChanged',
  /** `{ logTab, sha, path? }`: select the commit and, with `path`, that file of its (POST-P14fd). */
  evtReveal: 'log/reveal',
  /** A diff opened from the pane moved to another of its files: `{ logTab, sha, path }`. */
  evtDiffFile: 'log/diffFile',
  /** The file whose diff, opened from this tab's pane, is on screen, or none (`LogDiffOnScreenDto`). */
  evtDiffOnScreen: 'log/diffOnScreen',
  /** P12-T2: refs changed (branch created/deleted, favorite toggled…). */
  evtBranches: 'log/branchesChanged',
  /**
   * A repository joined or left the workspace, so `Paths ▾ · Roots` changed.
   * Sent on its own rather than through `evtReset`, which restarts paging and
   * drops the selection — too much for a list that only names repositories.
   */
  evtRoots: 'log/rootsChanged',
  /**
   * A presentation setting changed (`LogPresentationDto`), from a menu or from the
   * Settings editor. Sent on its own rather than through `evtReset`: how a ref is
   * drawn is no reason to re-run `git log` or drop the selection.
   */
  evtPresentation: 'log/presentationChanged',
  /** The Log tabs changed (`LogTabsDto`): opened, closed, refiltered, or one picked by a command. */
  evtTabs: 'log/tabsChanged',
  /** P12-T8: the command ring grew or was cleared (throttled, payload-free). */
  evtConsole: 'log/consoleChanged',
  /** POST-P14k: a worktree was added/removed/locked, or a repo's refs moved (payload-free). */
  evtWorktrees: 'log/worktreesChanged',
  /** P10-T2: keyboard parity — move focus into the filter search box. */
  evtFocusFilter: 'log/focusFilter',
  /**
   * POST-P14af: switch to one of the tool window's tabs (`{ tab }`: a Log tab
   * id, `console` or `worktrees`) — what a push notification's `Show Details`
   * does, IntelliJ's "Show details in console".
   */
  evtShowTab: 'log/showTab',
} as const;

/**
 * What callers ask the Git tool window to show: `log` is whichever Log tab is
 * active, which is the main tab unless the user brought another forward.
 */
export type LogTab = 'log' | 'console' | 'worktrees';

// ---------------------------------------------------------------------------
// Interactive rebase editor (P5-T2) — host ⇄ webview DTOs
// ---------------------------------------------------------------------------

export type RebaseActionDto = 'pick' | 'reword' | 'squash' | 'fixup' | 'drop';

export interface RebaseRowDto {
  /** Full sha. */
  sha: string;
  shortSha: string;
  subject: string;
  authorName: string;
  /** Unix seconds. */
  authorTime: number;
  /** Full original commit message (reword prefill / squash concatenation). */
  message: string;
  action: RebaseActionDto;
  /** Custom message set in the dialog (reword / squash-with-message). */
  newMessage?: string;
}

export type RebasePhaseDto = 'edit' | 'running' | 'paused' | 'done';

export interface RebaseStateDto {
  repoRoot: string;
  branch: string;
  baseSha: string;
  baseShort: string;
  /** Oldest first — exactly the todo order. */
  rows: RebaseRowDto[];
  /** Range reaches published history — Start requires acknowledgement. */
  published: boolean;
  phase: RebasePhaseDto;
  progress?: { step?: number; total?: number };
  /** Per-step log lines shown in progress mode. */
  log: string[];
  outcome?: 'completed' | 'failed' | 'aborted' | 'refused-merges';
  /** Conflicted paths while paused. */
  conflicts?: string[];
}

export interface RebaseStartParamsDto {
  entries: Array<{ sha: string; action: RebaseActionDto; message?: string }>;
  forceAcknowledged: boolean;
}

export const REBASE_METHODS = {
  /** webview → host */
  init: 'rebase/init',
  start: 'rebase/start',
  cancel: 'rebase/cancel',
  continue: 'rebase/continue',
  skip: 'rebase/skip',
  abort: 'rebase/abort',
  /** host → webview events */
  evtState: 'rebase/state',
  /** Context-menu "Reset Action" on a row → back to pick. */
  evtResetAction: 'rebase/resetAction',
} as const;

// ---------------------------------------------------------------------------
// Branches panel (new-way-4)
// ---------------------------------------------------------------------------

/** A ref as the Branches panel draws it: the fields its rows and cards read. */
export interface BranchPanelRefDto {
  /** Short name: `main`, `origin/main`, `v1.0`. */
  readonly name: string;
  readonly sha: string;
  /** Unix seconds: the tip commit's date (an annotated tag's own). */
  readonly date?: number;
  readonly subject?: string;
  /** Local branches: the remote branch it tracks, `origin/main`. */
  readonly upstream?: string;
  /** Commits the branch has and its upstream lacks: what a push sends. */
  readonly ahead?: number;
  /** Commits the upstream has and the branch lacks: what an update brings. */
  readonly behind?: number;
  /** The tracked remote branch has been deleted. */
  readonly gone?: boolean;
  /** The checked-out branch (local branches only). */
  readonly current?: boolean;
  /** Remote branches: the remote's name, `origin`. */
  readonly remote?: string;
  /**
   * POST-P14do, local branches: the last time HEAD was on it, unix seconds, from
   * the reflog's switches. When it was left, or for the branch checked out now,
   * when it was switched to. Absent when the reflog has no switch to or from it.
   */
  readonly used?: number;
}

/**
 * POST-P14do: the orders the Branches panel's tabs can list in, each its own
 * `geet.branches.*SortOrder` setting. Recently Used is the last time you were on a
 * branch, which only a local branch has; Version is git's own `version:refname`.
 */
export type LocalSortOrder = 'recentlyUsed' | 'name' | 'lastCommit';
export type RemoteSortOrder = 'name' | 'lastCommit';
export type TagSortOrder = 'newestFirst' | 'version';

/** Each tab's orders, the default first: as `package.json` lists them. */
export const LOCAL_SORT_ORDERS: readonly LocalSortOrder[] = ['recentlyUsed', 'name', 'lastCommit'];
export const REMOTE_SORT_ORDERS: readonly RemoteSortOrder[] = ['name', 'lastCommit'];
export const TAG_SORT_ORDERS: readonly TagSortOrder[] = ['newestFirst', 'version'];

/** Git is in the middle of something in a repository. */
export interface BranchPanelOperationDto {
  readonly kind: 'merge' | 'rebase' | 'cherry-pick' | 'revert';
  /** Conflicted paths still to resolve. */
  readonly conflicts: number;
  /** Rebase progress, when git reports it. */
  readonly step?: number;
  readonly total?: number;
  /**
   * POST-P14dz: the branch a rebase is rebasing (git's `head-name`); absent for
   * the rebase of a detached HEAD, and for every other operation.
   */
  readonly branch?: string;
}

export interface BranchPanelRepoDto {
  readonly root: string;
  /** The name every Geet surface uses for this root. */
  readonly label: string;
  /** Palette slot: the colour the log's `Roots` gives the same repository. */
  readonly colorIdx: number;
  /** The checked-out branch; absent when HEAD is detached. */
  readonly head?: string;
  readonly detached: boolean;
  readonly headSha?: string;
  /** No commit yet. */
  readonly unborn: boolean;
  readonly upstream?: string;
  readonly ahead?: number;
  readonly behind?: number;
  readonly upstreamGone?: boolean;
  /** Changed files, staged or not, untracked included. */
  readonly changes: number;
  readonly operation?: BranchPanelOperationDto;
  /** A fetch Geet started is running here. */
  readonly fetching: boolean;
  /**
   * POST-P14dj: a push is running here, or being prepared: the row's push
   * button spins. A push of one repository has no dialog to show it was taken.
   */
  readonly pushing?: boolean;
  readonly locals: readonly BranchPanelRefDto[];
  readonly remotes: readonly BranchPanelRefDto[];
  readonly tags: readonly BranchPanelRefDto[];
  /** Starred branches. */
  readonly favorites: readonly string[];
  /** What "merged" is measured against: the remote's default branch, `origin/main`. */
  readonly mainBranch?: string;
  /** Local branches with commits of their own, all of which have reached `mainBranch`. */
  readonly merged: readonly string[];
}

export interface BranchPanelStateDto {
  readonly repos: readonly BranchPanelRepoDto[];
  readonly showTags: boolean;
  readonly showInOut: boolean;
  readonly groupByFolder: boolean;
  /**
   * `geet.branches.showRepositoryDots`: a branch row carries a dot per
   * repository in view. Off by default; a card lists the repositories anyway.
   */
  readonly showRepositoryDots: boolean;
  /** POST-P14do: `geet.branches.localSortOrder`, the Local tab's order. */
  readonly localSortOrder: LocalSortOrder;
  /** POST-P14do: `geet.branches.remoteSortOrder`, the Remote tab's order. */
  readonly remoteSortOrder: RemoteSortOrder;
  /** POST-P14do: `geet.branches.tagSortOrder`, the Tags tab's order. */
  readonly tagSortOrder: TagSortOrder;
  /** A fetch of every repository is running. */
  readonly fetchingAll: boolean;
  /** The host's clock when this was built, unix seconds: ages are measured from it. */
  readonly now: number;
  /** The log's lane palette, so a repository's colour here is its colour there. */
  readonly palette: 'default' | 'colorBlind';
  /** `geet.keymap.intellij`: Ctrl+T, Ctrl+K and Ctrl+Shift+K are bound, so the menu names them. */
  readonly intellijKeymap?: boolean;
  /**
   * POST-P14dj: a push of one repository opens the Push dialog
   * (`geet.push.dialog` `always`), so its items say `Push…`; otherwise it goes
   * straight away, and they say `Push`.
   */
  readonly pushOneOpensDialog?: boolean;
  /**
   * POST-P14ce: the repositories picked, kept by the host since the Commit
   * window follows them too; none for every repository.
   */
  readonly scope?: readonly string[];
}

export type BranchPanelRefKind = 'local' | 'remote' | 'tag';

/**
 * What a gesture on a branch row is about: one ref name, in the repositories
 * the row stands for — the one repository of a single-root workspace, or in a
 * multi-root one every repository in view that has the ref.
 */
export interface BranchPanelTargetDto {
  readonly kind: BranchPanelRefKind;
  readonly name: string;
  readonly roots: readonly string[];
}

/** One repository's half of a branch card. Read when the card opens: it costs git calls. */
export interface BranchPanelRepoDetailsDto {
  readonly root: string;
  readonly author?: string;
  /** Unix seconds of the tip commit. */
  readonly date?: number;
  /** Against the repository's checked-out branch; absent for that branch itself. */
  readonly vsHead?: {
    /** What HEAD is: the branch name, or a short sha when detached. */
    readonly head: string;
    /** Commits on the ref that HEAD lacks. */
    readonly ahead: number;
    /** Commits on HEAD that the ref lacks. */
    readonly behind: number;
  };
  /** A remote branch: the local branch tracking it. */
  readonly trackedBy?: string;
}

export interface BranchPanelButtonDto {
  readonly run: BranchPanelRunDto;
  /** Short, for the button: `Merge into main`. */
  readonly label: string;
  /** Whole, for the tooltip: `Merge 'feature/x' into 'main'`. */
  readonly title: string;
  readonly icon: string;
}

export interface BranchPanelDetailsDto {
  readonly repos: readonly BranchPanelRepoDetailsDto[];
  /** The card's buttons: the two or three actions that matter most for this ref now. */
  readonly buttons: readonly BranchPanelButtonDto[];
}

/**
 * What the Branches panel's `⋯` menu (the Repositories panel's until POST-P14co) does to the repositories in view
 * (POST-P14by): Update Project, its Without Fetching, Commit, Push.
 */
export type BranchPanelInViewVerb = 'update' | 'updateWithoutFetch' | 'commit' | 'push';

/** Something to do, sent back to `branches/run`. */
export type BranchPanelRunDto =
  | {
      /** A `branchActions` action on a target. */
      readonly type: 'action';
      readonly target: BranchPanelTargetDto;
      readonly action: string;
      /** Only in this one of the target's repositories. */
      readonly root?: string;
    }
  | {
      /** A Geet command, given the repository's root (or nothing: every root). */
      readonly type: 'command';
      readonly command: string;
      readonly root?: string;
      /** A second argument, after the root: a branch name. */
      readonly arg?: string;
    }
  | {
      /**
       * The `⋯` menu's Update, Commit and Push (POST-P14bx, POST-P14by), of what
       * the panel shows: `roots`, the repositories in view, or none for the
       * project, every repository.
       */
      readonly type: 'inView';
      readonly verb: BranchPanelInViewVerb;
      readonly roots: readonly string[];
    }
  | {
      /** Opens the panel's own New Branch form, starting at `from`. */
      readonly type: 'newBranch';
      readonly from: string;
      readonly roots: readonly string[];
    }
  | {
      /**
       * POST-P14ax: one branch checked out in every one of `roots` that has it,
       * locally or on a remote; with no `name`, a picker of every branch first.
       */
      readonly type: 'checkoutAcross';
      readonly roots: readonly string[];
      readonly name?: string;
      /** Where to take it from where no local branch has the name. */
      readonly remote?: string;
    };

/** A menu entry the host built; the webview draws it and sends `run` back. */
export type BranchPanelMenuItemDto =
  | {
      readonly kind: 'item';
      readonly label: string;
      readonly run: BranchPanelRunDto;
      readonly accelerator?: string;
      readonly icon?: string;
    }
  | {
      readonly kind: 'submenu';
      readonly label: string;
      readonly items: readonly BranchPanelMenuItemDto[];
      readonly icon?: string;
    }
  | { readonly kind: 'separator' }
  | { readonly kind: 'header'; readonly label: string };

/** The New Branch form, submitted. */
export interface BranchPanelCreateDto {
  readonly name: string;
  /** Where it starts: a ref every chosen repository has, or `HEAD` for each one's own. */
  readonly from: string;
  readonly roots: readonly string[];
  readonly checkout: boolean;
}

export interface BranchPanelCreateResultDto {
  readonly ok: boolean;
  /** Why not, for the form to show. */
  readonly error?: string;
}

/**
 * A repository's `Show in New Log Tab`: its history at HEAD in a Log tab of
 * its own. With one repository, the Branches panel's toolbar `⋯` offers it
 * under Repository (POST-P14dy).
 */
export const REPOSITORY_LOG_TAB_COMMAND = 'geet.repositories.showInLog';

/**
 * POST-P14eh: a repository's `Show Branches` (its menu; a double-click on its
 * row in the Repositories panel): its branches in the Branches panel, which
 * comes into view, expanded if it was collapsed, with the keyboard in its
 * filter. The pick becomes that repository, unless it already holds it among
 * others.
 */
export const REPOSITORY_BRANCHES_COMMAND = 'geet.repositories.showBranches';

/** Panel switches the webview can turn on or off; each is a `geet.branches.*` setting. */
export type BranchPanelSettingKey = 'showTags' | 'showIncomingOutgoing' | 'groupByFolder' | 'showRepositoryDots';

/** POST-P14do: the panel's orders the webview can change; each is a `geet.branches.*` setting. */
export type BranchPanelSortKey = 'localSortOrder' | 'remoteSortOrder' | 'tagSortOrder';

/**
 * POST-P14co: which of the two side-bar panels a page is. One webview app draws
 * both, told which by its page (`window.__geetInitialState.role`):
 * - `repositories`: the Repositories panel, every repository with what it has
 *   checked out (`geet.repositoryList`);
 * - `branches`: the Branches panel, the filter and the branches under their
 *   tabs (`geet.branches`). With one repository it is the only one, and it
 *   starts with that repository's current branch.
 */
export type BranchPanelRole = 'repositories' | 'branches';

/** What a panel's page is told when it is built (`window.__geetInitialState`). */
export interface BranchPanelInitialStateDto {
  readonly role: BranchPanelRole;
}

/**
 * webview → host, from a side-bar page (the Repositories and Branches panels,
 * the Commit window; POST-P14ej): one of its menus or pop-ups closed because
 * the page lost focus, perhaps to a click on a view's bar, which folds that
 * view (`collapseGuard.ts`). No params.
 */
export const MENU_CLOSED_BY_BLUR_METHOD = 'ui/menuClosedByBlur';

/**
 * The reveal key (`Shift+Alt+R`, `⌥⌘R`, `Ctrl+Alt+R`) in the Log's Changed
 * Files and in the History panel (POST-P14fe): the page's half is
 * `useListRevealKey`, the host's `wireRevealKey`. The Commit window, which had
 * it first, does the same with `treeFocus`, `evtRevealRow` and `reveal`.
 */
export const REVEAL_KEY_METHODS = {
  /** webview → host: the list gained or lost the keyboard (`{ focused }`), for the key's `when`. */
  focus: 'revealKey/focus',
  /** host → webview: the key was pressed; the page answers with `reveal` for the keyboard's row. No params. */
  evtPressed: 'revealKey/pressed',
  /** webview → host: show this row in the system's file manager (`RevealRowDto`). */
  reveal: 'revealKey/reveal',
} as const;

/** The row to show: a file names its file, a folder its folder (`.`, the repository's own). */
export type RevealRowDto = CommitRevealParamsDto;

/**
 * A repository above the open folders (POST-P14fg), in a panel that has no
 * repository to show: it says there is one, and offers to open it. The page's
 * half is `ParentRepos.tsx`, the host's `wireParentRepos`.
 */
export const PARENT_REPOS_METHODS = {
  /** webview → host → `ParentReposDto`. */
  state: 'parentRepos/state',
  /** host → webview: it changed (a `ParentReposDto`). */
  evtChanged: 'parentRepos/changed',
  /** webview → host: open the ones waiting. No params. */
  open: 'parentRepos/open',
  /** webview → host: show `geet.openRepositoryInParentFolders` in the settings. No params. */
  settings: 'parentRepos/settings',
} as const;

export interface ParentReposDto {
  /** The repositories found above the open folders and not opened. */
  waiting: readonly string[];
  /** The ones being opened now. */
  opening: readonly string[];
}

export const BRANCHES_METHODS = {
  /**
   * webview → host: the first paint; answers a `BranchPanelStateDto`. POST-P14ce:
   * `{ scope? }`, the pick the panel kept itself until then, which the host
   * adopts once.
   */
  init: 'branches/init',
  /** host → webview: the state changed. */
  evtState: 'branches/state',
  /**
   * webview → host: a branch card's details (`{ target, scope? }` → `BranchPanelDetailsDto`).
   * `scope` is every repository in view, which a checkout across them reaches beyond
   * the ones the row stands for: a branch only on their remote (POST-P14ax).
   */
  details: 'branches/details',
  /** webview → host: a branch row's menu (`{ target, scope? }`) or a repository's (`{ root }`). */
  menu: 'branches/menu',
  /** webview → host: run a `BranchPanelRunDto` (`{ run }`). */
  run: 'branches/run',
  /** webview → host: star or unstar a branch (`{ target, on }`). */
  favorite: 'branches/favorite',
  /** webview → host: the New Branch form (`BranchPanelCreateDto` → `BranchPanelCreateResultDto`). */
  create: 'branches/create',
  /**
   * webview → host: change a panel setting (`{ key, value }`): a switch
   * (`BranchPanelSettingKey`, a boolean) or, POST-P14do, an order
   * (`BranchPanelSortKey`, one of its tab's orders).
   */
  setting: 'branches/setting',
  /** webview → host: Fetch every repository; resolves when it is done. */
  fetchAll: 'branches/fetchAll',
  /** webview → host: one branch dropped onto another (`{ source, target }`). */
  drop: 'branches/drop',
  /** host → webview, to the Branches panel: open the New Branch form (`{ from?, roots? }`). */
  evtNewBranch: 'branches/newBranch',
  /**
   * host → webview, to the Branches panel: put the cursor in the filter field.
   * (POST-P14co's `branches/searchFor`, which brought typing in the Repositories
   * panel here, went when that panel got a filter of its own, POST-P14cp.)
   */
  evtFocusFilter: 'branches/focusFilter',
  /**
   * webview → host (POST-P14ce): the repositories picked (`{ roots }`; none for
   * every one), which the Commit window follows. Answers the pick as kept
   * (`{ roots }`).
   */
  setScope: 'branches/setScope',
  /**
   * host → webview (POST-P14ce): the pick changed elsewhere: the other panel
   * (POST-P14co), the Commit window's Show all or Show Only This Repository
   * (`{ roots }`).
   */
  evtScope: 'branches/scope',
  /**
   * host → webview, to the Repositories panel (POST-P14ce): a name on the
   * Commit window's filter bar: the keyboard on that repository's row
   * (`{ root }`). The pick stays as it is.
   */
  evtRevealRepo: 'branches/revealRepo',
  /**
   * webview → host, an event from the Branches panel (POST-P14en): the branch
   * whose card is open (`{ target }`, a `BranchPanelTargetDto`), or none
   * (`{}`). The History panel shows that branch while its card is open.
   */
  cardOpened: 'branches/cardOpened',
} as const;

/** One entry of a repository's menu (`repositoryMenu.ts`). */
export interface BranchesActionDto {
  readonly id: string;
  readonly label: string;
  readonly accelerator?: string;
  /** Group boundary before this entry — the menu draws a rule. */
  readonly separator?: boolean;
}

// ---------------------------------------------------------------------------
// The connected merge editor (POST-P14dm)
// ---------------------------------------------------------------------------

/**
 * One tab, three panes with their changes joined across the gaps: IntelliJ's
 * merge window. The page computes the chunks and keeps the result; the host
 * hands it the three texts and takes the result back on Apply.
 */
export const MERGE_EDITOR_METHODS = {
  /** webview → host request → `MergeEditorInitDto`. */
  init: 'mergeEditor/init',
  /** webview → host event: `MergeEditorStateDto`, whenever the counters move. */
  state: 'mergeEditor/state',
  /** webview → host request: `MergeEditorApplyDto` → `{ applied }`. */
  apply: 'mergeEditor/apply',
  /** webview → host request: `{ modified }` → `{ closed }`. */
  cancel: 'mergeEditor/cancel',
  /** webview → host request: `{ side, modified }` → `{ accepted }`. The whole file from one side. */
  acceptSide: 'mergeEditor/acceptSide',
  /** webview → host request: `{ side }` → the revision behind a pane, as text. */
  details: 'mergeEditor/details',
  /** host → webview event: `{ command }`, a palette command or key for the open editor. */
  evtCommand: 'mergeEditor/command',
  /** webview → host request: `{ scopeName }` → `MergeEditorGrammarDto | null`. */
  grammar: 'mergeEditor/grammar',
  /** webview → host request → `MergeEditorTokenThemeDto | null`; also host → webview when the theme changes. */
  tokenTheme: 'mergeEditor/tokenTheme',
  /**
   * webview → host request: `DocumentPositionDto & { trigger? }` → `CompletionListDto | null`.
   * VS Code's own completions for the Result (`languageBridge.ts`); `null` asks for the text again.
   */
  complete: 'mergeEditor/complete',
  /** webview → host request: `DocumentPositionDto` → the hovers' Markdown, `string[] | null`. */
  hover: 'mergeEditor/hover',
  /**
   * webview → host request: `MergeEditorSeparateDto` → `{ reopened }`. POST-P14dn,
   * `Reopen in Separate Editors`: the merge so far, handed to the separate editors (`handover.ts`).
   */
  separate: 'mergeEditor/separate',
} as const;

export type { CompletionItemDto, CompletionListDto, DocumentPositionDto } from '../merge/languageBridge';
export type { OpenChunk as MergeEditorOpenChunkDto } from '../merge/chunks/chunkModel';

export type MergeEditorCommand =
  | 'next'
  | 'previous'
  | 'applyLeft'
  | 'applyAll'
  | 'applyRight'
  | 'resolveSimple'
  | 'toggleSyncScroll'
  | 'apply'
  /** POST-P14dn: `Reopen in Separate Editors`. */
  | 'separate';

export interface MergeEditorInitDto {
  /** Repository-relative path, forward slashes. */
  path: string;
  /** VS Code's language id for the file. */
  languageId: string;
  left: { text: string; title: string };
  base: { text: string };
  right: { text: string; title: string };
  /** The line end the result is written with: the user's side's. */
  eol: '\n' | '\r\n';
  /** `geet.merge.autoApplyNonConflicting`. */
  autoApply: boolean;
  /** `geet.merge.autoResolveWhitespace`, for the magic wand. */
  wandWhitespace: boolean;
  /** The window's `editor.*` settings the panes follow. */
  editorOptions: Record<string, unknown>;
  /** How to colour the file as VS Code does, when its grammar was found. */
  language?: MergeEditorLanguageDto;
}

export interface MergeEditorStateDto {
  changes: number;
  conflicts: number;
  modified: boolean;
}

export interface MergeEditorApplyDto {
  text: string;
  /** Chunks left unresolved: the host asks before applying over them. */
  changes: number;
  conflicts: number;
}

/** POST-P14dn: the merge so far, for the separate editors to go on with. */
export interface MergeEditorSeparateDto {
  /** The Result as it stands. */
  text: string;
  /** The changes not yet dealt with, top to bottom (`ChunkModel.openChunks`). */
  chunks: OpenChunk[];
  /** The Result is no longer what the editor opened with. */
  modified: boolean;
}

/** A TextMate grammar an installed extension contributes for the file's language. */
export interface MergeEditorLanguageDto {
  scopeName: string;
  /** Scope → language id, for the code a grammar embeds (CSS in HTML). */
  embeddedLanguages: Record<string, string>;
  /** Scope → `string` | `comment` | `other`, where the grammar says so. */
  tokenTypes: Record<string, string>;
  balancedBracketScopes: string[];
  unbalancedBracketScopes: string[];
  /** Grammars that inject themselves into a scope: target scope → injecting scopes. */
  injections: Record<string, string[]>;
  /** The language's configuration file (brackets, comments), as its JSON text; absent when it has none. */
  configuration?: string;
}

export interface MergeEditorGrammarDto {
  /** The grammar file's text: JSON or a property list. */
  content: string;
  /** Its file name, which says which of the two it is. */
  path: string;
}

/** The colours of the code in the window's theme. */
export interface MergeEditorTokenThemeDto {
  name: string;
  /** `tokenColors` of the theme and of everything it includes, in order, then the user's own. */
  rules: Array<{
    scope?: string | string[];
    settings: { foreground?: string; background?: string; fontStyle?: string };
  }>;
  /** A theme written as a property list (`.tmTheme`): its text, which the page parses. */
  plist?: string;
}

// ---------------------------------------------------------------------------
// The History panel (POST-P14en)
// ---------------------------------------------------------------------------

/**
 * The side bar's History panel: one branch's story, newest first, as a list
 * (`git log --first-parent`), not a graph. The host says when something moved;
 * the page asks for what it shows, so a hidden panel costs nothing.
 */
export const HISTORY_METHODS = {
  /**
   * webview → host: what to show (`{ want, filter? }`: how many rows the page
   * has loaded, so a refresh keeps them, and its filter) → `HistoryStateDto`.
   */
  state: 'history/state',
  /** host → webview: what the panel shows moved; the page asks again. */
  evtChanged: 'history/changed',
  /** webview → host: the rows after the last one (`{ key, after, next? }`) → `HistoryRowsDto`. */
  more: 'history/more',
  /** webview → host: the commits a merge brought in (`{ key, sha }`) → `HistoryRowsDto`. */
  merged: 'history/merged',
  /** webview → host: the commits on the upstream not here yet (`{ key }`) → `HistoryRowsDto`. */
  incoming: 'history/incoming',
  /** webview → host: a commit's changed files (`{ key, sha }`) → `CommitFileDto[]`. */
  files: 'history/files',
  /**
   * webview → host: which of these commits the branch checked out has
   * (`{ key, shas }`) → `string[]`. Asked for the unfolded ones of another
   * branch, or incoming, for their files' menu (POST-P14fd).
   */
  inHead: 'history/inHead',
  /** webview → host: a file's diff (`HistoryOpenFileDto`). */
  openFile: 'history/openFile',
  /** webview → host: who committed to what is shown (`{ key }`) → `HistoryAuthorDto[]`. */
  authors: 'history/authors',
  /** webview → host: a gesture (`{ run }`, a `HistoryRunDto`). */
  run: 'history/run',
  /** host → webview: the title bar's Filter Commits was clicked; the page shows its filter. */
  evtFilter: 'history/showFilter',
  /** host → webview: the title bar's View Options was clicked; the page opens its menu. */
  evtViewOptions: 'history/viewOptions',
  /** webview → host: View Options changed (a `Partial<HistoryViewDto>`): the settings are written. */
  setView: 'history/setView',
} as const;

/** The History panel's View Options (POST-P14es): `geet.branchHistory.*`. */
export interface HistoryViewDto {
  /**
   * `showMergeCommits`: a merge is a row, the commits it brought in under it.
   * Off (POST-P14et), those commits take its place in the list.
   */
  mergeCommits: boolean;
  /**
   * `showBranchNames` (POST-P14fb): a commit's branches are named, or one branch
   * icon whose names are a hover away.
   */
  branchNames: boolean;
  /** `showTagNames`: a commit's tags are named, or one tag icon whose names are a hover away. */
  tagNames: boolean;
}

export const DEFAULT_HISTORY_VIEW: HistoryViewDto = { mergeCommits: true, branchNames: true, tagNames: true };

/**
 * The History panel's filter (POST-P14eu): commits whose message has `text`, by
 * any of `authors`; both, when both are given.
 */
export interface HistoryFilterDto {
  readonly text: string;
  readonly regex: boolean;
  readonly matchCase: boolean;
  readonly authors: ReadonlyArray<Pick<HistoryAuthorDto, 'name' | 'emails'>>;
}

/** Someone who committed: one name, and every address they used with it. */
export interface HistoryAuthorDto {
  readonly name: string;
  readonly emails: readonly string[];
  readonly commits: number;
  /** `user.email`, or `user.name`, is theirs. */
  readonly me?: true;
}

/** A branch or tag at a commit, as its row shows it. */
export interface HistoryRefDto {
  readonly name: string;
  readonly type: 'branch' | 'remote' | 'tag';
  /** The remote branch it tracks is at this commit too: one label for the two (POST-P14fb). */
  readonly tracked?: TrackedBranch;
}

/** One commit of the list. */
export interface HistoryCommitDto {
  readonly sha: string;
  readonly parents: readonly string[];
  readonly subject: string;
  readonly author: string;
  readonly authorEmail: string;
  /** Unix seconds. */
  readonly date: number;
  /** The other branches and the tags at this commit; the one shown and its upstream are left out. */
  readonly refs?: readonly HistoryRefDto[];
  /** Not pushed yet, in a flat list; the usual one counts them (`HistoryStateDto.unpushed`). */
  readonly unpushed?: true;
  /** The rest of the message, while its words are searched: the page shows the line that matched. */
  readonly body?: string;
}

export interface HistoryRowsDto {
  readonly rows: readonly HistoryCommitDto[];
  /** More come after the last. */
  readonly more: boolean;
  /** Where they go on from, in a flat list: sent back as it is. */
  readonly next?: string;
}

/** What the panel shows: one branch, tag or detached HEAD in one repository. */
export interface HistoryStateDto {
  /**
   * Which branch in which repository: what the page keeps its unfolded rows
   * and its scroll for. Another one starts afresh.
   */
  readonly subject: string;
  /** This answer: a request made for an older one is answered with nothing. */
  readonly key: string;
  /** Unix seconds, for the rows' ages. */
  readonly now: number;
  readonly view: HistoryViewDto;
  /** Nothing to show, and why: no repository, no commits yet. */
  readonly message?: string;
  readonly repo?: {
    readonly root: string;
    readonly label: string;
  };
  /** Several repositories are open: the top row names this one and offers the others. */
  readonly multiRepo: boolean;
  /** The branch shown: `feature/login`, `origin/main`, `v1.2`, `HEAD (detached at 1a2b3c4d)`. */
  readonly label: string;
  readonly kind: 'local' | 'remote' | 'tag' | 'detached';
  /** HEAD's commit, so a row can say it is HEAD's. */
  readonly headSha?: string;
  /** Shown because its card is open in the Branches panel: the branch the way back leads to. */
  readonly following?: { readonly back: string };
  /** Commits on the upstream not here yet. */
  readonly incoming?: {
    readonly count: number;
    readonly from: string;
    /** `pull` for the branch checked out, `update` for another local branch. */
    readonly action: 'pull' | 'update';
  };
  /**
   * The branch it started from, and how many of the first rows are its own:
   * the divider goes after them. Absent for the main branch itself, or when
   * there is none to compare with.
   */
  readonly base?: {
    readonly name: string;
    readonly own: number;
    /** Worked out, not picked by the user. */
    readonly auto: boolean;
  };
  /** How many of the first rows are not pushed yet; in a flat list each row says so itself. */
  readonly unpushed: number;
  readonly rows: readonly HistoryCommitDto[];
  readonly more: boolean;
  /**
   * The rows are not the branch's first parents: merges are left out, and what
   * they brought in is in their place (POST-P14et), or a filter is on.
   */
  readonly flat?: true;
  /** The rows are the ones the filter found (POST-P14eu). */
  readonly filtered?: true;
  /** git would not search for the filter's regular expression, and why. No rows then. */
  readonly refused?: string;
  /** Where more rows go on from, in a flat list. */
  readonly next?: string;
}

/** A file's diff, opened from a commit's row. */
export interface HistoryOpenFileDto {
  readonly key: string;
  readonly sha: string;
  readonly path: string;
  /** The commit's files, in the order shown: the diff walks on through them. */
  readonly files: readonly CommitFileDto[];
  /** A click: the list keeps the keyboard. Enter: the editor takes it. */
  readonly preserveFocus: boolean;
}

export type HistoryRunDto =
  /** Back to the branch checked out, from one followed from the Branches panel. */
  | { readonly type: 'back' }
  /** Pick another repository. */
  | { readonly type: 'pickRepo' }
  /** Pick the branch the divider compares with. */
  | { readonly type: 'pickBase' }
  /** Pull, or update the branch from its upstream. */
  | { readonly type: 'incoming' };
