/**
 * POST-P14ec: how the Branches popup opens without waiting for git it does
 * not need.
 *
 * It used to show an empty box and wait until every repository's stars and
 * branch switches had been read from git — two processes per repository the
 * first time, one every time after. Twenty repositories meant twenty git
 * processes at once, each slowed by the others: about three seconds of empty
 * box on every opening, on a drive where git starts slowly.
 *
 * Now it waits only for what its rows show (`gitReadFor`), the reflog is read
 * again only after it changed (`RefService`), the other repositories are read
 * behind the first paint, a few at a time (`readInTurn`), and the popup shows
 * when its list is ready, unless that takes longer than `OPEN_WAIT_MS`.
 */
import { nodeIds } from './popupTree';

/**
 * How long the popup may wait for its list before it shows: ready by then, it
 * opens whole, its rows in its first frame; else its box shows, busy.
 */
export const OPEN_WAIT_MS = 250;

/** How many repositories are read at once behind the first paint. */
export const READ_AT_ONCE = 4;

export interface PopupOpenState {
  /** More than one repository: each has a row of its own, closed unless opened. */
  readonly multiRoot: boolean;
  /** The search box's text. */
  readonly query: string;
  /** The tree's open rows. */
  readonly expanded: ReadonlySet<string>;
  /** Repositories about to open their first section, which Recent decides. */
  readonly pendingFirst: ReadonlySet<string>;
}

/**
 * How a build of the list takes a repository's stars and its branches' last
 * uses — what git is asked for:
 * - `wait`: its rows show them — the one repository, an open one, or one
 *   about to open its first section (Recent or Local, as Recent decides);
 * - `ready`: a search lists every repository's branches, their names from
 *   memory: it takes what is read already, and orders its ties again once
 *   the rest is;
 * - `none`: a closed repository's row, its name and branch, shows neither.
 */
export type GitRead = 'wait' | 'ready' | 'none';

export function gitReadFor(root: string, s: PopupOpenState): GitRead {
  if (!s.multiRoot || s.expanded.has(nodeIds.repo(root)) || s.pendingFirst.has(root)) return 'wait';
  return s.query.trim().length > 0 ? 'ready' : 'none';
}

/** Whether `work` settles within `ms`; the timer is cleared either way. */
export async function settlesWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work.then(
        () => true,
        () => true,
      ),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs `read` for each item in order, `atOnce` at a time, and starts no more
 * once `stopped()` says so. Settles when the last started read has; never
 * rejects — a read that fails is the reader's to deal with.
 */
export async function readInTurn<T>(
  items: readonly T[],
  atOnce: number,
  read: (item: T) => Promise<unknown>,
  stopped: () => boolean,
): Promise<void> {
  let next = 0;
  const lane = async (): Promise<void> => {
    while (!stopped() && next < items.length) {
      const item = items[next++] as T;
      try {
        await read(item);
      } catch {
        // The reader's to report; the others are read all the same.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(atOnce, items.length)) }, lane));
}
