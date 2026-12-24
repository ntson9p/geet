import { describe, expect, it } from 'vitest';
import { copiedRowsOf, folderOf, listTargetOf, repoRootOf } from '../../../src/ui/rowContext';

describe('the folder a Commit-window folder row stands for (POST-P14bf)', () => {
  it('reads it from the row payload, repository-relative with forward slashes', () => {
    expect(folderOf([{ repoRoot: 'D:/r', relPaths: ['src/a.ts'], folder: 'src/experimental' }])).toBe('src/experimental');
    expect(folderOf([undefined, { folder: 'src\\app\\' }])).toBe('src/app');
    expect(folderOf([{ folder: '/.idea/' }])).toBe('.idea');
  });

  it('finds none for a file row, or a path that would climb out of the repository', () => {
    for (const args of [[], [{ relPath: 'a.ts' }], [{ folder: '' }], [{ folder: '/' }], [{ folder: '../x' }], [{ folder: 'a/../../b' }], [{ folder: 3 }]]) {
      expect(folderOf(args)).toBeUndefined();
    }
  });
});

describe("the repository a webview row's menu was opened on", () => {
  it('reads repoRoot from the row payload VS Code hands the command', () => {
    expect(repoRootOf({ webviewSection: 'commitRepository', repoRoot: 'D:/repos/api', repoHasTracked: true })).toBe(
      'D:/repos/api',
    );
  });

  it('finds none in anything else a command can be called with', () => {
    for (const arg of [undefined, null, 'D:/repos/api', ['a.ts'], {}, { repoRoot: '' }, { repoRoot: 3 }]) {
      expect(repoRootOf(arg)).toBeUndefined();
    }
  });
});

describe("the one repository's changelist a list row stands for (POST-P14ef)", () => {
  const api = { repoRoot: 'D:/repos/api', listId: 'coupons-api' };
  const web = { repoRoot: 'D:/repos/web', listId: 'coupons-web' };

  it('reads repoRoot and listId from a row of one repository', () => {
    expect(listTargetOf({ webviewSection: 'commitRepo', ...web, targets: [web], changedTargets: [web] })).toEqual(web);
  });

  it('reads a list spanning repositories as the one its changes are in', () => {
    // A changelist is in every repository; here only web's copy has changes.
    expect(listTargetOf({ webviewSection: 'commitGroup', targets: [api, web], changedTargets: [web] })).toEqual(web);
  });

  it('finds none for a list with changes in several repositories, or in none', () => {
    expect(listTargetOf({ webviewSection: 'commitGroup', targets: [api, web], changedTargets: [api, web] })).toBeUndefined();
    expect(listTargetOf({ webviewSection: 'commitGroup', targets: [api, web], changedTargets: [] })).toBeUndefined();
    expect(listTargetOf({ webviewSection: 'commitGroup', targets: [api, web] })).toBeUndefined();
  });

  it('leaves a repository row as it was: its repoRoot, and no list', () => {
    // Shelve… there shelves the whole repository: the command reads the root on its own.
    expect(listTargetOf({ webviewSection: 'commitRepository', repoRoot: 'D:/repos/web', changedTargets: [web] })).toBeUndefined();
  });

  it('finds none in anything else a command can be called with', () => {
    for (const arg of [
      undefined,
      null,
      'D:/repos/api',
      [web],
      {},
      { repoRoot: '', listId: 'x' },
      { repoRoot: 'D:/r', listId: 3 },
      { changedTargets: [null] },
      { changedTargets: [{ repoRoot: 'D:/r' }] },
      { changedTargets: [{ repoRoot: '', listId: 'x' }] },
    ]) {
      expect(listTargetOf(arg)).toBeUndefined();
    }
  });
});

describe('the rows Copy Path copies (POST-P14eo)', () => {
  const R = 'D:/repos/api';

  it('is the file clicked, or every file selected with it, in the list’s order', () => {
    expect(copiedRowsOf([{ repoRoot: R, relPath: 'src/a.ts', relPaths: ['src/a.ts'] }])).toEqual([
      { repoRoot: R, relPath: 'src/a.ts' },
    ]);
    expect(copiedRowsOf([{ repoRoot: R, relPath: 'b.ts', relPaths: ['src/a.ts', 'b.ts'] }])).toEqual([
      { repoRoot: R, relPath: 'src/a.ts' },
      { repoRoot: R, relPath: 'b.ts' },
    ]);
    expect(copiedRowsOf([undefined, { repoRoot: R, relPath: 'a.ts' }])).toEqual([{ repoRoot: R, relPath: 'a.ts' }]);
  });

  it("is a folder row's folder, not the files it also carries", () => {
    expect(
      copiedRowsOf([{ repoRoot: R, folder: 'src/app', relPath: 'src/app/a.ts', relPaths: ['src/app/a.ts', 'src/app/b.ts'] }]),
    ).toEqual([{ repoRoot: R, relPath: 'src/app' }]);
  });

  it('is each row of its own when the payload names them: folders, and other repositories', () => {
    const rowPaths = [
      { repoRoot: R, paths: ['src', 'src/a.ts'] },
      { repoRoot: 'D:/repos/web', paths: ['src/a.ts'] },
    ];
    expect(copiedRowsOf([{ repoRoot: R, relPath: 'src/a.ts', relPaths: ['src/a.ts'], rowPaths }])).toEqual([
      { repoRoot: R, relPath: 'src' },
      { repoRoot: R, relPath: 'src/a.ts' },
      { repoRoot: 'D:/repos/web', relPath: 'src/a.ts' },
    ]);
  });

  it('copies a file shown twice once, and nothing that would leave the repository', () => {
    expect(copiedRowsOf([{ repoRoot: R, relPaths: ['a.ts', 'a.ts', '../x.ts', 'C:/x.ts', 3, ''] }])).toEqual([
      { repoRoot: R, relPath: 'a.ts' },
    ]);
    for (const args of [[], [undefined], [{}], [{ repoRoot: '', relPath: 'a.ts' }], [{ repoRoot: R }], ['a.ts'], [{ repoRoot: R, rowPaths: [null, 3, { repoRoot: R }] }]]) {
      expect(copiedRowsOf(args)).toEqual([]);
    }
  });
});
