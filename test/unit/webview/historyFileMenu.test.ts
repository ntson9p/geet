/** POST-P14fd — what a file under a commit in the History panel hands its menu. */
import { describe, expect, it } from 'vitest';
import type { CommitFileDto, HistoryCommitDto, HistoryStateDto } from '../../../src/shared/protocol';
import { fileMenuArgsOf } from '../../../src/log/fileMenu';
import { commitsToAsk, historyFileContext, type FileRow } from '../../../webview-ui/src/history/fileMenu';
import { buildRows, commitId, INCOMING_ID, type Loaded } from '../../../webview-ui/src/history/model';

const S = (n: number): string => n.toString(16).padStart(40, '0');
const FILES: CommitFileDto[] = [
  { status: 'M', path: 'src/login.ts' },
  { status: 'A', path: 'docs/notes.md' },
  { status: 'D', path: 'gone.txt' },
  { status: 'R090', path: 'src/new.ts', origPath: 'src/old.ts' },
];
const row = (file: CommitFileDto): FileRow => ({
  kind: 'file',
  id: 'f',
  depth: 1,
  sha: S(1),
  file,
  files: FILES,
  parent: commitId(S(1)),
});

describe('historyFileContext', () => {
  it('is a Changed Files row’s payload for that one file, with no Log tab', () => {
    expect(historyFileContext(row(FILES[0]!), '/web', false)).toEqual({
      preventDefaultContextMenuItems: true,
      webviewSection: 'logFile',
      inHistory: true,
      repoRoot: '/web',
      sha: S(1),
      relPath: 'src/login.ts',
      relPaths: ['src/login.ts'],
      rowPaths: ['src/login.ts'],
      grouped: false,
      'geet.logHasAfter': true,
      'geet.logHasBefore': true,
      'geet.logOneFile': true,
    });
  });

  it('says which sides the file has, and that the branch has the commit', () => {
    const added = historyFileContext(row(FILES[1]!), '/web', true);
    expect(added['geet.logHasBefore']).toBeUndefined();
    expect(added['geet.logInBranch']).toBe(true);
    const deleted = historyFileContext(row(FILES[2]!), '/web', false);
    expect(deleted['geet.logHasAfter']).toBeUndefined();
    expect(deleted['geet.logFileDeleted']).toBe(true);
    expect(deleted).not.toHaveProperty('geet.logInBranch');
  });

  it('is what the commands read: a renamed file goes by its new name', () => {
    expect(fileMenuArgsOf(historyFileContext(row(FILES[3]!), '/web', true))).toEqual({
      repoRoot: '/web',
      sha: S(1),
      relPath: 'src/new.ts',
      relPaths: ['src/new.ts'],
      rowPaths: ['src/new.ts'],
      grouped: false,
    });
  });
});

describe('the commits git is asked about', () => {
  const commit = (n: number, parents: string[] = [S(n + 1)]): HistoryCommitDto => ({
    sha: S(n),
    parents,
    subject: `Commit ${n}`,
    author: 'Ana',
    authorEmail: 'a@example.invalid',
    date: 1000 - n,
  });
  const done = <T,>(value: T): Loaded<T> => ({ status: 'done', value });
  const state = { incoming: { count: 2, from: 'origin/x', action: 'pull' }, unpushed: 0 } as unknown as HistoryStateDto;
  // Own commit 1 unfolded; under the incoming row a plain commit, and a merge
  // with a commit of its own unfolded.
  const rows = buildRows({
    state,
    rows: [commit(1), commit(2)],
    more: false,
    expanded: new Set([INCOMING_ID, ...[1, 80, 81, 90].map((n) => commitId(S(n)))]),
    merged: new Map([[S(81), done({ rows: [commit(90)], more: false })]]),
    files: new Map([1, 80, 90].map((n) => [S(n), done(FILES.slice(0, 2))])),
    incoming: done({ rows: [commit(80), commit(81, [S(82), S(90)])], more: false }),
  });

  it('a file under the incoming row says so, however deep', () => {
    expect(rows.flatMap((r) => (r.kind === 'file' ? [[r.sha, r.incoming === true]] : []))).toEqual([
      [S(80), true],
      [S(80), true],
      [S(90), true],
      [S(90), true],
      [S(1), false],
      [S(1), false],
    ]);
  });

  it('the branch checked out: only the incoming ones, once each', () => {
    expect(commitsToAsk(rows, true)).toEqual([S(80), S(90)]);
  });

  it('another branch: every one with files on show', () => {
    expect(commitsToAsk(rows, false)).toEqual([S(80), S(90), S(1)]);
    expect(commitsToAsk([], false)).toEqual([]);
  });
});
