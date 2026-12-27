import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Core } from '../../../src/core/core';
import { canonicalKey } from '../../../src/core/repoDiscovery';
import type { NotificationsRegistry } from '../../../src/ui/notify';
import { activateGeet, gitWithRetry, waitFor } from '../setup';

/**
 * POST-P14fg — a folder inside a repository joins the window: Geet says which
 * repository and opens it only when told to. In the shared window, so what it
 * adds it takes away again, the kept answer included.
 */
suite('A repository above the open folder', () => {
  let core: Core;
  let notes: NotificationsRegistry;
  let temp: string;
  let home: string;
  let loose: string;
  let before: string[];

  const isHome = (root: string): boolean => canonicalKey(root) === canonicalKey(home);
  const roots = (): string[] => core.repos.map((r) => canonicalKey(r.root)).sort();
  const questions = () => notes.recent().filter((n) => n.message.includes('is inside a Git repository'));

  suiteSetup(async function () {
    this.timeout(60_000);
    core = await activateGeet();
    notes = core.debugRegistry.get('notifications') as NotificationsRegistry;
    assert.ok(notes, 'notifications registry missing');
    before = roots();
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'geet-parent-'));
    home = path.join(temp, 'home');
    loose = path.join(home, 'notes');
    fs.mkdirSync(loose, { recursive: true });
    gitWithRetry(home, ['init', '-q', '-b', 'main']);
    fs.writeFileSync(path.join(home, '.profile'), 'export EDITOR=vi\n');
    gitWithRetry(home, ['add', '.profile']);
    gitWithRetry(home, ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'dotfiles']);
    // A checkout in the open folder, a level deeper than Geet looks by default.
    const deep = path.join(loose, 'group', 'deep');
    fs.mkdirSync(deep, { recursive: true });
    gitWithRetry(deep, ['init', '-q', '-b', 'main']);
    notes.clear();
    const at = vscode.workspace.workspaceFolders?.length ?? 0;
    assert.ok(vscode.workspace.updateWorkspaceFolders(at, 0, { uri: vscode.Uri.file(loose) }));
  });

  suiteTeardown(async function () {
    this.timeout(60_000);
    await core.forgetOpenedParentRepos();
    const at = (vscode.workspace.workspaceFolders ?? []).findIndex(
      (f) => canonicalKey(f.uri.fsPath) === canonicalKey(loose),
    );
    if (at !== -1) vscode.workspace.updateWorkspaceFolders(at, 1);
    await waitFor(() => core.parentRepos.length === 0 && roots().length === before.length, 20_000);
    assert.deepStrictEqual(roots(), before, 'the window has the repositories it had');
    try {
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // A lingering git handle on Windows must not fail the suite.
    }
  });

  test('is named and asked about, not opened', async function () {
    this.timeout(60_000);
    await waitFor(() => core.parentRepos.some(isHome), 20_000);
    assert.deepStrictEqual(roots(), before);
    await waitFor(() => questions().length > 0, 10_000);
    const [question] = questions();
    assert.ok(question!.message.toLowerCase().includes(path.basename(temp).toLowerCase()), question!.message);
    assert.deepStrictEqual(question!.actions, ['Open', 'Always', 'Never']);
  });

  test('is asked about once a window, whatever is scanned again', async function () {
    this.timeout(60_000);
    const depth = (value: number | undefined): Thenable<void> =>
      vscode.workspace.getConfiguration('geet').update('repositoryScan.maxDepth', value, vscode.ConfigurationTarget.Global);
    try {
      // The checkout in the open folder joins; the one above still waits.
      await depth(2);
      await waitFor(() => roots().length === before.length + 1, 20_000);
      assert.ok(core.parentRepos.some(isHome));
      assert.strictEqual(questions().length, 1);
    } finally {
      await depth(undefined);
    }
    await waitFor(() => roots().length === before.length, 20_000);
    assert.strictEqual(questions().length, 1);
  });

  test('opens when told to, and is asked about again when told to forget', async function () {
    this.timeout(60_000);
    await vscode.commands.executeCommand('geet.openParentRepository');
    assert.ok(core.repos.some((r) => isHome(r.root)), 'opened by the time the command is done');
    assert.deepStrictEqual([...core.parentRepos], []);
    assert.deepStrictEqual([...core.openingParentRepos], []);

    notes.clear();
    await vscode.commands.executeCommand('geet.askAboutParentRepositories');
    assert.deepStrictEqual(roots(), before);
    assert.ok(core.parentRepos.some(isHome));
    assert.strictEqual(questions().length, 1);
  });

  test('follows the setting: always opens it, never asks nothing', async function () {
    this.timeout(60_000);
    const set = (value: string | undefined): Thenable<void> =>
      vscode.workspace
        .getConfiguration('geet')
        .update('openRepositoryInParentFolders', value, vscode.ConfigurationTarget.Global);
    try {
      await set('always');
      await waitFor(() => core.repos.some((r) => isHome(r.root)), 20_000);
      notes.clear();
      await set('never');
      await waitFor(() => core.parentRepos.some(isHome), 20_000);
      assert.deepStrictEqual(roots(), before);
      assert.strictEqual(questions().length, 0);
    } finally {
      await set(undefined);
    }
  });
});
