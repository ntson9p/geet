import { describe, expect, it } from 'vitest';
import { band, bar, CURVE_PROXIMITY, curve, drawn, edge, inView } from '../../../webview-ui/src/merge/connector';

/**
 * POST-P14dm. The shape of a connection between two panes of the connected
 * merge editor: IntelliJ's, a band whose edges are cubic curves that leave
 * and arrive level (`DiffDrawUtil.makeCurve`).
 */
describe('drawn', () => {
  it('leaves a stretch of lines as it is', () => {
    expect(drawn({ top: 10, bottom: 30 })).toEqual({ top: 10, bottom: 30 });
  });

  it('makes a place between two lines a line two pixels thick, around it', () => {
    expect(drawn({ top: 10, bottom: 10 })).toEqual({ top: 9, bottom: 11 });
    expect(drawn({ top: 10, bottom: 11.5 })).toEqual({ top: 9, bottom: 11 });
    expect(drawn({ top: 0, bottom: 0 })).toEqual({ top: -1, bottom: 1 });
  });
});

describe('the curves', () => {
  it('have their control points at three and seven tenths of the way, level with each end', () => {
    expect(CURVE_PROXIMITY).toBe(0.3);
    expect(curve(0, 100, 10, 50)).toBe('M0 10C30 10 70 50 100 50');
    // Two ends at one height: a straight line.
    expect(curve(10, 44, 5, 5)).toBe('M10 5C20.2 5 33.8 5 44 5');
  });

  it('close a band: its top from one pane to the other, its foot back', () => {
    expect(band(60, 94, { top: 57, bottom: 76 }, { top: 76, bottom: 95 })).toBe(
      'M60 57C70.2 57 83.8 76 94 76L94 95C83.8 95 70.2 76 60 76Z',
    );
  });

  it('draw one edge of a resolved change: level across a gutter, the curve, level again', () => {
    expect(edge(0, 60, 94, 136, 57, 76)).toBe('M0 57H60C70.2 57 83.8 76 94 76H136');
  });

  it('cross a gutter as a level bar', () => {
    expect(bar(0, 60, { top: 57, bottom: 76 })).toBe('M0 57H60V76H0Z');
    expect(bar(94, 136, { top: 76, bottom: 95 })).toBe('M94 76H136V95H94Z');
  });
});

describe('inView', () => {
  it('draws a connection while either of its ends is in the view', () => {
    expect(inView({ top: -50, bottom: -10 }, { top: 5, bottom: 20 }, 400)).toBe(true);
    expect(inView({ top: 401, bottom: 420 }, { top: 500, bottom: 520 }, 400)).toBe(true); // within the two pixels of slack
  });

  it('skips one whose ends are both above, or both below', () => {
    expect(inView({ top: -50, bottom: -10 }, { top: -40, bottom: -5 }, 400)).toBe(false);
    expect(inView({ top: 500, bottom: 520 }, { top: 410, bottom: 430 }, 400)).toBe(false);
  });

  it('draws one that crosses the whole view, from above it to below it', () => {
    expect(inView({ top: -300, bottom: -100 }, { top: 900, bottom: 950 }, 400)).toBe(true);
  });
});
