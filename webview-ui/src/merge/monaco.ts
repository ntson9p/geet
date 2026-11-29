/**
 * POST-P14dm · the code editor of the connected merge editor's panes.
 *
 * The panes are Monaco editors: VS Code's own editor component, running in the
 * page. A page is the only place where something can be drawn *between* two
 * editors (the connections), and Monaco is what makes a pane in a page behave
 * as the editor beside it does: the same cursor, selection, multi-cursor, find
 * widget, word operations, undo.
 *
 * Only the editor and the features a merge needs are imported (0.56 made them
 * separate entry points), not the whole of `monaco-editor` with its languages:
 * colouring comes from VS Code's own grammars and theme (`textmate.ts`).
 *
 * Every Monaco import of the app goes through this module, so the bundle has
 * one copy and the worker is set up before the first editor exists.
 */
import * as monaco from 'monaco-editor/editor';
import 'monaco-editor/features/codicon/register';
import 'monaco-editor/features/bracketMatching/register';
import 'monaco-editor/features/caretOperations/register';
import 'monaco-editor/features/clipboard/register';
import 'monaco-editor/features/comment/register';
import 'monaco-editor/features/contextmenu/register';
import 'monaco-editor/features/cursorUndo/register';
import 'monaco-editor/features/find/register';
import 'monaco-editor/features/hover/register';
import 'monaco-editor/features/indentation/register';
import 'monaco-editor/features/lineSelection/register';
import 'monaco-editor/features/linesOperations/register';
import 'monaco-editor/features/multicursor/register';
import 'monaco-editor/features/smartSelect/register';
import 'monaco-editor/features/snippet/register';
import 'monaco-editor/features/suggest/register';
// The package's `suggest` entry leaves the widget's controller out: without it nothing asks a provider.
import 'monaco-editor/editor/contrib/suggest/browser/suggestController';
import 'monaco-editor/features/wordHighlighter/register';
import 'monaco-editor/features/wordOperations/register';
import 'monaco-editor/features/wordPartOperations/register';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker&inline';

/**
 * The editor's background worker (links, word lists). Inlined into the bundle
 * and started from a blob: a webview's page and its files are different
 * origins, and a worker cannot be started from another origin's URL.
 */
(globalThis as { MonacoEnvironment?: monaco.Environment }).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

export { monaco };
