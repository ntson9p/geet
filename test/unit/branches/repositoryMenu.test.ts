import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LEFT_OUT_OF_BRANCHES_PANEL,
  LEFT_OUT_OF_BRANCHES_VIEW,
  REPOSITORY_MENU,
  repositoryMenuDto,
  repositoryMenuEntry,
  repositoryMenuFor,
} from '../../../src/branches/repositoryMenu';
import { REPOSITORY_BRANCHES_COMMAND } from '../../../src/shared/protocol';

interface MenuEntry {
  command: string;
  when?: string;
  group?: string;
}

const root = path.resolve(__dirname, '../../..');
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  contributes: {
    commands: Array<{ command: string; title: string; category?: string; icon?: string }>;
    menus: Record<string, MenuEntry[]>;
  };
};
const nls = JSON.parse(readFileSync(path.join(root, 'package.nls.json'), 'utf8')) as Record<string, string>;

const REPOSITORY_ROW = 'view == geet.repositories && viewItem == repository';

/**
 * The Repositories (Tree) view's repository menu, in the order VS Code draws it,
 * with `geet.push.dialog` at `mode` (POST-P14dj: Push, or with `always`, Push…).
 */
function repositoriesSectionMenu(mode = 'exceptOneRepository'): Array<{ command: string; group: string }> {
  const groupOf = (g: string): [string, number] => {
    const [name, order] = g.split('@');
    return [name ?? '', Number(order ?? 0)];
  };
  const shown = (when: string | undefined): boolean =>
    when === REPOSITORY_ROW ||
    (mode === 'always'
      ? when === `${REPOSITORY_ROW} && config.geet.push.dialog == 'always'`
      : when === `${REPOSITORY_ROW} && config.geet.push.dialog != 'always'`);
  return manifest.contributes.menus['view/item/context']!
    .filter((m) => shown(m.when))
    .map((m) => ({ command: m.command, group: m.group ?? '' }))
    .sort((a, b) => {
      const [ga, oa] = groupOf(a.group);
      const [gb, ob] = groupOf(b.group);
      return ga.localeCompare(gb) || oa - ob;
    });
}

function titleOf(command: string): string {
  const raw = manifest.contributes.commands.find((c) => c.command === command)?.title ?? '';
  const key = /^%(.+)%$/u.exec(raw)?.[1];
  return key !== undefined ? (nls[key] ?? raw) : raw;
}

describe("REPOSITORY_MENU (a repository's right-click menu)", () => {
  it("is the Repositories (Tree) view's menu, in its order, less what the Branches panel already is", () => {
    const expected = repositoriesSectionMenu()
      .map((m) => m.command)
      .filter((c) => !LEFT_OUT_OF_BRANCHES_VIEW.includes(c));
    expect(REPOSITORY_MENU.map((e) => e.command)).toEqual(expected);
  });

  it('leaves out only commands the Repositories (Tree) view really has', () => {
    const section = repositoriesSectionMenu().map((m) => m.command);
    for (const command of LEFT_OUT_OF_BRANCHES_VIEW) expect(section).toContain(command);
  });

  it('labels each entry with its command title, as that view does', () => {
    for (const entry of REPOSITORY_MENU) expect(entry.label).toBe(titleOf(entry.command));
  });

  it('groups as that view groups, so the rules fall in the same places', () => {
    const groups = new Map(repositoriesSectionMenu().map((m) => [m.command, m.group.split('@')[0]]));
    const boundaries = (list: string[]): boolean[] => list.map((g, i) => i > 0 && g !== list[i - 1]);
    expect(boundaries(REPOSITORY_MENU.map((e) => e.group))).toEqual(
      boundaries(REPOSITORY_MENU.map((e) => groups.get(e.command) ?? '')),
    );
  });

  // POST-P14eh, the owner's choice: what is done to one repository often, and nothing more.
  it('holds only what is done to one repository often: seven entries in three groups (POST-P14eh)', () => {
    expect(REPOSITORY_MENU.map((e) => [e.label, e.group])).toEqual([
      ['Show Branches', 'view'],
      ['Show in New Log Tab', 'view'],
      ['Update Repository…', 'update'],
      ['Push', 'update'],
      ['Fetch', 'update'],
      ['Commit', 'work'],
      ['New Branch…', 'work'],
    ]);
  });

  it('no longer has the entries that moved to the panels\' ⋯ menus (POST-P14eh)', () => {
    const commands = REPOSITORY_MENU.map((e) => e.command);
    for (const gone of [
      // The Repositories panel's ⋯, for the repository picked.
      'geet.update.repositoryWithoutFetch',
      // The Branches panel's ⋯, with one repository in view.
      'geet.branches.checkoutRevision',
      'geet.stash.dialog',
      'geet.unstash.dialog',
      'geet.remotes.manage',
      // A click on the row (the Repositories panel added these itself).
      'geet.branches.selectRepository',
      'geet.branches.showAllRepositories',
    ]) {
      expect(commands).not.toContain(gone);
    }
  });

  it('opens with Show Branches and Show in New Log Tab, a group of their own: ways of looking, before ways of acting', () => {
    expect(REPOSITORY_MENU[0]).toEqual({ command: REPOSITORY_BRANCHES_COMMAND, label: 'Show Branches', group: 'view' });
    expect(REPOSITORY_MENU[1]).toEqual({
      command: 'geet.repositories.showInLog',
      label: 'Show in New Log Tab',
      group: 'view',
    });
    expect(REPOSITORY_MENU[2]?.group).not.toBe('view');
  });

  it('leaves Show Branches out in the Branches panel, which it would show (POST-P14eh)', () => {
    expect(LEFT_OUT_OF_BRANCHES_PANEL).toEqual([REPOSITORY_BRANCHES_COMMAND]);
  });

  it('updates the repository under its own name (POST-P14bx)', () => {
    // Update Project… updates every repository everywhere else; here it updated this one alone.
    const commands = REPOSITORY_MENU.map((e) => e.command);
    expect(commands.indexOf('geet.update.repository')).toBeGreaterThan(0);
    expect(repositoryMenuEntry('geet.update.repository')).toEqual({
      command: 'geet.update.repository',
      label: 'Update Repository…',
      group: 'update',
    });
    expect(commands).not.toContain('geet.update.dialog');
    expect(commands).not.toContain('geet.update.withoutFetch');
  });

  it("with one repository, which is the project, updates under the project's name (POST-P14bx)", () => {
    const one = repositoryMenuFor(1);
    expect(one.map((e) => e.label)).toEqual(
      REPOSITORY_MENU.map((e) => (e.command === 'geet.update.repository' ? 'Update Project…' : e.label)),
    );
    const update = one.find((e) => e.label === 'Update Project…');
    expect(update).toEqual({ command: 'geet.update.dialog', label: 'Update Project…', group: 'update' });
    // The project's titles are those commands' own, as every entry's is.
    for (const entry of one) expect(entry.label).toBe(titleOf(entry.command));
    // Several: the repository's own.
    expect(repositoryMenuFor(2)).toBe(REPOSITORY_MENU);
    expect(repositoryMenuFor(20)).toBe(REPOSITORY_MENU);
  });

  it('pushes straight away under Push, or with geet.push.dialog always under Push…, as that view does (POST-P14dj)', () => {
    expect(repositoryMenuEntry('geet.push.now')).toEqual({ command: 'geet.push.now', label: 'Push', group: 'update' });
    for (const count of [1, 2]) {
      const always = repositoryMenuFor(count, true);
      const push = always.find((e) => e.label.startsWith('Push'));
      expect(push).toEqual({ command: 'geet.push.dialog', label: 'Push…', group: 'update' });
      for (const entry of always) expect(entry.label).toBe(titleOf(entry.command));
      // Nothing else moves.
      expect(always.map((e) => e.command).filter((c) => c !== 'geet.push.dialog')).toEqual(
        repositoryMenuFor(count).map((e) => e.command).filter((c) => c !== 'geet.push.now'),
      );
    }
    const section = repositoriesSectionMenu('always')
      .map((m) => m.command)
      .filter((c) => !LEFT_OUT_OF_BRANCHES_VIEW.includes(c));
    expect(repositoryMenuFor(2, true).map((e) => e.command)).toEqual(section);
  });

  it('offers Fetch, which with a root fetches that repository only', () => {
    expect(repositoryMenuEntry('geet.fetch')?.label).toBe('Fetch');
    expect(REPOSITORY_MENU.map((e) => e.command)).not.toContain('geet.fetch.all');
  });
});

describe('Show Branches, the command (POST-P14eh)', () => {
  it('is a Geet command titled Show Branches, with the branch icon', () => {
    const command = manifest.contributes.commands.find((c) => c.command === REPOSITORY_BRANCHES_COMMAND);
    expect(command?.category).toBe('Geet');
    expect(command?.icon).toBe('$(git-branch)');
    expect(titleOf(REPOSITORY_BRANCHES_COMMAND)).toBe('Show Branches');
  });

  it('is kept out of the Command Palette: it needs a repository row', () => {
    const palette = manifest.contributes.menus['commandPalette'] ?? [];
    expect(palette.find((e) => e.command === REPOSITORY_BRANCHES_COMMAND)?.when).toBe('false');
  });

  it('leads the Commit window\'s repository rows\' share of the menu, as everywhere else', () => {
    const commitRows = (manifest.contributes.menus['webview/context'] ?? []).filter(
      (m) => m.when === "webviewId == 'geet.commit' && webviewSection == 'commitRepository'",
    );
    const showBranches = commitRows.find((m) => m.command === REPOSITORY_BRANCHES_COMMAND);
    const showInLog = commitRows.find((m) => m.command === 'geet.repositories.showInLog');
    expect(showBranches?.group).toBe('4_view@1');
    expect(showInLog?.group).toBe('4_view@2');
  });
});

describe('repositoryMenuDto', () => {
  it('draws a rule before each new group, never before the first entry', () => {
    const dto = repositoryMenuDto();
    expect(dto.map((d) => d.id)).toEqual(REPOSITORY_MENU.map((e) => e.command));
    expect(dto[0]?.separator).toBeUndefined();
    expect(dto.filter((d) => d.separator === true).map((d) => d.label)).toEqual(['Update Repository…', 'Commit']);
  });
});

describe('repositoryMenuEntry', () => {
  it('knows only the menu\'s own commands', () => {
    expect(repositoryMenuEntry('geet.push.now')?.label).toBe('Push');
    expect(repositoryMenuEntry(REPOSITORY_BRANCHES_COMMAND)?.label).toBe('Show Branches');
    // POST-P14dj: `Push…` is `repositoryMenuFor`'s swap, not an entry of its own.
    expect(repositoryMenuEntry('geet.push.dialog')).toBeUndefined();
    expect(repositoryMenuEntry('geet.branches.open')).toBeUndefined();
    expect(repositoryMenuEntry('geet.stash.dialog')).toBeUndefined();
    expect(repositoryMenuEntry('workbench.action.reloadWindow')).toBeUndefined();
    expect(repositoryMenuEntry(42)).toBeUndefined();
    expect(repositoryMenuEntry(undefined)).toBeUndefined();
  });
});
