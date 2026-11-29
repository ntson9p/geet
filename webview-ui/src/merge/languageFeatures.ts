/**
 * POST-P14dm · IntelliSense in the Result: VS Code's own completions and
 * hovers, shown by the page's editor.
 *
 * The page's editor has the suggest widget and the hover, and nothing to fill
 * them with: language extensions serve VS Code's documents, not pages. The
 * host asks VS Code on the Result's behalf (`languageBridge.ts`), and these
 * two providers put the questions and show the answers. Only the Result asks:
 * the side panes are read-only.
 *
 * The Result's text goes along only when it changed since the last question.
 */
import {
  COMPLETION_KINDS,
  type CompletionItemDto,
  type CompletionListDto,
  type DocumentPositionDto,
  type RangeDto,
} from '../../../src/merge/languageBridge';
import { MERGE_EDITOR_METHODS } from '../../../src/shared/protocol';
import type { RpcClient } from '../lib/rpc';
import { monaco } from './monaco';

/** The characters that ask for completions by themselves, as most languages' providers have them. */
const TRIGGERS = ['.', '"', "'", '/', '@', '<', '#'];

const toRange = (r: RangeDto): monaco.IRange => ({
  startLineNumber: r[0] + 1,
  startColumn: r[1] + 1,
  endLineNumber: r[2] + 1,
  endColumn: r[3] + 1,
});

/** VS Code's kind of completion as the page's editor numbers it (the two lists differ). */
export function completionKind(kind: number): monaco.languages.CompletionItemKind {
  const name = COMPLETION_KINDS[kind] ?? 'Text';
  return monaco.languages.CompletionItemKind[name];
}

function toSuggestion(item: CompletionItemDto, word: monaco.IRange): monaco.languages.CompletionItem {
  const range =
    item.replace === undefined
      ? word
      : item.insert !== undefined
        ? { insert: toRange(item.insert), replace: toRange(item.replace) }
        : toRange(item.replace);
  return {
    label:
      item.labelDetail !== undefined || item.labelDescription !== undefined
        ? {
            label: item.label,
            ...(item.labelDetail !== undefined ? { detail: item.labelDetail } : {}),
            ...(item.labelDescription !== undefined ? { description: item.labelDescription } : {}),
          }
        : item.label,
    kind: completionKind(item.kind),
    insertText: item.insertText,
    range,
    ...(item.snippet ? { insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet } : {}),
    ...(item.detail !== undefined ? { detail: item.detail } : {}),
    ...(item.documentation !== undefined ? { documentation: { value: item.documentation } } : {}),
    ...(item.sortText !== undefined ? { sortText: item.sortText } : {}),
    ...(item.filterText !== undefined ? { filterText: item.filterText } : {}),
    ...(item.preselect === true ? { preselect: true } : {}),
    ...(item.commitCharacters ? { commitCharacters: item.commitCharacters } : {}),
    ...(item.additionalEdits
      ? { additionalTextEdits: item.additionalEdits.map((e) => ({ range: toRange(e.range), text: e.text })) }
      : {}),
  };
}

/**
 * Lets VS Code's language features answer in the editor whose model is
 * `result`. Answers how to stop.
 */
export function installLanguageFeatures(
  rpc: RpcClient,
  languageId: string,
  result: monaco.editor.ITextModel,
): monaco.IDisposable {
  /** The Result's version the host last had the text of. */
  let sent = -1;
  const at = (position: monaco.Position): DocumentPositionDto => {
    const version = result.getVersionId();
    const dto: DocumentPositionDto = {
      version,
      line: position.lineNumber - 1,
      character: position.column - 1,
      ...(version !== sent ? { text: result.getValue() } : {}),
    };
    sent = version;
    return dto;
  };

  const completions = monaco.languages.registerCompletionItemProvider(languageId, {
    triggerCharacters: TRIGGERS,
    async provideCompletionItems(model, position, context, token) {
      if (model !== result) return undefined;
      let list: CompletionListDto | null;
      try {
        list = await rpc.request<CompletionListDto | null>(
          MERGE_EDITOR_METHODS.complete,
          { ...at(position), ...(context.triggerCharacter !== undefined ? { trigger: context.triggerCharacter } : {}) },
          10_000,
        );
      } catch {
        // No answer: the text goes along again next time, and the editor's own word list stands in.
        sent = -1;
        return undefined;
      }
      if (list === null || !Array.isArray(list.items)) {
        // The host's copy fell out of step: the text goes along again next time.
        sent = -1;
        return undefined;
      }
      if (token.isCancellationRequested || list.items.length === 0) return undefined;
      const word = model.getWordUntilPosition(position);
      const range: monaco.IRange = {
        startLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endLineNumber: position.lineNumber,
        endColumn: word.endColumn,
      };
      return { suggestions: list.items.map((item) => toSuggestion(item, range)), incomplete: list.incomplete };
    },
  });

  const hovers = monaco.languages.registerHoverProvider(languageId, {
    async provideHover(model, position, token) {
      if (model !== result) return undefined;
      let texts: string[] | null;
      try {
        texts = await rpc.request<string[] | null>(MERGE_EDITOR_METHODS.hover, at(position), 10_000);
      } catch {
        sent = -1;
        return undefined;
      }
      if (!Array.isArray(texts)) {
        sent = -1;
        return undefined;
      }
      if (token.isCancellationRequested || texts.length === 0) return undefined;
      return { contents: texts.map((value) => ({ value })) };
    },
  });

  return {
    dispose: () => {
      completions.dispose();
      hovers.dispose();
    },
  };
}
