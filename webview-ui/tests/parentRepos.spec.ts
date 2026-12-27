import { expect, test, type Page } from '@playwright/test';
import { mockBranchesHostScript } from './mockBranchesHost';
import { mockCommitHostScript } from './mockCommitHost';
import { mockHistoryHostScript } from './mockHistoryHost';
import { mockLogHostScript } from './mockLogHost';

/**
 * POST-P14fg — a panel with no repository, opened in a folder that is inside
 * one: each says which repository, and its button opens it. The four panels'
 * own mock hosts answer, with every repository taken away and
 * `parentRepos/*` answered here (`window.__parents`).
 */

const HOME = 'C:\\Users\\ada';

/** Runs after a panel's mock host: its first answers are laid over with `patch`. */
const withoutRepos = (patch: Record<string, unknown>, parents: unknown): string => `
(() => {
  const PATCH = ${JSON.stringify(patch)};
  window.__parents = ${JSON.stringify(parents)};
  window.__parentCalls = [];
  const asked = new Map();
  const send = window.postMessage.bind(window);
  window.postMessage = (msg, ...rest) => {
    const over = msg && msg.kind === 'res' ? PATCH[asked.get(msg.id)] : undefined;
    send(over ? { ...msg, result: { ...msg.result, ...over } } : msg, ...rest);
  };
  const real = window.acquireVsCodeApi();
  window.acquireVsCodeApi = () => ({
    ...real,
    postMessage(msg) {
      if (msg && msg.kind === 'req') asked.set(msg.id, msg.method);
      if (!msg || !String(msg.method).startsWith('parentRepos/')) return real.postMessage(msg);
      window.__parentCalls.push(msg.method);
      if (msg.method === 'parentRepos/state') send({ v: 1, id: msg.id, kind: 'res', result: window.__parents }, '*');
      else send({ v: 1, id: msg.id, kind: 'res', result: null }, '*');
    },
  });
  window.__parentsChange = (params) => send({ v: 1, id: 'p' + Math.random(), kind: 'evt', method: 'parentRepos/changed', params }, '*');
})();`;

const PANELS = [
  { name: 'Commit', url: '/commit.html', host: mockCommitHostScript, patch: { 'commit/init': { repos: [] } } },
  { name: 'Branches', url: '/branches.html', host: mockBranchesHostScript, patch: { 'branches/init': { repos: [] } } },
  {
    name: 'History',
    url: '/history.html',
    host: `window.__mockHistory = { repo: null, message: 'No Git repository is open.' };${mockHistoryHostScript}`,
    patch: {},
  },
  { name: 'Log', url: '/log.html', host: mockLogHostScript, patch: { 'log/init': { repoRoot: '', roots: [] } } },
];

async function open(page: Page, panel: (typeof PANELS)[number], parents: unknown): Promise<void> {
  await page.addInitScript(panel.host);
  await page.addInitScript(withoutRepos(panel.patch, parents));
  await page.goto(panel.url);
}
const calls = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __parentCalls: string[] }).__parentCalls);
const change = (page: Page, params: unknown): Promise<void> =>
  page.evaluate((p) => (window as unknown as { __parentsChange: (p: unknown) => void }).__parentsChange(p), params);

for (const panel of PANELS) {
  test(`${panel.name}: names the repository the folder is in, and opens it when told to`, async ({ page }) => {
    await open(page, panel, { waiting: [HOME], opening: [] });
    const notice = page.getByTestId('parent-repos');
    await expect(notice).toContainText('The open folder is inside a Git repository:');
    await expect(notice).toContainText(HOME);
    // Nothing is opened by looking at it.
    expect(await calls(page)).not.toContain('parentRepos/open');
    await notice.getByRole('button', { name: 'Open Repository' }).click();
    await expect.poll(() => calls(page)).toContain('parentRepos/open');
    // The first status of a large one takes a while: the panel says so.
    await change(page, { waiting: [], opening: [HOME] });
    await expect(page.getByTestId('parent-repos-opening')).toContainText('Opening the repository…');
    await expect(notice).toHaveCount(0);
  });
}

test('Log: nothing is loading, and a low panel shows the notice from its first line', async ({ page }) => {
  await page.setViewportSize({ width: 950, height: 250 });
  await open(page, PANELS[3]!, { waiting: [HOME], opening: [] });
  const first = page.getByText('The open folder is inside a Git repository:');
  await expect(first).toBeVisible();
  await expect(page.getByTestId('skeleton-row')).toHaveCount(0);
  await expect(page.getByTestId('log-status')).toHaveText('No repository open');
  const pane = (await page.getByTestId('log-no-repo').boundingBox())!;
  expect((await first.boundingBox())!.y).toBeGreaterThanOrEqual(pane.y);
  // The rest is a scroll away.
  const link = page.getByRole('button', { name: 'Change this' });
  await link.scrollIntoViewIfNeeded();
  await expect(link).toBeInViewport();
});

test('Log: with none above either, it says there is no repository', async ({ page }) => {
  await open(page, PANELS[3]!, { waiting: [], opening: [] });
  await expect(page.getByTestId('log-no-repo')).toHaveText('No Git repository in this workspace.');
  await expect(page.getByTestId('skeleton-row')).toHaveCount(0);
});

test('the setting is a click away, and the button takes the keyboard', async ({ page }) => {
  await open(page, PANELS[1]!, { waiting: [HOME], opening: [] });
  await page.getByRole('button', { name: 'Open Repository' }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => calls(page)).toContain('parentRepos/open');
  await page.getByRole('button', { name: 'Change this' }).click();
  await expect.poll(() => calls(page)).toContain('parentRepos/settings');
});

test('several are named each, a long path wrapping inside a narrow panel', async ({ page }) => {
  await page.setViewportSize({ width: 220, height: 600 });
  const long = '/home/ada/work/a-very-long-folder-name-without-any-space-in-it/monorepo';
  await open(page, PANELS[1]!, { waiting: [HOME, long], opening: [] });
  await expect(page.getByTestId('parent-repos')).toContainText('The open folders are inside Git repositories:');
  await expect(page.getByRole('button', { name: 'Open Repositories' })).toBeVisible();
  const path = page.locator('.gt-parent-repos-path').nth(1);
  await expect(path).toHaveText(long);
  const box = (await path.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(220);
});

test('with none above, the panels say what they said before', async ({ page }) => {
  await open(page, PANELS[1]!, { waiting: [], opening: [] });
  await expect(page.getByText('No Git repository in this workspace.')).toBeVisible();
  await expect(page.getByTestId('parent-repos')).toHaveCount(0);
  // One found later, a folder added to the window, shows without asking again.
  await change(page, { waiting: [HOME], opening: [] });
  await expect(page.getByTestId('parent-repos')).toContainText(HOME);
});
