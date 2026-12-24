/**
 * POST-P14eu — the History panel's filter on the page: what it asks for, the
 * marks on what matched, and the author list.
 */
import { describe, expect, it } from 'vitest';
import type { HistoryAuthorDto, HistoryCommitDto, HistoryFilterDto } from '../../../src/shared/protocol';
import {
  authorRows,
  authorToggled,
  countText,
  filterKey,
  foundLine,
  NO_FILTER,
  noMatchText,
  pieces,
  textMatcher,
  wantedFilter,
} from '../../../webview-ui/src/history/filterModel';

const f = (extra: Partial<HistoryFilterDto>): HistoryFilterDto => ({ ...NO_FILTER, ...extra });
const ana: HistoryAuthorDto = { name: 'Ana Lee', emails: ['ana@example.invalid'], commits: 9, me: true };
const bo: HistoryAuthorDto = { name: 'Bo', emails: ['bo@analytics.invalid', 'bo@home.invalid'], commits: 4 };
const commit = (subject: string, body?: string): HistoryCommitDto => ({
  sha: 'a'.repeat(40),
  parents: [],
  subject,
  author: 'Ana',
  authorEmail: 'a@x',
  date: 0,
  ...(body !== undefined ? { body } : {}),
});

describe('what is asked for', () => {
  it('is nothing for an empty field, and for blanks', () => {
    expect(wantedFilter(NO_FILTER)).toBeUndefined();
    expect(wantedFilter(f({ text: '  ', matchCase: true }))).toBeUndefined();
    expect(filterKey(f({ regex: true }))).toBe('');
  });
  it('is the same for filters that find the same: no new search', () => {
    expect(filterKey(f({ text: 'fix ' }))).toBe(filterKey(f({ text: 'fix' })));
    expect(filterKey(f({ authors: [ana, bo] }))).toBe(filterKey(f({ authors: [bo, ana], matchCase: true })));
    expect(filterKey(f({ text: 'fix' }))).not.toBe(filterKey(f({ text: 'fix', matchCase: true })));
    expect(filterKey(f({ text: 'fix', regex: true }))).not.toBe(filterKey(f({ text: 'fix ', regex: true })));
  });
});

describe('textMatcher', () => {
  it('marks plain words as they are, every one of them, whatever their case', () => {
    expect(textMatcher(f({ text: 'fix(' }))('Fix(ui): fix( it')).toEqual([[0, 4], [9, 13]]);
    expect(textMatcher(f({ text: 'fix', matchCase: true }))('Fix fix')).toEqual([[4, 7]]);
    expect(textMatcher(f({ text: 'đăng' }))('Đăng nhập')).toEqual([[0, 4]]);
  });
  it('marks what an expression matched, and nothing for one it cannot read', () => {
    expect(textMatcher(f({ text: 'JIRA-\\d+', regex: true }))('see JIRA-12')).toEqual([[4, 11]]);
    expect(textMatcher(f({ text: '(?i', regex: true }))('see')).toEqual([]);
    expect(textMatcher(f({ text: 'x*', regex: true }))('see')).toEqual([]);
    expect(textMatcher(undefined)('see')).toEqual([]);
  });
});

describe('foundLine: the line of the message that matched', () => {
  const match = textMatcher(f({ text: 'token' }));
  it('is none when the subject matched, or nothing shows why', () => {
    expect(foundLine(commit('Fix token', 'token'), match)).toBeUndefined();
    expect(foundLine(commit('Fix'), match)).toBeUndefined();
    expect(foundLine(commit('Fix', 'other words'), match)).toBeUndefined();
  });
  it('is the first that does, cut to begin near the match', () => {
    expect(foundLine(commit('Fix', 'Why\n\n  The token expired\ntoken'), match)).toEqual({ text: 'The token expired', ranges: [[4, 9]] });
    const far = foundLine(commit('Fix', 'It was found that after a while the token expired'), match)!;
    expect(far.text).toBe('…a while the token expired');
    expect(far.ranges.map(([a, b]) => far.text.slice(a, b))).toEqual(['token']);
  });
});

describe('words', () => {
  it('counts what was found, and says when there is more', () => {
    expect([countText(0, false), countText(12, false), countText(100, true)]).toEqual(['0 found', '12 found', '100+ found']);
  });
  it('says that nobody is called that, for an @ that named no author', () => {
    expect(noMatchText(f({ text: 'fix' }))).toBe('No commits match');
    expect(noMatchText(f({ text: '@bbo' }))).toBe('No author or message has “@bbo”');
  });
  it('cuts a text at its marks', () => {
    expect(pieces('abcd', [[1, 2]])).toEqual([
      { text: 'a', marked: false },
      { text: 'b', marked: true },
      { text: 'cd', marked: false },
    ]);
    expect(pieces('ab', [])).toEqual([{ text: 'ab', marked: false }]);
  });
});

describe('the author list', () => {
  it('is everyone at first, as the host has them, the picked ones ticked', () => {
    const rows = authorRows([ana, bo], [bo], '');
    expect(rows.map((r) => [r.author.name, r.ticked])).toEqual([['Ana Lee', false], ['Bo', true]]);
  });
  it('narrows by name, then by address, each typed word somewhere', () => {
    const rows = authorRows([bo, ana], [], 'ana');
    expect(rows.map((r) => r.author.name)).toEqual(['Ana Lee', 'Bo']);
    expect(rows[0]!.highlights).toEqual([[0, 3]]);
    expect(authorRows([ana, bo], [], 'lee ana').map((r) => r.author.name)).toEqual(['Ana Lee']);
    expect(authorRows([ana, bo], [], 'angular/core')).toEqual([]);
  });
  it('ticks and unticks', () => {
    const one = authorToggled([], ana);
    expect(one).toEqual([{ name: 'Ana Lee', emails: ['ana@example.invalid'] }]);
    expect(authorToggled(authorToggled(one, bo), ana)).toEqual([{ name: 'Bo', emails: bo.emails }]);
  });
});
