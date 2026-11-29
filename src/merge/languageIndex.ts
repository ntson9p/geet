/**
 * POST-P14dm · where VS Code keeps what colours a file: the grammars,
 * language configurations and themes the installed extensions contribute.
 *
 * The connected merge editor's panes are editors in a page, and a page gets
 * none of VS Code's colouring. But every grammar VS Code colours with is a
 * file some extension ships (the built-in languages are extensions too), and
 * so is every theme. This module finds those files in the extensions'
 * manifests; the page then runs the same grammar with the same engine VS Code
 * runs, and the code in the panes comes out in the colours of the editor
 * beside them. Nothing is bundled per language.
 *
 * Pure: it is given the manifests and a way to read a file, so it is tested
 * without VS Code.
 */
import * as path from 'node:path';
import { parseJsonc } from './jsonc';

/** What this module needs of an installed extension. */
export interface ExtensionManifest {
  extensionPath: string;
  packageJSON: unknown;
}

export interface GrammarEntry {
  scopeName: string;
  file: string;
  language?: string;
  embeddedLanguages: Record<string, string>;
  tokenTypes: Record<string, string>;
  injectTo: string[];
  balancedBracketScopes: string[];
  unbalancedBracketScopes: string[];
}

export interface ThemeEntry {
  /** What `workbench.colorTheme` holds for it: its id, or its label when it has none. */
  settingsId: string;
  label: string;
  file: string;
  /** `vs`, `vs-dark`, `hc-black` or `hc-light`: light or dark, as the theme declares. */
  uiTheme: string;
}

export interface ContributionIndex {
  grammars: Map<string, GrammarEntry>;
  /** Language id → the scope of its grammar. */
  languageScopes: Map<string, string>;
  /** Language id → its configuration file. */
  configurations: Map<string, string>;
  themes: ThemeEntry[];
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []);
const stringMap = (x: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (isRecord(x)) for (const [k, v] of Object.entries(x)) if (typeof v === 'string') out[k] = v;
  return out;
};

export function indexContributions(extensions: readonly ExtensionManifest[]): ContributionIndex {
  const index: ContributionIndex = {
    grammars: new Map(),
    languageScopes: new Map(),
    configurations: new Map(),
    themes: [],
  };
  for (const ext of extensions) {
    const contributes = isRecord(ext.packageJSON) ? ext.packageJSON['contributes'] : undefined;
    if (!isRecord(contributes)) continue;
    for (const g of Array.isArray(contributes['grammars']) ? contributes['grammars'] : []) {
      if (!isRecord(g) || typeof g['scopeName'] !== 'string' || typeof g['path'] !== 'string') continue;
      const entry: GrammarEntry = {
        scopeName: g['scopeName'],
        file: path.join(ext.extensionPath, g['path']),
        ...(typeof g['language'] === 'string' ? { language: g['language'] } : {}),
        embeddedLanguages: stringMap(g['embeddedLanguages']),
        tokenTypes: stringMap(g['tokenTypes']),
        injectTo: strings(g['injectTo']),
        // Unsaid, every scope's brackets pair up: VS Code's own default, and what
        // bracket pair colouring goes by.
        balancedBracketScopes: Array.isArray(g['balancedBracketScopes']) ? strings(g['balancedBracketScopes']) : ['*'],
        unbalancedBracketScopes: strings(g['unbalancedBracketScopes']),
      };
      // The first to contribute a scope keeps it, as in VS Code.
      if (!index.grammars.has(entry.scopeName)) index.grammars.set(entry.scopeName, entry);
      if (entry.language !== undefined && !index.languageScopes.has(entry.language)) {
        index.languageScopes.set(entry.language, entry.scopeName);
      }
    }
    for (const l of Array.isArray(contributes['languages']) ? contributes['languages'] : []) {
      if (!isRecord(l) || typeof l['id'] !== 'string' || typeof l['configuration'] !== 'string') continue;
      if (!index.configurations.has(l['id'])) {
        index.configurations.set(l['id'], path.join(ext.extensionPath, l['configuration']));
      }
    }
    for (const t of Array.isArray(contributes['themes']) ? contributes['themes'] : []) {
      if (!isRecord(t) || typeof t['path'] !== 'string') continue;
      const label = typeof t['label'] === 'string' ? t['label'] : '';
      const settingsId = typeof t['id'] === 'string' ? t['id'] : label;
      if (settingsId === '') continue;
      index.themes.push({
        settingsId,
        label,
        file: path.join(ext.extensionPath, t['path']),
        uiTheme: typeof t['uiTheme'] === 'string' ? t['uiTheme'] : 'vs-dark',
      });
    }
  }
  return index;
}

export type ThemeKind = 'light' | 'dark' | 'highContrast' | 'highContrastLight';

const UI_THEME: Record<ThemeKind, string> = {
  light: 'vs',
  dark: 'vs-dark',
  highContrast: 'hc-black',
  highContrastLight: 'hc-light',
};

/** VS Code's own themes of each kind, newest name first: what a window shows when nothing else is chosen. */
const BUILT_IN: Record<ThemeKind, string[]> = {
  dark: ['Dark Modern', 'Default Dark Modern', 'Dark+', 'Default Dark+', 'Visual Studio Dark'],
  light: ['Light Modern', 'Default Light Modern', 'Light+', 'Default Light+', 'Visual Studio Light'],
  highContrast: ['Default High Contrast'],
  highContrastLight: ['Default High Contrast Light'],
};

/**
 * The theme `workbench.colorTheme` names. The setting holds a theme's id, but
 * not always the id the theme has now: VS Code 1.146 renamed its own themes
 * (`Default Dark Modern` became `Dark Modern`) and goes on taking the old
 * names. So the name is tried as it is, as a label, and with and without the
 * `Default ` it lost. When nothing matches, one of VS Code's own themes of
 * the window's kind stands in: its colours are close, and code in one colour
 * is not.
 */
export function findTheme(index: ContributionIndex, name: string, kind: ThemeKind): ThemeEntry | undefined {
  const byName = (wanted: string): ThemeEntry | undefined =>
    index.themes.find((t) => t.settingsId === wanted) ?? index.themes.find((t) => t.label === wanted);
  const found =
    byName(name) ?? (name.startsWith('Default ') ? byName(name.slice('Default '.length)) : byName(`Default ${name}`));
  if (found) return found;
  for (const candidate of BUILT_IN[kind]) {
    const theme = index.themes.find((t) => t.settingsId === candidate);
    if (theme) return theme;
  }
  return index.themes.find((t) => t.uiTheme === UI_THEME[kind]);
}

/** Grammars that write themselves into another's scope: target scope → the injecting scopes. */
export function injectionsOf(index: ContributionIndex): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const g of index.grammars.values()) {
    for (const target of g.injectTo) (out[target] ??= []).push(g.scopeName);
  }
  return out;
}

export interface TokenRule {
  scope?: string | string[];
  settings: { foreground?: string; background?: string; fontStyle?: string };
}

export interface TokenTheme {
  rules: TokenRule[];
  /** A theme written as a property list (`.tmTheme`): its text, for the page's parser. */
  plist?: string;
}

function rulesOf(x: unknown): TokenRule[] {
  const out: TokenRule[] = [];
  if (!Array.isArray(x)) return out;
  for (const r of x) {
    if (!isRecord(r) || !isRecord(r['settings'])) continue;
    const s = r['settings'];
    const scope = r['scope'];
    out.push({
      ...(typeof scope === 'string' ? { scope } : Array.isArray(scope) ? { scope: strings(scope) } : {}),
      settings: {
        ...(typeof s['foreground'] === 'string' ? { foreground: s['foreground'] } : {}),
        ...(typeof s['background'] === 'string' ? { background: s['background'] } : {}),
        ...(typeof s['fontStyle'] === 'string' ? { fontStyle: s['fontStyle'] } : {}),
      },
    });
  }
  return out;
}

/**
 * A theme file's rules for colouring code, with those of every theme it
 * includes before its own (a later rule wins). `read` answers a file's text,
 * or `undefined` when it cannot be read.
 */
export function readTokenTheme(file: string, read: (file: string) => string | undefined, depth = 0): TokenTheme {
  const text = read(file);
  if (text === undefined || depth > 8) return { rules: [] };
  if (!/\.jsonc?$/i.test(file)) return { rules: [], plist: text };
  let json: unknown;
  try {
    json = parseJsonc(text);
  } catch {
    return { rules: [] };
  }
  if (!isRecord(json)) return { rules: [] };
  const out: TokenTheme = { rules: [] };
  if (typeof json['include'] === 'string') {
    const base = readTokenTheme(path.join(path.dirname(file), json['include']), read, depth + 1);
    out.rules.push(...base.rules);
    if (base.plist !== undefined) out.plist = base.plist;
  }
  const colors = json['tokenColors'];
  if (typeof colors === 'string') {
    // The rules are in a file of their own, most often a `.tmTheme`.
    const linked = readTokenTheme(path.join(path.dirname(file), colors), read, depth + 1);
    out.rules.push(...linked.rules);
    if (linked.plist !== undefined) out.plist = linked.plist;
  } else {
    out.rules.push(...rulesOf(colors));
  }
  return out;
}

/**
 * The user's own rules on top of a theme (`editor.tokenColorCustomizations`):
 * its `textMateRules`, and those under `[Theme Name]` for the theme in use.
 */
export function customizationRules(customizations: unknown, themeSettingsId: string): TokenRule[] {
  if (!isRecord(customizations)) return [];
  const out = rulesOf(customizations['textMateRules']);
  for (const [key, value] of Object.entries(customizations)) {
    if (!key.startsWith('[') || !key.endsWith(']') || !isRecord(value)) continue;
    const names = key
      .slice(1, -1)
      .split('][')
      .map((s) => s.trim());
    const matches = names.some((name) =>
      name.includes('*')
        ? new RegExp('^' + name.split('*').map(escapeRegExp).join('.*') + '$').test(themeSettingsId)
        : name === themeSettingsId,
    );
    if (matches) out.push(...rulesOf(value['textMateRules']));
  }
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
