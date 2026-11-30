import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { RepoHandle } from '../../../src/core/core';
import { makeSnapUri } from '../../../src/core/vdocs/snapFs';
import type { DestructionEvent, RecoveryWatch } from '../../../src/localHistory/recoveryWatch';
import type { HistoryNode, LocalHistoryViewProvider, RestoreUx } from '../../../src/localHistory/restoreUx';
import type { SnapshotManifest, SnapshotStore } from '../../../src/localHistory/snapshotStore';
import type { NotificationsRegistry } from '../../../src/ui/notify';
import { activateGeet, gitWithRetry, waitFor, withAutoConfirm, workspaceRepoB } from '../setup';

interface Phase09RegistryShape {
  getStore(repoRoot: string): SnapshotStore | undefined;
  viewProvider: LocalHistoryViewProvider;
  restoreUx: RestoreUx;
  recovery: RecoveryWatch;
}

/**
 * P9-T3/T4 acceptance on workspace repoB (shared with the P2 suite, which
 * runs earlier and leaves it on `main`). Local History is git-independent, so
 * the T3 tests never touch git; T4 drives real external git destruction.
 */
suite('P9 local history — restore UX & destruction detection', () => {
  let repoRoot: string;
  let repo: RepoHandle;
  let reg: Phase09RegistryShape;
  let store: SnapshotStore;

  const git = (...args: string[]): string => gitWithRetry(repoRoot, args);
  const abs = (rel: string): string => path.join(repoRoot, rel);
  const write = (rel: string, content: string | Buffer): void => {
    fs.mkdirSync(path.dirname(abs(rel)), { recursive: true });
    fs.writeFileSync(abs(rel), content);
  };

  // Seed contents exercise CRLF + unicode so byte-identical restore is real.
  // keep.txt is uniformly CRLF (TextDocument preserves a consistent EOL);
  // gone.txt mixes EOLs — only raw fs bytes can prove its restore.
  const KEEP_V1 = Buffer.from('one\r\ntwo\r\nthree\r\n', 'utf8');
  const KEEP_V2 = Buffer.from('one\r\nTWO changed\r\nthree\r\n', 'utf8');
  const GONE_V1 = Buffer.from('alpha\nbeta\r\nΓ unicode †\n', 'utf8');
  const SUB_V1 = Buffer.from('sub original\n', 'utf8');
  let seedId: string;
  let seedManifest: SnapshotManifest;

  function snapshotNode(manifest: SnapshotManifest): HistoryNode {
    return { kind: 'snapshot', repo, manifest };
  }

  suiteSetup(async function () {
    this.timeout(60_000);
    const core = await activateGeet();
    repo = core.repoForPath(workspaceRepoB())!;
    assert.ok(repo, 'repoB not discovered');
    // Windows: the env var may be an 8.3 short path; the store computes
    // repo-relative paths against the canonical root, so build from repo.root.
    repoRoot = repo.root;
    reg = core.debugRegistry.get('phase09') as Phase09RegistryShape;
    assert.ok(reg?.restoreUx && reg.recovery, 'phase09 registry missing T3/T4 entries');
    const s = reg.getStore(repoRoot);
    assert.ok(s, 'snapshot store missing for repoB');
    store = s;
    // POST-P14dp: the run turns the lost-work warning off (runTests.ts); this
    // suite tests it, so it turns it on, where the run keeps it: the workspace.
    await warnConfig().update('warnAfterExternalLoss', true, vscode.ConfigurationTarget.Workspace);
  });

  suiteTeardown(async function () {
    this.timeout(30_000);
    await warnConfig().update('warnAfterExternalLoss', warnedBefore, vscode.ConfigurationTarget.Workspace);
  });

  /** `geet.localHistory`, where the lost-work warning's switch is. */
  const warnConfig = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('geet.localHistory');
  /** The switch as the run set it, put back when the suite ends. */
  const warnedBefore = vscode.workspace
    .getConfiguration('geet.localHistory')
    .inspect<boolean>('warnAfterExternalLoss')?.workspaceValue;
  /** Long enough for the watch to have judged what the reflog last said. */
  const settle = (ms = 1500): Promise<void> => new Promise((r) => setTimeout(r, ms));

  test('T3: seed → snapshot → edits diverge → snap provider serves both directions', async function () {
    this.timeout(30_000);
    write('lh/keep.txt', KEEP_V1);
    write('lh/gone.txt', GONE_V1);
    write('lhsub/inner.txt', SUB_V1);

    const id = await store.snapshot('LH seed', 'manual', [
      abs('lh/keep.txt'),
      abs('lh/gone.txt'),
      abs('lhsub/inner.txt'),
    ]);
    assert.ok(id, 'seed snapshot failed');
    seedId = id;
    const manifest = store.get(seedId);
    assert.ok(manifest, 'seed manifest unreadable');
    seedManifest = manifest;
    assert.strictEqual(manifest.files.length, 3);

    // Further edits: one file modified, one deleted.
    write('lh/keep.txt', KEEP_V2);
    fs.rmSync(abs('lh/gone.txt'));

    // Direction 1 — modified since snapshot: snap content is the old bytes.
    const keepSnap = await vscode.workspace.openTextDocument(
      makeSnapUri(repoRoot, seedId, 'lh/keep.txt'),
    );
    assert.strictEqual(keepSnap.getText(), KEEP_V1.toString('utf8'));
    assert.notStrictEqual(fs.readFileSync(abs('lh/keep.txt'), 'utf8'), keepSnap.getText());

    // Direction 2 — deleted since snapshot: snap has content, worktree does
    // not. TextDocument normalizes mixed-EOL content to one EOL, so compare
    // EOL-insensitively here; byte fidelity is proven on restore below.
    const goneSnap = await vscode.workspace.openTextDocument(
      makeSnapUri(repoRoot, seedId, 'lh/gone.txt'),
    );
    assert.strictEqual(
      goneSnap.getText().replace(/\r\n/g, '\n'),
      GONE_V1.toString('utf8').replace(/\r\n/g, '\n'),
    );
    assert.ok(!fs.existsSync(abs('lh/gone.txt')), 'gone.txt should be deleted');

    // Compare with Current opens the multi-diff without throwing, including
    // the missing-now file (diffs against empty).
    await reg.restoreUx.compareSnapshot(snapshotNode(seedManifest));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('T3: subset restore is byte-identical for a deleted file and undoable via paranoia snapshot', async function () {
    this.timeout(30_000);
    // Also diverge the file NOT in the subset — restore must not touch it.
    write('lhsub/inner.txt', 'sub changed\n');

    process.env['GEET_TEST_RESTORE_PATHS'] = 'lh/keep.txt;lh/gone.txt';
    try {
      await withAutoConfirm('1', () => reg.restoreUx.restore(snapshotNode(seedManifest), true));
    } finally {
      delete process.env['GEET_TEST_RESTORE_PATHS'];
    }

    // Deleted file recreated byte-identically; modified file rolled back;
    // out-of-subset file untouched.
    assert.ok(Buffer.from(fs.readFileSync(abs('lh/gone.txt'))).equals(GONE_V1), 'gone.txt bytes differ');
    assert.ok(Buffer.from(fs.readFileSync(abs('lh/keep.txt'))).equals(KEEP_V1), 'keep.txt bytes differ');
    assert.strictEqual(fs.readFileSync(abs('lhsub/inner.txt'), 'utf8'), 'sub changed\n');

    // Paranoia snapshot recorded the pre-restore (modified) contents.
    const paranoia = store.list().find((m) => m.label === 'Before restore of "LH seed"');
    assert.ok(paranoia, 'paranoia snapshot missing');
    const paranoiaKeep = store.read(paranoia.id, 'lh/keep.txt');
    assert.ok(paranoiaKeep && Buffer.from(paranoiaKeep).equals(KEEP_V2), 'paranoia content wrong');

    // "Undo restore" (the toast action) re-restores the paranoia manifest.
    await withAutoConfirm('1', () => reg.restoreUx.restore(snapshotNode(paranoia), false));
    assert.ok(Buffer.from(fs.readFileSync(abs('lh/keep.txt'))).equals(KEEP_V2), 'undo did not revert');
  });

  test('T3: folder-scoped entry filters the view to manifests touching that path', async function () {
    this.timeout(30_000);
    // A snapshot that does NOT touch lhsub/ must be filtered out. The
    // paranoia manifest from the previous test (lh/ only) serves as one more.
    const outsideId = await store.snapshot('LH outside', 'manual', [abs('lh/keep.txt')]);
    assert.ok(outsideId);

    await vscode.commands.executeCommand(
      'geet.history.showForPath',
      vscode.Uri.file(abs('lhsub')),
    );
    const filter = reg.viewProvider.currentFilter;
    assert.ok(filter, 'path filter not set');
    assert.strictEqual(filter.prefix.replace(/\\/g, '/'), 'lhsub');

    // Walk the tree: repo node for repoB → day groups → snapshot rows.
    const roots = reg.viewProvider.getChildren();
    const repoNode = roots.find((n) => n.kind === 'repo' && n.repo.root === repo.root);
    assert.ok(repoNode, `repo node missing (roots: ${roots.map((n) => n.kind).join(',')})`);
    const dayNodes = reg.viewProvider.getChildren(repoNode).filter((n) => n.kind === 'day');
    const labels: string[] = [];
    for (const day of dayNodes) {
      for (const snap of reg.viewProvider.getChildren(day)) {
        if (snap.kind === 'snapshot') {
          labels.push(snap.manifest.label);
          // POST-P14cd: a snapshot's files carry Geet's own address, unmarked:
          // the file now is not the snapshot's.
          for (const file of reg.viewProvider.getChildren(snap)) {
            if (file.kind !== 'file') continue;
            const item = reg.viewProvider.getTreeItem(file);
            assert.strictEqual(item.resourceUri?.scheme, 'geet-row');
            assert.strictEqual(item.resourceUri?.authority, 'history');
            assert.strictEqual(item.resourceUri?.query, '');
            assert.strictEqual(item.tooltip, path.join(file.repo.root, file.relPath));
            // What a screen reader hears stays the label and description, not that hover.
            const description = String(item.description ?? '');
            const name = path.posix.basename(file.relPath);
            assert.strictEqual(
              item.accessibilityInformation?.label,
              description.length > 0 ? `${name} ${description}` : name,
            );
          }
          assert.ok(
            snap.manifest.files.some((f) => f.relPath.replace(/\\/g, '/').startsWith('lhsub')),
            `manifest "${snap.manifest.label}" does not touch lhsub/`,
          );
        }
      }
    }
    assert.ok(labels.includes('LH seed'), `seed missing from filtered view: ${labels.join(' | ')}`);
    assert.ok(!labels.includes('LH outside'), 'outside manifest not filtered');
    assert.ok(!labels.includes('Before restore of "LH seed"'), 'paranoia (lh/ only) not filtered');

    await vscode.commands.executeCommand('geet.history.clearFilter');
    assert.strictEqual(reg.viewProvider.currentFilter, undefined);
  });

  test('T3: delete snapshot and clear-all purge controls honor the typed-confirm seam', async function () {
    this.timeout(30_000);
    const tempId = await store.snapshot('LH temp', 'manual', [abs('lh/keep.txt')]);
    assert.ok(tempId);
    const tempManifest = store.get(tempId);
    assert.ok(tempManifest);
    await withAutoConfirm('1', async () => {
      await reg.restoreUx.deleteSnapshot(snapshotNode(tempManifest));
      assert.strictEqual(store.get(tempId), undefined, 'snapshot not deleted');

      await reg.restoreUx.gcNow(repo);

      await reg.restoreUx.clearAll(repo);
      assert.strictEqual(store.list().length, 0, 'clearAll left manifests behind');
    });
  });

  test('T4: an external reset --hard that drops a commit and a change says both; Create Branch brings the commit back', async function () {
    this.timeout(60_000);
    const notes = (await activateGeet()).debugRegistry.get('notifications') as NotificationsRegistry;
    // Two of our own commits so HEAD~1 exists and only test data is at risk.
    write('lh4/x.txt', 'v1\n');
    git('add', 'lh4/x.txt');
    git('commit', '-m', 'p9t4 c1');
    write('lh4/x.txt', 'v2\n');
    git('add', 'lh4/x.txt');
    git('commit', '-m', 'p9t4 c2');
    const lostSha = git('rev-parse', 'HEAD').trim();

    // An uncommitted change to a tracked file, seen by the model at c2. POST-P14dp:
    // an untracked file no longer counts, since a reset leaves it alone.
    write('lh4/x.txt', 'v3 uncommitted\n');
    await repo.refresher.refreshNow();
    await waitFor(
      () =>
        repo.model.snapshot.headSha === lostSha &&
        repo.model.snapshot.statusEntries.some((e) => e.path === 'lh4/x.txt' && e.kind === 'ordinary'),
      10_000,
    );
    notes.clear();

    const detected = new Promise<DestructionEvent>((resolve) => {
      const sub = reg.recovery.onDidDetectDestruction((e) => {
        if (e.repo.root === repo.root && e.kind === 'reset') {
          sub.dispose();
          resolve(e);
        }
      });
    });

    // A watcher of the test's own on the same folder: if detection misses (it did
    // once, on Linux CI), the failure says whether the reflog's change was seen at all.
    const logsDir = path.join(repo.dirs.gitDir, 'logs');
    const seen: string[] = [];
    const probe = fs.watch(logsDir, { persistent: false }, (evt, name) => seen.push(`${evt} ${String(name)}`));

    // External destruction — bypasses the OperationQueue entirely.
    git('reset', '--hard', 'HEAD~1');

    let event: DestructionEvent;
    try {
      event = await Promise.race([
        detected,
        new Promise<never>((_, rej) =>
          setTimeout(() => rej(new Error('destruction not detected within 20s')), 20_000),
        ),
      ]);
    } catch (err) {
      const watch = reg.recovery as unknown as {
        watchers: unknown[];
        tails: Map<string, { offset: number }>;
        changedByRepo: Map<string, unknown>;
      };
      const queue = repo.queue as unknown as { lastMutationEnd: number; mutationRunning: boolean };
      const logsHead = path.join(logsDir, 'HEAD');
      const last = fs.readFileSync(logsHead, 'utf8').trimEnd().split('\n').slice(-2);
      throw new Error(
        [
          err instanceof Error ? err.message : String(err),
          `the test's own watcher saw: [${seen.join(', ')}]`,
          `watchers: ${watch.watchers.length}; read up to ${watch.tails.get(repo.root)?.offset} of ${fs.statSync(logsHead).size} bytes`,
          `a mutation running: ${queue.mutationRunning}; the last one ended ${Date.now() - queue.lastMutationEnd} ms ago`,
          `changes seen: ${JSON.stringify(watch.changedByRepo.get(repo.root))}; the reflog's last lines: ${JSON.stringify(last)}`,
        ].join('\n'),
      );
    } finally {
      probe.close();
    }
    assert.strictEqual(event.kind, 'reset');
    assert.strictEqual(event.oldSha, lostSha, 'event oldSha should be the lost commit');
    assert.strictEqual(event.hadDirtyFiles, true, 'the uncommitted change not recorded');
    // POST-P14dp: what it lost, both of it.
    assert.deepStrictEqual(event.lost, { commit: lostSha, files: ['lh4/x.txt'] });

    // What the warning says, in plain words, and what it offers.
    const short = lostSha.slice(0, 7);
    await waitFor(() => notes.recent().some((n) => n.message.startsWith(`Commit ${short}`)), 10_000);
    const said = notes.recent().find((n) => n.message.startsWith(`Commit ${short}`))!;
    assert.strictEqual(said.kind, 'warning');
    assert.strictEqual(
      said.message,
      `Commit ${short} "p9t4 c2" is no longer on any branch, and uncommitted changes to lh4/x.txt are gone, after a reset to HEAD~1.`,
    );
    assert.deepStrictEqual(said.actions, [`Create Branch recovered/${short}`, 'Restore from Local History…', "Don't Show Again"]);

    // Create Branch — the warning's first button, driven directly.
    const branch = await reg.recovery.recoverCommit(repo, lostSha);
    assert.ok(branch, 'recoverCommit returned no branch');
    assert.strictEqual(branch, `recovered/${short}`);
    assert.strictEqual(git('rev-parse', branch).trim(), lostSha, 'recovered branch wrong sha');

    // Tidy: drop the recovery branch; the reset already left lh4/x.txt tracked and clean at c1.
    git('branch', '-D', branch);
    await repo.refresher.refreshNow();
  });

  // POST-P14dp: everyday moves run outside Geet lose nothing, and say nothing.
  test('T4b: switching away from a branch ahead, stashing and undoing a commit outside Geet say nothing', async function () {
    this.timeout(120_000);
    const home = git('rev-parse', '--abbrev-ref', 'HEAD').trim();
    // What the tests before did is judged before this one listens.
    await settle();
    const events: DestructionEvent[] = [];
    const sub = reg.recovery.onDidDetectDestruction((e) => {
      if (e.repo.root === repo.root) events.push(e);
    });
    /** The model sees `rel` changed, at HEAD as it is now. */
    const seen = async (rel: string): Promise<void> => {
      const head = git('rev-parse', 'HEAD').trim();
      await repo.refresher.refreshNow();
      await waitFor(
        () =>
          repo.model.snapshot.headSha === head &&
          repo.model.snapshot.statusEntries.some((e) => e.path === rel && e.kind === 'ordinary'),
        10_000,
      );
    };
    try {
      // Everything on branches of the test's own, so nothing of main moves.
      git('switch', '-c', 'p9t4b/home');
      write('lh4b/s.txt', 'v1\n');
      git('add', 'lh4b/s.txt');
      git('commit', '-m', 'p9t4b base');

      // A branch with a commit of its own, then back: the commit stays on it.
      git('switch', '-c', 'p9t4b/ahead');
      write('lh4b/a.txt', 'ahead\n');
      git('add', 'lh4b/a.txt');
      git('commit', '-m', 'p9t4b ahead');
      git('switch', 'p9t4b/home');
      await settle();

      // A change stashed (git stash resets), then popped back.
      write('lh4b/s.txt', 'v2 stashed\n');
      await seen('lh4b/s.txt');
      git('stash');
      await settle();
      git('stash', 'pop');

      // A commit undone with its work kept: --soft, then --mixed.
      git('commit', '-am', 'p9t4b undo me');
      git('reset', '--soft', 'HEAD~1');
      await settle();
      git('commit', '-m', 'p9t4b undo me again');
      git('reset', 'HEAD~1');
      await settle();
      assert.deepStrictEqual(
        events.map((e) => e.subject),
        [],
        'nothing was lost, so nothing is said',
      );

      // And a real loss, to show the watch was listening all along: the kept change, reset away.
      await seen('lh4b/s.txt');
      git('reset', '--hard');
      await waitFor(() => events.length > 0, 20_000);
      await settle();
      assert.strictEqual(events.length, 1, `said: ${events.map((e) => e.subject).join(' | ')}`);
      assert.deepStrictEqual(events[0]!.lost, { files: ['lh4b/s.txt'] });
    } finally {
      sub.dispose();
      git('reset', '--hard');
      git('switch', home);
      // Judged while the branches still hold their commits: deleted first, the
      // switch away from them would be a commit on no branch, said in the next test.
      await settle();
      git('branch', '-D', 'p9t4b/home', 'p9t4b/ahead');
      await repo.refresher.refreshNow();
    }
  });

  test('T4c: Don’t Show Again turns the warning off (geet.localHistory.warnAfterExternalLoss), and off it says nothing', async function () {
    this.timeout(90_000);
    const config = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('geet.localHistory');
    const inspected = config().inspect<boolean>('warnAfterExternalLoss');
    assert.strictEqual(inspected?.defaultValue, true, 'on unless turned off');
    const home = git('rev-parse', '--abbrev-ref', 'HEAD').trim();
    // What the tests before did is judged before this one listens; and only its own losses count.
    await settle();
    const events: DestructionEvent[] = [];
    const sub = reg.recovery.onDidDetectDestruction((e) => {
      if (e.repo.root === repo.root && e.lost.files?.includes('lh4c/t.txt') === true) events.push(e);
    });
    const loseAChange = async (text: string): Promise<void> => {
      write('lh4c/t.txt', text);
      const head = git('rev-parse', 'HEAD').trim();
      await repo.refresher.refreshNow();
      await waitFor(
        () =>
          repo.model.snapshot.headSha === head &&
          repo.model.snapshot.statusEntries.some((e) => e.path === 'lh4c/t.txt' && e.kind === 'ordinary'),
        10_000,
      );
      git('reset', '--hard');
    };
    // A toast cannot be clicked from a test: this runs the button of that title as if it were.
    process.env['GEET_TEST_NOTIFICATION_ACTION'] = "Don't Show Again";
    try {
      git('switch', '-c', 'p9t4c/home');
      write('lh4c/t.txt', 'v1\n');
      git('add', 'lh4c/t.txt');
      git('commit', '-m', 'p9t4c base');

      await loseAChange('v2 lost\n');
      await waitFor(() => events.length === 1, 20_000);
      await waitFor(() => config().get<boolean>('warnAfterExternalLoss') === false, 10_000);

      // Off: the same loss again says nothing.
      await loseAChange('v3 lost too\n');
      await new Promise((r) => setTimeout(r, 2500));
      assert.strictEqual(events.length, 1, 'turned off, a loss says nothing');
    } finally {
      delete process.env['GEET_TEST_NOTIFICATION_ACTION'];
      sub.dispose();
      // Back to where it was found, in whichever scope the button wrote.
      if (config().inspect('warnAfterExternalLoss')?.globalValue !== inspected?.globalValue) {
        await config().update('warnAfterExternalLoss', inspected?.globalValue, vscode.ConfigurationTarget.Global);
      }
      if (config().inspect('warnAfterExternalLoss')?.workspaceValue !== inspected?.workspaceValue) {
        await config().update('warnAfterExternalLoss', inspected?.workspaceValue, vscode.ConfigurationTarget.Workspace);
      }
      git('reset', '--hard');
      git('switch', home);
      // Judged while the branch still holds its commit (see T4b).
      await settle();
      git('branch', '-D', 'p9t4c/home');
      await repo.refresher.refreshNow();
    }
  });

  test('T4: own destructive ops hint at most once per session per op type', async function () {
    this.timeout(30_000);
    const base = reg.recovery.hintCount;
    const destructive = (label: string, snapshotLabel: string) =>
      repo.queue.enqueue({
        label,
        kind: 'mutate' as const,
        isDestructive: true,
        snapshotLabel,
        run: () => Promise.resolve(undefined),
      });

    await destructive('p9t4 hint 1', 'Before: p9t4-op-a');
    assert.strictEqual(reg.recovery.hintCount, base + 1, 'first op of a type must hint');
    await destructive('p9t4 hint 2', 'Before: p9t4-op-a');
    assert.strictEqual(reg.recovery.hintCount, base + 1, 'same op type must not hint again');
    await destructive('p9t4 hint 3', 'Before: p9t4-op-b');
    assert.strictEqual(reg.recovery.hintCount, base + 2, 'new op type hints once');
  });
});
