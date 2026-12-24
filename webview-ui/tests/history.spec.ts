import { expect, test, type Page } from '@playwright/test';
import { mockHistoryHostScript } from './mockHistoryHost';

/**
 * POST-P14en — the side bar's History panel against its mock host
 * (`mockHistoryHost.ts`): one branch's first parents, the divider where its own
 * commits end, what unfolds under a row, and what the page asks the host for.
 */

interface PostedMsg {
  kind: string;
  method?: string;
  params?: Record<string, unknown>;
}

const S = (n: number): string => n.toString(16).padStart(40, '0');
const row = (page: Page, id: string) => page.locator(`[data-row-id="${id}"]`);
const commitRow = (page: Page, n: number) => row(page, `c:${S(n)}`);

async function openHistory(page: Page, opts: { state?: Record<string, unknown>; total?: number } = {}): Promise<void> {
  if (opts.state !== undefined) await page.addInitScript(`window.__mockHistory = ${JSON.stringify(opts.state)};`);
  if (opts.total !== undefined) await page.addInitScript(`window.__mockHistoryTotal = ${opts.total};`);
  await page.addInitScript(mockHistoryHostScript);
  await page.goto('/history.html');
}

async function posted(page: Page): Promise<PostedMsg[]> {
  return (await page.evaluate(() => (window as unknown as { __postedMessages?: unknown[] }).__postedMessages ?? [])) as PostedMsg[];
}

async function runs(page: Page): Promise<unknown[]> {
  return (await posted(page)).filter((m) => m.method === 'history/run').map((m) => m.params?.['run']);
}

/** The rows on screen, top to bottom, as `kind:id`. */
async function rowKinds(page: Page): Promise<string[]> {
  return page.locator('[data-row-kind]').evaluateAll((els) =>
    els
      .map((e) => ({ top: (e as HTMLElement).offsetTop, k: `${e.getAttribute('data-row-kind')}:${e.getAttribute('data-row-id')}` }))
      .sort((a, b) => a.top - b.top)
      .map((r) => r.k),
  );
}

test.describe('POST-P14en History panel', () => {
  test('lists the branch: incoming first, the unpushed commit, a divider after its own commits', async ({ page }) => {
    await openHistory(page);
    await expect(commitRow(page, 1)).toBeVisible();
    const kinds = (await rowKinds(page)).slice(0, 7);
    expect(kinds).toEqual([
      'incoming:incoming',
      `commit:c:${S(1)}`,
      `commit:c:${S(2)}`,
      `commit:c:${S(3)}`,
      `commit:c:${S(4)}`,
      'divider:divider',
      `commit:c:${S(5)}`,
    ]);
    await expect(row(page, 'incoming')).toContainText('2 incoming from origin/feature/login');
    await expect(row(page, 'incoming').getByRole('button', { name: 'Pull' })).toBeVisible();
    await expect(row(page, 'divider')).toContainText('Branched from main');
    // Only the first row is not pushed.
    await expect(commitRow(page, 1).locator('.gth-unpushed')).toHaveCount(1);
    await expect(commitRow(page, 2).locator('.gth-unpushed')).toHaveCount(0);
    await expect(commitRow(page, 1)).toHaveAttribute('aria-label', /not pushed/u);
    // The merge says so; a tag shows on its row.
    await expect(commitRow(page, 3).locator('.gth-merge')).toHaveCount(1);
    await expect(commitRow(page, 7).locator('.gth-chip-tag')).toContainText('v1.0');
    // One repository, its own branch: no top row.
    await expect(page.getByTestId('history-top')).toHaveCount(0);
  });

  test("a commit unfolds to its files; a click opens a file's diff and keeps the keyboard, Enter gives it", async ({ page }) => {
    await openHistory(page);
    await commitRow(page, 2).click();
    await expect(commitRow(page, 2)).toHaveAttribute('aria-expanded', 'true');
    const file = row(page, `f:${S(2)}:src/login.ts`);
    await expect(file).toBeVisible();
    await expect(file).toHaveAttribute('aria-level', '2');
    await expect(row(page, `f:${S(2)}:docs/notes.md`)).toContainText('notes.md');
    expect((await posted(page)).some((m) => m.method === 'history/files' && m.params?.['sha'] === S(2))).toBe(true);

    await file.click();
    await expect
      .poll(async () => (await posted(page)).filter((m) => m.method === 'history/openFile').map((m) => m.params?.['preserveFocus']))
      .toEqual([true]);
    const open = (await posted(page)).find((m) => m.method === 'history/openFile')!;
    expect(open.params?.['sha']).toBe(S(2));
    expect(open.params?.['path']).toBe('src/login.ts');
    expect((open.params?.['files'] as unknown[]).length).toBe(2);

    await page.keyboard.press('Enter');
    await expect
      .poll(async () => (await posted(page)).filter((m) => m.method === 'history/openFile').map((m) => m.params?.['preserveFocus']))
      .toEqual([true, false]);

    // A second click on the commit folds it again.
    await commitRow(page, 2).click();
    await expect(file).toHaveCount(0);
  });

  test('a merge unfolds to the commits it brought in, and those to their files', async ({ page }) => {
    await openHistory(page);
    await commitRow(page, 3).click();
    await expect(commitRow(page, 901)).toBeVisible();
    await expect(commitRow(page, 900)).toContainText('Side start');
    await expect(commitRow(page, 901)).toHaveAttribute('aria-level', '2');
    const merged = (await posted(page)).find((m) => m.method === 'history/merged');
    expect(merged?.params?.['parents']).toEqual([S(4), S(900)]);
    await commitRow(page, 901).click();
    await expect(row(page, `f:${S(901)}:src/login.ts`)).toHaveAttribute('aria-level', '3');
    // Folding the merge folds what is under it.
    await commitRow(page, 3).click();
    await expect(commitRow(page, 901)).toHaveCount(0);
    await commitRow(page, 3).click();
    await expect(commitRow(page, 901)).toBeVisible();
    await expect(row(page, `f:${S(901)}:src/login.ts`)).toHaveCount(0);
  });

  test('the incoming row unfolds to what is coming; its button pulls without unfolding it', async ({ page }) => {
    await openHistory(page);
    await row(page, 'incoming').getByRole('button', { name: 'Pull' }).click();
    await expect.poll(() => runs(page)).toEqual([{ type: 'incoming' }]);
    await expect(row(page, 'incoming')).toHaveAttribute('aria-expanded', 'false');
    await row(page, 'incoming').click();
    await expect(commitRow(page, 801)).toContainText('Teammate 1');
    await expect(commitRow(page, 800)).toBeVisible();
    // Incoming commits are not the branch's: none is marked unpushed.
    await expect(commitRow(page, 801).locator('.gth-unpushed')).toHaveCount(0);
  });

  test('the divider picks another base', async ({ page }) => {
    await openHistory(page);
    await row(page, 'divider').click();
    await expect.poll(() => runs(page)).toEqual([{ type: 'pickBase' }]);
    await expect(row(page, 'divider').locator('.gth-divider')).toHaveAttribute('title', /worked out from where 'feature\/login' was made/u);
  });

  test('scrolling to the end reads the next page, from the last row shown', async ({ page }) => {
    await openHistory(page);
    await expect(commitRow(page, 1)).toBeVisible();
    await page.locator('.gth-rows').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect.poll(async () => (await posted(page)).filter((m) => m.method === 'history/more').length).toBe(1);
    const more = (await posted(page)).find((m) => m.method === 'history/more');
    expect(more?.params?.['after']).toBe(S(100));
    await page.locator('.gth-rows').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(commitRow(page, 150)).toBeVisible();
    // All read: no row says more are coming, and no more is asked for.
    await expect(row(page, 'more')).toHaveCount(0);
    expect((await posted(page)).filter((m) => m.method === 'history/more').length).toBe(1);
  });

  test('the keyboard: → unfolds then steps in, ← steps out then folds, Space unfolds', async ({ page }) => {
    await openHistory(page);
    await commitRow(page, 2).click();
    await commitRow(page, 2).click();
    await expect(commitRow(page, 2)).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('ArrowRight');
    await expect(commitRow(page, 2)).toHaveAttribute('aria-expanded', 'true');
    const file = row(page, `f:${S(2)}:src/login.ts`);
    await expect(file).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(file).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(commitRow(page, 2)).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(commitRow(page, 2)).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('ArrowDown');
    await expect(commitRow(page, 3)).toBeFocused();
    await page.keyboard.press(' ');
    await expect(commitRow(page, 3)).toHaveAttribute('aria-expanded', 'true');
    await expect(commitRow(page, 901)).toBeVisible();
  });

  test('a commit row carries the Log’s commit menu for its repository; other rows none', async ({ page }) => {
    await openHistory(page);
    await expect(commitRow(page, 2)).toBeVisible();
    const ctx = JSON.parse((await commitRow(page, 2).getAttribute('data-vscode-context')) ?? '{}') as Record<string, unknown>;
    expect(ctx).toMatchObject({
      webviewSection: 'commit',
      sha: S(2),
      shas: [S(2)],
      'geet.commitCount': 1,
      'geet.notHead': true,
      repoRoot: '/work/web',
      preventDefaultContextMenuItems: true,
    });
    const head = JSON.parse((await commitRow(page, 1).getAttribute('data-vscode-context')) ?? '{}') as Record<string, unknown>;
    expect(head['geet.notHead']).toBeUndefined();
    const merge = JSON.parse((await commitRow(page, 3).getAttribute('data-vscode-context')) ?? '{}') as Record<string, unknown>;
    expect(merge['geet.mergeSelected']).toBe(true);
    const divider = JSON.parse((await row(page, 'divider').getAttribute('data-vscode-context')) ?? '{}') as Record<string, unknown>;
    expect(divider).toEqual({ preventDefaultContextMenuItems: true });
  });

  /** A title-bar button, as the host passes it on. */
  const title = (page: Page, method: string) =>
    page.evaluate((m) => (window as unknown as { __historyTitle: (m: string) => void }).__historyTitle(m), method);

  test('View Options ▸ Tag Names: off, the tag icon alone, its name on hover; the host is told (POST-P14es)', async ({ page }) => {
    await openHistory(page);
    const chip = commitRow(page, 7).locator('.gth-chip-tag');
    await expect(chip).toHaveText('v1.0');
    await title(page, 'history/viewOptions');
    const menu = page.getByRole('menu', { name: 'View Options' });
    await expect(menu).toBeVisible();
    const tagNames = menu.getByRole('menuitemcheckbox', { name: 'Tag Names' });
    await expect(tagNames).toHaveAttribute('aria-checked', 'true');
    // Under the title bar's buttons: at the page's right end, whole.
    const box = (await menu.boundingBox())!;
    const width = page.viewportSize()!.width;
    expect(box.x + box.width).toBeGreaterThan(width - 12);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    // The keyboard is in it, on its first row.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect
      .poll(async () => (await posted(page)).filter((m) => m.method === 'history/setView').map((m) => m.params))
      .toEqual([{ tagNames: false }]);

    await expect(chip).toHaveText('');
    await expect(chip).toHaveAttribute('title', 'v1.0');
    await expect(chip.locator('.codicon-tag')).toBeVisible();
    await expect(commitRow(page, 7)).toHaveAttribute('aria-label', /tag v1\.0/u);

    await title(page, 'history/viewOptions');
    await expect(tagNames).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  });

  test('Merge Commits off: no merge row, its commits in its place, the divider after them (POST-P14et)', async ({ page }) => {
    await openHistory(page);
    await commitRow(page, 2).focus();
    await title(page, 'history/viewOptions');
    await page.getByRole('menu', { name: 'View Options' }).getByRole('menuitemcheckbox', { name: 'Merge Commits' }).click();
    await expect(commitRow(page, 3)).toHaveCount(0);
    expect((await rowKinds(page)).slice(0, 8)).toEqual([
      'incoming:incoming',
      `commit:c:${S(1)}`,
      `commit:c:${S(2)}`,
      `commit:c:${S(901)}`,
      `commit:c:${S(900)}`,
      `commit:c:${S(4)}`,
      'divider:divider',
      `commit:c:${S(5)}`,
    ]);
    await expect(row(page, 'divider')).toHaveText('Branched from main');
    await expect(commitRow(page, 1).locator('.gth-unpushed')).toHaveCount(1);
    const set = (await posted(page)).find((m) => m.method === 'history/setView');
    expect(set?.params).toEqual({ mergeCommits: false });

    // Every page of it, though one of them comes back empty.
    const list = page.locator('.gth-rows');
    await expect(async () => {
      await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await expect(commitRow(page, 150)).toBeVisible({ timeout: 500 });
    }).toPass();
    await expect(row(page, 'more')).toHaveCount(0);
  });

  test('the row the keyboard is on stays under it when merges are hidden above it (POST-P14et)', async ({ page }) => {
    await openHistory(page);
    await commitRow(page, 6).focus();
    await commitRow(page, 5).click();
    await page.keyboard.press('ArrowLeft');
    await expect(commitRow(page, 5)).toHaveClass(/gt-focused/u);
    await page.evaluate(() =>
      (window as unknown as { __historyChange: (p: unknown) => void }).__historyChange({ view: { mergeCommits: false, tagNames: true } }),
    );
    await expect(commitRow(page, 901)).toBeVisible();
    await expect(commitRow(page, 5)).toHaveClass(/gt-focused/u);
    await expect(commitRow(page, 5)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(commitRow(page, 6)).toBeFocused();
  });

  test('several repositories: the top row names this one and picks another', async ({ page }) => {
    await openHistory(page, { state: { multiRepo: true } });
    const top = page.getByTestId('history-top');
    await expect(top).toBeVisible();
    await top.getByRole('button', { name: /web/u }).click();
    await expect.poll(() => runs(page)).toEqual([{ type: 'pickRepo' }]);
    await expect(top.locator('.gth-back')).toHaveCount(0);
  });

  test("following a branch card: the top row says so and ✕ goes back", async ({ page }) => {
    await openHistory(page, { state: { following: { back: 'main' }, label: 'release/2.0', incoming: null, unpushed: 0 } });
    const top = page.getByTestId('history-top');
    await expect(top).toContainText('release/2.0');
    await top.getByRole('button', { name: 'Back to main' }).click();
    await expect.poll(() => runs(page)).toEqual([{ type: 'back' }]);
    await expect(row(page, 'incoming')).toHaveCount(0);
  });

  test('a change keeps what was unfolded; another branch starts afresh', async ({ page }) => {
    await openHistory(page);
    await commitRow(page, 2).click();
    await expect(row(page, `f:${S(2)}:src/login.ts`)).toBeVisible();
    // A new commit on the same branch: the host says something changed.
    await page.evaluate(() => (window as unknown as { __historyChange: (p: unknown) => void }).__historyChange({ unpushed: 2 }));
    await expect(commitRow(page, 2).locator('.gth-unpushed')).toHaveCount(1);
    await expect(row(page, `f:${S(2)}:src/login.ts`)).toBeVisible();
    const states = (await posted(page)).filter((m) => m.method === 'history/state');
    expect(states.length).toBe(2);
    expect(states[1]!.params?.['want']).toBe(100);
    // Another branch.
    await page.evaluate(() =>
      (window as unknown as { __historyChange: (p: unknown) => void }).__historyChange({ subject: '/work/web\0refs/heads/main', label: 'main' }),
    );
    await expect(row(page, `f:${S(2)}:src/login.ts`)).toHaveCount(0);
    await expect(commitRow(page, 2)).toHaveAttribute('aria-expanded', 'false');
  });

  test('says why when there is nothing to show', async ({ page }) => {
    await openHistory(page, { state: { message: 'No Git repository is open.' } });
    await expect(page.getByTestId('history-message')).toHaveText('No Git repository is open.');
    await expect(page.locator('[data-row-kind]')).toHaveCount(0);
  });

  test('a short branch has no row that reads more, and a branch all in its base shows the divider first', async ({ page }) => {
    await openHistory(page, { total: 3, state: { base: { name: 'main', own: 0, auto: false }, incoming: null, unpushed: 0 } });
    await expect(commitRow(page, 3)).toBeVisible();
    expect(await rowKinds(page)).toEqual(['divider:divider', `commit:c:${S(1)}`, `commit:c:${S(2)}`, `commit:c:${S(3)}`]);
    await expect(row(page, 'divider')).toContainText('All in main');
  });
});
