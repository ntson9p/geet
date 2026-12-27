/**
 * POST-P14es — the History panel's View Options as settings: what is read,
 * what a tick writes, and that package.json declares what the panel assumes.
 */
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HISTORY_VIEW_SECTION,
  HISTORY_VIEW_SETTINGS,
  historyViewWrites,
  readHistoryView,
} from '../../../src/history/viewSettings';
import { DEFAULT_HISTORY_VIEW, type HistoryViewDto } from '../../../src/shared/protocol';

const OPTIONS = Object.keys(DEFAULT_HISTORY_VIEW) as Array<keyof HistoryViewDto>;

describe('readHistoryView', () => {
  it('reads each option from its setting', () => {
    for (const option of OPTIONS) {
      const read = (key: string): unknown => (key === HISTORY_VIEW_SETTINGS[option] ? !DEFAULT_HISTORY_VIEW[option] : undefined);
      expect(readHistoryView(read)).toEqual({ ...DEFAULT_HISTORY_VIEW, [option]: !DEFAULT_HISTORY_VIEW[option] });
    }
  });

  it('keeps the default for a setting that is missing or no boolean', () => {
    expect(readHistoryView(() => undefined)).toEqual(DEFAULT_HISTORY_VIEW);
    expect(readHistoryView(() => 'no')).toEqual(DEFAULT_HISTORY_VIEW);
  });
});

describe('historyViewWrites', () => {
  it('writes the options a tick changes, to their settings', () => {
    expect(historyViewWrites({ tagNames: false })).toEqual([{ key: 'showTagNames', value: false }]);
    expect(historyViewWrites({ branchNames: false })).toEqual([{ key: 'showBranchNames', value: false }]);
    expect(historyViewWrites({ mergeCommits: false })).toEqual([{ key: 'showMergeCommits', value: false }]);
  });

  it('writes nothing for anything else', () => {
    expect(historyViewWrites({ tagNames: 'yes', other: true })).toEqual([]);
    expect(historyViewWrites(undefined)).toEqual([]);
    expect(historyViewWrites(null)).toEqual([]);
  });
});

describe('the settings behind them', () => {
  const root = path.resolve(__dirname, '../../..');
  const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    contributes: { configuration: Array<{ properties: Record<string, { type?: string; default?: unknown }> }> };
  };
  const properties = Object.assign({}, ...manifest.contributes.configuration.map((s) => s.properties)) as Record<
    string,
    { type?: string; default?: unknown }
  >;

  for (const option of OPTIONS) {
    const id = `${HISTORY_VIEW_SECTION}.${HISTORY_VIEW_SETTINGS[option]}`;
    it(`declares ${id}, on by default as the panel assumes`, () => {
      expect(properties[id]?.type).toBe('boolean');
      expect(properties[id]?.default).toBe(DEFAULT_HISTORY_VIEW[option]);
    });
  }
});
