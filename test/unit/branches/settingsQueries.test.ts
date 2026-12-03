/**
 * POST-P14dw: the Branches popup's settings menu opens VS Code's Settings on
 * Geet's branch settings (Branch Settings…) or on all of them (All Geet
 * Settings…).
 */
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  branchSettingIds,
  declaredSettings,
  extensionQuery,
  idsQuery,
  RELATED_BRANCH_SETTINGS,
  settingsQueries,
} from '../../../src/branches/settingsQueries';

const manifest: unknown = JSON.parse(readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8'));

describe('settingsQueries (POST-P14dw)', () => {
  it('reads every setting the manifest declares, in all its groups', () => {
    const ids = declaredSettings(manifest);
    expect(ids.length).toBeGreaterThan(50);
    expect(ids).toContain('geet.branches.showRecent');
    expect(ids).toContain('geet.gitPath');
    expect(declaredSettings(undefined)).toEqual([]);
    expect(declaredSettings({ contributes: { configuration: { properties: { 'a.b': {} } } } })).toEqual(['a.b']);
  });

  it('Branch Settings… lists every geet.branches.* setting, and Protected Branches and Smart Checkout', () => {
    const ids = branchSettingIds(manifest);
    const branches = declaredSettings(manifest).filter((id) => id.startsWith('geet.branches.'));
    expect(ids).toEqual([...branches, ...RELATED_BRANCH_SETTINGS]);
    expect(ids).toEqual(
      expect.arrayContaining([
        'geet.branches.showRecent',
        'geet.branches.recentCount',
        'geet.branches.groupByFolder',
        'geet.branches.showTags',
        'geet.branches.showIncomingOutgoing',
        'geet.protectedBranches',
        'geet.smartCheckout.behavior',
      ]),
    );
    // Every one a setting the manifest declares: the Settings editor shows nothing for an unknown id.
    for (const id of ids) expect(declaredSettings(manifest)).toContain(id);
  });

  it('asks the Settings editor for those ids, comma-separated after @id:', () => {
    expect(idsQuery(['geet.branches.showTags', 'geet.protectedBranches'])).toBe(
      '@id:geet.branches.showTags,geet.protectedBranches',
    );
    expect(idsQuery([])).toBe('geet.branches');
    expect(settingsQueries(manifest, 'pub.ext').branch).toBe(`@id:${branchSettingIds(manifest).join(',')}`);
  });

  it('All Geet Settings… lists the extension’s own, by the id it is given at run time', () => {
    expect(extensionQuery('pub.ext')).toBe('@ext:pub.ext');
    expect(settingsQueries(manifest, 'pub.ext').all).toBe('@ext:pub.ext');
    // Without one (a test), a text search for Geet's settings.
    expect(extensionQuery(undefined)).toBe('geet.');
    expect(extensionQuery('')).toBe('geet.');
  });
});
