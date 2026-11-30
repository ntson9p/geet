import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs';
import { runTests } from '@vscode/test-electron';
import { FixtureRepo } from '../fixtures/fixtureRepo';

/**
 * Integration entry point: downloads a stable VS Code build and opens a
 * multi-root workspace of five FixtureRepo repos (P0-T7 discovery acceptance),
 * then runs the mocha suite in test/integration/suite. Repos are claimed per
 * suite — A→P1, B→P2/P7/P9, C→P3/P11, D+E→multiRoot — because the suites share
 * one window and cross-suite dirt cascades into false failures.
 * Executed from out/test/integration/runTests.js (tsc -p tsconfig.integration.json).
 */
async function main(): Promise<void> {
  // When launched from a terminal inside VS Code (or any Electron app), this
  // inherited flag makes the downloaded VS Code run as plain Node and try to
  // require() the workspace path. Scrub it before test-electron spawns.
  delete process.env.ELECTRON_RUN_AS_NODE;

  // out/test/integration → repo root
  const extensionDevelopmentPath = path.resolve(__dirname, '../../..');
  const extensionTestsPath = path.resolve(__dirname, './suite/index');

  const repoA = FixtureRepo.create({ prefix: 'geet-ws-repoA-' });
  repoA.commit('initial', { 'README.md': '# repoA\n', 'src/a.ts': 'export const a = 1;\n' });
  const repoB = FixtureRepo.create({ prefix: 'geet-ws-repoB-' });
  repoB.commit('initial', { 'README.md': '# repoB\n' });
  // repoC belongs to the Phase 3 commit-lifecycle suite.
  const repoC = FixtureRepo.create({ prefix: 'geet-ws-repoC-' });
  repoC.commit('initial', { 'README.md': '# repoC\n', 'src/code.ts': 'export const one = 1;\n' });
  // repoD/repoE belong to the multi-root commit suite, which needs two repos
  // dirty at once and commits in both. Borrowing A/B/C for that would leave
  // commits behind in repos three other suites assert against.
  const repoD = FixtureRepo.create({ prefix: 'geet-ws-repoD-' });
  repoD.commit('initial', { 'README.md': '# repoD\n', 'src/d.ts': 'export const d = 1;\n' });
  const repoE = FixtureRepo.create({ prefix: 'geet-ws-repoE-' });
  repoE.commit('initial', { 'README.md': '# repoE\n', 'src/e.ts': 'export const e = 1;\n' });

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'geet-itest-'));
  const workspaceFile = path.join(scratch, 'geet-itest.code-workspace');
  fs.writeFileSync(
    workspaceFile,
    JSON.stringify(
      {
        folders: [
          { path: repoA.root },
          { path: repoB.root },
          { path: repoC.root },
          { path: repoD.root },
          { path: repoE.root },
        ],
        settings: {
          // POST-P14dl: nothing starts ticked by default now. The suites were
          // written for the rule before it (tracked changes ticked, new
          // untracked files not) and commit what it ticks, so they keep it.
          'geet.commit.autoTick': 'tracked',
          // POST-P14dm: a conflicted file opens in the connected merge editor by
          // default, which is a webview. The merge suites drive the three real
          // editors through the editor API (decorations, CodeLenses, documents),
          // so they keep those (`separate`, POST-P14dn); the connected editor has
          // tests that ask for it.
          'geet.merge.editor': 'separate',
          // POST-P14dp: the suites set their scenes up with git run outside Geet,
          // resets that drop a test's own commits among them, which the lost-work
          // warning rightly reports. Those are not a user's losses, and its words
          // would stand among what the suites read back from the notifications;
          // P9's suite, which tests the warning, turns it on.
          'geet.localHistory.warnAfterExternalLoss': false,
        },
      },
      null,
      2,
    ),
  );

  try {
    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: [
        workspaceFile,
        '--disable-workspace-trust',
        '--skip-welcome',
        '--skip-release-notes',
      ],
      extensionTestsEnv: {
        GEET_TEST: '1',
        GEET_TEST_AUTOCONFIRM: '1',
        GEET_TEST_REPO_A: repoA.root,
        GEET_TEST_REPO_B: repoB.root,
        GEET_TEST_REPO_C: repoC.root,
        GEET_TEST_REPO_D: repoD.root,
        GEET_TEST_REPO_E: repoE.root,
        // Local-iteration filter (mocha grep on suite/test titles). The full
        // suite remains the gate; this only narrows ad-hoc runs.
        ...(process.env['GEET_TEST_ONLY'] ? { GEET_TEST_ONLY: process.env['GEET_TEST_ONLY'] } : {}),
      },
    });
  } finally {
    repoA.dispose();
    repoB.dispose();
    repoC.dispose();
    repoD.dispose();
    repoE.dispose();
    try {
      fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // Windows AV/file locks — scratch dir in tmp, safe to leave behind.
    }
  }
}

main().catch((err: unknown) => {
  console.error('Integration tests failed:', err);
  process.exitCode = 1;
});
