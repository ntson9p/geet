import { describe, expect, it } from 'vitest';
import { gitReadFor, readInTurn, settlesWithin, type PopupOpenState } from '../../../src/branches/popupLoad';
import { nodeIds } from '../../../src/branches/popupTree';

// POST-P14ec: the Branches popup waited for git in every repository before it
// drew anything; these are the rules it opens by now.

const state = (s: Partial<PopupOpenState> = {}): PopupOpenState => ({
  multiRoot: true,
  query: '',
  expanded: new Set(),
  pendingFirst: new Set(),
  ...s,
});

describe('gitReadFor', () => {
  it('waits for the one repository, searching or not: its sections are the list', () => {
    expect(gitReadFor('/a', state({ multiRoot: false }))).toBe('wait');
    expect(gitReadFor('/a', state({ multiRoot: false, query: 'feat' }))).toBe('wait');
  });

  it('reads nothing for a closed repository’s row', () => {
    expect(gitReadFor('/a', state({ expanded: new Set([nodeIds.repo('/b')]) }))).toBe('none');
  });

  it('waits for an open repository, and for one about to open its first section', () => {
    expect(gitReadFor('/a', state({ expanded: new Set([nodeIds.repo('/a')]) }))).toBe('wait');
    expect(gitReadFor('/a', state({ pendingFirst: new Set(['/a']) }))).toBe('wait');
    expect(gitReadFor('/a', state({ query: 'x', expanded: new Set([nodeIds.repo('/a')]) }))).toBe('wait');
  });

  it('takes what is read already for a closed repository while searching', () => {
    expect(gitReadFor('/a', state({ query: 'feat' }))).toBe('ready');
    // Blanks are not a search.
    expect(gitReadFor('/a', state({ query: '   ' }))).toBe('none');
  });

  it('opens nothing but the repository’s own row: a section open inside a closed one does not count', () => {
    expect(gitReadFor('/a', state({ expanded: new Set([nodeIds.recent('/a'), nodeIds.locals('/a')]) }))).toBe('none');
  });
});

describe('settlesWithin', () => {
  it('is true for work done in time, and for work that failed in time', async () => {
    expect(await settlesWithin(Promise.resolve(1), 1000)).toBe(true);
    expect(await settlesWithin(Promise.reject(new Error('no')), 1000)).toBe(true);
  });

  it('is false for work still going when the time is up', async () => {
    const never = new Promise<void>(() => undefined);
    const started = Date.now();
    expect(await settlesWithin(never, 20)).toBe(false);
    expect(Date.now() - started).toBeGreaterThanOrEqual(15);
  });
});

/** A read that settles when `release(item)` is called; records what is running. */
function gate() {
  const running = new Set<number>();
  const started: number[] = [];
  let most = 0;
  const waiting = new Map<number, { resolve: () => void; reject: (e: Error) => void }>();
  const read = (item: number): Promise<void> => {
    started.push(item);
    running.add(item);
    most = Math.max(most, running.size);
    return new Promise<void>((resolve, reject) => {
      waiting.set(item, {
        resolve: () => {
          running.delete(item);
          resolve();
        },
        reject: (e) => {
          running.delete(item);
          reject(e);
        },
      });
    });
  };
  const settle = async (item: number, fail = false): Promise<void> => {
    const w = waiting.get(item);
    if (!w) throw new Error(`${item} has not started`);
    if (fail) w.reject(new Error('read failed'));
    else w.resolve();
    // Let the lane pick up its next item.
    await new Promise((r) => setTimeout(r, 0));
  };
  return { read, settle, started, most: () => most };
}

describe('readInTurn', () => {
  it('reads in order, never more than `atOnce` at a time', async () => {
    const g = gate();
    const done = readInTurn([1, 2, 3, 4, 5, 6], 2, g.read, () => false);
    await new Promise((r) => setTimeout(r, 0));
    expect(g.started).toEqual([1, 2]);
    await g.settle(1);
    expect(g.started).toEqual([1, 2, 3]);
    for (const item of [2, 3, 4, 5, 6]) await g.settle(item);
    await done;
    expect(g.started).toEqual([1, 2, 3, 4, 5, 6]);
    expect(g.most()).toBe(2);
  });

  it('starts no more once stopped, and settles when the started ones have', async () => {
    const g = gate();
    let stopped = false;
    const done = readInTurn([1, 2, 3, 4], 2, g.read, () => stopped);
    await new Promise((r) => setTimeout(r, 0));
    stopped = true;
    await g.settle(1);
    await g.settle(2);
    await done;
    expect(g.started).toEqual([1, 2]);
  });

  it('goes on past a read that fails, and does not reject', async () => {
    const g = gate();
    const done = readInTurn([1, 2, 3], 1, g.read, () => false);
    await new Promise((r) => setTimeout(r, 0));
    await g.settle(1, true);
    await g.settle(2);
    await g.settle(3);
    await expect(done).resolves.toBeUndefined();
    expect(g.started).toEqual([1, 2, 3]);
  });

  it('settles at once with nothing to read', async () => {
    await expect(readInTurn([], 4, () => Promise.resolve(), () => false)).resolves.toBeUndefined();
  });
});
