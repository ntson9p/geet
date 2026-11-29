import { describe, expect, it } from 'vitest';
import {
  customizationRules,
  findTheme,
  indexContributions,
  injectionsOf,
  readTokenTheme,
} from '../../../src/merge/languageIndex';

/**
 * POST-P14dm. Where VS Code keeps what colours a file: the grammars, language
 * configurations and themes the installed extensions contribute. The connected
 * merge editor colours its panes from the same files.
 */
const slashes = (p: string): string => p.replace(/\\/g, '/');

const EXTENSIONS = [
  {
    extensionPath: '/ext/ts',
    packageJSON: {
      contributes: {
        languages: [{ id: 'typescript', configuration: './language-configuration.json' }, { id: 'noconfig' }],
        grammars: [
          {
            language: 'typescript',
            scopeName: 'source.ts',
            path: './syntaxes/ts.json',
            tokenTypes: { 'string.template': 'other' },
            unbalancedBracketScopes: ['keyword.operator.relational'],
          },
          { scopeName: 'documentation.injection.ts', path: './syntaxes/doc.json', injectTo: ['source.ts', 'source.tsx'] },
          {
            language: 'html',
            scopeName: 'text.html.basic',
            path: './html.json',
            embeddedLanguages: { 'source.css': 'css' },
            balancedBracketScopes: [],
          },
          { scopeName: 'broken' }, // no path: not a grammar
        ],
        themes: [
          { id: 'Default Dark Modern', label: 'Dark Modern', path: './themes/dark_modern.json' },
          { label: 'Only Label', path: 't.json' },
          { path: 'nameless.json' }, // neither id nor label: cannot be named in a setting
        ],
      },
    },
  },
  {
    extensionPath: '/ext/other',
    packageJSON: { contributes: { grammars: [{ language: 'typescript', scopeName: 'source.ts', path: './late.json' }] } },
  },
  { extensionPath: '/ext/none', packageJSON: {} },
  { extensionPath: '/ext/odd', packageJSON: 'not an object' },
];

describe('indexContributions', () => {
  const index = indexContributions(EXTENSIONS);

  it('finds each grammar\'s file, language and what it embeds', () => {
    const ts = index.grammars.get('source.ts');
    expect(slashes(ts?.file ?? '')).toBe('/ext/ts/syntaxes/ts.json'); // the first to contribute a scope keeps it
    expect(ts?.language).toBe('typescript');
    expect(ts?.tokenTypes).toEqual({ 'string.template': 'other' });
    expect(index.grammars.get('text.html.basic')?.embeddedLanguages).toEqual({ 'source.css': 'css' });
    expect(index.grammars.has('broken')).toBe(false);
    expect([...index.languageScopes]).toEqual([
      ['typescript', 'source.ts'],
      ['html', 'text.html.basic'],
    ]);
  });

  it('pairs every scope\'s brackets unless the grammar says which', () => {
    // VS Code's own default, and what bracket pair colouring goes by.
    expect(index.grammars.get('source.ts')?.balancedBracketScopes).toEqual(['*']);
    expect(index.grammars.get('source.ts')?.unbalancedBracketScopes).toEqual(['keyword.operator.relational']);
    expect(index.grammars.get('text.html.basic')?.balancedBracketScopes).toEqual([]);
  });

  it('finds a language\'s configuration file, where it has one', () => {
    expect([...index.configurations].map(([id, file]) => [id, slashes(file)])).toEqual([
      ['typescript', '/ext/ts/language-configuration.json'],
    ]);
  });

  it('names a theme by its id, or by its label when it has none', () => {
    expect(index.themes.map((t) => [t.settingsId, t.label, slashes(t.file)])).toEqual([
      ['Default Dark Modern', 'Dark Modern', '/ext/ts/themes/dark_modern.json'],
      ['Only Label', 'Only Label', '/ext/ts/t.json'],
    ]);
  });

  it('lists the grammars that write themselves into another\'s scope', () => {
    expect(injectionsOf(index)).toEqual({
      'source.ts': ['documentation.injection.ts'],
      'source.tsx': ['documentation.injection.ts'],
    });
  });
});

describe('findTheme', () => {
  const themes = (list: Array<{ id?: string; label?: string; uiTheme?: string; path: string }>) =>
    indexContributions([{ extensionPath: '/e', packageJSON: { contributes: { themes: list } } }]);
  // VS Code 1.146's own names, and two themes of extensions.
  const index = themes([
    { id: 'Dark Modern', label: 'Dark Modern', uiTheme: 'vs-dark', path: './dm.json' },
    { id: 'Light Modern', label: 'Light Modern', uiTheme: 'vs', path: './lm.json' },
    { id: 'Default High Contrast', label: 'Dark High Contrast', uiTheme: 'hc-black', path: './hc.json' },
    { label: 'Night Owl', uiTheme: 'vs-dark', path: './no.json' },
    { id: 'Old One', label: 'An Old One', path: './old.json' },
  ]);
  const found = (name: string, kind: Parameters<typeof findTheme>[2]): string | undefined =>
    findTheme(index, name, kind)?.settingsId;

  it('finds a theme by its id, or by its label', () => {
    expect(found('Dark Modern', 'dark')).toBe('Dark Modern');
    expect(found('Night Owl', 'dark')).toBe('Night Owl');
    expect(found('An Old One', 'dark')).toBe('Old One');
    expect(found('Dark High Contrast', 'highContrast')).toBe('Default High Contrast');
  });

  it("finds VS Code's own themes under the names they had before 1.146, and the other way round", () => {
    // A setting written long ago still says "Default Dark Modern"; VS Code takes it.
    expect(found('Default Dark Modern', 'dark')).toBe('Dark Modern');
    expect(found('Default Light Modern', 'light')).toBe('Light Modern');
    expect(found('High Contrast', 'highContrast')).toBe('Default High Contrast');
    const older = themes([{ id: 'Default Dark Modern', uiTheme: 'vs-dark', path: './a.json' }]);
    expect(findTheme(older, 'Dark Modern', 'dark')?.settingsId).toBe('Default Dark Modern');
  });

  it("falls back on one of VS Code's own themes of the window's kind, then on any of that kind", () => {
    expect(found('Unknown Theme', 'light')).toBe('Light Modern');
    expect(found('Unknown Theme', 'dark')).toBe('Dark Modern');
    expect(found('Unknown Theme', 'highContrast')).toBe('Default High Contrast');
    const few = themes([
      { id: 'Default Dark Modern', uiTheme: 'vs-dark', path: './a.json' },
      { id: 'Solarized Light', uiTheme: 'vs', path: './b.json' },
    ]);
    expect(findTheme(few, 'Nope', 'light')?.settingsId).toBe('Solarized Light');
  });

  it('answers nothing when no theme of that kind is installed', () => {
    expect(found('Unknown Theme', 'highContrastLight')).toBeUndefined();
  });

  it('takes a theme that does not say for dark', () => {
    expect(index.themes.map((t) => t.uiTheme)).toEqual(['vs-dark', 'vs', 'hc-black', 'vs-dark', 'vs-dark']);
  });
});

describe('readTokenTheme', () => {
  const files: Record<string, string> = {
    'themes/dark_modern.json':
      '{ // top\n "include": "./dark_plus.json", "tokenColors": [ { "scope": "comment", "settings": { "foreground": "#6A9955" } }, ] }',
    'themes/dark_plus.json':
      '{ "include": "./dark_vs.json", "tokenColors": [ { "scope": ["keyword", "storage"], "settings": { "foreground": "#569CD6", "fontStyle": "bold" } } ] }',
    'themes/dark_vs.json': '{ "tokenColors": [ { "settings": { "foreground": "#D4D4D4" } }, { "scope": 7, "settings": {} }, "junk" ] }',
    'themes/old.json': '{ "tokenColors": "./old.tmTheme" }',
    'themes/old.tmTheme': '<plist/>',
    'themes/bad.json': '{ not json',
    'themes/loop.json': '{ "include": "./loop.json", "tokenColors": [ { "scope": "x", "settings": { "foreground": "#111111" } } ] }',
  };
  const read = (file: string): string | undefined => files[slashes(file)];

  it('puts the rules of the themes it includes before its own, comments and all', () => {
    expect(readTokenTheme('themes/dark_modern.json', read)).toEqual({
      rules: [
        { settings: { foreground: '#D4D4D4' } },
        { settings: {} }, // a scope that is no string is dropped, the rule kept
        { scope: ['keyword', 'storage'], settings: { foreground: '#569CD6', fontStyle: 'bold' } },
        { scope: 'comment', settings: { foreground: '#6A9955' } },
      ],
    });
  });

  it('hands on a property list theme as text', () => {
    expect(readTokenTheme('themes/old.json', read)).toEqual({ rules: [], plist: '<plist/>' });
  });

  it('answers no rules for a file that is missing or broken', () => {
    expect(readTokenTheme('themes/bad.json', read)).toEqual({ rules: [] });
    expect(readTokenTheme('themes/none.json', read)).toEqual({ rules: [] });
  });

  it('ends on a theme that includes itself', () => {
    expect(readTokenTheme('themes/loop.json', read).rules.length).toBeLessThan(20);
  });
});

describe('customizationRules', () => {
  it('adds the user\'s rules, and those for the theme in use', () => {
    const rules = customizationRules(
      {
        comments: '#ff0000',
        textMateRules: [{ scope: 'a', settings: { foreground: '#000001' } }],
        '[Default Dark Modern]': { textMateRules: [{ scope: 'b', settings: { fontStyle: 'italic' } }] },
        '[Other]': { textMateRules: [{ scope: 'c', settings: {} }] },
        '[Default *][Solarized]': { textMateRules: [{ scope: 'd', settings: {} }] },
      },
      'Default Dark Modern',
    );
    expect(rules).toEqual([
      { scope: 'a', settings: { foreground: '#000001' } },
      { scope: 'b', settings: { fontStyle: 'italic' } },
      { scope: 'd', settings: {} },
    ]);
  });

  it('answers none where there are none', () => {
    expect(customizationRules(undefined, 'x')).toEqual([]);
    expect(customizationRules({}, 'x')).toEqual([]);
  });
});
