import { describe, expect, it } from 'vitest';
import { MENU_MARGIN, placeMenu, submenuHasRoom } from '../../../webview-ui/src/lib/menuPlace';

const VIEW = { width: 1000, height: 600 };
const SIZE = { width: 220, height: 120 };

describe('placeMenu (where a menu stands in its webview)', () => {
  it('opens where it is asked to when it fits', () => {
    expect(placeMenu({ x: 100, y: 50 }, SIZE, VIEW)).toEqual({ x: 100, y: 50 });
  });

  it('is pushed back inside the webview, a margin from its edges', () => {
    expect(placeMenu({ x: 900, y: 550 }, SIZE, VIEW)).toEqual({
      x: VIEW.width - SIZE.width - MENU_MARGIN,
      y: VIEW.height - SIZE.height - MENU_MARGIN,
    });
    expect(placeMenu({ x: -20, y: -5 }, SIZE, VIEW)).toEqual({ x: MENU_MARGIN, y: MENU_MARGIN });
  });

  describe('a submenu (POST-P14cg)', () => {
    it('opens to the right of its menu when there is room', () => {
      // Its menu stands from 300 to 520; the submenu starts 2 pixels inside its right edge.
      expect(placeMenu({ x: 518, y: 80, flipX: 302 }, SIZE, VIEW)).toEqual({ x: 518, y: 80 });
    });

    it("opens leftwards from its menu's left edge when the right has no room, as VS Code's do", () => {
      // The eye's menu at the right end of the log's toolbar: 770 to 996.
      expect(placeMenu({ x: 994, y: 200, flipX: 772 }, SIZE, VIEW)).toEqual({ x: 772 - SIZE.width, y: 200 });
    });

    it('is pushed back inside when neither side has room', () => {
      const narrow = { width: 400, height: 600 };
      expect(placeMenu({ x: 300, y: 10, flipX: 100 }, SIZE, narrow)).toEqual({
        x: narrow.width - SIZE.width - MENU_MARGIN,
        y: 10,
      });
    });

    it('keeps a top-level menu, which has no parent edge, pushed back inside as before', () => {
      expect(placeMenu({ x: 994, y: 200 }, SIZE, VIEW)).toEqual({ x: VIEW.width - SIZE.width - MENU_MARGIN, y: 200 });
    });
  });

  /**
   * POST-P14el: pushed back over its menu, a submenu covered the rows under the
   * one that opened it, and in the sidebar all of them. Without room it opens
   * in its menu's place instead (`Menu`).
   */
  describe('submenuHasRoom (a submenu beside its menu, or in its place)', () => {
    it('has room on the right where it opens there', () => {
      expect(submenuHasRoom({ x: 518, y: 80, flipX: 302 }, SIZE, VIEW)).toBe(true);
    });

    it('has room on the right up to the margin, and not a pixel past it', () => {
      const edge = VIEW.width - SIZE.width - MENU_MARGIN;
      expect(submenuHasRoom({ x: edge, y: 80 }, SIZE, VIEW)).toBe(true);
      expect(submenuHasRoom({ x: edge + 1, y: 80 }, SIZE, VIEW)).toBe(false);
    });

    it('has room on the left where it opens leftwards, as placeMenu puts it', () => {
      const at = { x: 994, y: 200, flipX: 772 };
      expect(submenuHasRoom(at, SIZE, VIEW)).toBe(true);
      // Clear of its menu: it ends where the menu starts.
      expect(placeMenu(at, SIZE, VIEW).x + SIZE.width).toBe(at.flipX);
    });

    it('has room on the left down to the margin, and not a pixel short of it', () => {
      const narrow = { width: 400, height: 600 };
      expect(submenuHasRoom({ x: 390, y: 10, flipX: SIZE.width + MENU_MARGIN }, SIZE, narrow)).toBe(true);
      expect(submenuHasRoom({ x: 390, y: 10, flipX: SIZE.width + MENU_MARGIN - 1 }, SIZE, narrow)).toBe(false);
    });

    it('has none where neither side has it, where placeMenu would push it over its menu', () => {
      const narrow = { width: 400, height: 600 };
      const at = { x: 300, y: 10, flipX: 100 };
      expect(submenuHasRoom(at, SIZE, narrow)).toBe(false);
      expect(placeMenu(at, SIZE, narrow).x).toBeLessThan(at.x);
    });

    it('has none in a sidebar, where its menu is as wide as the view', () => {
      // A 300-pixel sidebar; its menu stands from 4 to 296.
      const side = { width: 300, height: 800 };
      expect(submenuHasRoom({ x: 294, y: 120, flipX: 6 }, { width: 240, height: 200 }, side)).toBe(false);
    });

    it('has no left side to try without a parent edge', () => {
      expect(submenuHasRoom({ x: 994, y: 200 }, SIZE, VIEW)).toBe(false);
    });

    it('does not mind its height: a tall one is moved up beside its menu, not over it', () => {
      expect(submenuHasRoom({ x: 518, y: 580, flipX: 302 }, { width: 220, height: 500 }, VIEW)).toBe(true);
    });
  });
});
