/**
 * POST-P14dm · which line of one pane sits beside a line of another, for the
 * connected merge editor's scrolling.
 *
 * Two panes scroll together by lines, not by pixels: outside a chunk a line
 * stays beside its twin, and through a chunk the shorter side waits at the
 * chunk's foot until the longer one has passed (IntelliJ's
 * `BaseSyncScrollable`). That waiting is what lets a ten-line block and its
 * two-line counterpart both stay on screen, joined by their connection.
 *
 * Pure.
 */
import type { LineRange } from './lines';

/** A place where two panes are known to be level: line `a` of one, line `b` of the other. */
export type SyncPoint = readonly [a: number, b: number];

/**
 * The level places between two panes: both tops, each chunk's top and foot,
 * both ends. `ranges` are the chunks' lines in each pane, in order.
 */
export function syncPoints(
  ranges: ReadonlyArray<readonly [LineRange, LineRange]>,
  lineCountA: number,
  lineCountB: number,
): SyncPoint[] {
  const points: SyncPoint[] = [[0, 0]];
  for (const [a, b] of ranges) {
    points.push([a.start, b.start], [a.end, b.end]);
  }
  points.push([lineCountA, lineCountB]);
  return points;
}

/**
 * The line of the second pane beside `line` of the first. `fromFirst: false`
 * reads the points the other way round.
 */
export function transferLine(points: readonly SyncPoint[], line: number, fromFirst = true): number {
  const m = fromFirst ? 0 : 1;
  const s = fromFirst ? 1 : 0;
  let prev: SyncPoint = points[0] ?? [0, 0];
  for (let i = 1; i < points.length; i++) {
    const point = points[i] as SyncPoint;
    if (point[m] > line) {
      const span = point[s] - prev[s];
      return prev[s] + Math.min(line - prev[m], Math.max(0, span));
    }
    prev = point;
  }
  // Past the last point: keep the distance from the end.
  return prev[s] + (line - prev[m]);
}
