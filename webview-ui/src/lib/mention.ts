/**
 * An `@` typed in a filter: it opens a list to pick from, and what follows it
 * narrows the list. The Branches panel's picks repositories (POST-P14co), the
 * History panel's authors (POST-P14eu). Pure.
 */

/** The `@` the caret is after, and what was typed since: the picker's query. */
export interface Mention {
  /** Where the `@` is. */
  readonly start: number;
  /** Just past what was typed after it: the caret. */
  readonly end: number;
  /** What follows the `@`, up to the caret. */
  readonly query: string;
}

/**
 * The mention the caret is in: from an `@` that starts the text or follows a
 * space, up to the caret. A name can hold spaces (`local - Copy`, `Ana Lee`), so
 * the mention runs on over them; it ends where the caret is, and the picker
 * takes it out of the filter when it closes. An `@` inside a word (`user@host`)
 * is part of what is searched for.
 */
export function mentionAt(text: string, caret: number | null | undefined): Mention | undefined {
  const end = Math.max(0, Math.min(caret ?? text.length, text.length));
  for (let at = end - 1; at >= 0; at--) {
    if (text[at] !== '@') continue;
    if (at > 0 && !/\s/u.test(text[at - 1]!)) continue;
    return { start: at, end, query: text.slice(at + 1, end) };
  }
  return undefined;
}

/** The filter's text without the mention: what is searched for. */
export function withoutMention(text: string, mention: Mention | undefined): string {
  return mention === undefined ? text : text.slice(0, mention.start) + text.slice(mention.end);
}
