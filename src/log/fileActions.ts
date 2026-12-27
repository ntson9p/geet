/**
 * POST-P14eb — the log's Changed Files row menu, and the History panel's on a
 * file under a commit (POST-P14fd): what each item does. The owner chose the items from IntelliJ's changes-browser menu
 * (`Vcs.Log.ChangesBrowser.Popup`) and VS Code's Explorer menu:
 *
 *   Show Diff · Open File · Show File at Revision
 *   Compare with Local · Compare Before with Local
 *   Reveal in File Explorer · Reveal in Explorer View
 *   Copy Path · Copy Relative Path
 *   Cherry-Pick Selected Changes · Revert Selected Changes · Get from Revision… · Create Patch…
 *   History Up to Here
 *
 * The two Reveal items are the Commit window's own commands
 * (`revealInOS.ts`, `revealInExplorer.ts`): the row's payload names its
 * repository and path as theirs do. Everything else is here. A row's payload
 * (`fileMenuContext` in the webview, checked by `fileMenuArgsOf`) names the
 * files; their two ends come from the tab's change set, or for a History row
 * the commit's, read again here so the payload stays small.
 *
 * Cherry-Pick, Revert and Get change only the working tree: no commit, no
 * stage, HEAD where it was, as IntelliJ's. A Local History snapshot of the
 * files is taken first. Drop Selected Changes and Extract Selected Changes to
 * Separate Commit… (IntelliJ's history-rewriting pair) are not offered yet: the
 * owner asked for them later.
 */
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Core, RepoHandle } from '../core/core';
import { literalPathspec, literalPathspecs } from '../core/git/pathspec';
import { makeRevUri } from '../core/vdocs/revContentProvider';
import { chunked } from '../commit/changelists/moveChoices';
import { commitFiles } from '../history/commitFiles';
import { openCommitFile } from '../history/openCommitFile';
import { SNAPSHOT_LABELS } from '../localHistory/hooks';
import { changeRevs } from '../shared/changeRevs';
import type { CommitFileDto } from '../shared/protocol';
import { confirmModal } from '../ui/confirm';
import { copyPaths } from '../ui/copyPaths';
import { filesCount } from '../ui/counts';
import { showInfo } from '../ui/notices';
import { notifySuccess } from '../ui/notify';
import {
  diffGroups,
  diffPathSlices,
  fileMenuArgsOf,
  filesActedOn,
  LOG_FILE_COMMANDS,
  paneOrder,
  restoreGroups,
  shortRev,
  showDiffWalk,
  type FileMenuArgs,
} from './fileMenu';
import type { LogViewProvider } from './logView';

/** A menu's call, made concrete: its repository and the change set's records for its files. */
interface Resolved {
  readonly args: FileMenuArgs;
  readonly repo: RepoHandle;
  /** Every file of the change set. */
  readonly all: readonly CommitFileDto[];
  /** The files acted on, in the tree's order. */
  readonly files: readonly CommitFileDto[];
  readonly aggregate: boolean;
}

/** What Cherry-Pick and Revert did. Integration tests read it. */
export interface LogFileApplyRecord {
  readonly action: 'cherryPick' | 'revert';
  /** `already`: nothing to do, the files have the change (or, reverting, have not). */
  readonly status: 'applied' | 'already' | 'conflicts' | 'failed' | 'empty';
  readonly files: readonly string[];
  /** `applied`: the ones left as they were, which had it already. */
  readonly already?: readonly string[];
}

const recent: LogFileApplyRecord[] = [];

/** Whether the file or folder is there; a dangling link counts. */
async function onDisk(fullPath: string): Promise<boolean> {
  try {
    await fsp.lstat(fullPath);
    return true;
  } catch {
    return false;
  }
}

export function registerLogFileActions(
  context: vscode.ExtensionContext,
  core: Core,
  logView: LogViewProvider,
): void {
  const register = (id: string, fn: (arg: unknown) => Promise<void>): void => {
    context.subscriptions.push(vscode.commands.registerCommand(id, fn));
  };

  const resolve = async (arg: unknown): Promise<Resolved | undefined> => {
    const args = fileMenuArgsOf(arg);
    if (!args) return undefined;
    const repo = core.getRepo(args.repoRoot);
    if (!repo) return undefined;
    const all =
      args.logTab !== undefined
        ? (await logView.changedFilesOf(args.logTab, args.shas ?? [args.sha])).files
        : await commitFiles(repo, args.sha);
    const files = filesActedOn(all, args.relPaths);
    // The tab closed or showed another change set since the menu opened.
    if (files.length === 0) return undefined;
    return { args, repo, all, files, aggregate: args.shas !== undefined };
  };

  /** The files with an end after the change, and that end. */
  const afterOf = (r: Resolved): Array<{ file: CommitFileDto; rev: string; relPath: string }> =>
    r.files.flatMap((file) => {
      const revs = changeRevs(file, r.args.sha, r.aggregate);
      return revs.after !== undefined ? [{ file, rev: revs.after, relPath: revs.afterPath }] : [];
    });

  /** Where the change set's revision reads in a title: the commit, or `the selected commits`. */
  const revLabel = (r: Resolved): string =>
    r.aggregate ? vscode.l10n.t('the selected commits') : shortRev(r.args.sha);

  const fullPath = (repo: RepoHandle, relPath: string): string =>
    relPath === '.' ? repo.root : path.join(repo.root, ...relPath.split('/'));

  const saySomeGone = (gone: readonly string[]): void => {
    if (gone.length === 1) showInfo(vscode.l10n.t('{0} is no longer on disk.', gone[0]!));
    else if (gone.length > 1) showInfo(vscode.l10n.t('{0} are no longer on disk.', filesCount(gone.length)));
  };

  // ---- Show Diff · Open File · Show File at Revision -------------------------

  // The diff a click opens, walking the files acted on when they are several.
  register(LOG_FILE_COMMANDS.showDiff, async (arg) => {
    const r = await resolve(arg);
    if (!r) return;
    const walk = showDiffWalk(r.args, paneOrder(r.all, r.args.grouped));
    const byPath = new Map(r.all.map((f) => [f.path, f]));
    const chain = walk.files.map((p) => byPath.get(p)).filter((f): f is CommitFileDto => f !== undefined);
    const start = byPath.get(walk.start);
    if (!start || chain.length === 0) return;
    if (r.args.logTab !== undefined) await logView.openFileDiff(r.args.logTab, r.args.sha, start, chain, false);
    else await openCommitFile(core, r.repo, r.args.sha, start.path, chain, false);
  });

  // IntelliJ's Edit Source: the working-tree file, as it is now.
  register(LOG_FILE_COMMANDS.open, async (arg) => {
    const r = await resolve(arg);
    if (!r) return;
    const gone: string[] = [];
    for (const { relPath } of afterOf(r)) {
      const full = fullPath(r.repo, relPath);
      if (!(await onDisk(full))) {
        gone.push(relPath);
        continue;
      }
      await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(full), { preview: false });
    }
    saySomeGone(gone);
  });

  // IntelliJ's Open Repository Version: the file as the change left it, read-only.
  register(LOG_FILE_COMMANDS.showAtRevision, async (arg) => {
    const r = await resolve(arg);
    if (!r) return;
    const targets = afterOf(r);
    for (const { rev, relPath } of targets) {
      await vscode.commands.executeCommand('vscode.open', makeRevUri(r.repo.root, relPath, rev), {
        preview: targets.length === 1,
      });
    }
  });

  // ---- Compare with Local · Compare Before with Local ------------------------

  /**
   * One file: a diff of its version at `side` with the working tree's. Several:
   * VS Code's multi-file diff of them all, a file gone from disk as deleted.
   */
  const compareWithLocal = async (arg: unknown, side: 'before' | 'after'): Promise<void> => {
    const r = await resolve(arg);
    if (!r) return;
    const pairs = r.files.flatMap((file) => {
      const revs = changeRevs(file, r.args.sha, r.aggregate);
      const rev = side === 'after' ? revs.after : revs.before;
      if (rev === undefined) return [];
      // The working tree has the file under its name after the change.
      return [{ local: revs.afterPath, left: makeRevUri(r.repo.root, side === 'after' ? revs.afterPath : revs.beforePath, rev), rev }];
    });
    if (pairs.length === 0) return;
    if (pairs.length === 1) {
      const only = pairs[0]!;
      const full = fullPath(r.repo, only.local);
      if (!(await onDisk(full))) {
        saySomeGone([only.local]);
        return;
      }
      await vscode.commands.executeCommand(
        'vscode.diff',
        only.left,
        vscode.Uri.file(full),
        vscode.l10n.t('{0} ({1}) ⟷ Working Tree', path.posix.basename(only.local), shortRev(only.rev)),
      );
      return;
    }
    const changes: [vscode.Uri, vscode.Uri | undefined, vscode.Uri | undefined][] = [];
    for (const pair of pairs) {
      const full = fullPath(r.repo, pair.local);
      const uri = vscode.Uri.file(full);
      changes.push([uri, pair.left, (await onDisk(full)) ? uri : undefined]);
    }
    const at = r.aggregate
      ? vscode.l10n.t('the selected commits')
      : side === 'after'
        ? shortRev(r.args.sha)
        : `${shortRev(r.args.sha)}^`;
    await vscode.commands.executeCommand('vscode.changes', vscode.l10n.t('{0} ⟷ Working Tree', at), changes);
  };
  register(LOG_FILE_COMMANDS.compareWithLocal, (arg) => compareWithLocal(arg, 'after'));
  register(LOG_FILE_COMMANDS.compareBeforeWithLocal, (arg) => compareWithLocal(arg, 'before'));

  // ---- Copy Path · Copy Relative Path ----------------------------------------

  // VS Code's Explorer items: each row's own path, one a line.
  const copy = async (arg: unknown, as: 'path' | 'relativePath'): Promise<void> => {
    const args = fileMenuArgsOf(arg);
    const repo = args !== undefined ? core.getRepo(args.repoRoot) : undefined;
    if (!args || !repo) return;
    await copyPaths(args.rowPaths.map((p) => fullPath(repo, p)), as);
  };
  register(LOG_FILE_COMMANDS.copyPath, (arg) => copy(arg, 'path'));
  register(LOG_FILE_COMMANDS.copyRelativePath, (arg) => copy(arg, 'relativePath'));

  // ---- Cherry-Pick · Revert · Get · Create Patch -----------------------------

  /** git's empty tree in this repository's object format: a side the file is not on. */
  const emptyTreeOf = async (repo: RepoHandle): Promise<string> => {
    const result = await repo.queue.enqueue({
      label: 'empty tree',
      kind: 'read',
      run: (git, token) =>
        git.exec(repo.root, ['hash-object', '-t', 'tree', '--stdin'], {
          stdin: '',
          structured: true,
          noOptionalLocks: true,
          token,
        }),
    });
    return result.stdout.trim();
  };

  /**
   * The files' own changes as one patch at `target`: one `git diff` per pair of
   * ends, git writing every byte itself (`--output`), binary content included.
   * Returns whether it holds anything.
   */
  const writeFilesPatch = async (r: Resolved, target: string): Promise<boolean> => {
    const groups = diffGroups(r.files, r.args.sha, r.aggregate, await emptyTreeOf(r.repo));
    const scratch = path.join(r.repo.dirs.gitDir, `geet-log-files-${crypto.randomBytes(4).toString('hex')}.patch`);
    await r.repo.queue.enqueue({
      label: vscode.l10n.t('Diff {0}', filesCount(r.files.length)),
      kind: 'read',
      run: async (git, token) => {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, '');
        try {
          for (const group of groups) {
            for (const slice of diffPathSlices(group)) {
              await git.exec(
                r.repo.root,
                [
                  'diff',
                  '--binary',
                  '--full-index',
                  '--no-ext-diff',
                  '--no-textconv',
                  '--src-prefix=a/',
                  '--dst-prefix=b/',
                  '-M',
                  `--output=${scratch}`,
                  group.before,
                  group.after,
                  '--',
                  ...literalPathspecs(slice),
                ],
                { noOptionalLocks: true, token },
              );
              fs.appendFileSync(target, fs.readFileSync(scratch));
            }
          }
        } finally {
          fs.rmSync(scratch, { force: true });
        }
      },
    });
    return fs.statSync(target).size > 0;
  };

  /** Cherry-Pick Selected Changes (forwards) and Revert Selected Changes (backwards), to the working tree. */
  const applyChanges = async (arg: unknown, action: 'cherryPick' | 'revert'): Promise<void> => {
    const r = await resolve(arg);
    if (!r) return;
    const label = revLabel(r);
    const count = filesCount(r.files.length);
    const patch = path.join(r.repo.dirs.gitDir, `geet-log-${action}-${crypto.randomBytes(4).toString('hex')}.patch`);
    const pathsOf = (f: CommitFileDto): string[] => {
      const revs = changeRevs(f, r.args.sha, r.aggregate);
      return [revs.beforePath, revs.afterPath];
    };
    const touched = [...new Set(r.files.flatMap(pathsOf))];
    const note = (status: LogFileApplyRecord['status'], already: readonly CommitFileDto[] = []): void => {
      recent.push({
        action,
        status,
        files: r.files.map((f) => f.path),
        ...(already.length > 0 ? { already: already.map((f) => f.path) } : {}),
      });
      if (recent.length > 50) recent.splice(0, recent.length - 50);
    };
    try {
      if (!(await writeFilesPatch(r, patch))) {
        note('empty');
        showInfo(vscode.l10n.t('Nothing to apply: the files are the same before and after {0}.', label));
        return;
      }
      const { applyPatchFile } = await import('../rewrite/patch/applyPatch');
      const result = await applyPatchFile(r.repo, patch, {
        worktreeFirst: true,
        reverse: action === 'revert',
        label:
          action === 'cherryPick'
            ? vscode.l10n.t('Cherry-pick changes to {0} from {1}', count, label)
            : vscode.l10n.t('Revert changes to {0} from {1}', count, label),
        snapshotLabel: action === 'cherryPick' ? SNAPSHOT_LABELS.cherryPick : SNAPSHOT_LABELS.revert,
        snapshotPaths: touched.map((p) => fullPath(r.repo, p)),
        touches: touched,
      });
      // POST-P14fc: a file that had the change already was not changed: say so.
      const left = new Set(result.unchanged ?? []);
      const already = r.files.filter((f) => pathsOf(f).every((p) => left.has(p)));
      note(result.status, already);
      if (result.status === 'applied' && already.length > 0) {
        const changed = filesCount(r.files.length - already.length);
        const same = filesCount(already.length);
        notifySuccess(
          action === 'cherryPick'
            ? vscode.l10n.t('Changes to {0} from {1} were applied to the working tree; {2} already had them', changed, label, same)
            : vscode.l10n.t('Changes to {0} from {1} were reverted in the working tree; {2} did not have them', changed, label, same),
        );
      } else if (result.status === 'applied') {
        notifySuccess(
          action === 'cherryPick'
            ? vscode.l10n.t('Changes to {0} from {1} were applied to the working tree', count, label)
            : vscode.l10n.t('Changes to {0} from {1} were reverted in the working tree', count, label),
        );
      } else if (result.status === 'already') {
        const only = r.files.length === 1 ? r.files[0]!.path : undefined;
        if (action === 'cherryPick') {
          showInfo(
            only !== undefined
              ? vscode.l10n.t('Nothing to cherry-pick: {0} already has the changes from {1}.', only, label)
              : vscode.l10n.t('Nothing to cherry-pick: all {0} already have the changes from {1}.', count, label),
          );
        } else {
          showInfo(
            only !== undefined
              ? vscode.l10n.t('Nothing to revert: {0} does not have the changes from {1}.', only, label)
              : vscode.l10n.t('Nothing to revert: none of the {0} has the changes from {1}.', count, label),
          );
        }
      } else if (result.status === 'conflicts') {
        void vscode.window.showWarningMessage(
          action === 'cherryPick'
            ? vscode.l10n.t('Cherry-picked with conflicts in: {0}', result.rejected.join(', '))
            : vscode.l10n.t('Reverted with conflicts in: {0}', result.rejected.join(', ')),
        );
      } else {
        const why = `${result.reason ?? 'git apply failed'}${result.rejected.length > 0 ? ` (${result.rejected.join(', ')})` : ''}`;
        void vscode.window.showErrorMessage(
          action === 'cherryPick'
            ? vscode.l10n.t("Couldn't cherry-pick the changes: {0}", why)
            : vscode.l10n.t("Couldn't revert the changes: {0}", why),
        );
      }
    } finally {
      fs.rmSync(patch, { force: true });
    }
  };
  register(LOG_FILE_COMMANDS.cherryPick, (arg) => applyChanges(arg, 'cherryPick'));
  register(LOG_FILE_COMMANDS.revert, (arg) => applyChanges(arg, 'revert'));

  // IntelliJ's Get: the working-tree files replaced by their versions after the change.
  register(LOG_FILE_COMMANDS.get, async (arg) => {
    const r = await resolve(arg);
    if (!r) return;
    const { groups, skipped } = restoreGroups(r.files, r.args.sha, r.aggregate);
    const paths = groups.flatMap((g) => g.paths);
    if (paths.length === 0) return;
    const label = revLabel(r);
    const what = paths.length === 1 ? paths[0]! : filesCount(paths.length);
    const ok = await confirmModal(
      paths.length === 1
        ? vscode.l10n.t('Replace {0} with its version from {1}?', what, label)
        : vscode.l10n.t('Replace {0} with their versions from {1}?', what, label),
      [
        vscode.l10n.t('Your working-tree copy is overwritten. A Local History snapshot is taken first.'),
        ...(skipped.length > 0 ? [vscode.l10n.t('Files the change deleted are left as they are.')] : []),
      ].join(' '),
      vscode.l10n.t('Get'),
    );
    if (!ok) return;
    await r.repo.queue.enqueue({
      label: vscode.l10n.t('Get {0} from {1}', filesCount(paths.length), label),
      kind: 'mutate',
      isDestructive: true,
      snapshotLabel: SNAPSHOT_LABELS.getFromRevision,
      snapshotPaths: paths.map((p) => fullPath(r.repo, p)),
      run: async (git, token) => {
        for (const group of groups) {
          for (const slice of chunked(group.paths)) {
            await git.exec(
              r.repo.root,
              ['restore', `--source=${group.rev}`, '--worktree', '--', ...literalPathspecs(slice)],
              { token },
            );
          }
        }
      },
    });
    notifySuccess(
      paths.length === 1
        ? vscode.l10n.t('{0} was replaced with its version from {1}', what, label)
        : vscode.l10n.t('{0} were replaced with their versions from {1}', what, label),
    );
  });

  // A patch of just these files' changes, as the commit menu's Create Patch… is of the whole commit.
  register(LOG_FILE_COMMANDS.createPatch, async (arg) => {
    const r = await resolve(arg);
    if (!r) return;
    const seeded = process.env['GEET_TEST_CREATE_PATCH'];
    const target =
      seeded !== undefined
        ? vscode.Uri.file(seeded)
        : await vscode.window.showSaveDialog({
            filters: { [vscode.l10n.t('Patch files')]: ['patch'] },
            defaultUri: vscode.Uri.file(
              path.join(r.repo.root, `${r.args.sha.slice(0, 7)}.patch`),
            ),
          });
    if (!target) return;
    await writeFilesPatch(r, target.fsPath);
    showInfo(vscode.l10n.t('Patch with {0} written to {1}.', filesCount(r.files.length), target.fsPath));
  });

  // ---- History Up to Here ----------------------------------------------------

  /**
   * IntelliJ's: the file's history in a tab of its own, from the change back. A
   * file the change deleted is followed from before it, as IntelliJ's is (the
   * change's before revision).
   */
  register(LOG_FILE_COMMANDS.historyUpToHere, async (arg) => {
    const r = await resolve(arg);
    if (!r || r.files.length !== 1) return;
    const revs = changeRevs(r.files[0]!, r.args.sha, r.aggregate);
    const rev = revs.after ?? revs.before;
    if (rev === undefined) return;
    const relPath = revs.after !== undefined ? revs.afterPath : revs.beforePath;
    await logView.openTab(
      { sort: 'topo', refs: [rev], paths: [literalPathspec(relPath)], follow: true },
      r.repo.root,
    );
  });

  core.debugRegistry.set('logFileMenu', {
    recent: (): readonly LogFileApplyRecord[] => [...recent],
    clear: (): void => {
      recent.length = 0;
    },
  });
}
