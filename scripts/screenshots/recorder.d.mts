import type { Rect } from './clips.mjs';

export interface Point {
  x: number;
  y: number;
}
export const LAG: number;
export function glideEase(t: number): number;
export function glidePoint(from: Point, to: Point, bow: number, e: number): Point;
export interface Recorder {
  readonly marks: ({ t: number; type: string } & Record<string, unknown>)[];
  begin(name: string, shot: Rect, pointer?: Point): Promise<void>;
  end(): Promise<void>;
  pointTo(target: Point, opts?: { ms?: number }): Promise<Point>;
  click(target: Point, opts?: { ms?: number; settle?: number; button?: 'left' | 'right'; end?: boolean }): Promise<void>;
  type(text: string, opts?: { delay?: number }): Promise<void>;
  press(combo: string, label?: string): Promise<void>;
}
export function createRecorder(o: {
  page: unknown;
  cdp: unknown;
  dir: string;
  log: (...a: unknown[]) => void;
  format?: 'png' | 'jpeg';
}): Recorder;
