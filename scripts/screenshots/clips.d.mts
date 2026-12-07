export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export const FRAME: { readonly width: number; readonly height: number };
export function shotAround(r: Rect): Rect;
export interface Clip {
  readonly name: string;
  readonly title: string;
  readonly file: string;
  readonly alt: string;
  run(d: unknown, rec: unknown): Promise<void>;
  cleanUp?(d: unknown): Promise<void>;
}
export const CLIPS: readonly Clip[];
