import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Core, RepoHandle } from '../../../src/core/core';
import { canonicalKey } from '../../../src/core/repoDiscovery';
import type { BranchPanelTargetDto, HistoryStateDto } from '../../../src/shared/protocol';
import { activateGeet, gitWithRetry, workspaceRepoD, workspaceRepoE } from '../setup';

/**
 * POST-P14en — the History panel's host in a real window, over repoD and repoE:
 * which repository and branch it shows, the base worked out from the reflog,
 * and a card opened in the Branches panel followed. The page is covered by
 * `webview-ui/tests/history.spec.ts`, the git reads by `historyReader.test.ts`.
 *
 * The branch made here is deleted afterwards and repoD put back on the branch
 * it was on, so the suites after this one find it as they expect.
 */
suite('POST-P14en History panel', () => {
  interface HistoryShape {
    state(want: unknown): Promise<HistoryStateDto>;
  }
  interface PanelShape {
    setCard(card: BranchPanelTargetDto | undefined): void;
  }

  const BRANCH = 'history-it';
  let core: Core;
  let history: HistoryShape;
  let panel: PanelShape;
  let repoD: RepoHandle;
  let repoE: RepoHandle;
  let startD: string;

  const git = (repo: RepoHandle, ...args: string[]): string => gitWithRetry(repo.root, args);
  const same = (a: string | undefined, b: string): boolean => a !== undefined && canonicalKey(a) === canonicalKey(b);
  const openFileIn = async (repo: RepoHandle): Promise<void> => {
    await vscode.window.showTextDocument(vscode.Uri.file(path.join(repo.root, 'README.md')));
  };

  suiteSetup(async function () {
    this.timeout(60_000);
    core = await activateGeet();
    const registry = core.debugRegistry.get('phase02') as { history: HistoryShape; panel: PanelShape };
    history = registry.history;
    panel = registry.panel;
    assert.ok(history, 'phase02 registry exposes the History panel');
    repoD = core.repoForPath(workspaceRepoD())!;
    repoE = core.repoForPath(workspaceRepoE())!;
    assert.ok(repoD && repoE, 'repoD and repoE discovered');
    startD = git(repoD, 'symbolic-ref', '--short', 'HEAD').trim();
  });

  suiteTeardown(async function () {
    this.timeout(60_000);
    panel.setCard(undefined);
    git(repoD, 'checkout', '-q', startD);
    if (git(repoD, 'branch', '--list', BRANCH).trim().length > 0) git(repoD, 'branch', '-D', BRANCH);
    await repoD.refresher.refreshNow();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('shows the active editor’s repository, on its current branch, newest first', async () => {
    await Promise.all([repoD.refresher.refreshNow(), repoE.refresher.refreshNow()]);
    await openFileIn(repoD);
    const s = await history.state(100);
    assert.ok(same(s.repo?.root, repoD.root), `repoD shown, not ${s.repo?.root}`);
    assert.strictEqual(s.multiRepo, true);
    assert.strictEqual(s.kind, 'local');
    assert.strictEqual(s.label, startD);
    assert.strictEqual(s.message, undefined);
    assert.strictEqual(s.following, undefined);
    assert.strictEqual(s.rows[0]?.sha, git(repoD, 'rev-parse', 'HEAD').trim());
    assert.strictEqual(s.headSha, s.rows[0]?.sha);

    await openFileIn(repoE);
    const e = await history.state(100);
    assert.ok(same(e.repo?.root, repoE.root), `repoE shown, not ${e.repo?.root}`);
    assert.notStrictEqual(e.subject, s.subject);
  });

  test('a branch made with checkout -b: its own commits, then the divider at the branch it left', async () => {
    await openFileIn(repoD);
    git(repoD, 'checkout', '-q', '-b', BRANCH);
    fs.writeFileSync(path.join(repoD.root, `${BRANCH}.txt`), 'history\n');
    git(repoD, 'add', `${BRANCH}.txt`);
    git(repoD, 'commit', '-q', '-m', 'History it');
    await repoD.refresher.refreshNow();
    const s = await history.state(100);
    assert.strictEqual(s.label, BRANCH);
    assert.strictEqual(s.rows[0]?.subject, 'History it');
    assert.deepStrictEqual(s.base, { name: startD, own: 1, auto: true });
    assert.strictEqual(s.incoming, undefined);
  });

  test('a card opened in the Branches panel is followed, with the way back to the current branch', async () => {
    await openFileIn(repoD);
    panel.setCard({ kind: 'local', name: startD, roots: [repoD.root] });
    const s = await history.state(100);
    assert.strictEqual(s.label, startD);
    assert.deepStrictEqual(s.following, { back: BRANCH });
    assert.ok(s.rows.every((r) => r.subject !== 'History it'), 'the branch followed, not the current one');

    // The card of the branch checked out is that branch, nothing followed.
    panel.setCard({ kind: 'local', name: BRANCH, roots: [repoD.root] });
    const own = await history.state(100);
    assert.strictEqual(own.label, BRANCH);
    assert.strictEqual(own.following, undefined);

    panel.setCard(undefined);
    const back = await history.state(100);
    assert.strictEqual(back.label, BRANCH);
    assert.strictEqual(back.following, undefined);
  });
});
