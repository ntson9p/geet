import { describe, expect, it } from 'vitest';
import { languageConfiguration } from '../../../webview-ui/src/merge/languageConfig';

/**
 * POST-P14dm. A language's brackets, comments and indentation in the connected
 * merge editor's panes: its `language-configuration.json`, as the editor in
 * the page takes it.
 */
const TEXT = `{
  // comments
  "comments": { "lineComment": "//", "blockComment": ["/*", "*/"] },
  "brackets": [["{", "}"], ["[", "]"], ["(", ")"]],
  "autoClosingPairs": [ { "open": "{", "close": "}" }, ["[", "]"], { "open": "'", "close": "'", "notIn": ["string", "comment"] } ],
  "surroundingPairs": [["{", "}"], { "open": "<", "close": ">" }],
  "autoCloseBefore": ";:.,=}])> \\n\\t",
  "wordPattern": { "pattern": "[A-Za-z_][A-Za-z0-9_]*", "flags": "g" },
  "indentationRules": { "increaseIndentPattern": "^.*\\\\{[^}]*$", "decreaseIndentPattern": { "pattern": "^\\\\s*\\\\}" } },
  "onEnterRules": [
    { "beforeText": "^\\\\s*/\\\\*\\\\*", "afterText": "^\\\\s*\\\\*/$", "action": { "indent": "indentOutdent", "appendText": " * " } },
    { "beforeText": "(", "action": { "indent": "none" } },
    { "beforeText": "x", "action": { "indent": "sideways" } },
  ],
}`;

describe('languageConfiguration', () => {
  const config = languageConfiguration(TEXT);

  it('reads the file past its comments and trailing commas', () => {
    expect(config).toBeDefined();
  });

  it('takes comments, brackets and pairs, whichever way a pair is written', () => {
    expect(config?.comments).toEqual({ lineComment: '//', blockComment: ['/*', '*/'] });
    expect(config?.brackets).toEqual([
      ['{', '}'],
      ['[', ']'],
      ['(', ')'],
    ]);
    expect(config?.autoClosingPairs).toEqual([
      { open: '{', close: '}' },
      { open: '[', close: ']' },
      { open: "'", close: "'", notIn: ['string', 'comment'] },
    ]);
    expect(config?.surroundingPairs).toEqual([
      { open: '{', close: '}' },
      { open: '<', close: '>' },
    ]);
    expect(config?.autoCloseBefore).toBe(';:.,=}])> \n\t');
  });

  it('makes regular expressions of the patterns, written as a string or with flags', () => {
    expect(config?.wordPattern?.source).toBe('[A-Za-z_][A-Za-z0-9_]*');
    expect(config?.wordPattern?.flags).toBe('g');
    expect(config?.indentationRules?.increaseIndentPattern.test('if (x) {')).toBe(true);
    expect(config?.indentationRules?.decreaseIndentPattern.test('  }')).toBe(true);
    expect(config?.indentationRules?.decreaseIndentPattern.test('x }')).toBe(false);
  });

  it('keeps the Enter rules it can read, and drops one with a broken pattern or an unknown indent', () => {
    expect(config?.onEnterRules).toHaveLength(1);
    const rule = config?.onEnterRules?.[0];
    expect(rule?.beforeText.test('  /**')).toBe(true);
    expect(rule?.afterText?.test(' */')).toBe(true);
    expect(rule?.action).toEqual({ indentAction: 2, appendText: ' * ' });
  });

  it('reads the newer way of writing a line comment', () => {
    expect(languageConfiguration('{ "comments": { "lineComment": { "comment": "#", "noIndent": true } } }')).toEqual({
      comments: { lineComment: '#' },
    });
  });

  it('answers nothing for a file it cannot read', () => {
    expect(languageConfiguration('{ nope')).toBeUndefined();
    expect(languageConfiguration('[1]')).toBeUndefined();
  });
});
