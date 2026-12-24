import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LAYOUT,
  NEW_TAB_LAYOUT,
  restoreLayout,
  toggleDetails,
  type SavedLayout,
} from '../../../webview-ui/src/log/shellLayout';

/** A layout as it was saved before POST-P14er: ratios and folds, nothing about the column. */
const before = (collapsed: SavedLayout['collapsed']): SavedLayout => ({ outer: 0.6, left: 0.3, right: 0.5, collapsed });

describe('toggleDetails (Show Details, POST-P14er)', () => {
  it('hides the right column and brings it back exactly as it was', () => {
    const layout = { ...DEFAULT_LAYOUT, outer: 0.5, right: 0.3, collapsed: { details: true } };
    const hidden = toggleDetails(layout);
    expect(hidden).toEqual({ ...layout, rightHidden: true });
    expect(toggleDetails(hidden)).toEqual(layout);
  });

  it('leaves the folds alone, the two right-hand ones and Branches included', () => {
    const layout = { ...DEFAULT_LAYOUT, collapsed: { branches: true, files: true, details: true } };
    expect(toggleDetails(layout).collapsed).toEqual(layout.collapsed);
  });
});

describe('restoreLayout', () => {
  it('starts a tab with nothing saved on its fresh layout, the column shown', () => {
    expect(restoreLayout(undefined, DEFAULT_LAYOUT)).toBe(DEFAULT_LAYOUT);
    expect(restoreLayout(undefined, NEW_TAB_LAYOUT)).toEqual({ ...DEFAULT_LAYOUT, collapsed: { branches: true } });
    expect(DEFAULT_LAYOUT.rightHidden).toBe(false);
  });

  it('restores a saved layout as it was, hidden or not', () => {
    const hidden = { ...DEFAULT_LAYOUT, outer: 0.5, rightHidden: true };
    expect(restoreLayout(hidden, DEFAULT_LAYOUT)).toEqual(hidden);
    // Both right-hand panes folded by their own chevrons: two bars, not a hidden column.
    const folded = { ...DEFAULT_LAYOUT, collapsed: { files: true, details: true } };
    expect(restoreLayout(folded, DEFAULT_LAYOUT)).toEqual(folded);
  });

  it('reads an older layout with both panes folded, which is what Show Details did, as the column hidden', () => {
    expect(restoreLayout(before({ branches: true, files: true, details: true }), DEFAULT_LAYOUT)).toEqual({
      outer: 0.6,
      left: 0.3,
      right: 0.5,
      collapsed: { branches: true },
      rightHidden: true,
    });
  });

  it('reads any other older layout as the column shown, its folds kept', () => {
    for (const collapsed of [{}, { files: true }, { details: true }, { branches: true }, { files: true, details: false }]) {
      expect(restoreLayout(before(collapsed), DEFAULT_LAYOUT)).toEqual({ ...before(collapsed), rightHidden: false });
    }
  });
});
