import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOG_FILE_COMMANDS } from '../../../src/log/fileMenu';

interface MenuEntry {
  command: string;
  when?: string;
  group?: string;
}
interface Command {
  command: string;
  title: string;
  enablement?: string;
}

const root = path.resolve(__dirname, '../../..');
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  contributes: { commands: Command[]; menus: Record<string, MenuEntry[]> };
};
const nls = JSON.parse(readFileSync(path.join(root, 'package.nls.json'), 'utf8')) as Record<string, string>;

function titleOf(command: string): string {
  const raw = manifest.contributes.commands.find((c) => c.command === command)?.title ?? '';
  const key = /^%(.+)%$/u.exec(raw)?.[1];
  return key !== undefined ? (nls[key] ?? raw) : raw;
}

/**
 * Evaluates the `when` forms these entries use against a row's context keys
 * and the window's (`webviewId`, `isWindows`, `geet.canRevealInOS`).
 */
function holds(expr: string | undefined, keys: Record<string, unknown>): boolean {
  if (expr === undefined) return true;
  return expr.split('&&').every((part) => {
    const term = part.trim();
    const regex = /^([\w.]+) =~ \/(.+)\/$/u.exec(term);
    if (regex) {
      const value = keys[regex[1]!];
      return new RegExp(regex[2]!, 'u').test(typeof value === 'string' ? value : '');
    }
    const text = /^([\w.]+) (==|!=) '([^']*)'$/u.exec(term);
    if (text) return (keys[text[1]!] === text[3]) === (text[2] === '==');
    if (term.startsWith('!')) return keys[term.slice(1)] !== true;
    return keys[term] === true;
  });
}

// The rows' entries name their section as `== 'logFile'` or as the regex
// `=~ /^log(File|Folder)$/`; a later key such as `geet.logFileDeleted` is not
// the section.
const entries = manifest.contributes.menus['webview/context']!.filter((m) =>
  /webviewSection (==|=~) [^&]*log(File|Folder|\(File\|Folder\))/u.test(m.when ?? ''),
);
const sorted = [...entries].sort((a, b) => {
  const [ga, oa] = (a.group ?? '').split('@');
  const [gb, ob] = (b.group ?? '').split('@');
  return (ga ?? '').localeCompare(gb ?? '') || Number(oa) - Number(ob);
});

/** A local Windows window, unless a test says otherwise. */
const WINDOW = { webviewId: 'geet.log', isWindows: true, 'geet.canRevealInOS': true };

/** The menu a row shows: each item's title, `—` between groups. */
function menuFor(row: Record<string, unknown>, window: Record<string, unknown> = WINDOW): string[] {
  const keys = { ...window, ...row };
  const out: string[] = [];
  let lastGroup: string | undefined;
  for (const entry of sorted) {
    if (!holds(entry.when, keys)) continue;
    const group = (entry.group ?? '').split('@')[0];
    if (lastGroup !== undefined && group !== lastGroup) out.push('—');
    lastGroup = group;
    out.push(titleOf(entry.command));
  }
  return out;
}

const FILE = { webviewSection: 'logFile', 'geet.logHasAfter': true, 'geet.logHasBefore': true, 'geet.logOneFile': true };

describe('the log’s Changed Files row menu (POST-P14eb)', () => {
  it('on a changed file: the owner’s menu, in the owner’s order', () => {
    expect(menuFor(FILE)).toEqual([
      'Show Diff',
      'Open File',
      'Show File at Revision',
      '—',
      'Compare with Local',
      'Compare Before with Local',
      '—',
      'Reveal in File Explorer',
      'Reveal in Explorer View',
      '—',
      'Copy Path',
      'Copy Relative Path',
      '—',
      'Cherry-Pick Selected Changes',
      'Revert Selected Changes',
      'Get from Revision…',
      'Create Patch…',
      '—',
      'History Up to Here',
    ]);
  });

  it('on an added file: nothing reads the side before it', () => {
    const menu = menuFor({ ...FILE, 'geet.logHasBefore': undefined });
    expect(menu).not.toContain('Compare Before with Local');
    expect(menu).toContain('Compare with Local');
  });

  it('on a deleted file: nothing reads the side after it, and Reveal shows the folder it was in', () => {
    const menu = menuFor({
      webviewSection: 'logFile',
      'geet.logHasBefore': true,
      'geet.logOneFile': true,
      'geet.logFileDeleted': true,
    });
    expect(menu).toEqual([
      'Show Diff',
      '—',
      'Compare Before with Local',
      '—',
      'Reveal Folder in File Explorer',
      'Reveal Folder in Explorer View',
      '—',
      'Copy Path',
      'Copy Relative Path',
      '—',
      'Cherry-Pick Selected Changes',
      'Revert Selected Changes',
      'Create Patch…',
      '—',
      'History Up to Here',
    ]);
  });

  it('on several files: History Up to Here goes, it follows one file', () => {
    expect(menuFor({ ...FILE, 'geet.logOneFile': undefined })).not.toContain('History Up to Here');
  });

  it('on a folder or the repository row: its files’ changes, the folder’s Reveal and Copy Path, no single-file items', () => {
    expect(menuFor({ webviewSection: 'logFolder', 'geet.logHasAfter': true, 'geet.logHasBefore': true })).toEqual([
      'Show Diff',
      '—',
      'Compare with Local',
      'Compare Before with Local',
      '—',
      'Reveal in File Explorer',
      'Reveal in Explorer View',
      '—',
      'Copy Path',
      'Copy Relative Path',
      '—',
      'Cherry-Pick Selected Changes',
      'Revert Selected Changes',
      'Get from Revision…',
      'Create Patch…',
    ]);
  });

  it('the OS item is named as on each system, and left out of a remote window', () => {
    expect(menuFor(FILE, { webviewId: 'geet.log', isMac: true, 'geet.canRevealInOS': true })).toContain(
      'Reveal in Finder',
    );
    expect(menuFor(FILE, { webviewId: 'geet.log', isLinux: true, 'geet.canRevealInOS': true })).toContain(
      'Open Containing Folder',
    );
    const remote = menuFor(FILE, { webviewId: 'geet.log', isWindows: true });
    expect(remote).not.toContain('Reveal in File Explorer');
    expect(remote).toContain('Reveal in Explorer View');
  });

  it('shows nowhere else: not on a commit row, not in the Commit window', () => {
    expect(menuFor({ webviewSection: 'commit' })).toEqual([]);
    for (const webviewId of ['geet.commit', 'geet.branches', 'geetxlog', 'geet.log2']) {
      expect(menuFor(FILE, { webviewId, isWindows: true, 'geet.canRevealInOS': true }), webviewId).toEqual([]);
    }
  });

  it('every entry names the row’s own view, the Log’s or the History panel’s', () => {
    for (const m of entries) {
      const both = /^webviewId =~ \/\^geet\\\.\(log\|branchHistory\)\$\/ && /u.test(m.when ?? '');
      expect(both || m.command === 'geet.branchHistory.revealInLog', `${m.command}: ${m.when}`).toBe(true);
    }
  });

  it('every item’s command is declared and kept out of the Command Palette: each needs a row', () => {
    const palette = manifest.contributes.menus['commandPalette']!;
    for (const command of Object.values(LOG_FILE_COMMANDS)) {
      expect(titleOf(command), command).not.toBe('');
      expect(palette.find((m) => m.command === command)?.when, command).toBe('false');
      expect(entries.some((m) => m.command === command), command).toBe(true);
    }
  });
});

describe('the History panel’s menu on a file under a commit (POST-P14fd)', () => {
  const PANEL = { ...WINDOW, webviewId: 'geet.branchHistory' };
  const inLog = menuFor(FILE);

  it('is the Log’s, item for item and in its order, after Show in Log', () => {
    expect(menuFor(FILE, PANEL)).toEqual(['Show in Log', '—', ...inLog]);
  });

  it('on a commit the branch checked out has: without Cherry-Pick, which would change nothing', () => {
    expect(menuFor({ ...FILE, 'geet.logInBranch': true }, PANEL)).toEqual([
      'Show in Log',
      '—',
      ...inLog.filter((title) => title !== 'Cherry-Pick Selected Changes'),
    ]);
  });

  it('on an added and on a deleted file: as in the Log', () => {
    const added = { ...FILE, 'geet.logHasBefore': undefined };
    expect(menuFor(added, PANEL)).toEqual(['Show in Log', '—', ...menuFor(added)]);
    const deleted = { ...FILE, 'geet.logHasAfter': undefined, 'geet.logFileDeleted': true };
    expect(menuFor(deleted, PANEL)).toEqual(['Show in Log', '—', ...menuFor(deleted)]);
    expect(menuFor(deleted, PANEL)).toContain('Reveal Folder in File Explorer');
  });

  it('Show in Log is not in the Log’s own', () => {
    expect(inLog).not.toContain('Show in Log');
  });
});
