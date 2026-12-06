import { describe, expect, it } from 'vitest';
import type { CommitFileDto } from '../../../src/shared/protocol';
import { buildTree, findNode, type TreeNode } from '../../../webview-ui/src/lib/treeModel';
import { fileMenuContext, REPO_ROW_PATH, type FileMenuScope } from '../../../webview-ui/src/log/fileMenuContext';

const SHA = 'abcdef1234567890abcdef1234567890abcdef12';
const file = (path: string, status = 'M', extra: Partial<CommitFileDto> = {}): CommitFileDto => ({
  status,
  path,
  ...extra,
});
const FILES = [
  file('README.md'),
  file('src/added.ts', 'A'),
  file('src/app.ts'),
  file('src/lib/util.ts'),
  file('src/new.ts', 'R100', { origPath: 'src/old.ts' }),
  file('zdeleted.txt', 'D'),
];
const byPath = new Map(FILES.map((f) => [f.path, f]));
const nodes = buildTree(
  FILES.map((f) => f.path),
  { root: { path: REPO_ROW_PATH, name: 'repo' } },
);
const SCOPE: FileMenuScope = { logTab: 'log', repoRoot: '/repo', sha: SHA, grouped: true };
const node = (path: string): TreeNode => findNode(nodes, path)!;
const ctx = (path: string, selection: readonly string[] = [], scope: FileMenuScope = SCOPE) =>
  fileMenuContext(node(path), nodes, new Set(selection), byPath, scope)!;

describe('a Changed Files row’s menu payload (POST-P14eb)', () => {
  it('a file row outside the selection acts on that file alone, and names the change set', () => {
    expect(ctx('src/app.ts', ['README.md'])).toEqual({
      preventDefaultContextMenuItems: true,
      webviewSection: 'logFile',
      logTab: 'log',
      repoRoot: '/repo',
      sha: SHA,
      relPath: 'src/app.ts',
      relPaths: ['src/app.ts'],
      rowPaths: ['src/app.ts'],
      grouped: true,
      'geet.logHasAfter': true,
      'geet.logHasBefore': true,
      'geet.logOneFile': true,
    });
  });

  it('inside the selection it acts on every file the selection stands for, in the tree’s order', () => {
    const c = ctx('src/app.ts', ['README.md', 'src/app.ts', 'src/lib']);
    expect(c['relPaths']).toEqual(['src/lib/util.ts', 'src/app.ts', 'README.md']);
    expect(c['rowPaths']).toEqual(['src/lib', 'src/app.ts', 'README.md']);
    expect(c['relPath']).toBe('src/app.ts');
    expect(c['geet.logOneFile']).toBeUndefined();
  });

  it('an added file has no before, a deleted one no after, and says so for Reveal', () => {
    const added = ctx('src/added.ts');
    expect(added['geet.logHasBefore']).toBeUndefined();
    expect(added['geet.logHasAfter']).toBe(true);
    expect(added['geet.logFileDeleted']).toBeUndefined();
    const deleted = ctx('zdeleted.txt');
    expect(deleted['geet.logHasAfter']).toBeUndefined();
    expect(deleted['geet.logHasBefore']).toBe(true);
    expect(deleted['geet.logFileDeleted']).toBe(true);
  });

  it('a selection mixing them has both ends, but only the clicked row says deleted', () => {
    const c = ctx('src/added.ts', ['src/added.ts', 'zdeleted.txt']);
    expect(c['geet.logHasAfter']).toBe(true);
    expect(c['geet.logHasBefore']).toBe(true);
    expect(c['geet.logFileDeleted']).toBeUndefined();
    expect(ctx('zdeleted.txt', ['src/added.ts', 'zdeleted.txt'])['geet.logFileDeleted']).toBe(true);
  });

  it('a folder row acts on the files under it, and names its folder for Reveal', () => {
    const c = ctx('src/lib');
    expect(c['webviewSection']).toBe('logFolder');
    expect(c['folder']).toBe('src/lib');
    expect(c['relPath']).toBe('src/lib');
    expect(c['relPaths']).toEqual(['src/lib/util.ts']);
    expect(c['geet.logOneFile']).toBeUndefined();
  });

  it('the repository row is the repository’s folder, `.`, over every file', () => {
    const c = ctx(REPO_ROW_PATH);
    expect(c['webviewSection']).toBe('logFolder');
    expect(c['folder']).toBe('.');
    expect(c['rowPaths']).toEqual(['.']);
    expect((c['relPaths'] as string[]).length).toBe(FILES.length);
  });

  it('several commits: their shas travel, and each file’s own ends decide', () => {
    const agg = new Map([
      ['a.ts', file('a.ts', 'M', { after: 'q' })],
      ['b.ts', file('b.ts', 'M', { before: 'p^' })],
    ]);
    const tree = buildTree(['a.ts', 'b.ts'], { root: { path: REPO_ROW_PATH, name: 'repo' } });
    const scope = { ...SCOPE, shas: [SHA, '1234567'] };
    const a = fileMenuContext(findNode(tree, 'a.ts')!, tree, new Set(), agg, scope)!;
    expect(a['shas']).toEqual([SHA, '1234567']);
    expect(a['geet.logHasAfter']).toBe(true);
    expect(a['geet.logHasBefore']).toBeUndefined();
    const b = fileMenuContext(findNode(tree, 'b.ts')!, tree, new Set(), agg, scope)!;
    expect(b['geet.logFileDeleted']).toBe(true);
    // One commit's `shas` of one is not several.
    const one = fileMenuContext(findNode(tree, 'a.ts')!, tree, new Set(), agg, { ...SCOPE, shas: [SHA] })!;
    expect(one['shas']).toBeUndefined();
  });

  it('a flat list says so, for the order Show Diff walks in', () => {
    expect(ctx('src/app.ts', [], { ...SCOPE, grouped: false })['grouped']).toBe(false);
  });
});
