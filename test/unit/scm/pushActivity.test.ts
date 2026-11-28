import { describe, expect, it } from 'vitest';
import { isPushing, onDidChangePushing, whilePushing } from '../../../src/scm/dialogs/pushActivity';

/**
 * POST-P14dj: a push of one repository goes straight away, so the
 * Repositories panel spins that repository's push button while it runs.
 */
describe('which repositories are being pushed', () => {
  it('marks a repository for as long as its push runs, and says when that changes', async () => {
    let changes = 0;
    const sub = onDidChangePushing(() => changes++);
    let release: () => void = () => undefined;
    const running = whilePushing('/repos/api', () => new Promise<string>((r) => (release = () => r('done'))));
    expect(isPushing('/repos/api')).toBe(true);
    expect(isPushing('/repos/web')).toBe(false);
    expect(changes).toBe(1);
    release();
    await expect(running).resolves.toBe('done');
    expect(isPushing('/repos/api')).toBe(false);
    expect(changes).toBe(2);
    sub.dispose();
  });

  it('marks several at once, and stays marked until the last of two overlapping pushes ends', async () => {
    let releaseOuter: () => void = () => undefined;
    const outer = whilePushing(['/repos/api', '/repos/web'], () => new Promise<void>((r) => (releaseOuter = r)));
    await whilePushing('/repos/api', () => Promise.resolve());
    // The inner one ended; the outer still runs.
    expect(isPushing('/repos/api')).toBe(true);
    expect(isPushing('/repos/web')).toBe(true);
    releaseOuter();
    await outer;
    expect(isPushing('/repos/api')).toBe(false);
    expect(isPushing('/repos/web')).toBe(false);
  });

  it('lets go when the push fails', async () => {
    await expect(whilePushing('/repos/api', () => Promise.reject(new Error('refused')))).rejects.toThrow('refused');
    expect(isPushing('/repos/api')).toBe(false);
  });

  it('marks nothing for no repository', async () => {
    let changes = 0;
    const sub = onDidChangePushing(() => changes++);
    await whilePushing([], () => Promise.resolve());
    expect(changes).toBe(0);
    sub.dispose();
  });
});
