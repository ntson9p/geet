/**
 * POST-P14dw: what the Branches popup's settings menu opens VS Code's Settings
 * editor on. Nothing here imports `vscode`.
 *
 * **Branch Settings…** lists Geet's branch settings and only those: every
 * `geet.branches.*` the manifest declares, and the two elsewhere that are
 * about branches too — Protected Branches and Smart Checkout. Until POST-P14dw
 * the query was the text `geet.branches`, which left those two out.
 *
 * **All Geet Settings…** lists every one of Geet's settings, as the
 * Extensions view's own Settings does (`@ext:`). Nowhere else in Geet opened
 * them all.
 */

/** Branch settings that do not start with `geet.branches.`. */
export const RELATED_BRANCH_SETTINGS: readonly string[] = ['geet.protectedBranches', 'geet.smartCheckout.behavior'];

/** The ids of every setting a manifest's `contributes.configuration` declares. */
export function declaredSettings(packageJson: unknown): string[] {
  const configuration = (packageJson as { contributes?: { configuration?: unknown } } | undefined)?.contributes
    ?.configuration;
  const groups = Array.isArray(configuration) ? configuration : configuration !== undefined ? [configuration] : [];
  const ids: string[] = [];
  for (const group of groups) {
    const properties = (group as { properties?: unknown } | undefined)?.properties;
    if (properties !== null && typeof properties === 'object') ids.push(...Object.keys(properties));
  }
  return ids;
}

/** The branch settings a manifest declares: `geet.branches.*`, then the related ones it has. */
export function branchSettingIds(packageJson: unknown): string[] {
  const declared = declaredSettings(packageJson);
  return [
    ...declared.filter((id) => id.startsWith('geet.branches.')),
    ...RELATED_BRANCH_SETTINGS.filter((id) => declared.includes(id)),
  ];
}

/**
 * The Settings editor's query for `ids`: its `@id:` filter, which takes a
 * comma-separated list (VS Code 1.96 on). None: the text `geet.branches`.
 */
export function idsQuery(ids: readonly string[]): string {
  return ids.length > 0 ? `@id:${ids.join(',')}` : 'geet.branches';
}

/**
 * The Settings editor's query for every setting of the extension `extensionId`
 * — read at run time from the extension's context, never written here. None:
 * the text `geet.`.
 */
export function extensionQuery(extensionId: string | undefined): string {
  return extensionId !== undefined && extensionId.length > 0 ? `@ext:${extensionId}` : 'geet.';
}

/** The two queries the popup's settings menu opens. */
export interface SettingsQueries {
  readonly branch: string;
  readonly all: string;
}

export function settingsQueries(packageJson: unknown, extensionId: string | undefined): SettingsQueries {
  return { branch: idsQuery(branchSettingIds(packageJson)), all: extensionQuery(extensionId) };
}
