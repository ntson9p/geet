/**
 * POST-P14eu — the History panel's filter, worked out: what is searched for,
 * which part of a message matched, and the author list's rows. Pure, so it is
 * unit-tested; `FilterBar.tsx` draws it.
 */
import type { HistoryAuthorDto, HistoryCommitDto, HistoryFilterDto } from '../../../src/shared/protocol';
import { matchRanges, queryTokens } from '../branches/model';

export type Range = readonly [number, number];
export type PickedAuthor = HistoryFilterDto['authors'][number];

export const NO_FILTER: HistoryFilterDto = { text: '', regex: false, matchCase: false, authors: [] };

/**
 * What the host is asked for, or undefined when nothing is filtered. The spaces
 * around plain words are not searched for; a regular expression's are its own.
 */
export function wantedFilter(f: HistoryFilterDto): HistoryFilterDto | undefined {
  const text = f.regex ? f.text : f.text.trim();
  if (text.length === 0) return f.authors.length === 0 ? undefined : { ...NO_FILTER, authors: f.authors };
  return { ...f, text };
}

/** The same for two filters that find the same commits; `''` for none. */
export function filterKey(f: HistoryFilterDto): string {
  const wanted = wantedFilter(f);
  if (wanted === undefined) return '';
  const { text, regex, matchCase, authors } = wanted;
  return JSON.stringify([text, regex, matchCase, authors.map((a) => a.name).sort()]);
}

// ---------------------------------------------------------------------------
// What matched
// ---------------------------------------------------------------------------

/** Longest line looked at for marks: a pattern that backtracks costs with the length. */
const LINE_MAX = 500;
const MARKS_MAX = 50;

/**
 * Finds the filter's words in a line, to mark them. git decided what matches;
 * a pattern this engine reads differently, or not at all, only goes unmarked.
 */
export function textMatcher(f: HistoryFilterDto | undefined): (line: string) => Range[] {
  if (f === undefined || f.text.length === 0) return () => [];
  const source = f.regex ? f.text : f.text.replace(/[\\^$.|?*+()[\]{}/-]/gu, '\\$&');
  let re: RegExp | undefined;
  for (const flags of f.matchCase ? ['gu', 'g'] : ['giu', 'gi']) {
    try {
      re = new RegExp(source, flags);
      break;
    } catch {
      // `u` refuses some escapes that a pattern without it may have.
    }
  }
  if (re === undefined) return () => [];
  const pattern = re;
  return (line) => {
    const out: Range[] = [];
    for (const m of line.slice(0, LINE_MAX).matchAll(pattern)) {
      if (m[0].length > 0) out.push([m.index, m.index + m[0].length]);
      if (out.length >= MARKS_MAX) break;
    }
    return out;
  };
}

/** What a row shows of the line that matched, when its subject does not. */
export interface FoundLine {
  readonly text: string;
  readonly ranges: readonly Range[];
}

/** How much of a line stands before the match, so a narrow row still shows it. */
const LEAD = 16;

/** The first line of a message's body that matches, cut to begin near the match. */
export function foundLine(commit: HistoryCommitDto, match: (line: string) => Range[]): FoundLine | undefined {
  if (commit.body === undefined || match(commit.subject).length > 0) return undefined;
  for (const raw of commit.body.split('\n')) {
    const line = raw.trim();
    const ranges = match(line);
    const first = ranges[0];
    if (first === undefined) continue;
    if (first[0] <= LEAD) return { text: line, ranges };
    // From a word's start, if there is one close by.
    const from = first[0] - LEAD;
    const space = line.indexOf(' ', from);
    const cut = space !== -1 && space < first[0] ? space + 1 : from;
    return { text: `…${line.slice(cut)}`, ranges: ranges.map(([a, b]) => [a - cut + 1, b - cut + 1]) };
  }
  return undefined;
}

/** `text` in pieces, marked and not, in order. */
export function pieces(text: string, ranges: readonly Range[]): Array<{ readonly text: string; readonly marked: boolean }> {
  const out: Array<{ text: string; marked: boolean }> = [];
  let at = 0;
  for (const [a, b] of ranges) {
    if (a > at) out.push({ text: text.slice(at, a), marked: false });
    if (b > a) out.push({ text: text.slice(a, b), marked: true });
    at = Math.max(at, b);
  }
  if (at < text.length) out.push({ text: text.slice(at), marked: false });
  return out;
}

/** `1 found`, `12 found`, `100+ found` while more are to be read. */
export function countText(count: number, more: boolean): string {
  return `${count}${more ? '+' : ''} found`;
}

/** The list's words when nothing matched. `@bbo`, typed for an author, is said to be none. */
export function noMatchText(f: HistoryFilterDto): string {
  const text = f.text.trim();
  if (!f.regex && /^@\S/u.test(text) && f.authors.length === 0) return `No author or message has “${text}”`;
  return 'No commits match';
}

// ---------------------------------------------------------------------------
// The author list
// ---------------------------------------------------------------------------

export interface AuthorRow {
  readonly author: HistoryAuthorDto;
  readonly ticked: boolean;
  /** Marked ranges of the name, for what was typed after the `@`. */
  readonly highlights: readonly Range[];
}

/** Most rows drawn: a long list is for typing in, not for scrolling. */
export const AUTHOR_ROWS_MAX = 100;

const samePerson = (a: PickedAuthor, b: PickedAuthor): boolean => a.name === b.name;

/** The authors whose name or address has every word typed after the `@`, those by name first. */
export function authorRows(
  authors: readonly HistoryAuthorDto[],
  picked: readonly PickedAuthor[],
  query: string,
): AuthorRow[] {
  const tokens = queryTokens(query);
  const byName: AuthorRow[] = [];
  const byAddress: AuthorRow[] = [];
  for (const author of authors) {
    const ticked = picked.some((p) => samePerson(p, author));
    const highlights = matchRanges(author.name, tokens);
    if (highlights !== undefined) byName.push({ author, ticked, highlights });
    else if (matchRanges(`${author.name} ${author.emails.join(' ')}`, tokens) !== undefined) {
      byAddress.push({ author, ticked, highlights: [] });
    }
  }
  return [...byName, ...byAddress];
}

/** The authors picked once `author`'s box is ticked or unticked. */
export function authorToggled(picked: readonly PickedAuthor[], author: PickedAuthor): PickedAuthor[] {
  return picked.some((p) => samePerson(p, author))
    ? picked.filter((p) => !samePerson(p, author))
    : [...picked, { name: author.name, emails: author.emails }];
}
