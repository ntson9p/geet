/**
 * POST-P14ee: every release goes to Open VSX too, through
 * .github/workflows/openvsx.yml, with Trusted Publishing (`ovsx publish
 * --trusted-publishing`), not a stored token. Open VSX trusts the workflow
 * that its registration names — this repository, this file, the `open-vsx`
 * environment — which docs/releasing.md tells the owner to enter. These hold
 * the workflow, release.yml, package.json and that table to each other. Plain
 * text, so no YAML parser is needed.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../../..');
const read = (...parts: string[]): string => readFileSync(path.join(root, ...parts), 'utf8').replace(/\r\n/gu, '\n');
const workflow = read('.github', 'workflows', 'openvsx.yml');
const release = read('.github', 'workflows', 'release.yml');
const releasing = read('docs', 'releasing.md');
const pkg = JSON.parse(read('package.json')) as {
  name: string;
  publisher: string;
  repository: { url: string };
  devDependencies: Record<string, string>;
};

/** The publish job's lines, from its `  publish:` line to the end (it is the only job). */
function publishJob(): string {
  const start = workflow.indexOf('\n  publish:\n');
  expect(start, 'job publish').toBeGreaterThan(-1);
  return workflow.slice(start + 1);
}

/** The lines that run commands: `run:` lines and the lines of `run: |` blocks. */
function commandLines(): string[] {
  const out: string[] = [];
  let block: number | undefined;
  for (const line of workflow.split('\n')) {
    const indent = line.length - line.trimStart().length;
    if (block !== undefined && (line.trim() === '' || indent > block)) {
      out.push(line);
      continue;
    }
    block = undefined;
    const run = /^( *)(?:- )?run: (.*)$/u.exec(line);
    if (run === null) continue;
    if (run[2] === '|') block = run[1]!.length;
    else out.push(run[2]!);
  }
  return out;
}

/** A row of the Open VSX registration table in docs/releasing.md (indented: it sits in a list item). */
function registration(field: string): string | undefined {
  return new RegExp(`^ *\\| ${field} \\| \`([^\`]+)\` \\|$`, 'mu').exec(releasing)?.[1];
}

describe('the Open VSX workflow follows a release', () => {
  it('runs after a Release run, and only publishes after one that succeeded', () => {
    const releaseName = /^name: (.+)$/mu.exec(release)?.[1];
    expect(releaseName).toBe('Release');
    expect(workflow).toMatch(/\n {2}workflow_run:\n {4}workflows: \[Release\]\n {4}types: \[completed\]\n/u);
    // A failed, rejected or cancelled Release run published nothing to the Marketplace either.
    expect(publishJob()).toMatch(
      /\n {4}if: github\.event_name == 'workflow_dispatch' \|\| github\.event\.workflow_run\.conclusion == 'success'\n/u,
    );
  });

  it('can be run by hand for a release tag', () => {
    expect(workflow).toMatch(/\n {2}workflow_dispatch:\n {4}inputs:\n {6}tag:\n/u);
    expect(workflow).toMatch(/\n {8}required: true\n/u);
  });

  it('publishes the tag’s own VSIX: the Release run’s artifact, or its GitHub Release’s', () => {
    const script = commandLines().join('\n');
    expect(script).toContain('gh run download "$run"');
    expect(script).toContain('--name geet-vsix');
    // The artifact name release.yml uploads.
    expect(release).toMatch(/\n {10}name: geet-vsix\n/u);
    expect(script).toContain('gh release download "$tag"');
    // The file and its manifest both name this extension at the tag's version.
    expect(script).toContain('"geet-$ver.vsix"');
    expect(script).toContain(`"${pkg.publisher}.${pkg.name}@$ver"`);
  });
});

describe('the Open VSX workflow publishes with Trusted Publishing', () => {
  it('its one ovsx publish exchanges an OIDC token, and no token is read from anywhere', () => {
    const publishes = commandLines().filter((l) => /\bovsx publish\b/u.test(l));
    expect(publishes).toEqual(['npx ovsx publish --packagePath vsix/*.vsix --skip-duplicate --trusted-publishing']);
    expect(workflow).not.toMatch(/OVSX_PAT|secrets\./u);
    // --pre-release is a packaging option to ovsx: a packaged VSIX carries its own channel.
    expect(publishes[0]).not.toContain('--pre-release');
  });

  it('only the publish job may ask for an OIDC token, in the open-vsx environment', () => {
    expect(workflow).toMatch(/\npermissions:\n {2}contents: read\n/u);
    const job = publishJob();
    expect(job).toMatch(/\n {4}environment: open-vsx\n/u);
    expect(job).toMatch(/\n {6}id-token: write\b/u);
    expect(job).toMatch(/\n {6}actions: read\b/u);
    expect(job).toMatch(/\n {6}contents: read\b/u);
    expect(workflow).not.toMatch(/contents: write/u);
    expect(workflow.match(/id-token: write/gu)).toHaveLength(1);
  });

  it('the tag and run reach the script only through env, never its text', () => {
    // Every expression is an env assignment (or the job's `if:`, which has none).
    const expressions = workflow.split('\n').filter((l) => l.includes('${{'));
    expect(expressions.length).toBeGreaterThan(0);
    for (const line of expressions) expect(line).toMatch(/^ {10}[A-Z_]+: \$\{\{ [\w.]+ \}\}$/u);
    expect(commandLines().join('\n')).not.toContain('${{');
  });

  it('ovsx comes from the lockfile, signature-audited, and every action is pinned', () => {
    expect(pkg.devDependencies['ovsx']).toBeDefined();
    const commands = commandLines();
    expect(commands).toContain('npm ci');
    expect(commands).toContain('npm audit signatures');
    // Not `npx --yes ovsx@…`, which would fetch whatever the registry has.
    expect(commands.join('\n')).not.toMatch(/npx (?:--yes|-y)\b|ovsx@/u);
    const uses = workflow.split('\n').filter((l) => /^\s*- uses: /u.test(l));
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) expect(line).toMatch(/@[0-9a-f]{40} # v\d/u);
  });
});

describe('docs/releasing.md tells the owner what the registration must name', () => {
  const [, owner, repo] = /github\.com\/([^/]+)\/([^/.]+)/u.exec(pkg.repository.url) ?? [];

  it('the repository package.json names', () => {
    expect(registration('Organization or User name')).toBe(owner);
    expect(registration('Repository name')).toBe(repo);
  });

  it('this workflow file and its environment', () => {
    const file = registration('Workflow filename');
    expect(file).toBe('openvsx.yml');
    expect(existsSync(path.join(root, '.github', 'workflows', file!))).toBe(true);
    expect(registration('Environment name')).toBe(/\n {4}environment: (\S+)\n/u.exec(publishJob())?.[1]);
  });

  it('and the namespace is package.json’s publisher, in the same case', () => {
    expect(releasing).toContain(`namespace's case exactly (\`${pkg.publisher}\`)`);
  });
});
