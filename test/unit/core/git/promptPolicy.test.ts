/**
 * POST-P14dt: which git runs may put a sign-in on screen. Only what the user
 * asked for: never auto-fetch, never one of git's read commands.
 */
import { describe, expect, it } from 'vitest';
import { mayPrompt, NO_PROMPT_ENV, promptEnv, subcommandOf } from '../../../../src/core/git/promptPolicy';

describe('subcommandOf', () => {
  it("finds git's command past its global options", () => {
    expect(subcommandOf(['log', '-1'])).toBe('log');
    expect(subcommandOf(['-c', 'credential.helper=', 'fetch', 'origin'])).toBe('fetch');
    expect(subcommandOf(['-C', '/repo', '--no-pager', 'show', 'HEAD'])).toBe('show');
    expect(subcommandOf(['--git-dir=/x/.git', 'status'])).toBe('status');
    expect(subcommandOf(['--version'])).toBeUndefined();
    expect(subcommandOf([])).toBeUndefined();
  });
});

describe('mayPrompt', () => {
  it('lets what reaches a remote on purpose ask: Fetch, Pull, Push, Clone, a remote branch deleted', () => {
    for (const args of [
      ['fetch', '--prune'],
      ['pull', '--rebase'],
      ['push', 'origin', 'main'],
      ['clone', 'https://github.com/o/r.git', 'r'],
      ['ls-remote', '--', 'https://github.com/o/r.git'],
      ['remote', 'prune', 'origin'],
    ]) {
      expect(mayPrompt(args, undefined), args.join(' ')).toBe(true);
    }
  });

  it('lets the user’s own acts that can download Git LFS files or run hooks ask, as before', () => {
    for (const command of ['checkout', 'switch', 'stash', 'reset', 'restore', 'commit', 'merge', 'rebase']) {
      expect(mayPrompt([command], undefined), command).toBe(true);
    }
  });

  it("never lets git's read commands ask: in a partial clone they fetch what they read", () => {
    for (const command of ['log', 'show', 'diff', 'blame', 'cat-file', 'status', 'for-each-ref', 'rev-list', 'ls-tree', 'grep']) {
      expect(mayPrompt([command, 'HEAD'], undefined), command).toBe(false);
    }
  });

  it('does as the caller says when it says: auto-fetch is a fetch that may not ask', () => {
    expect(mayPrompt(['fetch', '--prune'], false)).toBe(false);
    expect(mayPrompt(['log'], true)).toBe(true);
  });
});

describe('promptEnv', () => {
  it("keeps a run that may not ask from Geet's askpass and from Git Credential Manager's window", () => {
    expect(promptEnv(['fetch', '--prune'], false)).toEqual({
      GEET_ASKPASS_INTERACTIVE: '0',
      GCM_INTERACTIVE: 'never',
    });
    expect(promptEnv(['show', 'HEAD:a.txt'], undefined)).toEqual(NO_PROMPT_ENV);
  });

  it('adds nothing to a run that may ask', () => {
    expect(promptEnv(['push'], undefined)).toEqual({});
  });
});
