/**
 * POST-P14eu — the History panel's filter: words in the message, authors, or
 * both. Free of `vscode` and of git: what the page sent, checked; what git is
 * asked; what its answers say.
 *
 * Unlike the panel's usual list, a filter looks through the whole history of
 * the branch, inside merges too: a commit is searched for because one does not
 * know where it is. git's own order (`git log`'s, by date) lets it answer as it
 * finds, where a topological one would read everything first.
 *
 * **Which regular expressions:** Perl's, git permitting. `\d` in an extended
 * one is the letter d, so `JIRA-\d+` found nothing and said nothing. A git built
 * without them (Apple's) says so, and is asked again with `extendedPattern`.
 */
import { escapePattern } from '../core/git/patterns';
import type { HistoryAuthorDto, HistoryFilterDto } from '../shared/protocol';
import { HISTORY_FIELDS } from './historyModel';

const TEXT_MAX = 500;
const AUTHORS_MAX = 200;

/** The page's filter, checked; undefined for one that filters nothing. */
export function readHistoryFilter(raw: unknown): HistoryFilterDto | undefined {
  if (raw === null || typeof raw !== 'object') return undefined;
  const f = raw as Partial<Record<keyof HistoryFilterDto, unknown>>;
  const regex = f.regex === true;
  // One pattern: git takes each line of a --grep as one of its own.
  const typed = typeof f.text === 'string' ? clean(f.text).slice(0, TEXT_MAX) : '';
  const text = regex ? typed : typed.trim();
  const authors = (Array.isArray(f.authors) ? f.authors : []).slice(0, AUTHORS_MAX).flatMap((a: unknown) => {
    const { name, emails } = (a ?? {}) as { name?: unknown; emails?: unknown };
    if (typeof name !== 'string' || !Array.isArray(emails)) return [];
    const all = emails.filter((e): e is string => typeof e === 'string').map(clean);
    return all.length > 0 ? [{ name: clean(name), emails: all }] : [];
  });
  if (text.length === 0 && authors.length === 0) return undefined;
  return { text, regex: regex && text.length > 0, matchCase: f.matchCase === true && text.length > 0, authors };
}

function clean(s: string): string {
  return s.replace(/\0/gu, '').replace(/[\r\n]+/gu, ' ');
}

/** The commits to list: the words and the authors, both when both are given; any one of several authors. */
export function historyFilterArgs(filter: HistoryFilterDto, perl: boolean): string[] {
  const { text, regex, matchCase, authors } = filter;
  // One kind of pattern for the words and the authors alike.
  const literal = (s: string): string => (regex ? escapePattern(s) : s);
  return [
    '--use-mailmap',
    regex ? (perl ? '--perl-regexp' : '--extended-regexp') : '--fixed-strings',
    ...(text.length > 0 && !matchCase ? ['--regexp-ignore-case'] : []),
    ...(text.length > 0 ? [`--grep=${regex && !perl ? extendedPattern(text) : text}`] : []),
    ...authors.flatMap((a) => a.emails.map((email) => `--author=${literal(`${a.name} <${email}>`)}`)),
  ];
}

/** A Perl pattern's `\d` and `\D` as an extended one has them. */
export function extendedPattern(pattern: string): string {
  let out = '';
  let inSet = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === '\\' && i + 1 < pattern.length) {
      const next = pattern[++i]!;
      if (next === 'd') out += inSet ? '0-9' : '[0-9]';
      else if (next === 'D' && !inSet) out += '[^0-9]';
      else out += c + next;
      continue;
    }
    if (c === '[' && !inSet) inSet = true;
    else if (c === ']' && inSet) inSet = false;
    out += c;
  }
  return out;
}

export interface FilteredArgs {
  readonly filter: HistoryFilterDto;
  readonly not: readonly string[];
  readonly count: number;
  readonly skip: number;
  readonly noMerges: boolean;
  readonly perl: boolean;
}

/** `git log` for `count` commits that match, newest first, on `revs` and none of `not`. */
export function filteredArgs(revs: readonly string[], o: FilteredArgs): string[] {
  return [
    'log',
    '--decorate=full',
    '--no-color',
    // Names as the author list has them (.mailmap); the body only when words are looked for.
    `--format=${HISTORY_FIELDS.replace('%an', '%aN').replace('%ae', '%aE')}${o.filter.text.length > 0 ? '%x00%b' : ''}%x1e`,
    `--max-count=${o.count}`,
    ...(o.skip > 0 ? [`--skip=${o.skip}`] : []),
    ...(o.noMerges ? ['--no-merges'] : []),
    ...historyFilterArgs(o.filter, o.perl),
    ...revs,
    ...o.not.map((r) => `^${r}`),
    '--',
  ];
}

/** `git log` that prints one line a match, to count them: `rev-list --count` knows no mailmap. */
export function filteredCountArgs(revs: readonly string[], o: Omit<FilteredArgs, 'count' | 'skip'>): string[] {
  return [
    'log',
    '--format=%H',
    ...(o.noMerges ? ['--no-merges'] : []),
    ...historyFilterArgs(o.filter, o.perl),
    ...revs,
    ...o.not.map((r) => `^${r}`),
    '--',
  ];
}

/** Whether git has no Perl regular expressions. */
export function lacksPerl(stderr: string): boolean {
  return /cannot use Perl-compatible regexes/iu.test(stderr);
}

/**
 * Why git would not search for a regular expression, in its words, or undefined
 * for another failure: `fatal: command line, 'a(': missing closing parenthesis`.
 */
export function refusalOf(stderr: string, filter: HistoryFilterDto): string | undefined {
  if (!filter.regex) return undefined;
  const line = /^fatal: command line, (.*)$/mu.exec(stderr)?.[1];
  if (line === undefined) return undefined;
  const why = line.slice(line.lastIndexOf("': ") + 1).replace(/^:?\s*/u, '').trim();
  return why.length > 0 ? why : 'not a regular expression';
}

/**
 * `git shortlog -sne`'s authors, one a name with every address they committed
 * with: you first, then by how much they committed.
 */
export function parseAuthors(
  stdout: string,
  me: { readonly name?: string; readonly email?: string },
): HistoryAuthorDto[] {
  const byName = new Map<string, { name: string; emails: string[]; commits: number }>();
  for (const line of stdout.split(/\r?\n/u)) {
    const m = /^\s*(\d+)\t(.*?)\s*<([^<>]*)>\s*$/u.exec(line);
    if (m === null) continue;
    const name = m[2]!;
    const entry = byName.get(name) ?? { name, emails: [], commits: 0 };
    entry.commits += Number(m[1]);
    entry.emails.push(m[3]!);
    byName.set(name, entry);
  }
  const all = [...byName.values()];
  const email = me.email?.trim().toLowerCase();
  const mine =
    (email !== undefined && email.length > 0
      ? all.find((a) => a.emails.some((e) => e.toLowerCase() === email))
      : undefined) ?? all.find((a) => a.name.length > 0 && a.name === me.name?.trim());
  return all
    .sort((a, b) => Number(b === mine) - Number(a === mine) || b.commits - a.commits || a.name.localeCompare(b.name))
    .map((a) => (a === mine ? { ...a, me: true } : a));
}
