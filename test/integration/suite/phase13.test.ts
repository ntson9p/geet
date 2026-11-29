import * as assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Phase03Registry } from '../../../src/commit/register';
import type { Core, RepoHandle } from '../../../src/core/core';
import { isStaged } from '../../../src/core/model/statusEntry';
import type { Phase13Registry } from '../../../src/scm/dialogs/register';
import type { NotificationsRegistry } from '../../../src/ui/notify';
import {
  PUSH_DIALOG_METHODS,
  REMOTES_DIALOG_METHODS as REMOTES_METHODS,
  type CommitFileDto,
  type PushDefineRemoteResultDto,
  type PushDialogResultDto,
  type PushRepoDto,
  type PushRetargetDto,
} from '../../../src/shared/protocol';
import * as vscode from 'vscode';
import { repoLabels } from '../../../src/core/util/repoLabels';
import type { RebaseViewController } from '../../../src/rewrite/rebase/rebaseView';
import { EMPTY_REBASE_OPTIONS } from '../../../src/scm/dialogs/rebaseArgs';
import { listedAtFirst } from '../../../src/scm/dialogs/pushModel';
import {
  activateGeet,
  gitWithRetry,
  waitFor,
  withAutoConfirm,
  workspaceRepoC,
  workspaceRepoD,
  workspaceRepoE,
} from '../setup';
import type { LogWorktreeActionParamsDto, LogWorktreesDto } from '../../../src/shared/protocol';

/** POST-P14k: the bridge as this suite uses it (module identity differs across the test/dist boundary). */
interface WorktreesBridgeShape {
  buildState(): Promise<LogWorktreesDto>;
  dispatch(params: LogWorktreeActionParamsDto): Promise<void>;
}

/**
 * P13 dialogs — host half. The dialog UI is Playwright-covered (push.spec.ts);
 * these tests pin what only a real repository can answer: that the row the
 * dialog opens with is IntelliJ's default target with the true outgoing
 * commits, that retargeting pushes where it says, and that the footer options
 * reach argv.
 *
 * The remote is a **local bare repository** in a temp directory — file:// only,
 * never a network host (the project's standing constraint). It is added to the
 * shared fixture repo for the duration of this suite and removed in teardown.
 */
suite('P13 dialogs', () => {
  let core: Core;
  let reg: Phase13Registry;
  let repo: RepoHandle;
  let repoRoot: string;
  let tmpDir: string;
  let bareUrl: string;
  let branch: string;

  const REMOTE = 'p13origin';

  const git = (...args: string[]): string => gitWithRetry(repoRoot, args);
  const bare = (...args: string[]): string =>
    execFileSync('git', ['--git-dir', bareUrl, ...args], { encoding: 'utf8' });

  suiteSetup(async function () {
    this.timeout(90_000);
    repoRoot = workspaceRepoC();
    core = await activateGeet();
    reg = core.debugRegistry.get('phase13') as Phase13Registry;
    repo = core.repoForPath(repoRoot)!;
    assert.ok(reg && repo, 'phase13 registry or repo missing');

    // `os.tmpdir()` hands back the 8.3 short path on Windows, and git prints
    // the resolved long form — comparing the two never matches. Canonicalize
    // once here so every path this suite builds is the one git will echo.
    tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'geet-p13-')));
    bareUrl = path.join(tmpDir, 'remote.git').replace(/\\/g, '/');
    execFileSync('git', ['init', '--bare', bareUrl], { cwd: tmpDir, encoding: 'utf8' });
    git('remote', 'add', REMOTE, bareUrl);
    await repo.refresher.refreshNow();
    await waitFor(() => repo.model.snapshot.headRef !== undefined, 15_000);
    branch = repo.model.snapshot.headRef!;
  });

  suiteTeardown(function () {
    // Generous on purpose: two retrying git config writes (up to ~22 s each
    // under the Windows lock contention `gitWithRetry` exists for) plus a
    // recursive delete of a tree holding a bare repo, a clone and worktrees.
    this.timeout(180_000);
    // Leave the shared fixture exactly as it was found.
    try {
      git('branch', '--unset-upstream');
    } catch {
      /* no upstream to drop */
    }
    try {
      git('remote', 'remove', REMOTE);
    } catch {
      /* already gone */
    }
    try {
      // Pack files are read-only on Windows; retry rather than fail the run.
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      /* best effort — a leftover temp dir must never fail the gate */
    }
  });

  /**
   * `refreshNow()` can resolve against a refresh that started before the write
   * we just made, so reading the snapshot straight afterwards is a race that
   * only shows up under full-run contention. Wait for the fact instead.
   */
  const waitForStatus = async (
    pred: (entries: readonly { path: string }[]) => boolean,
    timeoutMs = 20_000,
  ): Promise<void> => {
    await repo.refresher.refreshNow();
    await waitFor(() => pred(repo.model.snapshot.statusEntries), timeoutMs);
  };

  /** The row the Push dialog opens with for repoC on its own. */
  const rowNow = async (): Promise<PushRepoDto> => {
    const params = await reg.buildPushParams({ repos: [repo], preselected: [repo] });
    assert.strictEqual(params.repos.length, 1, 'expected exactly one row');
    return params.repos[0]!;
  };

  /** Exactly what the dialog posts for repoC's branch pushed to `target` on the suite's remote. */
  const fromDialog = (
    target: string,
    over: Partial<PushDialogResultDto> = {},
    setUpstream = false,
  ): PushDialogResultDto => ({
    repos: [
      {
        root: repo.root,
        source: { kind: 'branch', presentation: branch, revision: `refs/heads/${branch}`, branch },
        target: { remote: REMOTE, branch: target },
        setUpstream,
      },
    ],
    tags: 'none',
    runHooks: true,
    force: false,
    ...over,
  });

  test('T1: every webview→host push method has a handler', () => {
    const handlers = reg.pushHandlers();
    // The P11-T3 lesson: a missing handler fails in total silence.
    for (const [name, method] of Object.entries(PUSH_DIALOG_METHODS)) {
      assert.ok(
        typeof handlers[method] === 'function',
        `no handler for PUSH_DIALOG_METHODS.${name} (${method})`,
      );
    }
  });

  test('T1: Push… lists every repository and checks the one asked for', async function () {
    this.timeout(60_000);
    const saved = process.env['GEET_TEST_PUSH_DIALOG'];
    process.env['GEET_TEST_PUSH_DIALOG'] = 'cancel';
    reg.clearLastPushDialogRequest();
    // POST-P14dj: one repository's push opens the dialog only with `always`.
    await reg.setPushDialogMode('always');
    try {
      await vscode.commands.executeCommand('geet.push.dialog', repo.root);
    } finally {
      await reg.setPushDialogMode(undefined);
      if (saved === undefined) delete process.env['GEET_TEST_PUSH_DIALOG'];
      else process.env['GEET_TEST_PUSH_DIALOG'] = saved;
    }
    const opened = reg.lastPushDialogOpened();
    assert.deepStrictEqual([...(opened?.repos ?? [])].sort(), core.repos.map((r) => r.root).sort());
    assert.deepStrictEqual(opened?.preselected, [repo.root]);
    assert.strictEqual(opened?.source, undefined, 'each row pushes its own checked-out branch');

    const params = await reg.buildPushParams({ repos: core.repos, preselected: [repo] });
    const checked = params.repos.filter((r) => r.checked).map((r) => r.root);
    assert.deepStrictEqual(checked, [repo.root]);
    if (params.repos.length > 1) {
      assert.strictEqual(params.title, 'Push Commits');
      assert.strictEqual(params.single, false);
    }
  });

  test('T1: the row defaults to the only remote, a New branch of its own name', async function () {
    this.timeout(60_000);
    const r = await rowNow();
    assert.deepStrictEqual(r.source, {
      kind: 'branch',
      presentation: branch,
      revision: `refs/heads/${branch}`,
      branch,
    });
    assert.deepStrictEqual(r.target, { remote: REMOTE, branch, isNew: true, type: 'tracking' });
    assert.strictEqual(r.sourceTracks, false);
    assert.ok(r.remotes.includes(REMOTE));
    // Nothing is on the remote yet: every commit of the branch is outgoing.
    const all = git('rev-list', '--count', `--max-count=1000`, 'HEAD').trim();
    assert.strictEqual(String(r.commits.length), all);
    assert.strictEqual(r.commits[0]?.sha, git('rev-parse', 'HEAD').trim(), 'newest first');
    assert.strictEqual(r.checked, true);
  });

  test('T1: pushing publishes the branch and sets upstream', async function () {
    this.timeout(60_000);
    const head = git('rev-parse', 'HEAD').trim();
    const outcomes = await reg.applyPushResult(fromDialog(branch));
    assert.strictEqual(outcomes.length, 1, outcomes.join(' · '));
    assert.match(outcomes[0]!, /pushed/, outcomes[0]);
    assert.strictEqual(bare('rev-parse', `refs/heads/${branch}`).trim(), head);

    // IntelliJ's rule: a branch pushed to a new branch, tracking nothing, tracks it now.
    assert.strictEqual(
      git('rev-parse', '--abbrev-ref', `${branch}@{upstream}`).trim(),
      `${REMOTE}/${branch}`,
    );
  });

  test('T1: the commits are <remote>/<branch>..HEAD, and their changes are theirs', async function () {
    this.timeout(60_000);
    // Freshly published: the upstream, and nothing outgoing at all.
    await repo.refresher.refreshNow();
    const settled = await rowNow();
    assert.deepStrictEqual(settled.target, { remote: REMOTE, branch, isNew: false, type: 'tracking' });
    assert.strictEqual(settled.sourceTracks, true);
    assert.deepStrictEqual(settled.commits, []);

    // One new commit: the row lists exactly it, and its changes are its file.
    const rel = 'p13/t1-outgoing.txt';
    const abs = path.join(repoRoot, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, 'outgoing\n');
    git('add', '--', rel);
    git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', 'P13-T1 outgoing');
    await repo.refresher.refreshNow();

    const r = await rowNow();
    assert.deepStrictEqual(
      r.commits.map((c) => c.subject),
      ['P13-T1 outgoing'],
    );
    const sha = r.commits[0]!.sha;
    const changes = (await reg.pushHandlers()[PUSH_DIALOG_METHODS.changes]!({
      root: repo.root,
      shas: [sha],
    })) as { files: CommitFileDto[] };
    assert.deepStrictEqual(changes.files, [{ status: 'A', path: rel, after: sha }]);
    const details = (await reg.pushHandlers()[PUSH_DIALOG_METHODS.details]!({
      root: repo.root,
      sha,
    })) as { sha: string; body: string } | undefined;
    assert.strictEqual(details?.sha, sha);
    assert.strictEqual(details?.body, 'P13-T1 outgoing');
  });

  test('T1: retargeting lists what that remote has nowhere, and pushes to the chosen ref', async function () {
    this.timeout(60_000);
    const handlers = reg.pushHandlers();
    const retarget = handlers[PUSH_DIALOG_METHODS.retarget]!;
    const t = (await retarget({
      root: repo.root,
      remote: REMOTE,
      branch: 'p13-retargeted',
    })) as PushRetargetDto;
    assert.deepStrictEqual(t.target, { remote: REMOTE, branch: 'p13-retargeted', isNew: true, type: 'custom' });
    // A new branch: what this remote does not have *anywhere*
    // (`HEAD --not --remotes=<remote>`) — what git will actually transfer. The
    // remote holds everything up to the publish, so only the commit since is.
    assert.deepStrictEqual(
      t.commits.map((c) => c.subject),
      ['P13-T1 outgoing'],
    );

    const head = git('rev-parse', 'HEAD').trim();
    const outcomes = await reg.applyPushResult(fromDialog('p13-retargeted'));
    assert.match(outcomes[0]!, /pushed/, outcomes.join(' · '));
    assert.strictEqual(bare('rev-parse', 'refs/heads/p13-retargeted').trim(), head);

    // A branch that tracks something keeps tracking it.
    assert.strictEqual(
      git('rev-parse', '--abbrev-ref', `${branch}@{upstream}`).trim(),
      `${REMOTE}/${branch}`,
    );
  });

  test('T1: Set upstream makes the target the upstream', async function () {
    this.timeout(60_000);
    try {
      const outcomes = await reg.applyPushResult(fromDialog('p13-upstream', {}, true));
      assert.match(outcomes[0]!, /pushed/, outcomes.join(' · '));
      assert.strictEqual(
        git('rev-parse', '--abbrev-ref', `${branch}@{upstream}`).trim(),
        `${REMOTE}/p13-upstream`,
      );
    } finally {
      git('branch', `--set-upstream-to=${REMOTE}/${branch}`);
      await repo.refresher.refreshNow();
    }
  });

  test('T1: Run Git hooks is offered with a pre-push hook, and off adds --no-verify', async function () {
    this.timeout(60_000);
    const hookPath = path.join(repo.dirs.gitDir, 'hooks', 'pre-push');
    fs.mkdirSync(path.dirname(hookPath), { recursive: true });
    fs.writeFileSync(hookPath, '#!/bin/sh\nexit 1\n');
    fs.chmodSync(hookPath, 0o755);
    try {
      const shown = await reg.buildPushParams({ repos: [repo], preselected: [repo] });
      assert.strictEqual(shown.showRunHooks, true, 'IntelliJ shows Run Git hooks only for a pre-push hook');
      const push = async (runHooks: boolean): Promise<string[]> =>
        reg.applyPushResult(fromDialog('p13-hooks', { runHooks }));

      // Hooks on: the rejecting pre-push blocks the push.
      const blocked = await push(true);
      assert.strictEqual(blocked.length, 1);
      assert.doesNotMatch(blocked[0]!, /pushed$/, `expected the hook to block: ${blocked[0]}`);
      assert.throws(() => bare('rev-parse', 'refs/heads/p13-hooks'));

      // Hooks off: --no-verify reaches argv and the same push lands.
      const before = core.commandLog.entries().at(-1)?.seq ?? 0;
      const ok = await push(false);
      assert.match(ok[0]!, /pushed/, ok.join(' · '));
      assert.strictEqual(
        bare('rev-parse', 'refs/heads/p13-hooks').trim(),
        git('rev-parse', 'HEAD').trim(),
      );
      const pushes = core.commandLog
        .entriesAfter(before)
        .filter((e) => e.argv[0] === 'push' || e.argv.includes('push'));
      assert.ok(
        pushes.some((e) => e.argv.includes('--no-verify')),
        `no --no-verify in ${JSON.stringify(pushes.map((e) => e.argv))}`,
      );
    } finally {
      fs.rmSync(hookPath, { force: true });
    }
    const hidden = await reg.buildPushParams({ repos: [repo], preselected: [repo] });
    assert.strictEqual(hidden.showRunHooks, false);
  });

  test('T1: force uses --force-with-lease, never --force', async function () {
    this.timeout(60_000);
    // Confirmed in the dialog already: the host pushes.
    const before = core.commandLog.entries().at(-1)?.seq ?? 0;
    const outcomes = await reg.applyPushResult(fromDialog(branch, { force: true }));
    assert.match(outcomes[0]!, /pushed/, outcomes.join(' · '));
    const forced = core.commandLog
      .entriesAfter(before)
      .filter((e) => e.argv[0] === 'push');
    assert.ok(forced.length > 0, 'the force push should have run');
    assert.ok(
      forced.every((e) => e.argv.includes('--force-with-lease') && !e.argv.includes('--force')),
      `expected --force-with-lease only: ${JSON.stringify(forced.map((e) => e.argv))}`,
    );
  });

  test('T1: tag modes reach argv', async function () {
    this.timeout(60_000);
    const before = core.commandLog.entries().at(-1)?.seq ?? 0;
    await reg.applyPushResult(fromDialog(branch, { tags: 'follow' }));
    const pushes = core.commandLog.entriesAfter(before).filter((e) => e.argv[0] === 'push');
    assert.ok(
      pushes.some((e) => e.argv.includes('--follow-tags')),
      `no --follow-tags in ${JSON.stringify(pushes.map((e) => e.argv))}`,
    );
  });

  test('T1: Define Remote checks the name and the URL, then adds the remote', async function () {
    this.timeout(60_000);
    const define = reg.pushHandlers()[PUSH_DIALOG_METHODS.defineRemote]!;
    const ask = async (name: string, url: string): Promise<PushDefineRemoteResultDto> =>
      (await define({ root: repo.root, name, url, fetch: true })) as PushDefineRemoteResultDto;

    assert.deepStrictEqual(await ask('', bareUrl), {
      ok: false,
      field: 'name',
      message: 'Remote name cannot be empty',
    });
    assert.deepStrictEqual(await ask(REMOTE, bareUrl), {
      ok: false,
      field: 'name',
      message: `Remote name '${REMOTE}' is already used`,
    });
    assert.deepStrictEqual(await ask('p13second', ''), {
      ok: false,
      field: 'url',
      message: 'Remote URL cannot be empty',
    });
    const unreachable = await ask('p13second', path.join(tmpDir, 'no-such.git').replace(/\\/g, '/'));
    assert.strictEqual(unreachable.ok, false);
    assert.ok(!git('remote').split('\n').includes('p13second'), 'nothing added for a URL that does not answer');

    try {
      const added = await ask('p13second', bareUrl);
      assert.ok(added.ok, JSON.stringify(added));
      if (added.ok) assert.ok(added.repo.remotes.includes('p13second'));
      assert.ok(git('remote').split('\n').includes('p13second'));
    } finally {
      try {
        git('remote', 'remove', 'p13second');
      } catch {
        /* never added */
      }
      await repo.refresher.refreshNow();
    }
  });

  test('POST-P14ap: Fetch says Fetch successful, naming what the prune removed', async function () {
    this.timeout(60_000);
    const notes = core.debugRegistry.get('notifications') as NotificationsRegistry;
    // A branch on the remote, known locally, then deleted on the remote.
    bare('branch', '-f', 'p13-prune', `refs/heads/${branch}`);
    git('fetch', REMOTE);
    assert.ok(git('branch', '-r').includes(`${REMOTE}/p13-prune`));
    bare('branch', '-D', 'p13-prune');

    notes.clear();
    await vscode.commands.executeCommand('geet.fetch', repo.root);
    assert.ok(!git('branch', '-r').includes(`${REMOTE}/p13-prune`), 'the fetch prunes');
    assert.deepStrictEqual(
      notes.recent().map((n) => n.message),
      [`Fetch successful. Pruned obsolete remote reference: ${REMOTE}/p13-prune`],
    );

    // Nothing to prune: just Fetch successful.
    notes.clear();
    await vscode.commands.executeCommand('geet.fetch', repo.root);
    assert.deepStrictEqual(
      notes.recent().map((n) => n.message),
      ['Fetch successful'],
    );
  });

  test('T1: an unknown repository root is reported, never silently pushed elsewhere', async () => {
    const result = fromDialog(branch);
    const outcomes = await reg.applyPushResult({
      ...result,
      repos: [{ ...result.repos[0]!, root: path.join(os.tmpdir(), 'geet-not-a-repo') }],
    });
    assert.strictEqual(outcomes.length, 1);
    assert.match(outcomes[0]!, /repository not found/);
  });

  // ---- P13-T2 · Update Project ---------------------------------------------

  suite('T2 update project', () => {
    let workDir: string;

    /** Commits in a second clone of the bare repo — the "incoming" changes. */
    const incoming = (rel: string, content: string, subject: string): string => {
      const abs = path.join(workDir, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
      gitWithRetry(workDir, ['add', '--', rel]);
      gitWithRetry(workDir, [
        '-c', 'user.name=Remote', '-c', 'user.email=remote@example.com',
        'commit', '-m', subject,
      ]);
      gitWithRetry(workDir, ['push', 'origin', `HEAD:refs/heads/${branch}`]);
      return gitWithRetry(workDir, ['rev-parse', 'HEAD']).trim();
    };

    const localCommit = (rel: string, content: string, subject: string): string => {
      const abs = path.join(repoRoot, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
      git('add', '--', rel);
      git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', subject);
      return git('rev-parse', 'HEAD').trim();
    };

    /**
     * POST-P14af: the Push Rejected question is a native modal, which no test
     * can click: `GEET_TEST_PUSH_REJECTED_CHOICE` answers it. `cancel` is
     * the safe answer for a test that expects no question at all — asked
     * anyway, the push stays rejected and the test fails instead of hanging.
     */
    const withPushChoice = async <T>(
      choice: 'merge' | 'rebase' | 'cancel',
      fn: () => Promise<T>,
    ): Promise<T> => {
      const saved = process.env['GEET_TEST_PUSH_REJECTED_CHOICE'];
      process.env['GEET_TEST_PUSH_REJECTED_CHOICE'] = choice;
      try {
        return await fn();
      } finally {
        if (saved === undefined) delete process.env['GEET_TEST_PUSH_REJECTED_CHOICE'];
        else process.env['GEET_TEST_PUSH_REJECTED_CHOICE'] = saved;
      }
    };
    /** Brings the second clone level with the remote, which repoC pushes to from POST-P14af on. */
    const catchUpTeammate = (): void => {
      gitWithRetry(workDir, ['fetch', 'origin']);
      gitWithRetry(workDir, ['reset', '-q', '--hard', `origin/${branch}`]);
    };
    /** A teammate's push: a commit on the remote that repoC does not have. */
    const teammate = (rel: string, content: string, subject: string): string => {
      catchUpTeammate();
      return incoming(rel, content, subject);
    };
    const remoteHead = (ref = branch): string => bare('rev-parse', `refs/heads/${ref}`).trim();

    suiteSetup(function () {
      this.timeout(60_000);
      workDir = path.join(tmpDir, 'work');
      execFileSync('git', ['clone', bareUrl, workDir], { cwd: tmpDir, encoding: 'utf8' });
      gitWithRetry(workDir, ['checkout', branch]);
    });

    suiteTeardown(async function () {
      this.timeout(30_000);
      // The strategy setting is workspace-scoped and would leak into later runs.
      await reg.setUpdateStrategy('ask');
    });

    /**
     * POST-P14ab: the question is a native modal, which no test can click.
     * `GEET_TEST_UPDATE_CHOICE` answers it — and `cancel` is the safe
     * answer for a test that expects no question at all: a modal asked for
     * real would hang the run instead of failing it.
     */
    const withUpdateChoice = async <T>(
      choice: 'merge' | 'rebase' | 'reset' | 'cancel',
      fn: () => Promise<T>,
    ): Promise<T> => {
      const saved = process.env['GEET_TEST_UPDATE_CHOICE'];
      process.env['GEET_TEST_UPDATE_CHOICE'] = choice;
      try {
        return await fn();
      } finally {
        if (saved === undefined) delete process.env['GEET_TEST_UPDATE_CHOICE'];
        else process.env['GEET_TEST_UPDATE_CHOICE'] = saved;
      }
    };

    /**
     * POST-P14bx: one repository's own update is titled by it in a workspace of
     * several (`Update repoC`), and `Update Project` in a workspace of one.
     */
    const ownTitle = (r: RepoHandle, withoutFetch = false): string => {
      const what =
        core.repos.length > 1
          ? (repoLabels(core.repos.map((x) => x.root)).get(r.root) ?? path.basename(r.root))
          : 'Project';
      return `Update ${what}${withoutFetch ? ' Without Fetching' : ''}`;
    };

    test('T2: the question names the branch and its upstream, and offers Merge first', async () => {
      await repo.refresher.refreshNow();
      const prompt = await reg.buildUpdatePrompt(repo);
      assert.ok(prompt, 'a tracked branch must get a question');
      assert.strictEqual(prompt.message, ownTitle(repo));
      // What the buttons act on — the thing a bare dialog title never said.
      assert.ok(
        prompt.detail.includes(`${branch} ← ${REMOTE}/${branch}`),
        `detail does not name the branch and upstream:\n${prompt.detail}`,
      );
      // `ask` (the default) with nothing remembered opens on Merge, IntelliJ's default.
      assert.strictEqual(reg.currentUpdateStrategy(), 'ask');
      assert.deepStrictEqual(prompt.choices, ['merge', 'rebase', 'reset']);
      assert.deepStrictEqual(prompt.buttons, ['Merge', 'Rebase', 'Reset to the Remote Branch']);
      // Each button's exact commands, from the same argv the host runs.
      // POST-P14ac: with nothing staged, the rebase sets local changes aside.
      // POST-P14aw: the question comes after the fetch, so the fetch is not on it.
      assert.ok(
        prompt.detail.includes(`Rebase: git rebase --autostash ${REMOTE}/${branch}`),
        prompt.detail,
      );
      assert.ok(!prompt.detail.includes('git fetch'), prompt.detail);
    });

    test('T2: the merge strategy fetches, integrates and reports what came in', async function () {
      this.timeout(90_000);
      const remoteSha = incoming('p13/t2-incoming.txt', 'from the remote\n', 'P13-T2 incoming A');

      const outcome = await reg.applyUpdateResult(repo, {
        action: 'update',
        strategy: 'merge',
      });
      assert.ok(outcome.ok, outcome.message);
      assert.strictEqual(outcome.commitsPulled, 1, outcome.message);
      assert.strictEqual(outcome.filesChanged, 1, outcome.message);
      // The reported range is the upstream boundary, which is what "Show in Log"
      // filters on — and it really resolves.
      assert.strictEqual(outcome.to, remoteSha);
      assert.notStrictEqual(outcome.from, outcome.to);
      // Nothing local had diverged, so the merge fast-forwarded onto it.
      assert.strictEqual(git('rev-parse', 'HEAD').trim(), remoteSha);
      assert.strictEqual(
        fs.readFileSync(path.join(repoRoot, 'p13/t2-incoming.txt'), 'utf8'),
        'from the remote\n',
      );
    });


    test('Update counts the commits an earlier fetch brought down, not just this one', async function () {
      this.timeout(90_000);
      const remoteSha = teammate('p13/t2-prefetched.txt', 'fetched first\n', 'P13-T2 fetched first');
      // The Fetch button, or auto-fetch, got there first: the update's own
      // fetch moves nothing, and it used to say "Already up to date" while the
      // merge took the commit in.
      git('fetch', REMOTE);
      const outcome = await reg.applyUpdateResult(repo, { action: 'update', strategy: 'merge' });
      assert.ok(outcome.ok, outcome.message);
      assert.strictEqual(outcome.commitsPulled, 1, outcome.message);
      assert.strictEqual(outcome.filesChanged, 1, outcome.message);
      assert.doesNotMatch(outcome.message, /Already up to date/);
      assert.strictEqual(git('rev-parse', 'HEAD').trim(), remoteSha);
      // `Show in Log` covers it: the range starts where the branch was.
      assert.notStrictEqual(outcome.from, outcome.to);
    });
    test('POST-P14bm: Without Fetching updates from the last fetch, and leaves the remote unasked', async function () {
      this.timeout(120_000);
      await reg.setUpdateStrategy('ask');
      // Level with the remote first, so what follows is the one commit below.
      const synced = await reg.applyUpdateResult(repo, { action: 'update', strategy: 'merge' });
      assert.ok(synced.ok, synced.message);
      const tracked = git('rev-parse', `${REMOTE}/${branch}`).trim();
      const head = git('rev-parse', 'HEAD').trim();
      const theirs = teammate('p13/t2-without-fetch.txt', 'not fetched\n', 'P14bm teammate, not fetched');

      // Not fetched: as far as the last fetch knows, there is nothing to pull.
      reg.clearLastUpdatePrompt();
      const first = await withUpdateChoice('cancel', () => reg.showUpdateDialog(repo, { fetch: false }));
      assert.ok(first?.ok, first?.message ?? 'no outcome');
      assert.strictEqual(first.commitsPulled, 0, first.message);
      assert.ok(
        first.message.startsWith(`Already up to date with ${REMOTE}/${branch}, as `),
        `it says as of when: ${first.message}`,
      );
      assert.strictEqual(reg.lastUpdatePrompt(), undefined, 'nothing to pull, so nothing to ask');
      assert.strictEqual(git('rev-parse', `${REMOTE}/${branch}`).trim(), tracked, 'nothing was fetched');
      assert.strictEqual(git('rev-parse', 'HEAD').trim(), head);

      // Fetched by hand — the Fetch button, or auto-fetch — it is there to take.
      git('fetch', REMOTE);
      await repo.refresher.refreshNow();
      // The question as it would read: nothing fetched first, said so; when the
      // line's upstream was fetched; and no fetch among the commands.
      const prompt = await reg.buildPromptWithoutFetch([repo]);
      assert.ok(prompt, 'something to pull');
      assert.ok(
        prompt.detail.startsWith(`Nothing is fetched first: ${REMOTE}/${branch} is used as it was last fetched.`),
        prompt.detail,
      );
      assert.match(prompt.detail, / · 1 to pull · fetched (just now|\d+ minutes? ago)/u, prompt.detail);
      assert.doesNotMatch(prompt.detail, /git fetch/u, prompt.detail);
      // POST-P14dh: only behind, nothing of its own, which Merge and Rebase both
      // fast-forward: not asked. `cancel` guards it: asked, nothing would run.
      reg.clearLastUpdatePrompt();
      const second = await withUpdateChoice('cancel', () => reg.showUpdateDialog(repo, { fetch: false }));
      assert.ok(second?.ok, second?.message ?? 'no outcome');
      assert.strictEqual(second.commitsPulled, 1, second.message);
      assert.strictEqual(reg.lastUpdatePrompt(), undefined, 'only behind: nothing to ask');
      gitWithRetry(repoRoot, ['merge-base', '--is-ancestor', theirs, 'HEAD']);
    });

    test('POST-P14dh: only behind, Update is not asked; with a commit of its own, it is', async function () {
      this.timeout(120_000);
      await reg.setUpdateStrategy('ask');
      // Level with the remote, so the commit below is the only one coming in.
      const synced = await reg.applyUpdateResult(repo, { action: 'update', strategy: 'merge' });
      assert.ok(synced.ok, synced.message);
      const remembered = reg.rememberedUpdateStrategy();

      // Only behind: Merge and Rebase would both fast-forward. Nothing asked,
      // the last answer runs, and it is still the last answer afterwards.
      const theirs = incoming('p13/p14dh-behind.txt', 'theirs\n', 'P14dh incoming, only behind');
      reg.clearLastUpdatePrompt();
      const quiet = await withUpdateChoice('cancel', () => reg.showUpdateDialog(repo));
      assert.ok(quiet?.ok, quiet?.message ?? 'no outcome');
      assert.strictEqual(quiet.commitsPulled, 1, quiet.message);
      assert.strictEqual(reg.lastUpdatePrompt(), undefined, 'nothing of its own: nothing to ask');
      assert.strictEqual(git('rev-parse', 'HEAD').trim(), theirs, 'fast-forwarded');
      assert.strictEqual(reg.rememberedUpdateStrategy(), remembered);

      // A commit of its own and one coming in: they differ now, so it is asked,
      // as before. Cancelled, nothing runs; then level again for what follows.
      const mine = localCommit('p13/p14dh-mine.txt', 'mine\n', 'P14dh mine');
      incoming('p13/p14dh-theirs.txt', 'theirs again\n', 'P14dh incoming, with mine');
      try {
        const asked = await withUpdateChoice('cancel', () => reg.showUpdateDialog(repo));
        assert.strictEqual(asked, undefined, 'cancelled');
        const prompt = reg.lastUpdatePrompt();
        assert.ok(prompt, 'a commit of its own: asked');
        assert.deepStrictEqual(prompt.choices.slice().sort(), ['merge', 'rebase', 'reset']);
        assert.ok(prompt.detail.includes(`${branch} ← ${REMOTE}/${branch} · 1 to pull · 1 to push`), prompt.detail);
        assert.strictEqual(git('rev-parse', 'HEAD').trim(), mine);
      } finally {
        git('fetch', REMOTE);
        git('reset', '-q', '--hard', `${REMOTE}/${branch}`);
        await repo.refresher.refreshNow();
      }
    });

    test("POST-P14bm: Without Fetching, an upstream never fetched has nothing to update from", async function () {
      this.timeout(60_000);
      const NEVER = 'p14bm-never-fetched';
      const key = `branch.${branch}.merge`;
      const saved = git('config', key).trim();
      git('config', key, `refs/heads/${NEVER}`);
      try {
        await repo.refresher.refreshNow();
        await waitFor(() => repo.model.snapshot.upstream === `${REMOTE}/${NEVER}`, 15_000);
        const head = git('rev-parse', 'HEAD').trim();
        reg.clearLastUpdatePrompt();
        const outcome = await withUpdateChoice('cancel', () => reg.showUpdateDialog(repo, { fetch: false }));
        assert.ok(outcome, 'an outcome, though nothing ran');
        assert.strictEqual(outcome.ok, false);
        assert.strictEqual(outcome.message, `Nothing to update from: ${REMOTE}/${NEVER} hasn't been fetched yet.`);
        assert.strictEqual(reg.lastUpdatePrompt(), undefined, 'nothing to ask about');
        assert.strictEqual(git('rev-parse', 'HEAD').trim(), head);
        // And the project's question lists it as skipped, saying why.
        const prompt = await reg.buildPromptWithoutFetch([repo]);
        assert.strictEqual(prompt, undefined, 'nothing left to update: no question');
      } finally {
        git('config', key, saved);
        await repo.refresher.refreshNow();
        await waitFor(() => repo.model.snapshot.upstream === `${REMOTE}/${branch}`, 15_000);
      }
    });

    test('T2: the rebase strategy replays local commits on top of the incoming ones', async function () {
      this.timeout(90_000);
      const mine = localCommit('p13/t2-mine.txt', 'mine\n', 'P13-T2 local work');
      const remoteSha = incoming('p13/t2-incoming2.txt', 'more remote\n', 'P13-T2 incoming B');

      const outcome = await reg.applyUpdateResult(repo, {
        action: 'update',
        strategy: 'rebase',
      });
      assert.ok(outcome.ok, outcome.message);
      assert.strictEqual(outcome.commitsPulled, 1, outcome.message);

      // My commit was replayed: same subject, new sha, parented on the remote's.
      const head = git('rev-parse', 'HEAD').trim();
      assert.notStrictEqual(head, mine, 'a rebase must rewrite the local commit');
      assert.strictEqual(git('log', '-1', '--format=%s').trim(), 'P13-T2 local work');
      assert.strictEqual(git('rev-parse', 'HEAD^').trim(), remoteSha);
      // No merge commit, and a clean tree afterwards.
      assert.strictEqual(git('status', '--porcelain').trim(), '');
    });

    test('POST-P14ab: the answer runs, and is the first button next time', async function () {
      this.timeout(90_000);
      incoming('p13/t2-answer.txt', 'answered\n', 'P13-T2 incoming by answer');
      reg.clearLastUpdatePrompt();

      const outcome = await withUpdateChoice('rebase', () => reg.showUpdateDialog(repo));
      assert.ok(outcome?.ok, outcome?.message ?? 'no outcome');
      assert.strictEqual(outcome.commitsPulled, 1, outcome.message);
      // It really asked, and asked with Merge first — nothing was remembered yet.
      assert.deepStrictEqual(reg.lastUpdatePrompt()?.choices, ['merge', 'rebase', 'reset']);

      // The answer is kept even though the question is still asked: IntelliJ
      // saves the radio on every OK, independently of `Don't show again`.
      assert.strictEqual(reg.currentUpdateStrategy(), 'ask');
      assert.strictEqual(reg.rememberedUpdateStrategy(), 'rebase');
      const next = await reg.buildUpdatePrompt(repo);
      assert.deepStrictEqual(next?.choices, ['rebase', 'merge', 'reset']);
      assert.strictEqual(next?.buttons[0], 'Rebase', 'Enter must repeat the last answer');

      // Put Merge back the way a user would — by answering — so later suites
      // start from IntelliJ's default. POST-P14aw: with nothing to pull there is
      // no question to answer, so something has to be coming in.
      incoming('p13/t2-answer-back.txt', 'answered back\n', 'P13-T2 incoming, to answer Merge');
      const restore = await withUpdateChoice('merge', () => reg.showUpdateDialog(repo));
      assert.ok(restore?.ok, restore?.message ?? 'no outcome');
      assert.strictEqual(reg.rememberedUpdateStrategy(), 'merge');
    });

    test('POST-P14aw: with nothing to pull, nothing is asked and nothing runs', async function () {
      this.timeout(60_000);
      // Level with the remote: whatever an earlier test left incoming is taken in first.
      git('fetch', REMOTE);
      git('merge', '--ff-only', `${REMOTE}/${branch}`);
      await repo.refresher.refreshNow();
      const head = git('rev-parse', 'HEAD').trim();
      reg.clearLastUpdatePrompt();

      // `cancel` guards the regression: asked anyway, it would come back undefined.
      const outcome = await withUpdateChoice('cancel', () => reg.showUpdateDialog(repo));
      assert.ok(outcome?.ok, outcome?.message ?? 'no outcome');
      assert.strictEqual(outcome.commitsPulled, 0);
      assert.match(outcome.message, /Already up to date/u);
      assert.strictEqual(reg.lastUpdatePrompt(), undefined, 'nothing to pull, so nothing to ask');
      assert.strictEqual(git('rev-parse', 'HEAD').trim(), head);
    });

    test('POST-P14aw: the question counts what the fetch found, not what the last one did', async function () {
      this.timeout(60_000);
      // The remote moves on and nothing here has fetched it: the snapshot says
      // up to date. The question used to say so too, then pull the commits anyway.
      incoming('p13/t2-counted-1.txt', 'one\n', 'P13-T2 counted 1');
      incoming('p13/t2-counted-2.txt', 'two\n', 'P13-T2 counted 2');
      reg.clearLastUpdatePrompt();
      const outcome = await withUpdateChoice('cancel', () => reg.showUpdateDialog(repo));
      assert.strictEqual(outcome, undefined, 'cancelled');
      const prompt = reg.lastUpdatePrompt();
      assert.ok(prompt, 'two commits to pull: it must ask');
      assert.ok(prompt.detail.includes(`${branch} ← ${REMOTE}/${branch} · 2 to pull`), prompt.detail);
      // Taken in, so the tests after this one count only their own commits.
      git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'merge', '--no-edit', `${REMOTE}/${branch}`);
      await repo.refresher.refreshNow();
    });

    test('POST-P14ab: Cancel runs nothing and remembers nothing', async function () {
      this.timeout(60_000);
      incoming('p13/t2-cancelled.txt', 'never pulled\n', 'P13-T2 incoming, cancelled');
      const head = git('rev-parse', 'HEAD').trim();
      const upstreamBefore = git('rev-parse', `refs/remotes/${REMOTE}/${branch}`).trim();

      const outcome = await withUpdateChoice('cancel', () => reg.showUpdateDialog(repo));
      assert.strictEqual(outcome, undefined);
      assert.strictEqual(git('rev-parse', 'HEAD').trim(), head);
      // POST-P14aw: the fetch has run — the question comes after it, so it can
      // say what is coming in — but nothing was merged.
      assert.notStrictEqual(
        git('rev-parse', `refs/remotes/${REMOTE}/${branch}`).trim(),
        upstreamBefore,
      );
      assert.strictEqual(reg.rememberedUpdateStrategy(), 'merge');
    });

    test("T2: Don't Ask Again runs Ctrl+T directly, and the gear restores the question", async function () {
      this.timeout(90_000);
      incoming('p13/t2-incoming3.txt', 'third\n', 'P13-T2 incoming C');
      await reg.setUpdateStrategy('rebase');
      assert.strictEqual(reg.currentUpdateStrategy(), 'rebase');

      reg.clearLastUpdatePrompt();
      // With a remembered strategy this must NOT ask. `cancel` guards the
      // regression: asked anyway, the update is cancelled and fails below
      // rather than hanging on a modal nobody can answer.
      const outcome = await withUpdateChoice('cancel', () => reg.showUpdateDialog(repo));
      assert.ok(outcome?.ok, outcome?.message ?? 'no outcome');
      // Two commits: this test's, and the one the Cancel test left incoming.
      assert.strictEqual(outcome.commitsPulled, 2, outcome.message);
      assert.strictEqual(reg.lastUpdatePrompt(), undefined, 'the setting must bypass the question');

      // The gear puts it back.
      await reg.setUpdateStrategy('ask');
      assert.strictEqual(reg.currentUpdateStrategy(), 'ask');
    });

    test('T2: Reset to the Remote Branch snapshots first and is recoverable via P9', async function () {
      this.timeout(90_000);
      const p9 = core.debugRegistry.get('phase09') as {
        getStore(repoRoot: string): { list(): Array<{ label: string; files: Array<{ relPath: string }> }> } | undefined;
      };
      const store = p9.getStore(repo.root);
      assert.ok(store, 'phase09 store missing');

      localCommit('p13/t2-doomed.txt', 'this commit dies\n', 'P13-T2 doomed local commit');
      // POST-P14aw: the question is only asked with something to pull.
      incoming('p13/t2-reset-incoming.txt', 'from the remote\n', 'P13-T2 incoming, before the reset');
      // An uncommitted edit is what a hard reset would otherwise destroy without
      // trace — this is exactly what the P9 snapshot has to capture.
      const dirtyRel = 'p13/t2-dirty.txt';
      fs.writeFileSync(path.join(repoRoot, dirtyRel), 'unsaved work\n');
      git('add', '--', dirtyRel);
      await waitForStatus((entries) => entries.some((e) => e.path === dirtyRel));

      // Declined: the branch and the working tree are left exactly as they are.
      // Driven through the question's own `Reset to the Remote Branch` button,
      // which must land on the confirmation, not on the reset itself.
      const headBefore = git('rev-parse', 'HEAD').trim();
      const declined = await withUpdateChoice('reset', () =>
        withAutoConfirm('0', () => reg.showUpdateDialog(repo)),
      );
      assert.ok(declined, 'the reset button produced no outcome');
      assert.strictEqual(declined.ok, false);
      assert.match(declined.message, /cancelled/i);
      // A destructive answer is never kept as "what you chose last time".
      assert.strictEqual(reg.rememberedUpdateStrategy(), 'merge');
      assert.strictEqual(git('rev-parse', 'HEAD').trim(), headBefore);
      assert.strictEqual(
        fs.readFileSync(path.join(repoRoot, dirtyRel), 'utf8'),
        'unsaved work\n',
        'a declined reset must not touch the worktree',
      );

      const before = store.list().length;
      const outcome = await withAutoConfirm('1', () =>
        reg.applyUpdateResult(repo, {
          action: 'reset',
          strategy: 'merge',
        }),
      );
      assert.ok(outcome.ok, outcome.message);

      // HEAD is the upstream exactly, and the doomed commit is gone.
      const upstreamSha = git('rev-parse', `refs/remotes/${REMOTE}/${branch}`).trim();
      assert.strictEqual(git('rev-parse', 'HEAD').trim(), upstreamSha);
      assert.doesNotMatch(git('log', '--format=%s', '-20'), /doomed local commit/);

      const snaps = store.list();
      assert.ok(snaps.length > before, 'reset must add a Local History snapshot');
      const taken = snaps.filter((s) => s.label === 'Before: reset');
      assert.ok(taken.length > 0, `no "Before: reset" snapshot in ${JSON.stringify(snaps.map((s) => s.label))}`);
      assert.ok(
        taken.some((s) => s.files.some((f) => f.relPath.replace(/\\/g, '/') === dirtyRel)),
        'the discarded uncommitted edit must be recoverable',
      );
    });

    test('T2: a branch with no upstream reports instead of running anything', async function () {
      this.timeout(60_000);
      // Built deliberately rather than borrowed from another fixture repo:
      // earlier suites leave remotes and upstreams behind on the shared repos,
      // so "some other repo has no upstream" is not a fact this can rely on.
      git('branch', '--unset-upstream');
      await repo.refresher.refreshNow();
      await waitFor(() => repo.model.snapshot.upstream === undefined, 15_000);
      try {
        const outcome = await reg.applyUpdateResult(repo, {
          action: 'update',
          strategy: 'merge',
        });
        assert.strictEqual(outcome.ok, false);
        assert.match(outcome.message, /no upstream/);
        assert.strictEqual(outcome.commitsPulled, 0);
      } finally {
        git('branch', `--set-upstream-to=${REMOTE}/${branch}`);
        await repo.refresher.refreshNow();
      }
    });

    // ---- POST-P14ac · local changes are set aside, never refused over ----------

    /** A tracked file both sides already have — the earlier merge test pulled it. */
    const SHARED = 'p13/t2-incoming.txt';
    const abs = (rel: string): string => path.join(repoRoot, rel);
    const read = (rel: string): string => fs.readFileSync(abs(rel), 'utf8');
    const stashes = (): string => git('stash', 'list').trim();
    const lifecycle = (): { get(root: string): { source: string } | undefined } =>
      (core.debugRegistry.get('phase06') as {
        lifecycle: { get(root: string): { source: string } | undefined };
      }).lifecycle;

    /**
     * A conflict session holds the repository's mutation lane until it ends,
     * so a test that makes one must end it — or every later suite on repoC
     * queues behind it forever.
     *
     * Polled until the model has been back to normal for several reads in a
     * row, not until the first one: `refreshNow()` coalesces into a refresh
     * already in flight and can resolve before any read that post-dates the
     * call, so a refresh that began while the rebase was still stopped can
     * land *after* the cleanup and repaint the detached, conflicted state.
     * Measured: T3, the next suite, then read `currentBranch === 'HEAD'`.
     */
    const endConflicts = async (): Promise<void> => {
      const deadline = Date.now() + 20_000;
      let settledReads = 0;
      while (settledReads < 3) {
        await repo.refresher.refreshNow();
        const snap = repo.model.snapshot;
        const settled =
          snap.headRef === branch &&
          snap.inProgressOp === undefined &&
          !snap.statusEntries.some((e) => e.kind === 'unmerged') &&
          lifecycle().get(repo.root) === undefined;
        settledReads = settled ? settledReads + 1 : 0;
        if (settledReads < 3 && Date.now() > deadline) {
          throw new Error(`repoC never settled: head=${String(snap.headRef)}`);
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    };

    suiteSetup(async function () {
      this.timeout(30_000);
      await repo.refresher.refreshNow();
      await waitFor(() => repo.model.snapshot.upstream !== undefined, 15_000);
    });

    test('POST-P14ac: a rebase over uncommitted edits sets them aside and puts them back', async function () {
      this.timeout(90_000);
      const mine = 'from the remote\nmy uncommitted edit\n';
      fs.writeFileSync(abs(SHARED), mine);
      incoming('p13/t2-aside-a.txt', 'a\n', 'P13-T2 incoming, aside A');
      try {
        // The defect: a bare `git rebase` refuses on any uncommitted change —
        // "cannot rebase: You have unstaged changes" — before doing anything.
        const outcome = await reg.applyUpdateResult(repo, { action: 'update', strategy: 'rebase' });
        assert.ok(outcome.ok, outcome.message);
        assert.strictEqual(outcome.commitsPulled, 1, outcome.message);
        assert.strictEqual(read(SHARED), mine, 'the edit must come back exactly');
        assert.strictEqual(stashes(), '', 'a clean restore leaves nothing in the stash');
        assert.strictEqual(outcome.restoreConflicts, undefined);
      } finally {
        git('checkout', '--', SHARED);
      }
    });

    test('POST-P14ac: a file added to VCS survives an update, still added', async function () {
      this.timeout(90_000);
      const added = 'p13/t2-added.txt';
      fs.writeFileSync(abs(added), 'brand new\n');
      git('add', '-N', '--', added);
      // A tracked edit too, so the autostash has something to carry: with only
      // the intent-to-add entry, the defect never reaches `git stash`.
      const mine = 'from the remote\nalongside a new file\n';
      fs.writeFileSync(abs(SHARED), mine);
      incoming('p13/t2-aside-b.txt', 'b\n', 'P13-T2 incoming, aside B');
      try {
        // The defect this guards: `git stash` cannot save an intent-to-add
        // entry ("Cannot autostash"), which would have made --autostash break
        // an update that a plain merge handles.
        const outcome = await reg.applyUpdateResult(repo, { action: 'update', strategy: 'merge' });
        assert.ok(outcome.ok, outcome.message);
        assert.strictEqual(outcome.commitsPulled, 1, outcome.message);
        // Intent-to-add again — `1 .A` — exactly what Add to VCS made it.
        assert.match(git('status', '--porcelain=v2', '--', added), /^1 \.A /mu);
        assert.strictEqual(read(added), 'brand new\n');
        assert.strictEqual(read(SHARED), mine);
        assert.strictEqual(stashes(), '');
      } finally {
        git('rm', '--cached', '-q', '--', added);
        fs.rmSync(abs(added), { force: true });
        git('checkout', '--', SHARED);
      }
    });

    test('POST-P14ac: staged content is never unstaged by an update', async function () {
      this.timeout(90_000);
      // `--autostash` restores content but not the index — measured, `MM`
      // comes back as ` M`. Staged work must therefore never ride it.
      fs.writeFileSync(abs(SHARED), 'from the remote\nstaged on purpose\n');
      git('add', '--', SHARED);
      incoming('p13/t2-aside-c.txt', 'c\n', 'P13-T2 incoming, aside C');
      try {
        const outcome = await reg.applyUpdateResult(repo, { action: 'update', strategy: 'merge' });
        assert.ok(outcome.ok, outcome.message);
        assert.strictEqual(outcome.commitsPulled, 1, outcome.message);
        assert.deepStrictEqual(
          git('diff', '--cached', '--name-only').trim().split(/\r?\n/u),
          [SHARED],
          'the staged change must still be staged',
        );
      } finally {
        git('reset', '-q', '--', SHARED);
        git('checkout', '--', SHARED);
      }
    });

    test('POST-P14ac: a conflicting restore is reported, and filed as a stash pop', async function () {
      this.timeout(90_000);
      fs.writeFileSync(abs(SHARED), 'from the remote\nMINE\n');
      incoming(SHARED, 'from the remote\nTHEIRS\n', 'P13-T2 incoming, conflicts with my edit');
      try {
        const outcome = await reg.applyUpdateResult(repo, { action: 'update', strategy: 'merge' });
        // The update itself landed; only putting my edit back collided. git
        // exits 0 here, so a result that trusted the exit code said "Merged".
        assert.ok(outcome.ok, outcome.message);
        assert.strictEqual(outcome.restoreConflicts, 1, outcome.message);
        assert.match(outcome.message, /conflict/iu);
        assert.match(stashes(), /autostash/u, 'git keeps a copy of the changes in the stash');
        // No merge or rebase is in progress, so only the hint names it.
        await waitFor(() => lifecycle().get(repo.root) !== undefined, 20_000);
        assert.strictEqual(lifecycle().get(repo.root)?.source, 'stash-pop');
      } finally {
        git('reset', '-q', '--hard');
        git('stash', 'drop');
        await endConflicts();
      }
    });

    test('POST-P14ac: a rebase stopped on a conflict leaves added files untracked, and says so', async function () {
      this.timeout(90_000);
      const upstreamRef = `refs/remotes/${REMOTE}/${branch}`;
      localCommit(SHARED, 'from the remote\nTHEIRS\nLOCAL COMMIT\n', 'P13-T2 local, will conflict');
      git('fetch', REMOTE);
      incoming(SHARED, 'from the remote\nTHEIRS\nREMOTE COMMIT\n', 'P13-T2 remote, will conflict');
      const added = 'p13/t2-added-e.txt';
      fs.writeFileSync(abs(added), 'mid-rebase\n');
      git('add', '-N', '--', added);
      try {
        const outcome = await reg.applyUpdateResult(repo, { action: 'update', strategy: 'rebase' });
        assert.strictEqual(outcome.ok, false, 'the rebase stops on its own conflict');
        // Not put back mid-rebase: the autostash still has to be re-applied
        // when it finishes, and git stash cannot stand intent-to-add entries.
        assert.match(outcome.message, /unversioned until the rebase is finished/u);
        assert.match(git('status', '--porcelain', '--', added), /^\?\? /mu);
        assert.strictEqual(read(added), 'mid-rebase\n', 'the file itself is untouched');
      } finally {
        git('rebase', '--abort');
        git('reset', '-q', '--hard', upstreamRef);
        fs.rmSync(abs(added), { force: true });
        await endConflicts();
      }
    });

    // ---- POST-P14ae · Update Project updates the project ----------------------------

    suite('POST-P14ae update project across repositories', () => {
      let repoD: RepoHandle;
      let repoE: RepoHandle;
      const D_REMOTE = 'p13dremote';
      const cli = (cwd: string, ...args: string[]): string => gitWithRetry(cwd, args);
      const label = (r: RepoHandle): string =>
        repoLabels(core.repos.map((x) => x.root)).get(r.root) ?? path.basename(r.root);
      const withChoice = async <T>(choice: string, fn: () => Promise<T>): Promise<T> => {
        const saved = process.env['GEET_TEST_UPDATE_CHOICE'];
        process.env['GEET_TEST_UPDATE_CHOICE'] = choice;
        try {
          return await fn();
        } finally {
          if (saved === undefined) delete process.env['GEET_TEST_UPDATE_CHOICE'];
          else process.env['GEET_TEST_UPDATE_CHOICE'] = saved;
        }
      };
      /** Refreshes until `cond` holds — `refreshNow()` alone can resolve early. */
      const settle = async (r: RepoHandle, cond: () => boolean): Promise<void> => {
        await r.refresher.refreshNow();
        await waitFor(cond, 20_000);
      };

      /**
       * repoD gets a remote of its own with one commit it does not have, for the
       * length of `body`; repoE is made sure to track nothing, so it is the
       * repository the update has to skip. Both are put back exactly: other
       * suites own them.
       */
      let projects = 0;
      /** Runs every restore step, so one failure cannot strand the others. */
      const bestEffort = (step: () => void): void => {
        try {
          step();
        } catch {
          /* the rest of the cleanup still has to run */
        }
      };
      const withProject = async (
        body: (dAhead: string, dBase: string) => Promise<void>,
      ): Promise<void> => {
        const dRoot = repoD.root;
        const dBranch = cli(dRoot, 'rev-parse', '--abbrev-ref', 'HEAD').trim();
        const dBase = cli(dRoot, 'rev-parse', 'HEAD').trim();
        // A fresh remote per call: the last one's branch is ahead of this
        // one's base, so reusing it would make the push a non-fast-forward.
        // Both directories stay under tmpDir, which the suite teardown deletes
        // — pack files are read-only on Windows, and a delete here fails EPERM.
        projects++;
        const bare = path.join(tmpDir, `remote-d-${projects}.git`).replace(/\\/g, '/');
        execFileSync('git', ['init', '--bare', bare], { cwd: tmpDir, encoding: 'utf8' });
        cli(dRoot, 'remote', 'add', D_REMOTE, bare);
        cli(dRoot, 'push', D_REMOTE, `HEAD:refs/heads/${dBranch}`);
        const work = path.join(tmpDir, `work-d-${projects}`);
        execFileSync('git', ['clone', '-b', dBranch, bare, work], { cwd: tmpDir, encoding: 'utf8' });
        fs.writeFileSync(path.join(work, 'p13-project.txt'), 'from the remote\n');
        cli(work, 'add', '--', 'p13-project.txt');
        cli(work, '-c', 'user.name=Remote', '-c', 'user.email=remote@example.com', 'commit', '-m', 'P13 project: incoming for repoD');
        cli(work, 'push', 'origin', `HEAD:refs/heads/${dBranch}`);
        const dAhead = cli(work, 'rev-parse', 'HEAD').trim();
        cli(dRoot, 'fetch', D_REMOTE);
        cli(dRoot, 'branch', `--set-upstream-to=${D_REMOTE}/${dBranch}`, dBranch);

        const eBranch = repoE.model.snapshot.headRef;
        const eUpstream = repoE.model.snapshot.upstream;
        if (eUpstream !== undefined && eBranch !== undefined) {
          cli(repoE.root, 'branch', '--unset-upstream', eBranch);
        }
        await settle(repoD, () => repoD.model.snapshot.upstream === `${D_REMOTE}/${dBranch}`);
        await settle(repoE, () => repoE.model.snapshot.upstream === undefined);
        try {
          await body(dAhead, dBase);
        } finally {
          bestEffort(() => cli(dRoot, 'reset', '-q', '--hard', dBase));
          bestEffort(() => cli(dRoot, 'branch', '--unset-upstream', dBranch));
          bestEffort(() => cli(dRoot, 'remote', 'remove', D_REMOTE));
          if (eUpstream !== undefined && eBranch !== undefined) {
            bestEffort(() => cli(repoE.root, 'branch', `--set-upstream-to=${eUpstream}`, eBranch));
          }
          await settle(repoD, () => repoD.model.snapshot.upstream === undefined);
        }
      };

      suiteSetup(async function () {
        this.timeout(30_000);
        repoD = core.repoForPath(workspaceRepoD())!;
        repoE = core.repoForPath(workspaceRepoE())!;
        assert.ok(repoD && repoE, 'repoD/repoE missing');
        await settle(repo, () => repo.model.snapshot.upstream !== undefined);
      });

      test('POST-P14ae: Update Project with nothing named asks once, for the whole project', async function () {
        this.timeout(60_000);
        // POST-P14aw: something to pull, or there would be no question to read.
        // POST-P14dh: and a commit of its own, where Merge and Rebase differ.
        incoming('p13/project-asked.txt', 'asked\n', 'P13 project: incoming, to be asked about');
        localCommit('p13/project-asked-mine.txt', 'mine\n', 'P13 project: mine, to be asked about');
        await settle(repo, () => (repo.model.snapshot.ahead ?? 0) > 0);
        reg.clearLastUpdatePrompt();
        const headsBefore = core.repos.map((r) => cli(r.root, 'rev-parse', 'HEAD').trim());
        try {
          // Cancelled, so nothing runs anywhere: this reads the question only.
          await withChoice('cancel', async () => {
            await vscode.commands.executeCommand('geet.update.dialog');
          });
          const prompt = reg.lastUpdatePrompt();
          assert.ok(prompt, 'the project must be asked about, once');
          assert.strictEqual(prompt.message, 'Update Project');
          // POST-P14dh: listed, the one repository Merge and Rebase would treat
          // differently; every other one is a count or a name on the last line.
          // Before POST-P14ae the command picked the active editor's repository.
          assert.ok(
            prompt.detail.includes(`${label(repo)}: ${branch} · 1 to pull · 1 to push`),
            `repoC is not listed:\n${prompt.detail}`,
          );
          for (const r of core.repos.filter((x) => x !== repo)) {
            assert.ok(!prompt.detail.includes(`${label(r)}: `), `${label(r)} has a line of its own:\n${prompt.detail}`);
          }
          assert.deepStrictEqual(
            core.repos.map((r) => cli(r.root, 'rev-parse', 'HEAD').trim()),
            headsBefore,
            'a cancelled question updates nothing',
          );
        } finally {
          // Level again: the commit of its own dropped, the incoming one taken.
          git('fetch', REMOTE);
          git('reset', '-q', '--hard', `${REMOTE}/${branch}`);
          await repo.refresher.refreshNow();
        }
      });

      test('POST-P14dh: every one only behind: nothing is asked, and one run updates them all', async function () {
        this.timeout(120_000);
        const cAhead = incoming('p13/project-quiet.txt', 'quiet\n', 'P14dh project: incoming for repoC');
        await withProject(async (dAhead) => {
          reg.clearLastUpdatePrompt();
          notes().clear();
          // `cancel` is the hang guard: asked after all, nothing would be updated.
          const result = await withChoice('cancel', () => reg.showProjectUpdate([repo, repoD, repoE]));
          assert.ok(result, 'no result');
          assert.strictEqual(reg.lastUpdatePrompt(), undefined, 'Merge and Rebase would do the same: not asked');
          assert.deepStrictEqual(
            result.results.map((r) => [r.repo.root, r.outcome.ok, r.outcome.commitsPulled]),
            [
              [repo.root, true, 1],
              [repoD.root, true, 1],
            ],
          );
          assert.deepStrictEqual(result.skipped.map((s) => s.repo.root), [repoE.root]);
          assert.strictEqual(git('rev-parse', 'HEAD').trim(), cAhead);
          assert.strictEqual(cli(repoD.root, 'rev-parse', 'HEAD').trim(), dAhead);
          // The one summary says what came in, and offers no Don't Ask Again: nobody was asked.
          const said = notes().recent();
          assert.strictEqual(said.length, 1, JSON.stringify(said.map((n) => n.message)));
          assert.ok(said[0]!.message.includes(`Updated ${label(repo)} and ${label(repoD)}: 2 commits`), said[0]!.message);
          assert.ok(said[0]!.message.includes(`Skipped ${label(repoE)} (no upstream branch).`), said[0]!.message);
          assert.ok(!said[0]!.actions.includes("Don't Ask Again"), JSON.stringify(said[0]!.actions));
        });
      });

      test('POST-P14ae: one answer updates every repository, and skips the one it cannot', async function () {
        this.timeout(120_000);
        // POST-P14dh: repoC has a commit of its own too, or nothing would be asked.
        const cAhead = incoming('p13/project-c.txt', 'c\n', 'P13 project: incoming for repoC');
        const cMine = localCommit('p13/project-c-mine.txt', 'mine\n', 'P13 project: mine in repoC');
        await settle(repo, () => (repo.model.snapshot.ahead ?? 0) > 0);
        try {
          await withProject(async (dAhead) => {
            reg.clearLastUpdatePrompt();
            const result = await withChoice('merge', () => reg.showProjectUpdate([repo, repoD, repoE]));
            assert.ok(result, 'no result');

            const prompt = reg.lastUpdatePrompt();
            assert.ok(prompt, 'one question for the lot');
            // No Reset across several repositories.
            assert.deepStrictEqual(prompt.choices, ['merge', 'rebase']);
            // POST-P14aw: asked after the fetch, so the commits are counted.
            // POST-P14dh: repoC listed; repoD, only behind, and repoE, skipped
            // and why, on the closing line.
            assert.ok(prompt.detail.includes(`${label(repo)}: ${branch} · 1 to pull · 1 to push`), prompt.detail);
            assert.ok(
              prompt.detail.includes(`1 more fast-forwards · skipped ${label(repoE)} (no upstream branch)`),
              prompt.detail,
            );
            assert.ok(!prompt.detail.includes(`${label(repoD)}: `), prompt.detail);

            assert.strictEqual(result.notAttempted, undefined);
            assert.deepStrictEqual(
              result.results.map((r) => [r.repo.root, r.outcome.ok]),
              [
                [repo.root, true],
                [repoD.root, true],
              ],
            );
            assert.deepStrictEqual(result.skipped.map((s) => s.repo.root), [repoE.root]);
            // Merged: both the commit of its own and the one that came in.
            gitWithRetry(repoRoot, ['merge-base', '--is-ancestor', cAhead, 'HEAD']);
            gitWithRetry(repoRoot, ['merge-base', '--is-ancestor', cMine, 'HEAD']);
            assert.strictEqual(cli(repoD.root, 'rev-parse', 'HEAD').trim(), dAhead);
          });
        } finally {
          git('fetch', REMOTE);
          git('reset', '-q', '--hard', `${REMOTE}/${branch}`);
          await repo.refresher.refreshNow();
        }
      });

      test('POST-P14bx: repositories named are updated alone, under their names', async function () {
        this.timeout(120_000);
        // Asked, so Cancel can stop it: these read the question only.
        await reg.setUpdateStrategy('ask');
        await withProject(async () => {
          // POST-P14dh: a commit of its own beside the one to pull, or nothing would be asked.
          fs.writeFileSync(path.join(repoD.root, 'p13-project-mine.txt'), 'mine\n');
          cli(repoD.root, 'add', '--', 'p13-project-mine.txt');
          cli(repoD.root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', 'P13 project: mine in repoD');
          await settle(repoD, () => (repoD.model.snapshot.ahead ?? 0) > 0);
          const headsBefore = core.repos.map((r) => cli(r.root, 'rev-parse', 'HEAD').trim());

          // Some of the project, as the Repositories panel's ⋯ hands it: a list.
          reg.clearLastUpdatePrompt();
          await withChoice('cancel', async () => {
            await vscode.commands.executeCommand('geet.update.dialog', [repoD.root, repoE.root]);
          });
          let prompt = reg.lastUpdatePrompt();
          assert.ok(prompt, 'repoD has a commit to pull and one of its own: asked');
          assert.strictEqual(prompt.message, 'Update 2 Repositories');
          assert.match(prompt.detail, new RegExp(`${label(repoD)}: .* · 1 to pull · 1 to push`, 'u'), prompt.detail);
          // repoE is skipped before anything is fetched, so repoD is the one to
          // update, and the question is one repository's (POST-P14dh): its lines.
          assert.ok(prompt.detail.includes(`${label(repoE)}: skipped — no upstream branch`), prompt.detail);
          assert.ok(!prompt.detail.includes(`${label(repo)}:`), `only those two are on it:\n${prompt.detail}`);

          // One repository's own update, as its menu and its row's button run it.
          reg.clearLastUpdatePrompt();
          await withChoice('cancel', async () => {
            await vscode.commands.executeCommand('geet.update.repository', repoD.root);
          });
          prompt = reg.lastUpdatePrompt();
          assert.ok(prompt, 'asked');
          assert.strictEqual(prompt.message, `Update ${label(repoD)}`);

          // A list naming no repository still open updates nothing, not the project.
          reg.clearLastUpdatePrompt();
          await withChoice('merge', async () => {
            await vscode.commands.executeCommand('geet.update.dialog', [path.join(tmpDir, 'no-such-repo')]);
          });
          assert.strictEqual(reg.lastUpdatePrompt(), undefined, 'nothing asked');
          assert.deepStrictEqual(
            core.repos.map((r) => cli(r.root, 'rev-parse', 'HEAD').trim()),
            headsBefore,
            'cancelled or naming nothing open, nothing is updated',
          );
        });
      });

      const notes = (): NotificationsRegistry => core.debugRegistry.get('notifications') as NotificationsRegistry;

      test('POST-P14aw: a repository that cannot be fetched does not stop the others', async function () {
        this.timeout(120_000);
        await withProject(async (dAhead) => {
          // repoC comes first and cannot fetch. repoD, behind by one, used to be
          // left where it was; now it is updated, and the summary says both.
          const url = git('remote', 'get-url', REMOTE).trim();
          git('remote', 'set-url', REMOTE, path.join(tmpDir, 'no-such-remote.git'));
          try {
            notes().clear();
            const result = await withChoice('merge', () => reg.showProjectUpdate([repo, repoD]));
            assert.ok(result, 'no result');
            assert.deepStrictEqual(
              result.results.map((r) => [r.repo.root, r.outcome.ok]),
              [
                [repo.root, false],
                [repoD.root, true],
              ],
            );
            const failed = result.results[0]!.outcome;
            assert.strictEqual(failed.fetchFailed?.remote, REMOTE);
            assert.doesNotMatch(failed.message, /exited with code/u, failed.message);
            assert.strictEqual(cli(repoD.root, 'rev-parse', 'HEAD').trim(), dAhead);

            const said = notes().recent().map((n) => n.message);
            assert.strictEqual(said.length, 1, `one summary, not one toast per repository: ${JSON.stringify(said)}`);
            assert.ok(said[0]!.startsWith(`Couldn't fetch ${label(repo)} from ${REMOTE}: `), said[0]);
            assert.ok(said[0]!.includes(`Updated ${label(repoD)}: 1 commit`), said[0]);
            // POST-P14bm: repoC fetched its upstream before, so it can be updated from that.
            const actions = notes().recent()[0]!.actions;
            assert.ok(actions.includes('Update Without Fetching'), JSON.stringify(actions));
            assert.deepStrictEqual(reg.unreachableWithUpstream(result).map((r) => r.root), [repo.root]);
          } finally {
            git('remote', 'set-url', REMOTE, url);
          }
        });
      });

      test('POST-P14aw: a conflict in one repository does not stop the next, and is named in the summary', async function () {
        this.timeout(180_000);
        const CLASH = 'p13/project-clash.txt';
        await withProject(async (dAhead) => {
          // repoC: the same new file, here and on the remote, with different content.
          incoming(CLASH, 'theirs\n', 'P13 project: theirs, conflicting');
          localCommit(CLASH, 'mine\n', 'P13 project: mine, conflicting');
          await repo.refresher.refreshNow();
          try {
            notes().clear();
            const result = await withChoice('merge', () => reg.showProjectUpdate([repo, repoD]));
            assert.ok(result, 'no result');
            const conflicted = result.results.find((r) => r.repo === repo)?.outcome;
            assert.strictEqual(conflicted?.conflicts, true, conflicted?.message);
            assert.deepStrictEqual(conflicted.conflictFiles, [CLASH]);
            assert.strictEqual(conflicted.message, `The merge stopped on conflicts in ${CLASH}.`);
            // repoD comes after the conflict, and is updated all the same.
            assert.strictEqual(cli(repoD.root, 'rev-parse', 'HEAD').trim(), dAhead);

            // One toast: the conflict lifecycle's own is held back for the summary's.
            const said = notes().recent();
            assert.strictEqual(said.length, 1, JSON.stringify(said.map((n) => n.message)));
            assert.strictEqual(said[0]!.kind, 'warning');
            assert.ok(
              said[0]!.message.startsWith(`${label(repo)}: the merge stopped on conflicts in ${CLASH}.`),
              said[0]!.message,
            );
            assert.ok(said[0]!.actions.includes('Show Conflicts'), JSON.stringify(said[0]!.actions));
          } finally {
            git('merge', '--abort');
            git('reset', '-q', '--hard', `${REMOTE}/${branch}`);
            await endConflicts();
          }
        });
      });

      test('POST-P14aw: nothing to pull anywhere is said without a question', async function () {
        this.timeout(120_000);
        await withProject(async (dAhead) => {
          cli(repoD.root, 'reset', '-q', '--hard', dAhead);
          git('fetch', REMOTE);
          git('reset', '-q', '--hard', `${REMOTE}/${branch}`);
          await settle(repoD, () => (repoD.model.snapshot.behind ?? 0) === 0);
          reg.clearLastUpdatePrompt();
          notes().clear();
          const result = await withChoice('cancel', () => reg.showProjectUpdate([repo, repoD, repoE]));
          assert.ok(result, 'a result, though nothing was asked');
          assert.strictEqual(reg.lastUpdatePrompt(), undefined, 'nothing to pull, so nothing to ask');
          assert.ok(result.results.every((r) => r.outcome.ok && r.outcome.commitsPulled === 0));
          const said = notes().recent().map((n) => n.message);
          assert.deepStrictEqual(said, [
            `All 2 repositories are already up to date. Skipped ${label(repoE)} (no upstream branch).`,
          ]);
        });
      });

      test('POST-P14bm: the project Without Fetching takes what was fetched and nothing more', async function () {
        this.timeout(120_000);
        await withProject(async (dAhead) => {
          // repoC level with its last fetch; then the remote moves on, unfetched.
          git('fetch', REMOTE);
          git('reset', '-q', '--hard', `${REMOTE}/${branch}`);
          const tracked = git('rev-parse', `${REMOTE}/${branch}`).trim();
          incoming('p13/project-without-fetch.txt', 'not fetched\n', 'P14bm project: incoming, not fetched');
          await settle(repo, () => (repo.model.snapshot.behind ?? 0) === 0);
          try {
            reg.clearLastUpdatePrompt();
            notes().clear();
            // POST-P14dh: repoD only behind, nothing of its own: not asked
            // (`cancel` guards it: asked, nothing would be updated).
            const result = await withChoice('cancel', () =>
              reg.showProjectUpdate([repo, repoD, repoE], { fetch: false }),
            );
            assert.ok(result, 'no result');
            assert.strictEqual(reg.lastUpdatePrompt(), undefined, 'only behind: nothing to ask');

            // repoD took the commit it had fetched; repoC fetched nothing, so took nothing.
            assert.strictEqual(cli(repoD.root, 'rev-parse', 'HEAD').trim(), dAhead);
            assert.strictEqual(git('rev-parse', `${REMOTE}/${branch}`).trim(), tracked, 'nothing was fetched');
            assert.strictEqual(git('rev-parse', 'HEAD').trim(), tracked);

            const said = notes().recent().map((n) => n.message);
            assert.deepStrictEqual(said, [
              `Updated ${label(repoD)}: 1 commit, 1 file changed. ${label(repo)} was already up to date with what was last fetched. Skipped ${label(repoE)} (no upstream branch).`,
            ]);
          } finally {
            // Level again, so the next test's incoming commit is its only one.
            git('fetch', REMOTE);
            git('reset', '-q', '--hard', `${REMOTE}/${branch}`);
          }
        });
      });

      test('POST-P14dh: Without Fetching, the question says once how old the remote branches are, and lists only where Merge and Rebase differ', async function () {
        this.timeout(120_000);
        await withProject(async () => {
          // repoD: a commit of its own beside the one it fetched; repoC level with its last fetch.
          fs.writeFileSync(path.join(repoD.root, 'p14dh-mine.txt'), 'mine\n');
          cli(repoD.root, 'add', '--', 'p14dh-mine.txt');
          cli(repoD.root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', 'P14dh mine in repoD');
          git('fetch', REMOTE);
          git('reset', '-q', '--hard', `${REMOTE}/${branch}`);
          await settle(repoD, () => (repoD.model.snapshot.ahead ?? 0) > 0);
          await settle(repo, () => (repo.model.snapshot.behind ?? 0) === 0);
          const dHead = cli(repoD.root, 'rev-parse', 'HEAD').trim();
          reg.clearLastUpdatePrompt();
          const result = await withChoice('cancel', () =>
            reg.showProjectUpdate([repo, repoD, repoE], { fetch: false }),
          );
          assert.strictEqual(result, undefined, 'cancelled');
          const prompt = reg.lastUpdatePrompt();
          assert.ok(prompt, 'repoD has a commit of its own: asked');
          assert.strictEqual(prompt.message, 'Update Project Without Fetching');
          // How old the remote branches are, once, and on no line of its own.
          assert.match(prompt.detail, /^Nothing is fetched first: the remote branches as (fetched|last fetched)/u, prompt.detail);
          assert.doesNotMatch(prompt.detail, / · fetched /u, prompt.detail);
          assert.match(prompt.detail, new RegExp(`^${label(repoD)}: .* · 1 to pull · 1 to push$`, 'mu'), prompt.detail);
          // repoC, up to date, and repoE, skipped, are the closing line.
          assert.ok(!prompt.detail.includes(`${label(repo)}: `), prompt.detail);
          assert.ok(prompt.detail.includes(`1 up to date · skipped ${label(repoE)} (no upstream branch)`), prompt.detail);
          assert.strictEqual(cli(repoD.root, 'rev-parse', 'HEAD').trim(), dHead, 'cancelled: nothing updated');
        });
      });

      // ---- POST-P14ag · Update all repositories -----------------------------------

      /** repoC rejected: a teammate pushed first, and repoC has a commit of its own. */
      const rejectRepoC = async (tag: string): Promise<string> => {
        const theirs = teammate(`p13/push-all-theirs-${tag}.txt`, 'theirs\n', `P14ag teammate ${tag}`);
        localCommit(`p13/push-all-mine-${tag}.txt`, 'mine\n', `P14ag mine ${tag}`);
        await settle(repo, () => (repo.model.snapshot.ahead ?? 0) > 0);
        reg.clearLastPushRejectedPrompt();
        return theirs;
      };

      test('POST-P14ag: a rejected push updates the other repositories too, then pushes again', async function () {
        this.timeout(180_000);
        await withProject(async (dAhead) => {
          await rejectRepoC('a');
          const results = await withPushChoice('merge', () =>
            reg.pushTracked(repo, [repo, repoD, repoE]),
          );
          assert.deepStrictEqual(results?.map((r) => r.kind), ['pushed']);
          // One question, naming the repository it updates as well — IntelliJ's
          // ticked checkbox, spelled out — and not the one it cannot update.
          const prompt = reg.lastPushRejectedPrompt();
          assert.ok(prompt, 'a rejected push must ask');
          assert.ok(prompt.detail.includes(`Also updates ${label(repoD)} `), prompt.detail);
          assert.ok(!prompt.detail.includes(label(repoE)), prompt.detail);
          // repoD, which nobody pushed, was brought up to date…
          assert.strictEqual(cli(repoD.root, 'rev-parse', 'HEAD').trim(), dAhead);
          // …and repoC merged theirs and went through.
          assert.strictEqual(remoteHead(), git('rev-parse', 'HEAD').trim());
          assert.strictEqual(git('rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ').length, 3);
        });
      });

      test('POST-P14ag: with the setting off, only the rejected repository is updated', async function () {
        this.timeout(180_000);
        await withProject(async (_dAhead, dBase) => {
          await reg.setUpdateAllRepositoriesIfRejected(false);
          try {
            await rejectRepoC('b');
            const results = await withPushChoice('merge', () =>
              reg.pushTracked(repo, [repo, repoD, repoE]),
            );
            assert.deepStrictEqual(results?.map((r) => r.kind), ['pushed']);
            assert.ok(!reg.lastPushRejectedPrompt()?.detail.includes('Also updates'));
            assert.strictEqual(cli(repoD.root, 'rev-parse', 'HEAD').trim(), dBase, 'repoD is left alone');
          } finally {
            await reg.setUpdateAllRepositoriesIfRejected(undefined);
          }
        });
      });

      test('POST-P14ag: nothing is pushed again unless every update went through', async function () {
        this.timeout(180_000);
        try {
          await withProject(async (_dAhead, dBase) => {
            // repoD cannot fetch, so its update fails — after repoC's, which runs first.
            cli(repoD.root, 'remote', 'set-url', D_REMOTE, path.join(tmpDir, 'no-such-remote.git'));
            const theirs = await rejectRepoC('c');
            const results = await withPushChoice('merge', () =>
              reg.pushTracked(repo, [repo, repoD, repoE]),
            );
            assert.ok(results?.length === 1, JSON.stringify(results?.map((r) => r.kind)));
            const only = results[0] as { kind: string; stoppedAt?: { root: string } };
            assert.strictEqual(only.kind, 'rejected');
            assert.strictEqual(only.stoppedAt?.root, repoD.root, 'the result names where it stopped');
            assert.strictEqual(remoteHead(), theirs, "repoC's push must not run again");
            assert.strictEqual(cli(repoD.root, 'rev-parse', 'HEAD').trim(), dBase);
          });
        } finally {
          // repoC merged theirs but was not pushed; level it for the suites after.
          git('reset', '-q', '--hard', `${REMOTE}/${branch}`);
        }
      });
    });

    // ---- POST-P14af · a rejected push asks Merge or Rebase, then pushes again --------

    suite('POST-P14af push rejected', () => {
      /** Exactly what the Push dialog posts for repoC's branch to its upstream. */
      const pushFromDialog = (remoteBranch = branch): Promise<string[]> =>
        reg.applyPushResult(fromDialog(remoteBranch));

      setup(async function () {
        this.timeout(60_000);
        // Level with the remote and clean, whatever the last test left.
        git('fetch', REMOTE);
        git('reset', '-q', '--hard', `${REMOTE}/${branch}`);
        await repo.refresher.refreshNow();
        await waitFor(
          () =>
            repo.model.snapshot.headRef === branch &&
            repo.model.snapshot.upstream === `${REMOTE}/${branch}`,
          20_000,
        );
        reg.clearLastPushRejectedPrompt();
      });

      suiteSetup(async function () {
        this.timeout(30_000);
        // One repository's question is what these tests are about. Update all
        // repositories has its own tests (POST-P14ag), with the project
        // narrowed; here it would update the rest of the shared workspace,
        // whose repositories other suites leave tracking remotes they deleted.
        await reg.setUpdateAllRepositoriesIfRejected(false);
      });

      suiteTeardown(async function () {
        this.timeout(30_000);
        await reg.setAutoUpdateIfRejected(false);
        await reg.setUpdateAllRepositoriesIfRejected(undefined);
      });

      test('POST-P14af: a rejected push asks Merge or Rebase, merges, and pushes again', async function () {
        this.timeout(120_000);
        const theirs = teammate('p13/push-theirs-a.txt', 'theirs\n', 'P14af teammate A');
        const mine = localCommit('p13/push-mine-a.txt', 'mine\n', 'P14af mine A');
        await repo.refresher.refreshNow();

        const outcomes = await withPushChoice('merge', () => pushFromDialog());
        assert.deepStrictEqual(outcomes, [`${branch} → ${REMOTE}/${branch}: pushed after merge`]);

        // It asked, in IntelliJ's words, with the default answer first.
        const prompt = reg.lastPushRejectedPrompt();
        assert.ok(prompt, 'a rejected push must ask Merge or Rebase');
        assert.strictEqual(prompt.message, 'Push Rejected');
        assert.ok(prompt.detail.includes(`Push of the current branch "${branch}"`), prompt.detail);
        assert.ok(
          prompt.detail.includes('was rejected. Remote changes need to be merged before pushing.'),
          prompt.detail,
        );
        assert.deepStrictEqual(prompt.buttons, ['Merge', 'Rebase']);
        // What Merge runs: Update Project's commands, then the same push again —
        // the Push dialog's own refspec, the whole source ref (`pushRefspec`).
        assert.ok(
          prompt.detail.includes(
            `Merge: git fetch --prune ${REMOTE} && git merge --autostash ${REMOTE}/${branch} && git push ${REMOTE} refs/heads/${branch}:refs/heads/${branch}`,
          ),
          prompt.detail,
        );

        // A merge of both, and it reached the remote.
        const head = git('rev-parse', 'HEAD').trim();
        assert.strictEqual(remoteHead(), head, 'the second push must land');
        const parents = git('rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ').slice(1);
        assert.deepStrictEqual(parents.sort(), [mine, theirs].sort());
      });

      test('POST-P14af: Rebase replays the local commit on top of theirs, then pushes', async function () {
        this.timeout(120_000);
        const theirs = teammate('p13/push-theirs-b.txt', 'theirs\n', 'P14af teammate B');
        localCommit('p13/push-mine-b.txt', 'mine\n', 'P14af mine B');
        await repo.refresher.refreshNow();

        const outcomes = await withPushChoice('rebase', () => pushFromDialog());
        assert.deepStrictEqual(outcomes, [`${branch} → ${REMOTE}/${branch}: pushed after rebase`]);
        assert.strictEqual(git('rev-parse', 'HEAD^').trim(), theirs, 'mine now sits on top of theirs');
        assert.strictEqual(git('log', '-1', '--format=%s').trim(), 'P14af mine B');
        assert.strictEqual(remoteHead(), git('rev-parse', 'HEAD').trim());
        // IntelliJ keeps one update method for both questions: the answer here
        // is Update Project's default from now on too.
        assert.strictEqual(reg.rememberedUpdateStrategy(), 'rebase');
      });

      test('POST-P14af: Cancel pushes nothing, updates nothing, and asked with the last answer first', async function () {
        this.timeout(90_000);
        const theirs = teammate('p13/push-theirs-c.txt', 'theirs\n', 'P14af teammate C');
        const mine = localCommit('p13/push-mine-c.txt', 'mine\n', 'P14af mine C');
        const tracking = git('rev-parse', `refs/remotes/${REMOTE}/${branch}`).trim();
        await repo.refresher.refreshNow();

        const outcomes = await withPushChoice('cancel', () => pushFromDialog());
        assert.deepStrictEqual(outcomes, [`${branch} → ${REMOTE}/${branch}: rejected (fetch first)`]);
        assert.deepStrictEqual(reg.lastPushRejectedPrompt()?.buttons, ['Rebase', 'Merge']);
        assert.strictEqual(git('rev-parse', 'HEAD').trim(), mine);
        assert.strictEqual(remoteHead(), theirs);
        assert.strictEqual(
          git('rev-parse', `refs/remotes/${REMOTE}/${branch}`).trim(),
          tracking,
          'a declined question runs not even the fetch',
        );
        assert.strictEqual(reg.rememberedUpdateStrategy(), 'rebase', 'Cancel remembers nothing');
      });

      test('POST-P14af: with auto-update on, geet.push updates and pushes without asking', async function () {
        this.timeout(120_000);
        const theirs = teammate('p13/push-theirs-d.txt', 'theirs\n', 'P14af teammate D');
        localCommit('p13/push-mine-d.txt', 'mine\n', 'P14af mine D');
        await repo.refresher.refreshNow();
        await reg.setAutoUpdateIfRejected(true);
        try {
          // `geet.push` is what Commit and Push and Sync run.
          await withPushChoice('cancel', async () => {
            await vscode.commands.executeCommand('geet.push', repo.root);
          });
        } finally {
          await reg.setAutoUpdateIfRejected(false);
        }
        assert.strictEqual(reg.lastPushRejectedPrompt(), undefined, 'auto-update must not ask');
        // The remembered strategy — Rebase, from two tests ago — ran.
        assert.strictEqual(git('rev-parse', 'HEAD^').trim(), theirs);
        assert.strictEqual(remoteHead(), git('rev-parse', 'HEAD').trim());
      });

      test('POST-P14af: over unpushed merge commits it recommends Merge, and asks even with auto-update on', async function () {
        this.timeout(120_000);
        assert.strictEqual(reg.rememberedUpdateStrategy(), 'rebase', 'precondition: Rebase remembered');
        const theirs = teammate('p13/push-theirs-e.txt', 'theirs\n', 'P14af teammate E');
        // A side branch merged locally and not pushed — what a rebase flattens.
        git('checkout', '-q', '-b', 'p14af-side');
        localCommit('p13/push-side-e.txt', 'side\n', 'P14af side E');
        git('checkout', '-q', branch);
        localCommit('p13/push-mine-e.txt', 'mine\n', 'P14af mine E');
        git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'merge', '--no-ff', '-m', 'P14af local merge', 'p14af-side');
        const head = git('rev-parse', 'HEAD').trim();
        await repo.refresher.refreshNow();
        await reg.setAutoUpdateIfRejected(true);
        try {
          const outcomes = await withPushChoice('cancel', () => pushFromDialog());
          const prompt = reg.lastPushRejectedPrompt();
          assert.ok(prompt, 'a remembered Rebase over merge commits must not run silently');
          assert.deepStrictEqual(prompt.buttons, ['Merge', 'Rebase Anyway']);
          assert.ok(prompt.detail.includes('Merge is highly recommended'), prompt.detail);
          assert.deepStrictEqual(outcomes, [`${branch} → ${REMOTE}/${branch}: rejected (fetch first)`]);
          assert.strictEqual(git('rev-parse', 'HEAD').trim(), head);
          assert.strictEqual(remoteHead(), theirs);
        } finally {
          await reg.setAutoUpdateIfRejected(false);
          git('branch', '-D', 'p14af-side');
        }
      });

      test('POST-P14af: an update that stops on conflicts cancels the push and leaves the merge to finish', async function () {
        this.timeout(120_000);
        const theirs = teammate(SHARED, 'push: theirs\n', 'P14af teammate, conflicting');
        localCommit(SHARED, 'push: mine\n', 'P14af mine, conflicting');
        await repo.refresher.refreshNow();
        try {
          const outcomes = await withPushChoice('merge', () => pushFromDialog());
          assert.strictEqual(outcomes.length, 1);
          assert.match(outcomes[0]!, /not pushed, the update stopped on conflicts/u, outcomes[0]);
          assert.strictEqual(remoteHead(), theirs, 'nothing is pushed over an unfinished merge');
          assert.ok(
            fs.existsSync(path.join(repo.dirs.gitDir, 'MERGE_HEAD')),
            'the merge is left in progress for the user to resolve',
          );
          // Answered Merge, so Merge is the default again from here on.
          assert.strictEqual(reg.rememberedUpdateStrategy(), 'merge');
        } finally {
          git('merge', '--abort');
          git('reset', '-q', '--hard', `${REMOTE}/${branch}`);
          await endConflicts();
        }
      });

      test('POST-P14af: a push anywhere but the upstream is only reported, never updated', async function () {
        this.timeout(90_000);
        // The remote's `p14af-elsewhere` holds a commit repoC has never seen.
        catchUpTeammate();
        fs.writeFileSync(path.join(workDir, 'p13-elsewhere.txt'), 'elsewhere\n');
        gitWithRetry(workDir, ['add', '--', 'p13-elsewhere.txt']);
        gitWithRetry(workDir, [
          '-c', 'user.name=Remote', '-c', 'user.email=remote@example.com',
          'commit', '-m', 'P14af elsewhere',
        ]);
        gitWithRetry(workDir, ['push', 'origin', 'HEAD:refs/heads/p14af-elsewhere']);
        const elsewhere = gitWithRetry(workDir, ['rev-parse', 'HEAD']).trim();
        catchUpTeammate();
        const mine = localCommit('p13/push-mine-f.txt', 'mine\n', 'P14af mine F');
        await repo.refresher.refreshNow();

        const outcomes = await withPushChoice('cancel', () => pushFromDialog('p14af-elsewhere'));
        assert.deepStrictEqual(outcomes, [
          `${branch} → ${REMOTE}/p14af-elsewhere: rejected (fetch first)`,
        ]);
        // IntelliJ updates only a branch pushed to the branch it tracks.
        assert.strictEqual(reg.lastPushRejectedPrompt(), undefined);
        assert.strictEqual(git('rev-parse', 'HEAD').trim(), mine);
        assert.strictEqual(remoteHead('p14af-elsewhere'), elsewhere);
      });

      // ---- POST-P14ah · Commit and Push opens the Push dialog first ---------------

      /**
       * One change committed in repoC through `geet.commitAndPush` with the
       * repository named — a context menu's form — in whichever commit
       * paradigm an earlier suite left behind: ticked in changelists, staged
       * in staging. The Push dialog, if opened, is closed unanswered.
       */
      const commitAndPushRepoC = async (subject: string): Promise<void> => {
        const p3 = core.debugRegistry.get('phase03') as Phase03Registry;
        assert.ok(p3, 'phase03 registry missing');
        fs.writeFileSync(path.join(repoRoot, SHARED), `${subject}\n`);
        if (p3.paradigm.paradigm === 'staging') {
          git('add', '--', SHARED);
          await repo.refresher.refreshNow();
          await waitFor(
            () => repo.model.snapshot.statusEntries.some((e) => e.path === SHARED && isStaged(e)),
            20_000,
          );
        } else {
          await repo.refresher.refreshNow();
          const lists = p3.changelistsFor(repo);
          await waitFor(() => lists.getLists().some((l) => l.files.includes(SHARED)), 20_000);
          const list = lists.getLists().find((l) => l.files.includes(SHARED))!;
          lists.setListChecked(list.id, true);
        }
        p3.commitWindow.messageBoxFor(repo).value = subject;
        reg.clearLastPushDialogRequest();
        const saved = {
          checks: process.env['GEET_TEST_CHECKS_CHOICE'],
          dialog: process.env['GEET_TEST_PUSH_DIALOG'],
        };
        process.env['GEET_TEST_CHECKS_CHOICE'] = 'anyway';
        process.env['GEET_TEST_PUSH_DIALOG'] = 'cancel';
        try {
          await vscode.commands.executeCommand('geet.commitAndPush', repo.root);
        } finally {
          if (saved.checks === undefined) delete process.env['GEET_TEST_CHECKS_CHOICE'];
          else process.env['GEET_TEST_CHECKS_CHOICE'] = saved.checks;
          if (saved.dialog === undefined) delete process.env['GEET_TEST_PUSH_DIALOG'];
          else process.env['GEET_TEST_PUSH_DIALOG'] = saved.dialog;
        }
        await waitFor(() => git('log', '-1', '--format=%s').trim() === subject, 30_000);
      };

      test('POST-P14ah: Commit and Push opens the Push dialog for what it committed, and pushes nothing itself', async function () {
        this.timeout(90_000);
        const before = remoteHead();
        await commitAndPushRepoC('P14ah commit and push, dialog');
        // IntelliJ's default, *Show Push dialog for Commit and Push*: the
        // dialog decides, so the commit is local until the user pushes it.
        assert.deepStrictEqual(reg.lastPushDialogRequest(), [repo.root]);
        assert.strictEqual(remoteHead(), before, 'nothing is pushed before the dialog says so');
      });

      test('POST-P14ah: with the setting off, Commit and Push pushes straight away', async function () {
        this.timeout(90_000);
        await reg.setShowPushDialogForCommitAndPush(false);
        try {
          await commitAndPushRepoC('P14ah commit and push, direct');
        } finally {
          await reg.setShowPushDialogForCommitAndPush(undefined);
        }
        assert.strictEqual(reg.lastPushDialogRequest(), undefined, 'no dialog with the setting off');
        assert.strictEqual(remoteHead(), git('rev-parse', 'HEAD').trim(), 'the commit reached the remote');
      });

      test('POST-P14cn: with geet.push.dialog never, Commit and Push pushes straight away too', async function () {
        this.timeout(90_000);
        // *Show Push dialog for Commit and Push* stays on: the general switch wins.
        await reg.setPushDialogMode('never');
        try {
          await commitAndPushRepoC('P14cn commit and push, no dialog');
        } finally {
          await reg.setPushDialogMode(undefined);
        }
        assert.strictEqual(reg.lastPushDialogRequest(), undefined, 'no dialog with geet.push.dialog never');
        assert.strictEqual(remoteHead(), git('rev-parse', 'HEAD').trim(), 'the commit reached the remote');
      });
    });

    // ---- POST-P14cn · Push without the dialog ------------------------------------------

    suite('POST-P14cn push without the dialog', () => {
      /** POST-P14dj: `geet.push.dialog` as Geet reads it, the old on/off included. */
      const dialogMode = (): string => reg.pushDialogMode();
      const labelOf = (r: RepoHandle): string =>
        repoLabels(core.repos.map((x) => x.root)).get(r.root) ?? path.basename(r.root);

      /**
       * `fn` with `geet.push.dialog` `never` (POST-P14cn's off), and the
       * dialog's test seam on: a dialog that opens anyway records why and
       * closes unanswered.
       */
      const withoutDialog = async <T>(fn: () => Thenable<T> | Promise<T>): Promise<T> => {
        const saved = process.env['GEET_TEST_PUSH_DIALOG'];
        process.env['GEET_TEST_PUSH_DIALOG'] = 'cancel';
        await reg.setPushDialogMode('never');
        try {
          return await fn();
        } finally {
          await reg.setPushDialogMode(undefined);
          if (saved === undefined) delete process.env['GEET_TEST_PUSH_DIALOG'];
          else process.env['GEET_TEST_PUSH_DIALOG'] = saved;
        }
      };

      /** A branch made here, gone again: locally, its tracking ref, and on the remote. */
      const dropBranch = (name: string): void => {
        for (const step of [
          () => git('branch', '-D', name),
          () => git('update-ref', '-d', `refs/remotes/${REMOTE}/${name}`),
          () => bare('update-ref', '-d', `refs/heads/${name}`),
        ]) {
          try {
            step();
          } catch {
            /* that part never existed */
          }
        }
      };

      setup(async function () {
        this.timeout(60_000);
        // On the branch, level with the remote and clean, whatever the last test left.
        git('checkout', '-q', branch);
        git('fetch', REMOTE);
        git('reset', '-q', '--hard', `${REMOTE}/${branch}`);
        await repo.refresher.refreshNow();
        await waitFor(
          () =>
            repo.model.snapshot.headRef === branch &&
            !repo.model.snapshot.detached &&
            repo.model.snapshot.upstream === `${REMOTE}/${branch}`,
          20_000,
        );
        reg.clearLastPushDialogRequest();
        reg.clearLastPushRejectedPrompt();
      });

      suiteSetup(async function () {
        this.timeout(30_000);
        // One repository's push is what these tests are about (see POST-P14af's).
        await reg.setUpdateAllRepositoriesIfRejected(false);
      });

      suiteTeardown(async function () {
        this.timeout(30_000);
        await reg.setPushDialogMode(undefined);
        await reg.setUpdateAllRepositoriesIfRejected(undefined);
      });

      test('POST-P14dj: by default the dialog opens for the project and several, not for one repository', () => {
        assert.strictEqual(dialogMode(), 'exceptOneRepository');
      });

      /** `fn` with the dialog's test seam on: a dialog that opens records what for, and closes unanswered. */
      const dialogCancelled = async <T>(fn: () => Thenable<T> | Promise<T>): Promise<T> => {
        const saved = process.env['GEET_TEST_PUSH_DIALOG'];
        process.env['GEET_TEST_PUSH_DIALOG'] = 'cancel';
        try {
          return await fn();
        } finally {
          if (saved === undefined) delete process.env['GEET_TEST_PUSH_DIALOG'];
          else process.env['GEET_TEST_PUSH_DIALOG'] = saved;
        }
      };

      test('POST-P14dj: a repository’s Push pushes it straight away, its row, its menu and the ⋯ alike; the project’s opens the dialog', async function () {
        this.timeout(120_000);
        await dialogCancelled(async () => {
          // A Repositories row's push button and right-click Push.
          const one = localCommit('p13/p14dj-row.txt', 'row\n', 'P14dj a row');
          await repo.refresher.refreshNow();
          await vscode.commands.executeCommand('geet.push.dialog', repo.root);
          assert.strictEqual(reg.lastPushDialogOpened(), undefined, 'one repository: no dialog');
          assert.strictEqual(remoteHead(), one, 'pushed straight away');
          // The menus' twin, titled Push.
          const two = localCommit('p13/p14dj-now.txt', 'now\n', 'P14dj the menu');
          await repo.refresher.refreshNow();
          await vscode.commands.executeCommand('geet.push.now', repo.root);
          assert.strictEqual(remoteHead(), two);
          // A list of one: the Repositories panel's ⋯ with it alone picked.
          const three = localCommit('p13/p14dj-list.txt', 'list\n', 'P14dj a list of one');
          await repo.refresher.refreshNow();
          await vscode.commands.executeCommand('geet.push.dialog', [repo.root]);
          assert.strictEqual(remoteHead(), three);
          assert.strictEqual(reg.lastPushDialogOpened(), undefined);
          // The project's Push (Ctrl+Shift+K, the ⋯ with nothing picked): the dialog.
          const four = localCommit('p13/p14dj-project.txt', 'project\n', 'P14dj the project');
          await repo.refresher.refreshNow();
          await vscode.commands.executeCommand('geet.push.dialog');
          const opened = reg.lastPushDialogOpened();
          assert.ok(opened !== undefined && opened.nothingToPush !== true, 'the project’s Push opens the dialog');
          assert.notStrictEqual(remoteHead(), four, 'nothing pushed before the dialog says so');
        });
      });

      test('POST-P14dj: a branch’s Push and Push All up to Here, in one repository, go straight away', async function () {
        this.timeout(120_000);
        const first = localCommit('p13/p14dj-a.txt', 'a\n', 'P14dj up to here');
        const second = localCommit('p13/p14dj-b.txt', 'b\n', 'P14dj the branch');
        await repo.refresher.refreshNow();
        await dialogCancelled(async () => {
          assert.strictEqual(await vscode.commands.executeCommand<boolean>('geet.push.upTo', repo.root, first), true);
          assert.strictEqual(remoteHead(), first, 'that commit and what came before it');
          assert.strictEqual(
            await vscode.commands.executeCommand<boolean>('geet.push.branch', [repo.root], branch),
            true,
          );
          assert.strictEqual(remoteHead(), second);
        });
        assert.strictEqual(reg.lastPushDialogOpened(), undefined, 'no dialog for either');
      });

      test('POST-P14dj: with geet.push.dialog always, a repository’s Push opens the dialog', async function () {
        this.timeout(90_000);
        localCommit('p13/p14dj-always.txt', 'always\n', 'P14dj always');
        await repo.refresher.refreshNow();
        const before = remoteHead();
        await reg.setPushDialogMode('always');
        try {
          await dialogCancelled(() => vscode.commands.executeCommand('geet.push.dialog', repo.root));
        } finally {
          await reg.setPushDialogMode(undefined);
        }
        assert.deepStrictEqual(reg.lastPushDialogOpened()?.preselected, [repo.root]);
        assert.strictEqual(remoteHead(), before, 'nothing pushed before the dialog says so');
      });

      test('POST-P14dj: the old geet.push.showDialog off reads as never until geet.push.dialog is set, which clears it', async function () {
        this.timeout(30_000);
        const cfg = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('geet');
        await cfg().update('push.showDialog', false, vscode.ConfigurationTarget.Global);
        try {
          assert.strictEqual(dialogMode(), 'never', 'POST-P14cn’s off carries over');
          await reg.setPushDialogMode('always');
          assert.strictEqual(dialogMode(), 'always', 'the new setting, once set, decides');
          assert.strictEqual(cfg().inspect('push.showDialog')?.globalValue, undefined, 'and the old one is gone');
        } finally {
          await cfg().update('push.showDialog', undefined, vscode.ConfigurationTarget.Global);
          await reg.setPushDialogMode(undefined);
        }
        assert.strictEqual(dialogMode(), 'exceptOneRepository');
      });

      test('POST-P14cn: without the dialog, Push posts what the dialog would: its rows, as they open', async function () {
        this.timeout(60_000);
        localCommit('p13/p14cn-plan.txt', 'plan\n', 'P14cn plan');
        await repo.refresher.refreshNow();
        const request = { repos: core.repos, preselected: [repo], current: repo };
        const params = await reg.buildPushParams(request);
        const opened = params.repos.find((r) => r.root === repo.root)!;
        assert.strictEqual(opened.checked, true);
        assert.strictEqual(opened.commits.length, 1);
        const plan = await reg.planPushWithoutDialog(request);
        assert.deepStrictEqual(plan, {
          kind: 'push',
          result: {
            repos: [
              {
                root: repo.root,
                source: opened.source,
                target: { remote: opened.target!.remote, branch: opened.target!.branch },
                setUpstream: false,
              },
            ],
            tags: params.tags,
            runHooks: true,
            force: false,
          },
        });
        assert.deepStrictEqual(opened.target, { remote: REMOTE, branch, isNew: false, type: 'tracking' });
      });

      test('POST-P14cn: Push… pushes the branch to its upstream straight away', async function () {
        this.timeout(90_000);
        const mine = localCommit('p13/p14cn-a.txt', 'a\n', 'P14cn straight push');
        await repo.refresher.refreshNow();
        await withoutDialog(() => vscode.commands.executeCommand('geet.push.dialog', repo.root));
        assert.strictEqual(reg.lastPushDialogOpened(), undefined, 'no dialog with geet.push.showDialog off');
        assert.strictEqual(remoteHead(), mine, 'the commit reached the remote');
      });

      test('POST-P14cn: a branch that tracks nothing is published, and tracks the new branch', async function () {
        this.timeout(90_000);
        const name = 'p14cn/publish';
        git('checkout', '-q', '-b', name);
        try {
          const mine = localCommit('p13/p14cn-b.txt', 'b\n', 'P14cn publish');
          await repo.refresher.refreshNow();
          await waitFor(() => repo.model.snapshot.headRef === name, 20_000);
          await withoutDialog(() => vscode.commands.executeCommand('geet.push.dialog', repo.root));
          assert.strictEqual(reg.lastPushDialogOpened(), undefined, 'publishing needs no dialog');
          assert.strictEqual(remoteHead(name), mine, 'a new branch of its name on the remote');
          assert.strictEqual(
            git('rev-parse', '--abbrev-ref', `${name}@{upstream}`).trim(),
            `${REMOTE}/${name}`,
            'and the branch tracks it from now on',
          );
        } finally {
          git('checkout', '-q', branch);
          dropBranch(name);
        }
      });

      test('POST-P14cn: a branch’s Push… pushes that branch, not the one checked out', async function () {
        this.timeout(90_000);
        const name = 'p14cn/side';
        const before = remoteHead();
        git('checkout', '-q', '-b', name);
        let side = '';
        try {
          side = localCommit('p13/p14cn-c.txt', 'c\n', 'P14cn side');
          git('checkout', '-q', branch);
          await repo.refresher.refreshNow();
          await waitFor(() => repo.model.snapshot.headRef === branch, 20_000);
          const pushed = await withoutDialog(() =>
            vscode.commands.executeCommand<boolean>('geet.push.branch', [repo.root], name),
          );
          assert.strictEqual(pushed, true);
          assert.strictEqual(reg.lastPushDialogOpened(), undefined);
          assert.strictEqual(remoteHead(name), side);
          assert.strictEqual(remoteHead(), before, 'the checked-out branch is left alone');
        } finally {
          git('checkout', '-q', branch);
          dropBranch(name);
        }
      });

      test('POST-P14cn: Push All up to Here pushes that commit and those before it, not the later ones', async function () {
        this.timeout(90_000);
        const first = localCommit('p13/p14cn-d1.txt', 'd1\n', 'P14cn up to here');
        const second = localCommit('p13/p14cn-d2.txt', 'd2\n', 'P14cn after it');
        await repo.refresher.refreshNow();
        const pushed = await withoutDialog(() =>
          vscode.commands.executeCommand<boolean>('geet.push.upTo', repo.root, first),
        );
        assert.strictEqual(pushed, true);
        assert.strictEqual(reg.lastPushDialogOpened(), undefined);
        assert.strictEqual(remoteHead(), first);
        assert.notStrictEqual(remoteHead(), second);
      });

      test('POST-P14cn: a commit on no branch opens the dialog, saying why', async function () {
        this.timeout(90_000);
        git('checkout', '-q', '--detach');
        const loose = localCommit('p13/p14cn-e.txt', 'e\n', 'P14cn detached');
        await repo.refresher.refreshNow();
        // The snapshot names the commit the dialog would push: wait for this one.
        await waitFor(
          () => repo.model.snapshot.detached === true && repo.model.snapshot.headSha === loose,
          20_000,
        );
        const before = remoteHead();
        await withoutDialog(() => vscode.commands.executeCommand('geet.push.dialog', repo.root));
        assert.strictEqual(
          reg.lastPushDialogOpened()?.because,
          `Shown because ${loose.slice(0, 8)} in ${labelOf(repo)} is on no branch: say which branch it goes to.`,
        );
        assert.deepStrictEqual(reg.lastPushDialogOpened()?.preselected, [repo.root]);
        assert.strictEqual(remoteHead(), before, 'nothing pushed to a made-up branch');
      });

      test('POST-P14cn: a repository with no remote opens the dialog, for Define remote', async function () {
        this.timeout(90_000);
        const lonely = core.repos.find((r) => {
          const snap = r.model.snapshot;
          if (r === repo || snap.initial || snap.detached || snap.headRef === undefined) return false;
          return gitWithRetry(r.root, ['remote']).trim().length === 0;
        });
        if (lonely === undefined) {
          // Every other workspace repository has a remote at this point of the run.
          this.skip();
          return;
        }
        await withoutDialog(() => vscode.commands.executeCommand('geet.push.dialog', lonely.root));
        assert.strictEqual(
          reg.lastPushDialogOpened()?.because,
          `Shown because ${labelOf(lonely)} has no remote to push to.`,
        );
      });

      /**
       * Another workspace repository level with the branch it tracks: nothing
       * to push. `undefined` when none is, at this point of the run.
       */
      const levelElsewhere = (): RepoHandle | undefined =>
        core.repos.find((r) => {
          const snap = r.model.snapshot;
          if (r === repo || snap.initial || snap.detached || snap.upstream === undefined) return false;
          try {
            return gitWithRetry(r.root, ['rev-list', '--count', `${snap.upstream}..HEAD`]).trim() === '0';
          } catch {
            return false; // its upstream is gone
          }
        });

      test('POST-P14di: the project’s Push ticks every repository with something to push, and lists only those', async function () {
        this.timeout(90_000);
        const level = levelElsewhere();
        if (level === undefined) {
          this.skip();
          return;
        }
        localCommit('p13/p14di-project.txt', 'project\n', 'P14di project push');
        await repo.refresher.refreshNow();
        // None named, as the `⋯` menu with nothing picked and Ctrl+Shift+K have
        // it; the editor's repository no longer decides (`current` is level).
        const params = await reg.buildPushParams({ repos: [repo, level], preselected: [], current: level });
        const row = (r: RepoHandle): PushRepoDto => params.repos.find((x) => x.root === r.root)!;
        assert.strictEqual(params.single, false);
        assert.strictEqual(row(repo).checked, true, 'a commit to push: ticked');
        assert.strictEqual(row(level).checked, false, 'nothing to push: not ticked');
        assert.strictEqual(listedAtFirst(row(repo)), true);
        assert.strictEqual(listedAtFirst(row(level)), false, 'behind Show all repositories');
        assert.strictEqual(params.highlight, repo.root, 'the row selected first is one listed');
      });

      test('POST-P14di: without the dialog, the project’s Push pushes what the dialog ticks', async function () {
        this.timeout(90_000);
        const level = levelElsewhere();
        if (level === undefined) {
          this.skip();
          return;
        }
        localCommit('p13/p14di-plan.txt', 'plan\n', 'P14di project plan');
        await repo.refresher.refreshNow();
        // Planned, not run: the whole project's Push would push other suites' repositories too.
        const plan = await reg.planPushWithoutDialog({ repos: [repo, level], preselected: [] });
        assert.strictEqual(plan?.kind, 'push', JSON.stringify(plan));
        if (plan?.kind !== 'push') return;
        assert.deepStrictEqual(
          plan.result.repos.map((r) => r.root),
          [repo.root],
        );
      });

      test('POST-P14di: nothing to push anywhere is said, not shown; Show All Repositories lists them all', async function () {
        this.timeout(90_000);
        const level = levelElsewhere();
        if (level === undefined) {
          this.skip();
          return;
        }
        const request = { repos: [repo, level], preselected: [] };
        // `repo` is level with its remote too (the suite's setup).
        assert.deepStrictEqual(await reg.planPushWithoutDialog(request), { kind: 'nothing' });
        const saved = process.env['GEET_TEST_PUSH_DIALOG'];
        process.env['GEET_TEST_PUSH_DIALOG'] = 'cancel';
        try {
          await reg.showPushDialog(request);
          assert.strictEqual(reg.lastPushDialogOpened()?.nothingToPush, true, 'Nothing to push, no dialog');
          reg.clearLastPushDialogRequest();
          // The notification's button: the dialog, every repository listed.
          await reg.showPushDialog(request, true);
          const opened = reg.lastPushDialogOpened();
          assert.strictEqual(opened?.nothingToPush, undefined, 'it opens');
          assert.strictEqual(opened?.showAll, true);
          const all = await reg.buildPushParams(request, true);
          assert.strictEqual(all.showAll, true);
          assert.strictEqual(all.repos.length, 2);
        } finally {
          if (saved === undefined) delete process.env['GEET_TEST_PUSH_DIALOG'];
          else process.env['GEET_TEST_PUSH_DIALOG'] = saved;
        }
      });

      test('POST-P14cn: Push with Don’t show this dialog again turns the dialog off; pressed unticked, back on', async function () {
        this.timeout(120_000);
        try {
          localCommit('p13/p14cn-f.txt', 'f\n', 'P14cn dont show');
          await repo.refresher.refreshNow();
          const off = await reg.applyPushResult({ ...fromDialog(branch), dontShowAgain: true });
          assert.match(off[0]!, /pushed/, off.join(' · '));
          assert.strictEqual(dialogMode(), 'never', 'ticked: every Push goes straight through');
          // The dialog that opened anyway, pressed with the box unticked.
          await reg.applyPushResult({ ...fromDialog(branch), dontShowAgain: false });
          assert.strictEqual(dialogMode(), 'exceptOneRepository', 'unticked: the default is back');
          // A payload without it changes nothing.
          await reg.setPushDialogMode('never');
          await reg.applyPushResult(fromDialog(branch));
          assert.strictEqual(dialogMode(), 'never');
        } finally {
          await reg.setPushDialogMode(undefined);
        }
        assert.strictEqual(dialogMode(), 'exceptOneRepository');
      });

      test('POST-P14cn: a push the remote turns away still asks Merge or Rebase, then pushes again', async function () {
        this.timeout(120_000);
        const theirs = teammate('p13/p14cn-theirs.txt', 'theirs\n', 'P14cn teammate');
        const mine = localCommit('p13/p14cn-mine.txt', 'mine\n', 'P14cn mine');
        await repo.refresher.refreshNow();
        // Fetched, so the remote branch as last fetched has the teammate's commit.
        git('fetch', REMOTE);
        await withPushChoice('merge', () =>
          withoutDialog(() => vscode.commands.executeCommand('geet.push.dialog', repo.root)),
        );
        // POST-P14df: their commit was never in the branch, so it is no rewrite to force over.
        assert.strictEqual(reg.lastPushDialogOpened(), undefined, 'a teammate’s push opens no dialog');
        assert.ok(reg.lastPushRejectedPrompt(), 'the Push Rejected question, as for any push');
        const head = git('rev-parse', 'HEAD').trim();
        assert.strictEqual(remoteHead(), head, 'pushed after the merge');
        const parents = git('rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ').slice(1);
        assert.deepStrictEqual(parents.sort(), [mine, theirs].sort());
      });

      /**
       * POST-P14df: a branch of its own, pushed, and the pushed commit amended
       * since. Pushed plainly it would be refused, and asked Merge or Rebase,
       * the wrong answer for a rewrite. Resolves to the commit on the remote.
       */
      const amendedAfterPush = async (name: string): Promise<string> => {
        git('checkout', '-q', '-b', name);
        const pushed = localCommit(`p13/${name.replace(/\//gu, '-')}.txt`, 'pushed\n', `${name} pushed`);
        git('push', '-q', '-u', REMOTE, name);
        git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-q', '--amend', '-m', `${name} amended`);
        await repo.refresher.refreshNow();
        await waitFor(
          () => repo.model.snapshot.headRef === name && repo.model.snapshot.headSha !== pushed,
          20_000,
        );
        return pushed;
      };

      test('POST-P14df: a pushed commit amended since opens the dialog, saying why, and pushes nothing', async function () {
        this.timeout(90_000);
        const name = 'p14df/amended';
        try {
          const pushed = await amendedAfterPush(name);
          await withPushChoice('cancel', () =>
            withoutDialog(() => vscode.commands.executeCommand('geet.push.dialog', repo.root)),
          );
          assert.strictEqual(
            reg.lastPushDialogOpened()?.because,
            `Shown because "${name}" in ${labelOf(repo)} replaces commits already pushed to ${REMOTE}/${name}: ` +
              'a Push would be refused. Force Push, in the menu beside Push, replaces them there.',
          );
          assert.strictEqual(remoteHead(name), pushed, 'nothing pushed, plainly or forced');
          assert.ok(!reg.lastPushRejectedPrompt(), 'no Merge or Rebase question');
        } finally {
          git('checkout', '-q', branch);
          dropBranch(name);
        }
      });

      test('POST-P14df: opened for any Push, the dialog warns of it at its top', async function () {
        this.timeout(90_000);
        const name = 'p14df/warned';
        try {
          await amendedAfterPush(name);
          const params = await reg.buildPushParams({ repos: core.repos, preselected: [repo], current: repo });
          assert.strictEqual(params.repos.find((r) => r.root === repo.root)?.rewritten, true);
          assert.strictEqual(params.openedBecause, undefined);
          assert.strictEqual(
            params.notice,
            `"${name}" in ${labelOf(repo)} replaces commits already pushed to ${REMOTE}/${name}: ` +
              'Push will be refused. Force Push, in the menu beside Push, replaces them there.',
          );
          // Brought level again, it is an ordinary branch: no warning.
          git('reset', '-q', '--hard', `${REMOTE}/${name}`);
          await repo.refresher.refreshNow();
          const level = await reg.buildPushParams({ repos: core.repos, preselected: [repo], current: repo });
          assert.strictEqual(level.repos.find((r) => r.root === repo.root)?.rewritten, undefined);
          assert.strictEqual(level.notice, undefined);
        } finally {
          git('checkout', '-q', branch);
          dropBranch(name);
        }
      });
    });
  });

  // ---- P13-T3 · Merge · Rebase · Reset · Rollback ---------------------------

  suite('T3 op dialogs', () => {
    const write = (rel: string, content: string): void => {
      const abs = path.join(repoRoot, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    };
    const read = (rel: string): string => fs.readFileSync(path.join(repoRoot, rel), 'utf8');
    const commit = (subject: string): string => {
      git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', subject);
      return git('rev-parse', 'HEAD').trim();
    };
    /** A side branch with one commit, left checked out on the original branch. */
    const sideBranch = (name: string, rel: string, content: string): string => {
      git('checkout', '-b', name);
      write(rel, content);
      git('add', '--', rel);
      const sha = commit(`side ${name}`);
      git('checkout', branch);
      return sha;
    };

    suiteTeardown(async function () {
      this.timeout(60_000);
      // Never leave the fixture mid-operation for the suites that follow.
      for (const abort of [['merge', '--abort'], ['rebase', '--abort']]) {
        try {
          git(...abort);
        } catch {
          /* not in that state */
        }
      }
      await repo.refresher.refreshNow();
    });

    test('T3: merge params offer the other refs and default sensibly', async () => {
      await repo.refresher.refreshNow();
      const params = reg.buildMergeParams(repo);
      assert.strictEqual(params.currentBranch, branch);
      assert.ok(params.refs.length > 0, 'expected at least one other ref');
      assert.ok(
        !params.refs.some((r) => r.kind === 'local' && r.name === branch),
        'the current branch must not offer to merge into itself',
      );
    });

    test('T3: --squash leaves the change staged, not committed', async function () {
      this.timeout(90_000);
      const rel = 'p13/t3-squash.txt';
      sideBranch('p13/t3-squash-src', rel, 'from the side branch\n');
      const before = git('rev-parse', 'HEAD').trim();

      const outcome = await reg.applyMergeResult(repo, {
        options: {
          ref: 'p13/t3-squash-src',
          noFf: false,
          ffOnly: false,
          squash: true,
          noCommit: false,
          allowUnrelatedHistories: false,
          strategy: '',
          strategyOption: '',
          message: '',
        },
      });
      assert.ok(outcome.ok, outcome.message);
      assert.deepStrictEqual(outcome.commands[0], ['merge', '--squash', '--', 'p13/t3-squash-src']);
      // The defining behaviour of --squash: HEAD is untouched, the index is not.
      assert.strictEqual(git('rev-parse', 'HEAD').trim(), before, '--squash must not commit');
      assert.match(git('status', '--porcelain'), new RegExp(`A\\s+${rel}`));
      assert.strictEqual(read(rel), 'from the side branch\n');

      // Put the fixture back.
      git('reset', '--hard', before);
      git('branch', '-D', 'p13/t3-squash-src');
      await repo.refresher.refreshNow();
    });

    test('T3: --no-ff creates a merge commit where a fast-forward was possible', async function () {
      this.timeout(90_000);
      const rel = 'p13/t3-noff.txt';
      const sideSha = sideBranch('p13/t3-noff-src', rel, 'no-ff\n');
      const before = git('rev-parse', 'HEAD').trim();

      const outcome = await reg.applyMergeResult(repo, {
        options: {
          ref: 'p13/t3-noff-src',
          noFf: true,
          ffOnly: false,
          squash: false,
          noCommit: false,
          allowUnrelatedHistories: false,
          strategy: '',
          strategyOption: '',
          message: 'P13-T3 forced merge commit',
        },
      });
      assert.ok(outcome.ok, outcome.message);
      const head = git('rev-parse', 'HEAD').trim();
      assert.notStrictEqual(head, sideSha, '--no-ff must not fast-forward onto the side branch');
      assert.strictEqual(git('rev-list', '--count', '--merges', `${before}..HEAD`).trim(), '1');
      assert.match(git('log', '-1', '--format=%s'), /P13-T3 forced merge commit/);

      git('reset', '--hard', before);
      git('branch', '-D', 'p13/t3-noff-src');
      await repo.refresher.refreshNow();
    });

    test('T3: a validation failure never reaches git', async () => {
      const outcome = await reg.applyMergeResult(repo, {
        options: {
          ref: 'main',
          noFf: true,
          ffOnly: true,
          squash: false,
          noCommit: false,
          allowUnrelatedHistories: false,
          strategy: '',
          strategyOption: '',
          message: '',
        },
      });
      assert.strictEqual(outcome.ok, false);
      assert.deepStrictEqual(outcome.commands, [], 'a rejected option set must run nothing');
      assert.match(outcome.message, /contradict/i);
    });

    test('T3: rebase replays the branch onto another ref', async function () {
      this.timeout(90_000);
      const before = git('rev-parse', 'HEAD').trim();
      // A base to rebase onto, then one local commit to replay.
      git('checkout', '-b', 'p13/t3-base');
      write('p13/t3-base.txt', 'base\n');
      git('add', '--', 'p13/t3-base.txt');
      const baseSha = commit('P13-T3 rebase base');
      git('checkout', branch);
      write('p13/t3-mine.txt', 'mine\n');
      git('add', '--', 'p13/t3-mine.txt');
      const mine = commit('P13-T3 rebase mine');

      const outcome = await reg.applyRebaseResult(repo, {
        options: {
          onto: 'p13/t3-base',
          from: '',
          interactive: false,
          rebaseMerges: false,
          autostash: false,
          noVerify: false,
          keepEmpty: false,
        },
      });
      assert.ok(outcome.ok, outcome.message);
      assert.deepStrictEqual(outcome.commands[0], ['rebase', 'p13/t3-base']);
      const head = git('rev-parse', 'HEAD').trim();
      assert.notStrictEqual(head, mine, 'a rebase rewrites the replayed commit');
      assert.strictEqual(git('rev-parse', 'HEAD^').trim(), baseSha);
      assert.strictEqual(git('log', '-1', '--format=%s').trim(), 'P13-T3 rebase mine');

      git('reset', '--hard', before);
      git('branch', '-D', 'p13/t3-base');
      await repo.refresher.refreshNow();
    });

    // POST-P14cw: Interactive handed the editor a repository and a new base, the
    // editor looked only for commits picked in the Log, and nothing opened, while
    // the dialog said "Opened the interactive rebase editor.".
    /** The interactive rebase editor, where the dialog's Interactive lands. */
    const rebaseView = (): RebaseViewController =>
      (core.debugRegistry.get('phase05') as { rebaseView: RebaseViewController }).rebaseView;
    const opensSince = (view: RebaseViewController, mark: number): string[] =>
      view.debugTrail.slice(mark).filter((l) => l.startsWith('open '));

    test('T3: Interactive opens the rebase editor on what the rebase would replay', async function () {
      this.timeout(90_000);
      const before = git('rev-parse', 'HEAD').trim();
      const ontoSha = sideBranch('p13/t3-ionto', 'p13/t3-ionto.txt', 'onto\n');
      write('p13/t3-imine.txt', 'mine\n');
      git('add', '--', 'p13/t3-imine.txt');
      const mine = commit('P13-T3 interactive mine');
      await repo.refresher.refreshNow();
      const view = rebaseView();
      try {
        const outcome = await reg.applyRebaseResult(repo, {
          options: { ...EMPTY_REBASE_OPTIONS, onto: 'p13/t3-ionto', interactive: true },
        });
        assert.ok(outcome.ok, outcome.message);
        assert.match(outcome.message, /Opened the interactive rebase editor/);
        const state = view.currentState;
        assert.ok(state, 'the editor did not open');
        assert.strictEqual(state.phase, 'edit');
        assert.strictEqual(state.baseSha, ontoSha, 'the new base is Onto');
        assert.deepStrictEqual(
          state.rows.map((r) => r.sha),
          [mine],
          'the rows are the commits Onto does not have',
        );

        const started = await view.startRebase({ entries: [{ sha: mine, action: 'pick' }], forceAcknowledged: true });
        assert.ok(started.ok, started.error);
        assert.strictEqual(view.currentState?.outcome, 'completed');
        assert.strictEqual(git('rev-parse', 'HEAD^').trim(), ontoSha, 'replayed onto Onto');
        assert.strictEqual(git('log', '-1', '--format=%s').trim(), 'P13-T3 interactive mine');
      } finally {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        git('reset', '--hard', before);
        git('branch', '-D', 'p13/t3-ionto');
        await repo.refresher.refreshNow();
      }
    });

    test('T3: Interactive with From replays only the commits after From, onto Onto', async function () {
      this.timeout(90_000);
      const before = git('rev-parse', 'HEAD').trim();
      const ontoSha = sideBranch('p13/t3-fonto', 'p13/t3-fonto.txt', 'onto\n');
      write('p13/t3-fold.txt', 'old\n');
      git('add', '--', 'p13/t3-fold.txt');
      const left = commit('P13-T3 from: left behind');
      write('p13/t3-fnew.txt', 'new\n');
      git('add', '--', 'p13/t3-fnew.txt');
      const mine = commit('P13-T3 from: replayed');
      await repo.refresher.refreshNow();
      const view = rebaseView();
      try {
        const outcome = await reg.applyRebaseResult(repo, {
          options: { ...EMPTY_REBASE_OPTIONS, onto: 'p13/t3-fonto', from: left, interactive: true },
        });
        assert.ok(outcome.ok, outcome.message);
        const state = view.currentState;
        assert.ok(state, 'the editor did not open');
        assert.strictEqual(state.baseSha, ontoSha, 'the new base is Onto, not From');
        assert.deepStrictEqual(state.rows.map((r) => r.sha), [mine], 'only the commits after From');

        const started = await view.startRebase({ entries: [{ sha: mine, action: 'pick' }], forceAcknowledged: true });
        assert.ok(started.ok, started.error);
        assert.strictEqual(view.currentState?.outcome, 'completed');
        // `git rebase -i --onto <onto> <from>`: the commit after From sits on Onto,
        // and From's own commit is no longer on the branch.
        assert.strictEqual(git('rev-parse', 'HEAD^').trim(), ontoSha);
        assert.strictEqual(git('log', '-1', '--format=%s').trim(), 'P13-T3 from: replayed');
        assert.ok(!fs.existsSync(path.join(repoRoot, 'p13', 't3-fold.txt')), 'the commit before From came along');
      } finally {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        git('reset', '--hard', before);
        git('branch', '-D', 'p13/t3-fonto');
        await repo.refresher.refreshNow();
      }
    });

    test('T3: Interactive with nothing to replay says so, and opens no editor', async function () {
      this.timeout(60_000);
      // A branch one commit ahead: every commit here is already on it.
      sideBranch('p13/t3-iahead', 'p13/t3-iahead.txt', 'ahead\n');
      await repo.refresher.refreshNow();
      const view = rebaseView();
      const mark = view.debugTrail.length;
      try {
        const outcome = await reg.applyRebaseResult(repo, {
          options: { ...EMPTY_REBASE_OPTIONS, onto: 'p13/t3-iahead', interactive: true },
        });
        assert.ok(outcome.ok, 'nothing to do is not a failure');
        assert.match(outcome.message, /^Nothing to rebase: every commit on .+ is already on p13\/t3-iahead\.$/);
        assert.deepStrictEqual(outcome.commands, [], 'nothing ran');
        assert.deepStrictEqual(opensSince(view, mark), [], 'no editor opened');
      } finally {
        git('branch', '-D', 'p13/t3-iahead');
        await repo.refresher.refreshNow();
      }
    });

    test('T3: Interactive refuses, and says why, a merge or an unknown revision', async function () {
      this.timeout(60_000);
      const before = git('rev-parse', 'HEAD').trim();
      sideBranch('p13/t3-imerge', 'p13/t3-imerge.txt', 'merged\n');
      git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'merge', '--no-ff', '-m', 'P13-T3 a merge', 'p13/t3-imerge');
      await repo.refresher.refreshNow();
      const view = rebaseView();
      const mark = view.debugTrail.length;
      try {
        const merged = await reg.applyRebaseResult(repo, {
          options: { ...EMPTY_REBASE_OPTIONS, onto: before, interactive: true },
        });
        assert.strictEqual(merged.ok, false);
        assert.match(merged.message, /merge commits/);

        const unknown = await reg.applyRebaseResult(repo, {
          options: { ...EMPTY_REBASE_OPTIONS, onto: 'p13/no-such-branch', interactive: true },
        });
        assert.strictEqual(unknown.ok, false);
        assert.match(unknown.message, /p13\/no-such-branch.* is not a revision in this repository/);
        assert.deepStrictEqual(opensSince(view, mark), [], 'no editor opened');
      } finally {
        git('reset', '--hard', before);
        git('branch', '-D', 'p13/t3-imerge');
        await repo.refresher.refreshNow();
      }
    });

    test('T3: Reset Keep refuses rather than discarding local changes', async function () {
      this.timeout(90_000);
      const before = git('rev-parse', 'HEAD').trim();
      const rel = 'p13/t3-keep.txt';
      write(rel, 'v1\n');
      git('add', '--', rel);
      commit('P13-T3 keep target');
      // Dirty the very file the reset would have to rewrite: --keep must refuse.
      write(rel, 'v2 uncommitted\n');
      await waitForStatus((entries) => entries.some((e) => e.path === rel));

      const outcome = await reg.applyResetResult(repo, { ref: before, mode: 'keep' });
      assert.strictEqual(outcome.ok, false, 'Reset --keep must refuse here');
      assert.match(outcome.message, /refused/i);
      // Nothing was lost, and HEAD did not move.
      assert.strictEqual(read(rel), 'v2 uncommitted\n');
      assert.notStrictEqual(git('rev-parse', 'HEAD').trim(), before);

      // A hard reset from the same state does move, and is snapshotted.
      const p9 = core.debugRegistry.get('phase09') as {
        getStore(root: string): { list(): Array<{ label: string }> } | undefined;
      };
      const store = p9.getStore(repo.root)!;
      const snapsBefore = store.list().length;
      const hard = await withAutoConfirm('1', () =>
        reg.applyResetResult(repo, { ref: before, mode: 'hard' }),
      );
      assert.ok(hard.ok, hard.message);
      assert.strictEqual(git('rev-parse', 'HEAD').trim(), before);
      assert.ok(store.list().length > snapsBefore, 'a hard reset must snapshot first');
      assert.ok(store.list().some((s) => s.label === 'Before: reset'));
      await repo.refresher.refreshNow();
    });

    test('T3: a soft reset moves the branch and leaves everything else alone', async function () {
      this.timeout(90_000);
      const before = git('rev-parse', 'HEAD').trim();
      write('p13/t3-soft.txt', 'soft\n');
      git('add', '--', 'p13/t3-soft.txt');
      commit('P13-T3 soft target');

      const outcome = await reg.applyResetResult(repo, { ref: before, mode: 'soft' });
      assert.ok(outcome.ok, outcome.message);
      assert.strictEqual(git('rev-parse', 'HEAD').trim(), before);
      // Soft keeps the index: the file is still staged.
      assert.match(git('status', '--porcelain'), /A\s+p13\/t3-soft\.txt/);

      git('reset', '--hard', before);
      fs.rmSync(path.join(repoRoot, 'p13/t3-soft.txt'), { force: true });
      await repo.refresher.refreshNow();
    });

    test('T3: rollback of 2 of 5 files leaves the other 3 untouched', async function () {
      this.timeout(90_000);
      const baseline = git('rev-parse', 'HEAD').trim();
      // Three tracked files committed, then all three modified.
      for (const n of [1, 2, 3]) {
        write(`p13/t3-rb${n}.txt`, `v1-${n}\n`);
        git('add', '--', `p13/t3-rb${n}.txt`);
      }
      commit('P13-T3 rollback baseline');
      for (const n of [1, 2, 3]) write(`p13/t3-rb${n}.txt`, `v2-${n}\n`);
      // Plus a staged-new file and an untracked one — five in total.
      write('p13/t3-rb-added.txt', 'added\n');
      git('add', '--', 'p13/t3-rb-added.txt');
      write('p13/t3-rb-untracked.txt', 'untracked\n');
      await waitForStatus((entries) =>
        ['p13/t3-rb1.txt', 'p13/t3-rb-added.txt', 'p13/t3-rb-untracked.txt'].every((p) =>
          entries.some((e) => e.path === p),
        ),
      );

      const params = reg.buildRollbackParams(repo);
      const byPath = new Map(params.files.map((f) => [f.path, f]));
      assert.strictEqual(byPath.get('p13/t3-rb-added.txt')?.kind, 'added');
      assert.strictEqual(byPath.get('p13/t3-rb-untracked.txt')?.kind, 'untracked');
      assert.strictEqual(byPath.get('p13/t3-rb1.txt')?.kind, 'restore');

      const outcome = await reg.applyRollbackResult(repo, {
        paths: ['p13/t3-rb1.txt', 'p13/t3-rb2.txt'],
        deleteAddedLocalCopies: true,
      });
      assert.ok(outcome.ok, outcome.message);
      assert.strictEqual(read('p13/t3-rb1.txt'), 'v1-1\n', 'rolled back');
      assert.strictEqual(read('p13/t3-rb2.txt'), 'v1-2\n', 'rolled back');
      assert.strictEqual(read('p13/t3-rb3.txt'), 'v2-3\n', 'NOT selected — must be untouched');
      assert.strictEqual(read('p13/t3-rb-added.txt'), 'added\n', 'NOT selected — must survive');
      assert.strictEqual(read('p13/t3-rb-untracked.txt'), 'untracked\n', 'NOT selected');

      git('reset', '--hard', baseline);
      for (const rel of ['p13/t3-rb-added.txt', 'p13/t3-rb-untracked.txt']) {
        fs.rmSync(path.join(repoRoot, rel), { force: true });
      }
      await repo.refresher.refreshNow();
    });

    test('T3: added-file copies are deleted only when the box is ticked', async function () {
      this.timeout(90_000);
      const baseline = git('rev-parse', 'HEAD').trim();
      const addedRel = 'p13/t3-del-added.txt';
      const untrackedRel = 'p13/t3-del-untracked.txt';
      write(addedRel, 'staged new\n');
      git('add', '--', addedRel);
      write(untrackedRel, 'never tracked\n');
      await waitForStatus(
        (entries) =>
          entries.some((e) => e.path === addedRel) && entries.some((e) => e.path === untrackedRel),
      );

      // Unticked: unstaged, but the local copies stay on disk.
      const kept = await reg.applyRollbackResult(repo, {
        paths: [addedRel, untrackedRel],
        deleteAddedLocalCopies: false,
      });
      assert.ok(kept.ok, kept.message);
      assert.ok(fs.existsSync(path.join(repoRoot, addedRel)), 'unticked must keep the local copy');
      assert.ok(fs.existsSync(path.join(repoRoot, untrackedRel)));
      assert.match(git('status', '--porcelain'), new RegExp(`\\?\\?\\s+${addedRel}`));

      // Ticked: the same files go.
      await waitForStatus(
        (entries) =>
          entries.some((e) => e.path === addedRel) && entries.some((e) => e.path === untrackedRel),
      );
      const deleted = await reg.applyRollbackResult(repo, {
        paths: [addedRel, untrackedRel],
        deleteAddedLocalCopies: true,
      });
      assert.ok(deleted.ok, deleted.message);
      assert.ok(!fs.existsSync(path.join(repoRoot, addedRel)), 'ticked must delete the local copy');
      assert.ok(!fs.existsSync(path.join(repoRoot, untrackedRel)));

      git('reset', '--hard', baseline);
      await repo.refresher.refreshNow();
    });

    test('T3: the rollback preview diffs the worktree against HEAD', async function () {
      this.timeout(60_000);
      const baseline = git('rev-parse', 'HEAD').trim();
      const rel = 'p13/t3-preview.txt';
      write(rel, 'one\ntwo\nthree\n');
      git('add', '--', rel);
      commit('P13-T3 preview baseline');
      write(rel, 'one\nTWO!\nthree\n');
      await repo.refresher.refreshNow();

      const diff = await reg.rollbackFileDiff(repo, rel);
      assert.strictEqual(diff.wholeFileOnly, false);
      assert.strictEqual(diff.originalText, 'one\ntwo\nthree\n');
      assert.strictEqual(diff.modifiedText, 'one\nTWO!\nthree\n');
      assert.ok(diff.changes.length > 0, 'expected at least one line change');

      // A file with nothing in HEAD has no line diff to show.
      write('p13/t3-preview-new.txt', 'brand new\n');
      const newDiff = await reg.rollbackFileDiff(repo, 'p13/t3-preview-new.txt');
      assert.strictEqual(newDiff.wholeFileOnly, true);

      git('reset', '--hard', baseline);
      fs.rmSync(path.join(repoRoot, 'p13/t3-preview-new.txt'), { force: true });
      await repo.refresher.refreshNow();
    });
  });

  // ---- P13-T4 · Cherry-pick · Stash · Unstash · Patch · Clone · Remotes -----

  suite('T4 more dialogs', () => {
    const write = (rel: string, content: string): void => {
      const abs = path.join(repoRoot, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    };
    const read = (rel: string): string => fs.readFileSync(path.join(repoRoot, rel), 'utf8');
    const commit = (subject: string): string => {
      git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', subject);
      return git('rev-parse', 'HEAD').trim();
    };

    suiteTeardown(async function () {
      this.timeout(60_000);
      for (const abort of [['cherry-pick', '--abort'], ['am', '--abort']]) {
        try {
          git(...abort);
        } catch {
          /* not in that state */
        }
      }
      try {
        git('stash', 'clear');
      } catch {
        /* nothing stashed */
      }
      await repo.refresher.refreshNow();
    });

    test('T4: cherry-pick -x appends the source line', async function () {
      this.timeout(90_000);
      const baseline = git('rev-parse', 'HEAD').trim();
      git('checkout', '-b', 'p13/t4-source');
      write('p13/t4-pick.txt', 'picked content\n');
      git('add', '--', 'p13/t4-pick.txt');
      const source = commit('P13-T4 pick me');
      git('checkout', branch);
      await repo.refresher.refreshNow();

      const params = await reg.buildCherryPickParams(repo, [source]);
      assert.strictEqual(params.commits.length, 1);
      assert.strictEqual(params.commits[0]?.sha, source);
      assert.strictEqual(params.commits[0]?.parentCount, 1);

      const outcome = await reg.applyCherryPickResult(repo, {
        options: { shas: [source], recordOrigin: true, noCommit: false, mainline: 0 },
      });
      assert.ok(outcome.ok, outcome.message);
      assert.deepStrictEqual(outcome.commands[0], ['cherry-pick', '-x', source]);
      const body = git('log', '-1', '--format=%B');
      assert.match(body, /cherry picked from commit/, 'the -x source line must be in the message');
      assert.match(body, new RegExp(source));
      assert.strictEqual(read('p13/t4-pick.txt'), 'picked content\n');

      git('reset', '--hard', baseline);
      git('branch', '-D', 'p13/t4-source');
      await repo.refresher.refreshNow();
    });

    test('T4: cherry-pick --no-commit stages without committing', async function () {
      this.timeout(90_000);
      const baseline = git('rev-parse', 'HEAD').trim();
      git('checkout', '-b', 'p13/t4-source2');
      write('p13/t4-nocommit.txt', 'staged only\n');
      git('add', '--', 'p13/t4-nocommit.txt');
      const source = commit('P13-T4 no-commit source');
      git('checkout', branch);
      await repo.refresher.refreshNow();

      const outcome = await reg.applyCherryPickResult(repo, {
        options: { shas: [source], recordOrigin: true, noCommit: true, mainline: 0 },
      });
      assert.ok(outcome.ok, outcome.message);
      // -x is dropped when no commit is created to carry it.
      assert.deepStrictEqual(outcome.commands[0], ['cherry-pick', '--no-commit', source]);
      assert.strictEqual(git('rev-parse', 'HEAD').trim(), baseline, 'must not commit');
      assert.match(git('status', '--porcelain'), /A\s+p13\/t4-nocommit\.txt/);

      git('reset', '--hard', baseline);
      fs.rmSync(path.join(repoRoot, 'p13/t4-nocommit.txt'), { force: true });
      git('branch', '-D', 'p13/t4-source2');
      await repo.refresher.refreshNow();
    });

    test('T4: stash --keep-index leaves the staged half applied', async function () {
      this.timeout(90_000);
      const baseline = git('rev-parse', 'HEAD').trim();
      write('p13/t4-stash.txt', 'v1\n');
      git('add', '--', 'p13/t4-stash.txt');
      commit('P13-T4 stash baseline');
      // One staged edit and one unstaged edit of the same file.
      write('p13/t4-stash.txt', 'v2 staged\n');
      git('add', '--', 'p13/t4-stash.txt');
      write('p13/t4-stash.txt', 'v3 unstaged\n');
      await waitForStatus((entries) => entries.some((e) => e.path === 'p13/t4-stash.txt'));

      const params = reg.buildStashParams(repo);
      assert.ok(params.dirtyCount > 0);

      const outcome = await reg.applyStashResult(repo, {
        options: {
          message: 'P13-T4 keep-index',
          keepIndex: true,
          includeUntracked: false,
          all: false,
          staged: false,
          paths: [],
        },
      });
      assert.ok(outcome.ok, outcome.message);
      assert.deepStrictEqual(outcome.commands[0], [
        'stash',
        'push',
        '--keep-index',
        '-m',
        'P13-T4 keep-index',
      ]);
      // --keep-index: the staged content stays on disk, the unstaged edit does not.
      assert.strictEqual(read('p13/t4-stash.txt'), 'v2 staged\n');
      assert.match(git('status', '--porcelain'), /M\s+p13\/t4-stash\.txt/);

      git('reset', '--hard', baseline);
      git('stash', 'clear');
      await repo.refresher.refreshNow();
    });

    test('T4: unstash restores the files it listed, and pop removes the entry', async function () {
      this.timeout(90_000);
      const baseline = git('rev-parse', 'HEAD').trim();
      write('p13/t4-unstash.txt', 'v1\n');
      git('add', '--', 'p13/t4-unstash.txt');
      commit('P13-T4 unstash baseline');
      write('p13/t4-unstash.txt', 'v2 stashed away\n');
      await waitForStatus((entries) => entries.some((e) => e.path === 'p13/t4-unstash.txt'));

      await reg.applyStashResult(repo, {
        options: {
          message: 'P13-T4 unstash me',
          keepIndex: false,
          includeUntracked: false,
          all: false,
          staged: false,
          paths: [],
        },
      });
      await repo.refresher.refreshNow();
      await waitFor(() => repo.model.snapshot.stashes.length > 0, 20_000);
      assert.strictEqual(read('p13/t4-unstash.txt'), 'v1\n', 'stash reverted the worktree');

      const params = reg.buildUnstashParams(repo);
      assert.ok(params.entries.length > 0, 'the stash entry must be listed');
      const files = await reg.unstashFiles(repo, 0);
      assert.deepStrictEqual(
        files.map((f) => f.path),
        ['p13/t4-unstash.txt'],
      );

      const outcome = await reg.applyUnstashResult(repo, {
        index: 0,
        pop: true,
        reinstateIndex: false,
        changelistId: '',
      });
      assert.ok(outcome.ok, outcome.message);
      assert.deepStrictEqual(outcome.commands[0], ['stash', 'pop', 'stash@{0}']);
      assert.strictEqual(read('p13/t4-unstash.txt'), 'v2 stashed away\n');
      await repo.refresher.refreshNow();
      await waitFor(() => repo.model.snapshot.stashes.length === 0, 20_000);

      git('reset', '--hard', baseline);
      await repo.refresher.refreshNow();
    });

    test('T4: apply-patch reverse undoes a previously applied patch', async function () {
      this.timeout(90_000);
      const baseline = git('rev-parse', 'HEAD').trim();
      const rel = 'p13/t4-patch.txt';
      write(rel, 'one\ntwo\nthree\n');
      git('add', '--', rel);
      commit('P13-T4 patch baseline');

      // Build a real patch from a change, then reset back to the baseline.
      write(rel, 'one\nTWO PATCHED\nthree\n');
      const patchText = git('diff', '--', rel);
      const patchPath = path.join(tmpDir, 't4.patch');
      fs.writeFileSync(patchPath, patchText);
      git('checkout', '--', rel);
      await repo.refresher.refreshNow();

      // The pre-apply summary is what the dialog shows before anything runs.
      const params = reg.buildPatchParams(repo, patchPath);
      assert.strictEqual(params.error, undefined, params.error);
      assert.strictEqual(params.summary.length, 1);
      assert.strictEqual(params.summary[0]?.relPath, rel);
      assert.ok((params.summary[0]?.hunks ?? 0) > 0);
      assert.strictEqual(params.summary[0]?.missing, false);
      assert.strictEqual(params.isMailbox, false);

      const applied = await reg.applyPatchResult(repo, {
        patchPath,
        threeWay: true,
        reverse: false,
        pDepth: 1,
        whitespaceFix: false,
        contentOnly: false,
      });
      assert.ok(applied.ok, applied.message);
      assert.strictEqual(read(rel), 'one\nTWO PATCHED\nthree\n');

      const reversed = await reg.applyPatchResult(repo, {
        patchPath,
        threeWay: true,
        reverse: true,
        pDepth: 1,
        whitespaceFix: false,
        contentOnly: false,
      });
      assert.ok(reversed.ok, reversed.message);
      assert.strictEqual(read(rel), 'one\ntwo\nthree\n', 'reverse must undo the patch');

      git('reset', '--hard', baseline);
      fs.rmSync(patchPath, { force: true });
      await repo.refresher.refreshNow();
    });

    test('T4: a patch touching a missing file is flagged before applying', function () {
      this.timeout(60_000);
      const patchPath = path.join(tmpDir, 't4-missing.patch');
      fs.writeFileSync(
        patchPath,
        [
          'diff --git a/p13/never-here.txt b/p13/never-here.txt',
          'index 1111111..2222222 100644',
          '--- a/p13/never-here.txt',
          '+++ b/p13/never-here.txt',
          '@@ -1 +1 @@',
          '-old',
          '+new',
          '',
        ].join('\n'),
      );
      const params = reg.buildPatchParams(repo, patchPath);
      assert.strictEqual(params.summary.length, 1);
      assert.strictEqual(params.summary[0]?.missing, true, 'must warn about the missing file');
      fs.rmSync(patchPath, { force: true });
    });

    test('T4: cloning into a non-empty directory is blocked with a reason', async function () {
      this.timeout(120_000);
      const busy = path.join(tmpDir, 'busy-target');
      fs.mkdirSync(busy, { recursive: true });
      fs.writeFileSync(path.join(busy, 'occupied.txt'), 'in the way\n');
      const check = reg.checkCloneDirectory(busy);
      assert.strictEqual(check.ok, false);
      assert.match(check.reason ?? '', /not empty/i);

      const blocked = await reg.applyCloneResult({
        options: {
          url: bareUrl,
          directory: busy,
          recursiveSubmodules: false,
          depth: 0,
          branch: '',
        },
        openAfter: 'none',
      });
      assert.strictEqual(blocked.ok, false);
      assert.match(blocked.message, /not empty/i);

      // A fresh directory clones for real — from the local bare repo, no network.
      const fresh = path.join(tmpDir, 'clone-target');
      assert.strictEqual(reg.checkCloneDirectory(fresh).ok, true);
      const cloned = await reg.applyCloneResult({
        options: {
          url: bareUrl,
          directory: fresh,
          recursiveSubmodules: false,
          depth: 0,
          branch: '',
        },
        openAfter: 'none',
      });
      assert.ok(cloned.ok, cloned.message);
      assert.ok(fs.existsSync(path.join(fresh, '.git')), 'the clone must exist on disk');
      try {
        // A clone's pack files are read-only on Windows; the suite teardown
        // removes the whole temp tree anyway, so a leftover must never mask a
        // real assertion failure (the same policy as P12's bare-repo cleanup).
        fs.rmSync(fresh, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        /* best effort */
      }
    });

    test('T4: Manage Remotes add → prune → remove round-trips', async function () {
      this.timeout(90_000);
      const handlers = reg.remotesHandlers(repo);
      const before = await reg.listRemoteRows(repo);
      assert.ok(
        before.some((r) => r.name === REMOTE),
        'the suite remote should be listed',
      );
      // An empty push URL means "same as fetch" and must not echo the fetch URL.
      assert.strictEqual(before.find((r) => r.name === REMOTE)?.pushUrl, '');

      const added = (await handlers[REMOTES_METHODS.save]!({
        after: { name: 'p13extra', fetchUrl: bareUrl, pushUrl: '' },
      })) as { ok: boolean; remotes: Array<{ name: string; fetchUrl: string }> };
      assert.ok(added.ok);
      assert.ok(added.remotes.some((r) => r.name === 'p13extra'));
      assert.strictEqual(git('remote', 'get-url', 'p13extra').trim(), bareUrl);

      // Editing the fetch URL of an existing remote.
      const edited = (await handlers[REMOTES_METHODS.save]!({
        before: { name: 'p13extra', fetchUrl: bareUrl, pushUrl: '' },
        after: { name: 'p13renamed', fetchUrl: bareUrl, pushUrl: bareUrl },
      })) as { ok: boolean; remotes: Array<{ name: string; pushUrl: string }> };
      assert.ok(edited.ok);
      assert.ok(edited.remotes.some((r) => r.name === 'p13renamed'));

      const pruned = (await handlers[REMOTES_METHODS.prune]!({ name: 'p13renamed' })) as {
        ok: boolean;
      };
      assert.ok(pruned.ok);

      const removed = (await withAutoConfirm('1', async () => {
        return await handlers[REMOTES_METHODS.remove]!({ name: 'p13renamed' });
      })) as { ok: boolean; remotes: Array<{ name: string }> };
      assert.ok(removed.ok);
      assert.ok(!removed.remotes.some((r) => r.name === 'p13renamed'));
      assert.ok(
        removed.remotes.some((r) => r.name === REMOTE),
        'removing one remote must not disturb the others',
      );
    });

    test('T4: a duplicate remote name is refused before git sees it', async () => {
      const handlers = reg.remotesHandlers(repo);
      const res = (await handlers[REMOTES_METHODS.save]!({
        after: { name: REMOTE, fetchUrl: bareUrl, pushUrl: '' },
      })) as { ok: boolean; message?: string };
      assert.strictEqual(res.ok, false);
      assert.match(res.message ?? '', /already exists/);
    });
  });

  // ---- P13-T6 · Worktree management ----------------------------------------

  suite('T6 worktrees', () => {
    let wtPath: string;
    let wtBranch: string;

    suiteSetup(function () {
      this.timeout(30_000);
      wtBranch = 'p13/t6-wt';
      wtPath = path.join(tmpDir, 'wt-linked').replace(/\\/g, '/');
    });

    suiteTeardown(function () {
      this.timeout(60_000);
      // Never leave a linked worktree registered against the shared fixture.
      try {
        git('worktree', 'remove', '--force', wtPath);
      } catch {
        /* already gone */
      }
      try {
        git('worktree', 'prune');
      } catch {
        /* nothing to prune */
      }
      try {
        git('branch', '-D', wtBranch);
      } catch {
        /* already gone */
      }
    });

    test('T6: the main worktree is listed first and marked as main', async function () {
      this.timeout(60_000);
      const service = reg.worktrees.serviceFor(repo);
      const list = await service.list();
      assert.ok(list.length >= 1);
      assert.strictEqual(list[0]?.isMain, true);
      assert.strictEqual(
        list[0]?.path.replace(/\\/g, '/').toLowerCase(),
        repo.root.replace(/\\/g, '/').toLowerCase(),
      );
      assert.strictEqual(list[0]?.branch, branch);
    });

    test('T6: create a worktree from a new branch, see it listed, then remove it', async function () {
      this.timeout(120_000);
      const service = reg.worktrees.serviceFor(repo);

      const created = await reg.worktrees.applyNewWorktreeResult(repo, {
        options: {
          path: wtPath,
          mode: 'new',
          ref: branch,
          newBranch: wtBranch,
          noCheckout: false,
          force: false,
        },
        // Never actually open a window from a test.
        openInNewWindow: false,
      });
      assert.ok(created.ok, created.message);
      assert.ok(fs.existsSync(path.join(wtPath, '.git')), 'the worktree must exist on disk');

      const listed = await service.list();
      const mine = listed.find((w) => w.path.replace(/\\/g, '/').toLowerCase() === wtPath.toLowerCase());
      assert.ok(mine, `worktree not listed: ${JSON.stringify(listed.map((w) => w.path))}`);
      assert.strictEqual(mine.branch, wtBranch);
      assert.strictEqual(mine.isMain, false);
      assert.strictEqual(mine.locked, false);
      assert.strictEqual(mine.detached, false);

      // Lock / unlock round-trips through the porcelain flags.
      assert.ok((await service.lock(wtPath, 'p13 test lock')).ok);
      const locked = (await service.list()).find(
        (w) => w.path.replace(/\\/g, '/').toLowerCase() === wtPath.toLowerCase(),
      );
      assert.strictEqual(locked?.locked, true);
      assert.strictEqual(locked?.lockReason, 'p13 test lock');

      assert.ok((await service.unlock(wtPath)).ok);
      const unlocked = (await service.list()).find(
        (w) => w.path.replace(/\\/g, '/').toLowerCase() === wtPath.toLowerCase(),
      );
      assert.strictEqual(unlocked?.locked, false);

      const removed = await service.remove(wtPath);
      assert.ok(removed.ok, removed.message);
      assert.ok(!fs.existsSync(wtPath), 'the directory must be gone');
      const after = await service.list();
      assert.ok(
        !after.some((w) => w.path.replace(/\\/g, '/').toLowerCase() === wtPath.toLowerCase()),
        'the worktree must no longer be listed',
      );
    });

    test('POST-P14k: the Git tool window pane lists the same worktrees, per repository', async function () {
      this.timeout(120_000);
      // JetBrains keeps this list in the Git tool window, so the pane bridge
      // is what the user actually sees now. It must agree with the service the
      // (hidden) tree view used, and it must group by repository.
      const logView = (
        core.debugRegistry.get('phase04') as { logView: { worktreesBridge: WorktreesBridgeShape } }
      ).logView;
      const panePath = path.join(tmpDir, 'wt-pane').replace(/\\/g, '/');
      const paneBranch = 'p14k/pane-wt';
      const service = reg.worktrees.serviceFor(repo);
      const created = await service.add({
        path: panePath,
        mode: 'new',
        ref: branch,
        newBranch: paneBranch,
        noCheckout: false,
        force: false,
      });
      assert.ok(created.ok, created.message);
      try {
        const state = await logView.worktreesBridge.buildState();
        const group = state.repos.find(
          (r) => r.root.replace(/\\/g, '/').toLowerCase() === repo.root.replace(/\\/g, '/').toLowerCase(),
        );
        assert.ok(group, `no group for ${repo.root}: ${JSON.stringify(state.repos.map((r) => r.root))}`);
        const mine = group.worktrees.find(
          (w) => w.path.replace(/\\/g, '/').toLowerCase() === panePath.toLowerCase(),
        );
        assert.ok(mine, `pane did not list the worktree: ${JSON.stringify(group.worktrees.map((w) => w.path))}`);
        assert.strictEqual(mine.branch, paneBranch);
        assert.strictEqual(mine.isMain, false);
        // The main worktree is always row one, which is what the pane relies on
        // to disable Remove on it.
        assert.strictEqual(group.worktrees[0]?.isMain, true);

        // A row acted on after the list moved is dropped, not misapplied — the
        // pane holds paths, never live handles.
        await logView.worktreesBridge.dispatch({
          action: 'remove',
          repoRoot: repo.root,
          path: path.join(tmpDir, 'wt-never-existed').replace(/\\/g, '/'),
        });
        assert.ok(fs.existsSync(panePath), 'a stale row must not remove a live worktree');
      } finally {
        await service.remove(panePath, true);
        try {
          git('branch', '-D', paneBranch);
        } catch {
          /* already gone */
        }
      }
    });

    test('T6: removing a dirty worktree is refused with git’s own reason', async function () {
      this.timeout(120_000);
      const service = reg.worktrees.serviceFor(repo);
      const dirtyPath = path.join(tmpDir, 'wt-dirty').replace(/\\/g, '/');
      const created = await service.add({
        path: dirtyPath,
        mode: 'new',
        ref: branch,
        newBranch: 'p13/t6-dirty',
        noCheckout: false,
        force: false,
      });
      assert.ok(created.ok, created.message);
      try {
        fs.writeFileSync(path.join(dirtyPath, 'uncommitted.txt'), 'not committed\n');

        const refused = await service.remove(dirtyPath);
        assert.strictEqual(refused.ok, false, 'a dirty worktree must not be removed silently');
        assert.match(
          refused.message,
          /contains modified or untracked files|use --force/i,
          `expected git's reason, got: ${refused.message}`,
        );
        assert.ok(fs.existsSync(dirtyPath), 'the refused removal must leave it in place');

        // --force is the escape hatch, and it is explicit.
        const forced = await service.remove(dirtyPath, true);
        assert.ok(forced.ok, forced.message);
        assert.ok(!fs.existsSync(dirtyPath));
      } finally {
        try {
          git('worktree', 'remove', '--force', dirtyPath);
        } catch {
          /* already removed */
        }
        try {
          git('branch', '-D', 'p13/t6-dirty');
        } catch {
          /* already gone */
        }
      }
    });

    test('T6: prune clears a worktree whose directory vanished', async function () {
      this.timeout(120_000);
      const service = reg.worktrees.serviceFor(repo);
      const gonePath = path.join(tmpDir, 'wt-gone').replace(/\\/g, '/');
      assert.ok(
        (
          await service.add({
            path: gonePath,
            mode: 'new',
            ref: branch,
            newBranch: 'p13/t6-gone',
            noCheckout: false,
            force: false,
          })
        ).ok,
      );
      // Delete the directory behind git's back — the record becomes prunable.
      fs.rmSync(gonePath, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

      const stale = (await service.list()).find(
        (w) => w.path.replace(/\\/g, '/').toLowerCase() === gonePath.toLowerCase(),
      );
      assert.ok(stale, 'the stale record should still be listed before pruning');
      assert.strictEqual(stale.prunable, true);

      assert.ok((await service.prune()).ok);
      const after = await service.list();
      assert.ok(
        !after.some((w) => w.path.replace(/\\/g, '/').toLowerCase() === gonePath.toLowerCase()),
        'prune must drop the stale record',
      );
      try {
        git('branch', '-D', 'p13/t6-gone');
      } catch {
        /* already gone */
      }
    });

    test('T6: the dialog params seed the branch and a sibling path', function () {
      const params = reg.worktrees.buildNewWorktreeParams(repo, branch);
      assert.strictEqual(params.seedBranch, branch);
      assert.ok(params.branches.includes(branch));
      assert.match(params.defaultPath.replace(/\\/g, '/'), new RegExp(`-${branch}$`));
    });

    test('T6: the tree view lists a row per worktree', async function () {
      this.timeout(60_000);
      const nodes = await reg.worktrees.provider.getChildren();
      assert.ok(nodes.length >= 1);
      const mainNode = nodes.find((n) => n.info.isMain && n.repo.root === repo.root);
      assert.ok(mainNode, 'the main worktree should have a row');
      const item = reg.worktrees.provider.getTreeItem(mainNode);
      assert.strictEqual(item.label, branch);
      // POST-P14cd: Geet's own address, unmarked: no extension marks the row
      // as the folder on disk.
      assert.strictEqual(item.resourceUri?.scheme, 'geet-row');
      assert.strictEqual(item.resourceUri?.authority, 'worktree');
      assert.strictEqual(item.resourceUri?.query, '');
      assert.ok(String(item.contextValue).includes('main'));
      // Leaf rows only — worktrees do not nest.
      assert.deepStrictEqual(await reg.worktrees.provider.getChildren(mainNode), []);
    });
  });
});
