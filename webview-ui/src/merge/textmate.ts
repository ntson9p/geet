/**
 * POST-P14dm · the panes' code in VS Code's own colours.
 *
 * VS Code colours code with TextMate grammars, run by `vscode-textmate` over
 * the Oniguruma regular-expression engine, and paints the scopes they find
 * with the theme's `tokenColors`. The page does the same with the same parts:
 * the host sends the grammar files of whichever extension contributes the
 * language (`languageIndex.ts`) and the theme's rules, and this module runs
 * them for the panes' editor. A pane and a VS Code editor on the same file
 * then agree token for token. (Semantic colouring, which a language server
 * adds on top in a real editor, is not there.)
 *
 * A language no installed extension has a grammar for stays plain text.
 */
import { createOnigScanner, createOnigString, loadWASM } from 'vscode-oniguruma';
import onigWasmUrl from 'vscode-oniguruma/release/onig.wasm?url';
import { INITIAL, parseRawGrammar, Registry, type IGrammar, type IRawTheme, type StateStack } from 'vscode-textmate';
import {
  MERGE_EDITOR_METHODS,
  type MergeEditorGrammarDto,
  type MergeEditorLanguageDto,
  type MergeEditorTokenThemeDto,
} from '../../../src/shared/protocol';
import type { RpcClient } from '../lib/rpc';
import { monaco } from './monaco';
import { toHexColor } from './themeColors';

let engine: Promise<void> | undefined;

/** The regular-expression engine, loaded once. */
function loadEngine(): Promise<void> {
  engine ??= fetch(onigWasmUrl)
    .then((response) => response.arrayBuffer())
    .then((bytes) => loadWASM(bytes));
  return engine;
}

/** VS Code's standard token kinds, by the names a grammar contribution uses. */
const TOKEN_TYPES: Record<string, number> = { other: 0, comment: 1, string: 2, regex: 3 };

/** Longer than this, a line is not coloured (`editor.maxTokenizationLineLength`). */
const MAX_LINE = 20_000;

function editorColor(variable: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(variable);
  return toHexColor(value) ?? fallback;
}

/** The theme as the grammar engine wants it: the editor's own colours first, then the rules. */
export function rawTheme(theme: MergeEditorTokenThemeDto | null, dark: boolean): IRawTheme {
  const base = {
    settings: {
      foreground: editorColor('--vscode-editor-foreground', dark ? '#d4d4d4' : '#000000'),
      background: editorColor('--vscode-editor-background', dark ? '#1e1e1e' : '#ffffff'),
    },
  };
  let rules = theme?.rules ?? [];
  if (theme?.plist !== undefined) {
    // A `.tmTheme`: a property list whose `settings` are the rules. The grammar
    // parser reads property lists, and a theme is one like any other.
    try {
      const parsed = parseRawGrammar(theme.plist, 'theme.tmTheme') as unknown as { settings?: unknown };
      if (Array.isArray(parsed.settings)) rules = [...(parsed.settings as typeof rules), ...rules];
    } catch {
      // Unreadable: the rules sent with it are all there is.
    }
  }
  return { name: theme?.name ?? 'theme', settings: [base, ...rules] };
}

export interface Colouring {
  /** The theme changed: recolour everything with the new rules. */
  setTheme(theme: MergeEditorTokenThemeDto | null): void;
  /** The window's own colours changed: the same rules, over the new text colour. */
  refresh(): void;
}

/**
 * Installs VS Code's grammar for `languageId` in the page's editor. Answers
 * `undefined` when it cannot (the panes then show plain text).
 */
export async function installColouring(
  rpc: RpcClient,
  languageId: string,
  language: MergeEditorLanguageDto,
): Promise<Colouring | undefined> {
  const isDark = (): boolean => !document.body.classList.contains('vscode-light') && !document.body.classList.contains('vscode-high-contrast-light');
  try {
    await loadEngine();
  } catch {
    return undefined;
  }
  let theme = await rpc.request<MergeEditorTokenThemeDto | null>(MERGE_EDITOR_METHODS.tokenTheme).catch(() => null);
  const registry = new Registry({
    onigLib: Promise.resolve({ createOnigScanner, createOnigString }),
    theme: rawTheme(theme, isDark()),
    loadGrammar: async (scopeName) => {
      const dto = await rpc
        .request<MergeEditorGrammarDto | null>(MERGE_EDITOR_METHODS.grammar, { scopeName })
        .catch(() => null);
      if (!dto) return null;
      try {
        return parseRawGrammar(dto.content, dto.path);
      } catch {
        return null;
      }
    },
    getInjections: (scopeName) => language.injections[scopeName],
  });

  // Embedded languages need ids the editor knows, to switch brackets and comments inside them.
  const embedded: Record<string, number> = {};
  for (const [scope, id] of Object.entries(language.embeddedLanguages)) {
    if (!monaco.languages.getLanguages().some((l) => l.id === id)) monaco.languages.register({ id });
    embedded[scope] = monaco.languages.getEncodedLanguageId(id);
  }
  const tokenTypes: Record<string, number> = {};
  for (const [scope, type] of Object.entries(language.tokenTypes)) {
    const known = TOKEN_TYPES[type];
    if (known !== undefined) tokenTypes[scope] = known;
  }

  let grammar: IGrammar | null;
  try {
    grammar = await registry.loadGrammarWithConfiguration(
      language.scopeName,
      monaco.languages.getEncodedLanguageId(languageId),
      {
        embeddedLanguages: embedded,
        tokenTypes,
        balancedBracketSelectors: language.balancedBracketScopes,
        unbalancedBracketSelectors: language.unbalancedBracketScopes,
      },
    );
  } catch {
    grammar = null;
  }
  if (!grammar) return undefined;
  const loaded = grammar;

  let provider: monaco.IDisposable | undefined;
  const install = (): void => {
    monaco.languages.setColorMap(registry.getColorMap());
    provider?.dispose();
    // Registered anew, the editor colours every line again from the top.
    provider = monaco.languages.setTokensProvider(languageId, {
      getInitialState: () => INITIAL,
      tokenizeEncoded(line, state) {
        if (line.length > MAX_LINE) {
          return { tokens: new Uint32Array(0), endState: state };
        }
        const result = loaded.tokenizeLine2(line, state as StateStack, 500);
        return { tokens: result.tokens, endState: result.ruleStack };
      },
    });
  };
  install();
  return {
    setTheme(next) {
      theme = next;
      registry.setTheme(rawTheme(theme, isDark()));
      install();
    },
    refresh() {
      registry.setTheme(rawTheme(theme, isDark()));
      install();
    },
  };
}
