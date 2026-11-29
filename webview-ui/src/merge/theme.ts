/**
 * POST-P14dm · the panes' colours and font, taken from VS Code.
 *
 * VS Code hands a webview every colour of the theme as a CSS variable
 * (`--vscode-editor-background`, …) and the editor's font as three more. The
 * editor in the page wants a theme of its own, by colour id, in hex. So the
 * variables are read back into ids (VS Code turned only the first dot into a
 * dash: `editor.background` ↔ `--vscode-editor-background`) and given to it
 * whole: the panes, their find widget and their menus then wear the window's
 * theme, whatever it is, and follow it when it changes.
 *
 * The colours of the code itself (keywords, strings) are not among the
 * variables. They come with the grammar, in `textmate.ts`.
 */
import { monaco } from './monaco';
import { colorIdOf, toHexColor } from './themeColors';

export { colorIdOf, toHexColor };

export const THEME_NAME = 'geet-merge';

export type ThemeBase = 'vs' | 'vs-dark' | 'hc-black' | 'hc-light';

export function themeBase(): ThemeBase {
  const cls = document.body.classList;
  if (cls.contains('vscode-high-contrast-light')) return 'hc-light';
  if (cls.contains('vscode-high-contrast')) return 'hc-black';
  if (cls.contains('vscode-light')) return 'vs';
  return 'vs-dark';
}

/** Every theme colour VS Code gave this page, by id. */
export function workbenchColors(): Record<string, string> {
  const colors: Record<string, string> = {};
  const style = document.documentElement.style;
  for (let i = 0; i < style.length; i++) {
    const name = style.item(i);
    const id = colorIdOf(name);
    if (id === undefined) continue;
    const hex = toHexColor(style.getPropertyValue(name));
    if (hex !== undefined) colors[id] = hex;
  }
  return colors;
}

/** (Re)defines the panes' theme from the window's, and applies it. */
export function applyWorkbenchTheme(): void {
  monaco.editor.defineTheme(THEME_NAME, {
    base: themeBase(),
    inherit: true,
    rules: [],
    colors: workbenchColors(),
  });
  monaco.editor.setTheme(THEME_NAME);
}

export interface EditorFont {
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: string;
}

/** The editor font VS Code gave this page. */
export function workbenchFont(): EditorFont {
  const style = getComputedStyle(document.documentElement);
  const family = style.getPropertyValue('--vscode-editor-font-family').trim();
  const size = Number.parseFloat(style.getPropertyValue('--vscode-editor-font-size'));
  const weight = style.getPropertyValue('--vscode-editor-font-weight').trim();
  return {
    ...(family ? { fontFamily: family } : {}),
    ...(Number.isFinite(size) && size > 0 ? { fontSize: size } : {}),
    ...(weight ? { fontWeight: weight } : {}),
  };
}

/** Calls `onChange` when VS Code changes its theme (it restamps the body's class and the variables). */
export function watchWorkbenchTheme(onChange: () => void): () => void {
  let queued = false;
  const fire = (): void => {
    if (queued) return;
    queued = true;
    // The class and the variables change in two steps: read once both are in.
    setTimeout(() => {
      queued = false;
      onChange();
    }, 0);
  };
  const observer = new MutationObserver(fire);
  observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  return () => observer.disconnect();
}
