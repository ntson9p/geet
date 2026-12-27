/**
 * POST-P14en — the History panel in package.json: under Branches, collapsed on
 * a first install, titled "History", and its commit menu the Log's for one
 * commit, with Show in Log first.
 */
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

interface MenuEntry {
  command: string;
  when?: string;
  group?: string;
}
interface View {
  id: string;
  name: string;
  type?: string;
  visibility?: string;
  icon?: string;
  when?: string;
  initialSize?: number;
}

const root = path.resolve(__dirname, '../../..');
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  contributes: {
    commands: Array<{ command: string; title: string; category?: string; icon?: string }>;
    menus: Record<string, MenuEntry[]>;
    views: Record<string, View[]>;
  };
};
const nls = JSON.parse(readFileSync(path.join(root, 'package.nls.json'), 'utf8')) as Record<string, string>;
const text = (raw: string): string => {
  const key = /^%(.+)%$/u.exec(raw)?.[1];
  return key !== undefined ? (nls[key] ?? raw) : raw;
};

const VIEW = 'geet.branchHistory';
const LOG_COMMIT = "webviewId == 'geet.log' && webviewSection == 'commit'";
const HISTORY_COMMIT = `webviewId == '${VIEW}' && webviewSection == 'commit'`;

/** The Log's commit-menu items that need several commits or the Log's own list. */
const LOG_ONLY = [
  'geet.log.compareVersions',
  'geet.commit.revertCommits',
  'geet.commit.dropCommits',
  'geet.log.squashCommits',
  'geet.log.goToChild',
  'geet.log.goToParent',
];

const webviewMenu = manifest.contributes.menus['webview/context']!;
const onLog = webviewMenu.filter((m) => m.when?.startsWith(LOG_COMMIT) === true);
const onHistory = webviewMenu.filter((m) => m.when?.startsWith(HISTORY_COMMIT) === true);

describe('the History view', () => {
  const views = manifest.contributes.views['geet']!;
  const at = views.findIndex((v) => v.id === VIEW);
  const view = views[at]!;

  it('sits right under Branches', () => {
    expect(at).toBeGreaterThan(0);
    expect(views[at - 1]!.id).toBe('geet.branches');
  });

  it('is a webview, collapsed on a first install, titled History', () => {
    expect(view.type).toBe('webview');
    expect(view.visibility).toBe('collapsed');
    expect(text(view.name)).toBe('History');
    expect(view.icon).toBe('$(history)');
  });

  it('leaves the Commit window most of a first install’s side bar', () => {
    // VS Code weighs a view that names no size at 20, folded or not: History took the
    // height Commit needed, and no file showed with several repositories (POST-P14fh).
    const shown = views.filter((v) => v.when === undefined || v.when === 'geet.multiRepo');
    for (const v of shown) expect(v.initialSize, v.id).toBeGreaterThan(0);
    const commit = shown.find((v) => v.id === 'geet.commit')!.initialSize!;
    const all = shown.reduce((sum, v) => sum + v.initialSize!, 0);
    expect(commit / all).toBeGreaterThan(0.4);
  });

  it('has its title buttons: Filter Commits, View Options, Show in New Log Tab, then Refresh', () => {
    const title = manifest.contributes.menus['view/title']!.filter((m) => m.when === `view == ${VIEW}`);
    expect(title.map((m) => [m.command, m.group])).toEqual([
      ['geet.branchHistory.filter', 'navigation@1'],
      ['geet.branchHistory.viewOptions', 'navigation@2'],
      ['geet.branchHistory.showInLog', 'navigation@3'],
      ['geet.branchHistory.refresh', 'navigation@4'],
    ]);
    // Buttons are icons: a command without one would show as words.
    for (const m of title) {
      expect(manifest.contributes.commands.find((c) => c.command === m.command)?.icon, m.command).toMatch(/^\$\(.+\)$/u);
    }
  });

  it('keeps its own commands out of the Command Palette, and titles each', () => {
    const palette = manifest.contributes.menus['commandPalette']!;
    for (const id of [
      'geet.branchHistory.filter',
      'geet.branchHistory.viewOptions',
      'geet.branchHistory.refresh',
      'geet.branchHistory.showInLog',
      'geet.branchHistory.revealInLog',
    ]) {
      const command = manifest.contributes.commands.find((c) => c.command === id);
      expect(command, id).toBeDefined();
      expect(text(command!.title), id).not.toMatch(/^%/u);
      expect(palette.find((m) => m.command === id)?.when, id).toBe('false');
    }
  });
});

describe("the History view's commit menu", () => {
  it('starts with Show in Log', () => {
    const first = onHistory.find((m) => m.command === 'geet.branchHistory.revealInLog');
    expect(first?.when).toBe(HISTORY_COMMIT);
    expect(first?.group).toBe('0_log@1');
  });

  it("is the Log's menu for one commit, item for item, in the same groups and on the same conditions", () => {
    const expected = onLog
      .filter((m) => !LOG_ONLY.includes(m.command))
      .map((m) => ({ command: m.command, when: HISTORY_COMMIT + m.when!.slice(LOG_COMMIT.length), group: m.group }));
    const actual = onHistory
      .filter((m) => m.command !== 'geet.branchHistory.revealInLog')
      .map((m) => ({ command: m.command, when: m.when, group: m.group }));
    expect(actual).toEqual(expected);
  });

  it('offers nothing that needs several commits', () => {
    for (const m of onHistory) {
      expect(LOG_ONLY, m.command).not.toContain(m.command);
      // `!geet.multiCommit` (one commit) is fine; `geet.multiCommit` alone is not.
      expect(m.when, m.command).not.toMatch(/(?<!!)geet\.multiCommit|geet\.commitCount == 2/u);
    }
  });

  it('names only commands that exist', () => {
    const ids = new Set(manifest.contributes.commands.map((c) => c.command));
    for (const m of onHistory) expect(ids.has(m.command), m.command).toBe(true);
  });
});
