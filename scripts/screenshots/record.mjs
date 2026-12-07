/**
 * `npm run clips`: records the README's animated clips and the demo video
 * again (docs/screenshots.md). Like `npm run screenshots` it builds the
 * extension, builds the demo repositories, and opens them in a scratch VS Code;
 * then it plays the clips (clips.mjs), records each (recorder.mjs), and
 * composes them (compose.mjs) into `docs/images/<clip>.gif`,
 * `out/clips/geet-demo.mp4` and the short `out/clips/geet-demo-short.mp4`.
 *
 *   npm run clips                         every clip, every GIF, and the videos
 *   npm run clips -- --only hero,merge    some clips (their GIFs; no videos)
 *   npm run clips -- --no-build           use dist/ as it is
 *   npm run clips -- --no-video           only the GIFs
 *   npm run clips -- --keep               leave VS Code's profile, the demo and the recordings
 *   npm run clips -- --work <folder>      where they go (as for the screenshots)
 *
 * The recordings are in `<work>/recordings/<clip>/`; `node
 * scripts/screenshots/compose.mjs --work <folder>` composes kept ones again
 * without recording.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { upperDriveLetter } from '../driveLetter.mjs';
import { CLIPS } from './clips.mjs';
import { composeAll } from './compose.mjs';
import { buildDemo, clearDemoFolder, defaultWorkFolder } from './demo.mjs';
import { createDriver } from './driver.mjs';
import { createRecorder } from './recorder.mjs';
import { layout, prepare } from './scenes.mjs';
import { emulateViewport, launch, sleep, stop, VSCODE_VERSION, vscodeExecutable } from './vscode.mjs';

const root = upperDriveLetter(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'));

const started = Date.now();
const log = (...a) => console.log(`[${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s]`, ...a);

/**
 * Chrome's switches for recording: the window keeps drawing while it is
 * covered or minimized (the recording goes on while you use your computer),
 * and it draws at 2× whatever the screen's own scale, since the screencast
 * sends frames at the window's real scale, not the emulated one.
 */
export const RECORDING_SWITCHES = [
  '--disable-features=CalculateNativeWinOcclusion',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--force-device-scale-factor=2',
];

/**
 * The real window's size, in screen pixels: bigger than any clip's emulated
 * window at 2× (and bigger than most screens). A window smaller than the
 * emulated one still records, but the screencast then falls far behind.
 */
export const WINDOW_PIXELS = { width: 3100, height: 2200 };

/**
 * Resizes VS Code's window (Windows only: VS Code ignores `window.resizeTo`,
 * and Electron has no DevTools call for it). Elsewhere the window keeps its
 * size, and the recording is slower to keep up.
 *
 * @param {number} pid the main Code process, whose window it is
 */
function growWindow(pid) {
  if (process.platform !== 'win32') return false;
  const script = [
    'Add-Type @"',
    'using System; using System.Runtime.InteropServices;',
    'public static class GeetWin {',
    '  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();',
    '  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);',
    '}',
    '"@',
    '[GeetWin]::SetProcessDPIAware() | Out-Null',
    `$h = (Get-Process -Id ${pid}).MainWindowHandle`,
    // SWP_NOZORDER | SWP_NOACTIVATE
    `[GeetWin]::SetWindowPos($h, [IntPtr]::Zero, 0, 0, ${WINDOW_PIXELS.width}, ${WINDOW_PIXELS.height}, 0x14)`,
  ].join('\n');
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim().endsWith('True');
}

/** @param {string[]} argv */
function parseArgs(argv) {
  const args = {
    only: /** @type {string[] | undefined} */ (undefined),
    build: true,
    keep: false,
    video: true,
    work: defaultWorkFolder(),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--only') args.only = (argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--no-build') args.build = false;
    else if (a === '--keep') args.keep = true;
    else if (a === '--no-video') args.video = false;
    else if (a === '--work') args.work = path.resolve(argv[++i] ?? '');
    else throw new Error(`unknown argument ${a} (see the top of scripts/screenshots/record.mjs)`);
  }
  return args;
}

function build() {
  for (const [what, cmd] of [
    ['extension', 'node esbuild.mjs --production'],
    ['webviews', 'npm run build:webviews'],
  ]) {
    log(`building the ${what}: ${cmd}`);
    const r = spawnSync(cmd, { cwd: root, stdio: 'inherit', shell: true });
    if (r.status !== 0) throw new Error(`${cmd} failed`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const known = new Set(CLIPS.map((c) => c.name));
  for (const name of args.only ?? []) if (!known.has(name)) throw new Error(`no clip "${name}"; there are: ${[...known].join(', ')}`);
  const clips = args.only ? CLIPS.filter((c) => args.only?.includes(c.name)) : CLIPS;
  // The video is every clip in order: a part of them makes none.
  const video = args.video && !args.only;

  if (args.build) build();
  log(`building the demo repositories in ${args.work}`);
  const demo = buildDemo(args.work);
  const recordings = path.join(args.work, 'recordings');
  const exe = await vscodeExecutable(root);
  log(`starting VS Code ${VSCODE_VERSION}`);
  const vscode = await launch({
    root,
    exe,
    folder: demo.workspace,
    workDir: path.join(args.work, 'vscode'),
    env: demo.env,
    args: RECORDING_SWITCHES,
  });
  if (!growWindow(vscode.child.pid)) log('could not resize the window: the recording may be slow to keep up');
  await sleep(1000);
  // What the window became (Windows may keep it to the screen's size), in pixels.
  const real = await vscode.page.evaluate(() => [innerWidth, innerHeight].map((n) => Math.round(n * devicePixelRatio)));
  log(`the window draws ${real.join('×')} pixels; a clip's window must fit in that at 2×`);
  /** @type {string[]} */
  const failed = [];
  try {
    const cdp = await emulateViewport(vscode.page);
    const d = createDriver({ page: vscode.page, cdp, demo, outDir: recordings, log });
    try {
      // The window was resized after VS Code laid it out: give the panel the room
      // prepare() expects (the Log's filter popups open inside it).
      await vscode.page.locator('.activitybar .action-item a[aria-label^="Geet"]').first().waitFor({ timeout: 90000 });
      await d.dismissOverlays();
      await layout(d, { width: 1440, height: 900, sidebar: 380, panel: 480 });
      await prepare(d);
    } catch (error) {
      await d.shot(path.join(args.work, 'failed-prepare.png')).catch(() => undefined);
      throw error;
    }
    for (const clip of clips) {
      log(`clip ${clip.name}: ${clip.title}`);
      const dir = path.join(recordings, clip.name);
      const rec = createRecorder({ page: vscode.page, cdp, dir, log });
      try {
        await clip.run(d, rec);
        const { frames, marks } = rec.result();
        fs.writeFileSync(path.join(dir, 'clip.json'), `${JSON.stringify({ name: clip.name, frames, marks }, null, 1)}\n`);
        log(`clip ${clip.name}: ${frames.length} frames`);
      } catch (error) {
        failed.push(clip.name);
        log(`clip ${clip.name} FAILED:`, error);
        await rec.end().catch(() => undefined);
        await d.shot(path.join(args.work, `failed-${clip.name}.png`)).catch(() => undefined);
      }
      await clip.cleanUp?.(d).catch((error) => log(`clip ${clip.name}: its clean-up failed:`, error));
    }
  } finally {
    await stop(vscode);
  }
  if (failed.length === 0) {
    await composeAll({ root, recordings, clips: clips.map((c) => c.name), video, log });
  }
  if (!args.keep && failed.length === 0) clearDemoFolder(args.work);
  if (failed.length > 0) {
    log(`failed: ${failed.join(', ')} — the window at each failure is in ${path.join(args.work, 'failed-<clip>.png')}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
