# Screenshots

The README's images are taken by a script, so they can be taken again whenever
Geet's look changes:

```sh
npm run screenshots
```

It takes a few minutes and needs nothing beyond `npm install`. Leave the
VS Code window it opens alone while it runs. Then look at the new images in
`docs/images/` (git shows only those that changed), commit them, and push them
to `main`: the Marketplace page shows the copies on GitHub's default branch.

## What it does

1. **Builds Geet** as it ships: `node esbuild.mjs --production` and the
   webviews (`npm run build:webviews`).
2. **Builds a demo workspace** (`scripts/screenshots/demo.mjs`): *pantry*, a
   made-up meal-planning app kept in three repositories, `web`, `api` and
   `shared`, each with an origin. Its history
   (`scripts/screenshots/demoHistory.mjs`) is written with fixed people and
   fixed dates, so every run makes the same commits with the same hashes.
3. **Opens it in a scratch VS Code** (`scripts/screenshots/vscode.mjs`): the
   version pinned in `VSCODE_VERSION`, downloaded once into `.vscode-test/`,
   with a throwaway profile, the settings in `SETTINGS` (Dark Modern, no
   welcome pages or prompts) and this checkout as the extension under
   development. It always draws a window of the same size at twice the
   pixels, whatever your screen, so the images are sharp on high-DPI screens.
4. **Plays the scenes** (`scripts/screenshots/scenes.mjs`) through the Chrome
   DevTools protocol, as a person would: commands from the Command Palette,
   clicks and right-clicks in Geet's views. Each scene writes its image to
   `docs/images/`.
5. **Closes VS Code** and deletes the demo and the profile.

| Option | What it does |
| --- | --- |
| `--only commit,push` | Plays only these scenes (the set-up they share still runs). |
| `--no-build` | Uses `dist/` as it is. |
| `--keep` | Keeps the demo and the VS Code profile, to look at afterwards. |
| `--work <folder>` | Where the demo and the profile go. |

The work folder is `C:\geet-screenshots` on Windows and
`<temp>/geet-screenshots` elsewhere. Geet shows a repository's full
path in places (the Log's Changed Files), and on Windows the temp folder is
under your user folder, whose name would then be in the images. The script
deletes only a folder it made itself (it leaves a marker file in it), and
refuses any other.

If a scene fails, the run carries on, exits with an error, and keeps the work
folder: `failed-<scene>.png` in it shows the window at the failure, and
`vscode/user-data/logs/` has VS Code's logs.

## The scenes

The README's tour shows the clips below as animated GIFs; the scenes take the
still images it shows beside them.

| Image | Scene | What it shows |
| --- | --- | --- |
| `commit.png` | `commit` | The Commit window, wide: changelists across two repositories, and the diff preview with one change of a file left out. |
| `push.png` | `push` | The Push dialog with two repositories ticked and the commands it will run. |
| `blame.png` | `blame` | Blame beside the code, three authors and an uncommitted line. |

## Nothing personal in the images

- The people are invented, their addresses are on `example.com`, and the
  origins look like `https://git.example.com/pantry/web.git` (bare repositories
  on disk, through git's `url.<base>.insteadOf`).
- Git runs with no system or global configuration of yours: VS Code is started
  with `GIT_CONFIG_NOSYSTEM=1` and `GIT_CONFIG_GLOBAL` pointing at the demo's
  own `gitconfig`, so your name, e-mail address and aliases never reach Geet.
- VS Code runs with a profile of its own: none of your settings, extensions or
  accounts.
- Paths start at the work folder above, never at your user folder.

Look at the images before committing them all the same.

## What changes between runs

On the same computer, nothing, unless Geet or the scenes changed: an image
that comes out the same is written byte for byte the same. Three things can
differ elsewhere or later:

- **Times** are shown in your time zone.
- **Fonts** are your operating system's.
- **Blame** gives each line's age from today ("2mo ago"), so `blame.png` moves
  on as the demo's dates grow older.

## The clips: animated GIFs and the demo video

The README's animated images and a demo video for posts are recorded the same
way, on the same demo:

```sh
npm run clips
```

It takes about ten minutes. The window it opens can be covered or minimized
while it records; it keeps drawing. It writes `docs/images/<clip>.gif` for
each clip, and two videos (1080p, not committed), each its clips between a
title card and an end card: `out/clips/geet-demo.mp4` with every clip (about
two minutes, for YouTube), and `out/clips/geet-demo-short.mp4` with the hero,
the merge and the rebase (about a minute, for posts on Reddit or X).
`VIDEOS` in compose.mjs lists them.

| Option | What it does |
| --- | --- |
| `--only hero,merge` | Records only these clips (their GIFs; no videos). |
| `--no-build` | Uses `dist/` as it is. |
| `--no-video` | Only the GIFs. |
| `--keep` | Keeps the demo, the profile and the recordings. |
| `--work <folder>` | Where they go (as for the screenshots). |

`node scripts/screenshots/compose.mjs [--only …] [--no-video]` composes kept
recordings again without recording, for a change to the captions' look or
timing.

### How a clip is made

1. **Recording** (`scripts/screenshots/recorder.mjs`): Chrome's screencast
   sends a frame each time the window changes, stamped with the time it was
   drawn. VS Code runs with `--force-device-scale-factor=2`, so frames are
   sharp whatever your screen's scale, and its window is made bigger than the
   largest clip (Windows only; elsewhere the recording is slower to keep up).
2. **Playing** (`scripts/screenshots/clips.mjs`): each clip lays the window
   out, then acts through the recorder, which notes on the timeline what a
   viewer should see: the pointer's glide to what it clicks and the ring a
   click leaves, the caption, a key pressed, the part of the window in view
   (the *shot*), and the waits to leave out (a commit or a rebase running).
   The real mouse follows the pointer's path, so rows light up under it.
   Under the screencast's load the window can be seconds late taking a mouse
   move, a click or a key (the merge editor most of all); the recorder leaves
   out whatever an input step takes past a quarter of a second (`LAG`), since
   that wait is the recording's, not Geet's.
3. **Composing** (`scripts/screenshots/compose.mjs`): a headless Chromium
   draws each output frame from the recorded ones, the pointer and the
   caption on top, and ffmpeg encodes them. In a GIF a change of shot is a
   cut; in the video it is a camera move, and the clips cross-fade.

ffmpeg must be on the `PATH`.

| GIF | Clip | What it shows |
| --- | --- | --- |
| `hero.gif` | `hero` | Changelists, one change of a file left out in the diff preview, one commit to two repositories, the new commit in the Log. |
| `log.gif` | `log` | The Log: a commit's files and details, then the commits filtered as you type and by author. |
| `branches.gif` | `branches` | The branches popup from the status bar: every repository, a search across them, one branch's actions. |
| `merge.gif` | `merge` | A conflict in the merge editor: the simple changes in one click, a side for each conflict, then Apply. |
| `shelve.gif` | `shelve` | A changelist shelved (its code leaves the file open beside it), on the Shelf tab, and unshelved. |
| `rebase.gif` | `rebase` | An interactive rebase from the Log: two fixups by key, then the new history in the Log. |

The clips run in that order, which is not the videos' (`VIDEOS` in
compose.mjs): some change the demo for good (a commit, a merge, a rebase),
and each is placed so the ones after it still find what they need. The rebase
is last, since its autostash takes every change out of the worktree and back.

## Changing the scenes

- A scene is an entry of `SCENES` in `scripts/screenshots/scenes.mjs`: its
  name, what it shows, the image files it writes, what it does, and how it
  puts back what it changed.
- Every image the README shows must come from a scene (a PNG) or a clip (a
  GIF), and every scene's and clip's image must be in the README;
  `test/unit/scripts/screenshots.test.ts` and `clips.test.ts` hold both.
- Images live in `docs/images/`, which `.vscodeignore` leaves out of the VSIX:
  vsce points the README's relative image paths at GitHub's copies on `main`.
  So the published version's page loads its images from `main` too: delete
  an image its README shows only once a newer version is published. The five
  stills the clips replaced (`hero.png`, `log.png`, `branches.png`,
  `rebase.png`, `merge.png`) stay until then, though no scene takes them.
- Moving to a newer VS Code changes every image a little: bump
  `VSCODE_VERSION` on purpose, and look at all of them.
