/**
 * POST-P14dm · reading VS Code's theme out of a webview's CSS variables: the
 * part of `theme.ts` that needs no editor, so the root suite tests it.
 */

/** `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb(…)` or `rgba(…)` as `#rrggbb[aa]`; anything else is no colour. */
export function toHexColor(value: string): string | undefined {
  const v = value.trim();
  if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)) return v.toLowerCase();
  if (/^#[0-9a-f]{3,4}$/i.test(v)) {
    return (
      '#' +
      v
        .slice(1)
        .split('')
        .map((c) => c + c)
        .join('')
        .toLowerCase()
    );
  }
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(v);
  if (!m) return undefined;
  const byte = (s: string): string =>
    Math.max(0, Math.min(255, Math.round(Number(s))))
      .toString(16)
      .padStart(2, '0');
  let alpha = '';
  if (m[4] !== undefined) {
    const a = m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
    if (a < 1) alpha = byte(String(a * 255));
  }
  return `#${byte(m[1] as string)}${byte(m[2] as string)}${byte(m[3] as string)}${alpha}`;
}

/**
 * A webview variable's name as the theme colour's id. VS Code turned only the
 * id's first dot into a dash (`editor.background` → `--vscode-editor-background`),
 * so the first dash after the prefix is that dot.
 */
export function colorIdOf(variable: string): string | undefined {
  if (!variable.startsWith('--vscode-')) return undefined;
  return variable.slice('--vscode-'.length).replace('-', '.');
}
