/**
 * vscode-side credential resolution for askpass prompts (master P0-T8 step 2):
 * VS Code's half of `credentialPlan.ts`, which decides — a GitHub account for
 * github.com HTTPS (POST-P14dt: VS Code's own scopes, `geet.githubAuthentication`),
 * then SecretStorage, then an input box with an optional "remember" follow-up,
 * and nothing shown for a git run nobody asked for. Answers are cached per
 * host for the session.
 */
import * as vscode from 'vscode';
import {
  createCredentialAnswerer,
  GITHUB_GIT_SCOPES,
  githubAuthenticationOn,
  type HostCredentials,
} from './credentialPlan';
import type { CredentialResolver } from './server';

const SECRET_PREFIX = 'geet.credential.';

export function createCredentialResolver(
  context: vscode.ExtensionContext,
  trace: (line: string) => void,
): CredentialResolver {
  return createCredentialAnswerer({
    githubAuthentication: () =>
      githubAuthenticationOn(
        vscode.workspace.getConfiguration('geet').get<unknown>('githubAuthentication'),
        // VS Code's switch for the same thing, which the default follows. A
        // `github.*` key, read only for this: Geet reads no `git.*` setting.
        vscode.workspace.getConfiguration('github').get<unknown>('gitAuthentication'),
      ),
    githubToken: async (ask) => {
      const session = await vscode.authentication.getSession(
        'github',
        [...GITHUB_GIT_SCOPES],
        // Silent: an account Geet may already use, and no sign-in badge either.
        ask ? { createIfNone: true } : { silent: true },
      );
      return session?.accessToken;
    },
    storedCredentials: async (host) => {
      const secret = await context.secrets.get(SECRET_PREFIX + host);
      if (secret === undefined) return undefined;
      try {
        return JSON.parse(secret) as HostCredentials;
      } catch {
        return undefined; // corrupt entry — ignore
      }
    },
    ask: async (prompt) =>
      vscode.window.showInputBox({
        prompt: prompt.prompt,
        // An unnamed prompt (an SSH passphrase) is hidden too.
        password: prompt.kind !== 'username',
        ignoreFocusOut: true,
        ...(prompt.host !== undefined ? { placeHolder: prompt.host } : {}),
      }),
    offerToRemember: (host, credentials) => {
      // Non-blocking remember offer.
      const remember = vscode.l10n.t('Remember');
      void vscode.window
        .showInformationMessage(vscode.l10n.t('Remember credentials for {0}?', host), remember)
        .then(async (choice) => {
          if (choice === remember) {
            await context.secrets.store(SECRET_PREFIX + host, JSON.stringify(credentials));
          }
        });
    },
    trace,
  });
}
