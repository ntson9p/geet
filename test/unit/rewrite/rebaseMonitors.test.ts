/**
 * POST-P14ez — when the palette offers Continue, Skip and Abort Rebase: while
 * any open repository is in a rebase, one that was in it as it opened too.
 */
import { describe, expect, it } from 'vitest';
import type { RepoHandle } from '../../../src/core/core';
import type { InProgressOp } from '../../../src/core/model/inProgressOp';
import { RepositoryModel } from '../../../src/core/model/repositoryModel';
import { DisposableStore } from '../../../src/core/util/events';
import { RebaseMonitors } from '../../../src/rewrite/rebase/rebaseMonitors';

const REBASE: InProgressOp = { kind: 'rebase-interactive', step: 1, total: 3 };

/** An open repository, its state read already, as the core announces one. */
function open(root: string, op?: InProgressOp): { repo: RepoHandle; model: RepositoryModel; close(): void } {
  const model = new RepositoryModel(root);
  model.update({ inProgressOp: op });
  const disposables = new DisposableStore();
  const repo = { id: root, root, dirs: { gitDir: `${root}/.git` }, model, disposables } as unknown as RepoHandle;
  return { repo, model, close: () => disposables.dispose() };
}

function watched(): { monitors: RebaseMonitors; told: boolean[] } {
  const told: boolean[] = [];
  return { monitors: new RebaseMonitors((active) => told.push(active)), told };
}

describe('RebaseMonitors', () => {
  it.each(['rebase-interactive', 'rebase-apply'] as const)('knows a repository opened in the middle of a rebase (%s)', (kind) => {
    const { monitors, told } = watched();
    const web = open('/work/web', { kind, step: 2, total: 3 });
    monitors.attach(web.repo);
    expect(told).toEqual([true]);
    expect(monitors.of('/work/web')?.isRebasing).toBe(true);

    web.model.update({ inProgressOp: undefined });
    expect(told).toEqual([true, false]);
  });

  it('follows a rebase that starts and ends while the repository is open, once each', () => {
    const { monitors, told } = watched();
    const web = open('/work/web');
    monitors.attach(web.repo);
    expect(told).toEqual([false]);
    web.model.update({ inProgressOp: REBASE });
    web.model.update({ inProgressOp: { ...REBASE, step: 2 } });
    expect(told).toEqual([false, true]);
    web.model.update({ inProgressOp: undefined });
    expect(told).toEqual([false, true, false]);
  });

  it('forgets a repository that is closed in the middle of one', () => {
    const { monitors, told } = watched();
    const web = open('/work/web', REBASE);
    const api = open('/work/api');
    monitors.attach(api.repo);
    monitors.attach(web.repo);
    expect(told).toEqual([false, true]);
    web.close();
    expect(told).toEqual([false, true, false]);
    expect(monitors.of('/work/web')).toBeUndefined();
    expect(monitors.of('/work/api')).toBeDefined();
    // Its model says nothing any more.
    web.model.update({ inProgressOp: undefined });
    expect(told).toHaveLength(3);
  });

  it('says so while any of several is in one, and another operation is none', () => {
    const { monitors, told } = watched();
    const web = open('/work/web', REBASE);
    const api = open('/work/api', REBASE);
    const docs = open('/work/docs', { kind: 'merge' });
    for (const r of [docs, web, api]) monitors.attach(r.repo);
    web.model.update({ inProgressOp: undefined });
    expect(told).toEqual([false, true]);
    api.model.update({ inProgressOp: undefined });
    expect(told).toEqual([false, true, false]);
  });
});
