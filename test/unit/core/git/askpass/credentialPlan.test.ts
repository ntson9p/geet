/**
 * POST-P14dt: how Geet answers git's credential prompts — a VS Code GitHub
 * account with VS Code's own scopes, `geet.githubAuthentication`, and nothing
 * shown for a git run nobody asked for.
 */
import { describe, expect, it } from 'vitest';
import {
  createCredentialAnswerer,
  GITHUB_GIT_SCOPES,
  githubAuthenticationOn,
  hostKey,
  isGitHubHost,
  type CredentialSources,
  type HostCredentials,
} from '../../../../../src/core/git/askpass/credentialPlan';
import { classifyPrompt, type AskpassPrompt } from '../../../../../src/core/git/askpass/server';

const GITHUB_USER = "Username for 'https://github.com': ";
const GITHUB_PASS = "Password for 'https://x-access-token@github.com': ";
const GITLAB_USER = "Username for 'https://gitlab.example.com': ";
const GITLAB_PASS = "Password for 'https://bob@gitlab.example.com': ";

/** A prompt as the server hands it over; `interactive: false` for a run nobody asked for. */
const promptOf = (text: string, interactive = true): AskpassPrompt => ({
  ...classifyPrompt(text),
  ...(interactive ? {} : { interactive: false }),
});

/** VS Code's side, recorded: what was asked of it, and what it answers. */
function sources(o: {
  github?: boolean;
  token?: string;
  tokenSilently?: string;
  stored?: Record<string, HostCredentials>;
  typed?: string[];
}) {
  const calls: string[] = [];
  const typed = [...(o.typed ?? [])];
  const s: CredentialSources = {
    githubAuthentication: () => o.github ?? true,
    githubToken: (ask) => {
      calls.push(`githubToken(${ask ? 'ask' : 'silent'})`);
      return Promise.resolve(ask ? o.token : o.tokenSilently);
    },
    storedCredentials: (host) => {
      calls.push(`stored(${host})`);
      return Promise.resolve(o.stored?.[host]);
    },
    ask: (prompt) => {
      calls.push(`ask(${prompt.kind})`);
      return Promise.resolve(typed.shift());
    },
    offerToRemember: (host) => calls.push(`remember?(${host})`),
    trace: () => undefined,
  };
  return { s, calls };
}

describe("GitHub's scopes and host", () => {
  it("are VS Code's own Git's, so a VS Code sign-in is reused and workflow files can be pushed", () => {
    // extensions/github/src/auth.ts, VS Code 1.96–1.146.
    expect([...GITHUB_GIT_SCOPES]).toEqual(['repo', 'workflow', 'user:email', 'read:user']);
  });

  it('is github.com over HTTPS, its subdomains, and a host with a user in it', () => {
    expect(isGitHubHost('https://github.com')).toBe(true);
    expect(isGitHubHost('https://x-access-token@github.com')).toBe(true);
    expect(isGitHubHost('https://gist.github.com')).toBe(true);
    expect(isGitHubHost('http://github.com')).toBe(false);
    expect(isGitHubHost('https://github.com.evil.example')).toBe(false);
    expect(isGitHubHost('https://ghe.example.com')).toBe(false);
    expect(isGitHubHost('')).toBe(false);
  });
});

describe('geet.githubAuthentication', () => {
  it('Follow VS Code (the default) is on unless github.gitAuthentication is off', () => {
    expect(githubAuthenticationOn('followVSCode', true)).toBe(true);
    expect(githubAuthenticationOn('followVSCode', false)).toBe(false);
    // The GitHub extension that declares it disabled: VS Code's Git would not answer either way; Geet stays on.
    expect(githubAuthenticationOn('followVSCode', undefined)).toBe(true);
    expect(githubAuthenticationOn(undefined, false)).toBe(false);
    expect(githubAuthenticationOn('nonsense', false)).toBe(false);
  });

  it('On and Off ignore VS Code', () => {
    expect(githubAuthenticationOn('on', false)).toBe(true);
    expect(githubAuthenticationOn('off', true)).toBe(false);
  });
});

describe('answering a prompt git asked because Fetch, Pull or Push was clicked', () => {
  it('answers GitHub with a VS Code GitHub account, signing in if need be, and both prompts from one sign-in', async () => {
    const { s, calls } = sources({ token: 'gho_token' });
    const answer = createCredentialAnswerer(s);
    expect(await answer(promptOf(GITHUB_USER))).toBe('x-access-token');
    expect(await answer(promptOf(GITHUB_PASS))).toBe('gho_token');
    expect(calls).toEqual(['githubToken(ask)']);
  });

  it('with GitHub authentication off, asks for a username and a token instead, and offers to remember them', async () => {
    const { s, calls } = sources({ github: false, token: 'never-used', typed: ['me', 'ghp_pat'] });
    const answer = createCredentialAnswerer(s);
    expect(await answer(promptOf(GITHUB_USER))).toBe('me');
    expect(await answer(promptOf(GITHUB_PASS))).toBe('ghp_pat');
    expect(calls).not.toContain('githubToken(ask)');
    expect(calls).toContain('remember?(https://x-access-token@github.com)');
  });

  it('falls back to what was remembered, then to asking, when the sign-in is declined', async () => {
    const declined = sources({ token: undefined, typed: ['me'] });
    expect(await createCredentialAnswerer(declined.s)(promptOf(GITHUB_USER))).toBe('me');
    expect(declined.calls).toEqual(['githubToken(ask)', 'stored(https://github.com)', 'ask(username)']);

    const failing = sources({ stored: { 'https://github.com': { username: 'saved' } } });
    failing.s.githubToken = () => Promise.reject(new Error('User did not consent'));
    expect(await createCredentialAnswerer(failing.s)(promptOf(GITHUB_USER))).toBe('saved');
  });

  it('answers another server from what was remembered, else asks, and never with a GitHub account', async () => {
    const remembered = sources({ stored: { 'https://gitlab.example.com': { username: 'bob' } } });
    expect(await createCredentialAnswerer(remembered.s)(promptOf(GITLAB_USER))).toBe('bob');
    expect(remembered.calls).toEqual(['stored(https://gitlab.example.com)']);

    const typed = sources({ typed: ['s3cret'] });
    expect(await createCredentialAnswerer(typed.s)(promptOf(GITLAB_PASS))).toBe('s3cret');
    expect(typed.calls).toEqual([
      'stored(https://bob@gitlab.example.com)',
      'ask(password)',
      'remember?(https://bob@gitlab.example.com)',
    ]);
  });

  it('keeps what it was told for the session, per host', async () => {
    const { s, calls } = sources({ typed: ['bob'] });
    const answer = createCredentialAnswerer(s);
    expect(await answer(promptOf(GITLAB_USER))).toBe('bob');
    expect(await answer(promptOf(GITLAB_USER))).toBe('bob');
    expect(calls.filter((c) => c.startsWith('ask'))).toHaveLength(1);
  });

  it('hands an unnamed prompt, an SSH passphrase, to the user', async () => {
    const { s, calls } = sources({ typed: ['passphrase'] });
    expect(await createCredentialAnswerer(s)(promptOf("Enter passphrase for key '/home/u/.ssh/id_ed25519': "))).toBe(
      'passphrase',
    );
    expect(calls).toEqual(['ask(other)']);
  });
});

describe('answering a prompt from a git run nobody asked for: auto-fetch, a read', () => {
  it('uses a GitHub account Geet may already use, without signing in or asking', async () => {
    const { s, calls } = sources({ token: 'would-sign-in', tokenSilently: 'gho_granted' });
    const answer = createCredentialAnswerer(s);
    expect(await answer(promptOf(GITHUB_PASS, false))).toBe('gho_granted');
    expect(calls).toEqual(['githubToken(silent)']);
  });

  it('shows nothing and fails when there is no such account and nothing remembered', async () => {
    const { s, calls } = sources({ token: 'would-sign-in', typed: ['would-type'] });
    const answer = createCredentialAnswerer(s);
    expect(await answer(promptOf(GITHUB_USER, false))).toBeUndefined();
    expect(await answer(promptOf(GITLAB_PASS, false))).toBeUndefined();
    expect(await answer(promptOf("Enter passphrase for key 'k': ", false))).toBeUndefined();
    expect(calls).toEqual(['githubToken(silent)', 'stored(https://github.com)', 'stored(https://bob@gitlab.example.com)']);
    expect(calls.some((c) => c.startsWith('ask') || c.startsWith('remember'))).toBe(false);
  });

  it('still uses what the user asked Geet to remember', async () => {
    const { s } = sources({ stored: { 'https://bob@gitlab.example.com': { password: 'kept' } } });
    expect(await createCredentialAnswerer(s)(promptOf(GITLAB_PASS, false))).toBe('kept');
  });

  it('then lets a run the user asked for sign in as usual', async () => {
    const { s, calls } = sources({ token: 'gho_new' });
    const answer = createCredentialAnswerer(s);
    expect(await answer(promptOf(GITHUB_USER, false))).toBeUndefined();
    expect(await answer(promptOf(GITHUB_USER))).toBe('x-access-token');
    expect(calls).toContain('githubToken(ask)');
  });
});

// git names the user in its password prompt and not in its username prompt (found by PR #9's CI).
describe('one server, the user git names in its password prompt', () => {
  it('hostKey is the server, and the user in it', () => {
    expect(hostKey('https://github.com')).toEqual({ key: 'https://github.com' });
    expect(hostKey('https://x-access-token@github.com')).toEqual({ key: 'https://github.com', user: 'x-access-token' });
    expect(hostKey('https://bob%40corp@git.example.com:8443')).toEqual({
      key: 'https://git.example.com:8443',
      user: 'bob@corp',
    });
    expect(hostKey('')).toEqual({ key: '' });
  });

  it("answers a server's username and password from what the session was told for it", async () => {
    const { s, calls } = sources({ typed: ['bob', 's3cret'] });
    const answer = createCredentialAnswerer(s);
    expect(await answer(promptOf(GITLAB_USER))).toBe('bob');
    expect(await answer(promptOf(GITLAB_PASS))).toBe('s3cret');
    // Asked once each, and the password remembered with the username it goes with.
    expect(calls.filter((c) => c.startsWith('ask'))).toEqual(['ask(username)', 'ask(password)']);
    expect(await answer(promptOf(GITLAB_USER))).toBe('bob');
    expect(await answer(promptOf(GITLAB_PASS))).toBe('s3cret');
    expect(calls.filter((c) => c.startsWith('ask'))).toHaveLength(2);
  });

  it("never gives one user's password to another on the same server", async () => {
    const { s } = sources({ typed: ['alice-pass', 'bob-pass'] });
    const answer = createCredentialAnswerer(s);
    expect(await answer(promptOf("Password for 'https://alice@gitlab.example.com': "))).toBe('alice-pass');
    expect(await answer(promptOf("Password for 'https://bob@gitlab.example.com': "))).toBe('bob-pass');
  });
});
