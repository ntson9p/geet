import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { changeRevs } from '../../../src/shared/changeRevs';
import type { CommitFileDto } from '../../../src/shared/protocol';
import {
  diffGroups,
  diffPathSlices,
  fileMenuArgsOf,
  filesActedOn,
  joinCopiedPaths,
  paneOrder,
  relativePathText,
  relativeWithin,
  restoreGroups,
  shortRev,
  showDiffWalk,
} from '../../../src/log/fileMenu';

const SHA = 'abcdef1234567890abcdef1234567890abcdef12';
const EMPTY = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const file = (path: string, status = 'M', extra: Partial<CommitFileDto> = {}): CommitFileDto => ({
  status,
  path,
  ...extra,
});

describe('changeRevs: the two ends of a Changed Files row (POST-P14eb)', () => {
  it('one commit: its parent and itself; an added file has no before, a deleted one no after', () => {
    expect(changeRevs(file('a.ts'), SHA, false)).toEqual({
      before: `${SHA}^`,
      after: SHA,
      beforePath: 'a.ts',
      afterPath: 'a.ts',
    });
    expect(changeRevs(file('n.ts', 'A'), SHA, false)).toEqual({ after: SHA, beforePath: 'n.ts', afterPath: 'n.ts' });
    expect(changeRevs(file('d.ts', 'D'), SHA, false)).toEqual({
      before: `${SHA}^`,
      beforePath: 'd.ts',
      afterPath: 'd.ts',
    });
  });

  it('a rename reads the old path before and the new one after; git’s R100 status counts as a rename', () => {
    expect(changeRevs(file('new.ts', 'R100', { origPath: 'old.ts' }), SHA, false)).toEqual({
      before: `${SHA}^`,
      after: SHA,
      beforePath: 'old.ts',
      afterPath: 'new.ts',
    });
  });

  it('several commits: each file’s own ends, whatever its status letter says', () => {
    expect(changeRevs(file('a.ts', 'M', { before: 'p^', after: 'q' }), SHA, true)).toEqual({
      before: 'p^',
      after: 'q',
      beforePath: 'a.ts',
      afterPath: 'a.ts',
    });
    expect(changeRevs(file('n.ts', 'A', { after: 'q' }), SHA, true)).toEqual({
      after: 'q',
      beforePath: 'n.ts',
      afterPath: 'n.ts',
    });
    expect(changeRevs(file('d.ts', 'D', { before: 'p^' }), SHA, true)).toEqual({
      before: 'p^',
      beforePath: 'd.ts',
      afterPath: 'd.ts',
    });
  });
});

describe('fileMenuArgsOf: a row payload, checked', () => {
  const payload = {
    webviewSection: 'logFile',
    logTab: 'log',
    repoRoot: '/repo',
    sha: SHA,
    relPath: 'src/a.ts',
    relPaths: ['src/a.ts', 'src/b.ts'],
    rowPaths: ['src/a.ts', 'src/b.ts'],
    grouped: true,
  };

  it('reads what the row says', () => {
    expect(fileMenuArgsOf(payload)).toEqual({
      logTab: 'log',
      repoRoot: '/repo',
      sha: SHA,
      relPath: 'src/a.ts',
      relPaths: ['src/a.ts', 'src/b.ts'],
      rowPaths: ['src/a.ts', 'src/b.ts'],
      grouped: true,
    });
  });

  it('keeps several commits only when there are several', () => {
    expect(fileMenuArgsOf({ ...payload, shas: [SHA, '1234567'] })?.shas).toEqual([SHA, '1234567']);
    expect(fileMenuArgsOf({ ...payload, shas: [SHA] })?.shas).toBeUndefined();
  });

  it('takes the repository row’s `.` as a row, and a flat list as not grouped', () => {
    const args = fileMenuArgsOf({ ...payload, relPath: '.', rowPaths: ['.'], grouped: false });
    expect(args?.relPath).toBe('.');
    expect(args?.rowPaths).toEqual(['.']);
    expect(args?.grouped).toBe(false);
  });

  it('refuses what is not a row’s: no tab, no repository, no commit, no files', () => {
    expect(fileMenuArgsOf(undefined)).toBeUndefined();
    expect(fileMenuArgsOf('src/a.ts')).toBeUndefined();
    expect(fileMenuArgsOf([payload])).toBeUndefined();
    expect(fileMenuArgsOf({ ...payload, logTab: undefined })).toBeUndefined();
    expect(fileMenuArgsOf({ ...payload, repoRoot: '' })).toBeUndefined();
    expect(fileMenuArgsOf({ ...payload, sha: 'HEAD; rm -rf' })).toBeUndefined();
    expect(fileMenuArgsOf({ ...payload, relPaths: [] })).toBeUndefined();
  });

  it('drops a path that would leave the repository, and cleans backslashes', () => {
    const args = fileMenuArgsOf({
      ...payload,
      relPath: '..\\secret',
      relPaths: ['../x', 'C:/abs', 'src\\a.ts'],
      rowPaths: ['../x'],
    });
    expect(args?.relPaths).toEqual(['src/a.ts']);
    expect(args?.relPath).toBe('src/a.ts');
    expect(args?.rowPaths).toEqual(['src/a.ts']);
  });
});

describe('the files acted on', () => {
  it('are the change set’s records, in the payload’s order; a file the set lost is left out', () => {
    const set = [file('a.ts'), file('b.ts', 'A'), file('c.ts', 'D')];
    expect(filesActedOn(set, ['c.ts', 'gone.ts', 'a.ts']).map((f) => f.path)).toEqual(['c.ts', 'a.ts']);
  });
});

describe('Show Diff walks as a click does', () => {
  const set = [file('README.md'), file('src/lib/util.ts'), file('src/app.ts')];

  it('the pane’s order: folders first when grouped, git’s order when flat', () => {
    expect(paneOrder(set, true)).toEqual(['src/lib/util.ts', 'src/app.ts', 'README.md']);
    expect(paneOrder(set, false)).toEqual(['README.md', 'src/lib/util.ts', 'src/app.ts']);
  });

  it('one file: every file, opened at it', () => {
    expect(showDiffWalk({ relPath: 'src/app.ts', relPaths: ['src/app.ts'] }, paneOrder(set, true))).toEqual({
      files: ['src/lib/util.ts', 'src/app.ts', 'README.md'],
      start: 'src/app.ts',
    });
  });

  it('several: just those, opened at the row clicked, or a folder row’s first file', () => {
    const acted = ['src/lib/util.ts', 'src/app.ts'];
    expect(showDiffWalk({ relPath: 'src/app.ts', relPaths: acted }, [])).toEqual({ files: acted, start: 'src/app.ts' });
    expect(showDiffWalk({ relPath: 'src', relPaths: acted }, [])).toEqual({ files: acted, start: 'src/lib/util.ts' });
  });
});

describe('the diffs Cherry-Pick, Revert and Create Patch run', () => {
  it('one commit: one diff from its parent, a rename’s two paths together', () => {
    const groups = diffGroups(
      [file('a.ts'), file('new.ts', 'R090', { origPath: 'old.ts' })],
      SHA,
      false,
      EMPTY,
    );
    expect(groups).toEqual([{ before: `${SHA}^`, after: SHA, files: [['a.ts'], ['old.ts', 'new.ts']] }]);
  });

  it('a missing end is the empty tree: an added file, a deleted one', () => {
    const groups = diffGroups([file('n.ts', 'A'), file('d.ts', 'D'), file('m.ts')], SHA, false, EMPTY);
    expect(groups).toEqual([
      { before: EMPTY, after: SHA, files: [['n.ts']] },
      { before: `${SHA}^`, after: EMPTY, files: [['d.ts']] },
      { before: `${SHA}^`, after: SHA, files: [['m.ts']] },
    ]);
  });

  it('several commits: one diff per pair of ends', () => {
    const groups = diffGroups(
      [
        file('a.ts', 'M', { before: 'p^', after: 'q' }),
        file('b.ts', 'M', { before: 'p^', after: 'q' }),
        file('n.ts', 'A', { after: 'r' }),
      ],
      SHA,
      true,
      EMPTY,
    );
    expect(groups).toEqual([
      { before: 'p^', after: 'q', files: [['a.ts'], ['b.ts']] },
      { before: EMPTY, after: 'r', files: [['n.ts']] },
    ]);
  });

  it('a long list goes in slices of 200 paths, never parting a rename', () => {
    const files = Array.from({ length: 199 }, (_, i) => [`f${i}.ts`]);
    files.push(['old.ts', 'new.ts'], ['last.ts']);
    const slices = diffPathSlices({ before: 'a', after: 'b', files });
    expect(slices.map((s) => s.length)).toEqual([199, 3]);
    expect(slices[1]).toEqual(['old.ts', 'new.ts', 'last.ts']);
    expect(diffPathSlices({ before: 'a', after: 'b', files: [['x'], ['y']] }, 1)).toEqual([['x'], ['y']]);
  });
});

describe('Get from Revision', () => {
  it('restores each file from its after end, grouped by revision; a deleted file is skipped', () => {
    expect(restoreGroups([file('a.ts'), file('new.ts', 'R100', { origPath: 'old.ts' }), file('d.ts', 'D')], SHA, false)).toEqual({
      groups: [{ rev: SHA, paths: ['a.ts', 'new.ts'] }],
      skipped: ['d.ts'],
    });
    expect(
      restoreGroups([file('a.ts', 'M', { before: 'p^', after: 'q' }), file('b.ts', 'A', { after: 'r' })], SHA, true),
    ).toEqual({
      groups: [
        { rev: 'q', paths: ['a.ts'] },
        { rev: 'r', paths: ['b.ts'] },
      ],
      skipped: [],
    });
  });
});

describe('titles and copied text', () => {
  it('a revision reads as seven characters, a parent keeping its ^', () => {
    expect(shortRev(SHA)).toBe('abcdef1');
    expect(shortRev(`${SHA}^`)).toBe('abcdef1^');
  });

  it('Copy Relative Path uses VS Code’s separator setting, `auto` meaning the system’s', () => {
    expect(relativePathText('src/a.ts', 'auto', 'win32')).toBe('src\\a.ts');
    expect(relativePathText('src/a.ts', undefined, 'linux')).toBe('src/a.ts');
    expect(relativePathText('src\\a.ts', '/', 'win32')).toBe('src/a.ts');
    expect(relativePathText('src/a.ts', '\\', 'darwin')).toBe('src\\a.ts');
  });

  it('several paths go one a line, as VS Code joins them', () => {
    expect(joinCopiedPaths(['a', 'b'], 'win32')).toBe('a\r\nb');
    expect(joinCopiedPaths(['a', 'b'], 'linux')).toBe('a\nb');
  });
});

describe('relativeWithin: a workspace folder spelled otherwise than the root', () => {
  it('gives the path below the real folder that holds it (macOS /var -> /private/var)', () => {
    const folders = ['/private/var/folders/x/ws'];
    expect(relativeWithin('/private/var/folders/x/ws/efm/cp2/z.txt', folders, path.posix)).toBe('efm/cp2/z.txt');
    expect(relativeWithin('/private/var/folders/x/ws/efm/cp2', folders, path.posix)).toBe('efm/cp2');
  });

  it('matches a Windows folder whatever the case of its drive letter', () => {
    const folders = ['C:\\Users\\runneradmin\\Temp\\ws'];
    expect(relativeWithin('c:\\Users\\runneradmin\\Temp\\ws\\efm\\z.txt', folders, path.win32)).toBe('efm\\z.txt');
  });

  it('takes the innermost folder holding it, as VS Code does, and none outside every folder', () => {
    expect(relativeWithin('/w/a/src/x.ts', ['/v', '/w', '/w/a'], path.posix)).toBe('src/x.ts');
    expect(relativeWithin('/w/a/src/x.ts', ['/w/a', '/w'], path.posix)).toBe('src/x.ts');
    expect(relativeWithin('/elsewhere/x.ts', ['/w/a'], path.posix)).toBeUndefined();
    expect(relativeWithin('/w/ab/x.ts', ['/w/a'], path.posix)).toBeUndefined();
    expect(relativeWithin('D:\\x.ts', ['C:\\w'], path.win32)).toBeUndefined();
  });

  it('gives none for the folder itself, which VS Code answers as it always has', () => {
    expect(relativeWithin('/w/a', ['/w/a'], path.posix)).toBeUndefined();
  });

  it('keeps a name that merely starts with two dots', () => {
    expect(relativeWithin('/w/a/..hidden/x', ['/w/a'], path.posix)).toBe('..hidden/x');
  });
});
