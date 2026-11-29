/**
 * POST-P14dm · the connected merge editor: three panes and what joins them.
 *
 * Left (yours, read-only) · Result (the merge being built, editable) · Right
 * (theirs, read-only), each a Monaco editor, and between each pair a **link**:
 * the column where a change's connection is drawn from its lines in one pane
 * to its lines in the next, with the panes' line numbers and the buttons that
 * take or ignore the change. The page is one document, so a link reads both
 * editors' scroll positions to the pixel in the same frame the editors draw
 * in, which is what three separate VS Code editors can never give (D14).
 *
 * The merge itself is `ChunkModel` (`src/merge/chunks`), IntelliJ's rules.
 * This class is its view: decorations, links, scrolling, undo.
 */
import {
  ChunkModel,
  type Chunk,
  type ChunkState,
  type ConflictResolver,
  type OpenChunk,
  type ResultDocument,
} from '../../../src/merge/chunks/chunkModel';
import { splitLines, type Eol, type LineRange } from '../../../src/merge/chunks/lines';
import { buildChunks, changedOn, type Side, type ThreeSide } from '../../../src/merge/chunks/mergeChunks';
import { syncPoints, transferLine, type SyncPoint } from '../../../src/merge/chunks/syncScroll';
import { innerDifferences, type TextSpan } from '../../../src/merge/chunks/wordDiff';
import { band, bar, drawn, edge, inView, type Stretch } from './connector';
import { monaco } from './monaco';
import { THEME_NAME, workbenchFont } from './theme';

type Editor = monaco.editor.IStandaloneCodeEditor;
type Decoration = monaco.editor.IModelDeltaDecoration;

export interface MergeViewInput {
  path: string;
  languageId: string;
  left: string;
  base: string;
  right: string;
  /** The line end the result is written with. */
  eol: Eol;
  /** IntelliJ's `Automatically apply non-conflicting changes`. */
  autoApply: boolean;
  resolver: ConflictResolver;
  /** `editor.*` settings of the window, passed to the panes as they are. */
  editorOptions?: monaco.editor.IEditorOptions;
  /** Ctrl+Alt+Enter in a pane: the Apply button, from the keyboard. */
  onApplyKey?: () => void;
}

export interface MergeViewState {
  changes: number;
  conflicts: number;
  canApplyLeft: boolean;
  canApplyAll: boolean;
  canApplyRight: boolean;
  canResolve: boolean;
  syncScroll: boolean;
  /** The result is no longer what the editor opened with. */
  modified: boolean;
}

export interface MergeViewHosts {
  /** The frame around the panes: it is told the links' widths, for the titles above them. */
  frame: HTMLElement;
  left: HTMLElement;
  result: HTMLElement;
  right: HTMLElement;
  linkLeft: HTMLElement;
  linkRight: HTMLElement;
}

interface Pane {
  side: ThreeSide;
  editor: Editor;
  decorations: monaco.editor.IEditorDecorationsCollection;
}

/** Width of the curved part of a link, and of one button in a gutter. */
const CURVE_WIDTH = 34;
/** A pane is not dragged narrower than this. */
const MIN_PANE_WIDTH = 80;
const OP_WIDTH = 18;
const NUMBER_PAD = 8;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** The result's text behind `ResultDocument`: a Monaco model, edited so that undo works. */
class ModelDocument implements ResultDocument {
  constructor(
    private readonly model: monaco.editor.ITextModel,
    private readonly selections: () => monaco.Selection[] | null,
  ) {}

  lineCount(): number {
    return this.model.getLineCount();
  }

  lines(start: number, end: number): string[] {
    const out: string[] = [];
    for (let i = start; i < end; i++) out.push(this.model.getLineContent(i + 1));
    return out;
  }

  replaceLines(start: number, end: number, lines: readonly string[]): void {
    const count = this.model.getLineCount();
    const text = lines.join('\n');
    let range: monaco.Range;
    let insert: string;
    if (start === end) {
      if (lines.length === 0) return;
      if (start >= count) {
        const column = this.model.getLineMaxColumn(count);
        range = new monaco.Range(count, column, count, column);
        insert = '\n' + text;
      } else {
        range = new monaco.Range(start + 1, 1, start + 1, 1);
        insert = text + '\n';
      }
    } else if (lines.length === 0) {
      insert = '';
      if (start > 0) {
        // From the end of the line above: its line end goes with the lines.
        range = new monaco.Range(start, this.model.getLineMaxColumn(start), end, this.model.getLineMaxColumn(end));
      } else if (end < count) {
        range = new monaco.Range(1, 1, end + 1, 1);
      } else {
        range = this.model.getFullModelRange();
      }
    } else {
      range = new monaco.Range(start + 1, 1, end, this.model.getLineMaxColumn(end));
      insert = text;
    }
    this.model.pushEditOperations(
      this.selections(),
      [{ range, text: insert, forceMoveMarkers: true }],
      () => null,
    );
  }
}

/** A gutter of a link: one pane's line numbers and its changes' buttons. */
class Gutter {
  readonly el: HTMLDivElement;
  private readonly rows: HTMLDivElement;
  private key = '';
  private baseTop = 0;

  constructor(
    parent: HTMLElement,
    private readonly pane: Pane,
    /** Buttons sit on the pane's side of the numbers. */
    private readonly opsFirst: boolean,
  ) {
    this.el = document.createElement('div');
    this.el.className = `gm-gutter gm-gutter-${pane.side}`;
    this.rows = document.createElement('div');
    this.rows.className = 'gm-gutter-rows';
    this.el.appendChild(this.rows);
    parent.appendChild(this.el);
  }

  /**
   * Draws the numbers of the lines in view and the buttons of `ops`, and
   * moves them with the pane. The rows are rebuilt only when the lines in
   * view or the buttons change: a scroll within them just slides the lot.
   */
  render(ops: () => readonly GutterOp[], opsStamp: string, numbersWidth: number, opsWidth: number): void {
    const editor = this.pane.editor;
    const model = editor.getModel();
    if (!model) return;
    const ranges = editor.getVisibleRanges();
    const count = model.getLineCount();
    const first = Math.max(1, (ranges[0]?.startLineNumber ?? 1) - 2);
    const last = Math.min(count, (ranges[ranges.length - 1]?.endLineNumber ?? 1) + 2);
    const lineHeight = editor.getOption(monaco.editor.EditorOption.lineHeight);
    const key = `${first}:${last}:${count}:${lineHeight}:${numbersWidth}:${opsWidth}:${opsStamp}`;
    const scrollTop = editor.getScrollTop();
    if (key !== this.key) {
      this.key = key;
      this.baseTop = editor.getTopForLineNumber(first);
      const frag = document.createDocumentFragment();
      const numbersLeft = this.opsFirst ? opsWidth : 0;
      for (let line = first; line <= last; line++) {
        const row = document.createElement('div');
        row.className = 'gm-ln';
        row.textContent = String(line);
        row.style.top = `${editor.getTopForLineNumber(line) - this.baseTop}px`;
        row.style.left = `${numbersLeft}px`;
        row.style.width = `${numbersWidth}px`;
        row.style.height = `${lineHeight}px`;
        row.style.lineHeight = `${lineHeight}px`;
        frag.appendChild(row);
      }
      const opsLeft = this.opsFirst ? 0 : numbersWidth;
      for (const op of ops()) {
        const line = Math.min(count, op.line + 1);
        if (line < first || line > last) continue;
        const group = document.createElement('div');
        group.className = 'gm-ops';
        group.style.top = `${editor.getTopForLineNumber(line) - this.baseTop}px`;
        group.style.left = `${opsLeft}px`;
        group.style.width = `${opsWidth}px`;
        group.style.height = `${lineHeight}px`;
        if (this.opsFirst) group.style.justifyContent = 'flex-end';
        for (const button of op.buttons) group.appendChild(button);
        frag.appendChild(group);
      }
      this.rows.replaceChildren(frag);
    }
    this.rows.style.transform = `translateY(${this.baseTop - scrollTop}px)`;
  }

  invalidate(): void {
    this.key = '';
  }
}

interface GutterOp {
  /** 0-based line of the pane the buttons sit on. */
  line: number;
  buttons: HTMLElement[];
}

export class MergeView {
  private readonly panes: Record<ThreeSide, Pane>;
  private readonly model: ChunkModel;
  private readonly resultModel: monaco.editor.ITextModel;
  private readonly sources: Record<ThreeSide, readonly string[]>;
  private readonly snapshots = new Map<number, ChunkState[]>();
  private readonly disposables: monaco.IDisposable[] = [];
  private readonly links: Array<{
    side: Side;
    el: HTMLElement;
    svg: SVGSVGElement;
    shapes: SVGGElement;
    /** The strip over the curves: dragged, it resizes the panes on either side. */
    sash: HTMLDivElement;
    a?: Gutter;
    b: Gutter;
  }> = [];
  /** Our own edit is running: the model moves its chunks itself. */
  private applying = false;
  private syncing = false;
  private syncScroll = true;
  private frame = 0;
  private opsStamp = '';
  private initialVersion = 0;
  private points: { version: number; lines: string; leftResult: SyncPoint[]; resultRight: SyncPoint[] } | undefined;
  private readonly wordCache = new Map<number, { key: string; spans: ReturnType<typeof innerDifferences> }>();
  private disposed = false;

  constructor(
    private readonly hosts: MergeViewHosts,
    private readonly input: MergeViewInput,
    private readonly onState: (state: MergeViewState) => void,
  ) {
    const uri = (authority: string): monaco.Uri =>
      monaco.Uri.from({ scheme: 'geet-merge', authority, path: '/' + input.path.replace(/^\/+/, '') });
    const leftModel = monaco.editor.createModel(input.left, input.languageId, uri('left'));
    const rightModel = monaco.editor.createModel(input.right, input.languageId, uri('right'));
    // The chunks are computed on the lines the panes show, so their numbers agree.
    this.sources = {
      left: leftModel.getLinesContent(),
      base: splitLines(input.base),
      right: rightModel.getLinesContent(),
    };
    this.resultModel = monaco.editor.createModel(this.sources.base.join('\n'), input.languageId, uri('result'));
    this.resultModel.setEOL(
      input.eol === '\r\n' ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF,
    );

    const font = workbenchFont();
    const common: monaco.editor.IStandaloneEditorConstructionOptions = {
      theme: THEME_NAME,
      automaticLayout: true,
      lineNumbers: 'off',
      glyphMargin: false,
      folding: false,
      lineDecorationsWidth: 6,
      lineNumbersMinChars: 0,
      minimap: { enabled: false },
      stickyScroll: { enabled: false },
      scrollBeyondLastLine: false,
      fixedOverflowWidgets: true,
      links: false,
      colorDecorators: false,
      padding: { top: 0, bottom: 0 },
      hideCursorInOverviewRuler: true,
      overviewRulerBorder: false,
      scrollbar: { useShadows: false, verticalScrollbarSize: 12, horizontalScrollbarSize: 12 },
      ...font,
      ...input.editorOptions,
    };
    const side = (host: HTMLElement, model: monaco.editor.ITextModel, mirrored: boolean): Editor =>
      monaco.editor.create(host, {
        ...common,
        model,
        ariaLabel: mirrored ? 'Yours, read-only' : 'Theirs, read-only',
        readOnly: true,
        renderLineHighlight: 'none',
        occurrencesHighlight: 'off',
        overviewRulerLanes: mirrored ? 0 : 2,
        // The left pane's edge towards the result belongs to its link.
        scrollbar: { ...common.scrollbar, vertical: mirrored ? 'hidden' : 'auto' },
      });
    const left = side(hosts.left, leftModel, true);
    const right = side(hosts.right, rightModel, false);
    const result = monaco.editor.create(hosts.result, {
      ...common,
      model: this.resultModel,
      ariaLabel: 'Result',
      overviewRulerLanes: 2,
    });
    const pane = (s: ThreeSide, editor: Editor): Pane => ({
      side: s,
      editor,
      decorations: editor.createDecorationsCollection(),
    });
    this.panes = { left: pane('left', left), base: pane('base', result), right: pane('right', right) };

    const doc = new ModelDocument(this.resultModel, () => result.getSelections());
    this.model = new ChunkModel(
      buildChunks(this.sources.left, this.sources.base, this.sources.right),
      { left: this.sources.left, base: this.sources.base, right: this.sources.right },
      doc,
      input.resolver,
    );

    this.buildLink('left', hosts.linkLeft, this.panes.left, this.panes.base);
    this.buildLink('right', hosts.linkRight, this.panes.base, this.panes.right);

    this.disposables.push(
      leftModel,
      rightModel,
      this.resultModel,
      left,
      right,
      result,
      this.resultModel.onDidChangeContent((e) => this.onResultChanged(e)),
    );
    // On Windows a key VS Code is handed from a webview also reaches its menu
    // bar, so Alt+R in a pane's find widget (regular expression) would open the
    // Run menu as well. An Alt+letter the editor has taken stays in the page.
    const keepAltKeys = (e: KeyboardEvent): void => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.defaultPrevented) e.stopPropagation();
    };
    hosts.frame.addEventListener('keydown', keepAltKeys);
    this.disposables.push({ dispose: () => hosts.frame.removeEventListener('keydown', keepAltKeys) });
    for (const p of Object.values(this.panes)) {
      this.disposables.push(
        p.editor.onDidScrollChange((e) => this.onScroll(p, e)),
        p.editor.onDidLayoutChange(() => this.invalidateLayout()),
        p.editor.onDidContentSizeChange(() => this.invalidateLayout()),
        p.editor.onDidChangeConfiguration(() => this.invalidateLayout()),
      );
      this.addActions(p.editor);
    }

    // The state the text starts in, so undo can come all the way back to it.
    this.snapshots.set(this.resultModel.getAlternativeVersionId(), this.model.snapshot());
    if (input.autoApply) {
      // One undo step, as in IntelliJ: Ctrl+Z shows the changes it applied.
      this.command(() => {
        this.model.applyNonConflicted('base');
      });
    }
    // What the editor opened with: nothing is lost by closing it as it is.
    this.initialVersion = this.resultModel.getAlternativeVersionId();
    this.refresh();
    // Once the panes have their size: show the first thing to do.
    requestAnimationFrame(() => {
      if (this.disposed) return;
      this.go(1, true);
    });
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    for (const d of this.disposables) d.dispose();
  }

  // ---- what the toolbar asks ---------------------------------------------------

  applyNonConflicted(side: ThreeSide): void {
    this.command(() => {
      this.model.applyNonConflicted(side);
    });
    this.revealFirstUnresolved();
  }

  resolveSimple(): void {
    this.command(() => {
      this.model.resolveSimple();
    });
    this.revealFirstUnresolved();
  }

  /** Apply with chunks left over: they count as dealt with, as they stand. */
  markAllResolved(): void {
    this.command(() => this.model.markAllResolved());
  }

  setSyncScroll(on: boolean): void {
    this.syncScroll = on;
    if (on) this.syncFrom(this.focusedPane());
    this.publish();
  }

  resultText(): string {
    return this.resultModel.getValue();
  }

  /** The Result's text model: the one pane language features answer in. */
  get result(): monaco.editor.ITextModel {
    return this.resultModel;
  }

  counts(): { changes: number; conflicts: number } {
    return this.model.counts();
  }

  /** POST-P14dn: the changes not yet dealt with, for the separate editors to go on with. */
  openChunks(): OpenChunk[] {
    return this.model.openChunks();
  }

  focus(): void {
    this.panes.base.editor.focus();
  }

  undo(): void {
    this.panes.base.editor.trigger('geet-merge', 'undo', null);
  }

  redo(): void {
    this.panes.base.editor.trigger('geet-merge', 'redo', null);
  }

  /** The window's theme or font changed. */
  restyle(): void {
    const font = workbenchFont();
    for (const p of Object.values(this.panes)) p.editor.updateOptions(font);
    this.refresh();
  }

  // ---- commands and undo -------------------------------------------------------

  /**
   * Runs one action of the merge as one step of the result's undo history.
   * The chunks' state is remembered against the text's version, so undo and
   * redo bring it back with the text.
   */
  private command(action: () => void): void {
    const model = this.resultModel;
    const before = model.getAlternativeVersionId();
    const stamp = this.model.version;
    // Undo returns to this version: the state to restore there must be known.
    if (!this.snapshots.has(before)) this.snapshots.set(before, this.model.snapshot());
    model.pushStackElement();
    this.applying = true;
    try {
      action();
      if (model.getAlternativeVersionId() === before && this.model.version !== stamp) {
        // Only state changed (an Ignore). An edit that changes nothing gives
        // undo a step to take it back by.
        this.touch();
      }
    } finally {
      this.applying = false;
    }
    model.pushStackElement();
    this.snapshots.set(model.getAlternativeVersionId(), this.model.snapshot());
    this.refresh();
  }

  /** Rewrites one character as itself: a step in the undo history, nothing else. */
  private touch(): void {
    const model = this.resultModel;
    for (let line = 1; line <= model.getLineCount(); line++) {
      if (model.getLineLength(line) === 0) continue;
      const range = new monaco.Range(line, 1, line, 2);
      const selections = this.panes.base.editor.getSelections();
      model.pushEditOperations(selections, [{ range, text: model.getValueInRange(range) }], () => selections);
      return;
    }
  }

  private onResultChanged(e: monaco.editor.IModelContentChangedEvent): void {
    if (this.applying) return;
    const version = this.resultModel.getAlternativeVersionId();
    const known = e.isUndoing || e.isRedoing ? this.snapshots.get(version) : undefined;
    if (known) {
      this.model.restore(known);
    } else {
      // The user's typing. From the last line up, so one edit's lines are
      // still numbered as before when the next is told.
      const changes = [...e.changes].sort(
        (p, q) => q.range.startLineNumber - p.range.startLineNumber || q.range.startColumn - p.range.startColumn,
      );
      for (const change of changes) {
        const start = change.range.startLineNumber - 1;
        const end = change.range.endLineNumber;
        const added = change.text.split(/\r\n|\r|\n/).length - 1;
        this.model.documentChanged(start, end, added - (change.range.endLineNumber - change.range.startLineNumber));
      }
      this.snapshots.set(version, this.model.snapshot());
    }
    this.refresh();
  }

  // ---- keyboard ----------------------------------------------------------------

  private addActions(editor: Editor): void {
    editor.addAction({
      id: 'geet.merge.next',
      label: 'Next Change',
      keybindings: [monaco.KeyCode.F7],
      run: () => this.go(1),
    });
    editor.addAction({
      id: 'geet.merge.previous',
      label: 'Previous Change',
      keybindings: [monaco.KeyMod.Shift | monaco.KeyCode.F7],
      run: () => this.go(-1),
    });
    editor.addAction({
      id: 'geet.merge.acceptAtCaret',
      label: 'Accept Change at Caret',
      keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.Enter],
      run: () => this.acceptAtCaret(),
    });
    editor.addAction({
      id: 'geet.merge.apply',
      label: 'Apply Merge Result',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Alt | monaco.KeyCode.Enter],
      run: () => this.input.onApplyKey?.(),
    });
  }

  /**
   * Alt+Enter in a side pane: that side's change under the caret is taken, as
   * its arrow would take it. The three-editor merge has the same key.
   */
  private acceptAtCaret(): void {
    const pane = this.focusedPane();
    if (pane.side === 'base') return;
    const side = pane.side;
    const line = (pane.editor.getPosition()?.lineNumber ?? 1) - 1;
    const chunk = this.model.chunks.find((c) => {
      if (!changedOn(c, side) || this.model.isResolvedOn(c.index, side)) return false;
      const range = side === 'left' ? c.left : c.right;
      // A place between two lines (this side deleted them) is on either line beside it.
      if (range.start === range.end) return line === range.start || line === range.start - 1;
      return line >= range.start && line < range.end;
    });
    if (!chunk) return;
    this.command(() => {
      this.model.replaceChange(chunk.index, side);
    });
  }

  // ---- navigation --------------------------------------------------------------

  private focusedPane(): Pane {
    for (const p of Object.values(this.panes)) if (p.editor.hasTextFocus()) return p;
    return this.panes.base;
  }

  private rangeIn(c: Chunk, side: ThreeSide): LineRange {
    if (side === 'left') return c.left;
    if (side === 'right') return c.right;
    return { start: c.start, end: c.end };
  }

  /** The next (or previous) chunk still to deal with, from the caret; it wraps. */
  go(direction: 1 | -1, fromTop = false): void {
    const pane = this.focusedPane();
    const open = this.model.chunks.filter((c) => !this.model.isResolved(c.index));
    if (open.length === 0) return;
    const caret = fromTop ? -1 : (pane.editor.getPosition()?.lineNumber ?? 1) - 1;
    let target: Chunk | undefined;
    if (direction === 1) {
      target = open.find((c) => this.rangeIn(c, pane.side).start > caret) ?? open[0];
    } else {
      for (const c of open) if (this.rangeIn(c, pane.side).start < caret) target = c;
      target ??= open[open.length - 1];
    }
    if (target) this.reveal(target, !fromTop);
  }

  private revealFirstUnresolved(): void {
    const first = this.model.chunks.find((c) => !this.model.isResolved(c.index));
    if (first) this.reveal(first, false);
  }

  /** Brings a chunk into view in all three panes, each at its own lines. */
  private reveal(c: Chunk, moveCaret: boolean): void {
    this.syncing = true;
    try {
      for (const p of Object.values(this.panes)) {
        const model = p.editor.getModel();
        if (!model) continue;
        const range = this.rangeIn(c, p.side);
        const line = Math.min(model.getLineCount(), range.start + 1);
        const height = p.editor.getLayoutInfo().height;
        // A third of the way down, where scrolling keeps the panes level.
        p.editor.setScrollTop(Math.max(0, p.editor.getTopForLineNumber(line) - Math.floor(height / 3)));
      }
    } finally {
      this.syncing = false;
    }
    if (moveCaret) {
      const pane = this.focusedPane();
      const model = pane.editor.getModel();
      if (model) {
        const line = Math.min(model.getLineCount(), this.rangeIn(c, pane.side).start + 1);
        pane.editor.setPosition({ lineNumber: line, column: 1 });
      }
    }
    this.schedule();
  }

  // ---- scrolling ---------------------------------------------------------------

  private onScroll(source: Pane, e: monaco.IScrollEvent): void {
    if (!this.syncing && this.syncScroll) {
      this.syncing = true;
      try {
        if (e.scrollTopChanged) this.syncFrom(source);
        if (e.scrollLeftChanged) {
          for (const p of Object.values(this.panes)) {
            if (p !== source) p.editor.setScrollLeft(source.editor.getScrollLeft());
          }
        }
      } finally {
        this.syncing = false;
      }
    }
    this.schedule();
  }

  private syncData(): NonNullable<MergeView['points']> {
    const counts = Object.values(this.panes)
      .map((p) => p.editor.getModel()?.getLineCount() ?? 1)
      .join(':');
    if (!this.points || this.points.version !== this.model.version || this.points.lines !== counts) {
      const l = this.panes.left.editor.getModel()?.getLineCount() ?? 1;
      const m = this.resultModel.getLineCount();
      const r = this.panes.right.editor.getModel()?.getLineCount() ?? 1;
      this.points = {
        version: this.model.version,
        lines: counts,
        leftResult: syncPoints(
          this.model.chunks.map((c) => [c.left, { start: c.start, end: c.end }] as const),
          l,
          m,
        ),
        resultRight: syncPoints(
          this.model.chunks.map((c) => [{ start: c.start, end: c.end }, c.right] as const),
          m,
          r,
        ),
      };
    }
    return this.points;
  }

  /** The line of pane `to` beside `line` of pane `from`. */
  private transfer(from: ThreeSide, to: ThreeSide, line: number): number {
    if (from === to) return line;
    const data = this.syncData();
    if (from === 'left') {
      const inResult = transferLine(data.leftResult, line, true);
      return to === 'base' ? inResult : transferLine(data.resultRight, inResult, true);
    }
    if (from === 'right') {
      const inResult = transferLine(data.resultRight, line, false);
      return to === 'base' ? inResult : transferLine(data.leftResult, inResult, false);
    }
    return to === 'left' ? transferLine(data.leftResult, line, false) : transferLine(data.resultRight, line, true);
  }

  /** The 0-based line of an editor at content height `y`. */
  private lineAt(editor: Editor, y: number): number {
    const count = editor.getModel()?.getLineCount() ?? 1;
    let lo = 1;
    let hi = count;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (editor.getTopForLineNumber(mid) <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo - 1;
  }

  /**
   * Scrolls the other panes to `master`: the line a third of the way down
   * its view is kept level with its twin in each of them.
   */
  private syncFrom(master: Pane): void {
    const wasSyncing = this.syncing;
    this.syncing = true;
    try {
      const anchor = Math.floor(master.editor.getLayoutInfo().height / 3);
      const y = master.editor.getScrollTop() + anchor;
      const line = this.lineAt(master.editor, y);
      const within = y - master.editor.getTopForLineNumber(line + 1);
      for (const p of Object.values(this.panes)) {
        if (p === master) continue;
        const count = p.editor.getModel()?.getLineCount() ?? 1;
        const target = this.transfer(master.side, p.side, line);
        const lineHeight = p.editor.getOption(monaco.editor.EditorOption.lineHeight);
        const top =
          target >= count
            ? p.editor.getBottomForLineNumber(count)
            : p.editor.getTopForLineNumber(target + 1) + Math.min(within, lineHeight);
        p.editor.setScrollTop(Math.max(0, top - anchor));
      }
    } finally {
      this.syncing = wasSyncing;
    }
  }

  // ---- drawing -----------------------------------------------------------------

  private buildLink(side: Side, el: HTMLElement, a: Pane, b: Pane): void {
    el.classList.add('gm-link', `gm-link-${side}`);
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.classList.add('gm-link-svg');
    svg.setAttribute('aria-hidden', 'true');
    const shapes = document.createElementNS(SVG_NS, 'g');
    svg.appendChild(shapes);
    el.appendChild(svg);
    const sash = document.createElement('div');
    sash.className = 'gm-sash';
    sash.title = 'Drag to resize the panes. Double-click for equal widths.';
    el.appendChild(sash);
    this.bindSash(side, sash);
    this.links.push({
      side,
      el,
      svg,
      shapes,
      sash,
      // The result has no gutter on its right: its edge meets the link.
      ...(side === 'left' ? { a: new Gutter(el, a, true) } : {}),
      b: new Gutter(el, b, false),
    });
  }

  /**
   * A link dragged sideways gives one of its panes what it takes from the
   * other, as IntelliJ's splitter does. The panes' widths are shares of the
   * row, so they keep their proportions when the window is resized.
   */
  private bindSash(side: Side, sash: HTMLDivElement): void {
    const frame = this.hosts.frame;
    const panes = [this.hosts.left, this.hosts.result, this.hosts.right];
    const names = ['--gm-pane-left', '--gm-pane-result', '--gm-pane-right'];
    const first = side === 'left' ? 0 : 1;
    let from: { x: number; widths: number[] } | undefined;
    sash.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      from = { x: e.clientX, widths: panes.map((p) => p.getBoundingClientRect().width) };
      sash.setPointerCapture(e.pointerId);
      sash.classList.add('gm-dragging');
    });
    sash.addEventListener('pointermove', (e) => {
      if (!from) return;
      const a = from.widths[first] as number;
      const b = from.widths[first + 1] as number;
      const least = Math.min(MIN_PANE_WIDTH, a, b);
      const delta = Math.max(least - a, Math.min(b - least, e.clientX - from.x));
      const next = [...from.widths];
      next[first] = a + delta;
      next[first + 1] = b - delta;
      next.forEach((width, i) => frame.style.setProperty(names[i] as string, `${Math.round(width)}fr`));
    });
    const end = (e: PointerEvent): void => {
      if (!from) return;
      from = undefined;
      sash.classList.remove('gm-dragging');
      if (sash.hasPointerCapture(e.pointerId)) sash.releasePointerCapture(e.pointerId);
    };
    sash.addEventListener('pointerup', end);
    sash.addEventListener('pointercancel', end);
    sash.addEventListener('dblclick', () => {
      for (const name of names) frame.style.removeProperty(name);
    });
  }

  private invalidateLayout(): void {
    for (const link of this.links) {
      link.a?.invalidate();
      link.b.invalidate();
    }
    this.schedule();
  }

  private schedule(): void {
    if (this.frame !== 0 || this.disposed) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.disposed) this.draw();
    });
  }

  /** Everything that follows the chunks' state: decorations, buttons, counters. */
  private refresh(): void {
    this.decorate();
    this.opsStamp = `${this.model.version}:${this.resultModel.getVersionId()}`;
    for (const link of this.links) {
      link.a?.invalidate();
      link.b.invalidate();
    }
    this.publish();
    this.schedule();
  }

  private publish(): void {
    const { changes, conflicts } = this.model.counts();
    this.onState({
      changes,
      conflicts,
      canApplyLeft: this.model.hasNonConflicted('left'),
      canApplyAll: this.model.hasNonConflicted('base'),
      canApplyRight: this.model.hasNonConflicted('right'),
      canResolve: this.model.hasResolvableConflicts(),
      syncScroll: this.syncScroll,
      modified: this.resultModel.getAlternativeVersionId() !== this.initialVersion,
    });
  }

  private shownIn(c: Chunk, side: ThreeSide): boolean {
    return side === 'base' ? true : changedOn(c, side);
  }

  /** The words of a chunk that differ, by pane. Recomputed only when its texts or state changed. */
  private wordsOf(c: Chunk): ReturnType<typeof innerDifferences> {
    if (c.kind !== 'modified' && c.kind !== 'conflict') return undefined;
    const text = (side: ThreeSide): string | undefined => {
      if (!this.shownIn(c, side) || this.model.isResolvedOn(c.index, side)) return undefined;
      const range = this.rangeIn(c, side);
      if (range.start === range.end) return undefined;
      const lines =
        side === 'base'
          ? this.resultModel.getLinesContent().slice(range.start, range.end)
          : this.sources[side].slice(range.start, range.end);
      return lines.join('\n');
    };
    const l = text('left');
    const m = text('base');
    const r = text('right');
    const key = `${l ?? '\u0000'}\u0001${m ?? '\u0000'}\u0001${r ?? '\u0000'}`;
    const cached = this.wordCache.get(c.index);
    if (cached && cached.key === key) return cached.spans;
    const spans = innerDifferences(l, m, r);
    this.wordCache.set(c.index, { key, spans });
    return spans;
  }

  private decorate(): void {
    const out: Record<ThreeSide, Decoration[]> = { left: [], base: [], right: [] };
    const colors = getComputedStyle(this.hosts.result);
    for (const c of this.model.chunks) {
      const words = this.wordsOf(c);
      for (const side of ['left', 'base', 'right'] as const) {
        if (!this.shownIn(c, side)) continue;
        const pane = this.panes[side];
        const model = pane.editor.getModel();
        if (!model) continue;
        const count = model.getLineCount();
        const range = this.rangeIn(c, side);
        const start = Math.max(0, Math.min(range.start, count));
        const end = Math.max(start, Math.min(range.end, count));
        const resolved = this.model.isResolvedOn(c.index, side);
        const kind = `gm-${c.kind}`;
        const list = out[side];
        const ruler = resolved
          ? undefined
          : {
              color: colors.getPropertyValue(`--gm-${c.kind}-mark`).trim() || '#888888',
              position: monaco.editor.OverviewRulerLane.Full,
            };
        if (start === end) {
          // A place between two lines: a line drawn on the edge they share.
          const atTop = start === 0;
          const line = atTop ? 1 : start;
          const cls = `gm-point ${atTop ? 'gm-point-top' : 'gm-point-bottom'} ${kind}${resolved ? ' gm-resolved' : ''}`;
          list.push({
            range: new monaco.Range(line, 1, line, 1),
            options: { isWholeLine: true, className: cls, marginClassName: cls, zIndex: 2, ...(ruler ? { overviewRuler: ruler } : {}) },
          });
          continue;
        }
        if (resolved) {
          const top = `gm-edge gm-edge-top ${kind}`;
          const bottom = `gm-edge gm-edge-bottom ${kind}`;
          list.push(
            { range: new monaco.Range(start + 1, 1, start + 1, 1), options: { isWholeLine: true, className: top, marginClassName: top, zIndex: 2 } },
            { range: new monaco.Range(end, 1, end, 1), options: { isWholeLine: true, className: bottom, marginClassName: bottom, zIndex: 2 } },
          );
          continue;
        }
        const spans = words ? (side === 'left' ? words.left : side === 'right' ? words.right : words.base) : undefined;
        // With words picked out, the block itself is tinted lighter.
        const cls = `gm-line ${kind}${words ? ' gm-soft' : ''}`;
        list.push({
          range: new monaco.Range(start + 1, 1, end, 1),
          options: { isWholeLine: true, className: cls, marginClassName: cls, zIndex: 0, ...(ruler ? { overviewRuler: ruler } : {}) },
        });
        if (spans) this.wordDecorations(model, start, end, spans, kind, list);
      }
    }
    for (const side of ['left', 'base', 'right'] as const) this.panes[side].decorations.set(out[side]);
  }

  /** Character spans of a block's text, as ranges of the pane. */
  private wordDecorations(
    model: monaco.editor.ITextModel,
    start: number,
    end: number,
    spans: readonly TextSpan[],
    kind: string,
    out: Decoration[],
  ): void {
    if (spans.length === 0) return;
    // Offsets count one character per line end, as the text compared did.
    const starts: number[] = [];
    let offset = 0;
    for (let line = start; line < end; line++) {
      starts.push(offset);
      offset += model.getLineLength(line + 1) + 1;
    }
    const position = (at: number): monaco.Position => {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if ((starts[mid] as number) <= at) lo = mid;
        else hi = mid - 1;
      }
      return new monaco.Position(start + lo + 1, at - (starts[lo] as number) + 1);
    };
    for (const span of spans) {
      const from = position(span.start);
      const to = position(span.end);
      out.push({
        range: new monaco.Range(from.lineNumber, from.column, to.lineNumber, to.column),
        options: { className: `gm-word ${kind}`, zIndex: 1 },
      });
    }
  }

  /** A range of a pane as pixels from the top of the panes' row. */
  private stretch(pane: Pane, range: LineRange): Stretch {
    const editor = pane.editor;
    const count = editor.getModel()?.getLineCount() ?? 1;
    const scrollTop = editor.getScrollTop();
    const start = Math.max(0, Math.min(range.start, count));
    const end = Math.max(start, Math.min(range.end, count));
    if (start === end) {
      const y =
        start >= count
          ? editor.getBottomForLineNumber(count)
          : // The very top would be half off the view: IntelliJ moves it in.
            editor.getTopForLineNumber(start + 1) + (start === 0 ? 1 : 0);
      return { top: y - scrollTop, bottom: y - scrollTop };
    }
    return {
      top: editor.getTopForLineNumber(start + 1) - scrollTop,
      bottom: editor.getBottomForLineNumber(end) - scrollTop,
    };
  }

  private button(
    label: string,
    title: string,
    className: string,
    run: (resolveChange: boolean) => void,
  ): HTMLElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `gm-op ${className}`;
    b.title = title;
    b.setAttribute('aria-label', label);
    b.tabIndex = -1;
    // The caret stays where it is: a press must not take the focus.
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => {
      e.preventDefault();
      run(e.ctrlKey || e.metaKey);
    });
    return b;
  }

  /** The buttons of each chunk, for the pane whose gutter shows them. */
  private opsFor(side: ThreeSide): GutterOp[] {
    const ops: GutterOp[] = [];
    for (const c of this.model.chunks) {
      const n = c.index + 1;
      if (side === 'base') {
        if (c.kind === 'conflict' && this.model.canResolveAutomatically(c.index, 'base')) {
          ops.push({
            line: c.start,
            buttons: [
              this.button(`Resolve conflict ${n}`, 'Resolve', 'codicon codicon-wand', () =>
                this.command(() => {
                  this.model.resolveAutomatically(c.index, 'base');
                }),
              ),
            ],
          });
        }
        continue;
      }
      if (!changedOn(c, side) || this.model.isResolvedOn(c.index, side)) continue;
      const hint = c.kind === 'conflict' ? '\nCtrl+click to resolve the conflict' : '';
      const append = c.kind === 'conflict' && c.onesideApplied;
      const accept = this.button(
        `${append ? 'Append' : 'Accept'} change ${n} from the ${side}`,
        (append ? 'Append' : 'Accept') + hint,
        `gm-op-accept gm-op-${side}${append ? ' gm-op-append' : ''}`,
        (resolveChange) =>
          this.command(() => {
            this.model.replaceChange(c.index, side, resolveChange);
          }),
      );
      accept.textContent = side === 'left' ? '»' : '«';
      const ignore = this.button(
        `Ignore change ${n} from the ${side}`,
        'Ignore' + hint,
        'codicon codicon-close',
        (resolveChange) => this.command(() => this.model.ignoreChange(c.index, side, resolveChange)),
      );
      ops.push({
        line: (side === 'left' ? c.left : c.right).start,
        buttons: side === 'left' ? [ignore, accept] : [accept, ignore],
      });
    }
    return ops;
  }

  private numbersWidth(pane: Pane): number {
    const count = pane.editor.getModel()?.getLineCount() ?? 1;
    const digits = Math.max(2, String(count).length);
    // The option table types this one loosely: it is the editor's measured font.
    const info = pane.editor.getOption(monaco.editor.EditorOption.fontInfo) as monaco.editor.FontInfo;
    return Math.ceil(digits * info.maxDigitWidth) + NUMBER_PAD;
  }

  private draw(): void {
    const height = this.panes.base.editor.getLayoutInfo().height;
    for (const link of this.links) {
      const a = link.side === 'left' ? this.panes.left : this.panes.base;
      const b = link.side === 'left' ? this.panes.base : this.panes.right;
      // Widths: [a's buttons][a's numbers] curve [b's numbers][b's buttons].
      const aNumbers = link.a ? this.numbersWidth(a) : 0;
      const aOps = link.a ? OP_WIDTH * 2 : 0;
      const bNumbers = this.numbersWidth(b);
      const bOps = link.side === 'left' ? OP_WIDTH : OP_WIDTH * 2;
      const aWidth = aNumbers + aOps;
      const bWidth = bNumbers + bOps;
      const width = aWidth + CURVE_WIDTH + bWidth;
      if (link.el.style.width !== `${width}px`) {
        link.el.style.width = `${width}px`;
        this.hosts.frame.style.setProperty(`--gm-link-${link.side}`, `${width}px`);
      }
      link.svg.setAttribute('width', String(width));
      link.svg.setAttribute('height', String(height));
      if (link.a) {
        link.a.el.style.width = `${aWidth}px`;
        link.a.render(() => this.opsFor('left'), this.opsStamp, aNumbers, aOps);
      }
      link.b.el.style.width = `${bWidth}px`;
      link.b.el.style.left = `${aWidth + CURVE_WIDTH}px`;
      link.sash.style.left = `${aWidth}px`;
      link.sash.style.width = `${CURVE_WIDTH}px`;
      link.b.render(() => this.opsFor(b.side), this.opsStamp, bNumbers, bOps);

      const x1 = aWidth;
      const x2 = aWidth + CURVE_WIDTH;
      let paths = '';
      for (const c of this.model.chunks) {
        if (!changedOn(c, link.side)) continue;
        const sa = drawn(this.stretch(a, this.rangeIn(c, a.side)));
        const sb = drawn(this.stretch(b, this.rangeIn(c, b.side)));
        if (!inView(sa, sb, height)) continue;
        if (this.model.isResolvedOn(c.index, link.side)) {
          const d = edge(0, x1, x2, width, sa.top, sb.top) + edge(0, x1, x2, width, sa.bottom, sb.bottom);
          paths += `<path class="gm-outline gm-${c.kind}" d="${d}"/>`;
        } else {
          const d = (x1 > 0 ? bar(0, x1, sa) : '') + band(x1, x2, sa, sb) + bar(x2, width, sb);
          paths += `<path class="gm-fill gm-${c.kind}" d="${d}"/>`;
        }
      }
      link.shapes.innerHTML = paths;
    }
  }
}
