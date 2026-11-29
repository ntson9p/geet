/**
 * POST-P14dm · the connected merge editor's frame: IntelliJ's merge window,
 * in one tab.
 *
 * Top: previous / next change, `Apply non-conflicting changes:` Left · All ·
 * Right, the magic wand, synchronized scrolling, `Reopen in Separate Editors`
 * (POST-P14dn), the live counter. Then the three panes with their
 * titles (`MergeView` draws them and what joins them). Foot: `Accept Yours`
 * and `Accept Theirs` for the whole file, `Cancel`, `Apply`.
 *
 * The frame holds no merge state: the buttons call the view, and the view
 * says what is enabled.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { mergeStatusText } from '../../../src/merge/applyNonConflicting';
import type { ConflictResolver } from '../../../src/merge/chunks/chunkModel';
import { resolveBlock } from '../../../src/merge/resolver/autoResolver';
import {
  MERGE_EDITOR_METHODS,
  type MergeEditorApplyDto,
  type MergeEditorCommand,
  type MergeEditorInitDto,
  type MergeEditorSeparateDto,
  type MergeEditorStateDto,
  type MergeEditorTokenThemeDto,
} from '../../../src/shared/protocol';
import { RpcClient } from '../lib/rpc';
import { languageConfiguration } from './languageConfig';
import { installLanguageFeatures } from './languageFeatures';
import { MergeView, type MergeViewState } from './MergeView';
import { monaco } from './monaco';
import { installColouring, type Colouring } from './textmate';
import { applyWorkbenchTheme, watchWorkbenchTheme } from './theme';

const rpc = new RpcClient();

/** The magic wand's rules (`autoResolver.ts`), on lines without their ends. */
function wandResolver(whitespace: boolean): ConflictResolver {
  const withEnds = (lines: readonly string[]): string[] => lines.map((l) => l + '\n');
  return (left, base, right) => {
    const outcome = resolveBlock(
      { base: withEnds(base), ours: withEnds(left), theirs: withEnds(right) },
      { whitespace },
    );
    if (!outcome.resolved) return undefined;
    return outcome.lines.map((l) => (l.endsWith('\n') ? l.slice(0, -1) : l));
  };
}

/** The language as the page's editor must know it: its id, its brackets and comments, VS Code's colouring. */
async function prepareLanguage(init: MergeEditorInitDto): Promise<Colouring | undefined> {
  const id = init.languageId;
  if (!monaco.languages.getLanguages().some((l) => l.id === id)) monaco.languages.register({ id });
  if (init.language?.configuration !== undefined) {
    const configuration = languageConfiguration(init.language.configuration);
    if (configuration) monaco.languages.setLanguageConfiguration(id, configuration);
  }
  if (!init.language) return undefined;
  // The panes wait for their colours, but not for long: plain text beats no editor.
  return Promise.race([
    installColouring(rpc, id, init.language),
    new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 5000)),
  ]);
}

function statusText(state: MergeViewState): string {
  return mergeStatusText({ changes: state.changes, conflicts: state.conflicts, left: 0, right: 0 });
}

export function App() {
  const [init, setInit] = useState<MergeEditorInitDto>();
  const [failed, setFailed] = useState<string>();
  const [state, setState] = useState<MergeViewState>();
  const [busy, setBusy] = useState(false);
  const view = useRef<MergeView>();
  const root = useRef<HTMLDivElement>(null);
  const left = useRef<HTMLDivElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const linkLeft = useRef<HTMLDivElement>(null);
  const linkRight = useRef<HTMLDivElement>(null);

  useEffect(() => {
    rpc
      .request<MergeEditorInitDto>(MERGE_EDITOR_METHODS.init)
      .then(setInit)
      .catch((err: unknown) => setFailed(err instanceof Error ? err.message : String(err)));
  }, []);

  useEffect(() => {
    if (
      !init ||
      !root.current ||
      !left.current ||
      !result.current ||
      !right.current ||
      !linkLeft.current ||
      !linkRight.current
    ) {
      return;
    }
    const hosts = {
      frame: root.current,
      left: left.current,
      result: result.current,
      right: right.current,
      linkLeft: linkLeft.current,
      linkRight: linkRight.current,
    };
    let disposed = false;
    let cleanup: (() => void) | undefined;
    applyWorkbenchTheme();
    void prepareLanguage(init)
      .catch(() => undefined)
      .then((colouring) => {
        if (disposed) return;
        cleanup = start(init, hosts, colouring);
      });
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [init]);

  /** Builds the panes; answers how to take them down. */
  const start = (
    init: MergeEditorInitDto,
    hosts: ConstructorParameters<typeof MergeView>[0],
    colouring: Colouring | undefined,
  ): (() => void) => {
    const v = new MergeView(
      hosts,
      {
        path: init.path,
        languageId: init.languageId,
        left: init.left.text,
        base: init.base.text,
        right: init.right.text,
        eol: init.eol,
        autoApply: init.autoApply,
        resolver: wandResolver(init.wandWhitespace),
        editorOptions: init.editorOptions,
        onApplyKey: () => applyRef.current(),
      },
      (next) => {
        setState(next);
        const dto: MergeEditorStateDto = {
          changes: next.changes,
          conflicts: next.conflicts,
          modified: next.modified,
        };
        rpc.sendEvent(MERGE_EDITOR_METHODS.state, dto);
      },
    );
    view.current = v;
    // IntelliSense in the Result: VS Code's own, asked for through the host.
    const features = installLanguageFeatures(rpc, init.languageId, v.result);
    // A theme change arrives twice: the window's colours (the page's variables)
    // and the theme's rules for code (from the host), in either order.
    const unwatch = watchWorkbenchTheme(() => {
      applyWorkbenchTheme();
      colouring?.refresh();
      v.restyle();
    });
    const unlisten = rpc.onEvent(MERGE_EDITOR_METHODS.tokenTheme, (params) => {
      colouring?.setTheme((params as MergeEditorTokenThemeDto | null | undefined) ?? null);
    });
    v.focus();
    return () => {
      unwatch();
      unlisten();
      features.dispose();
      v.dispose();
      view.current = undefined;
    };
  };

  const apply = useCallback(async () => {
    const v = view.current;
    if (!v || busy) return;
    setBusy(true);
    try {
      const counts = v.counts();
      const dto: MergeEditorApplyDto = { text: v.resultText(), ...counts };
      await rpc.request(MERGE_EDITOR_METHODS.apply, dto, 600_000);
    } finally {
      setBusy(false);
    }
  }, [busy]);

  // POST-P14dn: the merge so far goes on in the separate editors, and this tab closes.
  const reopenSeparate = useCallback(async () => {
    const v = view.current;
    if (!v || busy) return;
    setBusy(true);
    try {
      const dto: MergeEditorSeparateDto = {
        text: v.resultText(),
        chunks: v.openChunks(),
        modified: state?.modified ?? false,
      };
      await rpc.request(MERGE_EDITOR_METHODS.separate, dto, 600_000);
    } finally {
      // Reopened, the page is gone; refused, it carries on.
      setBusy(false);
    }
  }, [busy, state?.modified]);

  // The panes are built once; the key in them reaches whatever Apply is now.
  const applyRef = useRef<() => void>(() => undefined);
  applyRef.current = () => void apply();

  const run = useCallback(
    (command: MergeEditorCommand) => {
      const v = view.current;
      if (!v) return;
      switch (command) {
        case 'next':
          v.go(1);
          break;
        case 'previous':
          v.go(-1);
          break;
        case 'applyLeft':
          v.applyNonConflicted('left');
          break;
        case 'applyAll':
          v.applyNonConflicted('base');
          break;
        case 'applyRight':
          v.applyNonConflicted('right');
          break;
        case 'resolveSimple':
          v.resolveSimple();
          break;
        case 'toggleSyncScroll':
          v.setSyncScroll(!(state?.syncScroll ?? true));
          break;
        case 'apply':
          void apply();
          break;
        case 'separate':
          void reopenSeparate();
          break;
      }
    },
    [apply, reopenSeparate, state?.syncScroll],
  );

  // Palette commands and keys the host routes to the editor that is open.
  useEffect(
    () =>
      rpc.onEvent(MERGE_EDITOR_METHODS.evtCommand, (params) => {
        const command = (params as { command?: MergeEditorCommand } | undefined)?.command;
        if (command) run(command);
      }),
    [run],
  );

  if (failed !== undefined) return <div className="gm-message">{failed}</div>;

  const modified = state?.modified ?? false;
  const done = state !== undefined && state.changes === 0 && state.conflicts === 0;
  const tool = (
    command: MergeEditorCommand,
    label: string,
    content: JSX.Element | string,
    enabled: boolean,
    pressed?: boolean,
  ): JSX.Element => (
    <button
      type="button"
      className={`gm-tool${pressed === true ? ' gm-pressed' : ''}`}
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={!enabled}
      // The caret stays in the pane it is in.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => run(command)}
    >
      {content}
    </button>
  );

  return (
    <div className="gm-root" ref={root} data-testid="merge-editor">
      <div className="gm-toolbar" role="toolbar" aria-label="Merge">
        {tool('previous', 'Previous Change (Shift+F7)', <span className="codicon codicon-arrow-up" />, state !== undefined && !done)}
        {tool('next', 'Next Change (F7)', <span className="codicon codicon-arrow-down" />, state !== undefined && !done)}
        <span className="gm-sep" />
        <span className="gm-tool-label">Apply non-conflicting changes:</span>
        {tool('applyLeft', 'Apply Non-Conflicting Changes: Left', <><span className="gm-glyph">»</span> Left</>, state?.canApplyLeft ?? false)}
        {tool('applyAll', 'Apply Non-Conflicting Changes: All', <><span className="gm-glyph">»«</span> All</>, state?.canApplyAll ?? false)}
        {tool('applyRight', 'Apply Non-Conflicting Changes: Right', <><span className="gm-glyph">«</span> Right</>, state?.canApplyRight ?? false)}
        <span className="gm-sep" />
        {tool('resolveSimple', 'Magic Wand: Auto-Resolve Simple Conflicts', <span className="codicon codicon-wand" />, state?.canResolve ?? false)}
        <span className="gm-sep" />
        {tool(
          'toggleSyncScroll',
          'Synchronized Scrolling',
          <span className="codicon codicon-sync" />,
          state !== undefined,
          state?.syncScroll ?? true,
        )}
        <span className="gm-sep" />
        {tool(
          'separate',
          'Reopen in Separate Editors',
          <span className="codicon codicon-split-horizontal" />,
          state !== undefined && !busy,
        )}
        <span className="gm-grow" />
        <span className={`gm-status${done ? ' gm-done' : ''}`} data-testid="merge-status" role="status">
          {done ? <span className="codicon codicon-check" aria-hidden="true" /> : null}
          {state ? statusText(state) : ''}
        </span>
      </div>
      <div className="gm-heads">
        <div className="gm-head">
          <span className="codicon codicon-lock-small" aria-hidden="true" />
          <span className="gm-head-title" title={init?.left.title}>
            {init?.left.title}
          </span>
          <DetailsLink side="left" />
        </div>
        <div className="gm-head-gap gm-gap-left" />
        <div className="gm-head">
          <span className="gm-head-title">Result</span>
        </div>
        <div className="gm-head-gap gm-gap-right" />
        <div className="gm-head">
          <span className="codicon codicon-lock-small" aria-hidden="true" />
          <span className="gm-head-title" title={init?.right.title}>
            {init?.right.title}
          </span>
          <DetailsLink side="right" />
        </div>
      </div>
      <div className="gm-body">
        <div className="gm-pane gm-pane-left" ref={left} data-testid="merge-pane-left" />
        <div ref={linkLeft} data-testid="merge-link-left" />
        <div className="gm-pane gm-pane-result" ref={result} data-testid="merge-pane-result" />
        <div ref={linkRight} data-testid="merge-link-right" />
        <div className="gm-pane gm-pane-right" ref={right} data-testid="merge-pane-right" />
      </div>
      <div className="gm-footer">
        <button
          type="button"
          className="gm-button gm-secondary"
          disabled={busy}
          onClick={() => void rpc.request(MERGE_EDITOR_METHODS.acceptSide, { side: 'left', modified }, 600_000)}
        >
          Accept Yours
        </button>
        <button
          type="button"
          className="gm-button gm-secondary"
          disabled={busy}
          onClick={() => void rpc.request(MERGE_EDITOR_METHODS.acceptSide, { side: 'right', modified }, 600_000)}
        >
          Accept Theirs
        </button>
        <span className="gm-grow" />
        <button
          type="button"
          className="gm-button gm-secondary"
          disabled={busy}
          onClick={() => void rpc.request(MERGE_EDITOR_METHODS.cancel, { modified }, 600_000)}
        >
          Cancel
        </button>
        <button type="button" className="gm-button" disabled={busy || state === undefined} onClick={() => void apply()} data-testid="merge-apply">
          Apply
        </button>
      </div>
    </div>
  );
}

/** `Show Details`: the revision behind a pane, said by the host. */
function DetailsLink({ side }: { side: 'left' | 'right' }) {
  const [text, setText] = useState<string>();
  if (text !== undefined) {
    return (
      <span className="gm-details" title={text}>
        {text}
      </span>
    );
  }
  return (
    <button
      type="button"
      className="gm-link-button"
      onClick={() => {
        rpc
          .request<string>(MERGE_EDITOR_METHODS.details, { side })
          .then(setText)
          .catch(() => setText(''));
      }}
    >
      Show Details
    </button>
  );
}
