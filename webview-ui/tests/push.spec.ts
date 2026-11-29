import { expect, test, type Page } from '@playwright/test';
import { mockPushDialogHostScript } from './mockPushDialogHost';

/**
 * The Push dialog, as IntelliJ's `VcsPushDialog` (P13-T1; rebuilt in
 * POST-P14ao): the `source → remote : branch` tree with the outgoing commits,
 * the merged changes of what is selected, the selected commit's details, the
 * target editor, Force Push's own warning, Define Remote — and the two things
 * the host cannot see: what the "will run" line says, and what
 * `dialog/accept` carries.
 */

interface PostedMsg {
  kind: string;
  method?: string;
  params?: Record<string, unknown>;
}

type Scenario =
  | 'single'
  | 'multi'
  | 'noRemote'
  | 'protected'
  | 'hooks'
  | 'many'
  | 'needed'
  | 'rewritten'
  | 'project';

async function openPush(page: Page, scenario: Scenario = 'single'): Promise<void> {
  await page.addInitScript((s) => {
    (window as unknown as { __gtPushScenario: string }).__gtPushScenario = s;
  }, scenario);
  await page.addInitScript(mockPushDialogHostScript);
  await page.goto('/dialogs.html');
  await expect(page.getByRole('dialog', { name: /Push Commits/ })).toBeVisible();
}

async function posted(page: Page): Promise<PostedMsg[]> {
  return (await page.evaluate(
    () => (window as unknown as { __postedMessages: unknown }).__postedMessages,
  )) as PostedMsg[];
}

function acceptOf(msgs: PostedMsg[]): Record<string, unknown> | undefined {
  return msgs.find((m) => m.method === 'dialog/accept')?.params;
}

const pushButton = (page: Page) => page.getByRole('button', { name: 'Push', exact: true });
const commitRows = (page: Page) => page.getByTestId('push-commit-row');
const repoRow = (page: Page, label = 'demo-git') => page.getByTestId(`push-repo-row-${label}`);

test.describe('push dialog — IntelliJ layout', () => {
  test('one repository: `source → remote : branch` with its commits, their changes, the footer', async ({ page }) => {
    await openPush(page);
    await expect(page.getByRole('dialog', { name: 'Push Commits to demo-git' })).toBeVisible();

    // The tree: the row, then only each commit's subject.
    await expect(repoRow(page)).toContainText('feature/x → origin : feature/x');
    await expect(commitRows(page)).toHaveText(['fix the lexer', 'add the parser']);
    // A single repository has no checkbox, and no Edit all targets.
    await expect(page.getByTestId('push-repo-demo-git')).toHaveCount(0);
    await expect(page.getByTestId('push-edit-all')).toHaveCount(0);

    // The repository row is selected first: the changes of all its commits.
    await expect(repoRow(page)).toHaveAttribute('aria-selected', 'true');
    const files = page.getByTestId('push-files');
    await expect(files.getByRole('treeitem', { name: /Strings\.java/ })).toBeVisible();
    await expect(files.getByRole('treeitem', { name: /Controller\.java/ })).toBeVisible();
    await expect(files.getByRole('treeitem', { name: /demo-git/ })).toContainText('3 files');
    // Details belong to one selected commit, not to a repository row.
    await expect(page.getByRole('button', { name: 'Show Details' })).toBeDisabled();
    await expect(page.getByTestId('push-details')).toHaveCount(0);

    // Footer: Push tags off, its mode greyed; no Run Git hooks without a pre-push hook.
    await expect(page.getByTestId('push-tags-on')).not.toBeChecked();
    await expect(page.getByTestId('push-tags-mode')).toBeDisabled();
    await expect(page.getByTestId('push-run-hooks')).toHaveCount(0);
    await expect(pushButton(page)).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
  });

  test('a commit row carries IntelliJ’s tooltip: hash, date, author, message', async ({ page }) => {
    await openPush(page);
    const title = await commitRows(page).first().getAttribute('title');
    expect(title).toMatch(/^bbbbbbbb {2}.+ {2}by Ada\n\nfix the lexer\n\nWhy it was done\.\n\nSelect to show commit details$/);
  });

  test('one selected commit shows its own changes and its details', async ({ page }) => {
    await openPush(page);
    await commitRows(page).nth(1).click();
    await expect
      .poll(async () => {
        const asked = (await posted(page)).filter((m) => m.method === 'pushDialog/changes');
        return asked.at(-1)?.params?.['shas'];
      })
      .toEqual(['a'.repeat(40)]);
    const files = page.getByTestId('push-files');
    await expect(files.getByRole('treeitem', { name: /Strings\.java/ })).toBeVisible();
    await expect(files.getByRole('treeitem', { name: /Controller\.java/ })).toHaveCount(0);
    await expect(page.getByTestId('push-details')).toContainText('add the parser');
    await expect(page.getByTestId('push-details')).toContainText('ada@example.com');

    // Show Details off hides the panel, and is remembered by the host.
    await page.getByRole('button', { name: 'Show Details' }).click();
    await expect(page.getByTestId('push-details')).toHaveCount(0);
    await expect
      .poll(async () => (await posted(page)).some((m) => m.method === 'pushDialog/saveUi' && m.params?.['showDetails'] === false))
      .toBe(true);
  });

  test('several selected commits merge their changes, oldest first, without details', async ({ page }) => {
    await openPush(page);
    await commitRows(page).first().click();
    await commitRows(page).nth(1).click({ modifiers: ['Control'] });
    await expect(commitRows(page).first()).toHaveAttribute('aria-selected', 'true');
    await expect(commitRows(page).nth(1)).toHaveAttribute('aria-selected', 'true');
    // Both are the repository's whole set, asked for (oldest first) when its
    // row was selected on opening; the dialog keeps the answer, not asking twice.
    const asked = (await posted(page)).filter((m) => m.method === 'pushDialog/changes').map((m) => m.params?.['shas']);
    expect(asked).toContainEqual(['a'.repeat(40), 'b'.repeat(40)]);
    const files = page.getByTestId('push-files');
    await expect(files.getByRole('treeitem', { name: /Strings\.java/ })).toBeVisible();
    await expect(files.getByRole('treeitem', { name: /Controller\.java/ })).toBeVisible();
    await expect(page.getByTestId('push-details')).toHaveCount(0);

    // Nothing selected: IntelliJ's empty text.
    await commitRows(page).first().click({ modifiers: ['Control'] });
    await commitRows(page).nth(1).click({ modifiers: ['Control'] });
    await expect(page.getByTestId('push-changes-empty')).toHaveText('No commits selected');
  });

  test('`...` doubles the twenty commits a row shows', async ({ page }) => {
    await openPush(page, 'many');
    await expect(commitRows(page)).toHaveCount(20);
    await page.getByTestId('push-more-commits').click();
    await expect(commitRows(page)).toHaveCount(40);
    await page.getByTestId('push-more-commits').click();
    await expect(commitRows(page)).toHaveCount(45);
    await expect(page.getByTestId('push-more-commits')).toHaveCount(0);
  });
});

test.describe('push dialog — what runs', () => {
  test('the will-run line is the real argv and tracks every option', async ({ page }) => {
    await openPush(page, 'hooks');
    const cmd = page.getByTestId('push-command');
    await expect(cmd).toContainText('git push origin refs/heads/feature/x:refs/heads/feature/x');
    await page.getByTestId('push-tags-on').check();
    await expect(cmd).toContainText('git push --tags origin');
    await page.getByTestId('push-tags-mode').selectOption('follow');
    await expect(cmd).toContainText('git push --follow-tags origin');
    // Run Git hooks is there with a pre-push hook, ticked to start with.
    await expect(page.getByTestId('push-run-hooks')).toBeChecked();
    await page.getByTestId('push-run-hooks').uncheck();
    await expect(cmd).toContainText('git push --no-verify --follow-tags origin');
  });

  test('Push posts each repository’s source, target and the footer options', async ({ page }) => {
    await openPush(page);
    await page.getByTestId('push-tags-on').check();
    await pushButton(page).click();
    await expect.poll(async () => acceptOf(await posted(page))).toBeTruthy();
    expect(acceptOf(await posted(page))).toEqual({
      repos: [
        {
          root: 'D:/repos/demo-git',
          source: { kind: 'branch', presentation: 'feature/x', revision: 'refs/heads/feature/x', branch: 'feature/x' },
          target: { remote: 'origin', branch: 'feature/x' },
          setUpstream: false,
        },
      ],
      tags: 'all',
      runHooks: true,
      force: false,
      dontShowAgain: false,
    });
  });

  test('Force Push warns, naming the target; Cancel keeps the dialog', async ({ page }) => {
    await openPush(page);
    await page.getByRole('button', { name: 'Push options' }).click();
    await page.getByRole('menuitem', { name: 'Force Push' }).click();
    const confirm = page.getByTestId('push-force-confirm');
    await expect(confirm).toContainText(
      "You're going to force push to 'feature/x'. It may overwrite commits at the remote. Are you sure you want to proceed?",
    );
    await page.getByTestId('push-force-confirm-cancel').click();
    await expect(confirm).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'Push Commits to demo-git' })).toBeVisible();
    expect(acceptOf(await posted(page))).toBeUndefined();
    expect((await posted(page)).some((m) => m.method === 'dialog/cancel')).toBe(false);
  });

  test('Force Push with Don’t warn about this target posts both', async ({ page }) => {
    await openPush(page);
    await page.getByRole('button', { name: 'Push options' }).click();
    await page.getByRole('menuitem', { name: 'Force Push' }).click();
    await page.getByTestId('push-force-dont-warn').check();
    await page.getByTestId('push-force-confirm-accept').click();
    await expect.poll(async () => acceptOf(await posted(page))).toBeTruthy();
    const accepted = acceptOf(await posted(page))!;
    expect(accepted['force']).toBe(true);
    expect(accepted['dontWarnForce']).toEqual({ remote: 'origin', branch: 'feature/x' });
  });

  test('Force Push is not offered for a protected branch, and says why', async ({ page }) => {
    await openPush(page, 'protected');
    await page.getByRole('button', { name: 'Push options' }).click();
    const force = page.getByRole('menuitem', { name: 'Force Push' });
    await expect(force).toHaveAttribute('aria-disabled', 'true');
    await expect(force).toHaveAttribute('title', /Force push to main is prohibited/);
  });

  test('Escape and Cancel both post dialog/cancel', async ({ page }) => {
    await openPush(page);
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await posted(page)).some((m) => m.method === 'dialog/cancel')).toBe(true);
  });
});

test.describe('push dialog — the target', () => {
  test('clicking the branch edits it: suggestions, recent first; Enter retargets to a New branch', async ({ page }) => {
    await openPush(page);
    await page.getByTestId('push-target-demo-git').click();
    const field = page.getByTestId('push-edit-branch');
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('feature/x');
    // Push waits while a target is being edited, as IntelliJ's does.
    await expect(pushButton(page)).toBeDisabled();

    await field.fill('');
    await field.pressSequentially('re');
    const list = page.getByTestId('push-completion');
    // Names that start with `re`, recent first; then the ones that only hold it,
    // as IntelliJ's plain matcher also offers them.
    await expect(list.getByRole('option')).toHaveText([/review\/x.*recently pushed/, /release\/1\.2/, /feature\/x/]);

    // Spaces become `_` as they are typed.
    await field.fill('');
    await field.pressSequentially('my topic');
    await expect(field).toHaveValue('my_topic');
    // No name holds `my_topic`: no suggestions stand between it and Enter
    // (and Escape here would drop the edit, as with none it does).
    await expect(list).toHaveCount(0);
    await page.keyboard.press('Enter');

    await expect(page.getByTestId('push-target-editor')).toHaveCount(0);
    await expect
      .poll(async () => (await posted(page)).find((m) => m.method === 'pushDialog/retarget')?.params)
      .toEqual({ root: 'D:/repos/demo-git', remote: 'origin', branch: 'my_topic' });
    await expect(page.getByTestId('push-badge-demo-git')).toHaveText('New');
    await expect(commitRows(page)).toHaveCount(3);
    await expect(page.getByTestId('push-command')).toContainText('refs/heads/feature/x:refs/heads/my_topic');

    await pushButton(page).click();
    await expect.poll(async () => acceptOf(await posted(page))).toBeTruthy();
    const repos = acceptOf(await posted(page))!['repos'] as Array<{ target: unknown }>;
    expect(repos[0]?.target).toEqual({ remote: 'origin', branch: 'my_topic' });
  });

  test('Escape cancels the edit, not the dialog', async ({ page }) => {
    await openPush(page);
    await page.getByTestId('push-target-demo-git').click();
    await page.getByTestId('push-edit-branch').fill('other');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('push-target-editor')).toHaveCount(0);
    await expect(page.getByTestId('push-target-demo-git')).toHaveText('feature/x');
    expect((await posted(page)).some((m) => m.method === 'dialog/cancel')).toBe(false);
    expect((await posted(page)).some((m) => m.method === 'pushDialog/retarget')).toBe(false);
  });

  test('a name git would refuse is not applied', async ({ page }) => {
    await openPush(page);
    await page.getByTestId('push-target-demo-git').click();
    await page.getByTestId('push-edit-branch').fill('topic.lock');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('push-edit-problem')).toHaveText('Invalid destination branch name: topic.lock');
    await expect(page.getByTestId('push-target-editor')).toBeVisible();
  });

  test('Set upstream appears for another target, labels it, and reaches argv', async ({ page }) => {
    await openPush(page);
    await page.keyboard.press('F2');
    const field = page.getByTestId('push-edit-branch');
    await expect(field).toBeFocused();
    await expect(page.getByTestId('push-set-upstream')).toHaveCount(0);
    await field.fill('release/1.2');
    await page.getByTestId('push-set-upstream').check();
    // The box keeps the focus in the field, and the suggestion under it: Escape
    // closes that (Enter on it would pick it), then Enter applies.
    await expect(page.getByTestId('push-completion')).toBeVisible();
    await field.press('Escape');
    await expect(field).toBeVisible();
    await field.press('Enter');
    await expect(page.getByTestId('push-badge-demo-git')).toHaveText('Upstream');
    await expect(page.getByTestId('push-command')).toContainText('git push --set-upstream origin');
    await pushButton(page).click();
    await expect.poll(async () => acceptOf(await posted(page))).toBeTruthy();
    const repos = acceptOf(await posted(page))!['repos'] as Array<{ setUpstream: boolean }>;
    expect(repos[0]?.setUpstream).toBe(true);
  });

  test('clicking the remote lists the remotes and Define remote; picking one retargets', async ({ page }) => {
    await openPush(page);
    await page.getByTestId('push-remote-demo-git').click();
    const menu = page.getByRole('menu', { name: 'Remotes' });
    await expect(menu.getByRole('menuitemcheckbox')).toHaveText(['origin', 'upstream']);
    await expect(menu.getByRole('menuitem', { name: 'Define remote' })).toBeVisible();
    await menu.getByRole('menuitemcheckbox', { name: 'upstream' }).click();
    await expect
      .poll(async () => (await posted(page)).find((m) => m.method === 'pushDialog/retarget')?.params)
      .toEqual({ root: 'D:/repos/demo-git', remote: 'upstream', branch: 'feature/x' });
    await expect(repoRow(page)).toContainText('upstream : feature/x');
  });

  test('without a remote: Define remote, a URL that fails, then one that works', async ({ page }) => {
    await openPush(page, 'noRemote');
    await expect(pushButton(page)).toBeDisabled();
    await page.getByTestId('push-define-remote-link').click();
    const form = page.getByTestId('push-define-remote');
    await expect(form).toContainText('Define Remote');
    await expect(page.getByTestId('push-remote-name')).toHaveValue('origin');
    await expect(page.getByTestId('push-remote-fetch')).toBeChecked();

    await page.getByTestId('push-remote-url').fill('bad');
    await page.getByTestId('push-define-remote-accept').click();
    await expect(page.getByTestId('push-remote-url-problem')).toHaveText('repository not found');

    await page.getByTestId('push-remote-url').fill('https://example.invalid/demo.git');
    await page.getByTestId('push-define-remote-accept').click();
    await expect(form).toHaveCount(0);
    await expect(repoRow(page)).toContainText('feature/x → origin : feature/x');
    await expect(page.getByTestId('push-badge-demo-git')).toHaveText('New');
    await expect(pushButton(page)).toBeEnabled();
  });
});

test.describe('push dialog — several repositories', () => {
  test('checkboxes, the checked one open, the other faded and closed; Space toggles', async ({ page }) => {
    await openPush(page, 'multi');
    await expect(page.getByRole('dialog', { name: 'Push Commits' })).toBeVisible();
    await expect(page.getByTestId('push-repo-demo-git')).toBeChecked();
    await expect(page.getByTestId('push-repo-lib-utils')).not.toBeChecked();
    await expect(repoRow(page, 'lib-utils')).toHaveClass(/gt-push-dim/);
    await expect(repoRow(page, 'lib-utils')).toHaveAttribute('aria-expanded', 'false');
    await expect(commitRows(page)).toHaveCount(2);

    // Only the checked repository is pushed.
    await expect(page.getByTestId('push-command')).toContainText('refs/heads/feature/x');
    await expect(page.getByTestId('push-command')).not.toContainText('refs/heads/main');

    // On its name: the middle of the row is its `origin` link, which opens the remotes.
    await repoRow(page, 'lib-utils').getByText('lib-utils', { exact: true }).click();
    await page.keyboard.press('Space');
    await expect(page.getByTestId('push-repo-lib-utils')).toBeChecked();
    await expect(page.getByTestId('push-command')).toContainText('refs/heads/main:refs/heads/main');
    await page.keyboard.press('ArrowRight');
    await expect(commitRows(page)).toHaveCount(3);
  });

  test('Edit all targets sends what is typed to every repository', async ({ page }) => {
    await openPush(page, 'multi');
    await page.getByTestId('push-repo-lib-utils').check();
    await page.getByTestId('push-edit-all').click();
    const field = page.getByTestId('push-edit-branch');
    await field.fill('release/2.0');
    // The other row follows as you type.
    await expect(repoRow(page, 'lib-utils')).toContainText('origin : release/2.0');
    await field.press('Enter');
    await expect
      .poll(async () =>
        (await posted(page))
          .filter((m) => m.method === 'pushDialog/retarget')
          .map((m) => m.params?.['root'])
          .sort(),
      )
      .toEqual(['D:/repos/demo-git', 'D:/repos/lib-utils']);
  });
});

/**
 * POST-P14di: the owner's project had thirty-five repositories, every one
 * listed and none ticked. The project's Push now lists those with something
 * to push, all ticked; `Show all repositories` lists the rest.
 */
test.describe('push dialog — only what has something to push', () => {
  const showAll = (page: Page) => page.getByTestId('push-show-all');

  test('lists the repositories with commits or a new branch, ticked, the new one marked New', async ({ page }) => {
    await openPush(page, 'project');
    await expect(repoRow(page, 'demo-git')).toBeVisible();
    await expect(repoRow(page, 'docs-site')).toBeVisible();
    await expect(repoRow(page, 'lib-utils')).toHaveCount(0);
    await expect(page.getByTestId('push-repo-demo-git')).toBeChecked();
    await expect(page.getByTestId('push-repo-docs-site')).toBeChecked();
    // Not yet published: IntelliJ's green `New` after the target.
    await expect(page.getByTestId('push-badge-docs-site')).toHaveText('New');
    await expect(repoRow(page, 'docs-site')).toContainText('draft → origin : draft');
    // Both go: one push each.
    await expect(page.getByTestId('push-command')).toContainText('refs/heads/feature/x:refs/heads/feature/x');
    await expect(page.getByTestId('push-command')).toContainText('--set-upstream origin refs/heads/draft:refs/heads/draft');
  });

  test('Show all repositories, unticked, sits left of Edit all targets and says how many it hides', async ({ page }) => {
    await openPush(page, 'project');
    await expect(showAll(page)).not.toBeChecked();
    const label = page.locator('label', { has: showAll(page) });
    await expect(label).toHaveText('Show all repositories (1 more)');
    await expect(label).toHaveAttribute('title', 'Also list the 1 repository with nothing to push');
    const box = await label.boundingBox();
    const link = await page.getByTestId('push-edit-all').boundingBox();
    expect(box !== null && link !== null && box.x + box.width <= link.x).toBe(true);
  });

  test('ticked, it lists the rest, unticked and faded; unticked again, they go', async ({ page }) => {
    await openPush(page, 'project');
    await showAll(page).check();
    await expect(repoRow(page, 'lib-utils')).toBeVisible();
    await expect(page.getByTestId('push-repo-lib-utils')).not.toBeChecked();
    await expect(repoRow(page, 'lib-utils')).toHaveClass(/gt-push-dim/);
    // Nothing more is pushed for being listed.
    await expect(page.getByTestId('push-command')).not.toContainText('refs/heads/main');
    await showAll(page).uncheck();
    await expect(repoRow(page, 'lib-utils')).toHaveCount(0);
  });

  test('one ticked while all were listed stays; one unticked stays in view', async ({ page }) => {
    await openPush(page, 'project');
    await showAll(page).check();
    await page.getByTestId('push-repo-lib-utils').check();
    await page.getByTestId('push-repo-demo-git').uncheck();
    // Unticked, it has nothing left to hide (the one ticked stays, the other has
    // commits to push), so the box itself goes: `uncheck()` would wait for it.
    await showAll(page).click();
    await expect(showAll(page)).toHaveCount(0);
    await expect(repoRow(page, 'lib-utils')).toBeVisible();
    await expect(repoRow(page, 'demo-git')).toBeVisible();
    await pushButton(page).click();
    await expect.poll(async () => acceptOf(await posted(page))).toBeTruthy();
    const roots = (acceptOf(await posted(page))!['repos'] as Array<{ root: string }>).map((r) => r.root);
    expect(roots).toEqual(['D:/repos/docs-site', 'D:/repos/lib-utils']);
  });

  test('Edit all targets edits those listed, not those behind the box', async ({ page }) => {
    await openPush(page, 'project');
    await page.getByTestId('push-edit-all').click();
    const field = page.getByTestId('push-edit-branch');
    await field.fill('release/2.0');
    await field.press('Enter');
    await expect
      .poll(async () =>
        (await posted(page))
          .filter((m) => m.method === 'pushDialog/retarget')
          .map((m) => m.params?.['root'])
          .sort(),
      )
      .toEqual(['D:/repos/demo-git', 'D:/repos/docs-site']);
    await showAll(page).check();
    await expect(page.getByTestId('push-repo-lib-utils')).not.toBeChecked();
  });

  test('with nothing behind it, there is no box', async ({ page }) => {
    await openPush(page, 'multi');
    await expect(showAll(page)).toHaveCount(0);
    await expect(page.getByTestId('push-edit-all')).toBeVisible();
  });
});

/**
 * POST-P14cn: the owner asked for a way to push without this dialog. The
 * footer's checkbox is `geet.push.dialog` `never` (POST-P14dj; it was the
 * on/off `geet.push.showDialog`), ticked when that is so; the host writes it
 * when Push is pressed, as IntelliJ keeps its own checkbox.
 */
test.describe('push dialog — Don’t show this dialog again', () => {
  const dontShow = (page: Page) => page.getByTestId('push-dont-show');

  test('sits in the footer unticked, says what it does, and is posted with Push', async ({ page }) => {
    await openPush(page);
    await expect(dontShow(page)).not.toBeChecked();
    const label = page.locator('label', { has: dontShow(page) });
    await expect(label).toHaveText("Don't show this dialog again");
    await expect(label).toHaveAttribute('title', /push pushes straight away.*geet\.push\.dialog\./isu);
    // The dialog that opened for every Push says nothing about why.
    await expect(page.getByTestId('push-opened-because')).toHaveCount(0);

    await dontShow(page).check();
    // Nothing else changes: the same push runs.
    await expect(page.getByTestId('push-command')).toContainText(
      'git push origin refs/heads/feature/x:refs/heads/feature/x',
    );
    await pushButton(page).click();
    await expect.poll(async () => acceptOf(await posted(page))).toBeTruthy();
    const accepted = acceptOf(await posted(page))!;
    expect(accepted['dontShowAgain']).toBe(true);
    expect(accepted['force']).toBe(false);
  });

  test('ticked, then Cancel, posts no accept at all', async ({ page }) => {
    await openPush(page);
    await dontShow(page).check();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect.poll(async () => (await posted(page)).some((m) => m.method === 'dialog/cancel')).toBe(true);
    expect(acceptOf(await posted(page))).toBeUndefined();
  });

  test('goes with Force Push too', async ({ page }) => {
    await openPush(page);
    await dontShow(page).check();
    await page.getByRole('button', { name: 'Push options' }).click();
    await page.getByRole('menuitem', { name: 'Force Push' }).click();
    await page.getByTestId('push-force-confirm-accept').click();
    await expect.poll(async () => acceptOf(await posted(page))).toBeTruthy();
    const accepted = acceptOf(await posted(page))!;
    expect([accepted['force'], accepted['dontShowAgain']]).toEqual([true, true]);
  });

  test('opened for a Push that was to go straight away: says why, ticked; unticked, Push turns the dialog back on', async ({ page }) => {
    await openPush(page, 'needed');
    await expect(page.getByTestId('push-opened-because')).toHaveText(
      'Shown because the commits demo-git would push could not be listed.',
    );
    await expect(page.getByTestId('push-opened-because')).toHaveAttribute('role', 'note');
    await expect(dontShow(page)).toBeChecked();
    // Nothing is ticked, so nothing can be pushed until one is.
    await expect(page.getByTestId('push-repo-demo-git')).not.toBeChecked();
    await expect(pushButton(page)).toBeDisabled();
    await page.getByTestId('push-repo-demo-git').check();
    await expect(pushButton(page)).toBeEnabled();

    await dontShow(page).uncheck();
    await pushButton(page).click();
    await expect.poll(async () => acceptOf(await posted(page))).toBeTruthy();
    const accepted = acceptOf(await posted(page))!;
    expect(accepted['dontShowAgain']).toBe(false);
    expect((accepted['repos'] as Array<{ root: string }>).map((r) => r.root)).toEqual(['D:/repos/demo-git']);
  });

  test('left ticked, Push keeps pushing without the dialog', async ({ page }) => {
    await openPush(page, 'needed');
    await page.getByTestId('push-repo-lib-utils').check();
    await pushButton(page).click();
    await expect.poll(async () => acceptOf(await posted(page))).toBeTruthy();
    expect(acceptOf(await posted(page))!['dontShowAgain']).toBe(true);
  });

  test('a branch that replaced a commit it had pushed: a warning at the top, and Force Push as ever (POST-P14df)', async ({
    page,
  }) => {
    await openPush(page, 'rewritten');
    const notice = page.getByTestId('push-notice');
    await expect(notice).toHaveText(
      '"feature/x" in demo-git replaces commits already pushed to origin/feature/x: Push will be refused. Force Push, in the menu beside Push, replaces them there.',
    );
    await expect(notice).toHaveAttribute('role', 'note');
    // A warning, not a reason the dialog opened: its own icon, and no "Shown because".
    await expect(notice.locator('.codicon-warning')).toHaveCount(1);
    await expect(page.getByTestId('push-opened-because')).toHaveCount(0);
    // It changes nothing else: Push is still the default, Force Push is where it was.
    await expect(pushButton(page)).toBeEnabled();
    await page.getByRole('button', { name: 'Push options' }).click();
    await page.getByRole('menuitem', { name: 'Force Push' }).click();
    await page.getByTestId('push-force-confirm-accept').click();
    await expect.poll(async () => acceptOf(await posted(page))).toBeTruthy();
    expect(acceptOf(await posted(page))!['force']).toBe(true);
  });

  test('no warning for a branch that replaced nothing (POST-P14df)', async ({ page }) => {
    await openPush(page);
    await expect(page.getByTestId('push-notice')).toHaveCount(0);
  });

  test('in a narrow editor the options wrap, and Push and Cancel stay in the window', async ({ page }) => {
    await page.setViewportSize({ width: 460, height: 640 });
    await openPush(page, 'hooks');
    for (const button of [pushButton(page), page.getByRole('button', { name: 'Cancel' })]) {
      const box = await button.boundingBox();
      expect(box, 'the button is laid out').not.toBeNull();
      expect(box!.x + box!.width).toBeLessThanOrEqual(460);
    }
    const box = await dontShow(page).boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x + box!.width).toBeLessThanOrEqual(460);
    await expect(dontShow(page)).toBeInViewport();
  });
});

test.describe('push dialog — the changes toolbar', () => {
  test('Show Diff and Edit Source need a selected file; View Options flattens the tree', async ({ page }) => {
    await openPush(page);
    await expect(page.getByRole('button', { name: 'Show Diff' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Edit Source' })).toBeDisabled();
    const files = page.getByTestId('push-files');
    await files.getByRole('treeitem', { name: /Strings\.java/ }).click();
    await page.getByRole('button', { name: 'Show Diff' }).click();
    await expect
      .poll(async () => (await posted(page)).find((m) => m.method === 'pushDialog/openDiff')?.params?.['index'])
      .toBe(0);
    await page.getByRole('button', { name: 'Edit Source' }).click();
    await expect
      .poll(async () => (await posted(page)).find((m) => m.method === 'pushDialog/openFile')?.params?.['path'])
      .toBe('src/main/java/util/Strings.java');

    await page.getByRole('button', { name: 'View Options' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Directory' }).click();
    await expect(files.getByRole('treeitem', { name: /src\/main\/java\/util\/Strings\.java/ })).toBeVisible();
  });
});
