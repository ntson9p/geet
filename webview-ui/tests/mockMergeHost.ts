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
        case 'mergeEditor/details':
          res(msg.params.side === 'left' ? 'Yours — 1a2b3c4 · Ada · 2026-11-20 · Add illustrated' : 'Theirs — 5d6e7f8 · Lin · 2026-11-21 · Add weight');
          break;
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
