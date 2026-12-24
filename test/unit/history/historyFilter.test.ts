/**
 * POST-P14eu — the History panel's filter: what is taken from the page, what git
 * is asked, and what its answers say. Against real git in historyReader.test.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  extendedPattern,
  filteredArgs,
  filteredCountArgs,
  historyFilterArgs,
  lacksPerl,
  parseAuthors,
  readHistoryFilter,
  refusalOf,
} from '../../../src/history/historyFilter';
import { parseHistoryRows } from '../../../src/history/historyModel';
import type { HistoryFilterDto } from '../../../src/shared/protocol';

const SHA = 'a'.repeat(40);
const filter = (extra: Partial<HistoryFilterDto> = {}): HistoryFilterDto => ({
  text: '',
  regex: false,
  matchCase: false,
  authors: [],
  ...extra,
});
const ana = { name: 'Ana', emails: ['ana@example.invalid', 'ana@home.invalid'] };
const bot = { name: 'dependabot[bot]', emails: ['49+dependabot[bot]@users.invalid'] };

describe('readHistoryFilter', () => {
  it('is none when nothing is filtered', () => {
    for (const raw of [undefined, null, 'fix', {}, filter(), filter({ text: '   ' }), filter({ matchCase: true, regex: true })]) {
      expect(readHistoryFilter(raw)).toBeUndefined();
    }
  });

  it('trims plain words, and leaves an expression its spaces', () => {
    expect(readHistoryFilter(filter({ text: ' fix login ' }))?.text).toBe('fix login');
    expect(readHistoryFilter(filter({ text: 'fix ', regex: true }))?.text).toBe('fix ');
  });

  it('is one pattern whatever was pasted: git would take each line as its own', () => {
    expect(readHistoryFilter(filter({ text: 'a\r\nb\0c' }))?.text).toBe('a bc');
  });

  it('keeps the authors that are some, and drops the rest', () => {
    const read = readHistoryFilter({ text: '', authors: [ana, { name: 'x' }, null, { name: 'y', emails: [3] }] });
    expect(read?.authors).toEqual([ana]);
  });
});

describe('historyFilterArgs', () => {
  it('looks for plain words as they are, whatever their case unless told', () => {
    const args = historyFilterArgs(filter({ text: 'a.b (#3)' }), true);
    expect(args).toContain('--fixed-strings');
    expect(args).toContain('--regexp-ignore-case');
    expect(args).toContain('--grep=a.b (#3)');
    expect(historyFilterArgs(filter({ text: 'a', matchCase: true }), true)).not.toContain('--regexp-ignore-case');
  });

  it('asks for any of the authors, by every address each has, literally', () => {
    const args = historyFilterArgs(filter({ authors: [ana, bot] }), true);
    expect(args).toContain('--fixed-strings');
    expect(args.filter((a) => a.startsWith('--author='))).toEqual([
      '--author=Ana <ana@example.invalid>',
      '--author=Ana <ana@home.invalid>',
      '--author=dependabot[bot] <49+dependabot[bot]@users.invalid>',
    ]);
  });

  it('beside an expression, writes the authors as one: brackets and dots are theirs', () => {
    const args = historyFilterArgs(filter({ text: 'JIRA-\\d+', regex: true, authors: [bot] }), true);
    expect(args).toContain('--perl-regexp');
    expect(args).toContain('--grep=JIRA-\\d+');
    expect(args).toContain('--author=dependabot\\[bot\\] <49\\+dependabot\\[bot\\]@users\\.invalid>');
  });

  it('without Perl expressions in git, writes digits as an extended one has them', () => {
    const args = historyFilterArgs(filter({ text: 'JIRA-\\d+', regex: true }), false);
    expect(args).toContain('--extended-regexp');
    expect(args).toContain('--grep=JIRA-[0-9]+');
    expect(extendedPattern('[\\d.]+\\D\\.\\\\d')).toBe('[0-9.]+[^0-9]\\.\\\\d');
  });
});

describe('filteredArgs', () => {
  const opts = { not: ['b'.repeat(40)], count: 101, skip: 0, noMerges: false, perl: true };

  it("goes through the whole history in git's own order, inside merges too", () => {
    const args = filteredArgs([SHA], { ...opts, filter: filter({ text: 'x' }) });
    expect(args).not.toContain('--topo-order');
    expect(args).not.toContain('--first-parent');
    expect(args).not.toContain('--no-merges');
    expect(args.slice(-3)).toEqual([SHA, `^${'b'.repeat(40)}`, '--']);
    expect(filteredArgs([SHA], { ...opts, noMerges: true, skip: 100, filter: filter({ text: 'x' }) })).toEqual(
      expect.arrayContaining(['--no-merges', '--skip=100']),
    );
  });

  it('reads the rest of a message only while its words are looked for', () => {
    const format = (f: HistoryFilterDto): string | undefined =>
      filteredArgs([SHA], { ...opts, filter: f }).find((a) => a.startsWith('--format='));
    expect(format(filter({ text: 'x' }))).toMatch(/%s%x00%b%x1e$/u);
    expect(format(filter({ authors: [ana] }))).toMatch(/%s%x1e$/u);
    // Named as the author list names them.
    expect(format(filter({ authors: [ana] }))).toContain('%aN%x00%aE');
  });

  it('counts with the same filter', () => {
    const args = filteredCountArgs([SHA], { ...opts, filter: filter({ text: 'x', authors: [ana] }) });
    expect(args).toEqual(expect.arrayContaining(['--format=%H', '--grep=x', '--author=Ana <ana@example.invalid>']));
  });

  it("its rows hold the message's body, when there is one", () => {
    const row = (n: string, body: string): string => [n.repeat(40), '', 'Ana', 'a@x', '5', '', 'Fix', body].join('\0') + '\x1e\n';
    const rows = parseHistoryRows(row('a', 'Closes #3.\n\nMore\n') + row('b', ''), new Set(), true);
    expect(rows.map((r) => [r.subject, r.body])).toEqual([
      ['Fix', 'Closes #3.\n\nMore'],
      ['Fix', undefined],
    ]);
  });
});

describe("git's refusals", () => {
  const regex = filter({ text: 'a(', regex: true });
  it('says why an expression is none, without the command line', () => {
    expect(refusalOf("fatal: command line, 'a(': missing closing parenthesis\n", regex)).toBe('missing closing parenthesis');
    expect(refusalOf("fatal: command line, 'a(': Unmatched ( or \\(\n", regex)).toBe('Unmatched ( or \\(');
  });
  it('is no refusal when git failed for another reason, or no expression was given', () => {
    expect(refusalOf("fatal: bad object x\n", regex)).toBeUndefined();
    expect(refusalOf("fatal: command line, 'a(': x\n", filter({ text: 'a(' }))).toBeUndefined();
  });
  it('knows a git without Perl expressions', () => {
    expect(lacksPerl('fatal: cannot use Perl-compatible regexes when not compiled with USE_LIBPCRE')).toBe(true);
    expect(lacksPerl("fatal: command line, 'a(': missing closing parenthesis")).toBe(false);
  });
});

describe('parseAuthors', () => {
  const out = [
    '   120\tAna <ana@example.invalid>',
    '    30\tBo <bo@example.invalid>',
    '    12\tAna <ana@home.invalid>',
    '     3\tdependabot[bot] <49+dependabot[bot]@users.invalid>',
    '     1\t <nobody@example.invalid>',
    '',
  ].join('\n');

  it('is one a name, with every address, by how much they committed', () => {
    expect(parseAuthors(out, {})).toEqual([
      { name: 'Ana', emails: ['ana@example.invalid', 'ana@home.invalid'], commits: 132 },
      { name: 'Bo', emails: ['bo@example.invalid'], commits: 30 },
      { name: 'dependabot[bot]', emails: ['49+dependabot[bot]@users.invalid'], commits: 3 },
      { name: '', emails: ['nobody@example.invalid'], commits: 1 },
    ]);
  });

  it('puts you first: by your address, else by your name', () => {
    expect(parseAuthors(out, { email: 'BO@example.invalid\n', name: 'Ana' })[0]).toMatchObject({ name: 'Bo', me: true });
    expect(parseAuthors(out, { email: 'new@example.invalid', name: 'Bo\n' })[0]).toMatchObject({ name: 'Bo', me: true });
    expect(parseAuthors(out, { name: '\n' }).some((a) => a.me === true)).toBe(false);
  });
});
