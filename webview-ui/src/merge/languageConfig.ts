/**
 * POST-P14dm · a language's brackets, comments and indentation in the panes.
 *
 * What makes `Ctrl+/` comment a line, a typed `{` close itself and Enter
 * indent is the language's `language-configuration.json`, a file of the
 * extension that contributes the language. The host sends its text; this
 * turns it into what the page's editor takes. The two shapes are the same
 * file read twice by the same codebase, so the conversion is mostly a matter
 * of making regular expressions out of their sources.
 *
 * Pure, and with types of its own (the editor's are the same shape), so the
 * root suite tests it without loading the editor.
 */
import { parseJsonc } from '../../../src/merge/jsonc';

/** The part of the editor's `LanguageConfiguration` a configuration file can fill. */
export interface LanguageConfig {
  comments?: { lineComment?: string; blockComment?: [string, string] };
  brackets?: Array<[string, string]>;
  colorizedBracketPairs?: Array<[string, string]>;
  autoClosingPairs?: Array<{ open: string; close: string; notIn?: string[] }>;
  surroundingPairs?: Array<{ open: string; close: string }>;
  autoCloseBefore?: string;
  wordPattern?: RegExp;
  indentationRules?: {
    increaseIndentPattern: RegExp;
    decreaseIndentPattern: RegExp;
    indentNextLinePattern?: RegExp;
    unIndentedLinePattern?: RegExp;
  };
  onEnterRules?: Array<{
    beforeText: RegExp;
    afterText?: RegExp;
    previousLineText?: RegExp;
    /** `indentAction`: the editor's `IndentAction`, 0 none · 1 indent · 2 indent and outdent · 3 outdent. */
    action: { indentAction: number; appendText?: string; removeText?: number };
  }>;
}

type Config = LanguageConfig;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

function regexp(x: unknown): RegExp | undefined {
  try {
    if (typeof x === 'string') return new RegExp(x);
    if (isRecord(x) && typeof x['pattern'] === 'string') {
      return new RegExp(x['pattern'], typeof x['flags'] === 'string' ? x['flags'] : undefined);
    }
  } catch {
    // A pattern the browser's engine does not take: the rule is left out.
  }
  return undefined;
}

function pair(x: unknown): [string, string] | undefined {
  if (Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'string') return [x[0], x[1]];
  if (isRecord(x) && typeof x['open'] === 'string' && typeof x['close'] === 'string') return [x['open'], x['close']];
  return undefined;
}

function pairs(x: unknown): Array<[string, string]> | undefined {
  if (!Array.isArray(x)) return undefined;
  return x.map(pair).filter((p): p is [string, string] => p !== undefined);
}

/** `IndentAction` of the editor, by the names the file uses. */
const INDENT: Record<string, number> = { none: 0, indent: 1, indentOutdent: 2, outdent: 3 };

/** The file's text as the editor's language configuration; `undefined` when it cannot be read. */
export function languageConfiguration(text: string): Config | undefined {
  let json: unknown;
  try {
    json = parseJsonc(text);
  } catch {
    return undefined;
  }
  if (!isRecord(json)) return undefined;
  const out: Config = {};

  const comments = json['comments'];
  if (isRecord(comments)) {
    const line = comments['lineComment'];
    const block = pair(comments['blockComment']);
    out.comments = {
      // Newer files write the line comment as `{ comment, noIndent }`.
      ...(typeof line === 'string'
        ? { lineComment: line }
        : isRecord(line) && typeof line['comment'] === 'string'
          ? { lineComment: line['comment'] }
          : {}),
      ...(block ? { blockComment: block } : {}),
    };
  }
  const brackets = pairs(json['brackets']);
  if (brackets) out.brackets = brackets;
  const colorized = pairs(json['colorizedBracketPairs']);
  if (colorized) out.colorizedBracketPairs = colorized;

  if (Array.isArray(json['autoClosingPairs'])) {
    out.autoClosingPairs = [];
    for (const x of json['autoClosingPairs']) {
      const p = pair(x);
      if (!p) continue;
      const notIn = isRecord(x) && Array.isArray(x['notIn']) ? x['notIn'].filter((s): s is string => typeof s === 'string') : undefined;
      out.autoClosingPairs.push({ open: p[0], close: p[1], ...(notIn ? { notIn } : {}) });
    }
  }
  const surrounding = pairs(json['surroundingPairs']);
  if (surrounding) out.surroundingPairs = surrounding.map(([open, close]) => ({ open, close }));
  if (typeof json['autoCloseBefore'] === 'string') out.autoCloseBefore = json['autoCloseBefore'];

  const word = regexp(json['wordPattern']);
  if (word) out.wordPattern = word;

  const indentation = json['indentationRules'];
  if (isRecord(indentation)) {
    const increase = regexp(indentation['increaseIndentPattern']);
    const decrease = regexp(indentation['decreaseIndentPattern']);
    if (increase && decrease) {
      const next = regexp(indentation['indentNextLinePattern']);
      const unindented = regexp(indentation['unIndentedLinePattern']);
      out.indentationRules = {
        increaseIndentPattern: increase,
        decreaseIndentPattern: decrease,
        ...(next ? { indentNextLinePattern: next } : {}),
        ...(unindented ? { unIndentedLinePattern: unindented } : {}),
      };
    }
  }

  if (Array.isArray(json['onEnterRules'])) {
    out.onEnterRules = [];
    for (const rule of json['onEnterRules']) {
      if (!isRecord(rule) || !isRecord(rule['action'])) continue;
      const before = regexp(rule['beforeText']);
      const indent = typeof rule['action']['indent'] === 'string' ? INDENT[rule['action']['indent']] : undefined;
      if (!before || indent === undefined) continue;
      const after = regexp(rule['afterText']);
      const previous = regexp(rule['previousLineText']);
      const append = rule['action']['appendText'];
      const remove = rule['action']['removeText'];
      out.onEnterRules.push({
        beforeText: before,
        ...(after ? { afterText: after } : {}),
        ...(previous ? { previousLineText: previous } : {}),
        action: {
          indentAction: indent,
          ...(typeof append === 'string' ? { appendText: append } : {}),
          ...(typeof remove === 'number' ? { removeText: remove } : {}),
        },
      });
    }
  }
  return out;
}
