import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  canonicalKey,
  configAsksGit,
  plainRepoRoot,
  RepoDiscovery,
} from '../../../src/core/repoDiscovery';

// POST-P14ed: a directory whose own `.git` plainly makes it a repository's
// root is taken as one without running git; git is asked about the rest.

const NO_ENV: NodeJS.ProcessEnv = {};

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geet-plainroot-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A `.git` directory git would take, with what `extra` adds or replaces. */
function plainGitDir(
  root: string,
  extra: { head?: string; config?: string; noObjects?: boolean; noRefs?: boolean } = {},
): string {
  const gitDir = path.join(root, '.git');
  fs.mkdirSync(gitDir, { recursive: true });
  fs.writeFileSync(path.join(gitDir, 'HEAD'), extra.head ?? 'ref: refs/heads/main\n');
  if (extra.noObjects !== true) fs.mkdirSync(path.join(gitDir, 'objects'));
  if (extra.noRefs !== true) fs.mkdirSync(path.join(gitDir, 'refs'));
  fs.writeFileSync(
    path.join(gitDir, 'config'),
    extra.config ?? '[core]\n\trepositoryformatversion = 0\n\tbare = false\n',
  );
  return gitDir;
}

const real = (p: string): string => path.normalize(fs.realpathSync.native(p));

describe('configAsksGit', () => {
  it('lets an ordinary repository config through', () => {
    expect(configAsksGit('')).toBe(false);
    expect(configAsksGit('[core]\n\tbare = false\n\tfilemode = false\n')).toBe(false);
    expect(configAsksGit('[core]\r\n\tBare = No ; a comment\r\n')).toBe(false);
    expect(configAsksGit('[core]\n\tbare = off # why not\n\tbare=0\n')).toBe(false);
    expect(configAsksGit('[remote "origin"]\n\turl = https://example.com/bare.git\n')).toBe(false);
    expect(configAsksGit('[core]\n\tbareword = true\n\tworktrees = x\n')).toBe(false);
  });

  it('asks git about a bare flag that is not plainly false', () => {
    expect(configAsksGit('[core]\n\tbare = true\n')).toBe(true);
    expect(configAsksGit('[core]\n\tbare = yes\n')).toBe(true);
    // A key with no value is true in git's config.
    expect(configAsksGit('[core]\n\tbare\n')).toBe(true);
    expect(configAsksGit('[core]\n\tbare # set\n')).toBe(true);
    expect(configAsksGit('[core]\n\tbare = "false"\n')).toBe(true);
  });

  it('asks git about a configured work tree, and about any include', () => {
    expect(configAsksGit('[core]\n\tworktree = ../elsewhere\n')).toBe(true);
    expect(configAsksGit('[core]\n\tWorkTree=/x\n')).toBe(true);
    expect(configAsksGit('[include]\n\tpath = more.cfg\n')).toBe(true);
    expect(configAsksGit('[includeIf "gitdir:~/work/"]\n\tpath = work.cfg\n')).toBe(true);
  });
});

describe('plainRepoRoot', () => {
  it('takes a directory with a plain `.git` for the root, as its real path', async () => {
    plainGitDir(dir);
    expect(await plainRepoRoot(dir, NO_ENV)).toBe(real(dir));
  });

  it('answers as `git rev-parse --show-toplevel` does for a repository git made', async () => {
    execFileSync('git', ['init', '-q', dir]);
    const top = path.normalize(
      execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8' }).trim(),
    );
    expect(await plainRepoRoot(dir, NO_ENV)).toBe(top);
  });

  it('takes a detached HEAD by its object name, SHA-1 or SHA-256', async () => {
    plainGitDir(dir, { head: `${'a'.repeat(40)}\n` });
    expect(await plainRepoRoot(dir, NO_ENV)).toBe(real(dir));
    fs.writeFileSync(path.join(dir, '.git', 'HEAD'), `${'b'.repeat(64)}\n`);
    expect(await plainRepoRoot(dir, NO_ENV)).toBe(real(dir));
  });

  it('asks git (undefined) with no `.git` here — a folder inside a repository, say', async () => {
    plainGitDir(dir);
    const sub = path.join(dir, 'src');
    fs.mkdirSync(sub);
    expect(await plainRepoRoot(sub, NO_ENV)).toBeUndefined();
    expect(await plainRepoRoot(path.join(dir, 'missing'), NO_ENV)).toBeUndefined();
  });

  it('asks git when the `.git` is not plainly a repository', async () => {
    plainGitDir(dir, { head: 'garbage\n' });
    expect(await plainRepoRoot(dir, NO_ENV)).toBeUndefined();

    fs.rmSync(path.join(dir, '.git'), { recursive: true });
    plainGitDir(dir, { noObjects: true });
    expect(await plainRepoRoot(dir, NO_ENV)).toBeUndefined();

    fs.rmSync(path.join(dir, '.git'), { recursive: true });
    plainGitDir(dir, { noRefs: true });
    expect(await plainRepoRoot(dir, NO_ENV)).toBeUndefined();

    fs.rmSync(path.join(dir, '.git'), { recursive: true });
    fs.mkdirSync(path.join(dir, '.git'));
    expect(await plainRepoRoot(dir, NO_ENV)).toBeUndefined();
  });

  it('asks git when the config names a work tree, a bare flag or an include', async () => {
    plainGitDir(dir, { config: '[core]\n\tworktree = ../other\n' });
    expect(await plainRepoRoot(dir, NO_ENV)).toBeUndefined();
    fs.writeFileSync(path.join(dir, '.git', 'config'), '[core]\n\tbare = true\n');
    expect(await plainRepoRoot(dir, NO_ENV)).toBeUndefined();
    fs.writeFileSync(path.join(dir, '.git', 'config'), '[include]\n\tpath = x\n');
    expect(await plainRepoRoot(dir, NO_ENV)).toBeUndefined();
    // A worktree's own config counts too.
    fs.writeFileSync(path.join(dir, '.git', 'config'), '[core]\n\tbare = false\n');
    fs.writeFileSync(path.join(dir, '.git', 'config.worktree'), '[core]\n\tworktree = /x\n');
    expect(await plainRepoRoot(dir, NO_ENV)).toBeUndefined();
  });

  it('asks git whenever the environment moves where git looks', async () => {
    plainGitDir(dir);
    for (const name of [
      'GIT_DIR',
      'GIT_WORK_TREE',
      'GIT_COMMON_DIR',
      'GIT_OBJECT_DIRECTORY',
      'GIT_CEILING_DIRECTORIES',
      'GIT_DISCOVERY_ACROSS_FILESYSTEM',
    ]) {
      expect(await plainRepoRoot(dir, { [name]: '1' })).toBeUndefined();
    }
    expect(await plainRepoRoot(dir, { GIT_DIR: '' })).toBe(real(dir));
  });

  it('follows a `gitdir:` file to a linked work tree, reading the shared parts from its common dir', async () => {
    const main = path.join(dir, 'main');
    fs.mkdirSync(main);
    const mainGit = plainGitDir(main);
    const wtGit = path.join(mainGit, 'worktrees', 'wt');
    fs.mkdirSync(wtGit, { recursive: true });
    fs.writeFileSync(path.join(wtGit, 'HEAD'), 'ref: refs/heads/topic\n');
    fs.writeFileSync(path.join(wtGit, 'commondir'), '../..\n');
    const wt = path.join(dir, 'wt');
    fs.mkdirSync(wt);
    fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${wtGit}\n`);
    expect(await plainRepoRoot(wt, NO_ENV)).toBe(real(wt));

    // A `gitdir:` that leads nowhere is not plainly a repository.
    fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${path.join(dir, 'gone')}\n`);
    expect(await plainRepoRoot(wt, NO_ENV)).toBeUndefined();
    fs.writeFileSync(path.join(wt, '.git'), 'not a gitfile\n');
    expect(await plainRepoRoot(wt, NO_ENV)).toBeUndefined();
  });
});

describe('RepoDiscovery.scanDetailed with plain roots', () => {
  const R = (p: string): string => path.normalize(p);

  /**
   * `tree`: each directory's subdirectories; `repoRoots`: the ones with a
   * `.git`; `plain`: those whose `.git` is plain enough to skip git.
   */
  function discovery(tree: Record<string, string[]>, repoRoots: string[], plain: string[]) {
    const probes: string[] = [];
    const rootKeys = repoRoots.map((root) => ({ root, key: canonicalKey(root) }));
    const lookup = (d: string): string[] | undefined => {
      for (const [k, kids] of Object.entries(tree)) if (canonicalKey(k) === canonicalKey(d)) return kids;
      return undefined;
    };
    const d = new RepoDiscovery({
      getRepoRoot: (at) => {
        probes.push(at);
        const key = canonicalKey(at);
        let best: string | undefined;
        for (const { root, key: rootKey } of rootKeys) {
          if ((key === rootKey || key.startsWith(rootKey + '/')) && (best === undefined || root.length > best.length)) {
            best = root;
          }
        }
        return Promise.resolve(best);
      },
      listDirs: (at) => Promise.resolve(lookup(at)),
      hasGitEntry: (at) => Promise.resolve(rootKeys.some(({ key }) => key === canonicalKey(at))),
      plainRoot: (at) => Promise.resolve(plain.some((p) => canonicalKey(p) === canonicalKey(at)) ? R(at) : undefined),
    });
    return { d, probes };
  }

  it('runs no git for checkouts whose `.git` is plain, and says they were not asked', async () => {
    const { d, probes } = discovery({ '/w': ['a', 'b'], '/w/a': [], '/w/b': [] }, ['/w/a', '/w/b'], ['/w/a', '/w/b']);
    const found = await d.scanDetailed(['/w'], { maxDepth: 1 });
    expect(found.roots).toEqual([R('/w/a'), R('/w/b')]);
    // Only the open folder itself, which has no `.git`, is asked about.
    expect(probes).toEqual(['/w']);
    expect([...found.unconfirmed].sort()).toEqual([canonicalKey('/w/a'), canonicalKey('/w/b')].sort());
  });

  it('asks git about a checkout whose `.git` is not plain, which is then confirmed', async () => {
    const { d, probes } = discovery({ '/w': ['a', 'b'], '/w/a': [], '/w/b': [] }, ['/w/a', '/w/b'], ['/w/a']);
    const found = await d.scanDetailed(['/w'], { maxDepth: 1 });
    expect(found.roots).toEqual([R('/w/a'), R('/w/b')]);
    expect(probes.map(R).sort()).toEqual([R('/w'), R('/w/b')].sort());
    expect([...found.unconfirmed]).toEqual([canonicalKey('/w/a')]);
  });

  it('confirms a plain root that git also found from a folder inside it', async () => {
    const { d } = discovery({}, ['/w/a'], ['/w/a']);
    const found = await d.scanDetailed(['/w/a', '/w/a/src']);
    expect(found.roots).toEqual([R('/w/a')]);
    expect(found.unconfirmed.size).toBe(0);
  });

  it('keeps the nested-repository rule for roots taken without git', async () => {
    // A nested checkout the walk finds is found directly, and kept, as when
    // git found it.
    const tree = { '/w': ['outer'], '/w/outer': ['inner'], '/w/outer/inner': [] };
    const walked = discovery(tree, ['/w/outer', '/w/outer/inner'], ['/w/outer', '/w/outer/inner']);
    const both = await walked.d.scanDetailed(['/w'], { maxDepth: 2 });
    expect(both.roots).toEqual([R('/w/outer'), R('/w/outer/inner')]);

    // One reached only from a folder inside it is dropped: the outermost wins.
    const up = discovery({ '/w/outer': [] }, ['/w/outer', '/w/outer/vendor/inner'], ['/w/outer']);
    const found = await up.d.scanDetailed(['/w/outer', '/w/outer/vendor/inner/src'], { maxDepth: 1 });
    expect(found.roots).toEqual([R('/w/outer')]);
    expect([...found.unconfirmed]).toEqual([canonicalKey('/w/outer')]);
  });

  it('asks git when the plain check fails', async () => {
    const probes: string[] = [];
    const d = new RepoDiscovery({
      getRepoRoot: (at) => {
        probes.push(at);
        return Promise.resolve(at);
      },
      plainRoot: () => Promise.reject(new Error('EPERM')),
    });
    const found = await d.scanDetailed(['/w/a']);
    expect(found.roots).toEqual([R('/w/a')]);
    expect(probes).toEqual(['/w/a']);
    expect(found.unconfirmed.size).toBe(0);
  });

  it('gives `scan` the same roots', async () => {
    const { d } = discovery({ '/w': ['a'], '/w/a': [] }, ['/w/a'], ['/w/a']);
    expect(await d.scan(['/w'], { maxDepth: 1 })).toEqual([R('/w/a')]);
  });
});
