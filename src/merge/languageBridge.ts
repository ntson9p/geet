/**
 * POST-P14dm · VS Code's language features, carried to the Result of the
 * connected merge editor.
 *
 * The Result is an editor in a page, and language extensions serve VS Code's
 * documents, not pages (D52). But VS Code will answer for a document no
 * editor shows: `vscode.executeCompletionItemProvider` and its siblings run
 * every extension's providers on any open document. So the host keeps a
 * document in step with the Result (`geet-merge:`, never dirty, in no tab),
 * asks VS Code about it, and hands the answers to the page, whose editor
 * shows them in its own suggest widget and hovers.
 *
 * What comes across is what the providers give for that document: TypeScript
 * answers for it with what the file itself and the language know (`Math.`,
 * the file's own names and imports), not with the rest of the project, which
 * it only reads for a file on disk.
 *
 * This module is the answers' way across: VS Code's shapes in, plain data
 * out. It names no `vscode` type, so it is tested without VS Code.
 */

/** `[startLine, startCharacter, endLine, endCharacter]`, 0-based. */
export type RangeDto = [number, number, number, number];

export interface CompletionItemDto {
  label: string;
  /** Text shown after the label (a signature), and at the row's end (a module). */
  labelDetail?: string;
  labelDescription?: string;
  /** `vscode.CompletionItemKind`; `COMPLETION_KINDS` names it. */
  kind: number;
  detail?: string;
  /** Markdown. */
  documentation?: string;
  sortText?: string;
  filterText?: string;
  preselect?: boolean;
  insertText: string;
  /** `insertText` is a snippet: `$1`, `${2:name}`. */
  snippet: boolean;
  /** The text the item replaces; absent, the word at the caret. */
  replace?: RangeDto;
  /** With `replace`: the shorter range used when inserting rather than replacing. */
  insert?: RangeDto;
  commitCharacters?: string[];
  /** Edits elsewhere that come with the item (an import line). */
  additionalEdits?: Array<{ range: RangeDto; text: string }>;
}

export interface CompletionListDto {
  items: CompletionItemDto[];
  /** More would come with more typed: the page asks again as the word grows. */
  incomplete: boolean;
}

/** A place in the Result, and its text when the host's copy is older. */
export interface DocumentPositionDto {
  /** The Result's version in the page; the text is sent again when it moved. */
  version: number;
  text?: string;
  line: number;
  character: number;
}

/** `vscode.CompletionItemKind`'s names, by value. The page maps them to its editor's own kinds. */
export const COMPLETION_KINDS = [
  'Text',
  'Method',
  'Function',
  'Constructor',
  'Field',
  'Variable',
  'Class',
  'Interface',
  'Module',
  'Property',
  'Unit',
  'Value',
  'Enum',
  'Keyword',
  'Snippet',
  'Color',
  'File',
  'Reference',
  'Folder',
  'EnumMember',
  'Constant',
  'Struct',
  'Event',
  'Operator',
  'TypeParameter',
  'User',
  'Issue',
] as const;

/** A list longer than this is cut: the widget shows a dozen rows, and the rest is typed towards. */
export const COMPLETION_LIMIT = 1500;

// ---- VS Code's shapes, as far as this module reads them -------------------------

interface PositionLike {
  line: number;
  character: number;
}
interface RangeLike {
  start: PositionLike;
  end: PositionLike;
}
interface MarkdownLike {
  value: string;
  language?: string;
}
export interface CompletionItemLike {
  label: string | { label: string; detail?: string; description?: string };
  kind?: number;
  detail?: string;
  documentation?: string | MarkdownLike;
  sortText?: string;
  filterText?: string;
  preselect?: boolean;
  insertText?: string | { value: string };
  range?: RangeLike | { inserting: RangeLike; replacing: RangeLike };
  textEdit?: { range: RangeLike; newText: string };
  commitCharacters?: string[];
  additionalTextEdits?: Array<{ range: RangeLike; newText: string }>;
}
export interface HoverLike {
  contents: string | MarkdownLike | ReadonlyArray<string | MarkdownLike>;
}

const rangeDto = (r: RangeLike): RangeDto => [r.start.line, r.start.character, r.end.line, r.end.character];

export function completionItemDto(item: CompletionItemLike): CompletionItemDto {
  const label = typeof item.label === 'string' ? { label: item.label } : item.label;
  // An older provider says what to insert, and where, with a text edit.
  const text = item.insertText ?? item.textEdit?.newText ?? label.label;
  const snippet = typeof text !== 'string';
  const range = item.range ?? item.textEdit?.range;
  const out: CompletionItemDto = {
    label: label.label,
    kind: typeof item.kind === 'number' ? item.kind : 0,
    insertText: typeof text === 'string' ? text : text.value,
    snippet,
  };
  if (label.detail) out.labelDetail = label.detail;
  if (label.description) out.labelDescription = label.description;
  if (item.detail) out.detail = item.detail;
  if (item.documentation !== undefined) {
    const doc = typeof item.documentation === 'string' ? item.documentation : item.documentation.value;
    if (doc) out.documentation = doc;
  }
  if (item.sortText !== undefined) out.sortText = item.sortText;
  if (item.filterText !== undefined) out.filterText = item.filterText;
  if (item.preselect === true) out.preselect = true;
  if (range) {
    if ('replacing' in range) {
      out.replace = rangeDto(range.replacing);
      out.insert = rangeDto(range.inserting);
    } else {
      out.replace = rangeDto(range);
    }
  }
  if (item.commitCharacters && item.commitCharacters.length > 0) out.commitCharacters = [...item.commitCharacters];
  if (item.additionalTextEdits && item.additionalTextEdits.length > 0) {
    out.additionalEdits = item.additionalTextEdits.map((e) => ({ range: rangeDto(e.range), text: e.newText }));
  }
  return out;
}

export function completionListDto(
  list: { items: readonly CompletionItemLike[]; isIncomplete?: boolean } | undefined,
  limit = COMPLETION_LIMIT,
): CompletionListDto {
  const items = list?.items ?? [];
  return {
    items: items.slice(0, limit).map(completionItemDto),
    // A cut list is not all there is: typing must ask again.
    incomplete: list?.isIncomplete === true || items.length > limit,
  };
}

/** Every hover's text as Markdown, a code sample fenced with its language. */
export function hoverTexts(hovers: readonly HoverLike[] | undefined): string[] {
  const out: string[] = [];
  for (const hover of hovers ?? []) {
    const contents = Array.isArray(hover.contents)
      ? (hover.contents as ReadonlyArray<string | MarkdownLike>)
      : [hover.contents as string | MarkdownLike];
    for (const c of contents) {
      const value =
        typeof c === 'string' ? c : c.language !== undefined ? '```' + c.language + '\n' + c.value + '\n```' : c.value;
      if (value.trim().length > 0) out.push(value);
    }
  }
  return out;
}

// ---- the mirror document's bookkeeping -------------------------------------------

/** After this many questions in a row that the mirror document never followed, it is left alone. */
export const MIRROR_MISS_LIMIT = 3;

export type MirrorStep =
  /** Write `text` to the mirror document, then wait until the document holds it. */
  | { do: 'seed'; text: string }
  /** The mirror document was given this text before: wait until it holds it. */
  | { do: 'wait'; text: string }
  /** The text of this version never came: answer `null`, and the page sends it. */
  | { do: 'ask' }
  /** Given up (`MIRROR_MISS_LIMIT`): answer nothing. */
  | { do: 'off' };

/**
 * Which text of the Result the host's mirror document was last given.
 *
 * The page sends the Result's text only when it changed since its last
 * question, so the host has to know what it holds, ask for what it lacks, and
 * tell a question that a later one has overtaken (typing) from a document
 * that will not follow (a window that reads the bytes in another encoding).
 */
export class MirrorTrack {
  private held: { version: number; text: string } | undefined;
  private misses = 0;
  /** The mirror document was written at least once, and so has to be dropped at the end. */
  seeded = false;

  /** A question arrived: what to do before VS Code can be asked. */
  step(at: DocumentPositionDto): MirrorStep {
    if (this.misses >= MIRROR_MISS_LIMIT) return { do: 'off' };
    if (at.text !== undefined) {
      // The text that comes is the truth, whatever its version says: a page
      // that was loaded again counts its versions from one again.
      const same = this.held?.text === at.text;
      this.held = { version: at.version, text: at.text };
      if (same) return { do: 'wait', text: at.text };
      this.seeded = true;
      return { do: 'seed', text: at.text };
    }
    if (this.held?.version !== at.version) {
      this.held = undefined;
      return { do: 'ask' };
    }
    return { do: 'wait', text: this.held.text };
  }

  /** Whether `text` is still what the mirror was last given: no later question has moved it on. */
  holds(text: string): boolean {
    return this.held?.text === text;
  }

  /**
   * The wait for `text` is over: the document holds it (`true`) or never came
   * to (`false`). A question overtaken meanwhile says nothing either way.
   */
  settled(text: string, inStep: boolean): void {
    if (inStep) {
      this.misses = 0;
      return;
    }
    if (!this.holds(text)) return;
    this.misses++;
    // The next question brings the text again, and it is written again.
    this.held = undefined;
  }
}
