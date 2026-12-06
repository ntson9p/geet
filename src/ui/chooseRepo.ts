/**
 * Which repository a command means (POST-QA F6).
 *
 * In a multi-root workspace, commands run from the palette used either to
 * refuse ("Open a repository first." with three repositories open) or to act
 * on the first repository found, silently: Geet: Push could push a
 * repository the user was not looking at. IntelliJ's Merge, Rebase, Reset,
 * Pull and Stash dialogs carry a *Git Root* chooser for this; Geet's
 * dialogs do not, so the choice is asked first.
 *
 * The order is the one every caller already used — the repository the command
 * names, else the active editor's — and only when neither says, and there is
 * more than one, a quick pick asks.
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Core, RepoHandle } from '../core/core';
import { canonicalKey } from '../core/repoDiscovery';
import { showInfo } from './notices';
import { repoPickOrder } from './repoPickOrder';
import { untilAllReposOpen } from './reposOpening';

/** The repository an argument names: a root path, a Uri, or an object carrying either. */
export function repoNamedBy(core: Core, arg: unknown): RepoHandle | undefined {
  if (typeof arg === 'string' && arg.length > 0) {
    return core.repos.find((r) => canonicalKey(r.root) === canonicalKey(arg));
  }
  if (arg instanceof vscode.Uri) return core.repoForPath(arg.fsPath);
  if (typeof arg === 'object' && arg !== null) {
    const o = arg as { repo?: unknown; repoRoot?: unknown; root?: unknown };
    if (typeof o.repo === 'object' && o.repo !== null && 'root' in o.repo) {
      const root = (o.repo as { root?: unknown }).root;
      if (typeof root === 'string') return repoNamedBy(core, root);
    }
    if (typeof o.repoRoot === 'string') return repoNamedBy(core, o.repoRoot);
    if (typeof o.root === 'string') return repoNamedBy(core, o.root);
  }
  return undefined;
}

/** Named by the argument, else the active editor's, else the only one — no asking. */
export function implicitRepo(core: Core, arg?: unknown): RepoHandle | undefined {
  const named = repoNamedBy(core, arg);
  if (named) return named;
  const doc = vscode.window.activeTextEditor?.document;
  if (doc && doc.uri.scheme === 'file') {
    const byEditor = core.repoForPath(doc.uri.fsPath);
    if (byEditor) return byEditor;
  }
  return core.repos.length === 1 ? core.repos[0] : undefined;
}

/**
 * POST-P14ed: waits, while the window's repositories are still opening, until
 * `implicitRepo` answers as it will once they all are: the repository the
 * argument names is open, or the editor's is (waited for: it opens next) —
 * else every one is, for "the only one", or a pick of them all.
 */
async function settleFor(core: Core, arg: unknown): Promise<void> {
  if (core.initialScanDone || repoNamedBy(core, arg) !== undefined) return;
  if (arg instanceof vscode.Uri) {
    if (arg.scheme === 'file' && (await core.repoForPathSettled(arg.fsPath)) !== undefined) return;
  } else if (arg === undefined || arg === null) {
    const doc = vscode.window.activeTextEditor?.document;
    if (doc?.uri.scheme === 'file' && (await core.repoForPathSettled(doc.uri.fsPath)) !== undefined) return;
  }
  await untilAllReposOpen(core);
}

/** `implicitRepo`, once it answers as it will when every repository is open (POST-P14ed). */
export async function implicitRepoSettled(core: Core, arg?: unknown): Promise<RepoHandle | undefined> {
  await settleFor(core, arg);
  return implicitRepo(core, arg);
}

/**
 * The repository the command acts on, asking when it is not clear. Undefined
 * when there is none, or the pick was dismissed — the command then does
 * nothing, which is what Escape means.
 */
export async function chooseRepo(core: Core, arg?: unknown, placeHolder?: string): Promise<RepoHandle | undefined> {
  const known = await implicitRepoSettled(core, arg);
  if (known) return known;
  if (core.repos.length === 0) {
    showInfo(vscode.l10n.t('Open a repository first.'));
    return undefined;
  }
  return pickRepo(core.repos, undefined, placeHolder);
}

/**
 * The repository a command acts on, **always asked** when several are open
 * and the argument names none (POST-P14bp). For a command easy to aim at the
 * wrong repository — Checkout Tag or Revision — where `chooseRepo`'s silent
 * use of the editor's repository is the very problem. That repository comes
 * first, marked, so Enter still takes it, but with its name on screen.
 *
 * `GEET_TEST_REPO_PICK` answers it in tests: a repository's root, or
 * anything else (`cancel`) for Escape.
 */
export async function askRepo(core: Core, arg?: unknown, placeHolder?: string): Promise<RepoHandle | undefined> {
  const named = repoNamedBy(core, arg);
  if (named) return named;
  // POST-P14ed: the pick lists every repository, so it waits for them all.
  await untilAllReposOpen(core);
  const namedNow = repoNamedBy(core, arg);
  if (namedNow) return namedNow;
  if (core.repos.length === 0) {
    showInfo(vscode.l10n.t('Open a repository first.'));
    return undefined;
  }
  if (core.repos.length === 1) return core.repos[0];
  const editor = implicitRepo(core);
  const ordered = repoPickOrder(core.repos, editor?.root, canonicalKey);
  const seeded = process.env['GEET_TEST_REPO_PICK'];
  if (seeded !== undefined) {
    return ordered.find((r) => canonicalKey(r.root) === canonicalKey(seeded));
  }
  return pickRepo(ordered, editor, placeHolder);
}

/** The quick pick itself: name, branch, path; `marked` says it has the open file. */
async function pickRepo(
  repos: readonly RepoHandle[],
  marked: RepoHandle | undefined,
  placeHolder: string | undefined,
): Promise<RepoHandle | undefined> {
  const items = repos.map((repo) => {
    const snap = repo.model.snapshot;
    const branch = snap.detached ? vscode.l10n.t('detached HEAD') : snap.headRef ?? '';
    const description = repo === marked ? vscode.l10n.t('{0} · has the open file', branch) : branch;
    return { label: path.basename(repo.root), description, detail: repo.root, repo };
  });
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: placeHolder ?? vscode.l10n.t('Select a repository'),
    matchOnDescription: true,
    matchOnDetail: true,
  });
  return picked?.repo;
}
