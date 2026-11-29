import * as assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { BranchOps } from '../../../src/branches/branchOps';
import type { BranchesViewProvider, BranchNode } from '../../../src/branches/branchesView';
import type { CompareService } from '../../../src/branches/compare';
import type { RefService } from '../../../src/branches/refService';
import { buildPopupItems } from '../../../src/branches/branchesPopup';
import { canonicalKey } from '../../../src/core/repoDiscovery';
import type { Core, RepoHandle } from '../../../src/core/core';
import type { Phase04Registry } from '../../../src/log/register';
import type { NotificationsRegistry } from '../../../src/ui/notify';
import { activateGeet, gitWithRetry, waitFor, workspaceRepoB } from '../setup';

interface Phase02RegistryShape {
  refServices: Map<string, RefService>;
  ops: BranchOps;
  viewProvider: BranchesViewProvider;
  compare: CompareService;
}

/** Phase 2 acceptance on workspace repoB (repoA belongs to the P1 suite). */
suite('P2 branches', () => {
  let repoRoot: string;
  let repo: RepoHandle;
  let core: Core;
  let reg: Phase02RegistryShape;

  const git = (...args: string[]): string => gitWithRetry(repoRoot, args);
  const write = (rel: string, content: string): void =>
    fs.writeFileSync(path.join(repoRoot, rel), content);

  async function refresh(): Promise<void> {
    await repo.refresher.refreshNow();
  }

  suiteSetup(async function () {
    this.timeout(60_000);
    repoRoot = workspaceRepoB();
    core = await activateGeet();
    repo = core.repoForPath(repoRoot)!;
    assert.ok(repo, 'repoB not discovered');
    reg = core.debugRegistry.get('phase02') as Phase02RegistryShape;
    assert.ok(reg, 'phase02 registry missing');
  });

  function refService(): RefService {
    const s = reg.refServices.get(canonicalKey(repoRoot));
    assert.ok(s, 'RefService missing for repoB');
    return s;
  }

  test('T1: recent branches from real reflog traffic + favorites persist', async function () {
    this.timeout(60_000);
    git('checkout', '-b', 'feature/one');
    git('checkout', '-b', 'feature/two');
    git('checkout', 'feature/one');
    git('checkout', 'main');
    await refresh();

    const recent = await refService().getRecentBranches();
    assert.ok(recent.includes('feature/one'), `recent: ${recent.join(', ')}`);
    assert.ok(!recent.includes('main'), 'current branch must be excluded');
    // POST-P14do: the last used first — feature/one, left last, then feature/two —
    // whatever the switches before them, and whichever second each fell in.
    assert.deepStrictEqual(recent.slice(0, 2), ['feature/one', 'feature/two'], `recent: ${recent.join(', ')}`);
    // The panel's view of the same: every branch's last use, the checked-out one first,
    // each time the reflog's own (now-ish), not its commit's.
    const used = await refService().getLastUsed();
    assert.deepStrictEqual(
      used.slice(0, 3).map((u) => u.name),
      ['main', 'feature/one', 'feature/two'],
      `used: ${used.map((u) => u.name).join(', ')}`,
    );
    const now = Date.now() / 1000;
    assert.ok(used.slice(0, 3).every((u) => Math.abs(now - u.time) < 600), `times: ${used.map((u) => u.time).join(', ')}`);

    const nowFav = await refService().toggleFavorite('feature/one');
    assert.strictEqual(nowFav, true);
    assert.ok((await refService().getFavorites()).has('feature/one'));
    await refService().toggleFavorite('feature/one');
    assert.ok(!(await refService().getFavorites()).has('feature/one'));
  });

  test('T2: popup items build sections correctly and fast on 500 branches', async function () {
    this.timeout(120_000);
    // 500 refs in one git process via update-ref --stdin.
    const head = git('rev-parse', 'HEAD').trim();
    const stdin =
      Array.from({ length: 500 }, (_, i) => `create refs/heads/bulk/b${i} ${head}`).join('\n') + '\n';
    execFileSync('git', ['update-ref', '--stdin'], { cwd: repoRoot, input: stdin });
    await refresh();
    await waitFor(() => repo.model.snapshot.refs.filter((r) => r.type === 'head').length >= 500, 15_000);

    const service = refService();
    await service.toggleFavorite('feature/two');

    const t0 = Date.now();
    const items = buildPopupItems({
      current: service.currentBranch,
      locals: service.localBranches,
      remotes: service.remoteBranches,
      // P13-T5 widened the input: tags, the drill-in prefix, the flat-search
      // mode and the incoming/outgoing toggle. Top level, not filtering.
      tags: [],
      recent: ['feature/one'],
      favorites: await service.getFavorites(),
      prefix: '',
      filtering: false,
      showInOut: false,
    });
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 150, `buildPopupItems took ${elapsed}ms (budget 150)`);

    const labels = items.map((i) => i.label);
    assert.ok(labels.some((l) => l.includes('$(check)')), 'current section missing');
    assert.ok(labels.some((l) => l.includes('$(star-full) feature/two')), 'favorites section missing');
    assert.ok(labels.some((l) => l.includes('$(history) feature/one')), 'recent section missing');
    // Separators present for sections.
    const seps = items.filter((i) => i.kind === vscode.QuickPickItemKind.Separator).map((i) => i.label);
    assert.ok(seps.includes('Current') && seps.includes('Local'), `separators: ${seps.join(',')}`);

    // Cleanup bulk refs.
    const del =
      Array.from({ length: 500 }, (_, i) => `delete refs/heads/bulk/b${i}`).join('\n') + '\n';
    execFileSync('git', ['update-ref', '--stdin'], { cwd: repoRoot, input: del });
    await service.toggleFavorite('feature/two');
    await refresh();
  });

  test('T3: new branch / rename / delete / force-delete flows', async function () {
    this.timeout(60_000);
    // POST-P14ap: each one ends with IntelliJ's notification.
    const notes = (await activateGeet()).debugRegistry.get('notifications') as NotificationsRegistry;
    const said = (): string[] => notes.recent().map((n) => n.message);
    notes.clear();
    // New branch (input via test seam), created without checkout.
    process.env['GEET_TEST_BRANCH_NAME'] = 'ops/created';
    process.env['GEET_TEST_BRANCH_MODE'] = 'create';
    try {
      await reg.ops.newBranchFrom(repo, 'HEAD');
    } finally {
      delete process.env['GEET_TEST_BRANCH_NAME'];
      delete process.env['GEET_TEST_BRANCH_MODE'];
    }
    assert.ok(git('branch', '--list', 'ops/created').includes('ops/created'));
    assert.deepStrictEqual(said(), ['Branch ops/created was created']);

    // Rename.
    process.env['GEET_TEST_BRANCH_NAME'] = 'ops/renamed';
    try {
      await reg.ops.renameBranch(repo, 'ops/created');
    } finally {
      delete process.env['GEET_TEST_BRANCH_NAME'];
    }
    assert.ok(git('branch', '--list', 'ops/renamed').includes('ops/renamed'));
    assert.strictEqual(git('branch', '--list', 'ops/created').trim(), '');
    assert.strictEqual(said().at(-1), 'Branch ops/created was renamed to ops/renamed');

    // Plain delete (merged → -d succeeds), with IntelliJ's `Restore` — which
    // puts the branch back where it was.
    await refresh();
    const tip = git('rev-parse', 'ops/renamed').trim();
    notes.clear();
    await reg.ops.deleteBranch(repo, 'ops/renamed');
    assert.strictEqual(git('branch', '--list', 'ops/renamed').trim(), '');
    assert.deepStrictEqual(notes.recent(), [
      { kind: 'info', message: 'Deleted branch ops/renamed', actions: ['Restore'] },
    ]);
    // Back as it was, to be deleted again — this time with Restore clicked.
    // (The second delete used to find no branch to delete: the integration
    // suite's first run since this was written, POST-P14cm.)
    git('branch', 'ops/renamed', tip);
    await refresh();
    process.env['GEET_TEST_NOTIFICATION_ACTION'] = 'Restore';
    try {
      await reg.ops.deleteBranch(repo, 'ops/renamed');
      await waitFor(() => git('branch', '--list', 'ops/renamed').trim().length > 0, 15_000);
    } finally {
      delete process.env['GEET_TEST_NOTIFICATION_ACTION'];
    }
    assert.strictEqual(git('rev-parse', 'ops/renamed').trim(), tip, 'restored at its old tip');
    await waitFor(() => said().includes('Restored branch ops/renamed'), 15_000);
    await refresh();
    await reg.ops.deleteBranch(repo, 'ops/renamed');
    assert.strictEqual(git('branch', '--list', 'ops/renamed').trim(), '');

    // Force delete: branch with unmerged commit → -d fails → modal (auto-yes) → -D.
    git('checkout', '-b', 'ops/unmerged');
    write('unmerged.txt', 'x\n');
    git('add', '.');
    git('commit', '-m', 'unmerged work');
    git('checkout', 'main');
    await refresh();
    notes.clear();
    await reg.ops.deleteBranch(repo, 'ops/unmerged');
    assert.strictEqual(git('branch', '--list', 'ops/unmerged').trim(), '');
    assert.strictEqual(said().at(-1), 'Deleted branch ops/unmerged. Unmerged commits were discarded.');
  });

  test('T4: smart checkout stashes, switches and restores', async function () {
    this.timeout(60_000);
    // Branch that changes tracked.txt; dirty edit of the same file on main.
    write('tracked.txt', 'base\n');
    git('add', '.');
    git('commit', '-m', 'tracked base');
    git('checkout', '-b', 'smart/target');
    write('tracked.txt', 'target version\n');
    git('commit', '-am', 'target change');
    git('checkout', 'main');
    write('tracked.txt', 'dirty local edit\n'); // blocks checkout
    await refresh();

    const notes = (await activateGeet()).debugRegistry.get('notifications') as NotificationsRegistry;
    notes.clear();
    process.env['GEET_TEST_SMART_CHOICE'] = 'smart';
    try {
      await reg.ops.checkout(repo, 'smart/target');
    } finally {
      delete process.env['GEET_TEST_SMART_CHOICE'];
    }
    // POST-P14ap: `Checked out` — unless restoring the changes conflicted,
    // which warns instead (handled below).
    const checkedOut = notes.recent().some((n) => n.message === 'Checked out smart/target');
    const conflictedPop = git('status', '--porcelain').includes('UU tracked.txt');
    assert.ok(checkedOut || conflictedPop, JSON.stringify(notes.recent()));
    await refresh();
    await waitFor(() => repo.model.snapshot.headRef === 'smart/target', 15_000);
    // Pop conflicts (dirty edit vs target version) keep the stash + unmerged file.
    const stashes = git('stash', 'list');
    const conflicted = git('status', '--porcelain').includes('UU tracked.txt');
    if (conflicted) {
      assert.ok(stashes.includes('geet-smart:smart/target'), 'conflicting pop must keep the stash');
      git('checkout', '--theirs', 'tracked.txt');
      git('add', 'tracked.txt');
      git('reset');
      git('checkout', '-f', 'smart/target');
      git('stash', 'drop');
    } else {
      // Clean pop: change restored on target, stash gone.
      assert.strictEqual(fs.readFileSync(path.join(repoRoot, 'tracked.txt'), 'utf8'), 'dirty local edit\n');
      assert.ok(!stashes.includes('geet-smart:smart/target'));
      git('checkout', '-f', 'smart/target');
    }
    git('checkout', '-f', 'main');
    await refresh();
  });

  test('T4: force checkout discards but snapshots first', async function () {
    this.timeout(60_000);
    const core = await activateGeet();
    write('tracked.txt', 'will be discarded\n');
    await refresh();
    await waitFor(() => repo.model.snapshot.statusEntries.some((e) => e.path === 'tracked.txt'), 15_000);

    process.env['GEET_TEST_SMART_CHOICE'] = 'force';
    try {
      await reg.ops.checkout(repo, 'smart/target');
    } finally {
      delete process.env['GEET_TEST_SMART_CHOICE'];
    }
    await refresh();
    await waitFor(() => repo.model.snapshot.headRef === 'smart/target', 15_000);
    assert.strictEqual(
      fs.readFileSync(path.join(repoRoot, 'tracked.txt'), 'utf8'),
      'target version\n',
    );
    // P9 snapshot captured the discarded content.
    const p9 = core.debugRegistry.get('phase09') as {
      getStore(root: string): { list(): { label: string; id: string }[]; read(id: string, rel: string): Buffer | undefined } | undefined;
    };
    const store = p9.getStore(repoRoot);
    assert.ok(store, 'snapshot store missing for repoB');
    const snap = store.list().find((m) => m.label === 'Before: force checkout');
    assert.ok(snap, 'force checkout snapshot missing');
    assert.strictEqual(store.read(snap.id, 'tracked.txt')?.toString(), 'will be discarded\n');
    git('checkout', '-f', 'main');
    await refresh();
  });

  test('T5: Compare with Current is a log of both sides, and its files a list', async function () {
    this.timeout(60_000);
    // smart/target has 1 commit not on main; give main one of its own.
    write('main-only.txt', 'm\n');
    git('add', '.');
    git('commit', '-m', 'main only');
    await refresh();

    const { logView } = core.debugRegistry.get('phase04') as Phase04Registry;
    await vscode.commands.executeCommand('geet.branches.compareWithCurrent', repoRoot, 'smart/target');
    await waitFor(() => logView.currentSession?.filter.range !== undefined, 15_000);
    const current = repo.model.snapshot.headRef!;
    assert.deepStrictEqual(logView.currentSession!.filter.range, { a: 'smart/target', b: current });
    const counts = await logView.logServiceFor(repo).getRangeCounts('smart/target', current);
    assert.ok(counts && counts.left >= 1 && counts.right >= 1, `each side has its own: ${JSON.stringify(counts)}`);
    // Other suites read the Log tab in front, and expect an ordinary one.
    await logView.openTab({ sort: 'date', refs: 'HEAD' }, repoRoot);
    await waitFor(() => logView.currentSession?.filter.range === undefined, 15_000);

    await vscode.commands.executeCommand('geet.compare.showFilesDiff', repoRoot, 'smart/target', current);
    const state = reg.compare.provider.state;
    assert.ok(state, 'compare state not set');
    assert.strictEqual(state.comparison.left.name, 'smart/target');
    assert.strictEqual(state.comparison.left.sha, git('rev-parse', 'smart/target').trim());
    assert.ok(state.files.some((f) => f.path === 'main-only.txt'), 'a file only one tip has');

    await vscode.commands.executeCommand('geet.compare.openAll');
    // The multi-diff editor opened as a tab.
    const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs);
    assert.ok(
      tabs.some((t) => t.label.includes('smart/target')),
      `no compare tab: ${tabs.map((t) => t.label).join(' | ')}`,
    );
    // Close it. A multi-diff tab left open outlives this suite, and while one
    // is the active tab `vscode.window.showTextDocument` does not win
    // `activeTextEditor` back — later suites then read *its* inner document
    // (`main-only.txt`) instead of the file they just opened. The P4 blame
    // tests, which resolve everything from the active editor, are where that
    // surfaced.
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.commands.executeCommand('geet.compare.close');
    assert.strictEqual(reg.compare.provider.state, undefined);
  });

  test('T6: branches view exposes sections, context values and drag-merge', async function () {
    this.timeout(60_000);
    // Multi-root workspace: root level lists repos; descend into repoB.
    const rootNodes = await reg.viewProvider.getChildren();
    const repoNode = rootNodes.find(
      (n) => n.kind === 'repo' && canonicalKey(n.repo.root) === canonicalKey(repoRoot),
    );
    assert.ok(repoNode, `repo nodes: ${rootNodes.map((n) => n.kind).join(',')}`);
    const sections = await reg.viewProvider.getChildren(repoNode);
    const local = sections.find((n) => n.kind === 'section' && n.section === 'local');
    assert.ok(local, `sections: ${sections.map((n) => n.kind).join(',')}`);
    const branches = (await reg.viewProvider.getChildren(local)) as Extract<
      BranchNode,
      { kind: 'branch' }
    >[];
    const current = branches.find((b) => b.ref.isHead);
    assert.ok(current, 'current branch node missing');
    const item = reg.viewProvider.getTreeItem(current);
    // The kind, not the whole value: a tracked branch carries a `:tracked`
    // suffix so `Update` and the Tracked Branch submenu can be gated on it,
    // and whether the shared fixture has an upstream at this point in the run
    // is not this test's subject.
    assert.ok(
      item.contextValue?.startsWith('branch:current'),
      `contextValue was ${String(item.contextValue)}`,
    );
    const other = branches.find((b) => b.ref.name === 'smart/target');
    assert.ok(other);
    assert.ok(
      reg.viewProvider.getTreeItem(other).contextValue?.startsWith('branch:local'),
      `contextValue was ${String(reg.viewProvider.getTreeItem(other).contextValue)}`,
    );

    // Drag smart/target onto main → merge (choices auto-picked in test env).
    const before = git('rev-parse', 'HEAD').trim();
    process.env['GEET_TEST_DROP_CHOICE'] = 'merge';
    try {
      await reg.viewProvider.showDropActions(repo, 'smart/target', 'main');
    } finally {
      delete process.env['GEET_TEST_DROP_CHOICE'];
    }
    await refresh();
    const after = git('rev-parse', 'HEAD').trim();
    assert.notStrictEqual(after, before, 'merge did not advance HEAD');
    const mergedContent = fs.readFileSync(path.join(repoRoot, 'tracked.txt'), 'utf8');
    assert.strictEqual(mergedContent, 'target version\n');
  });
});
