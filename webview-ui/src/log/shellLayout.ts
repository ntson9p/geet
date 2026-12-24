/**
 * A Log tab's layout: the pane ratios, which panes are folded to a bar, and
 * whether the right column shows at all (POST-P14er). Pure, so what a click on
 * Show Details does and what an older saved layout means are testable.
 */

export type PaneId = 'branches' | 'commits' | 'files' | 'details';

export interface ShellLayout {
  /** Fraction for [Branches|Commits] vs the right column. */
  outer: number;
  /** Fraction for Branches inside the left pair. */
  left: number;
  /** Fraction for Changed Files inside the right column. */
  right: number;
  collapsed: Partial<Record<PaneId, boolean>>;
  /**
   * Show Details is off: no right column, the commits as wide as the window.
   * Its ratios and folds are kept for when it comes back.
   */
  rightHidden: boolean;
}

export const DEFAULT_LAYOUT: ShellLayout = {
  outer: 0.68,
  // POST-QA: at 0.22 the Branches pane was ~150px, the icon rail and two
  // scrollbars left its names three letters (`bu…`, `HEA…`).
  left: 0.28,
  right: 0.55,
  collapsed: {},
  rightHidden: false,
};

/** A new Log tab opens with the Branches pane folded to its strip, as IntelliJ's do. */
export const NEW_TAB_LAYOUT: ShellLayout = { ...DEFAULT_LAYOUT, collapsed: { branches: true } };

/** A layout as the webview's state may hold it: one from before POST-P14er has no `rightHidden`. */
export type SavedLayout = Omit<ShellLayout, 'rightHidden'> & { readonly rightHidden?: boolean };

/**
 * The layout a tab starts with. Show Details off used to fold both right-hand
 * panes to bars and leave their column standing: a layout saved that way comes
 * back as what the button means now, the column gone and its panes unfolded for
 * when it returns.
 */
export function restoreLayout(saved: SavedLayout | undefined, fresh: ShellLayout): ShellLayout {
  if (saved === undefined) return fresh;
  if (typeof saved.rightHidden === 'boolean') return { ...saved, rightHidden: saved.rightHidden };
  const { files, details, ...others } = saved.collapsed;
  if (files === true && details === true) return { ...saved, collapsed: others, rightHidden: true };
  return { ...saved, rightHidden: false };
}

/** Show Details: hides the right column, or brings it back as it was. */
export function toggleDetails(layout: ShellLayout): ShellLayout {
  return { ...layout, rightHidden: !layout.rightHidden };
}
