/**
 * A local branch and its remote copy at one commit are one label (POST-P14fb):
 * the rule the Log's labels and the History panel's share.
 */
import { describe, expect, it } from 'vitest';
import { pairName, remoteOf, trackedAmong } from '../../../src/shared/trackedBranch';

const tracking = (upstreams: Record<string, string>, remotes: string[] = ['origin']) => ({
  upstreams: new Map(Object.entries(upstreams)),
  remotes,
});

describe('trackedAmong', () => {
  it('pairs a branch with the one it tracks, whatever that is called', () => {
    expect(trackedAmong('login', ['origin/login'], tracking({ login: 'origin/login' }))).toEqual({ remote: 'origin', name: 'origin/login' });
    expect(trackedAmong('work', ['origin/main', 'origin/work'], tracking({ work: 'origin/main' }))).toEqual({
      remote: 'origin',
      name: 'origin/main',
    });
  });

  it('pairs a branch that tracks none, or one elsewhere, with its namesake on a remote', () => {
    expect(trackedAmong('fix/a', ['origin/fix/a'], tracking({}))).toEqual({ remote: 'origin', name: 'origin/fix/a' });
    expect(trackedAmong('login', ['fork/login'], tracking({ login: 'origin/login' }, ['origin', 'fork']))).toEqual({
      remote: 'fork',
      name: 'fork/login',
    });
  });

  it('pairs with nothing that is not at the commit, or only ends alike', () => {
    expect(trackedAmong('login', [], tracking({ login: 'origin/login' }))).toBeUndefined();
    expect(trackedAmong('login', ['origin/ana/login'], tracking({}))).toBeUndefined();
    expect(trackedAmong('login', ['gone/login'], tracking({}))).toBeUndefined();
  });

  it('knows a remote with a slash in its name', () => {
    expect(remoteOf('team/web/login', ['team', 'team/web'])).toBe('team/web');
    expect(remoteOf('other/login', ['origin'])).toBe('other');
    expect(pairName('origin', 'fix/a')).toBe('origin & fix/a');
  });
});
