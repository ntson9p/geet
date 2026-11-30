import { describe, expect, it } from 'vitest';
import type { RefInfo } from '../../../src/core/model/refs';
import {
  applyShowTags,
  childRows,
  flattenTree,
  HUB_VERBS,
  matchRank,
  projectVerbs,
  rootRows,
  SEARCH_HEADINGS,
  searchRows,
  whereText,
  type RepoRefs,
  type TreeContext,
  type TreeRow,
} from '../../../src/branches/popupTree';

function ref(name: string, type: RefInfo['type']): RefInfo {
  const fullName =
    type === 'tag' ? `refs/tags/${name}` : type === 'remote' ? `refs/remotes/${name}` : `refs/heads/${name}`;
  return {
    name,
    fullName,
    type,
    sha: 'a'.repeat(40),
    objectType: 'commit',
    isHead: false,
    ...(type === 'remote' ? { remote: 'origin' } : {}),
  };
}

function repo(root: string, name: string): RepoRefs {
  return {
    root,
    name,
    currentBranch: 'main',
    locals: [ref('main', 'head'), ref('feature/a', 'head')],
    remotes: [ref('origin/main', 'remote')],
    tags: [ref('v1.0.0', 'tag'), ref('v1.0.1', 'tag')],
    favorites: new Set(),
  };
}

function ctxOf(repos: RepoRefs[]): TreeContext {
  return {
    repos,
    commonLocals: ['main'],
    commonRemotes: ['origin/main'],
    commonTags: ['v1.0.0', 'v1.0.1'],
    showInOut: true,
  };
}

/** A search's tag rows: one repository's, or (POST-P14du) one row for a tag several have. */
const tagRows = (rows: ReturnType<typeof rootRows>) =>
  rows.filter((r) => r.ref?.type === 'tag' || r.common?.kind === 'tag');

describe('applyShowTags (geet.branches.showTags)', () => {
  it('leaves the context alone while Show Tags is on', () => {
    const ctx = ctxOf([repo('/a', 'a')]);
    expect(applyShowTags(ctx, true)).toBe(ctx);
  });

  it('drops every tag, and the common tags, when it is off', () => {
    const ctx = ctxOf([repo('/a', 'a'), repo('/b', 'b')]);
    const off = applyShowTags(ctx, false);
    expect(off.repos.map((r) => r.tags)).toEqual([[], []]);
    expect(off.commonTags).toEqual([]);
    // Branches are what the surfaces are for; they are untouched.
    expect(off.repos.map((r) => r.locals.map((b) => b.name))).toEqual([
      ['main', 'feature/a'],
      ['main', 'feature/a'],
    ]);
    expect(off.commonLocals).toEqual(['main']);
    expect(off.commonRemotes).toEqual(['origin/main']);
  });

  it('does not change the context it was given', () => {
    const ctx = ctxOf([repo('/a', 'a')]);
    applyShowTags(ctx, false);
    expect(ctx.repos[0]?.tags.map((t) => t.name)).toEqual(['v1.0.0', 'v1.0.1']);
    expect(ctx.commonTags).toEqual(['v1.0.0', 'v1.0.1']);
  });

  it('takes the Tags node out of a single repository', () => {
    const ctx = ctxOf([repo('/a', 'a')]);
    expect(rootRows(ctx).some((r) => r.section === 'tag')).toBe(true);
    const off = rootRows(applyShowTags(ctx, false));
    expect(off.some((r) => r.section === 'tag')).toBe(false);
    expect(off.some((r) => r.section === 'local')).toBe(true);
    expect(off.some((r) => r.section === 'remote')).toBe(true);
  });

  it('takes Common Tags, and each repository\'s Tags, out of a multi-repository project', () => {
    const ctx = ctxOf([repo('/a', 'a'), repo('/b', 'b')]);
    expect(rootRows(ctx).some((r) => r.commonKind === 'tag')).toBe(true);
    const off = applyShowTags(ctx, false);
    const rows = rootRows(off);
    expect(rows.some((r) => r.commonKind === 'tag')).toBe(false);
    expect(rows.some((r) => r.commonKind === 'local')).toBe(true);
    // Opening a repository lists its sections: no Tags among them.
    const repoRow = rows.find((r) => r.kind === 'repo' && r.repoRoot === '/a');
    expect(repoRow).toBeDefined();
    const opened = childRows(off, repoRow!);
    expect(opened.some((r) => r.section === 'tag')).toBe(false);
    expect(opened.some((r) => r.section === 'local')).toBe(true);
  });

  it('keeps tags out of a search', () => {
    const ctx = ctxOf([repo('/a', 'a')]);
    expect(tagRows(flattenTree(ctx, new Set(), 'v1').rows)).not.toHaveLength(0);
    expect(tagRows(flattenTree(applyShowTags(ctx, false), new Set(), 'v1').rows)).toHaveLength(0);
  });

  it('keeps tags out of a project-wide search too', () => {
    const ctx = ctxOf([repo('/a', 'a'), repo('/b', 'b')]);
    expect(tagRows(flattenTree(ctx, new Set(), 'v1').rows)).not.toHaveLength(0);
    expect(tagRows(flattenTree(applyShowTags(ctx, false), new Set(), 'v1').rows)).toHaveLength(0);
  });
});

describe('Update Project Without Fetching among the verbs (POST-P14bm)', () => {
  it('sits right under Update Project, with no key of its own', () => {
    const verbs = rootRows(ctxOf([repo('/r', 'r')])).filter((r) => r.kind === 'verb');
    const commands = verbs.map((r) => r.verb?.command);
    const at = commands.indexOf('geet.update.dialog');
    expect(commands[at + 1]).toBe('geet.update.withoutFetch');
    expect(verbs[at + 1]?.label).toBe('Update Project Without Fetching…');
    expect(verbs[at + 1]?.verb?.accelerator).toBeUndefined();
  });

  it('acts on the project: a repository of several has no copy of its own', () => {
    const ctx = ctxOf([repo('/a', 'a'), repo('/b', 'b')]);
    const project = rootRows(ctx).filter((r) => r.kind === 'verb');
    expect(project.map((r) => r.verb?.command)).toContain('geet.update.withoutFetch');
    const repoRow = rootRows(ctx).find((r) => r.kind === 'repo');
    expect(repoRow).toBeDefined();
    const inRepo = childRows(ctx, repoRow!).filter((r) => r.kind === 'verb');
    // It does have verbs of its own — just not this one.
    expect(inRepo.length).toBeGreaterThan(0);
    expect(inRepo.map((r) => r.verb?.command)).not.toContain('geet.update.withoutFetch');
  });
});

describe('Checkout Tag or Revision at the project level (POST-P14bo)', () => {
  const REVISION = 'geet.branches.checkoutRevision';
  const EVERYWHERE = 'geet.branches.checkoutEverywhere';
  const verbCommands = (rows: ReturnType<typeof rootRows>) =>
    rows.filter((r) => r.kind === 'verb').map((r) => r.verb?.command);

  it('with several repositories, is left out of the top: it could not say which one', () => {
    const ctx = ctxOf([repo('/a', 'a'), repo('/b', 'b')]);
    const top = verbCommands(rootRows(ctx));
    expect(top).not.toContain(REVISION);
    expect(top).toContain(EVERYWHERE);
    expect(projectVerbs(2).map((v) => v.command)).toEqual(top);
  });

  it("stays in each repository's own verbs, which run there", () => {
    const ctx = ctxOf([repo('/a', 'a'), repo('/b', 'b')]);
    const repoRow = rootRows(ctx).find((r) => r.kind === 'repo' && r.repoRoot === '/b');
    expect(repoRow).toBeDefined();
    const own = childRows(ctx, repoRow!).find((r) => r.verb?.command === REVISION);
    expect(own?.repoRoot).toBe('/b');
  });

  it('with one repository, stays at the top, and there is nothing to check out across', () => {
    const top = verbCommands(rootRows(ctxOf([repo('/r', 'r')])));
    expect(top).toContain(REVISION);
    expect(top).not.toContain(EVERYWHERE);
    expect(projectVerbs(1)).toBe(HUB_VERBS);
  });

  it('a search across every repository does not find it; one confined to a repository does', () => {
    const ctx = ctxOf([repo('/a', 'a'), repo('/b', 'b')]);
    const everywhere = flattenTree(ctx, new Set(), 'revision').rows;
    expect(verbCommands(everywhere)).not.toContain(REVISION);
    // The checkout that does span them is found instead.
    expect(verbCommands(flattenTree(ctx, new Set(), 'checkout').rows)).toContain(EVERYWHERE);
    const scoped = flattenTree(ctx, new Set(), 'revision', { scope: '/a' }).rows;
    expect(scoped.find((r) => r.verb?.command === REVISION)?.repoRoot).toBe('/a');
  });

  it('a search in a single repository finds it', () => {
    const rows = flattenTree(ctxOf([repo('/r', 'r')]), new Set(), 'revision').rows;
    expect(verbCommands(rows)).toContain(REVISION);
  });
});

describe('verb rows and their keys (POST-QA)', () => {
  it('keep the accelerator on the verb, out of the description, for the surface to show when bound', () => {
    const verbs = rootRows(ctxOf([repo('/r', 'r')])).filter((r) => r.kind === 'verb');
    const update = verbs.find((r) => r.verb?.command === 'geet.update.dialog');
    expect(update?.verb?.accelerator).toBe('Ctrl+T');
    expect(update?.description).toBeUndefined();
    expect(verbs.every((r) => r.description === undefined)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// POST-P14du: the search — whole names under headings, the best match first
// ---------------------------------------------------------------------------

describe('matchRank (the best match first)', () => {
  it('ranks the name itself, then a name starting with it, then a folder level that is it', () => {
    expect(matchRank('login', 'login')).toBe(0);
    expect(matchRank('Login', 'login')).toBe(0);
    expect(matchRank('login-form', 'login')).toBe(1);
    expect(matchRank('feature/login', 'login')).toBe(2);
    expect(matchRank('origin/feature/login', 'feature/login')).toBe(2);
  });

  it('then a part starting with it, at / - _ or ., then anything else', () => {
    expect(matchRank('feature/login', 'log')).toBe(3);
    expect(matchRank('bugfix/login-crash', 'login')).toBe(3);
    expect(matchRank('fix_login.v2', 'v2')).toBe(3);
    expect(matchRank('blog', 'log')).toBe(4);
  });

  it('compares a query of several words whole, so its matches tie and the ties decide', () => {
    expect(matchRank('#235568-dev-jackfruit-son3', 'jack son3')).toBe(4);
  });
});

describe("whereText (the Branches panel's words)", () => {
  it('says both or all, names the few, and counts past three', () => {
    expect(whereText(['api', 'web'], 2)).toBe('in both');
    expect(whereText(['api', 'shared', 'web'], 3)).toBe('in all 3');
    expect(whereText(['web'], 3)).toBe('in web');
    expect(whereText(['api', 'web'], 3)).toBe('in api, web');
    expect(whereText(['a', 'b', 'c', 'd'], 7)).toBe('in 4 of 7');
  });
});

describe('searchRows (POST-P14du)', () => {
  /** A repository with these local and remote branch names, `current` checked out. */
  function repoWith(
    root: string,
    o: {
      locals: string[];
      remotes?: string[];
      tags?: string[];
      current?: string;
      favorites?: string[];
      used?: Record<string, number>;
    },
  ): RepoRefs {
    const current = o.current ?? 'main';
    return {
      root,
      name: root.slice(1),
      currentBranch: current,
      locals: o.locals.map((n) => ({ ...ref(n, 'head'), isHead: n === current })),
      remotes: (o.remotes ?? []).map((n) => ref(n, 'remote')),
      tags: (o.tags ?? []).map((n) => ref(n, 'tag')),
      favorites: new Set(o.favorites ?? []),
      ...(o.used !== undefined ? { used: new Map(Object.entries(o.used)) } : {}),
    };
  }
  const search = (repos: RepoRefs[], query: string, scope?: string): TreeRow[] =>
    searchRows({ repos, commonLocals: [], commonRemotes: [], commonTags: [], showInOut: true }, query, scope);
  /** Each row as `[heading] label`, the heading only on the row that starts a group. */
  const shown = (rows: readonly TreeRow[]) =>
    rows.map((r) => `${r.separator !== undefined ? `[${r.separator}] ` : ''}${r.label}`);

  const web = repoWith('/web', {
    locals: ['main', 'develop', 'feature/login', 'bugfix/login-crash', 'update-deps'],
    remotes: ['origin/main', 'origin/feature/login'],
    tags: ['login-v1'],
  });

  it('lists whole names under Local, Remote and Tags, no folder to open, the best first in each', () => {
    expect(shown(search([web], 'login'))).toEqual([
      '[Local] feature/login',
      'bugfix/login-crash',
      '[Remote] origin/feature/login',
      '[Tags] login-v1',
    ]);
    const rows = search([web], 'login');
    expect(rows.every((r) => r.depth === 0 && !r.expandable)).toBe(true);
    // One repository's row: that repository's ref, which opens that ref's actions.
    expect(rows[0]).toMatchObject({ kind: 'ref', repoRoot: '/web', ref: { name: 'feature/login' } });
  });

  it('puts the branches first and the matching actions after them, under their own heading', () => {
    // A branch named update-deps is never beaten by Update Project….
    expect(shown(search([web], 'update'))).toEqual([
      '[Local] update-deps',
      '[Actions] Update Project…',
      'Update Project Without Fetching…',
    ]);
    // With no branch matching, the first row is an action.
    expect(shown(search([web], 'commit'))).toEqual(['[Actions] Commit…']);
    expect(SEARCH_HEADINGS).toMatchObject({ local: 'Local', remote: 'Remote', tag: 'Tags', actions: 'Actions' });
  });

  it('breaks ties by the branch checked out, then starred, then the last used, then A to Z', () => {
    const r = repoWith('/r', {
      locals: ['fix-c', 'fix-a', 'fix-b', 'fix-d', 'fix-e'],
      current: 'fix-e',
      favorites: ['fix-d'],
      used: { 'fix-c': 200, 'fix-b': 100 },
    });
    expect(shown(search([r], 'fix'))).toEqual(['[Local] fix-e', 'fix-d', 'fix-c', 'fix-b', 'fix-a']);
  });

  it('matches a remote branch by its name on the remote too', () => {
    const r = repoWith('/r', { locals: ['main'], remotes: ['origin/zeta/login', 'origin/login'] });
    expect(shown(search([r], 'login'))).toEqual(['[Remote] origin/login', 'origin/zeta/login']);
  });

  it('offers to create a branch of the name typed only when nothing at all matches', () => {
    const rows = search([web], 'brand-new');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'create', createName: 'brand-new', label: 'Create Branch "brand-new"…' });
    // A name git would refuse is only told it matched nothing.
    expect(search([web], 'no such thing')[0]).toMatchObject({ kind: 'info', label: 'No branches match "no such thing"' });
    expect(search([web], '@')[0]?.kind).toBe('info');
    // Something matched: no offer.
    expect(search([web], 'login').some((r) => r.kind === 'create')).toBe(false);
  });

  describe('with several repositories', () => {
    const api = repoWith('/api', { locals: ['main', 'develop', 'feature/login'] });
    const both = [api, web];

    it('draws a branch they share once, saying where, its actions acting in each that has it', () => {
      const rows = search(both, 'login');
      expect(shown(rows)).toEqual([
        '[Local] feature/login',
        'bugfix/login-crash',
        '[Remote] origin/feature/login',
        '[Tags] login-v1',
      ]);
      expect(rows[0]).toMatchObject({
        kind: 'common',
        common: { name: 'feature/login', kind: 'local' },
        repoRoots: ['/api', '/web'],
        description: 'in both',
      });
      // One repository alone has it: that repository's ref row, saying which.
      expect(rows[1]).toMatchObject({ kind: 'ref', repoRoot: '/web' });
      expect(rows[1]?.description).toMatch(/^in web/u);
    });

    it('lists the repositories whose names match after the branches, before the actions', () => {
      expect(shown(search(both, 'web'))).toEqual(['[Repositories] web']);
      const rows = search([api, web, repoWith('/website', { locals: ['main'] })], 'web');
      expect(rows.filter((r) => r.kind === 'repo').map((r) => r.repoRoot)).toEqual(['/web', '/website']);
    });

    it('confined to one repository, lists its branches alone, and its own actions acting there', () => {
      const rows = search(both, 'login', '/api');
      expect(shown(rows)).toEqual(['[Local] feature/login']);
      expect(rows[0]).toMatchObject({ kind: 'ref', repoRoot: '/api' });
      expect(rows[0]?.description ?? '').not.toMatch(/^in /u);
      const verbs = search(both, 'new', '/api').filter((r) => r.kind === 'verb');
      expect(verbs.map((r) => [r.label, r.repoRoot])).toEqual([['New Branch…', '/api']]);
      expect(search(both, 'zzz', '/api')[0]).toMatchObject({ kind: 'create', repoRoot: '/api' });
    });

    it('takes a shared branch as checked out or starred if it is so in any of them', () => {
      const a = repoWith('/a', { locals: ['main', 'fix-1', 'fix-2'], current: 'fix-2' });
      const b = repoWith('/b', { locals: ['main', 'fix-1', 'fix-2'], favorites: ['fix-1'] });
      expect(shown(search([a, b], 'fix'))).toEqual(['[Local] fix-2', 'fix-1']);
      expect(search([a, b], 'fix')[1]).toMatchObject({ favorite: true, icon: 'star-full' });
    });
  });

  it('is what flattenTree lists while there is text in the box', () => {
    const ctx = ctxOf([web]);
    expect(flattenTree(ctx, new Set(), 'login').rows).toEqual(searchRows(ctx, 'login'));
    expect(flattenTree(ctx, new Set(), '   ').rows.some((r) => r.kind === 'verb')).toBe(true);
  });
});
