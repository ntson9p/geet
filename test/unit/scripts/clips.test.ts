/**
 * POST-P14eg: the README's animated clips and the demo video, recorded again by
 * `npm run clips` (docs/screenshots.md). Held here: which clips there are and
 * where the README shows them, the clock that leaves a clip's waits out, and
 * the shape of what is in view.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CLIPS, FRAME, shotAround } from '../../../scripts/screenshots/clips.mjs';
import {
  CARDS,
  GIF,
  local,
  mergeCuts,
  SHORT_VIDEO_ORDER,
  timeline,
  VIDEO,
  VIDEO_ORDER,
  videoArgs,
  VIDEOS,
  wall,
} from '../../../scripts/screenshots/compose.mjs';
import { RECORDING_SWITCHES } from '../../../scripts/screenshots/record.mjs';
import { createRecorder, glideEase, glidePoint, LAG } from '../../../scripts/screenshots/recorder.mjs';

const root = path.resolve(__dirname, '../../..');
const read = (rel: string): string => readFileSync(path.join(root, rel), 'utf8');
const names = CLIPS.map((c) => c.name);

describe('the clips', () => {
  it('are the hero and the five the README’s tour shows', () => {
    expect([...names].sort()).toEqual(['branches', 'hero', 'log', 'merge', 'rebase', 'shelve']);
  });

  it('each has a name of its own and makes <name>.gif', () => {
    expect(new Set(names).size).toBe(names.length);
    for (const c of CLIPS) expect(c.file).toBe(`${c.name}.gif`);
  });

  it('the rebase plays last: its autostash takes every change out of the worktree and back', () => {
    expect(names.at(-1)).toBe('rebase');
    // The hero commits the Meal planner list and Shelve shelves Cart coupons: both before it.
    expect(names.indexOf('hero')).toBeLessThan(names.indexOf('rebase'));
    expect(names.indexOf('shelve')).toBeLessThan(names.indexOf('rebase'));
  });

  it('each says what happens in it, in one line a screen reader can read', () => {
    for (const c of CLIPS) {
      expect(c.alt.length, c.name).toBeGreaterThan(60);
      expect(c.alt.length, c.name).toBeLessThan(300);
      expect(c.alt, c.name).not.toMatch(/[\n"<>]/u);
    }
  });
});

describe('the video', () => {
  it('plays every clip once, the hero first', () => {
    expect([...VIDEO_ORDER].sort()).toEqual([...names].sort());
    expect(VIDEO_ORDER[0]).toBe('hero');
  });

  it('has a short one for posts that play about a minute: the hero, the merge, the rebase (owner, 2026-12-07)', () => {
    expect(SHORT_VIDEO_ORDER).toEqual(['hero', 'merge', 'rebase']);
    for (const name of SHORT_VIDEO_ORDER) expect(names).toContain(name);
    expect(VIDEOS).toEqual([
      { name: 'geet-demo', order: VIDEO_ORDER },
      { name: 'geet-demo-short', order: SHORT_VIDEO_ORDER },
    ]);
  });

  it('ends when its end card has had its time: cut at the timeline’s length', () => {
    // The frame list names its last frame twice, and ffmpeg's fps filter held the end
    // card as long again: 9 s instead of 5.
    const args = videoArgs('frames.ffconcat', 59.0997, 'out.mp4');
    expect(args[args.indexOf('-t') + 1]).toBe('59.100');
    expect(args.indexOf('-t')).toBeGreaterThan(args.indexOf('-i'));
    expect(args.at(-1)).toBe('out.mp4');
    expect(VIDEO.endCard).toBe(5);
  });

  it('is 1080p, and its window card fits under the caption', () => {
    expect([VIDEO.width, VIDEO.height]).toEqual([1920, 1080]);
    expect(VIDEO.card.top + VIDEO.card.bottom).toBeLessThan(VIDEO.height / 2);
  });

  it('names IntelliJ IDEA only to say who Geet is for, and its end card says Geet is not theirs', () => {
    expect(CARDS.title.name).toBe('Geet for Git');
    expect(CARDS.title.line).toMatch(/^Git the way IntelliJ IDEA users know it/u);
    expect(CARDS.end.notice).toMatch(/not affiliated with or endorsed by JetBrains/u);
    expect(CARDS.end.notice).toMatch(/Git is a trademark of Software Freedom Conservancy/u);
  });
});

describe('the GIFs', () => {
  it('are FRAME at 1.2 pixels per CSS pixel, under a caption band', () => {
    expect(GIF.width / FRAME.width).toBeCloseTo(1.2);
    expect(GIF.height / GIF.width).toBeCloseTo(FRAME.height / FRAME.width, 2);
    expect(GIF.band).toBeGreaterThan(30);
  });

  it('the README shows each, the hero before any other image', () => {
    const readme = read('README.md');
    const images = [
      ...[...readme.matchAll(/!\[[^\]]*\]\(([^)]+)\)|<img[^>]+src="([^"]+)"/gu)].map((m) => m[1] ?? m[2] ?? ''),
    ];
    for (const c of CLIPS) expect(images, c.file).toContain(`docs/images/${c.file}`);
    expect(images[0]).toBe('docs/images/hero.gif');
  });

  it('the README describes each as its clip does', () => {
    const readme = read('README.md');
    for (const c of CLIPS) expect(readme, c.name).toContain(`![${c.alt}](docs/images/${c.file})`);
  });

  it('are on disk, GIFs, and small enough for a store page', () => {
    for (const c of CLIPS) {
      const file = path.join(root, 'docs', 'images', c.file);
      expect(existsSync(file), c.file).toBe(true);
      expect(readFileSync(file).subarray(0, 6).toString('latin1'), c.file).toBe('GIF89a');
      expect(statSync(file).size, c.file).toBeLessThan(5 * 1024 * 1024);
    }
  });
});

describe('the clip clock', () => {
  const view = { width: 1000, height: 700, scale: 2 };
  const shot = { x: 0, y: 0, width: 1000, height: 700 };
  const rec = {
    frames: ['a', 'b', 'c', 'd', 'e'].map((file, i) => ({ file, t: [100, 103, 106, 121, 124][i] ?? 0 })),
    marks: [
      { t: 100, type: 'segment', name: 'one', shot, view },
      { t: 100.5, type: 'caption', text: 'First' },
      // A wait the clip leaves out.
      { t: 102, type: 'cut', from: 102, to: 105 },
      { t: 106, type: 'caption', text: 'Second' },
      { t: 110, type: 'end' },
      // Ten seconds between segments, laying the window out: not in the clip.
      { t: 120, type: 'segment', name: 'two', shot, view },
      { t: 122, type: 'keys', text: 'F' },
      { t: 125, type: 'end' },
    ],
  };
  const tl = timeline(rec);
  const one = tl.segments[0]!;

  it('lays the segments end to end, without their cuts or the time between them', () => {
    expect(tl.segments.map((s) => [s.name, s.offset, s.duration])).toEqual([
      ['one', 0, 7],
      ['two', 7, 5],
    ]);
    expect(tl.duration).toBe(12);
  });

  it('gives each segment the frames drawn while it recorded', () => {
    expect(tl.segments.map((s) => s.frames.map((f) => f.file))).toEqual([['a', 'b', 'c'], ['d', 'e']]);
  });

  it('puts the captions and keys on the clip’s clock', () => {
    expect(tl.captions).toEqual([
      { at: 0.5, text: 'First' },
      { at: 3, text: 'Second' },
    ]);
    expect(tl.keys).toEqual([{ at: 9, text: 'F' }]);
  });

  it('turns a time on the clip’s clock into the wall clock and back, past the cut', () => {
    for (const u of [0, 1, 1.5, 2.5, 4, 7]) expect(local(one, wall(one, u))).toBeCloseTo(u);
    expect(wall(one, 1)).toBe(101);
    expect(wall(one, 3)).toBe(106);
    // Anything inside the cut shows as its start.
    expect(local(one, 104)).toBe(2);
  });

  it('leaves out a wait inside a wait once', () => {
    expect(
      mergeCuts([
        { from: 5, to: 9 },
        { from: 1, to: 3 },
        { from: 6, to: 7 },
        { from: 8, to: 12 },
      ]),
    ).toEqual([
      { from: 1, to: 3 },
      { from: 5, to: 12 },
    ]);
    const nested = timeline({
      frames: rec.frames.slice(0, 3),
      marks: [...rec.marks.slice(0, 5), { t: 102.5, type: 'cut', from: 102.5, to: 104 }],
    });
    expect(nested.segments[0]?.duration).toBe(7);
  });

  it('refuses a segment that recorded no frames', () => {
    expect(() => timeline({ frames: [], marks: rec.marks.slice(0, 5) })).toThrow(/recorded no frames/u);
  });
});

describe('what is in view', () => {
  it('a shot has FRAME’s shape, around what it shows and centred on it', () => {
    const wide = shotAround({ x: 100, y: 100, width: 1200, height: 40 });
    expect(wide.width).toBe(1200);
    expect(wide.width / wide.height).toBeCloseTo(FRAME.width / FRAME.height);
    expect(wide.x + wide.width / 2).toBeCloseTo(700);
    expect(wide.y + wide.height / 2).toBeCloseTo(120);
    const tall = shotAround({ x: 0, y: 0, width: 100, height: 700 });
    expect([tall.width, tall.height]).toEqual([FRAME.width, FRAME.height]);
  });
});

describe('the pointer', () => {
  it('eases out and in, from where it was to where it goes', () => {
    expect(glideEase(0)).toBe(0);
    expect(glideEase(1)).toBe(1);
    expect(glideEase(0.5)).toBeCloseTo(0.5);
    expect(glideEase(-1)).toBe(0);
    expect(glideEase(2)).toBe(1);
    expect(glideEase(0.25)).toBeLessThan(0.25);
  });

  it('glides along a bow: off the straight line in the middle, on it at the ends', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 100, y: 0 };
    const start = glidePoint(from, to, 20, 0);
    const end = glidePoint(from, to, 20, 1);
    const middle = glidePoint(from, to, 20, 0.5);
    expect([start.x, start.y].map((v) => Math.abs(v))).toEqual([0, 0]);
    expect(end.x).toBeCloseTo(100);
    expect(end.y).toBeCloseTo(0);
    expect(middle.x).toBeCloseTo(50);
    expect(middle.y).toBeCloseTo(20);
  });
});

describe('a window slow to take input', () => {
  /** A stand-in for VS Code's page: its clicks take `clickMs`, everything else is instant. */
  const fakeWindow = (clickMs: number) => ({
    page: {
      evaluate: () => Promise.resolve({ width: 1000, height: 700, scale: 2 }),
      mouse: {
        move: () => Promise.resolve(),
        click: () => new Promise((resolve) => setTimeout(resolve, clickMs)),
      },
      keyboard: { press: () => Promise.resolve(), type: () => Promise.resolve() },
    },
    cdp: { on: () => undefined, send: () => Promise.resolve() },
  });
  const made: string[] = [];
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const record = async (clickMs: number) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'geet-rec-test-'));
    made.push(dir);
    const rec = createRecorder({ ...fakeWindow(clickMs), dir, log: () => undefined });
    await rec.begin('one', { x: 0, y: 0, width: 1000, height: 700 }, { x: 10, y: 10 });
    await rec.click({ x: 20, y: 10 }, { ms: 30, settle: 0 });
    await rec.end();
    return rec.marks;
  };

  it('leaves out what a click takes past a moment: the screencast’s load, not Geet', async () => {
    const marks = await record(900);
    const cuts = marks.filter((m) => m.type === 'cut') as unknown as { from: number; to: number }[];
    const ring = marks.find((m) => m.type === 'ring');
    expect(cuts).toHaveLength(1);
    // The press shows for a moment, then the clip goes on from when the window took it.
    expect(cuts[0]!.from - (ring?.t ?? 0)).toBeGreaterThan(0.15);
    expect(cuts[0]!.from - (ring?.t ?? 0)).toBeLessThan(0.3);
    expect(cuts[0]!.to - cuts[0]!.from).toBeGreaterThan(0.5);
  });

  it('leaves a click the window takes at once as it is', async () => {
    const marks = await record(20);
    expect(marks.filter((m) => m.type === 'cut')).toEqual([]);
    expect(LAG).toBeGreaterThan(0.1);
  });
});

describe('the recording', () => {
  it('draws at twice the pixels, and keeps drawing while the window is covered or minimized', () => {
    expect(RECORDING_SWITCHES).toContain('--force-device-scale-factor=2');
    expect(RECORDING_SWITCHES).toContain('--disable-backgrounding-occluded-windows');
    expect(RECORDING_SWITCHES).toContain('--disable-renderer-backgrounding');
    expect(RECORDING_SWITCHES).toContain('--disable-features=CalculateNativeWinOcclusion');
  });
});
