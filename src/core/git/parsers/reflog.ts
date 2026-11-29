/**
 * Reflog checkout extraction: the branch switches HEAD's reflog records, which
 * say when each branch was last used (P2; POST-P14do).
 *
 * POST-P14do: the time is the reflog entry's own, when HEAD moved. It was the
 * commit's author date (`%at`), so switching to a branch whose last commit was
 * a week old counted as a switch a week ago. `%gd` under `--date=unix` is the
 * entry's selector with its time, `HEAD@{1732870000}`.
 */

/** `git reflog` arguments for `parseReflog`: each entry's time and subject. */
export const REFLOG_ARGS: readonly string[] = ['--date=unix', '--format=%gd%x00%gs%x1e'];

/**
 * Only the branch switches, so a count of entries reaches back over switches
 * alone, not commits and resets between them. A plain pattern: git reads it as
 * a regular expression of whatever kind `grep.patternType` says, and it has no
 * character any kind treats specially.
 */
export const CHECKOUT_GREP = '--grep-reflog=checkout: moving from ';

export const REFLOG_RECORD_SEPARATOR = '\x1e';

export interface ReflogEntry {
  /** Unix seconds. */
  time: number;
  subject: string;
}

export interface CheckoutEvent {
  from: string;
  to: string;
  /** Unix seconds. */
  time: number;
}

/**
 * The entry's time: the number in its selector, `HEAD@{1732870000}`, or a bare
 * number (what the format said before POST-P14do).
 */
function timeOf(field: string): number {
  const selector = /@\{(\d+)\}$/.exec(field);
  return Number.parseInt(selector ? (selector[1] as string) : field, 10);
}

export function parseReflog(output: string): ReflogEntry[] {
  const entries: ReflogEntry[] = [];
  for (const frameRaw of output.split(REFLOG_RECORD_SEPARATOR)) {
    const frame = frameRaw.startsWith('\n') ? frameRaw.slice(1) : frameRaw;
    if (frame.length === 0) continue;
    const nul = frame.indexOf('\0');
    if (nul === -1) continue;
    const time = timeOf(frame.slice(0, nul));
    if (!Number.isFinite(time)) continue;
    entries.push({ time, subject: frame.slice(nul + 1) });
  }
  return entries;
}

// Branch names cannot contain spaces, so anchoring the target at the last
// token is unambiguous even though the source is matched greedily.
const CHECKOUT = /^checkout: moving from (.+) to (\S+)$/;

export function parseCheckoutEvents(output: string): CheckoutEvent[] {
  const events: CheckoutEvent[] = [];
  for (const { time, subject } of parseReflog(output)) {
    const m = CHECKOUT.exec(subject);
    if (m) {
      events.push({ from: m[1] as string, to: m[2] as string, time });
    }
  }
  return events;
}
