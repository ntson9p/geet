import type { Rect } from './clips.mjs';

export const GIF: {
  readonly width: number;
  readonly height: number;
  readonly band: number;
  readonly fps: number;
  readonly fade: number;
  readonly loopFade: number;
};
export const VIDEO: {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly fade: number;
  readonly camera: number;
  readonly titleCard: number;
  readonly endCard: number;
  readonly card: { readonly top: number; readonly bottom: number; readonly side: number };
};
export const VIDEO_ORDER: readonly string[];
export const SHORT_VIDEO_ORDER: readonly string[];
export const VIDEOS: readonly { readonly name: string; readonly order: readonly string[] }[];
export const CARDS: {
  readonly title: { readonly name: string; readonly line: string; readonly points: readonly string[] };
  readonly end: { readonly name: string; readonly line: string; readonly install: string; readonly link: string; readonly notice: string };
};

export type Mark = { t: number; type: string } & Record<string, unknown>;
export interface Recording {
  frames: { file: string; t: number }[];
  marks: Mark[];
}
export interface Segment {
  name: string;
  t0: number;
  t1: number;
  shot: Rect;
  scale: number;
  offset: number;
  duration: number;
  frames: { file: string; t: number }[];
  shots: { u: number; shot: Rect }[];
  cuts: { from: number; to: number }[];
}
export interface Timeline {
  segments: Segment[];
  captions: { at: number; text: string }[];
  keys: { at: number; text: string }[];
  pointer: (Mark & { at: number })[];
  duration: number;
}
export function timeline(rec: Recording): Timeline;
export function mergeCuts(cuts: readonly { from: number; to: number }[]): { from: number; to: number }[];
export function local(s: Segment, t: number): number;
export function wall(s: Segment, u: number): number;
export function videoArgs(listFile: string, seconds: number, out: string): string[];
export function composeAll(o: {
  root: string;
  recordings: string;
  clips: readonly string[];
  video: boolean;
  log: (...a: unknown[]) => void;
}): Promise<void>;
