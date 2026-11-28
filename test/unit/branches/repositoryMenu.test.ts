import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  LEFT_OUT_OF_BRANCHES_VIEW,
  REPOSITORY_MENU,
  repositoryMenuDto,
  repositoryMenuEntry,
  repositoryMenuFor,
} from '../../../src/branches/repositoryMenu';

interface MenuEntry {
  command: string;
  when?: string;
  group?: string;
}

const root = path.resolve(__dirname, '../../..');
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  contributes: {
    commands: Array<{ command: string; title: string }>;
    menus: Record<string, MenuEntry[]>;
  };
};
const nls = JSON.parse(readFileSync(path.join(root, 'package.nls.json'), 'utf8')) as Record<string, string>;

const REPOSITORY_ROW = 'view == geet.repositories && viewItem == repository';

/**
 * The Repositories section's repository menu, in the order VS Code draws it,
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

describe("REPOSITORY_MENU (a repository's right-click menu in the Branches section)", () => {
  it("is the Repositories section's menu, in its order, less what the Branches section already is", () => {
    const expected = repositoriesSectionMenu()
      .map((m) => m.command)
      .filter((c) => !LEFT_OUT_OF_BRANCHES_VIEW.includes(c));
    expect(REPOSITORY_MENU.map((e) => e.command)).toEqual(expected);
  });

  it('leaves out only commands the Repositories section really has', () => {
    const section = repositoriesSectionMenu().map((m) => m.command);
    for (const command of LEFT_OUT_OF_BRANCHES_VIEW) expect(section).toContain(command);
  });

  it('labels each entry with its command title, as that section does', () => {
    for (const entry of REPOSITORY_MENU) expect(entry.label).toBe(titleOf(entry.command));
  });

  it('groups as that section groups, so the rules fall in the same places', () => {
    const groups = new Map(repositoriesSectionMenu().map((m) => [m.command, m.group.split('@')[0]]));
    const boundaries = (list: string[]): boolean[] => list.map((g, i) => i > 0 && g !== list[i - 1]);
    expect(boundaries(REPOSITORY_MENU.map((e) => e.group))).toEqual(
      boundaries(REPOSITORY_MENU.map((e) => groups.get(e.command) ?? '')),
    );
  });

  it('opens with Show in New Log Tab, its own group: a way of looking, before the ways of acting', () => {
    expect(REPOSITORY_MENU[0]).toEqual({
      command: 'geet.repositories.showInLog',
      label: 'Show in New Log Tab',
      group: 'view',
    });
    expect(REPOSITORY_MENU[1]?.group).not.toBe('view');
  });

  it('updates the repository under its own name, Without Fetching right under it (POST-P14bx)', () => {
    // Update Project… updates every repository everywhere else; here it updated this one alone.
    const commands = REPOSITORY_MENU.map((e) => e.command);
    const at = commands.indexOf('geet.update.repository');
    expect(at).toBeGreaterThan(0);
    expect(commands[at + 1]).toBe('geet.update.repositoryWithoutFetch');
    expect(repositoryMenuEntry('geet.update.repository')).toEqual({
      command: 'geet.update.repository',
      label: 'Update Repository…',
      group: 'update',
    });
    expect(repositoryMenuEntry('geet.update.repositoryWithoutFetch')).toEqual({
      command: 'geet.update.repositoryWithoutFetch',
      label: 'Update Repository Without Fetching…',
      group: 'update',
    });
    expect(commands).not.toContain('geet.update.dialog');
    expect(commands).not.toContain('geet.update.withoutFetch');
  });

  it("with one repository, which is the project, updates under the project's name (POST-P14bx)", () => {
    const one = repositoryMenuFor(1);
    expect(one.map((e) => e.label)).toEqual(
      REPOSITORY_MENU.map((e) =>
        e.command === 'geet.update.repository'
          ? 'Update Project…'
          : e.command === 'geet.update.repositoryWithoutFetch'
            ? 'Update Project Without Fetching…'
            : e.label,
      ),
    );
    const update = one.find((e) => e.label === 'Update Project…');
    expect(update).toEqual({ command: 'geet.update.dialog', label: 'Update Project…', group: 'update' });
    expect(one.find((e) => e.label === 'Update Project Without Fetching…')?.command).toBe(
      'geet.update.withoutFetch',
    );
    // The project's titles are those commands' own, as every entry's is.
    for (const entry of one) expect(entry.label).toBe(titleOf(entry.command));
    // Several: the repository's own.
    expect(repositoryMenuFor(2)).toBe(REPOSITORY_MENU);
    expect(repositoryMenuFor(20)).toBe(REPOSITORY_MENU);
  });

  it('pushes straight away under Push, or with geet.push.dialog always under Push…, as that section does (POST-P14dj)', () => {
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

describe('repositoryMenuDto', () => {
  it('draws a rule before each new group, never before the first entry', () => {
    const dto = repositoryMenuDto();
    expect(dto.map((d) => d.id)).toEqual(REPOSITORY_MENU.map((e) => e.command));
    expect(dto[0]?.separator).toBeUndefined();
    expect(dto.filter((d) => d.separator === true).map((d) => d.label)).toEqual([
      'Update Repository…',
      'Commit',
      'New Branch…',
      'Stash Changes…',
      'Manage Remotes…',
    ]);
  });
});

describe('repositoryMenuEntry', () => {
  it('knows only the menu\'s own commands', () => {
    expect(repositoryMenuEntry('geet.push.now')?.label).toBe('Push');
    // POST-P14dj: `Push…` is `repositoryMenuFor`'s swap, not an entry of its own.
    expect(repositoryMenuEntry('geet.push.dialog')).toBeUndefined();
    expect(repositoryMenuEntry('geet.branches.open')).toBeUndefined();
    expect(repositoryMenuEntry('workbench.action.reloadWindow')).toBeUndefined();
    expect(repositoryMenuEntry(42)).toBeUndefined();
    expect(repositoryMenuEntry(undefined)).toBeUndefined();
  });
});
