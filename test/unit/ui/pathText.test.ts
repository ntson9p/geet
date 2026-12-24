/** Copy Path and Copy Relative Path: what goes on the clipboard (POST-P14eb, POST-P14eo). */
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { joinCopiedPaths, relativePathText, relativeWithin } from '../../../src/ui/pathText';

describe('copied text', () => {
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
