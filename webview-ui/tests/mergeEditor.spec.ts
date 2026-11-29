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

  // ---- IntelliSense in the Result: the host's answers, in the page's widgets ----

  const TS_FILE = {
    path: 'a.ts',
    languageId: 'typescript',
    left: { text: 'const a = 1;\nconst b = 2;\n', title: 'Yours' },
    base: { text: 'const a = 1;\nconst b = 2;\n' },
    right: { text: 'const a = 1;\nconst b = 3;\n', title: 'Theirs' },
  };
  interface Asked {
    method?: string;
    params?: { version?: number; text?: string; trigger?: string; line?: number; character?: number };
  }
  const asked = (page: Page, method: string): Promise<Asked[]> =>
    page.evaluate(
      (m) => (window as unknown as { __postedMessages: Asked[] }).__postedMessages.filter((x) => x.method === m),
      method,
    );
  const suggestions = (page: Page) => page.locator('.suggest-widget.visible .monaco-list-row');

  test('completions in the Result are the host\'s; a snippet\'s places are stepped through', async ({ page }) => {
    await open(page, TS_FILE);
    await focusResult(page);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('const c = Math.');
    // The mock host answers after "Math." as a language's provider would.
    const rows = suggestions(page);
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toHaveAttribute('aria-label', /^max, Method/);
    await expect(rows.nth(1)).toHaveAttribute('aria-label', /^min, Method/);
    await expect(rows.nth(2)).toHaveAttribute('aria-label', /^PI, Constant/);
    await page.keyboard.type('mi');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAttribute('aria-label', /^min, Method/);
    await page.keyboard.press('Enter'); // the snippet min(${1:a}, ${2:b})
    await page.keyboard.type('1');
    await page.keyboard.press('Tab');
    await page.keyboard.type('2');
    expect(await resultText(page)).toBe('const a = 1;\nconst c = Math.min(1, 2)\nconst b = 2;\n');
    // The question the "." put: where the caret was, and the Result's text with it.
    // (Letters typed slowly ask too; those questions come before it.)
    const dot = (await asked(page, 'mergeEditor/complete')).find((m) => m.params?.trigger === '.');
    expect(dot?.params?.line).toBe(1);
    expect(dot?.params?.character).toBe(15);
    expect(dot?.params?.text).toBe('const a = 1;\nconst c = Math.\nconst b = 2;\n');
  });

  test('when the host lacks the Result\'s text, the next question brings it again', async ({ page }) => {
    // The mock answers the "." with null once, as the host does when its document fell out of step.
    await page.addInitScript('window.__mergeLacksText = 1;');
    await open(page, TS_FILE);
    await focusResult(page);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('const c = Math.');
    await expect.poll(async () => (await asked(page, 'mergeEditor/complete')).some((m) => m.params?.trigger === '.')).toBe(true);
    await page.waitForTimeout(200); // the mock's answer comes after 3 ms
    await expect(suggestions(page)).toHaveCount(0);
    // Asked again by hand, nothing typed in between: the text goes along again.
    await page.keyboard.press('Control+Space');
    await expect(suggestions(page)).toHaveCount(3);
    const all = await asked(page, 'mergeEditor/complete');
    const dot = all.find((m) => m.params?.trigger === '.');
    const last = all[all.length - 1];
    expect(last).not.toBe(dot);
    expect(last?.params?.trigger).toBeUndefined();
    expect(last?.params?.version).toBe(dot?.params?.version);
    expect(last?.params?.text).toBe('const a = 1;\nconst c = Math.\nconst b = 2;\n');
  });

  test('a hover in the Result is the host\'s; the side panes ask nothing', async ({ page }) => {
    await open(page, {
      path: 'a.ts',
      languageId: 'typescript',
      left: { text: 'const a = Math.PI;\nconst b = 2;\n', title: 'Yours' },
      base: { text: 'const a = Math.PI;\nconst b = 2;\n' },
      right: { text: 'const a = Math.PI;\nconst b = 3;\n', title: 'Theirs' },
    });
    // The pointer on "Math": the line has 18 characters, and "Math" is its 11th to 14th.
    const overMath = async (pane: 'left' | 'result'): Promise<void> => {
      const line = page.locator(`[data-testid="merge-pane-${pane}"] .view-line > span`, { hasText: 'Math.PI' });
      const box = await line.first().boundingBox();
      if (!box) throw new Error(`no line in the ${pane} pane`);
      const x = box.x + (box.width * 12) / 18;
      const y = box.y + box.height / 2;
      await page.mouse.move(x - 3, y);
      await page.mouse.move(x, y);
    };
    const hover = page.locator('.monaco-hover:visible');
    await overMath('left');
    await page.waitForTimeout(800); // longer than the editor waits before it asks
    expect(await asked(page, 'mergeEditor/hover')).toHaveLength(0);
    await expect(hover).toHaveCount(0);

    await overMath('result');
    await expect(hover).toContainText('var Math: Math');
    await expect(hover).toContainText('Basic mathematics.');
    const put = await asked(page, 'mergeEditor/hover');
    expect(put).toHaveLength(1);
    expect(put[0]?.params?.line).toBe(0);
    // A place inside the word under the pointer.
    expect(put[0]?.params?.character).toBeGreaterThanOrEqual(10);
    expect(put[0]?.params?.character).toBeLessThanOrEqual(14);
    expect(put[0]?.params?.text).toBe('const a = Math.PI;\nconst b = 2;\n');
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

  // POST-P14dn: the merge so far goes on in the separate editors.
  test('Reopen in Separate Editors hands the host the Result and the changes still open', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Apply Non-Conflicting Changes: All' }).click();
    await expect(status(page)).toHaveText('No changes. 1 conflict.');
    const reopen = page.getByRole('button', { name: 'Reopen in Separate Editors' });
    await reopen.click();
    await page.waitForFunction(() =>
      (
        (window as unknown as { __postedMessages?: Array<{ method?: string }> }).__postedMessages ?? []
      ).some((m) => m.method === 'mergeEditor/separate'),
    );
    const sent = await page.evaluate(
      () =>
        (
          window as unknown as {
            __postedMessages: Array<{
              method?: string;
              params?: { text: string; modified: boolean; chunks: Array<Record<string, unknown>> };
            }>;
          }
        ).__postedMessages.find((m) => m.method === 'mergeEditor/separate')?.params,
    );
    expect(sent?.modified).toBe(true);
    // All took the six changes: the conflict alone is left, with its three sides.
    expect(sent?.chunks).toHaveLength(1);
    expect(sent?.chunks[0]?.['conflict']).toBe(true);
    expect(sent?.chunks[0]?.['taken']).toBeUndefined();
    for (const side of ['left', 'base', 'right']) expect(Array.isArray(sent?.chunks[0]?.[side])).toBe(true);
    // The mock host says no (`reopened: false`): the page carries on, and its Result is what was sent.
    await expect(reopen).toBeEnabled();
    expect(sent?.text).toBe(await resultText(page));
  });
});
