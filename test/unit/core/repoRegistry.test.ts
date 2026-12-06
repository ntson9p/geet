import { describe, expect, it } from 'vitest';
import { firstToOpen, OpenQueue, RepoRegistry } from '../../../src/core/repoRegistry';

// POST-P14ed: Geet shows once a window's first repositories are open; the
// rest open behind it. The registry keeps what is open, what is still
// opening, and the list's order.

interface H {
  readonly name: string;
  disposed: number;
  readonly disposables: { dispose(): void };
}

function handle(name: string): H {
  const h: H = {
    name,
    disposed: 0,
    disposables: {
      dispose: () => {
        h.disposed++;
      },
    },
  };
  return h;
}

const entries = (...keys: string[]): Array<{ key: string; root: string }> =>
  keys.map((key) => ({ key, root: `R:${key}` }));
const names = (hs: readonly H[]): string[] => hs.map((h) => h.name);

/** Reserves the keys and opens each, in the order given. */
function opened(r: RepoRegistry<H>, ...keys: string[]): Record<string, H> {
  r.reserve(entries(...keys));
  const out: Record<string, H> = {};
  for (const key of keys) {
    const h = handle(key);
    r.startOpening(key, h);
    r.finishOpening(key, h);
    out[key] = h;
  }
  return out;
}

describe('RepoRegistry (POST-P14ed)', () => {
  it('lists a repository only once it is open, in the order found, however they finish', () => {
    const r = new RepoRegistry<H>();
    r.reserve(entries('a', 'b', 'c'));
    const a = handle('a');
    const b = handle('b');
    const c = handle('c');
    r.startOpening('a', a);
    r.startOpening('b', b);
    r.startOpening('c', c);
    expect(r.list()).toEqual([]);
    expect(r.get('c')).toBeUndefined();
    expect(r.has('c')).toBe(true);

    expect(r.finishOpening('c', c)).toBe(true);
    expect(r.list()).toEqual([c]);
    expect(r.get('c')).toBe(c);
    r.finishOpening('a', a);
    r.finishOpening('b', b);
    expect(names(r.list())).toEqual(['a', 'b', 'c']);
  });

  it('knows what is still to open, by the roots found', () => {
    const r = new RepoRegistry<H>();
    r.reserve(entries('a', 'b', 'c'));
    const a = handle('a');
    r.startOpening('a', a);
    r.finishOpening('a', a);
    r.startOpening('b', handle('b'));
    expect(r.isPending('a')).toBe(false);
    expect(r.isPending('b')).toBe(true); // opening
    expect(r.isPending('c')).toBe(true); // waiting to
    expect(r.isPending('x')).toBe(false); // never found
    expect(r.pendingRoots()).toEqual(['R:b', 'R:c']);
  });

  it('finds a path in an open repository only — never the one around a repository still to open', () => {
    const r = new RepoRegistry<H>();
    r.reserve(entries('w/outer', 'w/outer/inner'));
    const outer = handle('outer');
    r.startOpening('w/outer', outer);
    r.finishOpening('w/outer', outer);

    expect(r.openForPath('w/outer/src/a.ts')).toBe(outer);
    expect(r.openForPath('w/outer')).toBe(outer);
    expect(r.holderKey('w/outer/inner/a.ts')).toBe('w/outer/inner');
    expect(r.openForPath('w/outer/inner/a.ts')).toBeUndefined();
    expect(r.openForPath('w/other/a.ts')).toBeUndefined();
    // A key that merely starts the same is not the folder holding it.
    expect(r.holderKey('w/outer-2/a.ts')).toBeUndefined();

    const inner = handle('inner');
    r.startOpening('w/outer/inner', inner);
    expect(r.openForPath('w/outer/inner/a.ts')).toBeUndefined();
    r.finishOpening('w/outer/inner', inner);
    expect(r.openForPath('w/outer/inner/a.ts')).toBe(inner);
  });

  it('routes file events to a repository still opening, and only when asked to', () => {
    const r = new RepoRegistry<H>();
    r.reserve(entries('a'));
    const a = handle('a');
    r.startOpening('a', a);
    expect(r.forPath('a/x.ts', true)).toBe(a);
    expect(r.forPath('a/x.ts')).toBeUndefined();
  });

  it('disposes a repository removed while it opens, and never lets it in', () => {
    const r = new RepoRegistry<H>();
    r.reserve(entries('a', 'b'));
    const a = handle('a');
    const b = handle('b');
    r.startOpening('a', a);
    r.finishOpening('a', a);
    r.startOpening('b', b);

    expect(r.retain(new Set(['a']))).toEqual([]);
    expect(b.disposed).toBe(1);
    expect(r.stillOpening('b', b)).toBe(false);
    expect(r.finishOpening('b', b)).toBe(false);
    expect(r.list()).toEqual([a]);
    expect(r.pendingRoots()).toEqual([]);
    expect(r.isPending('b')).toBe(false);
  });

  it('gives back the open repositories removed, in list order, for the caller to dispose', () => {
    const r = new RepoRegistry<H>();
    const { a, b, c } = opened(r, 'a', 'b', 'c');
    const gone = r.retain(new Set(['b']));
    expect(gone).toEqual([a, c]);
    expect(a!.disposed).toBe(0);
    expect(r.list()).toEqual([b]);
  });

  it('gives a key one place; one given up takes the end when found again', () => {
    const r = new RepoRegistry<H>();
    r.reserve(entries('a', 'b'));
    r.reserve(entries('b', 'c'));
    expect(r.pendingRoots()).toEqual(['R:a', 'R:b', 'R:c']);
    r.release('a');
    expect(r.pendingRoots()).toEqual(['R:b', 'R:c']);
    expect(r.isPending('a')).toBe(false);
    r.reserve(entries('a'));
    for (const key of ['a', 'b', 'c']) {
      const h = handle(key);
      r.startOpening(key, h);
      r.finishOpening(key, h);
    }
    expect(names(r.list())).toEqual(['b', 'c', 'a']);
  });

  it('keeps the place of a key that is open or opening when asked to give it up', () => {
    const r = new RepoRegistry<H>();
    const { a } = opened(r, 'a');
    r.reserve(entries('b'));
    r.startOpening('b', handle('b'));
    r.release('a');
    r.release('b');
    expect(r.list()).toEqual([a]);
    expect(r.isPending('b')).toBe(true);
  });

  it('abandons a repository that did not open: disposed, its place given up', () => {
    const r = new RepoRegistry<H>();
    r.reserve(entries('a', 'b'));
    const b = handle('b');
    r.startOpening('b', b);
    r.abandon('b', b);
    expect(b.disposed).toBe(1);
    expect(r.has('b')).toBe(false);
    expect(r.pendingRoots()).toEqual(['R:a']);
    // Only the handle opening there is abandoned.
    const other = handle('a');
    r.startOpening('a', other);
    r.abandon('a', handle('a'));
    expect(r.stillOpening('a', other)).toBe(true);
  });

  it('disposes everything, open or opening', () => {
    const r = new RepoRegistry<H>();
    const { a } = opened(r, 'a');
    r.reserve(entries('b'));
    const b = handle('b');
    r.startOpening('b', b);
    r.disposeAll();
    expect(a!.disposed).toBe(1);
    expect(b.disposed).toBe(1);
    expect(r.list()).toEqual([]);
    expect(r.pendingRoots()).toEqual([]);
  });
});

describe('firstToOpen (POST-P14ed)', () => {
  const id = (s: string): string => s;

  it('opens nothing when nothing waits, and the only one alone', () => {
    expect(firstToOpen([], id, undefined)).toEqual([]);
    expect(firstToOpen(['a'], id, 'b/x.ts')).toEqual(['a']);
  });

  it('opens the first and the next when no editor says otherwise', () => {
    expect(firstToOpen(['a', 'b', 'c'], id, undefined)).toEqual(['a', 'b']);
    expect(firstToOpen(['a', 'b', 'c'], id, 'elsewhere/x.ts')).toEqual(['a', 'b']);
  });

  it("opens the first and the active editor's", () => {
    expect(firstToOpen(['a', 'b', 'c'], id, 'c/src/x.ts')).toEqual(['a', 'c']);
    expect(firstToOpen(['a', 'b', 'c'], id, 'c')).toEqual(['a', 'c']);
  });

  it("takes the innermost repository holding the editor's file", () => {
    expect(firstToOpen(['z', 'w', 'w/inner'], id, 'w/inner/x.ts')).toEqual(['z', 'w/inner']);
    expect(firstToOpen(['w', 'w/inner', 'z'], id, 'w/inner/x.ts')).toEqual(['w', 'w/inner']);
  });

  it("does not name the first twice when it holds the editor's file", () => {
    expect(firstToOpen(['a', 'b', 'c'], id, 'a/x.ts')).toEqual(['a', 'b']);
  });

  it('does not take a key that only starts the same for the folder holding the file', () => {
    expect(firstToOpen(['ab', 'a', 'c'], id, 'abc/x.ts')).toEqual(['ab', 'a']);
  });
});

describe('OpenQueue (POST-P14ed)', () => {
  const id = (s: string): string => s;
  const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

  /** A queue whose openings finish only when told to. */
  function gated(items: string[], width: number, stopped: () => boolean = () => false) {
    const started: string[] = [];
    const finish = new Map<string, () => void>();
    const queue = new OpenQueue(items, id);
    const done = queue.run(
      width,
      (item) =>
        new Promise<void>((resolve) => {
          started.push(item);
          finish.set(item, resolve);
        }),
      stopped,
    );
    return { queue, started, finish: (item: string) => finish.get(item)?.(), done };
  }

  it('opens `width` at a time, a new one as soon as one is done', async () => {
    const q = gated(['a', 'b', 'c', 'd', 'e'], 2);
    await flush();
    expect(q.started).toEqual(['a', 'b']);
    q.finish('b');
    await flush();
    expect(q.started).toEqual(['a', 'b', 'c']);
    q.finish('a');
    await flush();
    expect(q.started).toEqual(['a', 'b', 'c', 'd']);
    q.finish('c');
    q.finish('d');
    await flush();
    q.finish('e');
    await q.done;
    expect(q.started).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('opens a repository bumped next, ahead of those waiting before it', async () => {
    const q = gated(['a', 'b', 'c', 'd'], 1);
    await flush();
    q.queue.bump('d');
    q.finish('a');
    await flush();
    expect(q.started).toEqual(['a', 'd']);
    q.finish('d');
    await flush();
    expect(q.started).toEqual(['a', 'd', 'b']);
  });

  it('changes nothing for a bump of one already started, unknown, or already next', async () => {
    const q = gated(['a', 'b', 'c'], 1);
    await flush();
    q.queue.bump('a');
    q.queue.bump('x');
    q.queue.bump('b');
    q.finish('a');
    await flush();
    expect(q.started).toEqual(['a', 'b']);
  });

  it('starts no new one once stopped', async () => {
    let stop = false;
    const q = gated(['a', 'b', 'c'], 1, () => stop);
    await flush();
    stop = true;
    q.finish('a');
    await q.done;
    expect(q.started).toEqual(['a']);
  });

  it('starts every one at once when there are fewer than `width`', async () => {
    const q = gated(['a', 'b'], 4);
    await flush();
    expect(q.started).toEqual(['a', 'b']);
    q.finish('a');
    q.finish('b');
    await q.done;
  });

  it('settles at once with nothing to open', async () => {
    await new OpenQueue<string>([], id).run(4, () => Promise.resolve(), () => false);
  });
});
