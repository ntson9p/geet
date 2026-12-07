/**
 * The README's animated clips and the demo video's scenes
 * (docs/screenshots.md, `npm run clips`). Each clip lays the window out, then
 * records one or more segments with recorder.mjs: the pointer's moves and
 * clicks, the caption, the keys pressed, the part of the window in view.
 * compose.mjs turns the recording into `docs/images/<clip>.gif` and into the
 * clip's part of the video.
 *
 * Every clip is framed at FRAME (CSS pixels): the GIF is FRAME at GIF_SCALE,
 * the video shows it larger. A shot may be bigger than FRAME (a wide view,
 * scaled down) but always has its shape.
 *
 * The clips run in CLIPS' order in one VS Code, after `prepare` (scenes.mjs),
 * and some change the demo for good (a merge, a commit, a shelf, a rebase):
 * each is placed so that what it changes is no longer needed by the ones after
 * it. The rebase goes last: its autostash takes every change out of the
 * worktree and back, which the changelists need not survive. The videos play
 * them in orders of their own (compose.mjs' VIDEOS).
 */
import { CONFLICT } from './demoHistory.mjs';
import { commitWindow, layout, LOG_COMMIT, logBranchesPane, logTab, REBASE_PLAN, typeMessage } from './scenes.mjs';

/** @typedef {ReturnType<typeof import('./driver.mjs').createDriver>} Driver */
/** @typedef {import('./recorder.mjs').Recorder} Recorder */
/** @typedef {import('./recorder.mjs').Rect} Rect */
/** @typedef {import('@playwright/test').Locator} Locator */

/** A clip's frame in CSS pixels: what the GIF shows, and its shape. */
export const FRAME = { width: 1000, height: 700 };

/** The frame at the window's top left corner. */
const TOP_LEFT = { x: 0, y: 0, ...FRAME };

/**
 * A shot of FRAME's shape around `r`: as wide as `r`, or as tall, whichever
 * needs the bigger one, centred on it.
 *
 * @param {Rect} r
 * @returns {Rect}
 */
export function shotAround(r) {
  const aspect = FRAME.width / FRAME.height;
  const width = Math.max(r.width, r.height * aspect);
  const height = width / aspect;
  return { x: r.x + (r.width - width) / 2, y: r.y + (r.height - height) / 2, width, height };
}

/**
 * A window of FRAME's shape, `width` CSS pixels wide: one whose whole is a shot.
 *
 * @param {number} width
 */
function windowOf(width) {
  return { width, height: Math.round((width * FRAME.height) / FRAME.width) };
}

/** @param {string} s */
const exactly = (s) => new RegExp(`^${s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}$`, 'u');

/** An item of VS Code's context menu (drawn in the page), by its label. */
const menuItem = (/** @type {Driver} */ d, /** @type {string} */ label) =>
  d.page.locator('.context-view .monaco-menu .action-item:visible .action-label', { hasText: exactly(label) }).first();

/** A row of the quick pick that is open, by its text. */
const quickRow = (/** @type {Driver} */ d, /** @type {string | RegExp} */ text) =>
  d.page.locator('.quick-input-widget .quick-input-list .monaco-list-row', { hasText: text }).first();

/**
 * Waits until `test` holds, or fails saying `what` did not happen.
 *
 * @param {Driver} d
 * @param {string} what
 * @param {() => Promise<boolean>} test
 */
async function until(d, what, test, ms = 15000) {
  const ok = await d.waitFor(async () => ((await test()) ? true : undefined), ms);
  if (!ok) throw new Error(what);
}

/**
 * Waits until nothing in the status bar spins (TypeScript starting, a fetch):
 * a spinner in view repaints the window all the time, and the screencast then
 * sends frames so fast that the window is slow to take clicks.
 *
 * @param {Driver} d
 */
async function settle(d) {
  const spinning = d.page.locator('.part.statusbar .codicon-modifier-spin, .part.statusbar .codicon-loading');
  let quiet = 0;
  const ok = await d.waitFor(async () => {
    quiet = (await spinning.count()) === 0 ? quiet + 1 : 0;
    return quiet >= 6 ? true : undefined;
  }, 60000);
  if (!ok) d.log('the status bar still shows something running; recording anyway');
  // Parked in steps, so whatever the mouse was over sees it leave (a commit's
  // tooltip would stay up if the mouse jumped out of its page).
  const bar = await d.partBox('.part.statusbar');
  await d.page.mouse.move(bar.x + bar.width - 2, bar.y + bar.height / 2, { steps: 15 });
  await d.sleep(400);
}

/**
 * Scrolls `pane` with the wheel, the pointer over it, until `target` is well inside it.
 *
 * @param {Recorder} rec
 * @param {Locator} pane
 * @param {Locator} target
 */
async function scrollIntoPane(rec, pane, target) {
  const box = await pane.boundingBox();
  if (!box) throw new Error('no pane to scroll');
  await rec.pointTo({ x: box.x + box.width * 0.62, y: box.y + box.height * 0.6 });
  // Until it sits a little above the pane's middle, its context in view around it.
  for (let i = 0; i < 12; i++) {
    const t = await target.boundingBox();
    if (!t) throw new Error('nothing to scroll to');
    const below = t.y + t.height / 2 - (box.y + box.height * 0.55);
    if (below <= 12) return;
    await rec.wheel(Math.min(90, below));
  }
}

/**
 * The Commit window on its own: no preview, the Unversioned Files folded, the
 * changelists from the top, no editors open. By default as wide as the frame,
 * the (empty) editors off to its right: VS Code keeps them at least 300 pixels wide.
 *
 * @param {Driver} d
 * @param {{ width: number, height: number, sidebar: number }} [l] the window and the side bar
 */
async function commitWindowAlone(d, l = { width: FRAME.width + 300, height: FRAME.height, sidebar: FRAME.width - 48 }) {
  await layout(d, { ...l, panel: false });
  await d.command('View: Close All Editors');
  await d.command('Geet: Focus on Commit View');
  await d.setViewExpanded('Repositories', false);
  await d.setViewExpanded('Branches', false);
  const cw = commitWindow(d, await d.frame('[data-testid="commit-tree"]'));
  const f = cw.frame;
  const commitTab = f.getByRole('tab', { name: 'Commit' });
  if ((await commitTab.getAttribute('aria-selected')) !== 'true') await d.clickRaw(commitTab);
  if ((await f.locator('[data-testid="commit-preview"]').count()) > 0) await d.clickRaw(f.locator('button[aria-label="Preview Diff"]'));
  const unversioned = cw.list('Unversioned Files');
  if ((await unversioned.count()) > 0 && (await unversioned.getAttribute('aria-expanded')) === 'true') {
    await d.clickRaw(unversioned.locator('.gt-twistie'));
  }
  return cw;
}

/**
 * @typedef {{ name: string, title: string, file: string, alt: string,
 *   run: (d: Driver, rec: Recorder) => Promise<void>, cleanUp?: (d: Driver) => Promise<void> }} Clip
 */

/** @type {Clip[]} */
export const CLIPS = [
  {
    name: 'log',
    title: 'the Log: a commit in detail, then filtered as you type and by author',
    file: 'log.gif',
    alt:
      'Geet’s Log in VS Code: the branches, the commit graph, a commit’s changed files and details; then the ' +
      'commits filtered as you type, and by author',
    async run(d, rec) {
      // A little wider than the frame, so the Log's toolbar stays on one row.
      const view = windowOf(1170);
      await layout(d, { ...view, sidebar: false, panel: 'max' });
      await d.command('Geet: Focus on Log View');
      const log = logTab(await d.frame('[data-testid="log-tab-log"] [data-gt-row]'));
      await logBranchesPane(d, log, true);
      const first = log.row(LOG_COMMIT);
      await until(d, 'the Log does not show the commit', async () => (await first.count()) > 0, 20000);
      await settle(d);
      const whole = { x: 0, y: 0, ...view };
      // Closer for the filters: the toolbar, the branches and the commits, larger
      // (and the User filter's list, which opens under its chip).
      const filters = shotAround({ x: 0, y: 0, width: Math.round(view.width * 0.8), height: 1 });
      filters.y = 0;

      // The pointer starts over the empty details: over a commit, its tooltip would show.
      await rec.begin('log', whole, { x: view.width - 170, y: view.height - 150 });
      rec.caption('The Log: branches, graph, files and details');
      await rec.hold(700);
      await rec.click(first.locator('.gt-log-subject'));
      await log.details.waitFor({ timeout: 10000 });
      await rec.hold(1900);

      rec.caption('Filter as you type…');
      rec.shot(filters);
      const noahs = log.row('Reject negative quantities in the cart');
      await rec.click(log.tab.locator('input.gt-log-search'));
      await rec.type('cart', { delay: 150 });
      await until(d, 'the text filter did not apply', async () => (await first.count()) === 0 && (await noahs.count()) > 0);
      await rec.hold(1300);

      rec.caption('…by author, date, branch or path');
      await rec.click(log.tab.locator('[data-testid="filter-user"]'), { settle: 500 });
      const noah = log.frame.locator('[data-testid="filter-user-panel"] label.gt-filter-checkrow', { hasText: 'Noah Becker' }).first();
      await noah.waitFor({ timeout: 10000 });
      await rec.click(noah, { settle: 500 });
      await rec.press('Escape');
      const avas = log.row('Add the shopping cart with totals');
      await until(d, 'the user filter did not apply', async () => (await avas.count()) === 0);
      await rec.hold(1000);
      rec.shot(whole);
      await rec.click(noahs.locator('.gt-log-subject'));
      await rec.hold(2300);
      await rec.end();
    },
    async cleanUp(d) {
      const log = logTab(await d.frame('[data-testid="log-tab-log"] [data-gt-row]'));
      const clearUser = log.tab.locator('button[aria-label="Clear User"]');
      if ((await clearUser.count()) > 0) await d.clickRaw(clearUser);
      const search = log.tab.locator('input.gt-log-search');
      await search.fill('');
      await search.press('Enter');
      await until(d, 'the Log is still filtered', async () => (await log.row(LOG_COMMIT).count()) > 0);
      await d.parkMouse();
    },
  },
  {
    name: 'branches',
    title: 'the branches popup: every repository, a search across them, a branch’s actions',
    file: 'branches.gif',
    alt:
      'Geet’s branches popup in VS Code, opened from the status bar: every repository and its branches, one search ' +
      'across them all, and the actions of one branch',
    async run(d, rec) {
      await layout(d, { ...FRAME, sidebar: false, panel: false });
      await d.command('View: Close All Editors');
      // A file of web's open, so the status bar shows web's branch.
      await d.quickOpen('web/src/cart/totals.ts');
      await d.page.locator('.monaco-editor .view-lines').first().waitFor({ timeout: 15000 });
      await d.blur();
      const branch = d.page.locator('.part.statusbar .statusbar-item', { hasText: 'feature/meal-planner' }).first();
      await branch.waitFor({ timeout: 15000 });
      // TypeScript starts on the file: its spinner would be in the status bar.
      await settle(d);

      await rec.begin('branches', TOP_LEFT, { x: 620, y: 420 });
      rec.caption('Every repository’s branches, one click away');
      await rec.hold(500);
      await rec.click(branch, { settle: 300 });
      const popup = d.page.locator('.quick-input-widget');
      await popup.waitFor({ state: 'visible', timeout: 10000 });
      await d.sleep(300);
      // Closer: the popup, larger.
      const box = await popup.boundingBox();
      if (!box) throw new Error('no popup');
      const close = shotAround({ x: box.x - 50, y: 0, width: box.width + 100, height: box.y + box.height + 30 });
      close.x = Math.max(0, Math.min(FRAME.width - close.width, close.x));
      close.y = Math.max(0, Math.min(FRAME.height - close.height, close.y));
      rec.shot(close);
      await rec.hold(1600);

      rec.caption('Search them all at once');
      await rec.type('feature', { delay: 140 });
      await rec.hold(1400);

      rec.caption('Each branch has its own actions');
      const offline = quickRow(d, 'feature/offline-lists');
      await rec.pointTo(offline);
      await rec.hold(150);
      // The menu takes a moment to make: the clip skips it, from just after the click.
      const shown = rec.cutFrom(0.6);
      await rec.click(offline, { settle: 0, ms: 120 });
      await until(d, 'the branch’s actions did not show', async () => (await quickRow(d, 'Back to Branches').count()) > 0, 15000);
      await d.sleep(400);
      await rec.syncMouse();
      await shown();
      await rec.hold(800);
      const rows = d.page.locator('.quick-input-widget .quick-input-list .monaco-list-row');
      for (const i of [2, 5]) {
        if ((await rows.count()) <= i) break;
        await rec.pointTo(rows.nth(i), { dx: 140 });
        await rec.hold(500);
      }
      await rec.hold(1000);
      await rec.end();
    },
    async cleanUp(d) {
      await d.keys('Escape', 'Escape');
      await d.command('View: Close All Editors');
    },
  },
  {
    name: 'merge',
    title: 'the connected merge editor resolving a real conflict',
    file: 'merge.gif',
    alt:
      'Geet’s merge editor in VS Code on a conflict: yours, the result and theirs side by side and connected; the ' +
      'simple changes taken in one click, a side picked for each conflict, then Apply',
    async run(d, rec) {
      // Wide, for three panes of code: the whole is the first shot, then a closer
      // one. (At 2× it must fit in the real window: see record.mjs' WINDOW_PIXELS.)
      const view = windowOf(1400);
      const whole = { x: 0, y: 0, ...view };
      const alone = { ...view, sidebar: /** @type {const} */ (false), panel: /** @type {const} */ (false) };
      await layout(d, alone);
      await d.command('View: Close All Editors');
      try {
        d.git(CONFLICT.repo, ['merge', '--no-edit', CONFLICT.branch]);
      } catch {
        // It stops on the conflict, as it should.
      }
      // Geet notices the conflict and opens "Files Merged with Conflicts" by itself,
      // and shows the side bar's Commit window. The clip starts in the merge editor
      // its Merge… opens: the list is small in a window this wide.
      const dialog = await d.frame('[data-testid="conflicts-list"]');
      const mergeButton = dialog.getByRole('button', { name: 'Merge…' });
      await mergeButton.waitFor({ timeout: 15000 });
      await d.sleep(800);
      await d.clickRaw(mergeButton);
      const merge = await d.frame('[data-testid="merge-editor"] .monaco-editor', 20000);
      await merge.locator('[data-testid="merge-status"]').filter({ hasText: /\S/u }).waitFor({ timeout: 20000 });
      // The editors get the window back; the colours take a moment.
      await layout(d, alone);
      await d.sleep(1500);
      await settle(d);

      await rec.begin('merge', whole, { x: view.width * 0.62, y: view.height * 0.62 });
      rec.caption('A merge conflict: yours, the result and theirs, side by side');
      await rec.hold(2800);

      // Closer: the toolbar, the result, the buttons on both sides of it, and the
      // count of what is left (at the right).
      const boxOf = async (/** @type {string} */ selector) => {
        const b = await merge.locator(selector).first().boundingBox();
        if (!b) throw new Error(`no ${selector}`);
        return b;
      };
      const applyAll = 'button[aria-label="Apply Non-Conflicting Changes: All"]';
      const all = await boxOf(applyAll);
      const left = await boxOf('button.gm-op[aria-label="Accept change 1 from the left"]');
      const right = await boxOf('button.gm-op[aria-label="Accept change 1 from the right"]');
      const status = await boxOf('[data-testid="merge-status"]');
      const from = Math.min(all.x, left.x) - 40;
      const to = Math.min(view.width, Math.max(right.x + right.width + 60, status.x + status.width + 16));
      const close = shotAround({ x: from, y: 0, width: Math.max(FRAME.width, to - from), height: 1 });
      close.x = Math.max(0, Math.min(view.width - close.width, close.x));
      close.y = 0;
      rec.shot(close);
      rec.caption('Take every simple change in one click');
      await rec.hold(500);
      await rec.click(merge.locator(applyAll), { settle: 900 });
      await rec.hold(500);

      rec.caption('Then pick a side for each conflict');
      for (const label of [
        'Accept change 1 from the left',
        'Ignore change 1 from the right',
        'Accept change 2 from the right',
        'Ignore change 2 from the left',
      ]) {
        // A button goes once it has done its part. The gutter draws its buttons
        // anew on every change, so a click as it does so can be lost: once more then.
        const button = merge.locator(`button.gm-op[aria-label="${label}"]`);
        for (let attempt = 1; ; attempt++) {
          await rec.click(button, { settle: 0 });
          // The result and the gutters are drawn again, slowly under the
          // screencast: the clip leaves out the wait past a moment.
          const redrawn = rec.cutFrom(0.5);
          const gone = await d.waitFor(async () => ((await button.count()) === 0 ? true : undefined), 4000);
          await d.sleep(250);
          await redrawn();
          if (gone) break;
          if (attempt === 2) throw new Error(`"${label}" did not take`);
          rec.log(`"${label}" did not take; clicking it again`);
        }
        await rec.hold(400);
      }
      await until(d, 'the conflicts are not all resolved', async () => (await merge.locator('.gm-status.gm-done').count()) > 0, 8000);
      await rec.hold(1000);

      rec.caption('All resolved: Apply saves the file');
      rec.shot(whole);
      await rec.hold(600);
      // The clip ends on the click: the editor then closes, on an empty window.
      await rec.click(merge.locator('[data-testid="merge-apply"]'), { end: true, settle: 0 });
      await until(d, 'the merge editor did not close', async () => (await merge.locator('[data-testid="merge-apply"]').count().catch(() => 0)) === 0, 15000);
    },
    async cleanUp(d) {
      try {
        d.git(CONFLICT.repo, ['merge', '--abort']);
      } catch {
        // No merge left to abort.
      }
      await d.command('View: Close All Editors').catch(() => undefined);
    },
  },
  {
    name: 'hero',
    title: 'changelists, a partial commit to two repositories, and the result in the Log',
    file: 'hero.gif',
    alt:
      'Geet in VS Code: the Commit window sorts changes into changelists, the diff preview leaves a console.log ' +
      'out of the commit, one click commits to two repositories, and the new commits show at the top of the Log',
    async run(d, rec) {
      // ---- The Commit window, as wide as the frame (the editors are off to its right).
      const cw = await commitWindowAlone(d);
      const f = cw.frame;
      const previewButton = f.locator('button[aria-label="Preview Diff"]');
      await typeMessage(d, cw);
      await cw.reveal(cw.list('Changes'));
      // The selection on the changelist this commit is about.
      await d.clickRaw(cw.list('Meal planner').locator('.gt-tree-name'));
      await settle(d);

      await rec.begin('commit', TOP_LEFT, { x: 700, y: 330 });
      rec.caption('Changelists: your changes, sorted by task');
      await rec.hold(500);
      await rec.pointTo(cw.list('Meal planner').locator('.gt-tree-name'));
      await rec.hold(350);
      await rec.pointTo(cw.list('Cart coupons').locator('.gt-tree-name'));
      await rec.hold(350);
      await rec.pointTo(cw.list('Local proxy, do not commit').locator('.gt-tree-name'));
      await rec.hold(700);

      rec.caption('Commit only the lines you choose');
      const week = cw.file('web', 'src/planner/WeekView.tsx');
      await rec.click(week.locator('.gt-tree-name'));
      await rec.click(previewButton, { settle: 900 });
      const include = f.locator('[data-testid="diff-include-1"]');
      await include.waitFor({ timeout: 15000 });
      await rec.hold(500);
      // The console.log is the file's second change, below the preview's fold: scroll to it.
      await scrollIntoPane(rec, f.locator('[data-testid="commit-preview"]'), include);
      await rec.click(include, { settle: 400 });
      const state = () => include.locator('.gt-tricheck').getAttribute('data-state');
      await until(d, 'could not leave the console.log out', async () => (await state()) === 'unchecked', 8000);
      await rec.hold(900);

      rec.caption('One commit, two repositories');
      await rec.click(f.locator('[data-testid="commit-button"]'), { settle: 0 });
      // git takes a while for the two commits (web's is a partial one): the clip skips the wait.
      const resume = rec.cutFrom(0.5);
      // Both repositories' commits, and the list after them.
      const gone = async (/** @type {string} */ repo, /** @type {string} */ rel) => (await cw.file(repo, rel).count()) === 0;
      await until(
        d,
        'the commit did not go through',
        async () => (await gone('api', 'src/routes/plans.ts')) && (await gone('web', 'src/planner/usePlanner.ts')),
        90000,
      );
      await settle(d);
      await rec.syncMouse();
      await resume();
      await rec.hold(1500);
      await rec.end();

      // ---- The Log (web's): the new commit on top. A little wider than the
      // frame, so the Log's toolbar stays on one row.
      const view = windowOf(1170);
      await layout(d, { ...view, sidebar: false, panel: 'max' });
      const log = logTab(await d.frame('[data-testid="log-tab-log"] [data-gt-row]'));
      await logBranchesPane(d, log, false);
      const top = log.row('Plan a week of meals');
      await until(d, 'the Log does not show the new commit', async () => (await top.count()) > 0, 20000);
      await settle(d);

      // The pointer starts over the empty Changed Files pane: over a commit, its tooltip would show.
      await rec.begin('log', { x: 0, y: 0, ...view }, { x: 980, y: 300 });
      rec.caption('…and there it is, in the Log');
      await rec.hold(800);
      await rec.click(top.locator('.gt-log-subject'));
      await log.details.waitFor({ timeout: 10000 });
      await rec.hold(2200);
      await rec.end();
    },
    async cleanUp(d) {
      const cw = commitWindow(d, await d.frame('[data-testid="commit-tree"]'));
      if ((await cw.frame.locator('[data-testid="commit-preview"]').count()) > 0) {
        await d.clickRaw(cw.frame.locator('button[aria-label="Preview Diff"]'));
      }
    },
  },
  {
    name: 'shelve',
    title: 'a changelist shelved, waiting on the Shelf, and unshelved',
    file: 'shelve.gif',
    alt:
      'Geet’s Commit window in VS Code: a changelist shelved from its menu, its code gone from the file open beside ' +
      'it and waiting on the Shelf tab, then unshelved back where it was',
    async run(d, rec) {
      // The Commit window, and beside it the file the coupons change: shelved, the
      // coupon code leaves the file; unshelved, it is back.
      const cw = await commitWindowAlone(d, { ...FRAME, sidebar: 470 });
      const f = cw.frame;
      await cw.reveal(cw.list('Changes'));
      const totals = cw.file('web', 'src/cart/totals.ts');
      await totals.waitFor({ timeout: 15000 });
      // Its changes are all in web, so the list's own row offers Shelve Changes… (POST-P14ef).
      const coupons = cw.list('Cart coupons');
      await d.quickOpen('web/src/cart/totals.ts');
      const code = d.page.locator('.part.editor .monaco-editor .view-lines').first();
      await code.waitFor({ timeout: 15000 });
      await until(d, 'the editor does not show the coupon', async () => /interface\sCoupon/u.test((await code.textContent()) ?? ''));
      await d.blur();
      // TypeScript starts on the file: its spinner would be in the status bar.
      await settle(d);

      // The pointer starts over the tree's empty part: over the code, TypeScript's hover would show.
      await rec.begin('shelve', TOP_LEFT, { x: 360, y: 420 });
      rec.caption('Shelve a changelist to switch tasks');
      await rec.hold(600);
      await rec.click(coupons.locator('.gt-tree-name'), { button: 'right', settle: 500 });
      await rec.click(menuItem(d, 'Shelve Changes…'), { settle: 500 });
      // Its name: the changelist's.
      await d.page.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
      await rec.hold(800);
      await rec.press('Enter', 'Enter');
      const remove = quickRow(d, 'Shelve and remove from worktree');
      const asked = rec.cutFrom(0.3);
      await remove.waitFor({ timeout: 8000 });
      await d.sleep(250);
      await asked();
      await rec.hold(500);
      await rec.click(remove, { settle: 0 });
      // Shelving takes a moment: the clip skips it.
      const shelved = rec.cutFrom(0.4);
      await until(d, 'the coupons were not shelved', async () => (await totals.count()) === 0);
      await until(d, 'the coupon is still in the file', async () => !/interface\sCoupon/u.test((await code.textContent()) ?? ''));
      await d.sleep(400);
      await shelved();
      await rec.hold(900);

      rec.caption('…and they wait on the Shelf');
      await rec.click(f.getByRole('tab', { name: 'Shelf' }), { settle: 500 });
      const entry = f
        .locator('[data-testid="shelf-tab"] [role="treeitem"]', { has: f.locator('.gt-tree-name', { hasText: exactly('Cart coupons') }) })
        .first();
      await entry.waitFor({ timeout: 10000 });
      await rec.click(entry.locator('.gt-tree-name'), { settle: 500 });
      await rec.hold(900);

      rec.caption('Unshelve, and you’re back where you were');
      await rec.click(f.locator('button[aria-label="Unshelve…"]'), { settle: 0 });
      const back = quickRow(d, 'Unshelve and remove from shelf');
      const offered = rec.cutFrom(0.5);
      await back.waitFor({ timeout: 8000 });
      await d.sleep(250);
      await offered();
      await rec.hold(500);
      await rec.click(back, { settle: 0 });
      const unshelved = rec.cutFrom(0.4);
      await until(d, 'the Shelf is not empty', async () => (await f.locator('[data-testid="shelf-empty"]').count()) > 0);
      await until(d, 'the coupon is not back in the file', async () => /interface\sCoupon/u.test((await code.textContent()) ?? ''));
      await d.sleep(400);
      await unshelved();
      await rec.hold(600);
      await rec.click(f.getByRole('tab', { name: 'Commit' }), { settle: 500 });
      await until(d, 'the coupons are not back', async () => (await totals.count()) > 0);
      await rec.hold(1600);
      await rec.end();
    },
    async cleanUp(d) {
      await d.keys('Escape');
      const f = await d.frame('[data-testid="commit-tree"], [data-testid="shelf-tab"]', 5000).catch(() => undefined);
      const commitTab = f?.getByRole('tab', { name: 'Commit' });
      if (commitTab && (await commitTab.getAttribute('aria-selected')) !== 'true') await d.clickRaw(commitTab);
      await d.command('View: Close All Editors');
    },
  },
  {
    name: 'rebase',
    title: 'an interactive rebase from the Log: two fixups, and the new history',
    file: 'rebase.gif',
    alt:
      'An interactive rebase started from Geet’s Log in VS Code: each fix folded into the commit it fixes with one ' +
      'key, then the rebase runs and the Log shows the new history',
    async run(d, rec) {
      // The editor above (where the rebase opens), the Log below.
      const view = windowOf(1170);
      await d.command('View: Close All Editors');
      await layout(d, { ...view, sidebar: false, panel: 360 });
      await d.command('Geet: Focus on Log View');
      const log = logTab(await d.frame('[data-testid="log-tab-log"] [data-gt-row]'));
      await logBranchesPane(d, log, false);
      const from = log.row(REBASE_PLAN[0].subject);
      await until(d, 'the Log does not show the first commit to rebase', async () => (await from.count()) > 0, 20000);
      await settle(d);

      // The pointer starts over the empty editor area.
      await rec.begin('rebase', { x: 0, y: 0, ...view }, { x: view.width * 0.6, y: 170 });
      rec.caption('Tidy up a branch before you push it');
      await rec.hold(700);
      await rec.click(from.locator('.gt-log-subject'), { button: 'right', settle: 500 });
      await rec.click(menuItem(d, 'Interactively Rebase from Here…'), { settle: 0 });
      // The editor takes a moment to open: the clip skips it.
      const opened = rec.cutFrom(0.5);
      const editor = await d.frame('[data-testid="rebase-edit"]');
      const row = (/** @type {number} */ i) => editor.locator(`[data-gt-rebase-row="${i}"]`);
      for (const [i, step] of REBASE_PLAN.entries()) {
        await row(i).waitFor({ timeout: 10000 });
        const subject = (await row(i).locator('.gt-rb-subject').textContent())?.trim();
        if (subject !== step.subject) throw new Error(`rebase row ${i} is "${subject}", not "${step.subject}"`);
      }
      await d.sleep(300);
      await opened();
      await rec.hold(1200);

      rec.caption('Fold each fix into the commit it fixes');
      // Closer, for the commits' subjects (the authors and dates at the far right are left out).
      const rows = shotAround({ x: 0, y: 0, width: 820, height: 1 });
      rows.y = 0;
      rec.shot(rows);
      for (const [i, step] of REBASE_PLAN.entries()) {
        if (step.action === 'pick') continue;
        await rec.click(row(i).locator('.gt-rb-subject'), { settle: 250 });
        await rec.press(step.action[0], step.action[0].toUpperCase());
        const action = await row(i).locator('select').inputValue();
        if (action !== step.action) throw new Error(`rebase row ${i} is ${action}, not ${step.action}`);
        await rec.hold(300);
      }
      await rec.hold(900);

      rec.caption('Start, and the Log shows the new history');
      rec.shot({ x: 0, y: 0, ...view });
      await rec.hold(300);
      await rec.click(editor.locator('[data-testid="start"]'), { settle: 0 });
      const done = rec.cutFrom(0.6);
      // The page is drawn anew for the rebase's progress: look for it again.
      const progress = await d.frame('[data-testid="rebase-outcome"]', 60000);
      const outcome = progress.locator('[data-testid="rebase-outcome"]');
      await until(d, 'the rebase did not complete', async () => /Rebase completed/u.test((await outcome.textContent()) ?? ''), 60000);
      await until(d, 'the Log still shows the fixups', async () => (await log.row(REBASE_PLAN[1].subject).count()) === 0);
      await settle(d);
      await rec.syncMouse();
      await done();
      await rec.hold(2400);
      await rec.end();
    },
    async cleanUp(d) {
      const editor = await d.frame('[data-testid="rebase-edit"], [data-testid="rebase-progress"]', 5000).catch(() => undefined);
      if (editor) {
        const cancel = editor.locator('[data-testid="cancel"]');
        const close = editor.getByRole('button', { name: 'Close' });
        if ((await cancel.count()) > 0) await d.clickRaw(cancel);
        else if ((await close.count()) > 0) await d.clickRaw(close);
      }
    },
  },
];
