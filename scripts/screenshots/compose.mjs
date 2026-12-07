/**
 * Turns the clips' recordings (record.mjs) into what people see
 * (docs/screenshots.md):
 *
 * - `docs/images/<clip>.gif`: the clip's frame with its caption in a band
 *   above it, 15 frames a second, looping; a change of shot is a cut.
 * - `out/clips/geet-demo.mp4`: every clip in order between a title card and
 *   an end card, 1920×1080 at 30 frames a second, the window as a card on a
 *   dark background with the caption above it; a change of shot is a camera
 *   move and clips cross-fade.
 * - `out/clips/geet-demo-short.mp4`: the same with three of the clips, about
 *   a minute long.
 *
 * Each frame is drawn by a headless Chromium (Playwright's) from the recorded
 * frames, scaled and cropped by CSS, so captions get real type; ffmpeg encodes
 * the frames. A frame that would come out the same as the one before is not
 * drawn again, only held longer.
 *
 *   node scripts/screenshots/compose.mjs [--work <folder>] [--only hero,log] [--no-video]
 *
 * composes kept recordings (`npm run clips -- --keep`) again.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { upperDriveLetter } from '../driveLetter.mjs';
import { FRAME } from './clips.mjs';
import { defaultWorkFolder } from './demo.mjs';
import { glideEase, glidePoint } from './recorder.mjs';
import { playwright } from './vscode.mjs';

/** The GIFs: FRAME at 1.2 pixels per CSS pixel under a caption band. */
export const GIF = {
  width: 1200,
  height: Math.round((1200 * FRAME.height) / FRAME.width),
  band: 52,
  fps: 15,
  /** A cut between segments: a short cross-fade. */
  fade: 0.2,
  /** From the last frame back to the first, so the loop has no jump. */
  loopFade: 0.4,
};

/** The video. */
export const VIDEO = {
  width: 1920,
  height: 1080,
  fps: 30,
  /** Between segments and between clips. */
  fade: 0.5,
  /** How long a change of shot takes. */
  camera: 0.7,
  titleCard: 3.4,
  endCard: 5,
  /** Where the window card goes: under the caption. */
  card: { top: 168, bottom: 70, side: 120 },
};

/** The video's clips, in order; the GIFs are any of them. */
export const VIDEO_ORDER = ['hero', 'shelve', 'log', 'branches', 'rebase', 'merge'];

/**
 * The short video's clips, in order: about a minute with the cards, for
 * posts that play a minute or so (Reddit, X). Changelists and a partial
 * commit, a merge, an interactive rebase.
 */
export const SHORT_VIDEO_ORDER = ['hero', 'merge', 'rebase'];

/** The videos: `out/clips/<name>.mp4`, each the title card, its clips, the end card. */
export const VIDEOS = [
  { name: 'geet-demo', order: VIDEO_ORDER },
  { name: 'geet-demo-short', order: SHORT_VIDEO_ORDER },
];

/** What the title and end cards say. */
export const CARDS = {
  title: {
    name: 'Geet for Git',
    line: 'Git the way IntelliJ IDEA users know it, in VS Code',
    points: ['Changelists', 'Partial commits', 'Shelve', 'Log & graph', 'Interactive rebase', 'Three-way merge'],
  },
  end: {
    name: 'Geet for Git',
    line: 'Free, on the VS Code Marketplace and Open VSX',
    install: 'ext install ntson9p.geet',
    link: 'github.com/ntson9p/geet',
    notice:
      'Geet is an independent project, not affiliated with or endorsed by JetBrains or the Git project. ' +
      'IntelliJ IDEA is a trademark of JetBrains s.r.o.; Git is a trademark of Software Freedom Conservancy.',
  },
};

const root = upperDriveLetter(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'));

/** @typedef {import('./recorder.mjs').Rect} Rect */
/** @typedef {import('./recorder.mjs').Mark} Mark */
/**
 * @typedef {{ name: string, t0: number, t1: number, shot: Rect, scale: number, offset: number, duration: number,
 *   frames: { file: string, t: number }[], shots: { u: number, shot: Rect }[], cuts: { from: number, to: number }[] }} Segment
 * @typedef {{ segments: Segment[], captions: { at: number, text: string }[], keys: { at: number, text: string }[],
 *   pointer: (Mark & { at: number })[], duration: number }} Timeline
 * @typedef {{ x: number, y: number, alpha: number, pressed: boolean, rings: { x: number, y: number, age: number, right: boolean }[] }} Pointer
 * @typedef {{ kind: 'clip', src: string, shot: Rect, scale: number, caps: [string, string], capMix: number,
 *   keys: string, keysAlpha: number, pointer: Pointer } | { kind: 'card', card: 'title' | 'end' }} Scene
 */

/** Ease in and out (cubic). */
const ease = (/** @type {number} */ t) => {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
};

/** @param {Rect} a @param {Rect} b @param {number} e */
const mix = (a, b, e) => ({
  x: a.x + (b.x - a.x) * e,
  y: a.y + (b.y - a.y) * e,
  width: a.width + (b.width - a.width) * e,
  height: a.height + (b.height - a.height) * e,
});

/**
 * A recording's segments, laid end to end on the clip's own clock, with its
 * captions and keys on that clock.
 *
 * @param {{ frames: { file: string, t: number }[], marks: Mark[] }} rec
 * @returns {Timeline}
 */
export function timeline(rec) {
  /** @type {Segment[]} */
  const segments = [];
  /** @type {Segment | undefined} */
  let open;
  for (const m of rec.marks) {
    if (m.type === 'segment') {
      open = { name: m.name, t0: m.t, t1: m.t, shot: m.shot, scale: m.view.scale, offset: 0, duration: 0, frames: [], shots: [], cuts: [] };
      segments.push(open);
    } else if (m.type === 'end' && open) {
      open.t1 = m.t;
      open = undefined;
    }
  }
  let offset = 0;
  for (const s of segments) {
    s.frames = rec.frames.filter((f) => f.t >= s.t0 - 0.05 && f.t <= s.t1 + 0.05);
    if (s.frames.length === 0) throw new Error(`segment ${s.name} recorded no frames`);
    s.cuts = mergeCuts(rec.marks.flatMap((m) => (m.type === 'cut' && m.from >= s.t0 && m.to <= s.t1 ? [{ from: m.from, to: m.to }] : [])));
    s.offset = offset;
    s.duration = s.t1 - s.t0 - s.cuts.reduce((sum, c) => sum + (c.to - c.from), 0);
    offset += s.duration;
  }
  /** A wall-clock time on the clip's clock: between segments, the next one's start. */
  const at = (/** @type {number} */ t) => {
    for (const s of segments) {
      if (t < s.t0) return s.offset;
      if (t <= s.t1) return s.offset + local(s, t);
    }
    return offset;
  };
  for (const m of rec.marks) {
    if (m.type !== 'shot') continue;
    const s = segments.find((x) => m.t <= x.t1) ?? segments[segments.length - 1];
    s.shots.push({ u: local(s, Math.max(s.t0, m.t)), shot: m.shot });
  }
  return {
    segments,
    captions: rec.marks.flatMap((m) => (m.type === 'caption' ? [{ at: at(m.t), text: m.text }] : [])),
    keys: rec.marks.flatMap((m) => (m.type === 'keys' ? [{ at: at(m.t), text: m.text }] : [])),
    pointer: rec.marks.flatMap((m) =>
      m.type === 'pointer' || m.type === 'glide' || m.type === 'press' || m.type === 'ring' ? [{ ...m, at: at(m.t) }] : [],
    ),
    duration: offset,
  };
}

/**
 * Cuts in time order, those that overlap (a wait inside a wait) made one, so
 * no moment is left out twice.
 *
 * @param {{ from: number, to: number }[]} cuts
 */
export function mergeCuts(cuts) {
  /** @type {{ from: number, to: number }[]} */
  const merged = [];
  for (const c of [...cuts].sort((a, b) => a.from - b.from)) {
    const last = merged[merged.length - 1];
    if (last && c.from <= last.to) last.to = Math.max(last.to, c.to);
    else merged.push({ ...c });
  }
  return merged;
}

/** A wall-clock time inside a segment, as seconds into it: what its cuts leave out does not count. */
export function local(/** @type {Segment} */ s, /** @type {number} */ t) {
  let u = t - s.t0;
  for (const c of s.cuts) {
    if (t >= c.to) u -= c.to - c.from;
    else if (t > c.from) u -= t - c.from;
  }
  return u;
}

/** The wall-clock time `u` seconds into a segment, past its cuts. */
export function wall(/** @type {Segment} */ s, /** @type {number} */ u) {
  let t = s.t0 + u;
  for (const c of [...s.cuts].sort((a, b) => a.from - b.from)) {
    if (t >= c.from) t += c.to - c.from;
  }
  return t;
}

/** The recorded frame on screen `u` seconds into a segment. */
function frameAt(/** @type {Segment} */ s, /** @type {number} */ u) {
  const t = wall(s, u);
  let pick = s.frames[0];
  for (const f of s.frames) {
    if (f.t <= t) pick = f;
    else break;
  }
  return pick;
}

/** The shot `u` seconds into a segment: cut (`move` 0) or moving over `move` seconds. */
function shotAt(/** @type {Segment} */ s, /** @type {number} */ u, /** @type {number} */ move) {
  let shot = s.shot;
  for (const c of s.shots) {
    if (c.u > u) break;
    shot = move > 0 ? mix(shot, c.shot, ease((u - c.u) / move)) : c.shot;
  }
  return shot;
}

/** The caption (and the one it is fading from) at clip time `t`. */
function captionAt(/** @type {Timeline} */ tl, /** @type {number} */ t, fade = 0.4) {
  let now = '';
  let before = '';
  let since = Infinity;
  for (const c of tl.captions) {
    if (c.at > t) break;
    before = now;
    now = c.text;
    since = t - c.at;
  }
  // The old one fades out, then the new one in: two lines of text over each other read as neither.
  if (since >= fade) return { caps: /** @type {[string, string]} */ (['', now]), capMix: 1 };
  if (since < fade / 2) return { caps: /** @type {[string, string]} */ ([before, '']), capMix: ease(since / (fade / 2)) };
  return { caps: /** @type {[string, string]} */ (['', now]), capMix: ease((since - fade / 2) / (fade / 2)) };
}

/** The keys on screen at clip time `t`, and how visible. */
function keysAt(/** @type {Timeline} */ tl, /** @type {number} */ t) {
  let text = '';
  let shown = '';
  let since = Infinity;
  for (const k of tl.keys) {
    if (k.at > t) break;
    if (k.text) shown = k.text;
    text = k.text;
    since = t - k.at;
  }
  if (text) return { keys: text, keysAlpha: ease(since / 0.12) };
  return { keys: shown, keysAlpha: shown ? 1 - ease(since / 0.25) : 0 };
}

/** How long a click's ring shows. */
const RING_S = 0.5;

/**
 * The pointer at clip time `t`: where (CSS pixels of the window), how visible,
 * whether a button is down, and the rings of recent clicks.
 *
 * @param {Timeline} tl
 * @param {number} t
 * @returns {Pointer}
 */
function pointerAt(tl, t) {
  let x = -50;
  let y = -50;
  let visible = false;
  let since = Infinity;
  let pressed = false;
  /** @type {Pointer['rings']} */
  const rings = [];
  for (const m of tl.pointer) {
    if (m.at > t) break;
    if (m.type === 'pointer') {
      if (m.visible !== visible) since = t - m.at;
      ({ x, y } = m);
      visible = m.visible;
    } else if (m.type === 'glide') {
      const p = glidePoint(m.from, m.to, m.bow, glideEase((t - m.at) / (m.ms / 1000)));
      ({ x, y } = p);
    } else if (m.type === 'press') {
      pressed = m.down;
    } else if (m.type === 'ring' && t - m.at < RING_S) {
      rings.push({ x: m.x, y: m.y, age: (t - m.at) / RING_S, right: m.right });
    }
  }
  const alpha = visible ? ease(since / 0.15) : 1 - ease(since / 0.2);
  return { x, y, alpha: Number.isFinite(alpha) ? alpha : visible ? 1 : 0, pressed, rings };
}

/**
 * The clip's scene at clip time `t` (0 to its duration), and the scene it is
 * fading in over, if any.
 *
 * @param {Timeline} tl
 * @param {number} t
 * @param {{ move: number, fade: number }} o
 * @returns {{ over: Scene, under?: Scene, alpha: number }}
 */
function clipAt(tl, t, o) {
  const k = Math.max(0, tl.segments.findLastIndex((s) => s.offset <= t));
  const s = tl.segments[k];
  const u = Math.min(s.duration, t - s.offset);
  const scene = (/** @type {Segment} */ seg, /** @type {number} */ uu) => ({
    kind: /** @type {const} */ ('clip'),
    src: pathToFileURL(frameAt(seg, uu).file).href,
    shot: shotAt(seg, uu, o.move),
    scale: seg.scale,
    ...captionAt(tl, seg.offset + uu),
    ...keysAt(tl, seg.offset + uu),
    pointer: pointerAt(tl, seg.offset + uu),
  });
  const over = scene(s, u);
  if (k > 0 && u < o.fade) {
    const p = tl.segments[k - 1];
    return { over, under: scene(p, p.duration), alpha: ease(u / o.fade) };
  }
  return { over, alpha: 1 };
}

/** The page that draws the frames: the GIF's band and view, or the video's background, card and caption. */
function pageHtml(/** @type {'gif' | 'video'} */ mode) {
  const icon = pathToFileURL(path.join(root, 'media', 'icon.png')).href;
  const font = `'Segoe UI Variable Display', 'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif`;
  const W = mode === 'gif' ? GIF.width : VIDEO.width;
  const H = mode === 'gif' ? GIF.height + GIF.band : VIDEO.height;
  const card = videoCard();
  const css = `
    html, body { margin: 0; background: #000; }
    body { width: ${W}px; height: ${H}px; overflow: hidden; font-family: ${font}; -webkit-font-smoothing: antialiased; }
    .scene { position: absolute; inset: 0; overflow: hidden; }
    .view { position: absolute; overflow: hidden; background: #1f1f1f; }
    .view img { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
    .view .pointer { position: absolute; left: 0; top: 0; width: 22px; height: 30px; transform-origin: 0 0;
      filter: drop-shadow(0 1px 2px rgba(0,0,0,.6)); }
    .view .ring { position: absolute; left: 0; top: 0; width: 36px; height: 36px; border-radius: 50%; box-sizing: border-box; }
    .cap { position: absolute; white-space: nowrap; }
    .keys { position: absolute; display: flex; gap: 8px; }
    .keys kbd { font: 600 ${mode === 'gif' ? 20 : 30}px/1 ${font}; color: #fff; background: rgba(32,32,36,.94);
      border: 1px solid rgba(255,255,255,.28); border-bottom-width: 3px; border-radius: 8px;
      padding: ${mode === 'gif' ? '7px 12px' : '10px 18px'}; box-shadow: 0 6px 18px rgba(0,0,0,.45); }
    ${
      mode === 'gif'
        ? `.scene { background: #181818; }
    .band { position: absolute; left: 0; top: 0; width: ${W}px; height: ${GIF.band}px; background: #181818; border-bottom: 1px solid #2b2b2b; box-sizing: border-box; }
    .band .logo { position: absolute; left: 18px; top: 13px; width: 26px; height: 26px; }
    .band .cap { left: 58px; top: 0; line-height: ${GIF.band - 1}px; font-size: 22px; font-weight: 600; color: #f0f0f0; letter-spacing: .1px; }
    .view { left: 0; top: ${GIF.band}px; width: ${GIF.width}px; height: ${GIF.height}px; }
    .keys { left: 0; right: 0; bottom: 22px; justify-content: center; }`
        : `.scene { background: radial-gradient(1200px 700px at 12% -10%, rgba(55,148,255,.20), transparent 60%),
        radial-gradient(900px 600px at 110% 120%, rgba(160,90,255,.14), transparent 60%), linear-gradient(160deg, #10131a, #171b24); }
    .cardbox { position: absolute; left: ${card.x}px; top: ${card.y}px; width: ${card.width}px; height: ${card.height}px;
      border-radius: 14px; box-shadow: 0 30px 80px rgba(0,0,0,.55), 0 0 0 1px rgba(255,255,255,.09); overflow: hidden; }
    .view { left: 0; top: 0; width: ${card.width}px; height: ${card.height}px; }
    .capline { position: absolute; left: 0; right: 0; top: 0; height: ${VIDEO.card.top}px; }
    .capline .cap { left: 0; right: 0; top: 54px; text-align: center; font-size: 50px; font-weight: 650; color: #fff; letter-spacing: -.2px; }
    .brand { position: absolute; left: 0; right: 0; bottom: 22px; text-align: center; font-size: 22px; color: rgba(255,255,255,.55); }
    .brand img { width: 24px; height: 24px; vertical-align: -5px; margin-right: 10px; }
    .keys { left: 0; right: 0; top: ${card.y + card.height - 96}px; justify-content: center; }
    .titlecard, .endcard { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; color: #fff; text-align: center; }
    .titlecard .big, .endcard .big { width: 168px; height: 168px; margin-bottom: 34px; filter: drop-shadow(0 18px 40px rgba(0,0,0,.5)); }
    .titlecard h1, .endcard h1 { margin: 0; font-size: 96px; font-weight: 700; letter-spacing: -1.5px; }
    .titlecard p, .endcard p { margin: 22px 0 0; font-size: 40px; font-weight: 500; color: rgba(255,255,255,.86); }
    .titlecard .points { margin-top: 44px; display: flex; gap: 14px; flex-wrap: wrap; justify-content: center; max-width: 1500px; }
    .titlecard .points span { font-size: 28px; font-weight: 600; padding: 10px 20px; border-radius: 999px; background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.16); }
    .endcard code { margin-top: 38px; font: 600 40px/1 'Cascadia Code', Consolas, monospace; padding: 18px 30px; border-radius: 12px; background: rgba(0,0,0,.35); border: 1px solid rgba(255,255,255,.18); }
    .endcard .link { margin-top: 30px; font-size: 34px; color: #8ab8ff; }
    .endcard .notice { position: absolute; bottom: 34px; left: 160px; right: 160px; font-size: 19px; color: rgba(255,255,255,.45); }`
    }`;
  const titleCard = `<div class="titlecard"><img class="big" src="${icon}"><h1>${CARDS.title.name}</h1><p>${CARDS.title.line}</p>
    <div class="points">${CARDS.title.points.map((p) => `<span>${p}</span>`).join('')}</div></div>`;
  const endCard = `<div class="endcard"><img class="big" src="${icon}"><h1>${CARDS.end.name}</h1><p>${CARDS.end.line}</p>
    <code>${CARDS.end.install}</code><div class="link">${CARDS.end.link}</div><div class="notice">${CARDS.end.notice}</div></div>`;
  const scene = (id) =>
    mode === 'gif'
      ? `<div class="scene" id="${id}"><div class="band"><img class="logo" src="${icon}"><div class="cap c0"></div><div class="cap c1"></div></div>
        <div class="view"><img><div class="rings"></div><svg class="pointer" viewBox="0 0 22 30" width="22" height="30"><path d="M2 2 L2 23.5 L7.2 18.6 L10.9 27.2 L14.9 25.5 L11.3 17.1 L18.4 17.1 Z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg></div><div class="keys"></div></div>`
      : `<div class="scene" id="${id}"><div class="clip"><div class="capline"><div class="cap c0"></div><div class="cap c1"></div></div>
        <div class="cardbox"><div class="view"><img><div class="rings"></div><svg class="pointer" viewBox="0 0 22 30" width="22" height="30"><path d="M2 2 L2 23.5 L7.2 18.6 L10.9 27.2 L14.9 25.5 L11.3 17.1 L18.4 17.1 Z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg></div></div><div class="keys"></div>
        <div class="brand"><img src="${icon}">Geet for Git · a VS Code extension</div></div>
        <div class="card-title" style="display:none">${titleCard}</div><div class="card-end" style="display:none">${endCard}</div></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${scene('under')}${scene('over')}</body></html>`;
}

/** The window card's box in the video. */
function videoCard() {
  const { top, bottom, side } = VIDEO.card;
  const maxW = VIDEO.width - 2 * side;
  const maxH = VIDEO.height - top - bottom;
  const aspect = FRAME.width / FRAME.height;
  const width = Math.round(Math.min(maxW, maxH * aspect));
  const height = Math.round(width / aspect);
  return { x: Math.round((VIDEO.width - width) / 2), y: top, width, height };
}

/** Draws a state in the page: the scene under, the scene over it at `alpha`. */
async function draw(/** @type {import('@playwright/test').Page} */ page, /** @type {object} */ state) {
  await page.evaluate(async (st) => {
    const apply = async (id, scene, alpha) => {
      const el = /** @type {HTMLElement} */ (document.getElementById(id));
      if (!scene) {
        el.style.opacity = '0';
        return;
      }
      el.style.opacity = String(alpha);
      const clip = /** @type {HTMLElement | null} */ (el.querySelector('.clip'));
      const title = /** @type {HTMLElement | null} */ (el.querySelector('.card-title'));
      const end = /** @type {HTMLElement | null} */ (el.querySelector('.card-end'));
      if (scene.kind === 'card') {
        if (clip) clip.style.display = 'none';
        if (title) title.style.display = scene.card === 'title' ? '' : 'none';
        if (end) end.style.display = scene.card === 'end' ? '' : 'none';
        return;
      }
      if (clip) clip.style.display = '';
      if (title) title.style.display = 'none';
      if (end) end.style.display = 'none';
      const view = /** @type {HTMLElement} */ (el.querySelector('.view'));
      const img = /** @type {HTMLImageElement} */ (view.querySelector('img'));
      if (img.dataset.src !== scene.src) {
        img.dataset.src = scene.src;
        img.src = scene.src;
        await img.decode();
      }
      // The shot (CSS pixels of the window) fills the view; the image is `scale` pixels per CSS pixel.
      const k = view.clientWidth / (scene.shot.width * scene.scale);
      img.style.transform = `scale(${k}) translate(${-scene.shot.x * scene.scale}px, ${-scene.shot.y * scene.scale}px)`;
      // The pointer and the rings, in the shot's place and size.
      const per = view.clientWidth / scene.shot.width;
      const pointer = /** @type {SVGElement} */ (view.querySelector('.pointer'));
      const px = (scene.pointer.x - scene.shot.x) * per;
      const py = (scene.pointer.y - scene.shot.y) * per;
      // The arrow's tip is 2 px into its box.
      pointer.style.transform = `translate(${px - 2 * per}px, ${py - 2 * per}px) scale(${per * (scene.pointer.pressed ? 0.86 : 1)})`;
      pointer.style.opacity = String(scene.pointer.alpha);
      const rings = /** @type {HTMLElement} */ (view.querySelector('.rings'));
      rings.replaceChildren(
        ...scene.pointer.rings.map((r) => {
          const ring = document.createElement('div');
          ring.className = 'ring';
          const grow = 1 - (1 - r.age) ** 3;
          const color = r.right ? '255,183,77' : '55,148,255';
          ring.style.border = `${2.5 * per}px solid rgba(${color},${0.95 * (1 - r.age)})`;
          ring.style.background = `rgba(${color},${0.2 * (1 - r.age)})`;
          ring.style.width = ring.style.height = `${36 * per}px`;
          ring.style.transform = `translate(${(r.x - scene.shot.x) * per - 18 * per}px, ${(r.y - scene.shot.y) * per - 18 * per}px) scale(${0.3 + 0.7 * grow})`;
          return ring;
        }),
      );
      const caps = el.querySelectorAll('.cap');
      caps[0].textContent = scene.caps[0];
      caps[1].textContent = scene.caps[1];
      /** @type {HTMLElement} */ (caps[0]).style.opacity = String(1 - scene.capMix);
      /** @type {HTMLElement} */ (caps[1]).style.opacity = String(scene.capMix);
      const keys = /** @type {HTMLElement} */ (el.querySelector('.keys'));
      keys.replaceChildren(
        ...(scene.keys ? scene.keys.split(' ').map((k2) => Object.assign(document.createElement('kbd'), { textContent: k2 })) : []),
      );
      keys.style.opacity = String(scene.keysAlpha);
    };
    await apply('under', st.under, 1);
    await apply('over', st.over, st.under ? st.alpha : 1);
  }, state);
}

/**
 * Draws `count` frames, `stateAt(i)` each, into `dir` as PNGs, and returns
 * ffmpeg's concat list: a frame that is the same as the one before is held
 * instead of drawn.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} dir
 * @param {number} count
 * @param {number} fps
 * @param {(i: number) => object} stateAt
 */
async function render(page, dir, count, fps, stateAt) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  /** @type {{ file: string, frames: number }[]} */
  const runs = [];
  let last = '';
  for (let i = 0; i < count; i++) {
    const state = stateAt(i);
    const key = JSON.stringify(state, (_k, v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v));
    if (key === last && runs.length > 0) {
      runs[runs.length - 1].frames++;
      continue;
    }
    last = key;
    await draw(page, state);
    const file = path.join(dir, `${String(runs.length).padStart(5, '0')}.png`);
    await page.screenshot({ path: file, type: 'png' });
    runs.push({ file, frames: 1 });
  }
  const list = ['ffconcat version 1.0'];
  for (const r of runs) list.push(`file '${r.file.replace(/\\/gu, '/')}'`, `duration ${(r.frames / fps).toFixed(6)}`);
  // The demuxer takes the last file's duration only when it is listed again.
  list.push(`file '${runs[runs.length - 1].file.replace(/\\/gu, '/')}'`);
  const listFile = path.join(dir, 'frames.ffconcat');
  fs.writeFileSync(listFile, `${list.join('\n')}\n`);
  return { listFile, drawn: runs.length };
}

/** Runs ffmpeg, quietly unless it fails. */
function ffmpeg(/** @type {string[]} */ args) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' });
  if (r.error) throw new Error(`ffmpeg did not start (is it installed and on PATH?): ${r.error.message}`);
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(' ')} failed:\n${r.stderr}`);
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {Timeline} tl
 * @param {string} workDir
 * @param {string} out
 */
async function composeGif(page, tl, workDir, out) {
  const total = tl.duration + GIF.loopFade;
  const count = Math.ceil(total * GIF.fps);
  const first = clipAt(tl, 0, { move: 0, fade: GIF.fade }).over;
  const { listFile, drawn } = await render(page, path.join(workDir, 'gif'), count, GIF.fps, (i) => {
    const t = i / GIF.fps;
    if (t <= tl.duration) return clipAt(tl, t, { move: 0, fade: GIF.fade });
    // Back to the first frame, as the GIF starts again.
    const lastState = clipAt(tl, tl.duration, { move: 0, fade: GIF.fade }).over;
    return { under: lastState, over: first, alpha: ease((t - tl.duration) / GIF.loopFade) };
  });
  ffmpeg([
    '-f', 'concat', '-safe', '0', '-i', listFile,
    '-filter_complex',
    `fps=${GIF.fps},split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
    '-loop', '0', out,
  ]);
  return { drawn, seconds: total };
}

/**
 * A whole video: the title card, the clips in `order`, the end card.
 *
 * @param {import('@playwright/test').Page} page
 * @param {Map<string, Timeline>} timelines
 * @param {readonly string[]} order
 * @param {string} workDir where its frames go
 * @param {string} out
 */
async function composeVideo(page, timelines, order, workDir, out) {
  /** @type {{ start: number, duration: number, at: (t: number) => { over: Scene, under?: Scene, alpha: number } }[]} */
  const items = [];
  let start = 0;
  const add = (/** @type {number} */ duration, /** @type {(t: number) => any} */ at) => {
    items.push({ start, duration, at });
    start += duration;
  };
  add(VIDEO.titleCard, () => ({ over: { kind: 'card', card: 'title' }, alpha: 1 }));
  for (const name of order) {
    const tl = timelines.get(name);
    if (!tl) throw new Error(`the video needs the ${name} clip`);
    add(tl.duration, (t) => clipAt(tl, t, { move: VIDEO.camera, fade: VIDEO.fade }));
  }
  add(VIDEO.endCard, () => ({ over: { kind: 'card', card: 'end' }, alpha: 1 }));
  const count = Math.ceil(start * VIDEO.fps);
  const { listFile, drawn } = await render(page, workDir, count, VIDEO.fps, (i) => {
    const t = i / VIDEO.fps;
    const k = Math.max(0, items.findLastIndex((it) => it.start <= t));
    const item = items[k];
    const u = Math.min(item.duration, t - item.start);
    const now = item.at(u);
    if (k > 0 && u < VIDEO.fade) {
      const prev = items[k - 1].at(items[k - 1].duration);
      return { under: prev.over, over: now.over, alpha: ease(u / VIDEO.fade) };
    }
    return now;
  });
  fs.mkdirSync(path.dirname(out), { recursive: true });
  ffmpeg(videoArgs(listFile, start, out));
  return { drawn, seconds: start };
}

/**
 * ffmpeg's arguments for a video `seconds` long from render()'s frame list.
 * The list names its last frame twice, so that the frame before keeps its
 * duration; the fps filter then holds that last frame as long again (the end
 * card came out 9 s instead of 5), so the video is cut at its length.
 *
 * @param {string} listFile
 * @param {number} seconds
 * @param {string} out
 */
export function videoArgs(listFile, seconds, out) {
  return [
    '-f', 'concat', '-safe', '0', '-i', listFile,
    '-vf', `fps=${VIDEO.fps},format=yuv420p`,
    '-t', seconds.toFixed(3),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-tune', 'animation',
    '-movflags', '+faststart', out,
  ];
}

/**
 * Composes the clips' GIFs, and the videos if asked.
 *
 * @param {{ root: string, recordings: string, clips: string[], video: boolean, log: (...a: unknown[]) => void }} o
 */
export async function composeAll(o) {
  const { chromium } = playwright(o.root);
  const browser = await chromium.launch();
  try {
    /** @type {Map<string, Timeline>} */
    const timelines = new Map();
    const names = o.video ? [...new Set([...o.clips, ...VIDEOS.flatMap((v) => v.order)])] : o.clips;
    for (const name of names) {
      const file = path.join(o.recordings, name, 'clip.json');
      if (!fs.existsSync(file)) throw new Error(`no recording of the ${name} clip (${file})`);
      timelines.set(name, timeline(JSON.parse(fs.readFileSync(file, 'utf8'))));
    }
    const gifPage = await browser.newPage({ viewport: { width: GIF.width, height: GIF.height + GIF.band }, deviceScaleFactor: 1 });
    await openPage(gifPage, path.join(o.recordings, 'gif.html'), pageHtml('gif'));
    for (const name of o.clips) {
      const out = path.join(o.root, 'docs', 'images', `${name}.gif`);
      const s = Date.now();
      const { drawn, seconds } = await composeGif(gifPage, /** @type {Timeline} */ (timelines.get(name)), path.join(o.recordings, name), out);
      o.log(`${name}.gif: ${seconds.toFixed(1)} s, ${drawn} frames drawn, ${Math.round(fs.statSync(out).size / 1024)} KB (${((Date.now() - s) / 1000).toFixed(0)} s)`);
    }
    if (o.video) {
      const page = await browser.newPage({ viewport: { width: VIDEO.width, height: VIDEO.height }, deviceScaleFactor: 1 });
      await openPage(page, path.join(o.recordings, 'video.html'), pageHtml('video'));
      for (const v of VIDEOS) {
        const out = path.join(o.root, 'out', 'clips', `${v.name}.mp4`);
        const s = Date.now();
        const { drawn, seconds } = await composeVideo(page, timelines, v.order, path.join(o.recordings, 'videos', v.name), out);
        o.log(`${v.name}.mp4: ${seconds.toFixed(1)} s, ${drawn} frames drawn, ${Math.round(fs.statSync(out).size / 1024)} KB (${((Date.now() - s) / 1000).toFixed(0)} s)`);
      }
    }
  } finally {
    await browser.close();
  }
}

/** Loads the drawing page from a file, so it may show the recorded frames (file URLs). */
async function openPage(/** @type {import('@playwright/test').Page} */ page, /** @type {string} */ file, /** @type {string} */ html) {
  fs.writeFileSync(file, html);
  await page.goto(pathToFileURL(file).href);
  await page.evaluate(() => document.fonts.ready);
}

async function main() {
  const argv = process.argv.slice(2);
  let work = defaultWorkFolder();
  /** @type {string[] | undefined} */
  let only;
  let video = true;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--work') work = path.resolve(argv[++i] ?? '');
    else if (argv[i] === '--only') only = (argv[++i] ?? '').split(',').filter(Boolean);
    else if (argv[i] === '--no-video') video = false;
    else throw new Error(`unknown argument ${argv[i]} (see the top of scripts/screenshots/compose.mjs)`);
  }
  const recordings = path.join(work, 'recordings');
  const clips = only ?? fs.readdirSync(recordings).filter((n) => fs.existsSync(path.join(recordings, n, 'clip.json')));
  const started = Date.now();
  const log = (...a) => console.log(`[${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s]`, ...a);
  await composeAll({ root, recordings, clips, video: video && !only, log });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
