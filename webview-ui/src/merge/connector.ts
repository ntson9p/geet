/**
 * POST-P14dm · the shape of a connection between two panes of the connected
 * merge editor.
 *
 * IntelliJ draws a change's flow from one editor to the next as a band whose
 * top and foot are cubic curves, level where they leave an editor and
 * steepest in the middle (`DiffDrawUtil.makeCurve`, control points at 0.3 and
 * 0.7 of the way). A place between two lines, where a side has nothing, is a
 * band two pixels tall, so an insertion's connection ends in a point of a
 * line and not in nothing (`DividerPolygon.paint`).
 *
 * Pure: numbers in, SVG path data out.
 */

/** IntelliJ's `CTRL_PROXIMITY_X`. */
export const CURVE_PROXIMITY = 0.3;

/** A stretch of a pane, in pixels from the top of the row the panes share. */
export interface Stretch {
  top: number;
  bottom: number;
}

/** The stretch as it is drawn: one of under two pixels becomes a two pixel line around its top. */
export function drawn(stretch: Stretch): Stretch {
  if (stretch.bottom - stretch.top < 2) return { top: stretch.top - 1, bottom: stretch.top + 1 };
  return stretch;
}

const n = (value: number): string => (Math.round(value * 100) / 100).toString();

/** One curve from `(x1, y1)` to `(x2, y2)`, leaving and arriving level. */
export function curve(x1: number, x2: number, y1: number, y2: number): string {
  const w = x2 - x1;
  return `M${n(x1)} ${n(y1)}C${n(x1 + w * CURVE_PROXIMITY)} ${n(y1)} ${n(x1 + w * (1 - CURVE_PROXIMITY))} ${n(y2)} ${n(x2)} ${n(y2)}`;
}

/** The closed band between stretch `a` at `x1` and stretch `b` at `x2`. */
export function band(x1: number, x2: number, a: Stretch, b: Stretch): string {
  const w = x2 - x1;
  const c1 = x1 + w * CURVE_PROXIMITY;
  const c2 = x1 + w * (1 - CURVE_PROXIMITY);
  return (
    `M${n(x1)} ${n(a.top)}` +
    `C${n(c1)} ${n(a.top)} ${n(c2)} ${n(b.top)} ${n(x2)} ${n(b.top)}` +
    `L${n(x2)} ${n(b.bottom)}` +
    `C${n(c2)} ${n(b.bottom)} ${n(c1)} ${n(a.bottom)} ${n(x1)} ${n(a.bottom)}Z`
  );
}

/**
 * One edge of a connection as a line: level from `x0` to `x1`, the curve to
 * `x2`, level again to `x3`. A resolved change keeps only its two edges.
 */
export function edge(x0: number, x1: number, x2: number, x3: number, ya: number, yb: number): string {
  const w = x2 - x1;
  return (
    `M${n(x0)} ${n(ya)}H${n(x1)}` +
    `C${n(x1 + w * CURVE_PROXIMITY)} ${n(ya)} ${n(x1 + w * (1 - CURVE_PROXIMITY))} ${n(yb)} ${n(x2)} ${n(yb)}` +
    `H${n(x3)}`
  );
}

/** A level bar, for the part of a connection that crosses a gutter. */
export function bar(x1: number, x2: number, stretch: Stretch): string {
  return `M${n(x1)} ${n(stretch.top)}H${n(x2)}V${n(stretch.bottom)}H${n(x1)}Z`;
}

/** Whether any part of the two stretches is inside a view `height` tall. */
export function inView(a: Stretch, b: Stretch, height: number): boolean {
  const top = Math.min(a.top, b.top);
  const bottom = Math.max(a.bottom, b.bottom);
  return bottom >= -2 && top <= height + 2;
}
