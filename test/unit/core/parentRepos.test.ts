/**
 * POST-P14fg: a repository above the open folders (a home folder kept in git,
 * the root of a monorepo) is asked about before Geet opens it, as VS Code's
 * own Git does. Which ones count, what an answer is kept as, and what
 * discovery makes of it.
 */
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { OPENED_PARENTS_KEY, OpenedParents, parentRepoMode } from '../../../src/core/parentRepos';
import { canonicalKey, isAboveFolders, RepoDiscovery } from '../../../src/core/repoDiscovery';

const R = (p: string): string => path.normalize(p);

/** Discovery over repositories at `repoRoots`; `tree` names the directories below each folder. */
function discovery(repoRoots: string[], tree: Record<string, string[]> = {}): RepoDiscovery {
  const roots = repoRoots.map((root) => ({ root, key: canonicalKey(root) }));
  const names = new Map(Object.entries(tree).map(([dir, kids]) => [canonicalKey(dir), kids]));
  return new RepoDiscovery({
    // The innermost repository around the directory, as `rev-parse` answers.
    getRepoRoot: (dir) => {
      const key = canonicalKey(dir);
      const around = roots.filter((r) => key === r.key || key.startsWith(`${r.key}/`));
      return Promise.resolve(around.sort((a, b) => b.key.length - a.key.length)[0]?.root);
    },
    listDirs: (dir) => Promise.resolve(names.get(canonicalKey(dir)) ?? []),
    hasGitEntry: (dir) => Promise.resolve(roots.some((r) => r.key === canonicalKey(dir))),
    plainRoot: () => Promise.resolve(undefined),
  });
}

/** A scan that opens nothing above the folders but the roots in `allowed`. */
const asking = (...allowed: string[]) => ({
  openAbove: (root: string) => allowed.some((a) => canonicalKey(a) === canonicalKey(root)),
});

describe('isAboveFolders', () => {
  it('is a repository around an open folder, however far up', () => {
    expect(isAboveFolders('/home/ada', ['/home/ada/notes'])).toBe(true);
    expect(isAboveFolders('/home/ada', ['/home/ada/a/b/c'])).toBe(true);
  });

  it('is not the open folder itself, nor one below it', () => {
    expect(isAboveFolders('/w/shop', ['/w/shop'])).toBe(false);
    expect(isAboveFolders('/w/shop/web', ['/w/shop'])).toBe(false);
  });

  it('is not one that is an open folder too, or in one', () => {
    expect(isAboveFolders('/w/shop', ['/w/shop/web', '/w/shop'])).toBe(false);
    expect(isAboveFolders('/w/shop', ['/w/shop/web', '/w'])).toBe(false);
  });

  it('is not a folder whose name only begins the same', () => {
    expect(isAboveFolders('/w/shop', ['/w/shop-notes'])).toBe(false);
  });

  it('is not one somewhere else, as a configured work tree can be', () => {
    expect(isAboveFolders('/srv/tree', ['/w/shop'])).toBe(false);
  });

  it('knows a repository at the root of the disk', () => {
    expect(isAboveFolders('/', ['/etc'])).toBe(true);
    expect(isAboveFolders('c:', ['c:/work'])).toBe(true);
  });
});

describe('discovery with a repository above the folders', () => {
  it('reports a home folder kept in git, and does not open it', async () => {
    const found = await discovery(['/home/ada']).scanDetailed(['/home/ada/notes'], asking());
    expect(found.roots).toEqual([]);
    expect(found.above).toEqual([R('/home/ada')]);
  });

  it('still opens the checkouts below a loose folder in it', async () => {
    const d = discovery(['/home/ada', '/home/ada/code/web', '/home/ada/code/api'], {
      '/home/ada/code': ['web', 'api', 'docs'],
    });
    const found = await d.scanDetailed(['/home/ada/code'], { maxDepth: 1, ...asking() });
    expect(found.roots).toEqual([R('/home/ada/code/api'), R('/home/ada/code/web')]);
    expect(found.above).toEqual([R('/home/ada')]);
  });

  it('never asks about a folder that is a repository itself, home folder in git or not', async () => {
    const d = discovery(['/home/ada', '/home/ada/code/web']);
    const found = await d.scanDetailed(['/home/ada/code/web'], asking());
    expect(found.roots).toEqual([R('/home/ada/code/web')]);
    expect(found.above).toEqual([]);
  });

  it('opens the one the user said to open', async () => {
    const found = await discovery(['/w/mono']).scanDetailed(['/w/mono/packages/ui'], asking('/w/mono'));
    expect(found.roots).toEqual([R('/w/mono')]);
    expect(found.above).toEqual([]);
  });

  it('names it once for several folders in it, and each when they are in different ones', async () => {
    const one = await discovery(['/w/mono']).scanDetailed(['/w/mono/a', '/w/mono/b'], asking());
    expect(one.above).toEqual([R('/w/mono')]);
    const two = await discovery(['/w/y', '/w/x']).scanDetailed(['/w/y/a', '/w/x/a'], asking());
    expect(two.above).toEqual([R('/w/x'), R('/w/y')]);
  });

  it('lets one that stays closed hide nothing: the inner one, opened, is not dropped for it', async () => {
    const d = discovery(['/w/outer', '/w/outer/inner']);
    const folders = ['/w/outer/docs', '/w/outer/inner/src'];
    const found = await d.scanDetailed(folders, asking('/w/outer/inner'));
    expect(found.roots).toEqual([R('/w/outer/inner')]);
    expect(found.above).toEqual([R('/w/outer')]);
  });

  it('opens every one when nobody is to be asked', async () => {
    const found = await discovery(['/w/mono']).scanDetailed(['/w/mono/a']);
    expect(found.roots).toEqual([R('/w/mono')]);
    expect(found.above).toEqual([]);
  });
});

describe('the answers kept', () => {
  const store = (kept: Record<string, unknown> = {}) => ({
    kept,
    get: <T>(key: string): T | undefined => kept[key] as T | undefined,
    update: (key: string, value: unknown): Promise<void> => {
      kept[key] = value;
      return Promise.resolve();
    },
  });

  it('are one per repository, whatever way its folder is written, for the windows after this one', async () => {
    const s = store();
    await new OpenedParents(s).add(['/w/mono', '/w/mono/']);
    await new OpenedParents(s).add(['/home/ada']);
    const later = new OpenedParents(s);
    expect(later.size).toBe(2);
    expect(later.has('/w/mono')).toBe(true);
    expect(later.has('/w/mono/packages')).toBe(false);
  });

  it('are forgotten together', async () => {
    const s = store();
    const opened = new OpenedParents(s);
    await opened.add(['/w/mono']);
    await opened.clear();
    expect(opened.size).toBe(0);
    expect(opened.has('/w/mono')).toBe(false);
  });

  it('read a damaged store as no answer', () => {
    expect(new OpenedParents(store({ [OPENED_PARENTS_KEY]: 'x' })).size).toBe(0);
    expect(new OpenedParents(store({ [OPENED_PARENTS_KEY]: [1, null] })).size).toBe(0);
  });
});

describe('the setting and the commands', () => {
  const root = path.resolve(__dirname, '../../..');
  const read = (file: string): string => readFileSync(path.join(root, file), 'utf8');
  const manifest = JSON.parse(read('package.json')) as {
    contributes: {
      configuration: Array<{ properties: Record<string, { enum?: string[]; default?: unknown; enumDescriptions?: string[] }> }>;
      commands: Array<{ command: string }>;
      menus: { commandPalette: Array<{ command: string; when?: string }> };
    };
  };
  const setting = manifest.contributes.configuration
    .map((section) => section.properties['geet.openRepositoryInParentFolders'])
    .find((s) => s !== undefined);

  it('ask unless told otherwise, by the names VS Code’s own setting uses', () => {
    expect(setting?.default).toBe('prompt');
    expect(setting?.enum).toEqual(['prompt', 'always', 'never']);
    expect(setting?.enumDescriptions).toHaveLength(3);
    for (const value of setting?.enum ?? []) expect(parentRepoMode(value)).toBe(value);
    for (const odd of [undefined, null, true, 'yes']) expect(parentRepoMode(odd)).toBe('prompt');
  });

  it('offer Open in the palette only while one is waiting, and asking again always', () => {
    const commands = manifest.contributes.commands.map((c) => c.command);
    expect(commands).toContain('geet.openParentRepository');
    expect(commands).toContain('geet.askAboutParentRepositories');
    const palette = manifest.contributes.menus.commandPalette;
    expect(palette.find((m) => m.command === 'geet.openParentRepository')?.when).toBe('geet.parentRepos');
    expect(palette.some((m) => m.command === 'geet.askAboutParentRepositories')).toBe(false);
    expect(read('src/scm/parentRepos.ts')).toContain("const CONTEXT_KEY = 'geet.parentRepos';");
  });
});
