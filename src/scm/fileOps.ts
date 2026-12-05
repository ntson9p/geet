/**
 * File-level operations & diff commands (P1-T4). Every git call goes through
 * the repo's OperationQueue; destructive ones declare the P9 snapshot labels.
 */
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { filesCount, untrackedFilesCount } from '../ui/counts';
import { notifySuccess } from '../ui/notify';
import type { Core, RepoHandle } from '../core/core';
import { literalPathspec, literalPathspecs } from '../core/git/pathspec';
import { noConflictsLeft, type StatusEntry } from '../core/model/statusEntry';
import { repoRelative } from '../core/util/paths';
import { diffTitle, makeRevUri } from '../core/vdocs/revContentProvider';
import { SNAPSHOT_LABELS } from '../localHistory/hooks';
import { chunked } from '../commit/changelists/moveChoices';
import { confirmModal } from '../ui/confirm';
import { pathListDetail } from '../ui/pathList';
import { folderOf } from '../ui/rowContext';
import { appendPatterns, planIgnoreEdits } from './gitignoreRules';
import { showInfo } from '../ui/notices';
import { untilAllReposOpen } from '../ui/reposOpening';

interface Selection {
  repo: RepoHandle;
  entries: StatusEntry[];
}

/**
 * Which side of a status entry an action is about. Once `SourceControlResource`
 * group membership; P14-T4 deleted the SourceControl, and this is all that was
 * ever load-bearing about it — `openDiffForResource` picks its diff pair from
 * this and nothing else.
 */
export type GroupId = 'merge' | 'staged' | 'changes' | 'untracked';

export class GeetResourceState {
  constructor(
    readonly repoRoot: string,
    readonly entry: StatusEntry,
    readonly group: GroupId,
  ) {}
}

/**
 * P14-T2: the commit window's native context menu passes a plain
 * `{repoRoot, relPath}` object rather than a resource state or a tree node.
 *
 * POST-P14v added `relPaths`, the whole Ctrl-clicked selection. `relPath`
 * stays beside it and always names the row the menu was opened on, so a
 * command that can only mean one file keeps a defined answer.
 */
interface FileContextArg {
  repoRoot: string;
  relPaths: string[];
}
function fileContextFrom(args: unknown[]): FileContextArg | undefined {
  for (const a of args) {
    if (typeof a !== 'object' || a === null) continue;
    const c = a as { repoRoot?: unknown; relPath?: unknown; relPaths?: unknown };
    if (typeof c.repoRoot !== 'string') continue;
    const many = Array.isArray(c.relPaths)
      ? c.relPaths.filter((p): p is string => typeof p === 'string')
      : [];
    // The clicked row leads, then the rest of the selection — `entries[0]` is
    // what the single-file commands act on, and it must be the row the user
    // actually pointed at.
    const one = typeof c.relPath === 'string' ? c.relPath : undefined;
    const relPaths = one === undefined ? many : [one, ...many.filter((p) => p !== one)];
    if (relPaths.length === 0) continue;
    return { repoRoot: c.repoRoot, relPaths };
  }
  return undefined;
}

/** Commit-window context, an explicit Uri, else the active editor. */
function normalize(core: Core, args: unknown[]): Selection | undefined {
  const ctx = fileContextFrom(args);
  if (ctx) {
    const repo = core.getRepo(ctx.repoRoot);
    if (!repo) return undefined;
    const entries = ctx.relPaths
      .map((rel) => repo.model.snapshot.statusEntries.find((e) => e.path === rel))
      .filter((e): e is StatusEntry => e !== undefined);
    return { repo, entries };
  }
  const uri = args.find((a): a is vscode.Uri => a instanceof vscode.Uri) ?? vscode.window.activeTextEditor?.document.uri;
  if (!uri || uri.scheme !== 'file') return undefined;
  const repo = core.repoForUri(uri);
  if (!repo) return undefined;
  const rel = repoRelative(repo.root, uri.fsPath);
  const entry = repo.model.snapshot.statusEntries.find((e) => e.path === rel);
  return entry ? { repo, entries: [entry] } : { repo, entries: [] };
}

function absPaths(repo: RepoHandle, entries: readonly StatusEntry[]): string[] {
  return entries.map((e) => path.join(repo.root, e.path));
}

/** Whether git tracks no file in `folder` (repository-relative); false when it cannot tell. */
async function tracksNothingIn(repo: RepoHandle, folder: string): Promise<boolean> {
  try {
    const result = await repo.queue.enqueue({
      label: vscode.l10n.t('Look for tracked files in {0}', folder),
      kind: 'read',
      run: (git, token) =>
        git.exec(repo.root, ['ls-files', '-z', '--', literalPathspec(folder)], {
          noOptionalLocks: true,
          allowNonZeroExit: true,
          token,
        }),
    });
    return result.exitCode === 0 && result.stdout.length === 0;
  } catch {
    return false;
  }
}

async function runGit(
  repo: RepoHandle,
  label: string,
  args: string[],
  destructive?: { snapshotLabel: string; snapshotPaths?: string[] },
  bypassHold = false,
): Promise<void> {
  await repo.queue.enqueue({
    label,
    kind: 'mutate',
    bypassHold,
    ...(destructive ? { isDestructive: true, ...destructive } : {}),
    run: async (git, token) => {
      await git.exec(repo.root, args, { token });
    },
  });
}

export async function openDiffForResource(core: Core, state: GeetResourceState): Promise<void> {
  const repo = core.getRepo(state.repoRoot);
  if (!repo) return;
  const entry = state.entry;
  const fileUri = vscode.Uri.file(path.join(repo.root, entry.path));

  if (state.group === 'untracked') {
    await vscode.window.showTextDocument(fileUri, { preview: true });
    return;
  }
  if (state.group === 'staged') {
    // Index ↔ HEAD; staged rename diffs old name at HEAD vs new in index.
    const headRel = entry.origPath ?? entry.path;
    const left = makeRevUri(repo.root, headRel, 'HEAD');
    const right =
      entry.x === 'D' ? makeRevUri(repo.root, entry.path, 'HEAD') : makeRevUri(repo.root, entry.path, ':0');
    if (entry.x === 'D') {
      await vscode.window.showTextDocument(right, { preview: true });
      return;
    }
    await vscode.commands.executeCommand('vscode.diff', left, right, diffTitle(entry.path, 'index'));
    return;
  }
  // changes/merge: index ↔ working tree.
  if (entry.y === 'D') {
    await vscode.window.showTextDocument(makeRevUri(repo.root, entry.path, ':0'), { preview: true });
    return;
  }
  const left = makeRevUri(repo.root, entry.path, ':0');
  await vscode.commands.executeCommand('vscode.diff', left, fileUri, diffTitle(entry.path, 'working-tree'));
}

export function registerFileOps(context: vscode.ExtensionContext, core: Core): void {
  const register = (id: string, fn: (...args: unknown[]) => Promise<void> | void): void => {
    context.subscriptions.push(vscode.commands.registerCommand(id, fn));
  };

  register('geet.openDiff', async (...args) => {
    const state = args.find((a): a is GeetResourceState => a instanceof GeetResourceState);
    if (state) {
      await openDiffForResource(core, state);
      return;
    }
    // Palette/editor invocation: diff the active file against the index.
    const sel = normalize(core, args);
    if (!sel || sel.entries.length === 0) return;
    await openDiffForResource(
      core,
      new GeetResourceState(sel.repo.root, sel.entries[0]!, 'changes'),
    );
  });

  register('geet.openDiffHead', async (...args) => {
    const sel = normalize(core, args);
    if (!sel || sel.entries.length === 0) return;
    const entry = sel.entries[0]!;
    const fileUri = vscode.Uri.file(path.join(sel.repo.root, entry.path));
    const left = makeRevUri(sel.repo.root, entry.origPath ?? entry.path, 'HEAD');
    await vscode.commands.executeCommand('vscode.diff', left, fileUri, diffTitle(entry.path, 'head'));
  });

  register('geet.openFile', async (...args) => {
    const sel = normalize(core, args);
    const state = args.find((a): a is GeetResourceState => a instanceof GeetResourceState);
    const target = state
      ? vscode.Uri.file(path.join(state.repoRoot, state.entry.path))
      : sel && sel.entries.length > 0
        ? vscode.Uri.file(path.join(sel.repo.root, sel.entries[0]!.path))
        : undefined;
    if (target) await vscode.window.showTextDocument(target, { preview: false });
  });

  register('geet.add', async (...args) => {
    const sel = normalize(core, args);
    if (!sel || sel.entries.length === 0) return;
    await runGit(
      sel.repo,
      vscode.l10n.t('Stage {0}', filesCount(sel.entries.length)),
      ['add', '-A', '--', ...literalPathspecs(sel.entries.map((e) => e.path))],
      undefined,
      noConflictsLeft(sel.repo.model.snapshot.statusEntries),
    );
  });

  register('geet.unstage', async (...args) => {
    const sel = normalize(core, args);
    if (!sel || sel.entries.length === 0) return;
    const paths = sel.entries.map((e) => e.path);
    await sel.repo.queue.enqueue({
      label: vscode.l10n.t('Unstage {0}', filesCount(paths.length)),
      kind: 'mutate',
      bypassHold: noConflictsLeft(sel.repo.model.snapshot.statusEntries),
      run: async (git, token) => {
        const r = await git.exec(sel.repo.root, ['restore', '--staged', '--', ...literalPathspecs(paths)], {
          token,
          allowNonZeroExit: true,
        });
        if (r.exitCode !== 0) {
          // Unborn HEAD: restore --staged needs a commit; rm --cached doesn't.
          await git.exec(sel.repo.root, ['rm', '--cached', '-r', '-q', '--', ...literalPathspecs(paths)], {
            token,
          });
        }
      },
    });
  });

  /**
   * POST-P14w — IntelliJ's `Add to .gitignore` on the Unversioned Files rows.
   *
   * The pattern goes into the **nearest existing** `.gitignore` at or above
   * the file, falling back to one at the repository root: a monorepo that
   * keeps a `.gitignore` per package expects the rule to land in that
   * package, not in a root file the whole tree reads. Writing is a plain file
   * edit, not a git call — `.gitignore` is ordinary content, and the status
   * refresh that follows is what makes the rows disappear.
   */
  register('geet.gitignore.add', async (...args) => {
    const sel = normalize(core, args);
    if (!sel || sel.entries.length === 0) return;
    const { repo } = sel;
    // Only paths git does not track: ignoring a tracked file changes nothing
    // (the index wins) and would leave a rule that quietly does nothing.
    const relPaths = sel.entries.filter((e) => e.kind === 'untracked').map((e) => e.path);
    if (relPaths.length === 0) {
      showInfo(
        vscode.l10n.t('Only unversioned files can be added to .gitignore.'),
      );
      return;
    }

    // POST-P14bf: a folder row of new files is one rule for the folder, as
    // IntelliJ writes it, rather than a line per file. Only when git tracks
    // nothing in it: `/src/` would also hide every file added to src later.
    let rules = relPaths;
    let folders = new Set<string>();
    const folder = folderOf(args);
    if (
      folder !== undefined &&
      relPaths.length === sel.entries.length &&
      relPaths.every((p) => p.startsWith(`${folder}/`)) &&
      (await tracksNothingIn(repo, folder))
    ) {
      rules = [folder];
      folders = new Set(rules);
    }

    // Every directory on the way up from each path, asked once.
    const candidates = new Set<string>();
    for (const rel of rules) {
      const parts = rel.split('/');
      for (let depth = 1; depth < parts.length; depth++) {
        candidates.add(parts.slice(0, depth).join('/'));
      }
    }
    const ignoreDirs = new Set<string>();
    await Promise.all(
      [...candidates].map(async (dir) => {
        try {
          await fsp.access(path.join(repo.root, dir, '.gitignore'));
          ignoreDirs.add(dir);
        } catch {
          // No ignore file here; the next directory up gets its turn.
        }
      }),
    );

    const written: string[] = [];
    for (const edit of planIgnoreEdits(rules, ignoreDirs, folders)) {
      const file = path.join(repo.root, edit.dir, '.gitignore');
      let existing = '';
      try {
        existing = await fsp.readFile(file, 'utf8');
      } catch {
        existing = ''; // the root fallback, which this call creates
      }
      const next = appendPatterns(existing, edit.patterns);
      if (next === undefined) continue;
      await fsp.writeFile(file, next, 'utf8');
      written.push(edit.dir === '' ? '.gitignore' : `${edit.dir}/.gitignore`);
    }
    if (written.length === 0) return;
    // The workspace watcher would get here on its own, debounced; the rows
    // vanishing the moment the menu closes is what makes the action legible.
    await repo.refresher.refreshNow();
    void vscode.window.setStatusBarMessage(
      vscode.l10n.t('Ignored {0} in {1}', filesCount(relPaths.length), written.join(', ')),
      4000,
    );
  });

  register('geet.rollbackFile', async (...args) => {
    const sel = normalize(core, args);
    if (!sel || sel.entries.length === 0) return;
    const tracked = sel.entries.filter((e) => e.kind !== 'untracked');
    const untracked = sel.entries.filter((e) => e.kind === 'untracked');
    // A dozen paths and a count, not every one: a big selection made a dialog taller than the screen.
    const fileList = pathListDetail(
      sel.entries.map((e) => e.path),
      (n) => vscode.l10n.t('… and {0} more', n),
    );
    const ok = await confirmModal(
      vscode.l10n.t('Roll back changes in {0}?', filesCount(sel.entries.length)),
      vscode.l10n.t(
        '{0}\n\nTracked files return to HEAD; untracked files are deleted. A Local History snapshot is taken first.',
        fileList,
      ),
      vscode.l10n.t('Roll Back'),
    );
    if (!ok) return;

    await sel.repo.queue.enqueue({
      label: vscode.l10n.t('Rollback {0}', filesCount(sel.entries.length)),
      kind: 'mutate',
      isDestructive: true,
      snapshotLabel: SNAPSHOT_LABELS.rollback,
      snapshotPaths: absPaths(sel.repo, sel.entries),
      run: async (git, token) => {
        // Sliced: one git call per 200 paths stays under Windows' command-line limit.
        for (const slice of chunked(tracked.map((e) => e.path))) {
          await git.exec(
            sel.repo.root,
            ['restore', '--source=HEAD', '--worktree', '--staged', '--', ...literalPathspecs(slice)],
            { token },
          );
        }
        for (const e of untracked) {
          await vscode.workspace.fs.delete(vscode.Uri.file(path.join(sel.repo.root, e.path)), {
            useTrash: false,
          });
        }
      },
    });
    // What the Rollback dialog says for the same operation.
    notifySuccess(vscode.l10n.t('Rolled back {0}.', filesCount(sel.entries.length)));
  });

  register('geet.cleanUntracked', async (...args) => {
    // POST-P14ed: it deletes files, so it never takes the first repository for
    // one still opening: it waits for them all.
    await untilAllReposOpen(core);
    const sel = normalize(core, args);
    const repo = sel?.repo ?? core.repos[0];
    if (!repo) return;
    const untracked = repo.model.snapshot.statusEntries.filter((e) => e.kind === 'untracked');
    if (untracked.length === 0) {
      showInfo(vscode.l10n.t('No untracked files to clean.'));
      return;
    }
    const ok = await confirmModal(
      vscode.l10n.t('Delete {0}?', untrackedFilesCount(untracked.length)),
      pathListDetail(
        untracked.map((e) => e.path),
        (n) => vscode.l10n.t('… and {0} more', n),
      ),
      vscode.l10n.t('Delete'),
    );
    if (!ok) return;
    await repo.queue.enqueue({
      label: vscode.l10n.t('Clean {0}', untrackedFilesCount(untracked.length)),
      kind: 'mutate',
      isDestructive: true,
      snapshotLabel: SNAPSHOT_LABELS.cleanUntracked,
      snapshotPaths: absPaths(repo, untracked),
      run: async (git, token) => {
        // POST-QA: sliced, as Rollback's restore is — every untracked path in
        // one argv outgrew Windows' command line on a big tree.
        for (const slice of chunked(untracked.map((e) => e.path))) {
          await git.exec(repo.root, ['clean', '-f', '-q', '--', ...literalPathspecs(slice)], { token });
        }
      },
    });
    notifySuccess(vscode.l10n.t('Deleted {0}.', untrackedFilesCount(untracked.length)));
  });

  register('geet.refresh', async () => {
    await Promise.all(core.repos.map((r) => r.refresher.refreshNow()));
  });
}
