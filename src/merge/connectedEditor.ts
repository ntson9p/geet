/**
 * POST-P14dm · the connected merge editor, host side: IntelliJ's merge window
 * in one tab.
 *
 * Three real VS Code editors side by side (`triEditor.ts`, D14) cannot have
 * anything drawn between them: no API reaches the gap between two editor
 * groups, an editor group cannot be narrower than 220px, and an extension
 * hears of an editor's scrolling only by whole lines and after the fact. The
 * connections IntelliJ draws from a change's lines in one pane to its lines in
 * the next need all three panes in one document. So this editor is one
 * webview: its panes are Monaco editors (VS Code's own editor component), and
 * the page draws what joins them (`webview-ui/src/merge`).
 *
 * The host's part is small. It hands the page the three stages' texts, takes
 * the result back on Apply, writes it and stages the file, exactly as the
 * three-editor merge does (`TriMergeEditor.apply`). `Reopen in Separate
 * Editors` (POST-P14dn) takes the merge so far to those three editors.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { RepoHandle } from '../core/core';
import { makeMergeUri, type MergeFsProvider } from '../core/vdocs/mergeFs';
import {
  MERGE_EDITOR_METHODS,
  type MergeEditorApplyDto,
  type MergeEditorCommand,
  type MergeEditorGrammarDto,
  type MergeEditorInitDto,
  type MergeEditorLanguageDto,
  type MergeEditorSeparateDto,
  type MergeEditorStateDto,
  type MergeEditorTokenThemeDto,
} from '../shared/protocol';
import { confirmModal } from '../ui/confirm';
import { buildWebviewHtml, webviewResourceRoots, WebviewRpcHost } from '../ui/webviewHost';
import { mergeStatusText, unprocessedText } from './applyNonConflicting';
import { dominantEol } from './chunks/lines';
import type { ConflictSession } from './conflictSession';
import { isHandover, mergeForSeparateEditors } from './handover';
import {
  completionListDto,
  hoverTexts,
  MirrorTrack,
  type CompletionItemLike,
  type CompletionListDto,
  type DocumentPositionDto,
  type HoverLike,
} from './languageBridge';
import {
  customizationRules,
  findTheme,
  indexContributions,
  injectionsOf,
  readTokenTheme,
  type ContributionIndex,
  type ThemeKind,
} from './languageIndex';
import type { MergeComputation } from './mergeCompute';
import { describeSide } from './sideDetails';

const VIEW_TYPE = 'geet.mergeEditor';

/**
 * The `editor.*` settings the panes take from the window as they are: the
 * page's editor is VS Code's, and reads the same names.
 */
const EDITOR_SETTINGS = [
  'fontLigatures',
  'fontVariations',
  'letterSpacing',
  'lineHeight',
  'tabSize',
  'insertSpaces',
  'detectIndentation',
  'wordWrap',
  'wordWrapColumn',
  'wrappingIndent',
  'renderWhitespace',
  'renderControlCharacters',
  'cursorStyle',
  'cursorBlinking',
  'cursorWidth',
  'cursorSmoothCaretAnimation',
  'smoothScrolling',
  'mouseWheelScrollSensitivity',
  'fastScrollSensitivity',
  'autoClosingBrackets',
  'autoClosingQuotes',
  'autoIndent',
  'autoSurround',
  'matchBrackets',
  'roundedSelection',
  'selectionHighlight',
  'multiCursorModifier',
  'columnSelection',
  'guides',
  'bracketPairColorization',
  'unicodeHighlight',
] as const;

const readText = (file: string): string | undefined => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
};

/** The theme `workbench.colorTheme` names now: the one for the window's light or dark, when VS Code follows the system. */
function activeThemeName(): string {
  const workbench = vscode.workspace.getConfiguration('workbench');
  const window = vscode.workspace.getConfiguration('window');
  const kind = vscode.window.activeColorTheme.kind;
  const highContrast = kind === vscode.ColorThemeKind.HighContrast || kind === vscode.ColorThemeKind.HighContrastLight;
  if (highContrast && window.get<boolean>('autoDetectHighContrast', true)) {
    const name = workbench.get<string>(
      kind === vscode.ColorThemeKind.HighContrast ? 'preferredHighContrastColorTheme' : 'preferredHighContrastLightColorTheme',
    );
    if (name) return name;
  }
  if (window.get<boolean>('autoDetectColorScheme', false)) {
    const name = workbench.get<string>(
      kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight
        ? 'preferredLightColorTheme'
        : 'preferredDarkColorTheme',
    );
    if (name) return name;
  }
  return workbench.get<string>('colorTheme') ?? '';
}

/** The colours of code in the theme in use, from the theme's own file. */
export function tokenThemeNow(index: ContributionIndex): MergeEditorTokenThemeDto | null {
  const name = activeThemeName();
  const kinds: Record<vscode.ColorThemeKind, ThemeKind> = {
    [vscode.ColorThemeKind.Light]: 'light',
    [vscode.ColorThemeKind.Dark]: 'dark',
    [vscode.ColorThemeKind.HighContrast]: 'highContrast',
    [vscode.ColorThemeKind.HighContrastLight]: 'highContrastLight',
  };
  const entry = findTheme(index, name, kinds[vscode.window.activeColorTheme.kind]);
  if (!entry) return null;
  const theme = readTokenTheme(entry.file, readText);
  const own = customizationRules(vscode.workspace.getConfiguration('editor').get('tokenColorCustomizations'), name);
  return {
    name,
    rules: [...theme.rules, ...own],
    ...(theme.plist !== undefined ? { plist: theme.plist } : {}),
  };
}

function languageSupport(index: ContributionIndex, languageId: string): MergeEditorLanguageDto | undefined {
  const scopeName = index.languageScopes.get(languageId);
  const grammar = scopeName !== undefined ? index.grammars.get(scopeName) : undefined;
  if (!grammar) return undefined;
  const configurationFile = index.configurations.get(languageId);
  const configuration = configurationFile !== undefined ? readText(configurationFile) : undefined;
  return {
    scopeName: grammar.scopeName,
    embeddedLanguages: grammar.embeddedLanguages,
    tokenTypes: grammar.tokenTypes,
    balancedBracketScopes: grammar.balancedBracketScopes,
    unbalancedBracketScopes: grammar.unbalancedBracketScopes,
    injections: injectionsOf(index),
    ...(configuration !== undefined ? { configuration } : {}),
  };
}

export interface ConnectedEditorDeps {
  extensionUri: vscode.Uri;
  mergeFs: MergeFsProvider;
  trace: (line: string) => void;
  /**
   * POST-P14dn: opens the separate editors on a merge handed over from these
   * panes, and answers their Result's address. Throws when they cannot open.
   */
  openSeparate?: (
    repo: RepoHandle,
    rel: string,
    session: ConflictSession,
    merge: MergeComputation,
    options: { modified: boolean },
  ) => Promise<vscode.Uri>;
}

export class ConnectedMergeEditor {
  state: MergeEditorStateDto = { changes: 0, conflicts: 0, modified: false };
  private readonly panel: vscode.WebviewPanel;
  private readonly rpc: WebviewRpcHost;
  private closed = false;
  /** Closed by Apply, Cancel or Accept: nothing was lost, so nothing is said. */
  private settled = false;
  private readonly subscriptions: vscode.Disposable[] = [];
  /**
   * The document VS Code's language features are asked about: the Result's
   * text under the file's own name, in no tab and never dirty (`languageBridge.ts`).
   * It has the address the three editors' Result has: a file is only ever
   * open in one of the two merge editors (`register.ts`), and a plain path is
   * what a language server reads the file's name and kind from.
   */
  private readonly mirrorUri: vscode.Uri;
  private readonly mirror = new MirrorTrack();
  /**
   * The merge is going to the separate editors: the mirror is no longer fed,
   * and closing does not drop it (their Result has its address) or say that
   * work was lost.
   */
  private handingOver = false;
  private readonly _onDidClose = new vscode.EventEmitter<void>();
  readonly onDidClose = this._onDidClose.event;
  private readonly _onDidChangeState = new vscode.EventEmitter<void>();
  readonly onDidChangeState = this._onDidChangeState.event;

  private constructor(
    readonly repo: RepoHandle,
    readonly rel: string,
    readonly session: ConflictSession,
    private readonly deps: ConnectedEditorDeps,
    private readonly init: MergeEditorInitDto,
    index: ContributionIndex,
  ) {
    const title = vscode.l10n.t('Merge: {0}', path.posix.basename(rel));
    this.panel = vscode.window.createWebviewPanel(VIEW_TYPE, title, vscode.ViewColumn.Active, {
      enableScripts: true,
      // The result being built lives in the page: a hidden tab must keep it.
      retainContextWhenHidden: true,
      localResourceRoots: webviewResourceRoots(deps.extensionUri),
    });
    this.panel.webview.html = buildWebviewHtml({
      app: 'merge',
      webview: this.panel.webview,
      extensionUri: deps.extensionUri,
      title,
      allow: { worker: true, wasm: true },
    });
    this.rpc = new WebviewRpcHost(this.panel.webview, (l) => deps.trace(`[webview] ${l}`));
    this.rpc.on(MERGE_EDITOR_METHODS.init, () => init);
    this.rpc.onEvent(MERGE_EDITOR_METHODS.state, (params) => {
      const next = params as MergeEditorStateDto;
      this.state = { changes: next.changes, conflicts: next.conflicts, modified: next.modified };
      this._onDidChangeState.fire();
    });
    this.rpc.on(MERGE_EDITOR_METHODS.apply, (params) => this.onApply(params as MergeEditorApplyDto));
    this.rpc.on(MERGE_EDITOR_METHODS.cancel, (params) =>
      this.onCancel((params as { modified?: boolean } | undefined)?.modified === true),
    );
    this.rpc.on(MERGE_EDITOR_METHODS.acceptSide, (params) => {
      const p = params as { side?: 'left' | 'right'; modified?: boolean };
      this.state.modified = p.modified === true;
      return this.acceptSide(p.side === 'right' ? 'right' : 'left');
    });
    this.rpc.on(MERGE_EDITOR_METHODS.details, (params) =>
      describeSide(repo, session, (params as { side?: string } | undefined)?.side === 'right' ? 'right' : 'left'),
    );
    // Colouring: the grammar files the page asks for by scope, and the theme's rules.
    this.rpc.on(MERGE_EDITOR_METHODS.grammar, (params): MergeEditorGrammarDto | null => {
      const scopeName = (params as { scopeName?: string } | undefined)?.scopeName;
      const entry = scopeName !== undefined ? index.grammars.get(scopeName) : undefined;
      const content = entry ? readText(entry.file) : undefined;
      return entry && content !== undefined ? { content, path: entry.file } : null;
    });
    this.rpc.on(MERGE_EDITOR_METHODS.tokenTheme, () => tokenThemeNow(index));
    // Language features: VS Code's own answers for the Result's text.
    this.mirrorUri = makeMergeUri(repo.root, rel);
    this.rpc.on(MERGE_EDITOR_METHODS.complete, (params) =>
      this.complete(params as DocumentPositionDto & { trigger?: string }),
    );
    this.rpc.on(MERGE_EDITOR_METHODS.hover, (params) => this.hover(params as DocumentPositionDto));
    this.rpc.on(MERGE_EDITOR_METHODS.separate, (params) => this.reopenInSeparateEditors(params));
    const retheme = (): void => this.rpc.notify(MERGE_EDITOR_METHODS.tokenTheme, tokenThemeNow(index));
    this.subscriptions.push(
      vscode.window.onDidChangeActiveColorTheme(retheme),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('workbench.colorTheme') || e.affectsConfiguration('editor.tokenColorCustomizations')) {
          retheme();
        }
      }),
    );
    this.panel.onDidChangeViewState((e) => {
      if (e.webviewPanel.visible) this.rpc.rehydrate();
      this._onDidChangeState.fire();
    });
    this.panel.onDidDispose(() => this.onDisposed());
  }

  static async open(
    repo: RepoHandle,
    rel: string,
    session: ConflictSession,
    merge: MergeComputation,
    deps: ConnectedEditorDeps,
  ): Promise<ConnectedMergeEditor> {
    const settings = vscode.workspace.getConfiguration('geet.merge');
    // The language is whatever VS Code makes of the file's name: asked of a
    // document with that name, which is closed again at once.
    const probe = makeMergeUri(repo.root, rel).with({ fragment: 'language' });
    deps.mergeFs.seed(probe, '');
    let languageId = 'plaintext';
    try {
      languageId = (await vscode.workspace.openTextDocument(probe)).languageId;
    } catch {
      // No language: the panes show plain text.
    } finally {
      deps.mergeFs.drop(probe);
    }
    const file = vscode.Uri.file(path.join(repo.root, rel));
    const editor = vscode.workspace.getConfiguration('editor', { uri: file, languageId });
    const editorOptions: Record<string, unknown> = {};
    for (const key of EDITOR_SETTINGS) {
      const value = editor.get<unknown>(key);
      if (value !== undefined && value !== null) editorOptions[key] = value;
    }
    const index = indexContributions(vscode.extensions.all);
    const language = languageSupport(index, languageId);
    const init: MergeEditorInitDto = {
      path: rel,
      languageId,
      ...(language ? { language } : {}),
      left: { text: merge.stages.ours, title: vscode.l10n.t('Yours') },
      base: { text: merge.stages.base },
      right: { text: merge.stages.theirs, title: vscode.l10n.t('Theirs') },
      // The file stays written as the user's side writes it.
      eol: dominantEol(merge.stages.ours, dominantEol(merge.stages.base)),
      autoApply: settings.get<boolean>('autoApplyNonConflicting', false),
      wandWhitespace: settings.get<boolean>('autoResolveWhitespace', true),
      editorOptions,
    };
    return new ConnectedMergeEditor(repo, rel, session, deps, init, index);
  }

  get active(): boolean {
    return !this.closed && this.panel.active;
  }

  /** The toolbar's counter, in the words the three-editor merge uses. */
  statusText(): string {
    return mergeStatusText({ changes: this.state.changes, conflicts: this.state.conflicts, left: 0, right: 0 });
  }

  reveal(): void {
    if (!this.closed) this.panel.reveal();
  }

  /** A palette command or key for this editor: the page does what its own button does. */
  command(command: MergeEditorCommand): void {
    if (!this.closed) this.rpc.notify(MERGE_EDITOR_METHODS.evtCommand, { command });
  }

  close(): void {
    if (this.closed) return;
    this.settled = true;
    this.panel.dispose();
  }

  // ---- language features ---------------------------------------------------------

  /**
   * The mirror document, holding the text the page has now.
   * `'ask'`: the text has to come (again); `'none'`: there is nothing to answer
   * with (a later question overtook this one, or the mirror is given up).
   */
  private async mirrored(at: DocumentPositionDto): Promise<vscode.TextDocument | 'ask' | 'none'> {
    if (this.closed || this.handingOver) return 'none';
    const step = this.mirror.step(at);
    if (step.do === 'ask') return 'ask';
    if (step.do === 'off') return 'none';
    // Through the file system provider, not an edit: the document follows
    // without becoming dirty, so no tab opens for it and nothing asks to save.
    if (step.do === 'seed') this.deps.mergeFs.seed(this.mirrorUri, step.text);
    let document: vscode.TextDocument;
    try {
      document = await vscode.workspace.openTextDocument(this.mirrorUri);
    } catch {
      // A text VS Code will not open as one (it takes it for a binary file, say).
      this.mirror.settled(step.text, false);
      return this.closed ? 'none' : 'ask';
    }
    // It follows a moment later (measured: under 10 ms). Asked too soon, the
    // answer would be for the text before.
    const inStep = (): boolean => document.getText() === step.text;
    for (let i = 0; i < 60 && !inStep() && this.mirror.holds(step.text) && !this.closed; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const overtaken = !this.mirror.holds(step.text);
    this.mirror.settled(step.text, inStep());
    if (this.closed || overtaken) return 'none';
    return inStep() ? document : 'ask';
  }

  /** `null`: the host lacks the Result's text; the page sends it with its next question. */
  private async complete(at: DocumentPositionDto & { trigger?: string }): Promise<CompletionListDto | null> {
    const document = await this.mirrored(at);
    if (document === 'ask') return null;
    if (document === 'none') return completionListDto(undefined);
    const list = await vscode.commands.executeCommand<
      { items: readonly CompletionItemLike[]; isIncomplete?: boolean } | undefined
    >(
      'vscode.executeCompletionItemProvider',
      document.uri,
      new vscode.Position(at.line, at.character),
      at.trigger,
    );
    return completionListDto(list);
  }

  private async hover(at: DocumentPositionDto): Promise<string[] | null> {
    const document = await this.mirrored(at);
    if (document === 'ask') return null;
    if (document === 'none') return [];
    const hovers = await vscode.commands.executeCommand<readonly HoverLike[] | undefined>(
      'vscode.executeHoverProvider',
      document.uri,
      new vscode.Position(at.line, at.character),
    );
    return hoverTexts(hovers);
  }

  // ---- the page's requests -------------------------------------------------------

  private async onApply(params: MergeEditorApplyDto): Promise<{ applied: boolean }> {
    if (params.changes > 0 || params.conflicts > 0) {
      // IntelliJ's question. Lines typed over a conflict leave it "unprocessed"
      // though it is settled, so this asks; it does not refuse.
      const ok = await confirmModal(
        vscode.l10n.t('{0} left unprocessed in {1}.', unprocessedText(params.changes, params.conflicts), this.rel),
        vscode.l10n.t('The file is saved as the Result pane shows it, and marked resolved.'),
        vscode.l10n.t('Apply Anyway'),
      );
      if (!ok) return { applied: false };
    }
    const abs = path.join(this.repo.root, this.rel);
    await vscode.workspace.fs.writeFile(vscode.Uri.file(abs), new TextEncoder().encode(params.text));
    await this.session.markResolved(this.rel);
    this.close();
    return { applied: true };
  }

  private async onCancel(modified: boolean): Promise<{ closed: boolean }> {
    if (modified) {
      const ok = await confirmModal(
        vscode.l10n.t('Close the merge of {0} without applying it?', this.rel),
        vscode.l10n.t('What was resolved in it is discarded, and the file stays conflicted.'),
        vscode.l10n.t('Close'),
      );
      if (!ok) return { closed: false };
    }
    this.close();
    return { closed: true };
  }

  /**
   * POST-P14dn · `Reopen in Separate Editors`: the merge so far, from the page,
   * goes on in the three editors (`handover.ts`). They open first, so that a
   * merge they cannot take stays here; then this tab closes, with nothing to
   * say about discarded work, since none was.
   */
  async reopenInSeparateEditors(params: unknown): Promise<{ reopened: boolean }> {
    if (this.closed || this.handingOver) return { reopened: false };
    const openSeparate = this.deps.openSeparate;
    if (!openSeparate) return { reopened: false };
    if (!isHandover(params)) {
      this.deps.trace('reopen in separate editors: the page sent no merge to hand over');
      return { reopened: false };
    }
    const dto = params as MergeEditorSeparateDto;
    this.handingOver = true;
    try {
      const merge = mergeForSeparateEditors(dto, this.init.eol, {
        base: this.init.base.text,
        ours: this.init.left.text,
        theirs: this.init.right.text,
      });
      const resultUri = await openSeparate(this.repo, this.rel, this.session, merge, {
        modified: dto.modified === true,
      });
      // Their Result is the mirror's document now, unless it is the file itself (markers mode).
      if (this.mirror.seeded && resultUri.toString() !== this.mirrorUri.toString()) {
        this.deps.mergeFs.drop(this.mirrorUri);
      }
    } catch (err) {
      this.handingOver = false;
      const why = err instanceof Error ? err.message : String(err);
      this.deps.trace(`reopen in separate editors failed: ${why}`);
      void vscode.window.showErrorMessage(
        vscode.l10n.t('{0} could not be reopened in the separate editors: {1}', this.rel, why),
      );
      return { reopened: false };
    }
    this.close();
    return { reopened: true };
  }

  /** The whole file from one side (`Accept Yours` / `Accept Theirs`), asking first when work would be lost. */
  async acceptSide(side: 'left' | 'right'): Promise<{ accepted: boolean }> {
    if (this.state.modified) {
      const ok = await confirmModal(
        side === 'left'
          ? vscode.l10n.t('Resolve {0} with YOUR version?', this.rel)
          : vscode.l10n.t('Resolve {0} with THEIR version?', this.rel),
        vscode.l10n.t('What was resolved in the merge editor is discarded.'),
        side === 'left' ? vscode.l10n.t('Accept Yours') : vscode.l10n.t('Accept Theirs'),
      );
      if (!ok) return { accepted: false };
    }
    await this.session.acceptSide([this.rel], side === 'left' ? 'ours' : 'theirs');
    this.close();
    return { accepted: true };
  }

  private onDisposed(): void {
    if (this.closed) return;
    this.closed = true;
    const lost = !this.settled && !this.handingOver && this.state.modified;
    if (this.mirror.seeded && !this.handingOver) this.deps.mergeFs.drop(this.mirrorUri);
    for (const s of this.subscriptions) s.dispose();
    this.rpc.dispose();
    this._onDidClose.fire();
    this._onDidClose.dispose();
    this._onDidChangeState.dispose();
    if (!lost || process.env['GEET_TEST'] === '1') return;
    // The tab was closed with work in it. A webview tab cannot ask before it
    // closes, so this says what happened, once, with a way back in.
    const reopen = vscode.l10n.t('Reopen');
    void vscode.window
      .showWarningMessage(
        vscode.l10n.t(
          '{0} is still conflicted: the merge editor was closed before Apply, and the conflicts resolved in it were discarded.',
          this.rel,
        ),
        reopen,
      )
      .then((choice) => {
        if (choice !== reopen) return;
        const file = this.session.files().find((f) => f.path === this.rel);
        if (file) {
          void vscode.commands.executeCommand('geet.merge.open', {
            session: this.session,
            path: file.path,
            kind: file.kind,
          });
        }
      });
  }
}

/** One connected merge editor per file, and which of them the commands mean. */
export class ConnectedMergeEditors implements vscode.Disposable {
  private readonly open = new Map<string, ConnectedMergeEditor>();
  private readonly opening = new Map<string, Promise<ConnectedMergeEditor>>();
  private readonly _onDidChangeState = new vscode.EventEmitter<void>();
  readonly onDidChangeState = this._onDidChangeState.event;

  constructor(private readonly deps: ConnectedEditorDeps) {}

  private key(repoRoot: string, rel: string): string {
    return `${repoRoot.toLowerCase()}::${rel}`;
  }

  get(repoRoot: string, rel: string): ConnectedMergeEditor | undefined {
    return this.open.get(this.key(repoRoot, rel));
  }

  get count(): number {
    return this.open.size;
  }

  /** The editor whose tab is the active one. */
  active(): ConnectedMergeEditor | undefined {
    for (const e of this.open.values()) if (e.active) return e;
    return undefined;
  }

  async openEditor(
    repo: RepoHandle,
    rel: string,
    session: ConflictSession,
    merge: MergeComputation,
  ): Promise<ConnectedMergeEditor> {
    const key = this.key(repo.root, rel);
    const existing = this.open.get(key);
    if (existing) {
      existing.reveal();
      return existing;
    }
    // A double-click opens twice before the first has finished: one editor per file.
    const pending = this.opening.get(key);
    if (pending) return pending;
    const opened = ConnectedMergeEditor.open(repo, rel, session, merge, this.deps);
    this.opening.set(key, opened);
    let editor: ConnectedMergeEditor;
    try {
      editor = await opened;
    } finally {
      this.opening.delete(key);
    }
    this.open.set(key, editor);
    editor.onDidClose(() => {
      this.open.delete(key);
      this.refresh();
    });
    editor.onDidChangeState(() => this.refresh());
    this.refresh();
    return editor;
  }

  private refresh(): void {
    void vscode.commands.executeCommand('setContext', 'geet.merge.connectedEditorActive', this.active() !== undefined);
    this._onDidChangeState.fire();
  }

  dispose(): void {
    for (const e of [...this.open.values()]) e.close();
    this.open.clear();
    this._onDidChangeState.dispose();
  }
}
