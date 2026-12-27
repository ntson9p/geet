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

  const context = async (page: Page, id: string): Promise<Record<string, unknown>> =>
    JSON.parse((await row(page, id).getAttribute('data-vscode-context')) ?? '{}') as Record<string, unknown>;
  const asked = async (page: Page): Promise<unknown[]> =>
    (await posted(page)).filter((m) => m.method === 'history/inHead').map((m) => m.params?.['shas']);

  test('a file under a commit carries the Log’s file menu; the branch has its own commits (POST-P14fd)', async ({ page }) => {
    await openHistory(page);
    await commitRow(page, 2).click();
    const file = `f:${S(2)}:src/login.ts`;
    await expect(row(page, file)).toBeVisible();
    expect(await context(page, file)).toEqual({
      preventDefaultContextMenuItems: true,
      webviewSection: 'logFile',
      inHistory: true,
      repoRoot: '/work/web',
      sha: S(2),
      relPath: 'src/login.ts',
      relPaths: ['src/login.ts'],
      rowPaths: ['src/login.ts'],
      grouped: false,
      'geet.logHasAfter': true,
      'geet.logHasBefore': true,
      'geet.logOneFile': true,
      'geet.logInBranch': true,
    });
    const added = await context(page, `f:${S(2)}:docs/notes.md`);
    expect(added['geet.logHasBefore']).toBeUndefined();
    // A right-click takes the keyboard to the row, and opens no diff.
    await row(page, `f:${S(2)}:docs/notes.md`).click({ button: 'right' });
    await expect(row(page, `f:${S(2)}:docs/notes.md`)).toBeFocused();
    expect((await posted(page)).filter((m) => m.method === 'history/openFile')).toEqual([]);
    // A merge's own commits are the branch's too. git is asked about none of them.
    await commitRow(page, 3).click();
    await commitRow(page, 901).click();
    await expect.poll(async () => (await context(page, `f:${S(901)}:src/login.ts`))['geet.logInBranch']).toBe(true);
    expect(await asked(page)).toEqual([]);
  });

  test('a right-click does not take the keyboard back from the menu it opened, which would close it (POST-P14ff)', async ({ page }) => {
    await openHistory(page);
    await commitRow(page, 2).click();
    const file = row(page, `f:${S(2)}:src/login.ts`);
    await expect(file).toBeVisible();
    // VS Code's menu, which is not here: it has the keyboard before the next frame.
    await page.evaluate(() => {
      window.addEventListener('contextmenu', () => {
        document.hasFocus = () => false;
        (document.activeElement as HTMLElement | null)?.blur();
      });
    });
    const focused = () => page.evaluate(() => document.activeElement?.closest('[data-gt-row]')?.getAttribute('data-gt-row') ?? null);
    for (const at of [file, commitRow(page, 4)]) {
      await at.click({ button: 'right' });
      await page.waitForTimeout(120);
      expect(await focused()).toBeNull();
      await page.evaluate(() => delete (document as { hasFocus?: unknown }).hasFocus);
    }
    // The row is the keyboard's all the same: the arrows go on from it.
    await expect(commitRow(page, 4)).toHaveClass(/gt-focused/u);
  });

  test('a file of an incoming commit: git is asked whether the branch has it, again once HEAD moves (POST-P14fd)', async ({ page }) => {
    await openHistory(page);
    await row(page, 'incoming').click();
    await commitRow(page, 801).click();
    const file = `f:${S(801)}:src/login.ts`;
    await expect(row(page, file)).toBeVisible();
    await expect.poll(() => asked(page)).toEqual([[S(801)]]);
    expect((await context(page, file))['geet.logInBranch']).toBeUndefined();
    // Folded and unfolded, it is not asked again.
    await commitRow(page, 801).click();
    await commitRow(page, 801).click();
    await expect(row(page, file)).toBeVisible();
    expect(await asked(page)).toEqual([[S(801)]]);
    // Cherry-picked since, or merged: HEAD is another commit, and has it.
    await page.evaluate((sha) => {
      const w = window as unknown as { __mockHistoryInHead: number[]; __historyChange: (p: unknown) => void };
      w.__mockHistoryInHead = [801];
      w.__historyChange({ headSha: sha });
    }, S(2));
    await expect.poll(async () => (await context(page, file))['geet.logInBranch']).toBe(true);
    expect(await asked(page)).toEqual([[S(801)], [S(801)]]);
  });

  test('another branch, from its card: only what the branch checked out has is said to be there (POST-P14fd)', async ({ page }) => {
    await page.addInitScript('window.__mockHistoryInHead = [5];');
    await openHistory(page, { state: { following: { back: 'main' }, incoming: null } });
    await commitRow(page, 2).click();
    await commitRow(page, 5).click();
    await expect.poll(async () => (await context(page, `f:${S(5)}:src/login.ts`))['geet.logInBranch']).toBe(true);
    expect((await context(page, `f:${S(2)}:src/login.ts`))['geet.logInBranch']).toBeUndefined();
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
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(menu).toHaveCount(0);
    await expect
      .poll(async () => (await posted(page)).filter((m) => m.method === 'history/setView').map((m) => m.params))
      .toEqual([{ tagNames: false }]);

    await expect(chip).toHaveText('');
    await expect(chip).toHaveAttribute('title', 'Tag: v1.0');
    await expect(chip.locator('.codicon-tag')).toBeVisible();
    await expect(commitRow(page, 7)).toHaveAttribute('aria-label', /tag v1\.0/u);

    await title(page, 'history/viewOptions');
    await expect(tagNames).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  });

  test('a branch and its remote copy are one label; View Options ▸ Branch Names off leaves the icon (POST-P14fb)', async ({ page }) => {
    await openHistory(page);
    const chips = commitRow(page, 8).locator('.gth-chip');
    const hover = 'Local branch: old-login\nRemote branch: origin/old-login';
    await expect(chips).toHaveText(['origin & old-login']);
    await expect(chips).toHaveAttribute('title', hover);
    await expect(chips.locator('.codicon-git-branch')).toBeVisible();

    await title(page, 'history/viewOptions');
    const menu = page.getByRole('menu', { name: 'View Options' });
    await expect(menu.getByRole('menuitemcheckbox')).toHaveText(['Merge Commits', 'Branch Names', 'Tag Names']);
    await menu.getByRole('menuitemcheckbox', { name: 'Branch Names' }).click();
    await expect
      .poll(async () => (await posted(page)).filter((m) => m.method === 'history/setView').map((m) => m.params))
      .toEqual([{ branchNames: false }]);
    await expect(chips).toHaveText(['']);
    await expect(chips).toHaveAttribute('title', hover);
    await expect(chips.locator('.codicon-git-branch')).toBeVisible();
    await expect(commitRow(page, 8)).toHaveAttribute('aria-label', /branch old-login, branch origin\/old-login/u);
    // Tags have their own option.
    await expect(commitRow(page, 7).locator('.gth-chip-tag')).toHaveText('v1.0');

    await title(page, 'history/viewOptions');
    await expect(menu.getByRole('menuitemcheckbox', { name: 'Branch Names' })).toHaveAttribute('aria-checked', 'false');
  });

  test('beside a long subject in a narrow side bar, a label can still be read and an icon is whole (POST-P14fb)', async ({ page }) => {
    await page.setViewportSize({ width: 300, height: 500 });
    await page.addInitScript(`window.__mockHistorySubjects = { 8: 'Fix the two unit tests that two pull requests left red on main' };`);
    await openHistory(page);
    const line = commitRow(page, 8);
    await expect(line.locator('.gth-chip-name')).toBeVisible();
    const width = (of: string) => line.locator(of).evaluate((el) => el.getBoundingClientRect().width);
    // Squeezed with the subject, it was 49 px, "orig…"; the subject keeps some room too.
    expect(await width('.gth-refs')).toBeGreaterThan(95);
    expect(await width('.gth-text')).toBeGreaterThan(50);

    await title(page, 'history/viewOptions');
    await page.getByRole('menuitemcheckbox', { name: 'Branch Names' }).click();
    await expect(line.locator('.gth-chip-bare')).toBeVisible();
    expect(await width('.gth-refs')).toBeGreaterThanOrEqual(await width('.gth-chip-bare'));
    expect(await width('.gth-chip-bare .codicon')).toBeGreaterThanOrEqual(13);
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
      (window as unknown as { __historyChange: (p: unknown) => void }).__historyChange({ view: { mergeCommits: false, branchNames: true, tagNames: true } }),
    );
    await expect(commitRow(page, 901)).toBeVisible();
    await expect(commitRow(page, 5)).toHaveClass(/gt-focused/u);
    await expect(commitRow(page, 5)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(commitRow(page, 6)).toBeFocused();
  });

  // ---- the filter (POST-P14eu) ------------------------------------------------------

  const bar = (page: Page) => page.getByTestId('history-filter');
  const field = (page: Page) => page.getByRole('combobox', { name: /Filter commits/u });
  const found = (page: Page) => page.getByTestId('history-found');
  /** The title bar's Filter Commits; the field has the keyboard then. */
  const openFilter = async (page: Page): Promise<void> => {
    await title(page, 'history/showFilter');
    await expect(field(page)).toBeFocused();
  };
  const filters = async (page: Page): Promise<unknown[]> =>
    (await posted(page)).filter((m) => m.method === 'history/state').map((m) => m.params?.['filter']);

  test('Filter Commits: the title button shows the field, words find commits by subject and body, Escape closes it', async ({ page }) => {
    await openHistory(page);
    await expect(commitRow(page, 1)).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
    await openFilter(page);
    await page.keyboard.type('commit 14');
    await expect(found(page)).toHaveText('11 found');
    // One search for all that was typed.
    expect((await filters(page)).filter((f) => f !== undefined)).toEqual([
      { text: 'commit 14', regex: false, matchCase: false, authors: [] },
    ]);
    await expect(commitRow(page, 14).locator('.gth-match')).toHaveText('Commit 14');
    await expect(row(page, 'incoming')).toHaveCount(0);

    await field(page).fill('token-9');
    await expect(found(page)).toHaveText('1 found');
    await expect(commitRow(page, 9).locator('.gth-found-line')).toHaveText('Refs TOKEN-9');
    await expect(commitRow(page, 9).locator('.gth-match')).toHaveText('TOKEN-9');
    await expect(commitRow(page, 9).locator('.gth-commit')).toHaveAttribute('title', /Refs TOKEN-9/u);

    await field(page).fill('nowhere');
    await expect(found(page)).toHaveText('0 found');
    await expect(row(page, 'empty')).toContainText('No commits match');

    await page.keyboard.press('Escape');
    await expect(bar(page)).toHaveCount(0);
    await expect(row(page, 'incoming')).toBeVisible();
    await expect(page.locator('.gth-match')).toHaveCount(0);
  });

  test('the filter finds commits inside merges, and parts the ones also in main (POST-P14eu)', async ({ page }) => {
    await openHistory(page);
    await commitRow(page, 1).focus();
    await page.keyboard.press('Control+f');
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('side');
    await expect(found(page)).toHaveText('3 found');
    expect(await rowKinds(page)).toEqual([`commit:c:${S(3)}`, `commit:c:${S(901)}`, `commit:c:${S(900)}`]);
    await field(page).fill('commit 1');
    await expect(commitRow(page, 10)).toBeVisible();
    expect((await rowKinds(page)).slice(0, 3)).toEqual([`commit:c:${S(1)}`, 'divider:divider', `commit:c:${S(10)}`]);
    await expect(row(page, 'divider')).toHaveText('Also in main');
  });

  test('.* and Aa: an expression git refuses says why and leaves the list as it was (POST-P14eu)', async ({ page }) => {
    await openHistory(page);
    await openFilter(page);
    await field(page).fill('commit 14');
    await expect(found(page)).toHaveText('11 found');
    await bar(page).getByRole('button', { name: 'Match Case' }).click();
    await expect(found(page)).toHaveText('0 found');
    // The typing goes on in the field after a toggle.
    await expect(field(page)).toBeFocused();
    await bar(page).getByRole('button', { name: 'Match Case' }).click();
    await bar(page).getByRole('button', { name: 'Use Regular Expression' }).click();
    await field(page).fill('commit 1[34]$');
    await expect(found(page)).toHaveText('2 found');
    await field(page).fill('a(');
    await expect(found(page)).toHaveText('Invalid expression: missing closing parenthesis');
    await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(commitRow(page, 13)).toBeVisible();
    await field(page).fill('commit 13');
    await expect(found(page)).toHaveText('11 found');
    await expect(field(page)).toHaveAttribute('aria-invalid', 'false');
  });

  test('@ picks authors, several at once and with words; each has its ✕ (POST-P14eu)', async ({ page }) => {
    await openHistory(page);
    await openFilter(page);
    const list = page.getByRole('listbox', { name: 'Authors' });
    await page.keyboard.type('@');
    await expect(list.getByRole('option')).toHaveText([/Ana\s*you\s*75/u, /Bo\s*74/u, /dependabot\[bot\]\s*1/u]);
    // The @ is not searched for.
    expect((await filters(page)).every((f) => f === undefined)).toBe(true);
    await page.keyboard.type('bo');
    await expect(list.getByRole('option')).toHaveCount(2);
    await page.keyboard.press('Enter');
    await expect(list).toHaveCount(0);
    await expect(field(page)).toHaveValue('');
    await expect(bar(page).locator('.gth-picked')).toHaveText(['Bo']);
    await expect(found(page)).toHaveText(/found$/u);
    await expect(commitRow(page, 1)).toHaveCount(0);
    await expect(commitRow(page, 2)).toBeVisible();

    // The button opens the same list; clicks tick and leave it open.
    await bar(page).getByRole('button', { name: 'Filter by Author' }).click();
    await list.getByRole('option', { name: /Ana/u }).click();
    await expect(list.getByRole('option', { name: /Ana/u })).toHaveAttribute('aria-selected', 'true');
    await expect(bar(page).locator('.gth-picked')).toHaveText(['Bo', 'Ana']);
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await expect(field(page)).toHaveValue('');

    // With words: both hold.
    await page.keyboard.type('commit 14');
    await expect(found(page)).toHaveText('11 found');
    await bar(page).getByRole('button', { name: 'Remove Ana' }).click();
    await expect(found(page)).toHaveText('6 found');
    expect((await filters(page)).at(-1)).toMatchObject({ text: 'commit 14', authors: [{ name: 'Bo' }] });
    // Backspace in an empty field takes the last one off.
    await field(page).fill('');
    await field(page).press('Backspace');
    await expect(bar(page).locator('.gth-picked')).toHaveCount(0);
  });

  test('an @ that names nobody is a word; one that names somebody is, after Escape (POST-P14eu)', async ({ page }) => {
    await openHistory(page);
    await openFilter(page);
    const list = page.getByRole('listbox', { name: 'Authors' });
    await page.keyboard.type('@angular/core');
    await expect(list).toHaveCount(0);
    await expect(row(page, 'empty')).toContainText('No author or message has “@angular/core”');
    await field(page).fill('');
    await page.keyboard.type('@an');
    await expect(list.getByRole('option')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await expect(field(page)).toHaveValue('@an');
    await expect.poll(async () => (await filters(page)).at(-1)).toMatchObject({ text: '@an' });
  });

  test('from the field to the commits and back; closed on a commit, the list is around it (POST-P14eu)', async ({ page }) => {
    await openHistory(page);
    // A key typed in the list starts the filter with it.
    await commitRow(page, 2).focus();
    await page.keyboard.press('c');
    await expect(field(page)).toHaveValue('c');
    await page.keyboard.type('ommit 6');
    // Enter does not wait for the pause, and goes to what is found.
    await page.keyboard.press('Enter');
    await expect(commitRow(page, 6)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'divider')).toHaveCount(1);
    await commitRow(page, 60).focus();
    await commitRow(page, 60).click();
    await expect(row(page, `f:${S(60)}:src/login.ts`)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(bar(page)).toHaveCount(0);
    // Among its neighbours now, still unfolded, with the keyboard.
    await expect(commitRow(page, 59)).toBeVisible();
    await expect(commitRow(page, 60)).toBeFocused();
    await expect(row(page, `f:${S(60)}:src/login.ts`)).toBeVisible();
    // Up from the first row goes back to the field.
    await page.keyboard.press('Control+f');
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('side work');
    await page.keyboard.press('Enter');
    await expect(commitRow(page, 901)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(field(page)).toBeFocused();
  });

  test('closed without going to a commit, the list is back where it was (POST-P14eu)', async ({ page }) => {
    await openHistory(page);
    const list = page.locator('.gth-rows');
    await list.evaluate((el) => el.scrollTo(0, 40 * 22 + 7));
    await expect(commitRow(page, 42)).toBeVisible();
    await openFilter(page);
    await page.keyboard.type('side');
    await expect(found(page)).toHaveText('3 found');
    await page.keyboard.press('Escape');
    await expect(commitRow(page, 42)).toBeVisible();
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(40 * 22 + 7);
  });

  test('a filter goes on over a refresh and another branch, and finds page after page (POST-P14eu)', async ({ page }) => {
    await openHistory(page, { total: 260 });
    await openFilter(page);
    await page.keyboard.type('commit');
    await expect(found(page)).toHaveText('100+ found');
    const list = page.locator('.gth-rows');
    await expect(async () => {
      await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await expect(commitRow(page, 260)).toBeVisible({ timeout: 500 });
    }).toPass();
    await expect(found(page)).toHaveText('259 found');
    await page.evaluate(() =>
      (window as unknown as { __historyChange: (p: unknown) => void }).__historyChange({ subject: '/work/web\0refs/heads/main', label: 'main' }),
    );
    await expect(row(page, 'divider')).toHaveCount(1);
    await expect(found(page)).toHaveText('259 found');
    expect((await filters(page)).at(-1)).toMatchObject({ text: 'commit' });
    await expect(field(page)).toHaveValue('commit');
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

/**
 * POST-P14fe: VS Code's reveal key on a file under a commit. The menu shows the
 * key; here, that it does what the menu's item does.
 */
test.describe('POST-P14fe the reveal key in the History panel', () => {
  const LOGIN = `f:${S(2)}:src/login.ts`;
  const reveals = async (page: Page): Promise<unknown[]> =>
    (await posted(page)).filter((m) => m.method === 'revealKey/reveal').map((m) => m.params);
  const focusReports = async (page: Page): Promise<unknown[]> =>
    (await posted(page)).filter((m) => m.method === 'revealKey/focus').map((m) => m.params?.['focused']);
  /** VS Code took the key (macOS, Linux, or a key of the user's own) and asks for the row. */
  const hostAsks = (page: Page) =>
    page.evaluate(() => window.postMessage({ v: 1, id: 'evt-reveal', kind: 'evt', method: 'revealKey/pressed', params: {} }, '*'));

  test("the host's ask shows the file the keyboard is on, wherever the arrows took it", async ({ page }) => {
    await openHistory(page);
    await commitRow(page, 2).click();
    await row(page, LOGIN).click();
    await hostAsks(page);
    await expect.poll(() => reveals(page)).toEqual([{ repoRoot: '/work/web', relPath: 'src/login.ts' }]);
    await page.keyboard.press('ArrowDown');
    await expect(row(page, `f:${S(2)}:docs/notes.md`)).toBeFocused();
    await hostAsks(page);
    await expect.poll(async () => (await reveals(page)).at(-1)).toEqual({ repoRoot: '/work/web', relPath: 'docs/notes.md' });
  });

  test('a commit row, the incoming row and the divider stand for no file', async ({ page }) => {
    await openHistory(page);
    for (const r of [commitRow(page, 2), row(page, 'incoming')]) {
      await r.click();
      await hostAsks(page);
    }
    await page.waitForTimeout(150);
    expect(await reveals(page)).toEqual([]);
  });

  test('the list says when it has the keyboard, which the key is bound to; the filter field is not the list', async ({ page }) => {
    await openHistory(page);
    await commitRow(page, 2).click();
    await expect.poll(() => focusReports(page)).toEqual([true]);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Control+f');
    await expect(page.getByRole('combobox', { name: /Filter commits/u })).toBeFocused();
    await expect.poll(() => focusReports(page)).toEqual([true, false]);
  });

  test.describe('on Windows', () => {
    test.use({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Code/1.144.0 Chrome/138.0.0.0 Electron/37.0.0 Safari/537.36' });

    test('Shift+Alt+R shows the file itself, once, and never reaches VS Code', async ({ page }) => {
      await openHistory(page);
      // VS Code listens on the window and passes on every key it hears.
      await page.evaluate(() => {
        const w = window as unknown as { __heard: string[] };
        w.__heard = [];
        window.addEventListener('keydown', (e) => w.__heard.push(e.key));
      });
      const heard = () => page.evaluate(() => (window as unknown as { __heard: string[] }).__heard);
      await commitRow(page, 2).click();
      await row(page, LOGIN).click();
      await page.keyboard.press('Shift+Alt+R');
      await expect.poll(() => reveals(page)).toEqual([{ repoRoot: '/work/web', relPath: 'src/login.ts' }]);
      await expect(row(page, LOGIN)).toBeFocused();
      // On a commit row it shows nothing, and still is not passed on: Alt+R opens the Run menu.
      await page.keyboard.press('ArrowLeft');
      await expect(commitRow(page, 2)).toBeFocused();
      await page.keyboard.press('Shift+Alt+R');
      await page.waitForTimeout(150);
      expect(await reveals(page)).toHaveLength(1);
      expect((await heard()).filter((k) => k.toLowerCase() === 'r')).toEqual([]);
    });
  });

  test.describe('on macOS and Linux', () => {
    test.use({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Code/1.144.0 Chrome/138.0.0.0 Electron/37.0.0 Safari/537.36' });

    test('Shift+Alt+R is left to VS Code, whose key there is another', async ({ page }) => {
      await openHistory(page);
      await commitRow(page, 2).click();
      await row(page, LOGIN).click();
      await page.keyboard.press('Shift+Alt+R');
      await page.waitForTimeout(150);
      expect(await reveals(page)).toEqual([]);
      // It starts no filter either.
      await expect(page.getByTestId('history-filter')).toHaveCount(0);
    });
  });
});
