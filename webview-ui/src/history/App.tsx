/**
 * POST-P14en — the side bar's History panel: one branch's story, newest first
 * (`model.ts`). The host says when something moved (`history/changed`); the
 * page asks for what it shows, keeping as many rows as it had loaded, so a new
 * commit leaves the list where it was scrolled and what was unfolded unfolded.
 *
 * - A commit row unfolds its files (a click, `→`, Enter); a merge's row, the
 *   commits it brought in. A file opens its diff: a click keeps the keyboard
 *   here, Enter and a double-click take it to the editor.
 * - The right-click menu is the Log's commit menu (package.json's
 *   `webview/context` for `geet.branchHistory`), acting in this repository.
 * - The divider picks another base; the incoming row's button pulls.
 * - View Options, the eye in the title bar, opens a menu here (POST-P14es).
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import {
  DEFAULT_HISTORY_VIEW,
  HISTORY_METHODS,
  MENU_CLOSED_BY_BLUR_METHOD,
  type CommitFileDto,
  type HistoryCommitDto,
  type HistoryRowsDto,
  type HistoryRunDto,
  type HistoryStateDto,
} from '../../../src/shared/protocol';
import { setClosedByBlurReporter } from '../lib/closedByBlur';
import { Menu } from '../lib/Menu';
import { RpcClient } from '../lib/rpc';
import { useElementSize } from '../lib/useElementSize';
import { VirtualList, type VirtualListHandle } from '../lib/VirtualList';
import { whenFocused } from '../lib/whenFocused';
import { commitMenuContext } from '../log/commitMenuContext';
import { scrollAnchor, type ScrollAnchor } from '../log/scrollAnchor';
import {
  appendPage,
  buildRows,
  collapse,
  commitAria,
  commitTitle,
  dividerText,
  dividerTitle,
  fileParts,
  incomingText,
  INCOMING_ID,
  INDENT,
  isFoldable,
  isMerge,
  keptIndex,
  parentIndex,
  refChips,
  ROW_HEIGHT,
  shortAge,
  type HistoryRow,
  type Loaded,
} from './model';
import { viewOptionItems, viewOptionToggle } from './viewOptions';

const rpc = new RpcClient();
// POST-P14ej: a menu closed because the page lost focus may have been closed by
// a click on a view's bar, which folds that view: the host undoes the fold.
setClosedByBlurReporter(() => {
  void rpc.request(MENU_CLOSED_BY_BLUR_METHOD).catch(() => undefined);
});
/** A pull or an update can outlast the default wait. */
const LONG_MS = 10 * 60_000;

function Codicon({ name, className }: { name: string; className?: string }) {
  return <span className={`codicon codicon-${name}${className ? ` ${className}` : ''}`} aria-hidden="true" />;
}

const runIt = (run: HistoryRunDto): void => {
  void rpc.request(HISTORY_METHODS.run, { run }, LONG_MS).catch(() => undefined);
};

export function App() {
  const [state, setState] = useState<HistoryStateDto | undefined>(undefined);
  const [rows, setRows] = useState<readonly HistoryCommitDto[]>([]);
  const [more, setMore] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [merged, setMerged] = useState<ReadonlyMap<string, Loaded<HistoryRowsDto>>>(new Map());
  const [files, setFiles] = useState<ReadonlyMap<string, Loaded<readonly CommitFileDto[]>>>(new Map());
  const [incoming, setIncoming] = useState<Loaded<HistoryRowsDto> | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const listRef = useRef<VirtualListHandle | null>(null);
  const [sizeRef, size] = useElementSize<HTMLDivElement>();
  const heightRef = useRef(size.height);
  heightRef.current = size.height;

  // Read through refs by the handlers, which outlive a render.
  const stateRef = useRef(state);
  stateRef.current = state;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  /** The rows as last drawn. */
  const listNow = useRef<readonly HistoryRow[]>([]);
  const loadSeq = useRef(0);
  const loadingMore = useRef(false);
  /** Where a flat list's next page starts (POST-P14et). */
  const nextRef = useRef<string | undefined>(undefined);
  /** Where the list stood when it was read again, until the new rows are drawn. */
  const standing = useRef<{ ids: readonly string[]; lead: number; anchor: ScrollAnchor | undefined } | undefined>(undefined);

  const fetchIncoming = useCallback((key: string) => {
    setIncoming({ status: 'loading' });
    rpc.request<HistoryRowsDto>(HISTORY_METHODS.incoming, { key }).then(
      (value) => {
        if (stateRef.current?.key === key) setIncoming({ status: 'done', value });
      },
      () => {
        if (stateRef.current?.key === key) setIncoming({ status: 'failed' });
      },
    );
  }, []);

  /** The page after the last row. */
  const fetchMore = useCallback(function ask(): void {
    const current = stateRef.current;
    const last = rowsRef.current[rowsRef.current.length - 1];
    const next = nextRef.current;
    if (current === undefined || (last === undefined && next === undefined) || loadingMore.current) return;
    loadingMore.current = true;
    const key = current.key;
    rpc.request<HistoryRowsDto>(HISTORY_METHODS.more, { key, after: last?.sha, next }).then(
      (page) => {
        if (stateRef.current?.key !== key) return;
        loadingMore.current = false;
        nextRef.current = page.next;
        setRows((prev) => appendPage(prev, page.rows));
        setMore(page.more);
        // A long run of merges that brought nothing in: no row came, so no
        // scrolling will ask for the ones after them.
        if (page.rows.length === 0 && page.more) ask();
      },
      () => {
        if (stateRef.current?.key !== key) return;
        loadingMore.current = false;
        setMore(false);
      },
    );
  }, []);

  /** Asks what to show; a newer ask wins. */
  const load = useCallback(() => {
    const seq = ++loadSeq.current;
    rpc.request<HistoryStateDto>(HISTORY_METHODS.state, { want: rowsRef.current.length }).then(
      (next) => {
        if (seq !== loadSeq.current) return;
        const same = next.subject === stateRef.current?.subject;
        if (same && listRef.current !== null) {
          const ids = listNow.current.map((r) => r.id);
          const lead = listRef.current.lead();
          const at = { scrollTop: listRef.current.scrollTop(), height: heightRef.current };
          standing.current = { ids, lead, anchor: scrollAnchor(ids, at, ROW_HEIGHT, (id) => id === ids[lead]) };
        }
        stateRef.current = next;
        setFailed(false);
        setState(next);
        setRows(next.rows);
        setMore(next.more);
        loadingMore.current = false;
        nextRef.current = next.next;
        if (next.rows.length === 0 && next.more) fetchMore();
        if (!same) {
          // Another branch, or another repository: start afresh, at the top.
          setExpanded(new Set());
          setMerged(new Map());
          setFiles(new Map());
          setIncoming(undefined);
          listRef.current?.scrollToIndex(0, 'top');
          listRef.current?.setLead(0);
          return;
        }
        // The upstream may have moved: what came in is read again if it shows.
        setIncoming(undefined);
        if (next.incoming !== undefined && expandedRef.current.has(INCOMING_ID)) fetchIncoming(next.key);
      },
      () => {
        if (seq === loadSeq.current && stateRef.current === undefined) setFailed(true);
      },
    );
  }, [fetchIncoming, fetchMore]);

  useEffect(() => {
    load();
    return rpc.onEvent(HISTORY_METHODS.evtChanged, () => load());
  }, [load]);

  useEffect(() => rpc.onEvent(HISTORY_METHODS.evtViewOptions, () => whenFocused(() => setOptionsOpen(true))), []);

  /** A View Options tick: shown at once, and kept by the host as a setting. */
  const toggleOption = useCallback((id: string) => {
    const patch = viewOptionToggle(stateRef.current?.view ?? DEFAULT_HISTORY_VIEW, id);
    if (patch === undefined) return;
    setState((prev) => (prev === undefined ? prev : { ...prev, view: { ...prev.view, ...patch } }));
    void rpc.request(HISTORY_METHODS.setView, patch).catch(() => load());
  }, [load]);

  const list = useMemo(
    () => buildRows({ state, rows, more, expanded, merged, files, incoming }),
    [state, rows, more, expanded, merged, files, incoming],
  );
  listNow.current = list;

  // Read again, the list keeps its place by its rows, not by their numbers: a
  // commit made, or the merges hidden, moves every row below.
  useLayoutEffect(() => {
    const was = standing.current;
    const handle = listRef.current;
    if (was === undefined || handle === null) return;
    standing.current = undefined;
    const ids = list.map((r) => r.id);
    if (ids.length === was.ids.length && ids.every((id, i) => id === was.ids[i])) return;
    const { anchor } = was;
    if (anchor?.kind === 'row') {
      handle.scrollToIndex(keptIndex(was.ids, was.ids.indexOf(anchor.sha), ids), { offset: anchor.gap });
    }
    const focused = document.activeElement?.closest('.gth-rows') != null;
    // A list nobody is in, standing on its first row, stays on the first row.
    if (was.lead === 0 && !focused) return;
    const lead = keptIndex(was.ids, was.lead, ids);
    const y = lead * ROW_HEIGHT - handle.scrollTop();
    if (focused && y >= 0 && y + ROW_HEIGHT <= heightRef.current) handle.focusIndex(lead, { silent: true });
    else handle.setLead(lead);
  }, [list]);

  // ---- reading what a row unfolds ------------------------------------------------

  const unfold = useCallback(
    (row: HistoryRow) => {
      const key = stateRef.current?.key;
      if (key === undefined) return;
      setExpanded((prev) => new Set(prev).add(row.id));
      if (row.kind === 'incoming') {
        fetchIncoming(key);
        return;
      }
      if (row.kind !== 'commit') return;
      const { sha, parents } = row.commit;
      if (isMerge(row.commit)) {
        if (merged.get(sha)?.status === 'done') return;
        setMerged((prev) => new Map(prev).set(sha, { status: 'loading' }));
        rpc.request<HistoryRowsDto>(HISTORY_METHODS.merged, { key, sha, parents }).then(
          (value) => setMerged((prev) => new Map(prev).set(sha, { status: 'done', value })),
          () => setMerged((prev) => new Map(prev).set(sha, { status: 'failed' })),
        );
        return;
      }
      if (files.get(sha)?.status === 'done') return;
      setFiles((prev) => new Map(prev).set(sha, { status: 'loading' }));
      rpc.request<CommitFileDto[]>(HISTORY_METHODS.files, { key, sha }).then(
        (value) => setFiles((prev) => new Map(prev).set(sha, { status: 'done', value })),
        () => setFiles((prev) => new Map(prev).set(sha, { status: 'failed' })),
      );
    },
    [fetchIncoming, files, merged],
  );

  const fold = useCallback((index: number) => {
    setExpanded((prev) => collapse(prev, listNow.current, index));
  }, []);

  const toggle = useCallback(
    (index: number) => {
      const row = listNow.current[index];
      if (row === undefined || !isFoldable(row)) return;
      if (expandedRef.current.has(row.id)) fold(index);
      else unfold(row);
    },
    [fold, unfold],
  );

  const openFile = useCallback((row: Extract<HistoryRow, { kind: 'file' }>, preserveFocus: boolean) => {
    const key = stateRef.current?.key;
    if (key === undefined) return;
    void rpc
      .request(HISTORY_METHODS.openFile, { key, sha: row.sha, path: row.file.path, files: row.files, preserveFocus })
      .catch(() => undefined);
  }, []);

  /** A click, Enter or Space: what the row is for. */
  const activate = useCallback(
    (index: number, by: 'click' | 'key') => {
      const row = listNow.current[index];
      if (row === undefined) return;
      switch (row.kind) {
        case 'incoming':
        case 'commit':
          toggle(index);
          return;
        case 'file':
          openFile(row, by === 'click');
          return;
        case 'divider':
          runIt({ type: 'pickBase' });
          return;
        case 'more':
          fetchMore();
          return;
        case 'loading':
        case 'notice':
          return;
      }
    },
    [fetchMore, openFile, toggle],
  );

  const onRowKeyDown = useCallback(
    (index: number, e: KeyboardEvent<HTMLDivElement>): boolean => {
      const row = listNow.current[index];
      if (row === undefined) return false;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activate(index, 'key');
        return true;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (isFoldable(row) && !expandedRef.current.has(row.id)) unfold(row);
        else if (isFoldable(row) && listNow.current[index + 1]?.depth === row.depth + 1) {
          listRef.current?.focusIndex(index + 1);
        }
        return true;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (isFoldable(row) && expandedRef.current.has(row.id)) fold(index);
        else {
          const up = parentIndex(listNow.current, index);
          if (up >= 0) listRef.current?.focusIndex(up);
        }
        return true;
      }
      return false;
    },
    [activate, fold, unfold],
  );

  // The row that says more are coming reads them once it is near the window.
  const onViewport = useCallback(
    (view: { last: number }) => {
      const at = listNow.current.length - 1;
      if (listNow.current[at]?.kind === 'more' && view.last >= at - 5) fetchMore();
    },
    [fetchMore],
  );

  // ---- the native menu ------------------------------------------------------------

  const rowContext = useCallback((index: number): Record<string, unknown> | undefined => {
    const row = listNow.current[index];
    const current = stateRef.current;
    if (row?.kind !== 'commit' || current?.repo === undefined) return { preventDefaultContextMenuItems: true };
    const { commit } = row;
    const isHead = commit.sha === current.headSha;
    return {
      ...commitMenuContext(
        { sha: commit.sha, parents: commit.parents, refs: isHead ? [{ type: 'head' }] : [] },
        [commit.sha],
        () => undefined,
      ),
      repoRoot: current.repo.root,
    };
  }, []);

  // ---- drawing ------------------------------------------------------------------------

  const now = state?.now ?? Math.floor(Date.now() / 1000);
  const label = state?.label ?? '';
  const view = state?.view ?? DEFAULT_HISTORY_VIEW;

  const renderRow = (index: number): ReactNode => {
    const row = list[index];
    if (row === undefined) return null;
    const pad = { paddingLeft: 4 + row.depth * INDENT };
    switch (row.kind) {
      case 'incoming':
        return (
          <div className="gth-line gth-incoming" style={pad} title={`Commits on ${row.from} that ${label} does not have yet`}>
            <Codicon name={row.expanded ? 'chevron-down' : 'chevron-right'} className="gth-twistie" />
            <Codicon name="arrow-down" className="gth-icon" />
            <span className="gth-text">{incomingText(row.count, row.from)}</span>
            <button
              type="button"
              className="gth-button"
              title={row.action === 'pull' ? `Pull from ${row.from}` : `Update ${label} from ${row.from}`}
              onClick={(e) => {
                e.stopPropagation();
                runIt({ type: 'incoming' });
              }}
              onKeyDown={(e) => e.stopPropagation()}
            >
              {row.action === 'pull' ? 'Pull' : 'Update'}
            </button>
          </div>
        );
      case 'commit': {
        const { commit } = row;
        const isHead = commit.sha === state?.headSha;
        const merge = isMerge(commit);
        const { chips, rest } = refChips(commit.refs ?? [], view.tagNames);
        return (
          <div
            className={`gth-line gth-commit${row.unpushed ? ' gth-unpushed' : ''}`}
            style={pad}
            title={commitTitle(commit, now, row.unpushed, isHead)}
          >
            <Codicon name={row.expanded ? 'chevron-down' : 'chevron-right'} className="gth-twistie" />
            <Codicon
              name={row.unpushed ? 'arrow-up' : merge ? 'git-merge' : 'git-commit'}
              className={`gth-icon${isHead ? ' gth-head' : ''}`}
            />
            <span className={`gth-text${merge ? ' gth-merge' : ''}`}>{commit.subject}</span>
            {chips.length > 0 ? (
              <span className="gth-refs">
                {chips.map((c) => (
                  <span
                    key={`${c.type}:${c.text}`}
                    className={`gth-chip gth-chip-${c.type}${c.text.length === 0 ? ' gth-chip-bare' : ''}`}
                    title={c.title}
                  >
                    <Codicon name={c.type === 'tag' ? 'tag' : c.type === 'remote' ? 'cloud' : 'git-branch'} />
                    {c.text}
                  </span>
                ))}
                {rest.length > 0 ? (
                  <span className="gth-chip" title={rest.join('\n')}>
                    +{rest.length}
                  </span>
                ) : null}
              </span>
            ) : null}
            <span className="gth-author">{commit.author}</span>
            <span className="gth-age">{shortAge(now, commit.date)}</span>
          </div>
        );
      }
      case 'file': {
        const parts = fileParts(row.file);
        return (
          <div className="gth-line gth-file" style={{ paddingLeft: 4 + row.depth * INDENT + 16 }} title={parts.title}>
            <span className={`gth-text gth-status-${parts.letter}`}>{parts.name}</span>
            {parts.dir.length > 0 ? <span className="gth-dir">{parts.dir}</span> : null}
            <span className={`gth-letter gth-status-${parts.letter}`}>{parts.letter}</span>
          </div>
        );
      }
      case 'divider':
        return (
          <div className="gth-line gth-divider" style={pad} title={dividerTitle(row, label)}>
            <span className="gth-rule gth-rule-start" />
            <span className="gth-divider-text">
              {dividerText(row)}
              {row.own > 0 && row.date !== undefined ? ` · ${shortAge(now, row.date)}` : ''}
            </span>
            <Codicon name="chevron-down" className="gth-divider-pick" />
            <span className="gth-rule" />
          </div>
        );
      case 'loading':
        return (
          <div className="gth-line gth-notice" style={{ paddingLeft: 4 + row.depth * INDENT + 16 }}>
            <Codicon name="loading" className="gt-spin" />
            <span className="gth-text">Loading…</span>
          </div>
        );
      case 'more':
        return (
          <div className="gth-line gth-notice" style={{ paddingLeft: 20 }}>
            <Codicon name="loading" className="gt-spin" />
            <span className="gth-text">Loading more…</span>
          </div>
        );
      case 'notice':
        return (
          <div className="gth-line gth-notice" style={{ paddingLeft: 4 + row.depth * INDENT + 16 }}>
            <span className="gth-text">{row.text}</span>
          </div>
        );
    }
  };

  const rowAria = useCallback((index: number) => {
    const row = listNow.current[index];
    if (row === undefined) return undefined;
    return {
      'aria-level': row.depth + 1,
      'aria-expanded': row.kind === 'commit' || row.kind === 'incoming' ? row.expanded : undefined,
      'data-row-kind': row.kind,
      'data-row-id': row.id,
    };
  }, []);

  const rowAriaLabel = useCallback(
    (index: number): string | undefined => {
      const row = listNow.current[index];
      if (row?.kind === 'commit') return commitAria(row.commit, stateRef.current?.now ?? now, row.unpushed);
      if (row?.kind === 'divider') return `${dividerText(row)}, press Enter to compare with another branch`;
      if (row?.kind === 'incoming') return incomingText(row.count, row.from);
      if (row?.kind === 'file') return fileParts(row.file).title.replace('\n', ', ');
      return undefined;
    },
    [now],
  );

  const top =
    state !== undefined && state.message === undefined && (state.multiRepo || state.following !== undefined) ? (
      <div className="gth-top" data-testid="history-top">
        {state.multiRepo && state.repo !== undefined ? (
          <button
            type="button"
            className="gth-repo"
            title={`Showing ${state.repo.label}: pick another repository`}
            onClick={() => runIt({ type: 'pickRepo' })}
          >
            <Codicon name="repo" />
            <span className="gth-repo-name">{state.repo.label}</span>
            <Codicon name="chevron-down" />
          </button>
        ) : null}
        <span
          className={`gth-branch${state.following !== undefined ? ' gth-following' : ''}`}
          title={
            state.following !== undefined
              ? `Showing ${state.label}, whose card is open in the Branches panel`
              : `Showing ${state.label}`
          }
        >
          <Codicon name={state.kind === 'tag' ? 'tag' : state.kind === 'remote' ? 'cloud' : 'git-branch'} />
          <span className="gth-branch-name">{state.label}</span>
        </span>
        {state.following !== undefined ? (
          <button
            type="button"
            className="gth-back"
            title={`Back to ${state.following.back}`}
            aria-label={`Back to ${state.following.back}`}
            onClick={() => runIt({ type: 'back' })}
          >
            <Codicon name="close" />
          </button>
        ) : null}
      </div>
    ) : null;

  return (
    <div className="gth-root">
      {top}
      {state?.message !== undefined ? (
        <div className="gth-empty" data-testid="history-message">
          {state.message}
        </div>
      ) : failed ? (
        <div className="gth-empty" data-testid="history-message">
          The history could not be read.
        </div>
      ) : (
        <div className="gth-list" ref={sizeRef}>
          {state === undefined ? (
            <div className="gth-empty">
              <Codicon name="loading" className="gt-spin" /> Loading…
            </div>
          ) : (
            <VirtualList
              ref={listRef}
              className="gth-rows"
              rowCount={list.length}
              rowHeight={ROW_HEIGHT}
              height={size.height}
              renderRow={renderRow}
              ariaLabel={`History of ${label}`}
              role="tree"
              rowRole="treeitem"
              rowAria={rowAria}
              rowAriaLabel={rowAriaLabel}
              rowContext={rowContext}
              onRowKeyDown={onRowKeyDown}
              onRowClick={(index) => activate(index, 'click')}
              onRowContextMenu={(index) => listRef.current?.focusIndex(index)}
              onActivate={(index) => {
                // A double-click (Enter and Space are this page's own): a
                // file's diff takes the keyboard; a row that folds, folded and
                // unfolded by its two clicks, ends as one click leaves it.
                const row = listNow.current[index];
                if (row?.kind === 'file') openFile(row, false);
                else if (row !== undefined && isFoldable(row)) toggle(index);
              }}
              onViewport={onViewport}
            />
          )}
        </div>
      )}
      {optionsOpen ? (
        <Menu
          // Under the title bar's buttons, which are over the page's right end.
          at={{ x: window.innerWidth, y: 0 }}
          items={viewOptionItems(view)}
          ariaLabel="View Options"
          onClose={() => setOptionsOpen(false)}
          onSelect={toggleOption}
        />
      ) : null}
    </div>
  );
}

