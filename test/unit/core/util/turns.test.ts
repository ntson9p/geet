import { describe, expect, it } from 'vitest';
import { Turns } from '../../../../src/core/util/turns';

// POST-P14ed: per-repository background reads taken in turn as a window opens.

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('Turns', () => {
  it('runs `width` at a time, the next as soon as one settles, in the order asked', async () => {
    const turns = new Turns(2);
    const started: number[] = [];
    const finish = new Map<number, () => void>();
    const results = [1, 2, 3, 4].map((n) =>
      turns.run(
        () =>
          new Promise<number>((resolve) => {
            started.push(n);
            finish.set(n, () => resolve(n * 10));
          }),
      ),
    );
    await flush();
    expect(started).toEqual([1, 2]);
    finish.get(2)!();
    await flush();
    expect(started).toEqual([1, 2, 3]);
    finish.get(1)!();
    finish.get(3)!();
    await flush();
    finish.get(4)!();
    expect(await Promise.all(results)).toEqual([10, 20, 30, 40]);
  });

  it('passes a failure on, and takes the next turn after it', async () => {
    const turns = new Turns(1);
    const failed = turns.run(() => Promise.reject(new Error('no')));
    const thrown = turns.run(() => {
      throw new Error('sync');
    });
    const next = turns.run(() => Promise.resolve('ok'));
    await expect(failed).rejects.toThrow('no');
    await expect(thrown).rejects.toThrow('sync');
    expect(await next).toBe('ok');
  });

  it('runs one at a time with a width below one', async () => {
    const turns = new Turns(0);
    let running = 0;
    let most = 0;
    const task = async (): Promise<void> => {
      running++;
      most = Math.max(most, running);
      await flush();
      running--;
    };
    await Promise.all([turns.run(task), turns.run(task), turns.run(task)]);
    expect(most).toBe(1);
  });
});
