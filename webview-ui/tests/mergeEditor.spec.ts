import { expect, test, type Page } from '@playwright/test';
import { mockMergeHostScript } from './mockMergeHost';

/**
 * POST-P14dm · the connected merge editor: three panes and the connections
 * between them, IntelliJ's merge window in one page.
 *
 * The default file (`mockMergeHost.ts`) is the record class IntelliJ's own
 * demonstration merges, which its window counts as "6 changes. 1 conflict."
 */
interface Init {
  path?: string;
  languageId?: string;
  left?: { text: string; title: string };
  base?: { text: string };
  right?: { text: string; title: string };
  eol?: '\n' | '\r\n';
  autoApply?: boolean;
}

const lines = (...l: string[]): string => l.join('\n');

async function open(page: Page, init?: Init): Promise<void> {
  if (init) await page.addInitScript(`window.__mergeInit = ${JSON.stringify(init)};`);
  await page.addInitScript(mockMergeHostScript);
  await page.setViewportSize({ width: 1500, height: 700 });
  await page.goto('/merge.html');
  await expect(page.locator('[data-testid="merge-editor"] .monaco-editor')).toHaveCount(3);
  await expect(page.getByTestId('merge-status')).not.toHaveText('');
}

const status = (page: Page) => page.getByTestId('merge-status');
const ops = (page: Page, link: 'left' | 'right', selector: string) =>
  page.locator(`[data-testid="merge-link-${link}"] ${selector}`);

/** What Apply would hand the host: asked of the page through its own button. */
async function resultText(page: Page): Promise<string> {
  await page.evaluate(() => {
    const w = window as unknown as { __postedMessages?: Array<{ method?: string }> };
    w.__postedMessages = (w.__postedMessages ?? []).filter((m) => m.method !== 'mergeEditor/apply');
  });
  await page.getByTestId('merge-apply').click();
  await page.waitForFunction(() =>
    (
      (window as unknown as { __postedMessages?: Array<{ method?: string }> }).__postedMessages ?? []
    ).some((m) => m.method === 'mergeEditor/apply'),
  );
  return page.evaluate(() => {
    const w = window as unknown as { __postedMessages: Array<{ method?: string; params?: { text: string } }> };
    return w.__postedMessages.filter((m) => m.method === 'mergeEditor/apply').pop()?.params?.text ?? '';
  });
}

async function focusResult(page: Page, y = 12): Promise<void> {
  const box = await page.getByTestId('merge-pane-result').boundingBox();
  if (!box) throw new Error('no result pane');
  await page.mouse.click(box.x + 150, box.y + y);
}

test.describe('POST-P14dm connected merge editor', () => {
  test('shows three panes, the counter, and a connection for every change', async ({ page }) => {
    await open(page);
    await expect(status(page)).toHaveText('6 changes, 1 conflict.');
    // Four chunks touch the left side and four the right (the conflict both): one connection each.
    await expect(page.locator('[data-testid="merge-link-left"] path.gm-fill')).toHaveCount(4);
    await expect(page.locator('[data-testid="merge-link-right"] path.gm-fill')).toHaveCount(4);
    // Every side of every change has its arrow and its cross.
    await expect(ops(page, 'left', '.gm-op-accept')).toHaveCount(4);
    await expect(ops(page, 'right', '.gm-op-accept')).toHaveCount(4);
    await expect(page.locator('.gm-ln').first()).toBeVisible();
  });

  test('a connection starts and ends on its block\'s edges, to the pixel', async ({ page }) => {
    await open(page);
    const measured = await page.evaluate(() => {
      const body = document.querySelector('.gm-body')?.getBoundingClientRect();
      const block = document
        .querySelector('.gm-pane-left .view-overlays .gm-line.gm-modified')
        ?.getBoundingClientRect();
      const d = document
        .querySelector('[data-testid="merge-link-left"] path.gm-fill.gm-modified')
        ?.getAttribute('d');
      const n = (d ?? '').match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
      return { top: (block?.top ?? 0) - (body?.top ?? 0), bottom: (block?.bottom ?? 0) - (body?.top ?? 0), barTop: n[1], barBottom: n[3] };
    });
    expect(Math.abs(measured.top - (measured.barTop ?? NaN))).toBeLessThan(0.75);
    expect(Math.abs(measured.bottom - (measured.barBottom ?? NaN))).toBeLessThan(0.75);
  });

  test('All applies the changes and leaves the conflict; resolved changes keep dotted edges', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Apply Non-Conflicting Changes: All' }).click();
    await expect(status(page)).toHaveText('No changes. 1 conflict.');
    await expect(page.locator('.gm-link-svg path.gm-outline')).toHaveCount(6);
    await expect(page.locator('.gm-link-svg path.gm-fill')).toHaveCount(2); // the conflict's two sides
    await expect(page.getByRole('button', { name: 'Apply Non-Conflicting Changes: All' })).toBeDisabled();
  });

  test('a conflict: one side taken leaves it open, the other side then appends', async ({ page }) => {
    await open(page, {
      path: 'a.txt',
      languageId: 'plaintext',
      left: { text: lines('one', 'LEFT', 'three', ''), title: 'Yours' },
      base: { text: lines('one', 'two', 'three', '') },
      right: { text: lines('one', 'RIGHT', 'three', ''), title: 'Theirs' },
    });
    await expect(status(page)).toHaveText('No changes. 1 conflict.');
    await ops(page, 'left', '.gm-op-accept').first().click();
    await expect(status(page)).toHaveText('No changes. 1 conflict.');
    await expect(page.locator('.gm-op-append')).toHaveCount(1);
    await ops(page, 'right', '.gm-op-append').first().click();
    await expect(status(page)).toHaveText('All changes applied.');
    expect(await resultText(page)).toBe(lines('one', 'LEFT', 'RIGHT', 'three', ''));
  });

  test('Ctrl+click on a conflict\'s arrow resolves it with that side alone', async ({ page }) => {
    await open(page, {
      path: 'a.txt',
      languageId: 'plaintext',
      left: { text: lines('one', 'LEFT', 'three', ''), title: 'Yours' },
      base: { text: lines('one', 'two', 'three', '') },
      right: { text: lines('one', 'RIGHT', 'three', ''), title: 'Theirs' },
    });
    await ops(page, 'right', '.gm-op-accept').first().click({ modifiers: ['Control'] });
    await expect(status(page)).toHaveText('All changes applied.');
    expect(await resultText(page)).toBe(lines('one', 'RIGHT', 'three', ''));
  });

  test('ignoring a change is undone and redone with the keyboard', async ({ page }) => {
    await open(page);
    await ops(page, 'left', '.codicon-close').first().click();
    await expect(status(page)).toHaveText('5 changes, 1 conflict.');
    await focusResult(page);
    await page.keyboard.press('Control+z');
    await expect(status(page)).toHaveText('6 changes, 1 conflict.');
    await page.keyboard.press('Control+y');
    await expect(status(page)).toHaveText('5 changes, 1 conflict.');
  });

  test('undo takes back an apply, step by step', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Apply Non-Conflicting Changes: Left' }).click();
    await expect(status(page)).toHaveText('3 changes, 1 conflict.');
    await page.getByRole('button', { name: 'Apply Non-Conflicting Changes: Right' }).click();
    await expect(status(page)).toHaveText('No changes. 1 conflict.');
    await focusResult(page);
    await page.keyboard.press('Control+z');
    await expect(status(page)).toHaveText('3 changes, 1 conflict.');
    await page.keyboard.press('Control+z');
    await expect(status(page)).toHaveText('6 changes, 1 conflict.');
  });

  test('typed lines are never written over by All, and move the changes below them', async ({ page }) => {
    await open(page, {
      path: 'a.txt',
      languageId: 'plaintext',
      left: { text: lines('one', 'TWO', 'three', 'four', ''), title: 'Yours' },
      base: { text: lines('one', 'two', 'three', 'four', '') },
      right: { text: lines('one', 'two', 'three', 'FOUR', ''), title: 'Theirs' },
    });
    await focusResult(page, 28);
    await page.keyboard.press('End');
    await page.keyboard.type(' (mine)');
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter'); // a new line above it: the change below moves down
    await page.getByRole('button', { name: 'Apply Non-Conflicting Changes: All' }).click();
    await expect(status(page)).toHaveText('1 change, no conflicts.');
    expect(await resultText(page)).toBe(lines('one', '', 'two (mine)', 'three', 'FOUR', ''));
  });

  test('the magic wand weaves changes on lines next to each other', async ({ page }) => {
    await open(page, {
      path: 'a.txt',
      languageId: 'plaintext',
      left: { text: lines('alpha', 'B', 'c', 'delta', ''), title: 'Yours' },
      base: { text: lines('alpha', 'b', 'c', 'delta', '') },
      right: { text: lines('alpha', 'b', 'C', 'delta', ''), title: 'Theirs' },
    });
    await expect(status(page)).toHaveText('No changes. 1 conflict.');
    await expect(ops(page, 'left', '.codicon-wand')).toHaveCount(1);
    await page.getByRole('button', { name: 'Magic Wand: Auto-Resolve Simple Conflicts' }).click();
    await expect(status(page)).toHaveText('All changes applied.');
    expect(await resultText(page)).toBe(lines('alpha', 'B', 'C', 'delta', ''));
  });

  test('two different new files are one conflict; a file\'s \\r\\n is kept', async ({ page }) => {
    await open(page, {
      path: 'a.txt',
      languageId: 'plaintext',
      left: { text: 'mine 1\r\nmine 2\r\n', title: 'Yours' },
      base: { text: '' },
      right: { text: 'theirs 1\r\n', title: 'Theirs' },
      eol: '\r\n',
    });
    await expect(status(page)).toHaveText('No changes. 1 conflict.');
    await ops(page, 'left', '.gm-op-accept').first().click();
    await ops(page, 'right', '.gm-op-append').first().click();
    expect(await resultText(page)).toBe('mine 1\r\nmine 2\r\ntheirs 1\r\n');
  });

  test('with auto apply only the conflict is left, and undo shows what was applied', async ({ page }) => {
    await open(page, { autoApply: true });
    await expect(status(page)).toHaveText('No changes. 1 conflict.');
    await focusResult(page);
    await page.keyboard.press('Control+z');
    await expect(status(page)).toHaveText('6 changes, 1 conflict.');
  });

  test('scrolling one pane scrolls the other two with it', async ({ page }) => {
    const base: string[] = [];
    for (let i = 0; i < 400; i++) base.push(`const value${i} = compute(${i});`);
    const left = base.map((l, i) => (i % 37 === 5 ? `${l} // left` : l));
    const right = base.map((l, i) => (i % 41 === 11 ? `${l} // right` : l));
    await open(page, {
      path: 'big.ts',
      languageId: 'typescript',
      left: { text: left.join('\n'), title: 'Yours' },
      base: { text: base.join('\n') },
      right: { text: right.join('\n'), title: 'Theirs' },
    });
    const first = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('.gm-gutter')].map((g) => {
          const body = g.getBoundingClientRect();
          const rows = [...g.querySelectorAll('.gm-ln')].filter((r) => r.getBoundingClientRect().bottom > body.top + 1);
          return Number(rows[0]?.textContent ?? 0);
        }),
      );
    for (const pane of ['left', 'result', 'right'] as const) {
      const box = await page.getByTestId(`merge-pane-${pane}`).boundingBox();
      if (!box) throw new Error(`no ${pane} pane`);
      await page.mouse.move(box.x + box.width / 2, box.y + 200);
      for (let i = 0; i < 30; i++) await page.mouse.wheel(0, 60);
      await expect.poll(async () => Math.min(...(await first()))).toBeGreaterThan(50);
      for (let i = 0; i < 40; i++) await page.mouse.wheel(0, -60);
      await expect.poll(async () => Math.max(...(await first()))).toBe(1);
    }
  });

  test('dragging the curves between two panes moves width from one to the other', async ({ page }) => {
    await open(page);
    const widths = () =>
      page.evaluate(() =>
        ['left', 'result', 'right'].map((p) =>
          Math.round(document.querySelector(`[data-testid="merge-pane-${p}"]`)?.getBoundingClientRect().width ?? 0),
        ),
      );
    const before = await widths();
    expect(before[0]).toBe(before[1]);
    const sash = await page.locator('[data-testid="merge-link-left"] .gm-sash').boundingBox();
    if (!sash) throw new Error('no splitter');
    await page.mouse.move(sash.x + sash.width / 2, sash.y + 300);
    await page.mouse.down();
    await page.mouse.move(sash.x + sash.width / 2 + 150, sash.y + 300, { steps: 8 });
    await page.mouse.up();
    await expect.poll(widths).toEqual([(before[0] ?? 0) + 150, (before[1] ?? 0) - 150, before[2]]);
    // The titles above stay over their panes.
    const columns = await page.evaluate(() => ({
      heads: [...document.querySelectorAll('.gm-heads > *')].map((e) => Math.round(e.getBoundingClientRect().width)),
      body: [...document.querySelectorAll('.gm-body > *')].map((e) => Math.round(e.getBoundingClientRect().width)),
    }));
    expect(columns.heads).toEqual(columns.body);
    // A double-click makes the panes equal again.
    await page.locator('[data-testid="merge-link-left"] .gm-sash').dblclick();
    await expect.poll(widths).toEqual(before);
  });

  test('Alt+Enter in a side pane takes that side\'s change under the caret', async ({ page }) => {
    await open(page);
    const left = await page.getByTestId('merge-pane-left').boundingBox();
    const right = await page.getByTestId('merge-pane-right').boundingBox();
    if (!left || !right) throw new Error('no panes');
    await page.mouse.click(left.x + 150, left.y + 66); // the line with `authors`
    await page.keyboard.press('Alt+Enter');
    await expect(status(page)).toHaveText('5 changes, 1 conflict.');
    await page.mouse.click(right.x + 150, right.y + 10); // the import the right side added
    await page.keyboard.press('Alt+Enter');
    await expect(status(page)).toHaveText('4 changes, 1 conflict.');
    // In the Result the key takes nothing.
    await focusResult(page, 150);
    await page.keyboard.press('Alt+Enter');
    await expect(status(page)).toHaveText('4 changes, 1 conflict.');
  });

  test('Apply sends the result and what is left; Cancel and Accept ask the host', async ({ page }) => {
    await open(page);
    await page.getByTestId('merge-apply').click();
    await page.getByRole('button', { name: 'Accept Yours' }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    const posted = await page.evaluate(
      () =>
        (window as unknown as { __postedMessages: Array<{ method?: string; params?: Record<string, unknown> }> })
          .__postedMessages,
    );
    const apply = posted.find((m) => m.method === 'mergeEditor/apply');
    expect(apply?.params?.['changes']).toBe(6);
    expect(apply?.params?.['conflicts']).toBe(1);
    expect(posted.find((m) => m.method === 'mergeEditor/acceptSide')?.params).toEqual({ side: 'left', modified: false });
    expect(posted.find((m) => m.method === 'mergeEditor/cancel')?.params).toEqual({ modified: false });
  });
});
