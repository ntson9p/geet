/**
 * Records the scratch VS Code for the README's animated clips and the demo
 * video (docs/screenshots.md, `npm run clips`): Chrome's screencast of the
 * window, frame by frame with the time each was drawn, while a clip plays.
 *
 * A clip's actions go through here, so that a viewer can follow them. What
 * the viewer sees of them is drawn later by compose.mjs, from marks on the
 * recording's timeline: the pointer gliding to what is clicked and the ring a
 * click leaves, the caption, the keys being pressed, and the shot (the part of
 * the window in view). The pointer is drawn there rather than in the window so
 * that it moves smoothly at the video's frame rate, whatever rate the
 * screencast keeps up; the real mouse follows the same path at the same time,
 * so rows light up under the pointer and clicks land where it shows.
 *
 * Times are the wall clock in seconds, the clock the screencast stamps its
 * frames with.
 */
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './vscode.mjs';

/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */
/** @typedef {{ x: number, y: number }} Point */
/** @typedef {import('@playwright/test').Locator} Locator */

/**
 * @typedef {{ t: number, type: 'segment', name: string, shot: Rect, view: { width: number, height: number, scale: number } }
 *   | { t: number, type: 'end' }
 *   | { t: number, type: 'shot', shot: Rect }
 *   | { t: number, type: 'caption', text: string }
 *   | { t: number, type: 'keys', text: string }
 *   | { t: number, type: 'pointer', x: number, y: number, visible: boolean }
 *   | { t: number, type: 'glide', from: Point, to: Point, ms: number, bow: number }
 *   | { t: number, type: 'press', down: boolean }
 *   | { t: number, type: 'ring', x: number, y: number, right: boolean }
 *   | { t: number, type: 'cut', from: number, to: number }} Mark
 */

/** Seconds on the clock the screencast uses. */
const now = () => Date.now() / 1000;

/** How late an input step may be (seconds) before the clip leaves the rest of the wait out. */
export const LAG = 0.25;

/** The glide's easing: slow out, fast across, slow in, as a hand moves. compose.mjs uses the same. */
export function glideEase(/** @type {number} */ t) {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

/**
 * Where a glide is at `e` (eased, 0 to 1): along the line, bowed to one side
 * by `bow` pixels at its middle, so the path is not ruler-straight.
 *
 * @param {Point} from
 * @param {Point} to
 * @param {number} bow
 * @param {number} e
 * @returns {Point}
 */
export function glidePoint(from, to, bow, e) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const arc = Math.sin(Math.PI * e) * bow;
  return { x: from.x + dx * e + (-dy / len) * arc, y: from.y + dy * e + (dx / len) * arc };
}

/**
 * @param {{ page: import('@playwright/test').Page, cdp: import('@playwright/test').CDPSession,
 *   dir: string, log: (...a: unknown[]) => void, format?: 'png' | 'jpeg' }} o
 */
export function createRecorder(o) {
  const { page, cdp, log } = o;
  const format = o.format ?? 'png';
  /** @type {{ file: string, t: number }[]} */
  const frames = [];
  /** @type {Mark[]} */
  const marks = [];
  /** @type {Set<Promise<void>>} */
  const writing = new Set();
  let recording = false;
  let count = 0;
  /** Where the pointer is (CSS pixels of the window), and whether it shows. */
  let at = { x: -50, y: -50 };
  let visible = false;

  fs.rmSync(o.dir, { recursive: true, force: true });
  fs.mkdirSync(o.dir, { recursive: true });

  /** @type {{ after: number, resolve: (t: number) => void }[]} */
  const waiting = [];

  cdp.on('Page.screencastFrame', (ev) => {
    cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => undefined);
    if (!recording) return;
    const t = ev.metadata.timestamp ?? now();
    const file = path.join(o.dir, `f${String(count++).padStart(5, '0')}.${format === 'png' ? 'png' : 'jpg'}`);
    frames.push({ file, t });
    const w = fs.promises.writeFile(file, Buffer.from(ev.data, 'base64')).finally(() => writing.delete(w));
    writing.add(w);
    for (const x of waiting.filter((x) => t >= x.after)) {
      waiting.splice(waiting.indexOf(x), 1);
      x.resolve(t);
    }
  });

  /** The time of the first frame drawn at `after` or later. */
  const firstFrameAfter = (/** @type {number} */ after) =>
    new Promise((/** @type {(t: number) => void} */ resolve) => waiting.push({ after, resolve }));

  /** Starts the screencast, and has a frame come even if nothing moves: a pixel no one can see changes. */
  const startScreencast = async () => {
    await cdp.send('Page.startScreencast', { format, quality: 92, maxWidth: 8192, maxHeight: 8192, everyNthFrame: 1 });
    await page.evaluate(() => {
      let dot = document.getElementById('geet-rec-dot');
      if (!dot) {
        dot = document.createElement('div');
        dot.id = 'geet-rec-dot';
        dot.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;pointer-events:none;z-index:2147483647;';
        document.body.append(dot);
      }
      dot.style.background = dot.style.background === 'rgba(0, 0, 0, 0.01)' ? 'rgba(0, 0, 0, 0.02)' : 'rgba(0, 0, 0, 0.01)';
    });
  };

  /** Where a target is, in the window's CSS pixels: a point, or a locator's middle (or `dx`/`dy` from its corner). */
  const pointOf = async (/** @type {Point | Locator} */ target, /** @type {{ dx?: number, dy?: number }} */ off = {}) => {
    if ('x' in target && typeof target.x === 'number') return /** @type {Point} */ (target);
    const box = await /** @type {Locator} */ (target).boundingBox();
    if (!box) throw new Error('nothing to point at');
    return { x: box.x + (off.dx ?? box.width / 2), y: box.y + (off.dy ?? box.height / 2) };
  };

  /**
   * Leaves out of the clip what an input step took past `due` (seconds). Under
   * the screencast's load the window can take seconds to follow a mouse move, a
   * click or a key: the recording's doing, nothing a viewer should wait through.
   */
  const leaveOutLag = (/** @type {number} */ due) => {
    const t = now();
    if (recording && t - due > LAG) marks.push({ t: due, type: 'cut', from: due, to: t });
  };

  /** A glide's length: quick for short hops, never a slow crawl. */
  const glideMs = (/** @type {Point} */ from, /** @type {Point} */ to) =>
    Math.round(Math.min(950, Math.max(420, 300 + Math.hypot(to.x - from.x, to.y - from.y) * 0.7)));

  /** Moves the real mouse along the glide that is being drawn, in steps, for `ms`. */
  const follow = async (/** @type {Point} */ from, /** @type {Point} */ to, /** @type {number} */ bow, /** @type {number} */ ms) => {
    const start = Date.now();
    for (;;) {
      const p = Math.min(1, (Date.now() - start) / ms);
      const q = glidePoint(from, to, bow, glideEase(p));
      await page.mouse.move(q.x, q.y);
      if (p >= 1) break;
      await sleep(30);
    }
  };

  const rec = {
    frames,
    marks,
    log,

    /**
     * Starts a segment: the recording runs from here, `shot` in view.
     *
     * @param {string} name
     * @param {Rect} shot
     * @param {Point} [pointer] where the pointer shows (hidden if not given)
     */
    async begin(name, shot, pointer) {
      // The window's size and scale: a frame is `width × scale` pixels wide.
      const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, scale: devicePixelRatio }));
      // The real mouse goes where the pointer starts before anything records: a
      // hover it leaves (a row's tooltip) is gone by the first frame.
      if (pointer) {
        at = pointer;
        visible = true;
        await page.mouse.move(pointer.x, pointer.y);
        await sleep(400);
      }
      recording = true;
      await startScreencast();
      marks.push({ t: now(), type: 'segment', name, shot, view });
      marks.push({ t: now(), type: 'pointer', ...at, visible });
      await sleep(150);
    },

    /** Ends the segment that is recording. */
    async end() {
      await sleep(100);
      marks.push({ t: now(), type: 'end' });
      await cdp.send('Page.stopScreencast').catch(() => undefined);
      recording = false;
      await Promise.all([...writing]);
    },

    /** Changes what part of the window is in view (CSS pixels): a cut in a GIF, a camera move in the video. */
    shot(/** @type {Rect} */ rect) {
      marks.push({ t: now(), type: 'shot', shot: rect });
    },

    /** Shows `text` as the caption from now on ('' for none). */
    caption(/** @type {string} */ text) {
      marks.push({ t: now(), type: 'caption', text });
    },

    /**
     * Leaves a wait out of the clip: what happens from now (and `lead` seconds
     * more, to see it start) until the returned function is called and has
     * finished. The screencast pauses meanwhile: frames no one sees would only
     * slow down what is being waited for.
     */
    cutFrom(lead = 0.35) {
      const from = now() + lead;
      let paused = false;
      const pause = setTimeout(() => {
        paused = true;
        void cdp.send('Page.stopScreencast').catch(() => undefined);
      }, lead * 1000);
      return async () => {
        clearTimeout(pause);
        let to = now();
        if (paused) {
          // The clip goes on from the first frame after the wait, which shows how it ended.
          const next = firstFrameAfter(to);
          await startScreencast();
          to = await Promise.race([next, sleep(2000).then(now)]);
        }
        if (to > from) marks.push({ t: from, type: 'cut', from, to });
      };
    },

    /** Holds still for `ms`, recording. */
    hold: (/** @type {number} */ ms) => sleep(ms),

    /** Glides the pointer to `target` (it shows, if it was hidden). */
    async pointTo(/** @type {Point | Locator} */ target, /** @type {{ dx?: number, dy?: number, ms?: number }} */ opts = {}) {
      // Finding where the target is can take seconds in a busy window: the clip's, not the viewer's, wait.
      const asked = now();
      const to = await pointOf(target, opts);
      leaveOutLag(asked + 0.05);
      if (!visible) {
        visible = true;
        marks.push({ t: now(), type: 'pointer', ...at, visible });
      }
      const from = at;
      const ms = opts.ms ?? glideMs(from, to);
      const bow = Math.min(36, Math.hypot(to.x - from.x, to.y - from.y) * 0.08);
      const start = now();
      marks.push({ t: start, type: 'glide', from, to, ms, bow });
      await follow(from, to, bow, ms);
      leaveOutLag(start + ms / 1000 + 0.05);
      at = to;
      return to;
    },

    /**
     * Glides to `target` and clicks it. With `end`, the segment ends as the
     * button goes down, and the click lands after: what it does is not in the
     * clip (a button that closes what the clip shows).
     *
     * @param {Point | Locator} target
     * @param {{ dx?: number, dy?: number, ms?: number, button?: 'left' | 'right', count?: number,
     *   modifiers?: string[], settle?: number, end?: boolean }} [opts]
     */
    async click(target, opts = {}) {
      const p = await rec.pointTo(target, opts);
      await sleep(110);
      for (const key of opts.modifiers ?? []) await page.keyboard.down(key);
      const right = opts.button === 'right';
      marks.push({ t: now(), type: 'press', down: true });
      marks.push({ t: now(), type: 'ring', ...p, right });
      if (opts.end) {
        await sleep(450);
        marks.push({ t: now(), type: 'press', down: false });
        await rec.end();
      }
      const pressed = Date.now();
      await page.mouse.click(p.x, p.y, { button: opts.button ?? 'left', clickCount: opts.count ?? 1, delay: 60 });
      // A window too busy to take input would show as a click held down: worth knowing.
      if (Date.now() - pressed > 800) log(`a click took ${Date.now() - pressed} ms: the window is slow to take input`);
      leaveOutLag(pressed / 1000 + 0.2);
      if (!opts.end) marks.push({ t: now(), type: 'press', down: false });
      for (const key of [...(opts.modifiers ?? [])].reverse()) await page.keyboard.up(key);
      await sleep(opts.settle ?? 380);
    },

    /** Drags from `from` to `to` with the left button, slowly enough to watch. */
    async drag(/** @type {Point | Locator} */ from, /** @type {Point | Locator} */ to, /** @type {{ ms?: number }} */ opts = {}) {
      const a = await rec.pointTo(from);
      await sleep(150);
      marks.push({ t: now(), type: 'press', down: true });
      await page.mouse.down();
      const b = await pointOf(to);
      const ms = opts.ms ?? 1000;
      marks.push({ t: now(), type: 'glide', from: a, to: b, ms, bow: 0 });
      // A first small step, so the page sees a drag begin before it moves far.
      await page.mouse.move(a.x, a.y + Math.sign(b.y - a.y) * 4);
      await follow(a, b, 0, ms);
      at = b;
      await sleep(180);
      await page.mouse.up();
      marks.push({ t: now(), type: 'press', down: false });
      await sleep(450);
    },

    /** Turns the mouse wheel where the pointer is, `dy` pixels in small steps. */
    async wheel(/** @type {number} */ dy, /** @type {{ step?: number }} */ opts = {}) {
      const step = Math.sign(dy) * (opts.step ?? 30);
      for (let done = 0; Math.abs(done) < Math.abs(dy); done += step) {
        await page.mouse.wheel(0, step);
        await sleep(40);
      }
      await sleep(300);
    },

    /** Types `text` at a typist's pace. */
    async type(/** @type {string} */ text, /** @type {{ delay?: number }} */ opts = {}) {
      for (const ch of text) {
        const typed = now();
        await page.keyboard.type(ch);
        leaveOutLag(typed + 0.1);
        await sleep((opts.delay ?? 85) + (/[ ,.]/u.test(ch) ? 45 : 0));
      }
    },

    /**
     * Presses a key or chord, shown on screen as `label` (`F`, `Ctrl+Enter`) if given.
     *
     * @param {string} combo Playwright's name for it
     * @param {string} [label]
     */
    async press(combo, label) {
      if (label) marks.push({ t: now(), type: 'keys', text: label });
      await sleep(label ? 280 : 0);
      const pressed = now();
      await page.keyboard.press(combo);
      leaveOutLag(pressed + 0.15);
      await sleep(label ? 650 : 200);
      if (label) marks.push({ t: now(), type: 'keys', text: '' });
    },

    /** Hides the pointer (it fades out). */
    hidePointer() {
      visible = false;
      marks.push({ t: now(), type: 'pointer', ...at, visible });
    },

    /** Moves the real mouse back under the pointer, after something else moved it (a wait that parked it). */
    async syncMouse() {
      await page.mouse.move(at.x, at.y);
      await sleep(250);
    },

    /** Puts the pointer at `p` straight away, showing. */
    async placePointer(/** @type {Point} */ p) {
      at = p;
      visible = true;
      await page.mouse.move(p.x, p.y);
      marks.push({ t: now(), type: 'pointer', ...at, visible });
    },

    /** What was recorded: the frames, in time order, and the marks. */
    result() {
      return { frames: [...frames].sort((a, b) => a.t - b.t), marks: [...marks].sort((a, b) => a.t - b.t) };
    },
  };
  return rec;
}

/** @typedef {ReturnType<typeof createRecorder>} Recorder */
