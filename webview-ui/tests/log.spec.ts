import { expect, test, type Page } from '@playwright/test';
import { mockLogHostScript } from './mockLogHost';

interface PostedMsg {
  kind: string;
  method?: string;
  params?: Record<string, unknown>;
}

async function openLog(page: Page): Promise<void> {
  await page.addInitScript(mockLogHostScript);
  await page.goto('/log.html');
  await expect(page.getByTestId('log-row-0')).toBeVisible();
}

async function posted(page: Page): Promise<PostedMsg[]> {
  return (await page.evaluate(() => (window as unknown as { __postedMessages: unknown }).__postedMessages)) as PostedMsg[];
}

/** P12-T2 added a second virtual tree (Branches); scope row hits to Commits. */
function commitRow(page: Page) {
  return page.getByTestId('log-rows');
}

/** Drives a host-raised `log/reset` — the P4 auto-refresh path. */
async function postReset(page: Page, extra: Record<string, unknown>): Promise<void> {
  await page.evaluate(
    (params) => window.postMessage({ v: 1, id: 'evtreset', kind: 'evt', method: 'log/reset', params }, '*'),
    {
      repoRoot: '/repo',
      repoLabel: 'repo',
      filter: { sort: 'topo', refs: 'HEAD' },
      laneWidth: 12,
      ...extra,
    },
  );
}

test.describe('P4-T3/T4 log webview', () => {
  test('streams the first page and windows the DOM', async ({ page }) => {
    await openLog(page);
    const list = page.getByRole('listbox', { name: 'Commits' });
    await expect(list).toBeVisible();
    const rendered = await list.locator('[data-gt-row]').count();
    expect(rendered).toBeLessThan(80); // 2000 rows loaded, ~viewport rendered
    await expect(commitRow(page).getByTestId('ref-label').first()).toHaveText('main');
    // Graph canvas painted.
    await expect(page.locator('.gt-log-graph-canvas')).toBeVisible();
  });

  test('infinite scroll requests further pages', async ({ page }) => {
    await openLog(page);
    const list = page.getByRole('listbox', { name: 'Commits' });
    // Jump near the end of page 0 → sentinel asks for page 1.
    await list.evaluate((el) => {
      el.scrollTop = 1990 * 24;
    });
    await expect
      .poll(async () => (await posted(page)).filter((m) => m.method === 'log/page').length)
      .toBeGreaterThan(1);
    await list.evaluate((el) => {
      el.scrollTop = 3500 * 24;
    });
    await expect(page.getByTestId('log-row-3500')).toBeVisible();
    const rendered = await list.locator('[data-gt-row]').count();
    expect(rendered).toBeLessThan(80); // still windowed after 4k rows
  });

  test('selection updates data-vscode-context (single + ctrl multi)', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="2"]').click();
    const ctxSingle = await commitRow(page).locator('[data-gt-row="2"]').getAttribute('data-vscode-context');
    const parsedSingle = JSON.parse(ctxSingle ?? '{}') as { sha: string; shas: string[]; webviewSection: string };
    expect(parsedSingle.webviewSection).toBe('commit');
    expect(parsedSingle.shas).toHaveLength(1);

    await commitRow(page).locator('[data-gt-row="4"]').click({ modifiers: ['Control'] });
    const ctxMulti = await commitRow(page).locator('[data-gt-row="4"]').getAttribute('data-vscode-context');
    const parsedMulti = JSON.parse(ctxMulti ?? '{}') as Record<string, unknown> & { shas: string[] };
    expect(parsedMulti.shas.length).toBe(2);
    // What the menu's `when` and `enablement` clauses read.
    expect(parsedMulti['geet.commitCount']).toBe(2);
    expect(parsedMulti['geet.multiCommit']).toBe(true);
    expect(parsedSingle).not.toHaveProperty('geet.multiCommit');
  });

  test('POST-P14x: hovering a commit shows its whole message, fetched once', async ({ page }) => {
    await openLog(page);
    const calls = async (): Promise<number> =>
      page.evaluate(() => (window as unknown as { __messageCalls?: number }).__messageCalls ?? 0);
    const tooltip = page.getByTestId('commit-tooltip');
    const rowAt = (i: number) => commitRow(page).locator(`[data-gt-row="${i}"]`);

    // Nothing on arrival: the card is a dwell, not a mousemove artefact.
    await expect(tooltip).toHaveCount(0);

    await rowAt(3).hover();
    await expect(tooltip).toBeVisible();
    // The row shows only the subject; the body is the reason to hover at all.
    await expect(tooltip).toContainText('Body line one.');
    await expect(tooltip).toContainText('Body line two.');

    await rowAt(5).hover();
    await expect.poll(calls).toBe(2);
    await expect(tooltip).toHaveCount(1);

    // Back to a row already read: cached, so git is not asked again.
    await page.mouse.move(0, 0);
    await expect(tooltip).toHaveCount(0);
    await rowAt(3).hover();
    await expect(tooltip).toBeVisible();
    expect(await calls()).toBe(2);

    // Clicking is a selection gesture; the card must not survive it and sit
    // over the rows the user just aimed at.
    await rowAt(3).click();
    await expect(tooltip).toHaveCount(0);
  });

  test('selection fills Commit Details and Changed Files; activate posts openFileDiff', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="1"]').click();
    // P12-T1: the right column is two panes — meta in Details, files in
    // Changed Files — both fed by the same selection.
    const details = page.getByTestId('details-panel');
    await expect(details).toContainText('Alice');
    const files = page.getByTestId('changed-files');
    await expect(files).toContainText('app.ts');
    await expect(files).toContainText('src/old.ts'); // rename pair visible

    await files.getByRole('treeitem', { name: /app\.ts/ }).dblclick();
    const msgs = await posted(page);
    expect(msgs.some((m) => m.method === 'log/openFileDiff')).toBe(true);
  });

  test('P12-T3: the tree carries the repo row, folder counts and status colors', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="1"]').click();
    const files = page.getByTestId('changed-files');
    // The §2A repo row: name, count, dim repo path.
    await expect(files.getByRole('treeitem', { name: /repo, 2 files · \/repo/ })).toBeVisible();
    await expect(files.getByRole('treeitem', { name: /^src, 2 files$/ })).toBeVisible();
    // Status colors ride the P11-T8 palette (theme variables by default).
    const style = await files
      .getByRole('treeitem', { name: /app\.ts/ })
      .locator('.gt-tree-name')
      .getAttribute('style');
    expect(style).toContain('geet-color-modified');

    // Flat mode lists full paths under the repo row.
    await page.getByRole('button', { name: 'Flat file list' }).click();
    await expect(files.getByRole('treeitem', { name: /^src\/app\.ts$/ })).toBeVisible();
    await page.getByRole('button', { name: 'Group by folder' }).click();
  });

  test('P12-T3: several commits show the merge of their own changes, each file with its ends', async ({ page }) => {
    await openLog(page);
    // Clicked out of order: the request still lists them newest first.
    await commitRow(page).locator('[data-gt-row="4"]').click();
    await commitRow(page).locator('[data-gt-row="2"]').click({ modifiers: ['Control'] });
    await expect
      .poll(async () => {
        const asked = (await posted(page)).filter((m) => m.method === 'log/changedFiles');
        return (asked.at(-1)?.params as { shas?: string[] } | undefined)?.shas?.map((s) => s.slice(0, 8));
      })
      .toEqual(['00000002', '00000004']);
    const files = page.getByTestId('changed-files');
    await expect(files).toContainText('agg-added.ts');

    // The multi-diff opens the same merged changes, for these commits.
    const all = page.getByRole('button', { name: 'Show all files in multi-diff' });
    await expect(all).toBeEnabled();
    await all.click();
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const p = m.params as { shas?: string[] } | undefined;
          return m.method === 'log/openAllDiffs' && p?.shas?.length === 2;
        }),
      )
      .toBe(true);

    // A file opens between its own two revisions, which it carries.
    await files.getByRole('treeitem', { name: /app\.ts/ }).dblclick();
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const f = (m.params as { file?: { path: string; before?: string; after?: string } } | undefined)?.file;
          return (
            m.method === 'log/openFileDiff' &&
            f?.path === 'src/app.ts' &&
            f.before?.endsWith('^') === true &&
            f.after?.startsWith('00000002') === true
          );
        }),
      )
      .toBe(true);
  });

  test('POST-P14eb: a Changed Files row hands VS Code its own menu, and the pane has no Cut/Copy/Paste', async ({
    page,
  }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="1"]').click();
    const files = page.getByTestId('changed-files');
    await expect(files).toContainText('app.ts');
    // The pane's blank space: VS Code's Cut, Copy and Paste are left out.
    expect(JSON.parse((await files.getAttribute('data-vscode-context')) ?? '{}')).toEqual({
      preventDefaultContextMenuItems: true,
    });
    const ctxOf = async (name: RegExp): Promise<Record<string, unknown>> =>
      JSON.parse(
        (await files.getByRole('treeitem', { name }).getAttribute('data-vscode-context')) ?? '{}',
      ) as Record<string, unknown>;

    // A file row: that file, the commit, the tab and the repository.
    const app = await ctxOf(/^app\.ts/);
    expect(app).toMatchObject({
      preventDefaultContextMenuItems: true,
      webviewSection: 'logFile',
      logTab: 'log',
      repoRoot: '/repo',
      relPath: 'src/app.ts',
      relPaths: ['src/app.ts'],
      rowPaths: ['src/app.ts'],
      grouped: true,
      'geet.logHasAfter': true,
      'geet.logHasBefore': true,
      'geet.logOneFile': true,
    });
    expect(String(app['sha'])).toMatch(/^00000001/);

    // A folder row: the files under it, its own folder for Reveal.
    const src = await ctxOf(/^src, 2 files$/);
    expect(src).toMatchObject({ webviewSection: 'logFolder', folder: 'src', relPaths: ['src/app.ts', 'src/new.ts'] });

    // Ctrl-selected, both files: the menu inside the selection acts on both.
    await files.getByRole('treeitem', { name: /^app\.ts/ }).click();
    await files.getByRole('treeitem', { name: /^new\.ts/ }).click({ modifiers: ['Control'] });
    await expect.poll(async () => (await ctxOf(/^app\.ts/))['relPaths']).toEqual(['src/app.ts', 'src/new.ts']);
    expect((await ctxOf(/^app\.ts/))['geet.logOneFile']).toBeUndefined();
  });

  test('POST-P14eb: several commits’ rows carry their shas, and a file they deleted says so', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="4"]').click();
    await commitRow(page).locator('[data-gt-row="2"]').click({ modifiers: ['Control'] });
    const files = page.getByTestId('changed-files');
    await expect(files).toContainText('agg-gone.md');
    const gone = JSON.parse(
      (await files.getByRole('treeitem', { name: /^agg-gone\.md/ }).getAttribute('data-vscode-context')) ?? '{}',
    ) as Record<string, unknown>;
    expect((gone['shas'] as string[]).map((s) => s.slice(0, 8))).toEqual(['00000002', '00000004']);
    expect(gone['geet.logFileDeleted']).toBe(true);
    expect(gone['geet.logHasAfter']).toBeUndefined();
  });

  test('a diff walks the files in the order the tree shows them', async ({ page }) => {
    await openLog(page);
    // Two commits: the mock lists src/app.ts, src/agg-added.ts, docs/agg-gone.md.
    await commitRow(page).locator('[data-gt-row="1"]').click();
    await commitRow(page).locator('[data-gt-row="2"]').click({ modifiers: ['Shift'] });
    const files = page.getByTestId('changed-files');
    await files.getByRole('treeitem', { name: /app\.ts/ }).dblclick();
    await expect
      .poll(async () => {
        const opened = (await posted(page)).filter((m) => m.method === 'log/openFileDiff').at(-1);
        return (opened?.params as { files?: Array<{ path: string }> } | undefined)?.files?.map((f) => f.path);
      })
      .toEqual(['docs/agg-gone.md', 'src/agg-added.ts', 'src/app.ts']);
  });

  test('with several files selected, a diff walks only those', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="1"]').click();
    await commitRow(page).locator('[data-gt-row="2"]').click({ modifiers: ['Shift'] });
    const files = page.getByTestId('changed-files');
    await files.getByRole('treeitem', { name: /agg-gone\.md/ }).click();
    await files.getByRole('treeitem', { name: /app\.ts/ }).click({ modifiers: ['Control'] });
    await files.getByRole('treeitem', { name: /app\.ts/ }).press('Enter');
    await expect
      .poll(async () => {
        const opened = (await posted(page)).filter((m) => m.method === 'log/openFileDiff').at(-1);
        return (opened?.params as { files?: Array<{ path: string }> } | undefined)?.files?.map((f) => f.path);
      })
      .toEqual(['docs/agg-gone.md', 'src/app.ts']);
    // Opening one of them keeps them all selected: they are what the diff walks.
    await expect(files.getByRole('treeitem', { name: /agg-gone\.md/ })).toHaveAttribute('aria-selected', 'true');
    await expect(files.getByRole('treeitem', { name: /app\.ts/ })).toHaveAttribute('aria-selected', 'true');
  });

  test('the selection follows a diff that moved on, without opening it again', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="1"]').click();
    const files = page.getByTestId('changed-files');
    await files.getByRole('treeitem', { name: /app\.ts/ }).dblclick();
    const sha = await page.evaluate(() => {
      const list = (window as unknown as { __postedMessages: PostedMsg[] }).__postedMessages;
      const opened = list.filter((m) => m.method === 'log/openFileDiff').at(-1);
      return (opened?.params as { sha: string }).sha;
    });
    const opens = (await posted(page)).filter((m) => m.method === 'log/openFileDiff').length;

    await page.evaluate(
      (params) => window.postMessage({ v: 1, id: 'evtdf', kind: 'evt', method: 'log/diffFile', params }, '*'),
      { sha, path: 'src/new.ts' },
    );
    await expect(files.getByRole('treeitem', { name: /new\.ts/ })).toHaveAttribute('aria-selected', 'true');
    await expect(files.getByRole('treeitem', { name: /app\.ts/ })).toHaveAttribute('aria-selected', 'false');
    // The toolbar works on what is selected, so it has to know too.
    await expect(page.getByRole('button', { name: 'Show History for Revision' })).toBeEnabled();
    expect((await posted(page)).filter((m) => m.method === 'log/openFileDiff').length).toBe(opens);
  });

  test('a diff moving on in another commit leaves the selection alone', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="1"]').click();
    const files = page.getByTestId('changed-files');
    await files.getByRole('treeitem', { name: /app\.ts/ }).click();
    await page.evaluate(
      (params) => window.postMessage({ v: 1, id: 'evtdf', kind: 'evt', method: 'log/diffFile', params }, '*'),
      { sha: 'not-this-commit', path: 'src/new.ts' },
    );
    await page.waitForTimeout(100);
    await expect(files.getByRole('treeitem', { name: /app\.ts/ })).toHaveAttribute('aria-selected', 'true');
    await expect(files.getByRole('treeitem', { name: /new\.ts/ })).toHaveAttribute('aria-selected', 'false');
  });

  /** Colours the pane paints with, each its own, so what is lit can be told apart. */
  const LIST_VARS = `
    body {
      --vscode-list-activeSelectionBackground: rgb(0, 0, 200);
      --vscode-list-inactiveSelectionBackground: rgb(60, 60, 60);
      --vscode-list-hoverBackground: rgb(30, 30, 30);
      --vscode-list-filterMatchBackground: rgb(200, 100, 0);
    }
  `;
  const postLogEvent = (page: Page, method: string, params: unknown) =>
    page.evaluate(
      ({ method, params }) => window.postMessage({ v: 1, id: `evt-${method}`, kind: 'evt', method, params }, '*'),
      { method, params },
    );
  /** The commit the last file diff was opened from: the pane's `newest`. */
  const openedFrom = async (page: Page): Promise<string> => {
    const opened = (await posted(page)).filter((m) => m.method === 'log/openFileDiff').at(-1);
    return (opened?.params as { sha: string }).sha;
  };

  test('the file a diff is showing is highlighted in the pane, and only while it is', async ({ page }) => {
    await openLog(page);
    await page.addStyleTag({ content: LIST_VARS });
    await commitRow(page).locator('[data-gt-row="1"]').click();
    const files = page.getByTestId('changed-files');
    const app = files.getByRole('treeitem', { name: /app\.ts/ });
    const moved = files.getByRole('treeitem', { name: /new\.ts/ });
    const marked = files.locator('[role="treeitem"][aria-current="true"]');
    await app.dblclick();
    const sha = await openedFrom(page);

    await postLogEvent(page, 'log/diffOnScreen', { file: { sha, path: 'src/app.ts' } });
    await expect(app).toHaveAttribute('aria-current', 'true');
    await expect(marked).toHaveCount(1);
    // Its name is lit the way VS Code lights one in a tree view.
    await expect(app.locator('.gt-tree-name')).toHaveCSS('background-color', 'rgb(200, 100, 0)');
    await expect(moved.locator('.gt-tree-name')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

    // A diff of another commit's file is nothing to this pane.
    await postLogEvent(page, 'log/diffOnScreen', { file: { sha: 'not-this-commit', path: 'src/new.ts' } });
    await expect(marked).toHaveCount(0);

    await postLogEvent(page, 'log/diffOnScreen', { file: { sha, path: 'src/new.ts' } });
    await expect(moved).toHaveAttribute('aria-current', 'true');
    await expect(marked).toHaveCount(1);
    // The mark is not the selection, which stays where it was.
    await expect(app).toHaveAttribute('aria-selected', 'true');

    // No diff on screen: nothing is marked, and the selection stays.
    await postLogEvent(page, 'log/diffOnScreen', {});
    await expect(marked).toHaveCount(0);
    await expect(app).toHaveAttribute('aria-selected', 'true');
  });

  test("a walk takes the keyboard's row with the selection, and leaves no bar behind", async ({ page }) => {
    await openLog(page);
    await page.addStyleTag({ content: LIST_VARS });
    await commitRow(page).locator('[data-gt-row="1"]').click();
    const files = page.getByTestId('changed-files');
    const app = files.getByRole('treeitem', { name: /app\.ts/ });
    const moved = files.getByRole('treeitem', { name: /new\.ts/ });
    await app.dblclick();
    const sha = await openedFrom(page);
    // The pointer off the rows, so no hover colours them.
    await page.mouse.move(0, 0);
    // While the tree has the keyboard, its row is lit as the keyboard's.
    await expect(app).toHaveCSS('background-color', 'rgb(0, 0, 200)');

    // The diff takes the keyboard: the selection is all that is lit.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(app).toHaveCSS('background-color', 'rgb(60, 60, 60)');

    await postLogEvent(page, 'log/diffFile', { sha, path: 'src/new.ts' });
    await expect(moved).toHaveAttribute('aria-selected', 'true');
    await expect(moved).toHaveClass(/gt-focused/);
    await expect(app).not.toHaveClass(/gt-focused/);
    await expect(moved).toHaveCSS('background-color', 'rgb(60, 60, 60)');
    // Lit as the keyboard's, the row first opened outlived the walk and looked current.
    await expect(app).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  });

  test('a tree never shown the keyboard lights no row', async ({ page }) => {
    await openLog(page);
    await page.addStyleTag({ content: LIST_VARS });
    await commitRow(page).locator('[data-gt-row="1"]').click();
    await page.mouse.move(0, 0);
    // The repository row is the keyboard's until something is clicked; it was lit as if selected.
    const top = page.getByTestId('changed-files').locator('[role="treeitem"]').first();
    await expect(top).toHaveClass(/gt-focused/);
    await expect(top).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  });

  test('Enter on the row the arrows reached selects it as the diff opens it', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="1"]').click();
    const files = page.getByTestId('changed-files');
    const app = files.getByRole('treeitem', { name: /app\.ts/ });
    const moved = files.getByRole('treeitem', { name: /new\.ts/ });
    await app.click();
    await page.keyboard.press('ArrowDown');
    // The arrows move the keyboard's row and nothing else.
    await expect(moved).toHaveClass(/gt-focused/);
    await expect(moved).toHaveAttribute('aria-selected', 'false');

    await page.keyboard.press('Enter');
    await expect
      .poll(async () => {
        const opened = (await posted(page)).filter((m) => m.method === 'log/openFileDiff').at(-1);
        return (opened?.params as { file?: { path: string } } | undefined)?.file?.path;
      })
      .toBe('src/new.ts');
    await expect(moved).toHaveAttribute('aria-selected', 'true');
    await expect(app).toHaveAttribute('aria-selected', 'false');
    await expect(page.getByRole('button', { name: 'Show History for Revision' })).toBeEnabled();
  });

  test('P12-T3: preview-on-click and Show History for Revision', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="1"]').click();
    const files = page.getByTestId('changed-files');

    // History needs a selected file row.
    const history = page.getByRole('button', { name: 'Show History for Revision' });
    await expect(history).toBeDisabled();
    await files.getByRole('treeitem', { name: /app\.ts/ }).click();
    await expect(history).toBeEnabled();
    await history.click();
    await expect
      .poll(async () =>
        (await posted(page)).some(
          (m) =>
            m.method === 'log/showFileHistory' &&
            (m.params as { path?: string } | undefined)?.path === 'src/app.ts',
        ),
      )
      .toBe(true);

    // Preview mode: a single click opens the diff.
    const before = (await posted(page)).filter((m) => m.method === 'log/openFileDiff').length;
    await page.getByRole('button', { name: 'Preview diff on click' }).click();
    await files.getByRole('treeitem', { name: /new\.ts/ }).click();
    await expect
      .poll(async () => (await posted(page)).filter((m) => m.method === 'log/openFileDiff').length)
      .toBeGreaterThan(before);
    // The list keeps the keyboard: it is being browsed, not left.
    const previewed = (await posted(page)).filter((m) => m.method === 'log/openFileDiff').at(-1);
    expect((previewed?.params as { browsing?: boolean }).browsing).toBe(true);
  });

  test('P12-T4: details carry subject, meta, committer, signature and ref chips', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="0"]').click();
    const details = page.getByTestId('details-panel');
    await expect(page.getByTestId('details-subject')).toContainText('subject of');
    await expect(details).toContainText('a@x.dev on');
    // Committer differs → the line renders; signature G → Good signature.
    await expect(page.getByTestId('details-committer')).toContainText('committed by Carol');
    await expect(page.getByTestId('details-signature')).toContainText('Good signature');
    await expect(details.locator('.gt-ref-tag')).toContainText('tag: v1.0');

    // The unsigned commit shows no signature row at all.
    await commitRow(page).locator('[data-gt-row="1"]').click();
    await expect(page.getByTestId('details-signature')).toHaveCount(0);
  });

  test('P12-T4: Copy Subject copies the subject, not the sha', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="1"]').click();
    await page.getByRole('button', { name: 'Copy Subject' }).click();
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const p = m.params as { text?: string } | undefined;
          return m.method === 'log/copy' && p?.text?.startsWith('subject of') === true;
        }),
      )
      .toBe(true);
  });

  test('P12-T4: a parent link asks the host and the reveal moves the selection', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="0"]').click();
    // Parents in the mock are rows 2 and 3 — click the first.
    await page.getByTestId('details-parent-0000000').first().click();
    await expect
      .poll(async () => (await posted(page)).some((m) => m.method === 'log/goTo'))
      .toBe(true);
    // The host's reveal event selects the parent row.
    await expect(commitRow(page).locator('[data-gt-row="2"] .gt-log-row')).toHaveClass(
      /gt-selected/,
    );
  });

  test('POST-P14fd: Show in Log from a file selects the commit, and that file alone in Changed Files', async ({ page }) => {
    await openLog(page);
    const show = (n: number, path?: string): Promise<void> =>
      page.evaluate(
        ([sha, file]) =>
          window.postMessage(
            { v: 1, id: `evtshow${sha}`, kind: 'evt', method: 'log/reveal', params: { sha, logTab: 'log', ...(file ? { path: file } : {}) } },
            '*',
          ),
        [n.toString(16).padStart(8, '0').repeat(5), path] as const,
      );
    const files = page.getByTestId('changed-files');
    const selected = files.locator('[role="treeitem"][aria-selected="true"]');
    await commitRow(page).locator('[data-gt-row="1"]').click();
    await files.getByRole('treeitem', { name: /app\.ts/ }).click();
    await files.getByRole('treeitem', { name: /new\.ts/ }).click({ modifiers: ['Control'] });
    await expect(selected).toHaveCount(2);

    // Another commit's: of the two files selected before, only the one named.
    await show(3, 'src/new.ts');
    await expect(commitRow(page).locator('[data-gt-row="3"] .gt-log-row')).toHaveClass(/gt-selected/);
    await expect(selected).toHaveCount(1);
    await expect(selected).toContainText('new.ts');
    // The same commit again, with its other file.
    await show(3, 'src/app.ts');
    await expect(selected).toContainText('app.ts');
    await expect(selected).toHaveCount(1);
    // A commit alone selects no file, and a file it does not have none either.
    await show(4);
    await expect(commitRow(page).locator('[data-gt-row="4"] .gt-log-row')).toHaveClass(/gt-selected/);
    await expect(selected).toHaveCount(0);
    await show(5, 'src/nowhere.ts');
    await expect(commitRow(page).locator('[data-gt-row="5"] .gt-log-row')).toHaveClass(/gt-selected/);
    await expect(files).toContainText('app.ts');
    await expect(selected).toHaveCount(0);
    // It is shown, not opened.
    expect((await posted(page)).filter((m) => m.method === 'log/openFileDiff')).toEqual([]);
  });

  /** POST-P14fe: VS Code's reveal key in Changed Files, which its menu shows. */
  test.describe('POST-P14fe the reveal key in Changed Files', () => {
    const reveals = async (page: Page): Promise<unknown[]> =>
      (await posted(page)).filter((m) => m.method === 'revealKey/reveal').map((m) => m.params);
    const focusReports = async (page: Page): Promise<unknown[]> =>
      (await posted(page))
        .filter((m) => m.method === 'revealKey/focus')
        .map((m) => (m.params as { focused?: boolean } | undefined)?.focused);
    const hostAsks = (page: Page) =>
      page.evaluate(() =>
        window.postMessage({ v: 1, id: 'evt-reveal', kind: 'evt', method: 'revealKey/pressed', params: {} }, '*'),
      );
    const fileRow = (page: Page, name: RegExp) =>
      page.locator('[data-testid="changed-files"]:visible').getByRole('treeitem', { name });

    test("the keyboard's row: a file, a folder, not the rest of a selection", async ({ page }) => {
      await openLog(page);
      await commitRow(page).locator('[data-gt-row="1"]').click();
      await fileRow(page, /^app\.ts/).click();
      await expect.poll(() => focusReports(page)).toEqual([true]);
      await hostAsks(page);
      await expect.poll(() => reveals(page)).toEqual([{ repoRoot: '/repo', relPath: 'src/app.ts' }]);
      // A Ctrl+click adds to the selection; the row Enter opens is still the first.
      await fileRow(page, /^new\.ts/).click({ modifiers: ['Control'] });
      await expect(fileRow(page, /^app\.ts/)).toHaveClass(/gt-focused/);
      await hostAsks(page);
      await expect.poll(async () => (await reveals(page)).slice(1)).toEqual([{ repoRoot: '/repo', relPath: 'src/app.ts' }]);
      await fileRow(page, /^src, 2 files$/).click();
      await hostAsks(page);
      await expect.poll(async () => (await reveals(page)).slice(2)).toEqual([{ repoRoot: '/repo', folder: 'src' }]);
    });

    test('while the commits have the keyboard, the key is not the files’', async ({ page }) => {
      await openLog(page);
      await commitRow(page).locator('[data-gt-row="1"]').click();
      await fileRow(page, /^app\.ts/).click();
      await commitRow(page).locator('[data-gt-row="2"]').click();
      await expect.poll(() => focusReports(page)).toEqual([true, false]);
      await hostAsks(page);
      await page.waitForTimeout(150);
      expect(await reveals(page)).toEqual([]);
    });

    test('with two Log tabs, the one on show answers', async ({ page }) => {
      await openLog(page);
      await commitRow(page).locator('[data-gt-row="1"]').click();
      await fileRow(page, /^app\.ts/).click();
      await page.getByRole('button', { name: 'Open Another Log Tab' }).click();
      const second = page.getByTestId('log-tab-log-1');
      await expect(second.getByTestId('log-row-1')).toBeVisible();
      await expect.poll(async () => (await focusReports(page)).at(-1)).toBe(false);
      await second.getByTestId('log-rows').locator('[data-gt-row="1"]').click();
      await second.getByTestId('changed-files').getByRole('treeitem', { name: /^new\.ts/ }).click();
      await expect.poll(async () => (await focusReports(page)).at(-1)).toBe(true);
      await hostAsks(page);
      await expect.poll(() => reveals(page)).toEqual([{ repoRoot: '/repo', relPath: 'src/new.ts' }]);
      await page.waitForTimeout(150);
      expect(await reveals(page)).toHaveLength(1);
    });

    test.describe('on Windows', () => {
      test.use({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Code/1.144.0 Chrome/138.0.0.0 Electron/37.0.0 Safari/537.36' });

      test('Shift+Alt+R shows the row itself, once, and never reaches VS Code', async ({ page }) => {
        await openLog(page);
        await page.evaluate(() => {
          const w = window as unknown as { __heard: string[] };
          w.__heard = [];
          window.addEventListener('keydown', (e) => w.__heard.push(e.key));
        });
        await commitRow(page).locator('[data-gt-row="1"]').click();
        await fileRow(page, /^app\.ts/).click();
        await page.keyboard.press('Shift+Alt+R');
        await expect.poll(() => reveals(page)).toEqual([{ repoRoot: '/repo', relPath: 'src/app.ts' }]);
        await page.waitForTimeout(150);
        expect(await reveals(page)).toHaveLength(1);
        const heard = await page.evaluate(() => (window as unknown as { __heard: string[] }).__heard);
        expect(heard.filter((k) => k.toLowerCase() === 'r')).toEqual([]);
        await expect(fileRow(page, /^app\.ts/)).toBeFocused();
      });
    });
  });

  test('P12-T4: Contained-in-branches is lazy — nothing runs until the click', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="1"]').click();
    await expect(page.getByTestId('details-contained-link')).toBeVisible();
    expect(
      await page.evaluate(() => (window as unknown as { __containsCalls?: number }).__containsCalls ?? 0),
    ).toBe(0);

    await page.getByTestId('details-contained-link').click();
    await expect(page.getByTestId('details-contained')).toContainText('release');
    expect(
      await page.evaluate(() => (window as unknown as { __containsCalls?: number }).__containsCalls ?? 0),
    ).toBe(1);
  });

  test('P12-T4: the body linkifies URLs and configured issue keys', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="1"]').click();
    const body = page.getByTestId('details-body');
    await expect(body.locator('a[href="https://example.com/doc"]')).toHaveText(
      'https://example.com/doc',
    );
    await expect(body.locator('a[href="https://tracker.example/browse/GT-123"]')).toHaveText(
      'GT-123',
    );
  });

  test('search text is applied once typing pauses, not on every keystroke', async ({ page }) => {
    await openLog(page);
    const search = page.getByLabel('Search commit messages');
    const textFilters = async (): Promise<string[]> =>
      (await posted(page))
        .filter((m) => m.method === 'log/setFilter')
        .map((m) => (m.params as { filter?: { text?: { q: string } } }).filter?.text?.q ?? '');
    await search.pressSequentially('parser', { delay: 30 });
    // What is typed shows at once, ahead of the filter.
    await expect(search).toHaveValue('parser');
    await expect.poll(textFilters).toEqual(['parser']);

    // Enter does not wait for the pause.
    await search.pressSequentially(' fix', { delay: 10 });
    await search.press('Enter');
    expect(await textFilters()).toEqual(['parser', 'parser fix']);
  });

  test('filter bar round-trips: search text and sort produce setFilter', async ({ page }) => {
    await openLog(page);
    await page.getByLabel('Search commit messages').fill('bugfix');
    await expect
      .poll(async () =>
        (await posted(page)).some(
          (m) =>
            m.method === 'log/setFilter' &&
            (m.params as { filter?: { text?: { q: string } } }).filter?.text?.q === 'bugfix',
        ),
      )
      .toBe(true);

    // The mock's log is topologically sorted; Graph Options ▾ moves it to date order.
    await page.getByRole('button', { name: 'Graph Options' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'By Commit Date' }).click();
    await expect
      .poll(async () =>
        (await posted(page)).some(
          (m) =>
            m.method === 'log/setFilter' &&
            (m.params as { filter?: { sort?: string } }).filter?.sort === 'date',
        ),
      )
      .toBe(true);
  });

  // POST-P14ey: it went blank, with a lone "Load more" and no word why.
  test('an expression git cannot read says why under the field, and the list stays as it stood', async ({ page }) => {
    await openLog(page);
    const list = page.getByRole('listbox', { name: 'Commits' });
    const field = page.getByLabel('Search commit messages');
    const why = page.getByTestId('log-refused');
    const header = page.locator('[data-pane-header="commits"]');
    const height = (await header.boundingBox())!.height;
    await page.getByRole('button', { name: 'Regex' }).click();
    // The switch turns with the reset; the rows after it are the ones to keep.
    await expect(page.getByRole('button', { name: 'Regex' })).toHaveAttribute('aria-pressed', 'true');
    await commitRow(page).locator('[data-gt-row="3"]').click();
    await list.evaluate((el) => {
      el.scrollTop = 480;
    });
    const resets = async (): Promise<number> =>
      (await posted(page)).filter((m) => m.method === 'log/page' && (m.params as { page: number }).page === 0).length;
    const before = await resets();

    await field.fill('jira-(');
    await expect(why).toHaveText('Invalid expression: missing closing parenthesis');
    await expect(field).toHaveAttribute('aria-invalid', 'true');
    await expect(field).toHaveValue('jira-(');
    await expect(page.getByTestId('log-status')).toHaveText('Invalid expression: missing closing parenthesis');
    // Nothing moved and nothing was read again: scroll, selection, the header's height.
    expect(await list.evaluate((el) => el.scrollTop)).toBe(480);
    expect((await header.boundingBox())!.height).toBe(height);
    expect(await resets()).toBe(before);
    // It begins under the field, not at the pane's far edge.
    expect((await why.boundingBox())!.x).toBeLessThan((await header.boundingBox())!.x + 100);

    // Still refused as it is typed on: the switches show what was asked for.
    await field.fill('jira-(a');
    await expect.poll(async () => ((await posted(page)).filter((m) => m.method === 'log/setFilter').at(-1)!.params as { filter: { text: { q: string } } }).filter.text.q).toBe('jira-(a');
    await expect(why).toBeVisible();
    await expect(page.getByRole('button', { name: 'Regex' })).toHaveAttribute('aria-pressed', 'true');

    // As plain words it is no expression, so there is nothing to complain of.
    await page.getByRole('button', { name: 'Regex' }).click();
    await expect(why).toHaveCount(0);
    await expect(field).toHaveAttribute('aria-invalid', 'false');
    expect(await list.evaluate((el) => el.scrollTop)).toBe(480);
    await list.evaluate((el) => {
      el.scrollTop = 0;
    });
    await expect(commitRow(page).locator('[data-gt-row="3"]')).toHaveAttribute('aria-selected', 'true');
  });

  test('a tab that starts with an expression git cannot read says so at once', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __mockTabs: unknown }).__mockTabs = [
        {
          id: 'log',
          filter: { sort: 'topo', refs: 'HEAD', text: { q: 'a(', regex: true, matchCase: false } },
          closable: false,
        },
      ];
    });
    await openLog(page);
    await expect(page.getByTestId('log-refused')).toHaveText('Invalid expression: missing closing parenthesis');
    await expect(page.getByLabel('Search commit messages')).toHaveValue('a(');
    await expect(commitRow(page).locator('[data-gt-row="0"]')).toBeVisible();
  });

  test('P12-T5: Branch ▾ is a real multi-select with search, favorites first', async ({ page }) => {
    await openLog(page);
    await page.getByTestId('filter-branch').click();
    const panel = page.getByTestId('filter-branch-panel');
    await expect(panel).toBeVisible();
    // Favorites first: release (★) lists before main inside the locals block.
    const labels = await panel.locator('.gt-filter-checkrow-label').allTextContents();
    expect(labels.indexOf('release')).toBeLessThan(labels.indexOf('main'));
    await expect(panel.locator('.gt-filter-star')).toHaveCount(1);

    await panel.getByLabel('Search refs').fill('f1');
    // The presets are radio buttons above the list: the first checkbox is the first match.
    await panel.getByRole('checkbox').nth(0).click();
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const f = (m.params as { filter?: { refs?: unknown } } | undefined)?.filter;
          return m.method === 'log/setFilter' && JSON.stringify(f?.refs) === '["feature/f1"]';
        }),
      )
      .toBe(true);
  });

  test('Branch ▾ names HEAD as a preset, checked by default', async ({ page }) => {
    await openLog(page);
    await page.getByTestId('filter-branch').click();
    const panel = page.getByTestId('filter-branch-panel');
    const head = panel.getByRole('radio', { name: 'HEAD (Current)' });
    const all = panel.getByRole('radio', { name: 'All branches' });

    // The default filter is HEAD (`DEFAULT_FILTER`), and the dropdown says so
    // instead of leaving it as the unnamed absence of a branch filter.
    await expect(panel.locator('.gt-filter-checkrow-label').first()).toHaveText('HEAD (Current)');
    await expect(head).toBeChecked();
    await expect(all).not.toBeChecked();

    await all.click();
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const f = (m.params as { filter?: { refs?: unknown } } | undefined)?.filter;
          return m.method === 'log/setFilter' && f?.refs === 'ALL';
        }),
      )
      .toBe(true);
    await expect(head).not.toBeChecked();

    // The presets are mutually exclusive both ways round.
    await head.click();
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const f = (m.params as { filter?: { refs?: unknown } } | undefined)?.filter;
          return m.method === 'log/setFilter' && f?.refs === 'HEAD';
        }),
      )
      .toBe(true);
    await expect(head).toBeChecked();
    await expect(all).not.toBeChecked();
  });

  test('Branch ▾ presets clear a range, and neither reads as active under one', async ({ page }) => {
    await openLog(page);
    // What `Compare with current` / `Show in log` after an update produce: a
    // range and no refs. The range outranks refs in the argv build, so a preset
    // must not claim to be on — and picking one must drop the range.
    await page.evaluate(() => {
      window.postMessage(
        {
          v: 1,
          id: 'evtreset-range',
          kind: 'evt',
          method: 'log/reset',
          params: {
            repoRoot: '/repo',
            repoLabel: 'repo',
            filter: { sort: 'topo', refs: 'ALL', range: { a: 'feature/f1', b: 'main' } },
            laneWidth: 12,
          },
        },
        '*',
      );
    });
    await expect(page.getByTestId('filter-branch')).toContainText('feature/f1...main');

    await page.getByTestId('filter-branch').click();
    const panel = page.getByTestId('filter-branch-panel');
    await expect(panel.getByRole('radio', { name: 'HEAD (Current)' })).not.toBeChecked();
    await expect(panel.getByRole('radio', { name: 'All branches' })).not.toBeChecked();

    await panel.getByRole('radio', { name: 'All branches' }).click();
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const f = (m.params as { filter?: { refs?: unknown; range?: unknown } } | undefined)
            ?.filter;
          return m.method === 'log/setFilter' && f?.refs === 'ALL' && f?.range === undefined;
        }),
      )
      .toBe(true);
  });

  /** The host turning a tab into a comparison of two branches. */
  const compareTab = (page: Page, a = 'feature/f1', b = 'main') =>
    page.evaluate(
      (range) => {
        window.postMessage(
          {
            v: 1,
            id: 'evtreset-range',
            kind: 'evt',
            method: 'log/reset',
            params: { repoRoot: '/repo', repoLabel: 'repo', filter: { sort: 'topo', range }, laneWidth: 12 },
          },
          '*',
        );
      },
      { a, b },
    );

  test('a comparison says what its marks mean, and how many commits each side has', async ({ page }) => {
    await openLog(page);
    await expect(page.getByTestId('compare-strip')).toHaveCount(0);
    await compareTab(page);
    const strip = page.getByTestId('compare-strip');
    await expect(strip).toContainText('2 commits only on feature/f1');
    await expect(strip).toContainText('3 commits only on main');
  });

  test('a comparison still names its sides when a count cannot be read', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __mockRangeCounts: null }).__mockRangeCounts = null;
    });
    await openLog(page);
    await compareTab(page);
    await expect(page.getByTestId('compare-strip')).toContainText('Only on feature/f1');
  });

  test('Show Files Diff asks the host for every file between the two ends', async ({ page }) => {
    await openLog(page);
    await compareTab(page);
    await page.getByTestId('compare-strip').getByRole('button', { name: 'Show Files Diff' }).click();
    await expect.poll(async () => (await posted(page)).some((m) => m.method === 'log/showFilesDiff')).toBe(true);
  });

  test('the commits an update brought in are not a comparison: no line', async ({ page }) => {
    await openLog(page);
    await compareTab(page, 'a'.repeat(40), 'b'.repeat(40));
    await expect(page.getByTestId('filter-branch')).toContainText('aaaaaaa');
    await expect(page.getByTestId('compare-strip')).toHaveCount(0);
  });

  test('leaving the comparison takes the line away', async ({ page }) => {
    await openLog(page);
    await compareTab(page);
    await expect(page.getByTestId('compare-strip')).toBeVisible();
    await page.evaluate(() => {
      window.postMessage(
        {
          v: 1,
          id: 'evtreset-plain',
          kind: 'evt',
          method: 'log/reset',
          params: { repoRoot: '/repo', repoLabel: 'repo', filter: { sort: 'topo', refs: 'HEAD' }, laneWidth: 12 },
        },
        '*',
      );
    });
    await expect(page.getByTestId('compare-strip')).toHaveCount(0);
  });

  test('P4 auto-refresh: a preserved reset keeps the focused commit', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="4"]').click();
    await expect(commitRow(page).locator('[data-gt-row="4"] .gt-log-row')).toHaveClass(
      /gt-selected/,
    );

    // What the host sends when history moved under the user (a commit, a
    // pull, a rebase) rather than because they asked for a new view.
    await postReset(page, { preserve: true });

    // The rows are rebuilt, but the commit they were reading comes back.
    await expect(commitRow(page).locator('[data-gt-row="4"] .gt-log-row')).toHaveClass(
      /gt-selected/,
    );
    await expect(page.getByTestId('details-body')).toBeVisible();
  });

  test('auto-refresh never blanks the graph or the panes while it re-reads', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="4"]').click();
    await expect(page.getByTestId('details-body')).toBeVisible();

    // Sampled every frame from the reset until page 0 is back: the rows and
    // the details stay on screen throughout — the flash after a cherry-pick or
    // a push was them being emptied and repainted.
    const emptiest = await page.evaluate(async () => {
      const count = (): number => document.querySelectorAll('[data-testid^="log-row-"]').length;
      const details = (): number => document.querySelectorAll('[data-testid="details-body"]').length;
      let rows = count();
      let panes = details();
      window.postMessage(
        {
          v: 1,
          id: 'evtreset-flash',
          kind: 'evt',
          method: 'log/reset',
          params: { repoRoot: '/repo', repoLabel: 'repo', filter: { sort: 'topo', refs: 'HEAD' }, laneWidth: 12, preserve: true },
        },
        '*',
      );
      for (let frame = 0; frame < 30; frame++) {
        await new Promise((r) => requestAnimationFrame(() => r(undefined)));
        rows = Math.min(rows, count());
        panes = Math.min(panes, details());
      }
      return { rows, panes };
    });
    expect(emptiest.rows).toBeGreaterThan(0);
    expect(emptiest.panes).toBeGreaterThan(0);
    await expect(commitRow(page).locator('[data-gt-row="4"] .gt-log-row')).toHaveClass(/gt-selected/);
  });

  test('Refresh log turns until the rows are re-read, and keeps the graph and the selection', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      (window as unknown as { __mockHoldRefresh: boolean }).__mockHoldRefresh = true;
    });
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="4"]').click();
    const refresh = page.getByRole('button', { name: 'Refresh log' });
    const refreshes = async () =>
      (await posted(page)).filter((m) => m.kind === 'req' && m.method === 'log/refresh').length;

    await refresh.click();
    await expect(refresh).toHaveAttribute('aria-busy', 'true');
    await expect(refresh.locator('.codicon-refresh')).toHaveClass(/gt-spin/);
    // The host has not re-read yet: still turning past the minimum, and a
    // second click asks for nothing more.
    await page.waitForTimeout(800);
    await expect(refresh).toHaveAttribute('aria-busy', 'true');
    await refresh.click();
    expect(await refreshes()).toBe(1);

    const pages = async () => (await posted(page)).filter((m) => m.method === 'log/page').length;
    const before = await pages();
    await page.evaluate(() => (window as unknown as { __releaseRefresh: () => void }).__releaseRefresh());
    await expect.poll(pages).toBeGreaterThan(before);
    await expect(refresh).not.toHaveAttribute('aria-busy', 'true');
    // Re-read in place, as IntelliJ's Refresh does: the commit stays selected.
    await expect(page.getByTestId('log-row-0')).toBeVisible();
    await expect(commitRow(page).locator('[data-gt-row="4"] .gt-log-row')).toHaveClass(/gt-selected/);
  });

  test('P4 auto-refresh: a user-asked reset still clears the selection', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="4"]').click();
    await expect(commitRow(page).locator('[data-gt-row="4"] .gt-log-row')).toHaveClass(
      /gt-selected/,
    );

    // No `preserve`: a filter change or a root switch.
    await postReset(page, {});

    await expect(page.getByTestId('log-row-0')).toBeVisible();
    await expect(commitRow(page).locator('[data-gt-row="4"] .gt-log-row')).not.toHaveClass(
      /gt-selected/,
    );
  });

  test('P4 auto-refresh: with nothing selected the scroll position survives', async ({ page }) => {
    await openLog(page);
    const list = page.getByRole('listbox', { name: 'Commits' });
    await list.evaluate((el) => {
      el.scrollTop = 600 * 24;
    });
    await expect(page.getByTestId('log-row-600')).toBeVisible();

    await postReset(page, { preserve: true });

    // Anchored on the row that was at the top — not thrown back to the newest
    // commit, and without inventing a selection the user never made.
    await expect(page.getByTestId('log-row-600')).toBeVisible();
    expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(500 * 24);
    expect(await commitRow(page).locator('.gt-log-row.gt-selected').count()).toBe(0);
  });

  /** Commits made since the list was read: page 0 starts with them. */
  const commitsMade = (page: Page, n: number) =>
    page.evaluate((count) => {
      (window as unknown as { __mockNewCommits: number }).__mockNewCommits = count;
    }, n);

  test('a commit made with the list on top shows as its first row', async ({ page }) => {
    await openLog(page);
    const list = page.getByRole('listbox', { name: 'Commits' });
    await commitsMade(page, 1);
    await postReset(page, { preserve: true });
    // IntelliJ's SelectionSnapshot: a list on top stays on top. Keeping the old
    // first row first put the new commit one row above the window, and the
    // log looked as if nothing had happened.
    await expect(page.getByTestId('log-row-0')).toContainText('new commit 1');
    await expect(page.getByTestId('log-row-0')).toBeInViewport();
    await expect(page.getByTestId('log-row-1')).toContainText('commit 0');
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
  });

  test('on top with a commit selected, the new commit shows and the selection moves down with its row', async ({
    page,
  }) => {
    await openLog(page);
    const list = page.getByRole('listbox', { name: 'Commits' });
    await commitRow(page).locator('[data-gt-row="3"]').click();
    await commitsMade(page, 2);
    await postReset(page, { preserve: true });
    await expect(page.getByTestId('log-row-0')).toContainText('new commit 2');
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
    await expect(commitRow(page).locator('[data-gt-row="5"] .gt-log-row')).toHaveClass(/gt-selected/);
    await expect(page.getByTestId('log-row-5')).toContainText('commit 3');
  });

  test('scrolled down, the row under the top edge keeps its place to the pixel when commits arrive', async ({
    page,
  }) => {
    await openLog(page);
    const list = page.getByRole('listbox', { name: 'Commits' });
    await list.evaluate((el) => {
      el.scrollTop = 600 * 24 + 10;
    });
    await expect(page.getByTestId('log-row-600')).toBeVisible();
    await commitsMade(page, 2);
    await postReset(page, { preserve: true });
    // `commit 600` is row 602 now, still 10 px past the top edge.
    await expect(page.getByTestId('log-row-602')).toContainText('commit 600');
    await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(602 * 24 + 10);
  });

  test('scrolled down with a commit selected on screen, that row keeps its place', async ({ page }) => {
    await openLog(page);
    const list = page.getByRole('listbox', { name: 'Commits' });
    await list.evaluate((el) => {
      el.scrollTop = 600 * 24;
    });
    await commitRow(page).locator('[data-gt-row="604"]').click();
    const gap = await page.getByTestId('log-row-604').evaluate((row) => {
      const box = row.closest('.gt-virtual-list')!.getBoundingClientRect();
      return row.getBoundingClientRect().top - box.top;
    });
    await commitsMade(page, 3);
    await postReset(page, { preserve: true });
    await expect(page.getByTestId('log-row-607')).toContainText('commit 604');
    await expect(commitRow(page).locator('[data-gt-row="607"] .gt-log-row')).toHaveClass(/gt-selected/);
    await expect
      .poll(() =>
        page.getByTestId('log-row-607').evaluate((row) => {
          const box = row.closest('.gt-virtual-list')!.getBoundingClientRect();
          return row.getBoundingClientRect().top - box.top;
        }),
      )
      .toBe(gap);
  });

  test("after a replay, scrolling on asks for the host's next page, not page 1 again", async ({ page }) => {
    await openLog(page);
    // The host replays every row it holds as page 0 (a re-posted request it had
    // already answered), saying its paging is at page 5.
    await page.evaluate(() => {
      const sha = (i: number): string => i.toString(16).padStart(8, '0').repeat(5);
      const rows = Array.from({ length: 30 }, (_, i) => ({
        sha: sha(i),
        subject: `commit ${i}`,
        authorName: 'Alice',
        authorTime: 1700000000 - i * 3600,
        parents: [sha(i + 1)],
        refs: [],
        graph: {
          nodeLane: 0,
          colorIdx: 0,
          lanesBefore: i === 0 ? [] : [{ lane: 0, colorIdx: 0 }],
          joins: [],
          forks: [{ lane: 0, colorIdx: 0, kind: 'first' }],
          continues: [],
        },
      }));
      window.postMessage(
        { v: 1, id: 'evt-replay', kind: 'evt', method: 'log/rows', params: { page: 0, rows, eof: false, next: 5 } },
        '*',
      );
    });
    // Thirty rows fill no list: it asks for more at once.
    await expect
      .poll(async () =>
        (await posted(page))
          .filter((m) => m.method === 'log/page')
          .map((m) => (m.params as { page: number }).page),
      )
      .toContain(5);
    const asked = (await posted(page)).filter((m) => m.method === 'log/page').map((m) => (m.params as { page: number }).page);
    expect(asked).not.toContain(1);
  });

  test('P12-T5: User ▾ offers Me and searchable authors', async ({ page }) => {
    await openLog(page);
    await page.getByTestId('filter-user').click();
    const panel = page.getByTestId('filter-user-panel');
    await expect(panel).toContainText('Me (a@x.dev)');
    await expect(panel).toContainText('Carol <c@x.dev>');
    await panel.getByRole('checkbox').first().click(); // Me
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const f = (m.params as { filter?: { authors?: string[] } } | undefined)?.filter;
          return m.method === 'log/setFilter' && f?.authors?.[0] === 'a@x.dev';
        }),
      )
      .toBe(true);
  });

  test('a filter panel closes when its webview loses focus, as after a click elsewhere in VS Code', async ({
    page,
  }) => {
    // Such a click never reaches the webview's document; its window's blur does.
    await openLog(page);
    await page.getByTestId('filter-user').click();
    await expect(page.getByTestId('filter-user-panel')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(page.getByTestId('filter-user-panel')).toHaveCount(0);
    // The chip opens it again as before.
    await page.getByTestId('filter-user').click();
    await expect(page.getByTestId('filter-user-panel')).toBeVisible();
  });

  test('P12-T5: Date ▾ presets and Paths ▾ multi-entry compose the filter', async ({ page }) => {
    await openLog(page);
    await page.getByTestId('filter-date').click();
    await page.getByTestId('filter-date-panel').getByRole('button', { name: 'Today' }).click();
    const today = new Date().toISOString().slice(0, 10);
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const f = (m.params as { filter?: { dateRange?: { from?: string } } } | undefined)?.filter;
          return m.method === 'log/setFilter' && f?.dateRange?.from === today;
        }),
      )
      .toBe(true);

    await page.getByTestId('filter-paths').click();
    const paths = page.getByTestId('filter-paths-panel');
    await paths.getByLabel('Add path').fill('src/a.ts');
    await paths.getByLabel('Add path').press('Enter');
    await paths.getByLabel('Add path').fill('docs/b.md');
    await paths.getByLabel('Add path').press('Enter');
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const f = (m.params as { filter?: { paths?: string[] } } | undefined)?.filter;
          return m.method === 'log/setFilter' && JSON.stringify(f?.paths) === '["src/a.ts","docs/b.md"]';
        }),
      )
      .toBe(true);
    // Both choosers delegate to the host, which owns the file dialogs.
    await paths.getByRole('button', { name: 'Select…', exact: true }).click();
    expect((await posted(page)).some((m) => m.method === 'log/pickPaths')).toBe(true);
    await page.getByTestId('filter-paths').click();
    await page.getByTestId('filter-paths-panel').getByRole('button', { name: 'Select in Tree…' }).click();
    expect((await posted(page)).some((m) => m.method === 'log/pickPathsInTree')).toBe(true);
  });

  test('Paths ▾ lists the workspace roots and switching one moves the log', async ({ page }) => {
    await openLog(page);
    // With more than one repository the chip names the one on show — nothing
    // else on the bar does — but there is nothing to clear until a path is set.
    const chip = page.getByTestId('filter-paths');
    await expect(chip).toHaveText(/repo/);
    await expect(page.getByRole('button', { name: 'Clear Paths' })).toHaveCount(0);

    await chip.click();
    const paths = page.getByTestId('filter-paths-panel');

    // Every root the workspace has, with the one on show already marked.
    await expect(paths.getByText('Roots')).toBeVisible();
    await expect(paths.getByTestId('filter-root-repo')).toBeChecked();
    await expect(paths.getByTestId('filter-root-other')).not.toBeChecked();

    // Re-picking the root already on show must not restart the session — the
    // host re-runs the whole log on `setRoot`, and rows/selection go with it.
    await paths.getByTestId('filter-root-repo').click();
    expect((await posted(page)).some((m) => m.method === 'log/setRoot')).toBe(false);

    await paths.getByTestId('filter-root-other').click();
    await expect
      .poll(async () =>
        (await posted(page)).some(
          (m) =>
            m.method === 'log/setRoot' && (m.params as { root?: string } | undefined)?.root === '/other',
        ),
      )
      .toBe(true);
    // Picking a root closes the panel, like every other one-shot filter row.
    await expect(paths).toBeHidden();
  });

  test('P12-T5: a hash in the text field navigates; the toolbar goes to refs', async ({ page }) => {
    await openLog(page);
    const search = page.getByLabel('Search commit messages');
    await search.fill('00000005'.repeat(5));
    await search.press('Enter');
    await expect
      .poll(async () => (await posted(page)).some((m) => m.method === 'log/goToRef'))
      .toBe(true);
    await page.getByRole('button', { name: 'Go to Hash/Branch/Tag' }).click();
    expect(
      (await posted(page)).filter((m) => m.method === 'log/goToRef').length,
    ).toBeGreaterThanOrEqual(2);
  });

  test('P12-T5: saved filters apply and save', async ({ page }) => {
    await openLog(page);
    await page.getByRole('button', { name: 'Saved filters' }).click();
    await page.getByRole('menuitem', { name: 'mine only' }).click();
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const f = (m.params as { filter?: { authors?: string[] } } | undefined)?.filter;
          return m.method === 'log/setFilter' && f?.authors?.[0] === 'a@x.dev';
        }),
      )
      .toBe(true);

    await page.getByRole('button', { name: 'Saved filters' }).click();
    await page.getByRole('menuitem', { name: 'Save current filter…' }).click();
    await expect
      .poll(async () => (await posted(page)).some((m) => m.method === 'log/savePreset'))
      .toBe(true);
  });

  test('Show Details hides the whole right column and brings it back as it was (POST-P14er)', async ({ page }) => {
    await openLog(page);
    const button = page.getByRole('button', { name: 'Show Details' });
    const sash = page.getByRole('separator', { name: 'Log panes' });
    const files = page.getByTestId('changed-files');
    const box = async (id: string) => (await page.getByTestId(id).boundingBox())!;
    const top = () => page.getByTestId('log-rows').locator('.gt-virtual-list').evaluate((el) => el.scrollTop);

    // Something in each pane to keep: a scrolled list, a commit, a file of it.
    await page.getByTestId('log-rows').locator('.gt-virtual-list').evaluate((el) => (el.scrollTop = 200));
    await commitRow(page).locator('[data-gt-row="12"]').click();
    await files.getByText('app.ts').click();
    await expect(files.locator('[aria-selected="true"]')).toContainText('app.ts');
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(button).toHaveAttribute('title', 'Show Details: Changed Files and Commit Details');
    const wide = (await box('pane-commits')).width;
    const details = await box('pane-details');
    const scrolled = await top();

    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('pane-files')).toBeHidden();
    await expect(page.getByTestId('pane-details')).toBeHidden();
    await expect(page.getByTestId('pane-files-collapsed')).toHaveCount(0);
    await expect(sash).toBeHidden();
    // The commits reach the window's right edge, where they were scrolled to.
    const shell = await box('log-shell');
    const commits = await box('pane-commits');
    expect(commits.x + commits.width).toBeCloseTo(shell.x + shell.width, 0);
    expect(await top()).toBe(scrolled);
    await expect(commitRow(page).locator('[data-gt-row="12"]')).toHaveAttribute('aria-selected', 'true');

    await button.click();
    await expect(page.getByTestId('pane-details')).toBeVisible();
    expect((await box('pane-commits')).width).toBeCloseTo(wide, 0);
    expect(await box('pane-details')).toEqual(details);
    expect(await top()).toBe(scrolled);
    await expect(files.locator('[aria-selected="true"]')).toContainText('app.ts');
  });

  test('a hidden right column survives a reload, and Tab stays on the panes on show (POST-P14er)', async ({ page }) => {
    await openLog(page);
    await page.getByRole('button', { name: 'Show Details' }).click();
    await page.reload();
    await expect(page.getByTestId('log-row-0')).toBeVisible();
    await expect(page.getByTestId('pane-files')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Show Details' })).toHaveAttribute('aria-pressed', 'false');

    await page.locator('[data-pane-header="commits"]').focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-pane-header="branches"]')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('[data-pane-header="commits"]')).toBeFocused();
  });

  test('P12-T5: Highlight my commits marks my rows only', async ({ page }) => {
    await openLog(page);
    await page.getByRole('button', { name: 'Highlight my commits' }).click();
    // Alice authors rows where i % 3 === 0; Bob the rest.
    await expect(commitRow(page).locator('[data-gt-row="0"] .gt-log-row')).toHaveClass(/gt-mine/);
    await expect(commitRow(page).locator('[data-gt-row="1"] .gt-log-row')).not.toHaveClass(/gt-mine/);
  });

  test('keyboard: arrows navigate, ctrl+c copies the sha', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="0"]').click();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Control+c');
    await expect
      .poll(async () => (await posted(page)).some((m) => m.method === 'log/copy'))
      .toBe(true);
  });

  test('P10-T2: focusFilter event moves focus into the search box', async ({ page }) => {
    await openLog(page);
    await page.evaluate(() => {
      window.postMessage({ v: 1, id: 'evtff', kind: 'evt', method: 'log/focusFilter', params: {} }, '*');
    });
    await expect(page.getByLabel('Search commit messages')).toBeFocused();
  });

  test('P10-T2: aria-live region announces loaded commits', async ({ page }) => {
    await openLog(page);
    const status = page.getByTestId('log-status');
    await expect(status).toHaveAttribute('aria-live', 'polite');
    await expect(status).toContainText('2000 commits loaded');
  });

  test('P10-T2: rows carry IntelliJ-style screen-reader labels', async ({ page }) => {
    await openLog(page);
    const label = await commitRow(page).locator('[data-gt-row="0"]').getAttribute('aria-label');
    expect(label).toContain('commit commit 0 by Alice');
    expect(label).toContain('branch main');
    const plain = await commitRow(page).locator('[data-gt-row="1"]').getAttribute('aria-label');
    expect(plain).toContain('commit commit 1 by Bob');
    expect(plain).not.toContain('branch');
  });

  test('POST-P14z: the row dates the commit exactly, and says so to a reader', async ({ page }) => {
    await openLog(page);
    const row = commitRow(page).locator('[data-gt-row="0"]');
    // Locale-tolerant on purpose — the separator and the field order are the
    // host's business. What must be there is a calendar date AND a clock time,
    // which is exactly what an age (`10d`, `3mo`) cannot give.
    const dateAndTime = /\d{1,4}[./-]\d{1,2}[./-]\d{1,4}\s+\d{1,2}:\d{2}/u;
    await expect(row).toHaveText(dateAndTime);
    expect(await row.getAttribute('aria-label')).toMatch(dateAndTime);
    // The shapes this replaced. A reader had no way to tell two `2mo` rows
    // six weeks apart from each other.
    await expect(row).not.toHaveText(/\b\d+(?:m|h|d)\s+·/u);
  });

  test('P12-T1: four named panes render inside the Log tab', async ({ page }) => {
    await openLog(page);
    await expect(page.getByRole('tab', { name: 'Log' })).toBeVisible();
    for (const id of ['branches', 'commits', 'files', 'details']) {
      await expect(page.getByTestId(`pane-${id}`)).toBeVisible();
    }
    // Screen readers hear the pane names from the headers.
    await expect(page.locator('[data-pane-header="branches"]')).toHaveAttribute(
      'aria-label',
      'Branches pane',
    );
    // The centre pane never collapses; the side panes carry the chevron.
    await expect(
      page.getByTestId('pane-commits').getByRole('button', { name: /Collapse/ }),
    ).toHaveCount(0);
    await expect(
      page.getByTestId('pane-branches').getByRole('button', { name: 'Collapse Branches' }),
    ).toHaveCount(1);
  });

  test('P12-T1: Tab cycles the pane headers with a visible focus model', async ({ page }) => {
    await openLog(page);
    await page.locator('[data-pane-header="branches"]').focus();
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-pane-header="commits"]')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-pane-header="files"]')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-pane-header="details"]')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-pane-header="branches"]')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('[data-pane-header="details"]')).toBeFocused();
  });

  test('P12-T1: collapsing a pane folds it to a bar and keeps its state', async ({ page }) => {
    await openLog(page);
    // Select a commit so the panes hold state worth keeping.
    await commitRow(page).locator('[data-gt-row="1"]').click();
    await expect(page.getByTestId('changed-files')).toContainText('app.ts');

    await page
      .getByTestId('pane-details')
      .getByRole('button', { name: 'Collapse Commit Details' })
      .click();
    await expect(page.getByTestId('pane-details')).toHaveCount(0);
    await expect(page.getByTestId('pane-details-collapsed')).toBeVisible();
    // The sibling keeps working while its neighbour is folded.
    await expect(page.getByTestId('changed-files')).toContainText('app.ts');

    await page.getByRole('button', { name: 'Expand Commit Details' }).click();
    await expect(page.getByTestId('details-panel')).toContainText('Alice');
  });

  /**
   * Only a drag moves a separator. A pane whose flex base size comes from its
   * own content makes flexbox re-proportion its siblings, so selecting a commit
   * with a long message line or a deep path used to squeeze Branches and
   * Commits sideways and Changed Files vertically — a layout that changed under
   * the user for merely looking at a commit.
   */
  test('P12-T1: selecting a wide commit does not move the pane separators', async ({ page }) => {
    await openLog(page);
    const geometry = async () => {
      const of = async (id: string) => {
        const b = await page.getByTestId(`pane-${id}`).boundingBox();
        expect(b, `pane-${id} has no box`).not.toBeNull();
        return b!;
      };
      return {
        branches: (await of('branches')).width,
        commits: (await of('commits')).width,
        files: (await of('files')).height,
      };
    };

    await commitRow(page).locator('[data-gt-row="1"]').click();
    await expect(page.getByTestId('changed-files')).toContainText('app.ts');
    const before = await geometry();

    await page.evaluate(() => {
      (window as unknown as { __mockWideDetails: boolean }).__mockWideDetails = true;
    });
    await commitRow(page).locator('[data-gt-row="2"]').click();
    await expect(page.getByTestId('details-body')).toContainText('change-resource-sheet2.csv');
    await expect(page.getByTestId('changed-files')).toContainText('UserLogicComponentFactory');
    const after = await geometry();

    expect(after.branches).toBeCloseTo(before.branches, 1);
    expect(after.commits).toBeCloseTo(before.commits, 1);
    expect(after.files).toBeCloseTo(before.files, 1);
  });

  /**
   * Nothing but the splitter decides how wide Commit Details is. The panel kept
   * P4's row-layout constraints (`min-width: 220px; max-width: 45%`) after P12
   * made it a pane in a column, where they land on the cross axis: the text
   * wrapped inside half the pane at wide sizes and spilled past it at narrow
   * ones, and dragging the separator returned only 45% of the room it gave.
   */
  test('P12-T4: Commit Details fills the width of its pane', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="1"]').click();
    await expect(page.getByTestId('details-panel')).toBeVisible();

    const geometry = () =>
      page.evaluate(() => {
        const pane = document.querySelector('[data-pane-body="details"]') as HTMLElement;
        const panel = pane.querySelector('.gt-log-details') as HTMLElement;
        return {
          fill: panel.getBoundingClientRect().width / pane.clientWidth,
          overflow: Math.max(
            panel.scrollWidth - panel.clientWidth,
            pane.scrollWidth - pane.clientWidth,
          ),
        };
      });

    for (const width of [1024, 1920]) {
      await page.setViewportSize({ width, height: 768 });
      const g = await geometry();
      expect(g.fill, `fill at ${width}px`).toBeCloseTo(1, 2);
      expect(g.overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(1);
    }

    // Squeezed against the splitter's floor it reflows rather than spilling —
    // the header row wraps instead of pushing the sha past the pane edge.
    await page.setViewportSize({ width: 1024, height: 768 });
    const sash = page.getByRole('separator', { name: 'Log panes' });
    await sash.focus();
    for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowRight');
    const narrow = await geometry();
    expect(narrow.fill, 'fill at the splitter floor').toBeCloseTo(1, 2);
    expect(narrow.overflow, 'horizontal overflow at the splitter floor').toBeLessThanOrEqual(1);
  });

  /**
   * A long message scrolls inside its own box rather than taking the pane with
   * it. The subject, hash and author are how you know *which* commit you are
   * reading; they must not scroll away in order to reach the end of the text.
   */
  test('P12-T4: a long message scrolls without taking the header with it', async ({ page }) => {
    await openLog(page);
    await page.evaluate(() => {
      (window as unknown as { __mockLongDetails: boolean }).__mockLongDetails = true;
    });
    await commitRow(page).locator('[data-gt-row="1"]').click();
    await expect(page.getByTestId('details-body')).toContainText('change-resource-sheet2.csv');

    const state = () =>
      page.evaluate(() => {
        const pane = document.querySelector('[data-pane-body="details"]') as HTMLElement;
        const pre = pane.querySelector('.gt-details-body') as HTMLElement;
        const s = (pane.querySelector('.gt-details-subject') as HTMLElement).getBoundingClientRect();
        const p = pane.getBoundingClientRect();
        return {
          messageScrolls: pre.scrollHeight - pre.clientHeight > 1,
          atEnd: pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 1,
          subjectVisible: s.top >= p.top - 1 && s.bottom <= p.bottom + 1,
          // Panel padding (8) + the message's own bottom margin (4); anything
          // beyond that is pane the message was refused.
          blankBelowMessage: p.bottom - 8 - pre.getBoundingClientRect().bottom,
        };
      });

    const before = await state();
    // Guards the guard: a fixture that fits proves nothing about scrolling.
    expect(before.messageScrolls, 'the fixture must outgrow the pane').toBe(true);
    expect(before.subjectVisible, 'the subject starts on screen').toBe(true);
    // A message too long to fit gets every pixel that is left. `max-height: 30%`
    // used to cut it off with a third of the pane sitting empty underneath.
    expect(before.blankBelowMessage, 'empty pane below a clipped message').toBeLessThanOrEqual(12);

    await page.getByTestId('details-body').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    const after = await state();
    expect(after.atEnd, 'the end of the message is reachable').toBe(true);
    expect(after.subjectVisible, 'the subject stayed on screen').toBe(true);
  });

  /**
   * Pinning the header must not clip what it pins. At the splitter's floor
   * there is less room than the metadata needs, so the panel itself takes over
   * the scrolling — without that fallback the ref chips, parent links and
   * `Contained in branches` would be cut off with no way to reach them.
   */
  test('P12-T4: a pane at its floor scrolls rather than clipping the metadata', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="1"]').click();
    await expect(page.getByTestId('details-panel')).toBeVisible();

    const sash = page.getByRole('separator', { name: 'Changed files and commit details' });
    await sash.focus();
    await page.keyboard.press('End'); // Commit Details down to the splitter's minSecond

    const probe = await page.evaluate(() => {
      const pane = document.querySelector('[data-pane-body="details"]') as HTMLElement;
      const panel = pane.querySelector('.gt-log-details') as HTMLElement;
      const last = pane.querySelector('.gt-details-contained') as HTMLElement;
      const panelScrolls = panel.scrollHeight - panel.clientHeight > 1;
      // "Reachable" is exactly what scrollIntoView can do: it moves every
      // scrollable ancestor, and none at all if they are all `overflow: hidden`.
      last.scrollIntoView({ block: 'nearest' });
      const p = pane.getBoundingClientRect();
      const l = last.getBoundingClientRect();
      return { panelScrolls, lastRowVisible: l.bottom > p.top + 1 && l.top < p.bottom - 1 };
    });

    expect(probe.panelScrolls, 'the floor must be tighter than the metadata').toBe(true);
    expect(probe.lastRowVisible, 'the last metadata row can be scrolled into view').toBe(true);
  });

  test('P12-T1: layout ratios and collapse flags survive a reload', async ({ page }) => {
    await openLog(page);
    await page
      .getByTestId('pane-branches')
      .getByRole('button', { name: 'Collapse Branches' })
      .click();
    await expect(page.getByTestId('pane-branches-collapsed')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('log-row-0')).toBeVisible();
    // The collapse came back from persisted state, not from defaults.
    await expect(page.getByTestId('pane-branches-collapsed')).toBeVisible();
    await page.getByRole('button', { name: 'Expand Branches' }).click();
    await expect(page.getByTestId('pane-branches')).toBeVisible();
  });

  test('P12-T1: the selection is mirrored to the host as one model', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="2"]').click();
    await commitRow(page).locator('[data-gt-row="4"]').click({ modifiers: ['Control'] });
    await expect
      .poll(async () => {
        const selects = (await posted(page)).filter((m) => m.method === 'log/select');
        const last = selects.at(-1)?.params as { shas?: string[] } | undefined;
        return last?.shas?.length;
      })
      .toBe(2);
  });

  test('P12-T2: sections render with folder nodes and favorites starred first', async ({ page }) => {
    await openLog(page);
    const pane = page.getByTestId('branches-pane');
    await expect(pane.getByRole('treeitem', { name: /HEAD \(Current\)/ })).toBeVisible();
    // Folder node: feature/f1, f1-1, f2 collapse under one `feature` row.
    const featureDir = pane.getByRole('treeitem', { name: /^feature, 3$/ });
    await expect(featureDir).toBeVisible();
    await expect(pane.getByRole('treeitem', { name: /f1-1/ })).toHaveCount(0);
    await featureDir.locator('.gt-twistie').click();
    await expect(pane.getByRole('treeitem', { name: /f1-1/ })).toBeVisible();

    // The favorite sorts first inside Local and wears the star.
    const labels = await pane
      .getByRole('treeitem')
      .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
    const releaseIdx = labels.indexOf('release');
    const mainIdx = labels.indexOf('main, current');
    expect(releaseIdx).toBeGreaterThan(-1);
    expect(mainIdx).toBeGreaterThan(-1);
    expect(releaseIdx).toBeLessThan(mainIdx);
    await expect(
      pane.getByRole('treeitem', { name: /release/ }).locator('.codicon-star-full'),
    ).toHaveCount(1);

    // Remote per remote, tags at the end.
    await expect(pane.getByRole('treeitem', { name: /^origin, 2$/ })).toBeVisible();
    await expect(pane.getByRole('treeitem', { name: /^Tags, 1$/ })).toBeVisible();
  });

  test('P12-T2: selecting a ref filters the commits; HEAD restores; Ctrl adds', async ({ page }) => {
    await openLog(page);
    const pane = page.getByTestId('branches-pane');
    await pane.getByRole('treeitem', { name: /^feature, 3$/ }).locator('.gt-twistie').click();
    await pane.getByRole('treeitem', { name: 'f1', exact: true }).click();
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const f = (m.params as { filter?: { refs?: unknown } } | undefined)?.filter;
          return m.method === 'log/setFilter' && JSON.stringify(f?.refs) === '["feature/f1"]';
        }),
      )
      .toBe(true);

    // Ctrl adds the second ref to the same filter.
    await pane.getByRole('treeitem', { name: 'f2', exact: true }).click({ modifiers: ['Control'] });
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const f = (m.params as { filter?: { refs?: unknown } } | undefined)?.filter;
          return (
            m.method === 'log/setFilter' &&
            JSON.stringify(f?.refs) === '["feature/f1","feature/f2"]'
          );
        }),
      )
      .toBe(true);

    // HEAD (Current) restores the default.
    await pane.getByRole('treeitem', { name: /HEAD \(Current\)/ }).click();
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const f = (m.params as { filter?: { refs?: unknown } } | undefined)?.filter;
          return m.method === 'log/setFilter' && f?.refs === 'HEAD';
        }),
      )
      .toBe(true);
  });

  test('P12-T2: every rail button carries an accessible name', async ({ page }) => {
    await openLog(page);
    const rail = page.getByRole('toolbar', { name: 'Branch actions' });
    for (const name of [
      'New Branch',
      'Delete Branch',
      'Compare with Current',
      'Filter branches',
      'Favorites only',
      'Show my commits',
      'Collapse pane',
    ]) {
      await expect(rail.getByRole('button', { name })).toBeVisible();
    }
    // The rail acts through the shared registry: + posts the new action.
    await rail.getByRole('button', { name: 'New Branch' }).click();
    await expect
      .poll(async () =>
        (await posted(page)).some(
          (m) =>
            m.method === 'log/branchAction' &&
            (m.params as { action?: string } | undefined)?.action === 'new',
        ),
      )
      .toBe(true);
  });

  test('P12-T2: branch rows carry the native-menu identity; rail toggles filter locally', async ({ page }) => {
    await openLog(page);
    const pane = page.getByTestId('branches-pane');
    const release = pane.getByRole('treeitem', { name: /release/ });
    const ctx = JSON.parse((await release.getAttribute('data-vscode-context')) ?? '{}') as Record<
      string,
      unknown
    >;
    expect(ctx['webviewSection']).toBe('logBranch');
    expect(ctx['refName']).toBe('release');
    expect(ctx['refType']).toBe('local');

    // Favorites-only narrows Local to the starred branch.
    await page.getByRole('button', { name: 'Favorites only' }).click();
    await expect(pane.getByRole('treeitem', { name: /^feature, 3$/ })).toHaveCount(0);
    await expect(release).toBeVisible();

    // Show my commits round-trips through the author filter.
    await page.getByRole('button', { name: 'Favorites only' }).click();
    await page.getByRole('button', { name: 'Show my commits' }).click();
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const f = (m.params as { filter?: { authors?: string[] } } | undefined)?.filter;
          return m.method === 'log/setFilter' && f?.authors?.[0] === 'a@x.dev';
        }),
      )
      .toBe(true);
  });

  test('P12-T8: Console tab lists runs; failures pre-expanded with exit code', async ({ page }) => {
    await openLog(page);
    await page.getByRole('tab', { name: 'Console' }).click();
    const pane = page.getByTestId('console-pane');
    await expect(pane).toBeVisible();
    await expect(page.getByTestId('console-count')).toHaveText('3');

    // The failing fetch (exit 128): coloured row, output visible unprompted,
    // and the argv shows the HOST-redacted URL — no token ever reaches the DOM.
    const failed = page.getByTestId('console-entry-2');
    await expect(failed).toHaveClass(/gt-console-failed/);
    await expect(failed.locator('.gt-console-cmd')).toHaveText(
      'git fetch https://***@example.com/r.git',
    );
    await expect(failed.locator('.gt-console-exit')).toHaveText('→ 128');
    await expect(failed.locator('.gt-console-exit')).toHaveClass(/gt-console-exit-bad/);
    await expect(failed.locator('.gt-console-output')).toContainText(
      'fatal: could not read from remote',
    );

    // Success rows start collapsed.
    const ok = page.getByTestId('console-entry-3');
    await expect(ok.locator('.gt-console-output')).toHaveCount(0);
  });

  test('P12-T8: chevrons expand successes and collapse failures', async ({ page }) => {
    await openLog(page);
    await page.getByRole('tab', { name: 'Console' }).click();
    const failed = page.getByTestId('console-entry-2');
    const ok = page.getByTestId('console-entry-3');

    await ok.getByRole('button', { name: 'Toggle output of git log' }).click();
    await expect(ok.locator('.gt-console-output')).toHaveText('abc123');

    // Failures default open but stay collapsible (toggle is XOR, not OR).
    await failed.getByRole('button', { name: 'Toggle output of git fetch' }).click();
    await expect(failed.locator('.gt-console-output')).toHaveCount(0);
    await failed.getByRole('button', { name: 'Toggle output of git fetch' }).click();
    await expect(failed.locator('.gt-console-output')).toBeVisible();
  });

  test('P12-T8: filter narrows entries; Copy command posts the redacted argv', async ({
    page,
  }) => {
    await openLog(page);
    await page.getByRole('tab', { name: 'Console' }).click();
    await page.getByRole('textbox', { name: 'Filter commands' }).fill('fetch');
    await expect(page.getByTestId('console-entry-2')).toBeVisible();
    await expect(page.getByTestId('console-entry-1')).toHaveCount(0);
    await expect(page.getByTestId('console-entry-3')).toHaveCount(0);

    await page
      .getByTestId('console-entry-2')
      .getByRole('button', { name: 'Copy command' })
      .click();
    const msgs = await posted(page);
    const copy = msgs.find((m) => m.method === 'log/copy');
    expect((copy?.params as { text?: string } | undefined)?.text).toBe(
      'git fetch https://***@example.com/r.git',
    );
  });

  test('P12-T8: Clear posts consoleClear and empties the pane', async ({ page }) => {
    await openLog(page);
    await page.getByRole('tab', { name: 'Console' }).click();
    await page.getByRole('button', { name: 'Clear console' }).click();
    await expect(page.getByTestId('console-pane')).toContainText('No git commands yet.');
    await expect(page.getByTestId('console-count')).toHaveText('0');
    await expect
      .poll(async () => (await posted(page)).some((m) => m.method === 'log/consoleClear'))
      .toBe(true);
  });

  test('POST-P14af: Show Details opens the Console tab, and an unknown tab is ignored', async ({
    page,
  }) => {
    await openLog(page);
    const show = (tab: string): Promise<void> =>
      page.evaluate((t) => {
        window.postMessage({ v: 1, id: `evtst-${t}`, kind: 'evt', method: 'log/showTab', params: { tab: t } }, '*');
      }, tab);
    await show('console');
    await expect(page.getByTestId('console-pane')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Console' })).toHaveAttribute('aria-selected', 'true');
    // Nothing the strip does not have: the Console stays where it is.
    await show('no-such-tab');
    await expect(page.getByRole('tab', { name: 'Console' })).toHaveAttribute('aria-selected', 'true');
    await show('log');
    await expect(page.getByTestId('log-row-0')).toBeVisible();
  });

  test('POST-P14af: a view started by Show Details opens on the Console', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __mockInitTab?: string }).__mockInitTab = 'console';
    });
    await page.addInitScript(mockLogHostScript);
    await page.goto('/log.html');
    await expect(page.getByTestId('console-pane')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Console' })).toHaveAttribute('aria-selected', 'true');
  });

  test('P12-T8: the active tab survives a reload', async ({ page }) => {
    await openLog(page);
    await page.getByRole('tab', { name: 'Console' }).click();
    await expect(page.getByTestId('console-pane')).toBeVisible();
    await page.reload();
    // Boots straight into Console — no click — from persisted webview state.
    await expect(page.getByTestId('console-pane')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Console' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // And back: the Log tab remounts its rows intact.
    await page.getByRole('tab', { name: 'Log' }).click();
    await expect(page.getByTestId('log-row-0')).toBeVisible();
  });

  test('P10-T2: the colorBlind palette draws the graph', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __mockGraphPalette?: string }).__mockGraphPalette = 'colorBlind';
    });
    await openLog(page);
    // Okabe–Ito lane 0: #0072b2 light / #56b4e9 dark — either proves the
    // palette reached the renderer (theme depends on the harness page). The
    // graph, not the ref chips: since f83f5bc those are Commit Details', and
    // coloured by the kind of ref, not by lane.
    const drawsLaneZero = (): Promise<boolean> =>
      page
        .locator('.gt-log-graph-canvas')
        .first()
        .evaluate((el) => {
          const canvas = el as HTMLCanvasElement;
          const px = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
          if (px === undefined) return false;
          const near = (i: number, rgb: readonly number[]): boolean =>
            rgb.every((c, k) => Math.abs((px[i + k] ?? -99) - c) <= 3) && (px[i + 3] ?? 0) > 200;
          for (let i = 0; i < px.length; i += 4) {
            if (near(i, [0, 114, 178]) || near(i, [86, 180, 233])) return true;
          }
          return false;
        });
    await expect.poll(drawsLaneZero).toBe(true);
  });
// ---- POST-P14k: the Worktrees tab ----------------------------------------

  test('POST-P14k: Worktrees is the third tab and lists every worktree', async ({ page }) => {
    await openLog(page);
    await page.getByRole('tab', { name: 'Worktrees' }).click();
    const pane = page.getByTestId('worktrees-pane');
    await expect(pane).toBeVisible();
    const rows = page.getByRole('option');
    await expect(rows).toHaveCount(3);
    // Branch is the label, path sits beside it.
    await expect(rows.first().locator('.gt-worktree-branch')).toHaveText('main');
    await expect(rows.first().locator('.gt-worktree-path')).toHaveText('/repo');
    // A detached worktree has no branch to name, so it says where its HEAD is.
    await expect(rows.nth(2).locator('.gt-worktree-branch')).toHaveText('detached at ccccccc');
  });

  test('POST-P14k: Locked/Prunable labels appear only in those two states', async ({ page }) => {
    await openLog(page);
    await page.getByRole('tab', { name: 'Worktrees' }).click();
    const rows = page.getByRole('option');
    // JetBrains shows a status label only when a worktree is in one of them.
    await expect(rows.nth(0).locator('.gt-worktree-tag')).toHaveCount(0);
    await expect(rows.nth(1).locator('.gt-worktree-tag')).toHaveText('Locked');
    await expect(rows.nth(1).locator('.gt-worktree-tag')).toHaveAttribute(
      'title',
      'on a usb stick',
    );
    await expect(rows.nth(2).locator('.gt-worktree-tag')).toHaveText('Prunable');
  });

  test('POST-P14k: double-click opens; Remove and Lock are disabled on main', async ({ page }) => {
    await openLog(page);
    await page.getByRole('tab', { name: 'Worktrees' }).click();
    const rows = page.getByRole('option');

    // Nothing selected → the row actions are unavailable.
    await expect(page.getByRole('button', { name: 'Remove worktree' })).toBeDisabled();

    // The main worktree cannot be removed or locked, so selecting it changes
    // nothing about those two buttons.
    await rows.nth(0).click();
    await expect(page.getByRole('button', { name: 'Remove worktree' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Lock worktree' })).toBeDisabled();

    // A linked worktree enables them, and the locked one offers Unlock.
    await rows.nth(1).click();
    await expect(page.getByRole('button', { name: 'Remove worktree' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Unlock worktree' })).toBeEnabled();

    await rows.nth(1).dblclick();
    await expect
      .poll(async () =>
        (await page.evaluate(
          () => (window as unknown as { __worktreeActions?: unknown[] }).__worktreeActions ?? [],
        )) as Array<Record<string, unknown>>,
      )
      .toContainEqual({ action: 'open', repoRoot: '/repo', path: '/repo-topic' });
  });

  test('POST-P14k: New Worktree and Prune name a repository, never a row', async ({ page }) => {
    await openLog(page);
    await page.getByRole('tab', { name: 'Worktrees' }).click();
    await page.getByRole('button', { name: 'New Worktree…' }).click();
    await page.getByRole('button', { name: 'Prune stale worktrees' }).click();
    const acts = (await page.evaluate(
      () => (window as unknown as { __worktreeActions?: unknown[] }).__worktreeActions ?? [],
    )) as Array<Record<string, unknown>>;
    expect(acts).toEqual([
      { action: 'add', repoRoot: '/repo' },
      { action: 'prune', repoRoot: '/repo' },
    ]);
  });

  test('POST-P14k: a host worktrees event re-reads the list', async ({ page }) => {
    await openLog(page);
    await page.getByRole('tab', { name: 'Worktrees' }).click();
    await expect(page.getByRole('option')).toHaveCount(3);
    const before = (await posted(page)).filter((m) => m.method === 'log/worktrees').length;
    await page.evaluate(() =>
      window.postMessage(
        { v: 1, id: 'evtwt', kind: 'evt', method: 'log/worktreesChanged', params: {} },
        '*',
      ),
    );
    await expect
      .poll(async () => (await posted(page)).filter((m) => m.method === 'log/worktrees').length)
      .toBeGreaterThan(before);
  });

  // ---- Presentation Settings ▾ · Tag Names, Branches Pane Settings · Show Tags ----

  /** Row 7 of the mock carries two tags and nothing else. */
  const taggedRow = (page: Page) => commitRow(page).locator('[data-gt-row="7"]');

  async function setPresentationCalls(page: Page): Promise<Array<Record<string, unknown>>> {
    return (await posted(page))
      .filter((m) => m.kind === 'req' && m.method === 'log/setPresentation')
      .map((m) => m.params ?? {});
  }

  test('Tag Names off (the default): a commit\'s tags are a tag icon alone, named on hover', async ({ page }) => {
    await openLog(page);
    const label = taggedRow(page).getByTestId('ref-label');
    await expect(label).toHaveCount(1);
    await expect(label).toHaveText('');
    // Two tags: IntelliJ's icon doubles the tag colour to say there are several.
    await expect(label.locator('svg')).toHaveAttribute('data-colors', 'tag tag');

    await label.hover();
    const tooltip = page.getByTestId('refs-tooltip');
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText('v1.0');
    await expect(tooltip).toContainText('v1.0.1');
    // Over the label, the card is about the refs, not the commit message.
    await expect(page.getByTestId('commit-tooltip')).toHaveCount(0);

    await page.mouse.move(0, 0);
    await expect(tooltip).toHaveCount(0);
  });

  test('Presentation Settings ▾ turns Tag Names on, and the host is told', async ({ page }) => {
    await openLog(page);
    await page.getByRole('button', { name: 'Presentation Settings' }).click();
    const menu = page.getByRole('menu', { name: 'Presentation Settings' });
    await expect(menu).toBeVisible();
    // IntelliJ's group caption: not an item the keyboard can land on.
    await expect(menu.locator('.gt-menu-header')).toHaveText('Show');
    const tagNames = menu.getByRole('menuitemcheckbox', { name: 'Tag Names' });
    await expect(tagNames).toHaveAttribute('aria-checked', 'false');

    await tagNames.click();
    await expect(menu).toHaveCount(0);
    await expect.poll(() => setPresentationCalls(page)).toEqual([{ showTagNames: true }]);

    // One label for the commit's tags, named after the first, as IntelliJ draws it.
    const label = taggedRow(page).getByTestId('ref-label');
    await expect(label).toHaveText('v1.0');
    await expect(label.locator('svg')).toHaveAttribute('data-colors', 'tag tag');

    await page.getByRole('button', { name: 'Presentation Settings' }).click();
    await expect(
      page.getByRole('menuitemcheckbox', { name: 'Tag Names' }),
    ).toHaveAttribute('aria-checked', 'true');
  });

  test('Branch Names off: the branch icon alone, named on hover; the host is told (POST-P14eq)', async ({ page }) => {
    await openLog(page);
    // Row 0 of the mock is the branch checked out.
    const label = commitRow(page).locator('[data-gt-row="0"]').getByTestId('ref-label').first();
    await expect(label).toHaveText('main');
    const colors = await label.locator('svg').getAttribute('data-colors');

    await page.getByRole('button', { name: 'Presentation Settings' }).click();
    const branchNames = page.getByRole('menuitemcheckbox', { name: 'Branch Names' });
    await expect(branchNames).toHaveAttribute('aria-checked', 'true');
    await branchNames.click();
    await expect.poll(() => setPresentationCalls(page)).toEqual([{ showBranchNames: false }]);

    await expect(label).toHaveText('');
    await expect(label.locator('svg')).toHaveAttribute('data-colors', colors ?? '');
    await label.hover();
    await expect(page.getByTestId('refs-tooltip')).toContainText('main');
  });

  test("Presentation Settings ▾ lists IntelliJ's rows after Graph, and opens at the keyboard past the caption", async ({ page }) => {
    await openLog(page);
    await page.getByRole('button', { name: 'Presentation Settings' }).click();
    const menu = page.getByRole('menu', { name: 'Presentation Settings' });
    await expect(menu.getByRole('menuitemcheckbox')).toHaveText([
      // POST-P14bh: Geet's own row, first under Show.
      'Graph',
      'Compact References View',
      // POST-P14eq: Geet's own, above Tag Names.
      'Branch Names',
      'Tag Names',
      'References on the Left',
    ]);
    await expect(menu.getByRole('menuitem', { name: 'Columns' })).toBeVisible();
    // POST-P14cg: Geet's own, after Columns.
    await expect(menu.getByRole('menuitem', { name: 'Date Format' })).toBeVisible();
    const compact = page.getByRole('menuitemcheckbox', { name: 'Compact References View' });
    await expect(compact).toHaveAttribute('aria-checked', 'true');
    // The first row past the caption takes the keyboard: Graph, first since
    // POST-P14bh, and no longer Compact References View.
    const graph = page.getByRole('menuitemcheckbox', { name: 'Graph' });
    await expect(graph).toHaveAttribute('aria-checked', 'true');
    await expect(graph).toHaveClass(/gt-active/);
    await expect(compact).not.toHaveClass(/gt-active/);
    await page.keyboard.press('Enter');
    await expect.poll(() => setPresentationCalls(page)).toEqual([{ showGraph: false }]);
  });

  test('a host presentation event redraws the rows without re-paging', async ({ page }) => {
    await openLog(page);
    await expect(taggedRow(page).getByTestId('ref-label')).toHaveText('');
    const pages = async (): Promise<number> =>
      (await posted(page)).filter((m) => m.method === 'log/page').length;
    const before = await pages();
    await page.getByTestId('log-rows').locator('[data-gt-row="2"]').click();

    // As the Settings editor would: both settings changed at once.
    await page.evaluate(() =>
      window.postMessage(
        {
          v: 1,
          id: 'evtpres',
          kind: 'evt',
          method: 'log/presentationChanged',
          params: { showTagNames: true, showTags: false },
        },
        '*',
      ),
    );
    await expect(taggedRow(page).getByTestId('ref-label')).toHaveText('v1.0');
    await expect(
      page.getByTestId('branches-pane').getByRole('treeitem', { name: /^Tags, 1$/ }),
    ).toHaveCount(0);
    // A setting the event did not carry keeps its default: the columns stay.
    await expect(commitRow(page).locator('[data-gt-row="2"]').getByTestId('log-author')).toBeVisible();
    // No `git log` for a drawing change, and the selection survives it.
    expect(await pages()).toBe(before);
    await expect(page.getByTestId('log-rows').locator('[data-gt-row="2"]')).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  test('Branches Pane Settings · Show Tags hides the Tags node, and the host is told', async ({ page }) => {
    await openLog(page);
    const pane = page.getByTestId('branches-pane');
    await expect(pane.getByRole('treeitem', { name: /^Tags, 1$/ })).toBeVisible();

    await pane.getByRole('button', { name: 'Branches Pane Settings' }).click();
    const menu = page.getByRole('menu', { name: 'Branches Pane Settings' });
    const showTags = menu.getByRole('menuitemcheckbox', { name: 'Show Tags' });
    await expect(showTags).toHaveAttribute('aria-checked', 'true');
    await showTags.click();

    await expect(pane.getByRole('treeitem', { name: /^Tags, 1$/ })).toHaveCount(0);
    await expect(pane.getByRole('treeitem', { name: /HEAD \(Current\)/ })).toBeVisible();
    await expect.poll(() => setPresentationCalls(page)).toEqual([{ showTags: false }]);
    // The Branch ▾ filter still offers tags: hiding the node is about the pane.
    await page.getByTestId('filter-branch').click();
    await expect(
      page.getByTestId('filter-branch-panel').getByText('v1.0', { exact: true }),
    ).toBeVisible();

    await pane.getByRole('button', { name: 'Branches Pane Settings' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Show Tags' }).click();
    await expect(pane.getByRole('treeitem', { name: /^Tags, 1$/ })).toBeVisible();
  });

  // ---- IntelliJ's columns: message (refs at its end) · Author · Date · Hash ----

  /** Sends a host presentation event, as a settings change would. */
  async function postPresentation(page: Page, patch: Record<string, unknown>): Promise<void> {
    await page.evaluate(
      (params) =>
        window.postMessage({ v: 1, id: 'evtpres', kind: 'evt', method: 'log/presentationChanged', params }, '*'),
      { showTagNames: false, showTags: true, ...patch },
    );
  }

  const cell = (page: Page, row: number, column: string) =>
    commitRow(page).locator(`[data-gt-row="${row}"]`).getByTestId(`log-${column}`);

  test('Columns: the message, then Author and Date; Hash is hidden until switched on', async ({ page }) => {
    await openLog(page);
    await expect(cell(page, 0, 'author')).toHaveText('Alice');
    // POST-P14bh: year first, two digits each, a 24-hour clock (D40).
    await expect(cell(page, 0, 'date')).toHaveText(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/u);
    await expect(cell(page, 0, 'hash')).toHaveCount(0);
    // The row no longer runs the author, date and hash into the message.
    await expect(commitRow(page).locator('[data-gt-row="0"] .gt-log-subject')).toHaveText('commit 0');

    // Author and Date line up down the list: same left edge on every row.
    const left = async (row: number): Promise<number> =>
      (await cell(page, row, 'date').boundingBox())!.x;
    expect(await left(1)).toBe(await left(0));
    expect(await left(5)).toBe(await left(0));
  });

  test("Author marks a commit someone else committed with IntelliJ's *", async ({ page }) => {
    await openLog(page);
    // The mock's every fifth commit was committed by another person.
    await expect(cell(page, 4, 'author')).toHaveText('Bob*');
    await expect(cell(page, 3, 'author')).toHaveText('Alice');
  });

  test('Presentation Settings ▸ Columns ▸ Hash adds the Hash column, eight characters', async ({ page }) => {
    await openLog(page);
    await page.getByRole('button', { name: 'Presentation Settings' }).click();
    await page.getByRole('menuitem', { name: 'Columns' }).click();
    const hash = page.getByRole('menuitemcheckbox', { name: 'Hash' });
    await expect(hash).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByRole('menuitemcheckbox', { name: 'Author' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('menuitemcheckbox', { name: 'Date' })).toHaveAttribute('aria-checked', 'true');
    await hash.click();
    await expect.poll(() => setPresentationCalls(page)).toEqual([{ showHashColumn: true }]);
    await expect(cell(page, 0, 'hash')).toHaveText('00000000');
    // The last column: after Date, as in IntelliJ.
    const dateBox = (await cell(page, 0, 'date').boundingBox())!;
    expect((await cell(page, 0, 'hash').boundingBox())!.x).toBeGreaterThanOrEqual(dateBox.x + dateBox.width - 1);
  });

  // ---- POST-P14cg: Presentation Settings ▸ Date Format ----

  /** Windows' US Region settings, as the host hands every page them (`window.__geetSystemDates`). */
  const US_DATES = { date: 'M/d/yyyy', time: 'h:mm a', locale: 'en-US' };

  /** The log at a fixed local time; the mock's commits are an hour apart, the first one then. */
  async function openLogAt(page: Page, time: string, dates: unknown = US_DATES): Promise<void> {
    await page.clock.setFixedTime(new Date(time));
    await page.addInitScript((d) => {
      (window as unknown as { __geetSystemDates?: unknown }).__geetSystemDates = d;
    }, dates);
    await openLog(page);
  }

  async function openDateFormat(page: Page) {
    await page.getByRole('button', { name: 'Presentation Settings' }).click();
    await page.getByRole('menuitem', { name: 'Date Format' }).click();
    const menu = page.getByRole('menu', { name: 'Date Format' });
    await expect(menu).toBeVisible();
    return menu;
  }

  test('Presentation Settings ▸ Date Format: Year First, IntelliJ and System, each writing today at 14:19', async ({ page }) => {
    await openLogAt(page, '2026-11-14T15:00:00');
    const menu = await openDateFormat(page);
    const formats = menu.getByRole('menuitemradio');
    await expect(formats.locator('.gt-menu-label')).toHaveText(['Year First', 'IntelliJ', 'System']);
    await expect(formats.locator('.gt-menu-accel')).toHaveText(['2026/11/14 14:19', 'Today 2:19 PM', '11/14/2026 2:19 PM']);
    // One choice holds: the default.
    await expect(formats.nth(0)).toHaveAttribute('aria-checked', 'true');
    await expect(formats.nth(1)).toHaveAttribute('aria-checked', 'false');
    await expect(formats.nth(2)).toHaveAttribute('aria-checked', 'false');
    await expect(formats.nth(1)).toHaveAttribute('title', /IntelliJ/u);
    // Beside the row that opened it, never over it: at the webview's right edge
    // the submenu opens leftwards, as VS Code's own do.
    const row = (await page.getByRole('menuitem', { name: 'Date Format' }).boundingBox())!;
    const sub = (await menu.boundingBox())!;
    const overlap = Math.min(row.x + row.width, sub.x + sub.width) - Math.max(row.x, sub.x);
    expect(overlap).toBeLessThanOrEqual(4);
  });

  test("Date Format ▸ IntelliJ writes the column as IntelliJ's log does, and the host is told", async ({ page }) => {
    await openLogAt(page, '2026-11-14T15:00:00');
    const menu = await openDateFormat(page);
    await menu.getByRole('menuitemradio', { name: 'IntelliJ' }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect.poll(() => setPresentationCalls(page)).toEqual([{ dateFormat: 'pretty' }]);
    await expect(cell(page, 0, 'date')).toHaveText('Moments ago');
    await expect(cell(page, 1, 'date')).toHaveText('1 hour ago');
    await expect(cell(page, 2, 'date')).toHaveText('Today 1:00 PM');
    await expect(cell(page, 3, 'date')).toHaveText('Today 12:00 PM');
    // A screen reader hears what the row shows.
    await expect(commitRow(page).locator('[data-gt-row="2"]')).toHaveAttribute('aria-label', /, Today 1:00 PM/u);

    // The menu now ticks IntelliJ, and choosing it again changes nothing.
    const again = await openDateFormat(page);
    await expect(again.getByRole('menuitemradio', { name: 'IntelliJ' })).toHaveAttribute('aria-checked', 'true');
    await again.getByRole('menuitemradio', { name: 'IntelliJ' }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    expect(await setPresentationCalls(page)).toEqual([{ dateFormat: 'pretty' }]);
  });

  test('IntelliJ writes Yesterday for the commits before midnight', async ({ page }) => {
    await openLogAt(page, '2026-11-14T01:30:00');
    await postPresentation(page, { dateFormat: 'pretty' });
    await expect(cell(page, 1, 'date')).toHaveText('1 hour ago');
    await expect(cell(page, 2, 'date')).toHaveText('Yesterday 11:30 PM');
    await expect(cell(page, 3, 'date')).toHaveText('Yesterday 10:30 PM');
  });

  test("IntelliJ's dates age while the log stays open", async ({ page }) => {
    await openLogAt(page, '2026-11-14T15:00:00');
    await postPresentation(page, { dateFormat: 'pretty' });
    await expect(cell(page, 0, 'date')).toHaveText('Moments ago');
    await page.clock.setFixedTime(new Date('2026-11-14T15:05:00'));
    // The half-minute redraw, brought forward: the page coming back into view draws at once.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(cell(page, 0, 'date')).toHaveText('5 minutes ago');
    // An hour and five minutes: past the minutes, the time of day.
    await expect(cell(page, 1, 'date')).toHaveText('Today 2:00 PM');
  });

  test("System and IntelliJ write the Region settings' date and time the host read, not the display language's", async ({ page }) => {
    await openLogAt(page, '2026-11-14T15:00:00', { date: 'dd.MM.yyyy', time: 'HH:mm', locale: 'de-DE' });
    await postPresentation(page, { dateFormat: 'locale' });
    await expect(cell(page, 0, 'date')).toHaveText('14.11.2026 15:00');
    await postPresentation(page, { dateFormat: 'pretty' });
    await expect(cell(page, 2, 'date')).toHaveText('Today 13:00');
    // Year First is the same everywhere.
    await postPresentation(page, { dateFormat: 'YYYY/MM/DD HH:mm' });
    await expect(cell(page, 0, 'date')).toHaveText('2026/11/14 15:00');
  });

  test('a column switched off leaves its room to the message', async ({ page }) => {
    await openLog(page);
    const subject = commitRow(page).locator('[data-gt-row="0"] .gt-log-subject-cell');
    const before = (await subject.boundingBox())!.width;
    await postPresentation(page, { showAuthorColumn: false });
    await expect(cell(page, 0, 'author')).toHaveCount(0);
    await expect.poll(async () => (await subject.boundingBox())!.width).toBeGreaterThan(before);
  });

  test('ref labels sit at the end of the message, or before it with References on the Left', async ({ page }) => {
    await openLog(page);
    const row = commitRow(page).locator('[data-gt-row="0"]');
    const labelsFirst = (): Promise<boolean> =>
      row.evaluate((el) => {
        const labels = el.querySelector('[data-testid="ref-labels"]');
        const subject = el.querySelector('.gt-log-subject');
        return labels !== null && subject !== null && (labels.compareDocumentPosition(subject) & 4) !== 0;
      });
    expect(await labelsFirst()).toBe(false);
    // Right-aligned: the label ends where the Author column begins.
    const labelBox = (await row.getByTestId('ref-labels').boundingBox())!;
    const authorBox = (await cell(page, 0, 'author').boundingBox())!;
    expect(Math.abs(labelBox.x + labelBox.width - authorBox.x)).toBeLessThanOrEqual(1);

    await postPresentation(page, { referencesOnLeft: true });
    await expect.poll(labelsFirst).toBe(true);
  });

  test("the current branch's label carries HEAD and the branch in its icon", async ({ page }) => {
    await openLog(page);
    const label = commitRow(page).locator('[data-gt-row="0"]').getByTestId('ref-label');
    await expect(label).toHaveText('main');
    await expect(label.locator('svg')).toHaveAttribute('data-colors', 'head local');
  });

  test('dragging a column border resizes it, for this tab; a double-click fits it again', async ({ page }) => {
    await openLog(page);
    const author = cell(page, 2, 'author');
    const start = (await author.boundingBox())!.width;
    const handle = commitRow(page).locator('[data-gt-row="2"]').getByTestId('col-resize-author');
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 78, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();

    await expect.poll(async () => Math.round((await author.boundingBox())!.width)).toBe(Math.round(start + 80));
    // Every row follows, and the drag selected nothing.
    expect(Math.round((await cell(page, 0, 'author').boundingBox())!.width)).toBe(Math.round(start + 80));
    await expect(commitRow(page).locator('[data-gt-row="2"]')).toHaveAttribute('aria-selected', 'false');
    // Kept with the tab, across a reload.
    const stored = await page.evaluate(() => {
      const state = JSON.parse(sessionStorage.getItem('gt-mock-log-state') ?? '{}') as {
        tabsUi?: Record<string, { columnWidths?: Record<string, number> }>;
      };
      return state.tabsUi?.log?.columnWidths?.author;
    });
    expect(Math.round(stored ?? 0)).toBe(Math.round(start + 80));

    await handle.dblclick();
    await expect.poll(async () => Math.round((await author.boundingBox())!.width)).toBe(Math.round(start));
    await expect(commitRow(page).locator('[data-gt-row="2"]')).toHaveAttribute('aria-selected', 'false');
  });

  // ---- Selecting several commits, as IntelliJ's log table does ----

  const selectedRows = (page: Page): Promise<string[]> =>
    commitRow(page)
      .locator('.gt-virtual-row[aria-selected="true"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-gt-row') ?? ''));

  test('Ctrl+click adds and removes commits, and every selected row is highlighted', async ({ page }) => {
    await openLog(page);
    await expect(page.getByRole('listbox', { name: 'Commits' })).toHaveAttribute('aria-multiselectable', 'true');
    await commitRow(page).locator('[data-gt-row="1"]').click();
    await commitRow(page).locator('[data-gt-row="3"]').click({ modifiers: ['Control'] });
    await commitRow(page).locator('[data-gt-row="5"]').click({ modifiers: ['Control'] });
    expect(await selectedRows(page)).toEqual(['1', '3', '5']);
    await expect(commitRow(page).locator('[data-gt-row="3"]')).toHaveClass(/gt-selected/);

    // Again on a selected one: out it goes; the focus moved to it all the same.
    await commitRow(page).locator('[data-gt-row="3"]').click({ modifiers: ['Control'] });
    expect(await selectedRows(page)).toEqual(['1', '5']);
    await expect(commitRow(page).locator('[data-gt-row="3"]')).toBeFocused();
    await expect(commitRow(page).locator('[data-gt-row="3"]')).not.toHaveClass(/gt-selected/);

    // A plain click starts over.
    await commitRow(page).locator('[data-gt-row="6"]').click();
    expect(await selectedRows(page)).toEqual(['6']);
  });

  test('Shift+click selects the run from the anchor; Ctrl+Shift+click adds one', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="2"]').click();
    await commitRow(page).locator('[data-gt-row="5"]').click({ modifiers: ['Shift'] });
    expect(await selectedRows(page)).toEqual(['2', '3', '4', '5']);
    // The anchor stays at 2: a second Shift+click re-runs from it.
    await commitRow(page).locator('[data-gt-row="0"]').click({ modifiers: ['Shift'] });
    expect(await selectedRows(page)).toEqual(['0', '1', '2']);

    await commitRow(page).locator('[data-gt-row="8"]').click({ modifiers: ['Control'] });
    await commitRow(page).locator('[data-gt-row="10"]').click({ modifiers: ['Control', 'Shift'] });
    expect(await selectedRows(page)).toEqual(['0', '1', '2', '8', '9', '10']);
  });

  test('Shift+arrows grow the run from the anchor; Ctrl+A selects every loaded commit', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="3"]').click();
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');
    expect(await selectedRows(page)).toEqual(['3', '4', '5']);
    await expect(commitRow(page).locator('[data-gt-row="5"]')).toBeFocused();
    await page.keyboard.press('Shift+ArrowUp');
    expect(await selectedRows(page)).toEqual(['3', '4']);
    // A plain arrow goes back to one commit.
    await page.keyboard.press('ArrowDown');
    expect(await selectedRows(page)).toEqual(['5']);

    await page.keyboard.press('Control+a');
    await expect
      .poll(async () => {
        const last = (await posted(page)).filter((m) => m.method === 'log/select').at(-1);
        return (last?.params as { shas?: string[] } | undefined)?.shas?.length;
      })
      .toBe(2000);
  });

  test('right-click outside the selection selects that commit; inside, the selection stays', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="1"]').click();
    await commitRow(page).locator('[data-gt-row="2"]').click({ modifiers: ['Shift'] });
    // The menu acts on what was selected before the click...
    const inside = JSON.parse(
      (await commitRow(page).locator('[data-gt-row="2"]').getAttribute('data-vscode-context')) ?? '{}',
    ) as { shas: string[] };
    expect(inside.shas).toHaveLength(2);
    await commitRow(page).locator('[data-gt-row="2"]').dispatchEvent('contextmenu');
    expect(await selectedRows(page)).toEqual(['1', '2']);

    // ...and outside it, on that commit alone.
    const outside = JSON.parse(
      (await commitRow(page).locator('[data-gt-row="6"]').getAttribute('data-vscode-context')) ?? '{}',
    ) as { shas: string[] };
    expect(outside.shas).toHaveLength(1);
    await commitRow(page).locator('[data-gt-row="6"]').dispatchEvent('contextmenu');
    expect(await selectedRows(page)).toEqual(['6']);
  });

  test('Commit Details stacks the selected commits, and says how many it left out past 50', async ({ page }) => {
    await openLog(page);
    await commitRow(page).locator('[data-gt-row="0"]').click();
    await commitRow(page).locator('[data-gt-row="2"]').click({ modifiers: ['Shift'] });
    const blocks = page.getByTestId('details-list').locator('.gt-log-details');
    await expect(blocks).toHaveCount(3);
    await expect(blocks.locator('.gt-details-sha')).toHaveText(['000000000000', '000000010000', '000000020000']);
    await expect(page.getByTestId('details-overflow')).toHaveCount(0);

    // Row 60 is drawn once the list has scrolled to it.
    await page.getByRole('listbox', { name: 'Commits' }).evaluate((el) => {
      el.scrollTop = 50 * 24;
    });
    await commitRow(page).locator('[data-gt-row="60"]').click({ modifiers: ['Shift'] });
    await expect(blocks).toHaveCount(50);
    await expect(page.getByTestId('details-overflow')).toHaveText('(showing 50 of 61 selected commits)');
    // Never more than 50 asked for, and none twice.
    const asked = (await posted(page))
      .filter((m) => m.method === 'log/details')
      .map((m) => (m.params as { sha: string }).sha);
    expect(new Set(asked).size).toBe(asked.length);
    expect(asked.length).toBeLessThanOrEqual(50);
  });

  // ---- Log tabs: `+` (Open Another Log Tab), ×, the tab menu ----

  const stripTab = (page: Page, id: string) => page.locator(`[data-tab="${id}"]`);
  const tabPanel = (page: Page, id: string) => page.getByTestId(`log-tab-${id}`);

  async function requests(page: Page, method: string): Promise<Array<Record<string, unknown>>> {
    return (await posted(page))
      .filter((m) => m.kind === 'req' && m.method === method)
      .map((m) => m.params ?? {});
  }

  test('Log tabs: + opens another Log tab after the others, shown at once', async ({ page }) => {
    await openLog(page);
    await page.getByRole('button', { name: 'Open Another Log Tab' }).click();

    // IntelliJ's order: the main Log tab, Console, Worktrees, then the new one.
    await expect(page.getByRole('tab')).toHaveText(['Log', 'Console', 'Worktrees', 'Log']);
    await expect(stripTab(page, 'log-1')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => requests(page, 'log/openTab')).toEqual([{ from: 'log' }]);

    // Its own session: init and pages name the tab, and its rows draw.
    await expect(tabPanel(page, 'log-1').getByTestId('log-row-0')).toBeVisible();
    await expect
      .poll(async () => (await requests(page, 'log/init')).some((p) => p.logTab === 'log-1'))
      .toBe(true);
    await expect
      .poll(async () => (await requests(page, 'log/page')).some((p) => p.logTab === 'log-1'))
      .toBe(true);
    // A new tab starts with its Branches pane folded to the strip, as IntelliJ's do.
    await expect(tabPanel(page, 'log-1').getByTestId('pane-branches-collapsed')).toBeVisible();
    await expect(tabPanel(page, 'log').getByTestId('pane-branches-collapsed')).toHaveCount(0);
  });

  test('Log tabs: only the extra tabs have a ×', async ({ page }) => {
    await openLog(page);
    await page.getByRole('button', { name: 'Open Another Log Tab' }).click();
    await expect(page.getByTestId('tab-close-log-1')).toHaveCount(1);
    for (const fixed of ['log', 'console', 'worktrees']) {
      await expect(page.getByTestId(`tab-close-${fixed}`)).toHaveCount(0);
    }
  });

  test('Log tabs: a title follows its filter, and + copies the filter', async ({ page }) => {
    await openLog(page);
    const pane = tabPanel(page, 'log').getByTestId('branches-pane');
    await pane.getByRole('treeitem', { name: /^feature, 3$/ }).locator('.gt-twistie').click();
    await pane.getByRole('treeitem', { name: 'f1', exact: true }).click();
    await expect(stripTab(page, 'log')).toHaveText('Log: feature/f1');

    await page.getByRole('button', { name: 'Open Another Log Tab' }).click();
    await expect(stripTab(page, 'log-1')).toHaveText('Log: feature/f1');
    // The full title is the hover; a long one is cut short in the strip.
    await expect(stripTab(page, 'log-1')).toHaveAttribute('title', 'Log: feature/f1');
  });

  test('Log tabs: × closes a tab, and the strip moves to its left', async ({ page }) => {
    await openLog(page);
    const add = page.getByRole('button', { name: 'Open Another Log Tab' });
    await add.click();
    await add.click();
    await expect(stripTab(page, 'log-2')).toHaveAttribute('aria-selected', 'true');

    // A tab behind: closing it leaves the one in front alone.
    await page.getByTestId('tab-close-log-1').click();
    await expect(stripTab(page, 'log-1')).toHaveCount(0);
    await expect(stripTab(page, 'log-2')).toHaveAttribute('aria-selected', 'true');

    // The tab in front: its left neighbour comes forward.
    await page.getByTestId('tab-close-log-2').click();
    await expect(stripTab(page, 'log-2')).toHaveCount(0);
    await expect(stripTab(page, 'worktrees')).toHaveAttribute('aria-selected', 'true');
    await expect
      .poll(() => requests(page, 'log/closeTabs'))
      .toEqual([{ tabs: ['log-1'] }, { tabs: ['log-2'] }]);
  });

  test('Log tabs: middle-click closes an extra tab, never the main one', async ({ page }) => {
    await openLog(page);
    await page.getByRole('button', { name: 'Open Another Log Tab' }).click();
    await stripTab(page, 'log-1').click({ button: 'middle' });
    await expect(stripTab(page, 'log-1')).toHaveCount(0);
    await stripTab(page, 'log').click({ button: 'middle' });
    await expect(stripTab(page, 'log')).toHaveCount(1);
  });

  test('Log tabs: the tab menu offers Close Tab, Close Other Tabs, Close All Tabs', async ({ page }) => {
    await openLog(page);
    const add = page.getByRole('button', { name: 'Open Another Log Tab' });
    await add.click();
    await add.click();
    await add.click();

    // On the main tab: it cannot close, but it can close the others.
    await stripTab(page, 'log').click({ button: 'right' });
    const menu = page.getByRole('menu', { name: 'Tab actions' });
    await expect(menu.getByRole('menuitem')).toHaveText(['Close Tab', 'Close Other Tabs', 'Close All Tabs']);
    await expect(menu.getByRole('menuitem', { name: 'Close Tab' })).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');

    // Close Other Tabs on log-2 keeps it and the main tab.
    await stripTab(page, 'log-2').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Close Other Tabs' }).click();
    await expect(page.getByRole('tab')).toHaveText(['Log', 'Console', 'Worktrees', 'Log']);
    await expect(stripTab(page, 'log-2')).toHaveCount(1);

    // Close All Tabs leaves the main tab, Console and Worktrees.
    await stripTab(page, 'log-2').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Close All Tabs' }).click();
    await expect(page.getByRole('tab')).toHaveText(['Log', 'Console', 'Worktrees']);
    await expect
      .poll(() => requests(page, 'log/closeTabs'))
      .toEqual([{ tabs: ['log-1', 'log-3'] }, { tabs: ['log-2'] }]);
  });

  test('Log tabs: a tab behind another keeps its selection, and the host hears which is in front', async ({
    page,
  }) => {
    await openLog(page);
    const mainRows = tabPanel(page, 'log').getByTestId('log-rows');
    await mainRows.locator('[data-gt-row="3"]').click();
    await expect(mainRows.locator('[data-gt-row="3"]')).toHaveAttribute('aria-selected', 'true');

    await page.getByRole('button', { name: 'Open Another Log Tab' }).click();
    await expect(tabPanel(page, 'log-1').getByTestId('log-row-0')).toBeVisible();
    // The main tab is behind: unseen, not gone.
    await expect(tabPanel(page, 'log')).toBeHidden();

    await stripTab(page, 'log').click();
    await expect(mainRows.locator('[data-gt-row="3"]')).toHaveAttribute('aria-selected', 'true');
    await expect(tabPanel(page, 'log-1')).toBeHidden();
    await expect
      .poll(async () => (await requests(page, 'log/activateTab')).map((p) => p.logTab))
      .toContain('log');
  });

  test('Log tabs: a tab a command opens (File History) comes forward with its title', async ({ page }) => {
    await openLog(page);
    await page.evaluate(() =>
      (window as unknown as { __mockOpenTab: (f: unknown) => string }).__mockOpenTab({
        sort: 'topo',
        refs: 'ALL',
        paths: ['src/app.ts'],
        follow: true,
      }),
    );
    await expect(stripTab(page, 'log-1')).toHaveText('History: app.ts');
    await expect(stripTab(page, 'log-1')).toHaveAttribute('aria-selected', 'true');
    await expect(tabPanel(page, 'log-1').getByTestId('log-row-0')).toBeVisible();
    // The tab it came from keeps its own filter and title.
    await expect(stripTab(page, 'log')).toHaveText('Log');
  });

  test('Log tabs: one branch shown in two repositories, each tab names its own', async ({ page }) => {
    // With several repositories the host says which one each tab shows.
    await page.addInitScript(() => {
      (window as unknown as { __mockTabs?: unknown }).__mockTabs = [
        { id: 'log', filter: { sort: 'topo', refs: 'HEAD' }, closable: false, repo: 'api' },
      ];
    });
    await openLog(page);
    const open = (refs: string[], repo: string) =>
      page.evaluate(
        ([r, where]) =>
          (window as unknown as { __mockOpenTab: (f: unknown, repo: string) => string }).__mockOpenTab(
            { sort: 'topo', refs: r },
            where,
          ),
        [refs, repo] as const,
      );

    // Alone, a branch's tab reads short; the hover says where, as IntelliJ names a root.
    await open(['release/2.0'], 'api');
    await expect(stripTab(page, 'log-1')).toHaveText('Log: release/2.0');
    await expect(stripTab(page, 'log-1')).toHaveAttribute('title', 'Log: on release/2.0 in api');
    await expect(stripTab(page, 'log')).toHaveAttribute('title', 'Log: api');

    // The same branch in another repository: now each says which.
    await open(['release/2.0'], 'web');
    await expect(stripTab(page, 'log-1')).toHaveText('Log: on release/2.0 in api');
    await expect(stripTab(page, 'log-2')).toHaveText('Log: on release/2.0 in web');
    await expect(stripTab(page, 'log-2')).toHaveAttribute('aria-selected', 'true');
    // Nothing else reads `Log`, so the main tab is left as it was.
    await expect(stripTab(page, 'log')).toHaveText('Log');

    // One of the two gone, the other has nothing to be told apart from.
    await page.getByTestId('tab-close-log-1').click();
    await expect(stripTab(page, 'log-2')).toHaveText('Log: release/2.0');
  });

  test('Log tabs: restored tabs cost nothing until they are shown', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __mockTabs?: unknown }).__mockTabs = [
        { id: 'log', filter: { sort: 'topo', refs: 'HEAD' }, closable: false },
        { id: 'log-2', filter: { sort: 'topo', refs: ['main'] }, closable: true },
      ];
    });
    await openLog(page);
    await expect(stripTab(page, 'log-2')).toHaveText('Log: main');
    // Only the tab on show has started.
    expect((await requests(page, 'log/init')).map((p) => p.logTab ?? 'log')).toEqual(['log']);
    await expect(tabPanel(page, 'log-2')).toHaveCount(0);

    await stripTab(page, 'log-2').click();
    await expect(tabPanel(page, 'log-2').getByTestId('log-row-0')).toBeVisible();
    await expect
      .poll(async () => (await requests(page, 'log/init')).map((p) => p.logTab ?? 'log'))
      .toEqual(['log', 'log-2']);
  });

  // POST-P14ds: Show in New Log Tab opened its tab while the Log was starting (the
  // first time after VS Code starts, the panel hidden), and the Log came up on the tab
  // it had in front last time, and made the host act on that one.

  /**
   * Starts the Log as VS Code does after a restart: the host's tabs (`log-1` on
   * feature/f1, `log-2` on main) with `active` the one it has active, what the page
   * kept in front last time (`remembered`), and the tab a command opened while the
   * page was loading (`handedOver`, on the host's first answer).
   */
  async function startLog(
    page: Page,
    o: { active: string; remembered: string; handedOver?: string },
  ): Promise<void> {
    await page.addInitScript((opts) => {
      const w = window as unknown as Record<string, unknown>;
      w['__mockTabs'] = [
        { id: 'log', filter: { sort: 'topo', refs: 'HEAD' }, closable: false },
        { id: 'log-1', filter: { sort: 'topo', refs: ['feature/f1'] }, closable: true },
        { id: 'log-2', filter: { sort: 'topo', refs: ['main'] }, closable: true },
      ];
      w['__mockActiveTab'] = opts.active;
      if (opts.handedOver !== undefined) w['__mockInitTab'] = opts.handedOver;
      sessionStorage.setItem('gt-mock-log-state', JSON.stringify({ tab: opts.remembered }));
    }, o);
    await page.addInitScript(mockLogHostScript);
    await page.goto('/log.html');
  }

  test('Log tabs: a Log started by a command opens on the tab it opened, not the one in front before', async ({
    page,
  }) => {
    await startLog(page, { active: 'log-2', remembered: 'log-1', handedOver: 'log-2' });
    await expect(tabPanel(page, 'log-2').getByTestId('log-row-0')).toBeVisible();
    await expect(stripTab(page, 'log-2')).toHaveAttribute('aria-selected', 'true');
    await expect(stripTab(page, 'log-1')).toHaveAttribute('aria-selected', 'false');
    // The old tab neither started nor became the one commands act on.
    expect((await requests(page, 'log/init')).map((p) => p.logTab ?? 'log')).toEqual(['log-2']);
    expect((await requests(page, 'log/activateTab')).map((p) => p.logTab)).not.toContain('log-1');
  });

  test('Log tabs: the Log tab in front at start is the one the host has active, not the page’s memory', async ({
    page,
  }) => {
    // The host moved on (a tab picked while the page was not listening); the page remembers log-1.
    await startLog(page, { active: 'log-2', remembered: 'log-1' });
    await expect(tabPanel(page, 'log-2').getByTestId('log-row-0')).toBeVisible();
    await expect(stripTab(page, 'log-2')).toHaveAttribute('aria-selected', 'true');
    expect((await requests(page, 'log/activateTab')).map((p) => p.logTab)).not.toContain('log-1');
  });

  test('Log tabs: the Console in front before a restart comes back, unless a command opened a tab meanwhile', async ({
    page,
    context,
  }) => {
    // The host keeps no Console in front: the page's memory says so.
    await startLog(page, { active: 'log-2', remembered: 'console' });
    await expect(page.getByTestId('console-pane')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Console' })).toHaveAttribute('aria-selected', 'true');

    const other = await context.newPage();
    await startLog(other, { active: 'log-2', remembered: 'console', handedOver: 'log-2' });
    await expect(tabPanel(other, 'log-2').getByTestId('log-row-0')).toBeVisible();
    await expect(stripTab(other, 'log-2')).toHaveAttribute('aria-selected', 'true');
    await expect(other.getByRole('tab', { name: 'Console' })).toHaveAttribute('aria-selected', 'false');
  });

  // ---- Graph Options ▾: Sort · By Commit Date · Topologically, Options · First Parent · No Merges ----

  /** Starts the mock's main tab on `filter` instead of its topological default. */
  async function openLogWith(page: Page, filter: Record<string, unknown>): Promise<void> {
    await page.addInitScript((f) => {
      (window as unknown as { __mockTabs?: unknown }).__mockTabs = [{ id: 'log', filter: f, closable: false }];
    }, filter);
    await openLog(page);
  }

  const graphOptions = (page: Page) => page.getByRole('button', { name: 'Graph Options' });
  const graphRow = (page: Page, name: string) => page.getByRole('menuitemcheckbox', { name, exact: true });

  async function setFilterCalls(page: Page): Promise<Array<Record<string, unknown>>> {
    return (await posted(page))
      .filter((m) => m.method === 'log/setFilter')
      .map((m) => (m.params as { filter: Record<string, unknown> }).filter);
  }

  test("Graph Options ▾ replaces the sort dropdown with IntelliJ's two groups", async ({ page }) => {
    await openLogWith(page, { sort: 'date', refs: 'HEAD' });
    await expect(page.getByRole('combobox', { name: 'Sort' })).toHaveCount(0);
    // The default graph: no dot on the button.
    await expect(graphOptions(page).locator('.gt-toolbar-badge')).toHaveCount(0);

    await graphOptions(page).click();
    const menu = page.getByRole('menu', { name: 'Graph Options' });
    await expect(menu.locator('.gt-menu-header')).toHaveText(['Sort', 'Options']);
    await expect(menu.getByRole('menuitemcheckbox')).toHaveText([
      'By Commit Date',
      'Topologically',
      'First Parent',
      'No Merges',
    ]);
    await expect(graphRow(page, 'By Commit Date')).toHaveAttribute('aria-checked', 'true');
    for (const name of ['Topologically', 'First Parent', 'No Merges']) {
      await expect(graphRow(page, name)).toHaveAttribute('aria-checked', 'false');
    }
  });

  test('Graph Options ▾: Topologically asks for IntelliSort and puts the dot on the button', async ({ page }) => {
    await openLogWith(page, { sort: 'date', refs: 'HEAD' });
    await graphOptions(page).click();
    await graphRow(page, 'Topologically').click();
    await expect(page.getByRole('menu', { name: 'Graph Options' })).toHaveCount(0);
    await expect.poll(() => setFilterCalls(page)).toEqual([{ sort: 'intelli', refs: 'HEAD' }]);
    await expect(graphOptions(page).locator('.gt-toolbar-badge')).toHaveCount(1);

    // The row already ticked re-runs nothing.
    await graphOptions(page).click();
    await expect(graphRow(page, 'Topologically')).toHaveAttribute('aria-checked', 'true');
    await graphRow(page, 'Topologically').click();
    // The menu closing proves the click was handled; a request would have gone with it.
    await expect(page.getByRole('menu', { name: 'Graph Options' })).toHaveCount(0);
    expect(await setFilterCalls(page)).toHaveLength(1);
  });

  test('Graph Options ▾: No Merges ticks beside the sort and titles the tab as IntelliJ does', async ({ page }) => {
    await openLogWith(page, { sort: 'date', refs: ['main'] });
    await expect(stripTab(page, 'log')).toHaveText('Log: main');
    await graphOptions(page).click();
    await graphRow(page, 'No Merges').click();
    await expect
      .poll(() => setFilterCalls(page))
      .toEqual([{ sort: 'date', refs: ['main'], noMerges: true }]);

    await expect(stripTab(page, 'log')).toHaveText('Log: on main --no-merges');
    await expect(graphOptions(page).locator('.gt-toolbar-badge')).toHaveCount(1);
    await graphOptions(page).click();
    await expect(graphRow(page, 'By Commit Date')).toHaveAttribute('aria-checked', 'true');
    await expect(graphRow(page, 'No Merges')).toHaveAttribute('aria-checked', 'true');
  });

  test('Graph Options ▾: First Parent takes the sort\'s place, and a sort ends it', async ({ page }) => {
    await openLogWith(page, { sort: 'intelli', refs: 'HEAD' });
    await graphOptions(page).click();
    await graphRow(page, 'First Parent').click();
    await expect
      .poll(() => setFilterCalls(page))
      .toEqual([{ sort: 'intelli', refs: 'HEAD', firstParent: true }]);

    await graphOptions(page).click();
    await expect(graphRow(page, 'First Parent')).toHaveAttribute('aria-checked', 'true');
    await expect(graphRow(page, 'By Commit Date')).toHaveAttribute('aria-checked', 'false');
    await expect(graphRow(page, 'Topologically')).toHaveAttribute('aria-checked', 'false');
    // Not a filter: the title does not change.
    await expect(stripTab(page, 'log')).toHaveText('Log');

    await graphRow(page, 'By Commit Date').click();
    await expect
      .poll(async () => (await setFilterCalls(page))[1])
      .toEqual({ sort: 'date', refs: 'HEAD' });
    await graphOptions(page).click();
    await expect(graphRow(page, 'By Commit Date')).toHaveAttribute('aria-checked', 'true');
    await expect(graphRow(page, 'First Parent')).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');
    await expect(graphOptions(page).locator('.gt-toolbar-badge')).toHaveCount(0);
  });

  test('Graph Options ▾ works from the keyboard, past both captions', async ({ page }) => {
    await openLogWith(page, { sort: 'date', refs: 'HEAD' });
    await graphOptions(page).click();
    await expect(graphRow(page, 'By Commit Date')).toHaveClass(/gt-active/);
    // Topologically, then over the Options caption to First Parent, then No Merges.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(graphRow(page, 'First Parent')).toHaveClass(/gt-active/);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect.poll(() => setFilterCalls(page)).toEqual([{ sort: 'date', refs: 'HEAD', noMerges: true }]);
  });

  test('Reset all filters keeps the sort and First Parent, and drops No Merges', async ({ page }) => {
    await openLogWith(page, { sort: 'intelli', refs: ['main'], firstParent: true, noMerges: true });
    await page.getByRole('button', { name: 'Reset all filters' }).click();
    await expect
      .poll(() => setFilterCalls(page))
      .toEqual([{ sort: 'intelli', refs: 'HEAD', firstParent: true }]);
  });

  // ---- POST-P14bh: the filter row's look, the Date column, the Graph toggle ----

  /** The chip's frame: compact or full, active or not, and its × if any. */
  const chipSet = (page: Page, id: string) => page.getByTestId('filter-' + id).locator('xpath=..');

  test('the filter chips are compact by default: values cut short, the whole value in the tooltip', async ({ page }) => {
    await openLog(page);
    await expect(chipSet(page, 'branch')).toHaveClass(/gt-compact/);

    await page.getByTestId('filter-user').click();
    await page.getByTestId('filter-user-panel').getByRole('checkbox', { name: 'Carol <c@x.dev>' }).click();
    const user = page.getByTestId('filter-user');
    // The name without the e-mail; the e-mail is a hover away.
    await expect(user).toHaveText('User: Carol ▾');
    await expect(user).toHaveAttribute('title', 'User: Carol <c@x.dev>');
    // The × is inside the chip, an icon.
    await expect(chipSet(page, 'user').locator('.gt-chip-clear .codicon-close')).toHaveCount(1);

    // You are 'me', as in IntelliJ.
    await page.getByTestId('filter-user-panel').getByRole('checkbox', { name: 'Me (a@x.dev)' }).click();
    await expect(user).toHaveText('User: Carol|me ▾');

    await page.keyboard.press('Escape');
    await page.getByTestId('filter-date').click();
    await page.getByTestId('filter-date-panel').getByRole('button', { name: 'Today' }).click();
    const today = new Date().toISOString().slice(0, 10);
    await expect(page.getByTestId('filter-date')).toHaveText('Date: Since ' + today.replace(/-/gu, '/') + ' ▾');
    await expect(page.getByTestId('filter-date')).toHaveAttribute('title', 'Date: ' + today + ' → …');
  });

  test('a long Branch selection is cut at 20 characters, as IntelliJ cuts it', async ({ page }) => {
    await openLog(page);
    const pane = page.getByTestId('branches-pane');
    await pane.getByRole('treeitem', { name: /^feature, 3$/ }).locator('.gt-twistie').click();
    await pane.getByRole('treeitem', { name: 'f1', exact: true }).click();
    await pane.getByRole('treeitem', { name: 'f2', exact: true }).click({ modifiers: ['Control'] });
    const branch = page.getByTestId('filter-branch');
    await expect(branch).toHaveText('Branch: feature/f1|feature/… ▾');
    await expect(branch).toHaveAttribute('title', 'Branch: feature/f1, feature/f2');
  });

  test('geet.log.filterChips: full writes every value out, as the row did before', async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __mockPresentation: unknown }).__mockPresentation = { filterChips: 'full' };
    });
    await openLog(page);
    await expect(chipSet(page, 'branch')).not.toHaveClass(/gt-compact/);
    await page.getByTestId('filter-user').click();
    await page.getByTestId('filter-user-panel').getByRole('checkbox', { name: 'Carol <c@x.dev>' }).click();
    await expect(page.getByTestId('filter-user')).toHaveText('User: Carol <c@x.dev> ▾');
    await expect(chipSet(page, 'user').locator('.gt-chip-clear')).toHaveText('×');
  });

  test("the Date column reads YYYY/MM/DD HH:mm, or IntelliJ's own format with geet.log.dateFormat: locale", async ({ page }) => {
    await openLog(page);
    const date = commitRow(page).locator('[data-gt-row="0"]').getByTestId('log-date');
    await expect(date).toHaveText(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/u);
    const pages = async (): Promise<number> =>
      (await posted(page)).filter((m) => m.method === 'log/page').length;
    const before = await pages();
    await page.evaluate(() =>
      window.postMessage(
        {
          v: 1,
          id: 'evtpres',
          kind: 'evt',
          method: 'log/presentationChanged',
          params: { showTagNames: false, showTags: true, dateFormat: 'locale' },
        },
        '*',
      ),
    );
    // The page runs in en-US: IntelliJ's month/day/year and AM/PM.
    await expect(date).toHaveText(/^\d{1,2}\/\d{1,2}\/\d{4} \d{1,2}:\d{2}\s[AP]M$/u);
    // A drawing change: no new git log.
    expect(await pages()).toBe(before);
  });

  test('Presentation Settings ▸ Graph hides the lanes and dots, and the message moves to the edge', async ({ page }) => {
    await openLog(page);
    const rows = page.getByTestId('log-rows');
    await expect(rows.locator('canvas.gt-log-graph-canvas')).toHaveCount(1);
    await page.getByRole('button', { name: 'Presentation Settings' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Graph' }).click();
    await expect.poll(() => setPresentationCalls(page)).toEqual([{ showGraph: false }]);
    await expect(rows.locator('canvas.gt-log-graph-canvas')).toHaveCount(0);
    const subject = rows.locator('[data-gt-row="0"] .gt-log-subject-cell');
    await expect(subject).toHaveCSS('padding-left', '0px');
    // The message and the columns are all there is.
    await expect(rows.locator('[data-gt-row="0"] .gt-log-subject')).toHaveText('commit 0');
    await expect(rows.locator('[data-gt-row="0"]').getByTestId('log-author')).toHaveText('Alice');

    await page.getByRole('button', { name: 'Presentation Settings' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Graph' }).click();
    await expect(rows.locator('canvas.gt-log-graph-canvas')).toHaveCount(1);
  });

  test('Branch ▾: HEAD and All branches are radio buttons, ruled off above the list', async ({ page }) => {
    await openLog(page);
    await page.getByTestId('filter-branch').click();
    const panel = page.getByTestId('filter-branch-panel');
    const presets = panel.getByRole('radiogroup');
    await expect(presets.getByRole('radio')).toHaveCount(2);
    await expect(presets.getByRole('radio', { name: 'HEAD (Current)' })).toBeChecked();
    // Only branches and tags are ticked several at a time.
    const list = panel.getByRole('group', { name: 'Branches and tags' });
    await expect(list.getByRole('radio')).toHaveCount(0);
    await expect(list.getByRole('checkbox', { name: 'main', exact: true })).toBeVisible();
    // Ruled off from the list, and outside its scrolling.
    await expect(panel.locator('.gt-filter-list .gt-filter-presets')).toHaveCount(0);
    const rule = await panel.locator('.gt-filter-presets').evaluate((el) => getComputedStyle(el).borderBottomStyle);
    expect(rule).toBe('solid');
    // A search narrows the list; the two presets stay.
    await panel.getByLabel('Search refs').fill('f2');
    await expect(list.getByRole('checkbox')).toHaveCount(1);
    await expect(presets.getByRole('radio')).toHaveCount(2);

    // Ticking a branch unticks both presets.
    await list.getByRole('checkbox', { name: 'feature/f2' }).click();
    await expect(presets.getByRole('radio', { name: 'HEAD (Current)' })).not.toBeChecked();
    await expect(presets.getByRole('radio', { name: 'All branches' })).not.toBeChecked();
  });

  test('Paths ▾ · Roots keeps the Branch selection, and a repository without it says so', async ({ page }) => {
    await openLog(page);
    // feature/f1, a branch only /repo has.
    await page.getByTestId('filter-branch').click();
    await page.getByTestId('filter-branch-panel').getByRole('checkbox', { name: 'feature/f1', exact: true }).click();
    await expect(page.getByTestId('filter-branch')).toHaveText('Branch: feature/f1 ▾');
    await page.keyboard.press('Escape');
    const branchAsks = async (): Promise<number> =>
      (await posted(page)).filter((m) => m.method === 'log/branches').length;
    const asked = await branchAsks();

    await page.getByTestId('filter-paths').click();
    await page.getByTestId('filter-paths-panel').getByTestId('filter-root-other').click();
    await expect(page.getByTestId('filter-paths')).toHaveText('Paths: other ▾');
    // The owner's report: this used to fall back to HEAD.
    await expect(page.getByTestId('filter-branch')).toHaveText('Branch: feature/f1 ▾');
    // The new repository's refs are asked for, not the last one's kept.
    await expect.poll(branchAsks).toBeGreaterThan(asked);

    // Nothing to show, and the log says why.
    const empty = page.getByTestId('log-empty');
    await expect(empty).toContainText('No commits matching filters');
    await expect(page.getByTestId('log-empty-missing')).toHaveText('Not in this repository: feature/f1');

    // Branch ▾ lists /other's branches, with the missing one first, ticked and marked.
    await page.getByTestId('filter-branch').click();
    const list = page.getByTestId('filter-branch-panel').getByRole('group', { name: 'Branches and tags' });
    await expect(list.locator('.gt-filter-checkrow').first()).toContainText('feature/f1');
    await expect(list.locator('.gt-filter-checkrow').first()).toContainText('not in this repository');
    await expect(list.getByRole('checkbox', { name: /^feature\/f1/u })).toBeChecked();
    await expect(list.getByRole('checkbox', { name: 'only-in-other' })).toBeVisible();
    await expect(list.getByRole('checkbox', { name: 'feature/f2' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Reset filters, IntelliJ's link, goes back to HEAD.
    await empty.getByRole('button', { name: 'Reset filters' }).click();
    await expect
      .poll(async () =>
        (await posted(page)).some((m) => {
          const f = (m.params as { filter?: { refs?: unknown } } | undefined)?.filter;
          return m.method === 'log/setFilter' && f?.refs === 'HEAD';
        }),
      )
      .toBe(true);
    await expect(empty).toHaveCount(0);
  });

  test('a Log tab behind another is the size of the one in front: a switch moves nothing', async ({ page }) => {
    await openLog(page);
    await page.getByRole('button', { name: 'Open Another Log Tab' }).click();
    await expect(page.getByTestId('log-tab-log-1').getByTestId('log-row-0')).toBeVisible();
    const box = async (id: string) => page.getByTestId('log-tab-' + id).boundingBox();
    // The one behind used to be laid out over the strip, taller by its height:
    // brought forward, it shrank on screen.
    expect(await box('log')).toEqual(await box('log-1'));
    for (const id of ['log', 'log-1', 'log']) {
      await page.locator('[data-tab="' + id + '"]').click();
      // The commits pane never scrolls around its own list.
      const overflow = await page
        .getByTestId('log-tab-' + id)
        .locator('[data-pane-body="commits"]')
        .evaluate((el) => el.scrollHeight - el.clientHeight);
      expect(overflow).toBe(0);
    }
  });

  test('the commit list shrinks with a short pane instead of scrolling inside it', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    await openLog(page);
    const body = page.getByTestId('log-tab-log').locator('[data-pane-body="commits"]');
    await page.setViewportSize({ width: 1200, height: 360 });
    // The list was held at its first height: the pane grew a second scrollbar.
    await expect.poll(() => body.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
    const list = page.getByTestId('log-rows').locator('.gt-virtual-list');
    const listHeight = (await list.boundingBox())!.height;
    expect(listHeight).toBeLessThanOrEqual((await body.boundingBox())!.height);
  });
});
