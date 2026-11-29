/**
 * In-page mock host for the connected merge editor (POST-P14dm): answers
 * `mergeEditor/*` as `mergeEditorPanel.ts` would. `window.__mergeInit` (set by
 * the spec before load) overrides any field of the init answer.
 *
 * The default file is a small record class with every kind of chunk in it: a
 * line only the left side deleted, a line only the right side inserted, lines
 * each side modified by itself, a block the right side added, and one place
 * both sides changed differently.
 */
export const MERGE_BASE = [
  'import java.util.List;',
  'import java.util.Set;',
  '',
  'public record Book(String title,',
  '                   List<String> author,',
  '                   String publisher,',
  '                   String isbn,',
  '                   int pages) {',
  '',
  '    public boolean containsAuthor(String name) {',
  '        return author.contains(name);',
  '    }',
  '}',
  '',
].join('\n');

export const MERGE_LEFT = [
  'import java.util.List;',
  '',
  'public record Book(String title,',
  '                   List<String> authors,',
  '                   String publisher,',
  '                   String isbn,',
  '                   int pages,',
  '                   boolean illustrated) {',
  '',
  '    public boolean containsAuthor(String author) {',
  '        return authors.contains(author);',
  '    }',
  '}',
  '',
].join('\n');

export const MERGE_RIGHT = [
  'import java.time.LocalDate;',
  'import java.util.List;',
  'import java.util.Set;',
  '',
  'public record Book(String title,',
  '                   List<String> author,',
  '                   String publisher,',
  '                   LocalDate publicationDate,',
  '                   String isbn,',
  '                   int pages,',
  '                   int weight) {',
  '',
  '    public boolean containsAuthor(String name) {',
  '        return author.contains(name);',
  '    }',
  '',
  '    public boolean isPreOrder() {',
  '        return publicationDate.isAfter(LocalDate.now());',
  '    }',
  '}',
  '',
].join('\n');

export const mockMergeHostScript = `
(() => {
  const defaults = {
    path: 'src/main/java/Book.java',
    languageId: 'java',
    left: { text: ${JSON.stringify(MERGE_LEFT)}, title: 'Yours' },
    base: { text: ${JSON.stringify(MERGE_BASE)} },
    right: { text: ${JSON.stringify(MERGE_RIGHT)}, title: 'Theirs' },
    eol: '\\n',
    autoApply: false,
    wandWhitespace: true,
    editorOptions: {},
  };
  const init = Object.assign({}, defaults, window.__mergeInit || {});
  const post = (msg) => setTimeout(() => window.postMessage(msg, '*'), 3);
  const api = {
    postMessage(msg) {
      (window.__postedMessages = window.__postedMessages || []).push(msg);
      if (!msg || msg.v !== 1 || msg.kind !== 'req') return;
      const res = (result) => post({ v: 1, id: msg.id, kind: 'res', result });
      switch (msg.method) {
        case 'mergeEditor/init':
          res(init);
          break;
        case 'mergeEditor/apply':
          res({ applied: true });
          break;
        case 'mergeEditor/cancel':
          res({ closed: true });
          break;
        case 'mergeEditor/acceptSide':
          res({ accepted: true });
          break;
        case 'mergeEditor/separate':
          // POST-P14dn: a host that cannot open the separate editors; the page stays.
          res({ reopened: false });
          break;
        case 'mergeEditor/details':
          res(msg.params.side === 'left' ? 'Yours — 1a2b3c4 · Ada · 2026-11-20 · Add illustrated' : 'Theirs — 5d6e7f8 · Lin · 2026-11-21 · Add weight');
          break;
        case 'mergeEditor/complete': {
          // The host lacking the Result's text (its document fell out of step): it
          // answers null, keeps nothing, and the page has to send the text again.
          if (msg.params.trigger === '.' && window.__mergeLacksText > 0) {
            window.__mergeLacksText--;
            window.__mirrorText = '';
            res(null);
            break;
          }
          // What a language's provider would offer after "Math." and nothing elsewhere.
          const text = msg.params.text !== undefined ? (window.__mirrorText = msg.params.text) : window.__mirrorText || '';
          const line = text.split(/\\r\\n|\\r|\\n/)[msg.params.line] || '';
          const before = line.slice(0, msg.params.character);
          const items = /Math\\.\\w*$/.test(before)
            ? [
                { label: 'max', kind: 1, insertText: 'max', snippet: false, detail: '(method) Math.max(...values: number[]): number' },
                { label: 'min', kind: 1, insertText: 'min(\${1:a}, \${2:b})', snippet: true },
                { label: 'PI', kind: 20, insertText: 'PI', snippet: false },
              ]
            : [];
          res({ items, incomplete: false });
          break;
        }
        case 'mergeEditor/hover': {
          // What a language's provider would say of "Math", and nothing of any other word.
          const text = msg.params.text !== undefined ? (window.__mirrorText = msg.params.text) : window.__mirrorText || '';
          const line = text.split(/\\r\\n|\\r|\\n/)[msg.params.line] || '';
          const start = line.slice(0, msg.params.character).search(/\\w*$/);
          const word = (line.slice(start).match(/^\\w+/) || [''])[0];
          const fence = String.fromCharCode(96).repeat(3);
          res(word === 'Math' ? [fence + 'typescript\\nvar Math: Math\\n' + fence, 'Basic mathematics.'] : []);
          break;
        }
        default:
          res(null);
      }
    },
    getState() { return undefined; },
    setState() {},
  };
  window.acquireVsCodeApi = () => api;
})();
`;
