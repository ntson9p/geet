import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { RepoHandle } from '../../../src/core/core';
import { canonicalKey } from '../../../src/core/repoDiscovery';
import { REV_SCHEME } from '../../../src/core/vdocs/revContentProvider';
import type { LogFileApplyRecord } from '../../../src/log/fileActions';
import { LOG_FILE_COMMANDS } from '../../../src/log/fileMenu';
import { MAIN_LOG_TAB } from '../../../src/log/logTabs';
import type { Phase04Registry } from '../../../src/log/register';
import type { ExplorerRevealRegistry } from '../../../src/scm/revealInExplorer';
import { activateGeet, clipboardWorks, gitWithRetry, waitFor, withAutoConfirm, workspaceRepoC } from '../setup';

/**
 * POST-P14eb — the log's Changed Files row menu, host half, on a real
 * repository. The rows' payloads and the menu's shape are covered by
 * `fileMenuContext` and the manifest tests; these call each item's command
 * with a row's payload, as VS Code does, and read what git left behind.
 *
 * Runs after the P12 suite on the same repository (repoC) and, like it, leaves
 * its commits behind but the working tree clean.
 */
suite('POST-P14eb Changed Files row menu', () => {
  let reg: Phase04Registry;
  let repo: RepoHandle;
  let repoRoot: string;
  let applied: { recent(): readonly LogFileApplyRecord[]; clear(): void };
  let reveals: ExplorerRevealRegistry;

  const git = (...args: string[]): string => gitWithRetry(repoRoot, args);
  const write = (rel: string, content: string): void => {
    const p = path.join(repoRoot, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  };
  const read = (rel: string): string | undefined => {
    const p = path.join(repoRoot, rel);
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : undefined;
  };
  const commit = (message: string, files: Record<string, string | null>): string => {
    for (const [rel, content] of Object.entries(files)) {
      if (content === null) git('rm', '-q', '--', rel);
      else {
        write(rel, content);
        git('add', '--', rel);
      }
    }
    git('commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD').trim();
  };
  /** A Changed Files row's payload, as `fileMenuContext` builds it. */
  const row = (
    sha: string,
    relPaths: string[],
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    webviewSection: 'logFile',
    logTab: MAIN_LOG_TAB,
    repoRoot: repo.root,
    sha,
    relPath: relPaths[0],
    relPaths,
    rowPaths: relPaths,
    grouped: true,
    ...extra,
  });
  const staged = (): string => git('diff', '--cached', '--name-only').trim();
  const lastApply = (): LogFileApplyRecord | undefined => applied.recent().at(-1);
  const clean = async (dir: string): Promise<void> => {
    git('reset', '-q', '--hard', 'HEAD');
    git('clean', '-fdq', '--', dir);
    await repo.refresher.refreshNow();
  };

  suiteSetup(async function () {
    this.timeout(60_000);
    repoRoot = workspaceRepoC();
    const core = await activateGeet();
    reg = core.debugRegistry.get('phase04') as Phase04Registry;
    applied = core.debugRegistry.get('logFileMenu') as typeof applied;
    reveals = core.debugRegistry.get('revealInExplorer') as ExplorerRevealRegistry;
    repo = core.repoForPath(repoRoot)!;
    assert.ok(reg && applied && reveals && repo, 'registries missing');
    await vscode.commands.executeCommand('geet.log.focus');
    reg.logView.showLogTab(MAIN_LOG_TAB);
    reg.logView.showRoot(repo.root);
    await waitFor(
      () =>
        reg.logView.currentSession !== undefined &&
        canonicalKey(reg.logView.currentSession.repoRoot) === canonicalKey(repo.root),
      30_000,
    );
  });

  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('Cherry-Pick Selected Changes applies only the chosen file’s change, to the working tree alone', async function () {
    this.timeout(60_000);
    const base = commit('efm cherry base', { 'efm/cp/a.txt': 'a1\n', 'efm/cp/b.txt': 'b1\n' });
    const change = commit('efm cherry change', { 'efm/cp/a.txt': 'a2\n', 'efm/cp/b.txt': 'b2\n' });
    git('reset', '-q', '--hard', base);
    await repo.refresher.refreshNow();
    applied.clear();

    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.cherryPick, row(change, ['efm/cp/a.txt']));

    assert.strictEqual(lastApply()?.status, 'applied', JSON.stringify(applied.recent()));
    assert.strictEqual(read('efm/cp/a.txt'), 'a2\n', 'the chosen file takes the change');
    assert.strictEqual(read('efm/cp/b.txt'), 'b1\n', 'the other file of the commit does not');
    assert.strictEqual(git('rev-parse', 'HEAD').trim(), base, 'no commit is made');
    assert.strictEqual(staged(), '', 'nothing is staged');
    await clean('efm');
  });

  test('Revert Selected Changes undoes only the chosen file’s change, to the working tree alone', async function () {
    this.timeout(60_000);
    commit('efm revert base', { 'efm/rv/a.txt': 'a1\n', 'efm/rv/b.txt': 'b1\n' });
    const change = commit('efm revert change', { 'efm/rv/a.txt': 'a2\n', 'efm/rv/b.txt': 'b2\n' });
    applied.clear();

    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.revert, row(change, ['efm/rv/b.txt']));

    assert.strictEqual(lastApply()?.status, 'applied', JSON.stringify(applied.recent()));
    assert.strictEqual(read('efm/rv/b.txt'), 'b1\n', 'the chosen file goes back');
    assert.strictEqual(read('efm/rv/a.txt'), 'a2\n', 'the other file keeps the change');
    assert.strictEqual(git('rev-parse', 'HEAD').trim(), change, 'HEAD stays');
    assert.strictEqual(staged(), '', 'nothing is staged');
    await clean('efm');
  });

  test('Revert Selected Changes over a later edit of the same lines falls back to a merge and reports the conflict', async function () {
    this.timeout(60_000);
    commit('efm conflict base', { 'efm/cf/c.txt': 'one\ntwo\n' });
    const change = commit('efm conflict change', { 'efm/cf/c.txt': 'one CHANGED\ntwo\n' });
    commit('efm conflict later', { 'efm/cf/c.txt': 'one LATER\ntwo\n' });
    applied.clear();

    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.revert, row(change, ['efm/cf/c.txt']));

    assert.strictEqual(lastApply()?.status, 'conflicts', JSON.stringify(applied.recent()));
    assert.ok(read('efm/cf/c.txt')?.includes('<<<<<<<'), 'conflict markers in the file');
    const rej = fs.readdirSync(path.join(repoRoot, 'efm/cf')).filter((f) => f.endsWith('.rej'));
    assert.deepStrictEqual(rej, [], 'no .rej litter');
    await clean('efm');
  });

  test('POST-P14fc: a change the files have already is not said to be applied, nor one they lack to be reverted', async function () {
    this.timeout(60_000);
    const base = commit('efm already base', { 'efm/al/a.txt': 'a1\n', 'efm/al/b.txt': 'b1\n' });
    const change = commit('efm already change', { 'efm/al/a.txt': 'a2\n', 'efm/al/b.txt': 'b2\n' });
    const both = ['efm/al/a.txt', 'efm/al/b.txt'];
    applied.clear();

    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.cherryPick, row(change, both));
    assert.strictEqual(lastApply()?.status, 'already', JSON.stringify(applied.recent()));
    assert.strictEqual(git('status', '--porcelain', '--', 'efm').trim(), '', 'nothing is changed or staged');

    git('reset', '-q', '--hard', base);
    await repo.refresher.refreshNow();
    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.revert, row(change, both));
    assert.strictEqual(lastApply()?.status, 'already', JSON.stringify(applied.recent()));
    assert.strictEqual(git('status', '--porcelain', '--', 'efm').trim(), '');

    // One of the two has it: the other is changed, and only that one is counted.
    commit('efm already half', { 'efm/al/a.txt': 'a2\n' });
    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.cherryPick, row(change, both));
    assert.strictEqual(lastApply()?.status, 'applied', JSON.stringify(applied.recent()));
    assert.deepStrictEqual(lastApply()?.already, ['efm/al/a.txt']);
    assert.strictEqual(read('efm/al/b.txt'), 'b2\n');
    await clean('efm');
  });

  test('several commits: Cherry-Pick applies each file between its own two ends, an added file included', async function () {
    this.timeout(60_000);
    const base = commit('efm agg base', { 'efm/agg/old.txt': 'o1\n' });
    const first = commit('efm agg add', { 'efm/agg/new.txt': 'n1\n' });
    const second = commit('efm agg edit', { 'efm/agg/old.txt': 'o2\n' });
    git('reset', '-q', '--hard', base);
    await repo.refresher.refreshNow();
    // Out of the log since the reset, so given newest first, as the pane sends them.
    const set = await reg.logView.changedFilesOf(MAIN_LOG_TAB, [second, first]);
    assert.deepStrictEqual(
      set.files.map((f) => [f.path, f.before === undefined, f.after === second]).sort(),
      [
        ['efm/agg/new.txt', true, false],
        ['efm/agg/old.txt', false, true],
      ].sort(),
      'each file with its own ends: the added one has none before',
    );
    applied.clear();

    await vscode.commands.executeCommand(
      LOG_FILE_COMMANDS.cherryPick,
      row(second, ['efm/agg/new.txt', 'efm/agg/old.txt'], { shas: [second, first] }),
    );

    assert.strictEqual(lastApply()?.status, 'applied', JSON.stringify(applied.recent()));
    assert.strictEqual(read('efm/agg/new.txt'), 'n1\n', 'the file the commits added is added');
    assert.strictEqual(read('efm/agg/old.txt'), 'o2\n', 'the file they edited is edited');
    assert.strictEqual(git('rev-parse', 'HEAD').trim(), base);
    await clean('efm');
  });

  test('Get from Revision writes the commit’s version over the working file after the confirm, and leaves a file the commit deleted alone', async function () {
    this.timeout(60_000);
    commit('efm get base', { 'efm/get/x.txt': 'x1\n', 'efm/get/y.txt': 'y1\n' });
    const change = commit('efm get change', { 'efm/get/x.txt': 'x2\n', 'efm/get/y.txt': null });
    commit('efm get later', { 'efm/get/x.txt': 'x3\n', 'efm/get/y.txt': 'y3\n' });
    const files = ['efm/get/x.txt', 'efm/get/y.txt'];

    await withAutoConfirm('0', async () => vscode.commands.executeCommand(LOG_FILE_COMMANDS.get, row(change, files)));
    assert.strictEqual(read('efm/get/x.txt'), 'x3\n', 'Cancel changes nothing');

    await withAutoConfirm('1', async () => vscode.commands.executeCommand(LOG_FILE_COMMANDS.get, row(change, files)));
    assert.strictEqual(read('efm/get/x.txt'), 'x2\n', 'the file as the commit left it');
    assert.strictEqual(read('efm/get/y.txt'), 'y3\n', 'a file the commit deleted is left alone');
    assert.strictEqual(staged(), '', 'nothing is staged');
    await clean('efm');
  });

  test('Create Patch… writes only the chosen files’ change, and it applies back', async function () {
    this.timeout(60_000);
    const base = commit('efm patch base', { 'efm/pt/a.txt': 'a1\n', 'efm/pt/b.txt': 'b1\n' });
    const change = commit('efm patch change', { 'efm/pt/a.txt': 'a2\n', 'efm/pt/b.txt': 'b2\n' });
    const target = path.join(repoRoot, '.git', 'efm-files.patch');
    const saved = process.env['GEET_TEST_CREATE_PATCH'];
    process.env['GEET_TEST_CREATE_PATCH'] = target;
    try {
      await vscode.commands.executeCommand(LOG_FILE_COMMANDS.createPatch, row(change, ['efm/pt/a.txt']));
    } finally {
      if (saved === undefined) delete process.env['GEET_TEST_CREATE_PATCH'];
      else process.env['GEET_TEST_CREATE_PATCH'] = saved;
    }
    const text = fs.readFileSync(target, 'utf8');
    assert.ok(text.includes('efm/pt/a.txt'), text);
    assert.ok(!text.includes('efm/pt/b.txt'), 'the other file is not in the patch');
    git('reset', '-q', '--hard', base);
    git('apply', '--check', target);
    fs.rmSync(target, { force: true });
    await clean('efm');
  });

  test('Show Diff opens the diff a click opens; Compare with Local, Show File at Revision and Open File open theirs', async function () {
    this.timeout(60_000);
    commit('efm open base', { 'efm/op/f.txt': 'f1\n' });
    const change = commit('efm open change', { 'efm/op/f.txt': 'f2\n' });
    write('efm/op/f.txt', 'f-local\n');
    const local = path.join(repoRoot, 'efm', 'op', 'f.txt');

    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.showDiff, row(change, ['efm/op/f.txt']));
    await waitFor(() => reg.logView.diffOnScreenOf(MAIN_LOG_TAB)?.path === 'efm/op/f.txt', 15_000);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');

    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.compareWithLocal, row(change, ['efm/op/f.txt']));
    await waitFor(() => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTextDiff, 15_000);
    const diff = vscode.window.tabGroups.activeTabGroup.activeTab!.input as vscode.TabInputTextDiff;
    assert.strictEqual(diff.original.scheme, REV_SCHEME, 'the left side is the commit’s version');
    assert.strictEqual(canonicalKey(diff.modified.fsPath), canonicalKey(local), 'the right side is the working file');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');

    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.showAtRevision, row(change, ['efm/op/f.txt']));
    await waitFor(() => vscode.window.activeTextEditor?.document.uri.scheme === REV_SCHEME, 15_000);
    assert.strictEqual(vscode.window.activeTextEditor!.document.getText(), 'f2\n');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');

    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.open, row(change, ['efm/op/f.txt']));
    await waitFor(() => vscode.window.activeTextEditor?.document.uri.scheme === 'file', 15_000);
    assert.strictEqual(canonicalKey(vscode.window.activeTextEditor!.document.uri.fsPath), canonicalKey(local));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await clean('efm');
  });

  test('POST-P14fd: a History panel row’s payload, which names no Log tab, does the same', async function () {
    this.timeout(60_000);
    const base = commit('efm panel base', { 'efm/hp/a.txt': 'a1\n', 'efm/hp/b.txt': 'b1\n' });
    const change = commit('efm panel change', { 'efm/hp/a.txt': 'a2\n', 'efm/hp/b.txt': 'b2\n' });
    const inPanel = (relPath: string): Record<string, unknown> => {
      const { logTab: _, ...rest } = row(change, [relPath], { inHistory: true, grouped: false });
      return rest;
    };

    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.showDiff, inPanel('efm/hp/b.txt'));
    await waitFor(() => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTextDiff, 15_000);
    const diff = vscode.window.tabGroups.activeTabGroup.activeTab!.input as vscode.TabInputTextDiff;
    assert.ok(diff.modified.path.endsWith('b.txt'), diff.modified.toString());
    assert.strictEqual(diff.original.scheme, REV_SCHEME);
    assert.strictEqual(diff.modified.scheme, REV_SCHEME, 'the commit against its parent, not the working file');
    assert.strictEqual(reg.logView.diffOnScreenOf(MAIN_LOG_TAB), undefined, 'no Log tab takes it for its own');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');

    applied.clear();
    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.revert, inPanel('efm/hp/a.txt'));
    assert.strictEqual(lastApply()?.status, 'applied', JSON.stringify(applied.recent()));
    assert.strictEqual(read('efm/hp/a.txt'), 'a1\n');
    assert.strictEqual(read('efm/hp/b.txt'), 'b2\n', 'the row’s file alone');
    await clean('efm');

    git('reset', '-q', '--hard', base);
    await repo.refresher.refreshNow();
    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.cherryPick, inPanel('efm/hp/a.txt'));
    assert.strictEqual(lastApply()?.status, 'applied', JSON.stringify(applied.recent()));
    assert.strictEqual(read('efm/hp/a.txt'), 'a2\n');
    assert.strictEqual(read('efm/hp/b.txt'), 'b1\n');
    await clean('efm');
  });

  test('Copy Path and Copy Relative Path copy each row’s own path, one a line', async function () {
    this.timeout(30_000);
    if (!(await clipboardWorks())) this.skip();
    const change = commit('efm copy', { 'efm/cp2/z.txt': 'z\n' });
    const payload = row(change, ['efm/cp2/z.txt'], { rowPaths: ['efm/cp2/z.txt', 'efm/cp2'] });
    const eol = process.platform === 'win32' ? '\r\n' : '\n';
    const sep = process.platform === 'win32' ? '\\' : '/';

    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.copyPath, payload);
    assert.strictEqual(
      await vscode.env.clipboard.readText(),
      [path.join(repo.root, 'efm', 'cp2', 'z.txt'), path.join(repo.root, 'efm', 'cp2')].join(eol),
    );

    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.copyRelativePath, payload);
    assert.strictEqual(await vscode.env.clipboard.readText(), [`efm${sep}cp2${sep}z.txt`, `efm${sep}cp2`].join(eol));
  });

  test('the Reveal items take a row’s payload: its file, or for a deleted file the folder it was in', async function () {
    this.timeout(30_000);
    commit('efm reveal base', { 'efm/rl/keep.txt': 'k\n', 'efm/rl/gone.txt': 'g\n' });
    const change = commit('efm reveal change', { 'efm/rl/keep.txt': 'k2\n', 'efm/rl/gone.txt': null });
    reveals.clear();

    await vscode.commands.executeCommand('geet.revealInExplorer', row(change, ['efm/rl/keep.txt']));
    await vscode.commands.executeCommand(
      'geet.revealFolderInExplorer',
      row(change, ['efm/rl/gone.txt'], { 'geet.logFileDeleted': true }),
    );
    const [file, folder] = reveals.recent();
    assert.strictEqual(file?.outcome, 'revealed');
    assert.strictEqual(canonicalKey(file?.path ?? ''), canonicalKey(path.join(repoRoot, 'efm', 'rl', 'keep.txt')));
    assert.strictEqual(folder?.outcome, 'folder');
    assert.strictEqual(canonicalKey(folder?.path ?? ''), canonicalKey(path.join(repoRoot, 'efm', 'rl')));
  });

  test('History Up to Here opens the file’s history from the commit back, in a tab of its own', async function () {
    this.timeout(60_000);
    commit('efm history one', { 'efm/hi/h.txt': 'h1\n' });
    const middle = commit('efm history two', { 'efm/hi/h.txt': 'h2\n' });
    commit('efm history three', { 'efm/hi/h.txt': 'h3\n' });
    const before = reg.logView.logTabs.tabs;

    await vscode.commands.executeCommand(LOG_FILE_COMMANDS.historyUpToHere, row(middle, ['efm/hi/h.txt']));
    await waitFor(() => reg.logView.logTabs.tabs.length === before.length + 1, 15_000);
    const opened = reg.logView.logTabs.tabs.find((t) => !before.includes(t))!;
    await waitFor(() => reg.logView.currentSession?.logTab === opened && reg.logView.currentSession.rowCount === 2, 30_000);
    const filter = reg.logView.currentSession!.filter;
    assert.deepStrictEqual(filter.refs, [middle], 'from the commit, not from HEAD');
    assert.strictEqual(filter.follow, true);
    assert.ok(filter.paths?.[0]?.endsWith('efm/hi/h.txt'), JSON.stringify(filter.paths));

    reg.logView.closeLogTabs([opened]);
    reg.logView.showLogTab(MAIN_LOG_TAB);
  });
});
