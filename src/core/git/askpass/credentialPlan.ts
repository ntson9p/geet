/**
 * How Geet answers git's credential prompts (P0-T8; POST-P14dt): the
 * decisions, without `vscode`, so they can be tested. `credentialResolver.ts`
 * supplies VS Code's side — the GitHub account, the secret store, the input
 * box — as `CredentialSources`.
 *
 * git asks only when the user's own credential helper (Git Credential Manager,
 * the macOS keychain…) had nothing. Then, in order:
 * 1. what this session already answered for the host;
 * 2. for `https://github.com`, a VS Code GitHub account — the way VS Code's own
 *    Git answers, with its scopes, unless `geet.githubAuthentication` (or, by
 *    default, VS Code's `github.gitAuthentication`) says not to;
 * 3. what the user asked Geet to remember for the host;
 * 4. an input box, and an offer to remember the answer.
 *
 * A run nobody asked for (auto-fetch, a read that turned out to need the
 * remote) is not interactive: it takes 1–3 without showing anything — a
 * GitHub account only if Geet may already use one — and otherwise fails, so a
 * sign-in never comes out of nowhere.
 */
import type { AskpassPrompt } from './server';

/**
 * The scopes VS Code's own Git asks GitHub for (`extensions/github/src/auth.ts`,
 * 1.96 to 1.146). VS Code reuses a GitHub session only when the scopes match,
 * so asking for these lets someone already signed in for VS Code's Git simply
 * allow Geet, instead of signing in again; and `workflow` lets a push that
 * changes `.github/workflows/` through, which GitHub refuses without it.
 * Geet asked for `repo` alone until POST-P14dt.
 */
export const GITHUB_GIT_SCOPES: readonly string[] = ['repo', 'workflow', 'user:email', 'read:user'];

/** `geet.githubAuthentication`'s values. */
export type GitHubAuthenticationSetting = 'followVSCode' | 'on' | 'off';

/**
 * Whether git's prompts for GitHub are answered with a VS Code GitHub account.
 * `followVSCode` (the default, and anything unknown) does as VS Code's own Git
 * does: `github.gitAuthentication`, on unless set to false — it is undefined
 * when the built-in GitHub extension that declares it is disabled.
 */
export function githubAuthenticationOn(geet: unknown, vscodeGitAuthentication: unknown): boolean {
  if (geet === 'on') return true;
  if (geet === 'off') return false;
  return vscodeGitAuthentication !== false;
}

/** `https://github.com` and its subdomains, as git names a host in its prompt (`https://user@github.com` too). */
export function isGitHubHost(host: string): boolean {
  try {
    const url = new URL(host);
    return url.protocol === 'https:' && (url.hostname === 'github.com' || url.hostname.endsWith('.github.com'));
  } catch {
    return false;
  }
}

export interface HostCredentials {
  username?: string;
  password?: string;
}

/** VS Code's side of answering a prompt. */
export interface CredentialSources {
  /** Whether a VS Code GitHub account may answer (`githubAuthenticationOn`), read at each prompt. */
  githubAuthentication(): boolean;
  /**
   * A VS Code GitHub account's token. `ask`: sign in, or allow Geet, if need
   * be; otherwise only an account Geet may already use, and nothing shown.
   */
  githubToken(ask: boolean): Promise<string | undefined>;
  /** What the user asked Geet to remember for `host`. */
  storedCredentials(host: string): Promise<HostCredentials | undefined>;
  /** Asks the user: an input box with git's prompt. */
  ask(prompt: AskpassPrompt): Promise<string | undefined>;
  /** Offers to remember what was typed for `host`. */
  offerToRemember(host: string, credentials: HostCredentials): void;
  trace(line: string): void;
}

/** The answer to one prompt from git, or undefined: git then fails with an authentication error. */
export type CredentialAnswerer = (prompt: AskpassPrompt) => Promise<string | undefined>;

export function createCredentialAnswerer(sources: CredentialSources): CredentialAnswerer {
  const sessionCache = new Map<string, HostCredentials>();

  return async (prompt) => {
    const interactive = prompt.interactive !== false;
    const host = prompt.host ?? '';
    if (prompt.kind === 'other') {
      // An SSH passphrase or another prompt git did not name: only the user can answer.
      return interactive ? sources.ask(prompt) : undefined;
    }

    // git names the user in its password prompt (`https://x-access-token@github.com`)
    // but not in its username prompt: the session remembers both under the
    // server, and a password asked for another user than the remembered one is
    // that user's to give.
    const { key, user } = hostKey(host);
    const remembered = sessionCache.get(key);
    const cached: HostCredentials =
      remembered !== undefined && (user === undefined || remembered.username === undefined || remembered.username === user)
        ? remembered
        : {};
    const cachedValue = prompt.kind === 'username' ? cached.username : cached.password;
    if (cachedValue !== undefined) return cachedValue;

    // GitHub over HTTPS: both prompts from a VS Code GitHub account.
    if (isGitHubHost(host) && sources.githubAuthentication()) {
      try {
        const token = await sources.githubToken(interactive);
        if (token !== undefined) {
          const creds: HostCredentials = { username: 'x-access-token', password: token };
          sessionCache.set(key, creds);
          return prompt.kind === 'username' ? creds.username : creds.password;
        }
      } catch (err) {
        sources.trace(`askpass: github auth session unavailable (${String(err)}), falling back`);
      }
    }

    // Remembered credentials keep the key they were stored under: the prompt's own host.
    const stored = await sources.storedCredentials(host);
    const storedValue = prompt.kind === 'username' ? stored?.username : stored?.password;
    if (stored !== undefined && storedValue !== undefined) {
      sessionCache.set(key, { ...cached, ...stored });
      return storedValue;
    }

    if (!interactive) {
      sources.trace(`askpass: no credentials for ${host || '<unknown>'} in a git run nobody asked for; not asking`);
      return undefined;
    }

    const value = await sources.ask(prompt);
    if (value === undefined) return undefined;
    const updated: HostCredentials = { ...cached, ...(user !== undefined ? { username: user } : {}) };
    if (prompt.kind === 'username') updated.username = value;
    else updated.password = value;
    sessionCache.set(key, updated);
    if (prompt.kind === 'password' && host.length > 0) sources.offerToRemember(host, updated);
    return value;
  };
}

/**
 * The server a prompt's host names, and the user in it, if any:
 * `https://bob@gitlab.example.com` is `https://gitlab.example.com` and `bob`.
 * A host that is not a URL is its own key.
 */
export function hostKey(host: string): { key: string; user?: string } {
  try {
    const url = new URL(host);
    const user = url.username.length > 0 ? decodeURIComponent(url.username) : undefined;
    const key = `${url.protocol}//${url.host}`;
    return user !== undefined ? { key, user } : { key };
  } catch {
    return { key: host };
  }
}
