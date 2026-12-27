/**
 * POST-P14es — what the History panel's View Options (the eye in its title bar)
 * turn on and off. They are settings, `geet.branchHistory.*`, so the Settings
 * editor has them too. Free of `vscode`, so it is unit-tested; `historyView.ts`
 * does the reading and the writing.
 */
import { DEFAULT_HISTORY_VIEW, type HistoryViewDto } from '../shared/protocol';

/** The settings' section. `geet.history.*` was taken: Local History's commands. */
export const HISTORY_VIEW_SECTION = 'geet.branchHistory';

/** Each option's setting. */
export const HISTORY_VIEW_SETTINGS: Readonly<Record<keyof HistoryViewDto, string>> = {
  mergeCommits: 'showMergeCommits',
  branchNames: 'showBranchNames',
  tagNames: 'showTagNames',
};

const OPTIONS = Object.keys(HISTORY_VIEW_SETTINGS) as Array<keyof HistoryViewDto>;

/** What the settings say; one that is not a boolean (a typo in settings.json) is its default. */
export function readHistoryView(read: (key: string) => unknown): HistoryViewDto {
  const out = { ...DEFAULT_HISTORY_VIEW };
  for (const option of OPTIONS) {
    const value = read(HISTORY_VIEW_SETTINGS[option]);
    if (typeof value === 'boolean') out[option] = value;
  }
  return out;
}

/** The settings a `history/setView` request writes: known options with boolean values. */
export function historyViewWrites(params: unknown): Array<{ readonly key: string; readonly value: boolean }> {
  if (params === null || typeof params !== 'object') return [];
  const raw = params as Record<string, unknown>;
  return OPTIONS.flatMap((option) => {
    const value = raw[option];
    return typeof value === 'boolean' ? [{ key: HISTORY_VIEW_SETTINGS[option], value }] : [];
  });
}
