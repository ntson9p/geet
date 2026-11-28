/**
 * `geet.push.dialog` (POST-P14dj): which Pushes open the Push dialog. The
 * rules are `pushModel.ts`'s; this reads and writes the setting, and is kept
 * apart from `pushDialog.ts` so the menus' labels can read it cheaply.
 */
import * as vscode from 'vscode';
import { writeSetting } from '../../ui/writeSetting';
import { resolvePushDialogMode, type PushDialogMode } from './pushModel';

const MODE = 'push.dialog';
/** POST-P14cn's on/off, before the three choices: off reads as `never`. */
const LEGACY = 'push.showDialog';

export function pushDialogMode(): PushDialogMode {
  const cfg = vscode.workspace.getConfiguration('geet');
  const info = cfg.inspect<string>(MODE);
  const set = info?.workspaceFolderValue ?? info?.workspaceValue ?? info?.globalValue;
  return resolvePushDialogMode(set, cfg.get<boolean>(LEGACY, true));
}

/**
 * A push of one repository opens the dialog: the items that make one say
 * `Push…`. Otherwise they say `Push`, since no dialog follows.
 */
export function pushOneOpensDialog(): boolean {
  return pushDialogMode() === 'always';
}

/**
 * What the dialog's `Don't show this dialog again` writes; `undefined` puts
 * the default back. The old on/off is cleared at once, wherever it is kept, so
 * it can no longer speak for the new setting. Also a test seam.
 */
export async function setPushDialogMode(mode: PushDialogMode | undefined): Promise<void> {
  await writeSetting('geet', MODE, mode);
  const cfg = vscode.workspace.getConfiguration('geet');
  const legacy = cfg.inspect<boolean>(LEGACY);
  if (legacy?.globalValue !== undefined) {
    await cfg.update(LEGACY, undefined, vscode.ConfigurationTarget.Global);
  }
  if (legacy?.workspaceValue !== undefined && (vscode.workspace.workspaceFolders?.length ?? 0) > 0) {
    await cfg.update(LEGACY, undefined, vscode.ConfigurationTarget.Workspace);
  }
}
