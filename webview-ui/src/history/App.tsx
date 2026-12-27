/**
 * POST-P14en — the side bar's History panel: one branch's story, newest first
 * (`model.ts`). The host says when something moved (`history/changed`); the
 * page asks for what it shows, keeping as many rows as it had loaded, so a new
 * commit leaves the list where it was scrolled and what was unfolded unfolded.
 *
 * - A commit row unfolds its files (a click, `→`, Enter); a merge's row, the
 *   commits it brought in. A file opens its diff: a click keeps the keyboard
 *   here, Enter and a double-click take it to the editor.
 * - The right-click menu is the Log's (package.json's `webview/context` for
 *   `geet.branchHistory`), acting in this repository: on a commit its commit
 *   menu, on a file the one of its Changed Files (`fileMenu.ts`, POST-P14fd).
 * - The divider picks another base; the incoming row's button pulls.
 * - View Options, the eye in the title bar, opens a menu here (POST-P14es).
 * - Filter Commits, the funnel there, Ctrl+F, or a key typed in the list, shows
 *   the filter (`FilterBar.tsx`, POST-P14eu); closed, the list is back where it
 *   was, or on the commit gone to among the ones found.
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
  type HistoryAuthorDto,
  type HistoryCommitDto,
  type HistoryFilterDto,
  type HistoryRowsDto,
  type HistoryRunDto,
  type HistoryStateDto,
} from '../../../src/shared/protocol';
import { setClosedByBlurReporter } from '../lib/closedByBlur';
import { Menu } from '../lib/Menu';
import { ParentRepos } from '../lib/ParentRepos';
import { RpcClient } from '../lib/rpc';
import { useElementSize } from '../lib/useElementSize';
import { useListRevealKey } from '../lib/useRevealKey';
import { VirtualList, type VirtualListHandle } from '../lib/VirtualList';
import { whenFocused } from '../lib/whenFocused';
import { commitMenuContext } from '../log/commitMenuContext';
import { scrollAnchor, type ScrollAnchor } from '../log/scrollAnchor';
import { commitsToAsk, historyFileContext } from './fileMenu';
import { FilterBar, Marked, type FilterBarHandle } from './FilterBar';
import { countText, filterKey, foundLine, NO_FILTER, noMatchText, textMatcher, wantedFilter } from './filterModel';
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
/** A pull or an update can outlast the default wait, and so can a search through a long history. */
const LONG_MS = 10 * 60_000;
/** How long the typing rests before it is searched for; Enter does not wait. */
const FILTER_DELAY_MS = 250;

/** Where the list stood, to put it back once it is read again. */
interface Standing {
  readonly ids: readonly string[];
  readonly lead: number;
  readonly anchor: ScrollAnchor | undefined;
}

function Codicon({ name, className }: { name: string; className?: string }) {
  return <span className={`codicon codicon-${name}${className ? ` ${className}` : ''}`} aria-hidden="true" />;
}

/** The first commit's row: a divider may stand before it. */
function firstCommit(rows: readonly HistoryRow[]): number {
  return Math.max(
    0,
    rows.findIndex((r) => r.kind === 'commit'),
  );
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
  /** The commits asked about that the branch checked out has, each with the HEAD it was asked for. */
  const [inHead, setInHead] = useState<ReadonlySet<string>>(new Set());
  const askedInHead = useRef(new Set<string>());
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
  /**
   * What to do about the list's place once the new rows are drawn: keep it
   * (`was`), from the top for a new search, or on the commit `chosen`.
   */
  const placing = useRef<{ readonly was?: Standing; readonly chosen?: string; readonly refresh?: true } | undefined>(undefined);

  // ---- the filter (POST-P14eu) ------------------------------------------------------
  const [filterOpen, setFilterOpen] = useState(false);
  /** The key that opened the filter, typed on in it. */
  const [typed, setTyped] = useState<string | undefined>(undefined);
  const [filter, setFilter] = useState<HistoryFilterDto>(NO_FILTER);
  const filterRef = useRef(filter);
  filterRef.current = filter;
  /** The filter the rows on show were found with. */
  const [shownFilter, setShownFilter] = useState<HistoryFilterDto | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | undefined>(undefined);
  const [authors, setAuthors] = useState<{ readonly subject: string; readonly read: Loaded<readonly HistoryAuthorDto[]> } | undefined>(undefined);
  const barRef = useRef<FilterBarHandle | null>(null);
  /** `filterKey` of the last ask, and of the rows on show. */
  const askedKey = useRef('');
  const shownKey = useRef('');
  const typing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The keyboard goes to the first commit found once they are here. */
  const enterFound = useRef(false);
  /** The commit gone to since the last search. */
  const chosen = useRef<string | undefined>(undefined);
  /** Where the whole list stood, and how much of it was read, when a search replaced it. */
  const beforeSearch = useRef<{ readonly was: Standing; readonly count: number } | undefined>(undefined);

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

  const standingNow = useCallback((): Standing | undefined => {
    const handle = listRef.current;
    if (handle === null) return undefined;
    const ids = listNow.current.map((r) => r.id);
    const lead = handle.lead();
    const at = { scrollTop: handle.scrollTop(), height: heightRef.current };
    return { ids, lead, anchor: scrollAnchor(ids, at, ROW_HEIGHT, (id) => id === ids[lead]) };
  }, []);

  /** Asks what to show, with the filter as it is now; a newer ask wins. */
  const load = useCallback(() => {
    const seq = ++loadSeq.current;
    clearTimeout(typing.current);
    const wanted = wantedFilter(filterRef.current);
    const key = filterKey(filterRef.current);
    askedKey.current = key;
    // The rows it has, to keep them; a new search starts with a page; a search
    // undone, with the rows there were before it.
    const again = key === shownKey.current;
    const want = again ? rowsRef.current.length : key === '' ? (beforeSearch.current?.count ?? 0) : 0;
    setBusy(!again);
    const ask = { want, ...(wanted !== undefined ? { filter: wanted } : {}) };
    rpc.request<HistoryStateDto>(HISTORY_METHODS.state, ask, wanted !== undefined ? LONG_MS : undefined).then(
      (next) => {
        if (seq !== loadSeq.current) return;
        const same = next.subject === stateRef.current?.subject;
        setBusy(false);
        setRefused(next.refused);
        // Half an expression, most often: the rows stay until it is whole.
        if (next.refused !== undefined && same) {
          enterFound.current = false;
          return;
        }
        if (same) {
          const was = standingNow();
          if (again) placing.current = was !== undefined ? { was, refresh: true } : undefined;
          else if (key === '') {
            placing.current = {
              ...(beforeSearch.current !== undefined ? { was: beforeSearch.current.was } : {}),
              ...(chosen.current !== undefined ? { chosen: chosen.current } : {}),
            };
          } else {
            if (shownKey.current === '' && was !== undefined) beforeSearch.current = { was, count: rowsRef.current.length };
            placing.current = {};
          }
        }
        if (!same || key === '') beforeSearch.current = undefined;
        if (!same || !again) chosen.current = undefined;
        shownKey.current = key;
        setShownFilter(wanted);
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
        if (seq !== loadSeq.current) return;
        setBusy(false);
        if (stateRef.current === undefined) setFailed(true);
      },
    );
  }, [fetchIncoming, fetchMore, standingNow]);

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

  const noMatch = noMatchText(shownFilter ?? NO_FILTER);
  const list = useMemo(
    () => buildRows({ state, rows, more, expanded, merged, files, incoming, noMatch }),
    [state, rows, more, expanded, merged, files, incoming, noMatch],
  );
  listNow.current = list;

  // Read again, the list keeps its place by its rows, not by their numbers: a
  // commit made, or the merges hidden, moves every row below.
  useLayoutEffect(() => {
    const place = placing.current;
    const handle = listRef.current;
    if (place === undefined || handle === null) return;
    placing.current = undefined;
    const ids = list.map((r) => r.id);
    const { was } = place;
    const focused = document.activeElement?.closest('.gth-rows') != null;
    /** The keyboard's row, with the keyboard if the list has it and the row is on screen. */
    const lead = (index: number): void => {
      const y = index * ROW_HEIGHT - handle.scrollTop();
      if (focused && y >= 0 && y + ROW_HEIGHT <= heightRef.current) handle.focusIndex(index, { silent: true });
      else handle.setLead(index);
    };
    const goneTo = place.chosen !== undefined ? ids.indexOf(place.chosen) : -1;
    if (goneTo !== -1) {
      // The commit found, now among the ones around it.
      handle.scrollToIndex(goneTo, 'center');
      lead(goneTo);
    } else if (was === undefined) {
      handle.scrollToIndex(0, 'top');
      // Nothing found: the keyboard stays in the filter, to look for something else.
      if (enterFound.current && list.some((r) => r.kind === 'commit')) handle.focusIndex(firstCommit(list));
      else lead(firstCommit(list));
    } else {
      if (place.refresh === true && ids.length === was.ids.length && ids.every((id, i) => id === was.ids[i])) return;
      const { anchor } = was;
      if (anchor?.kind === 'row') {
        handle.scrollToIndex(keptIndex(was.ids, was.ids.indexOf(anchor.sha), ids), { offset: anchor.gap });
      } else if (anchor?.kind === 'top' && handle.scrollTop() >= ROW_HEIGHT) handle.scrollToIndex(0, 'top');
      // A list nobody is in, standing on its first row, stays on the first row.
      lead(was.lead === 0 && !focused ? 0 : keptIndex(was.ids, was.lead, ids));
    }
    enterFound.current = false;
  }, [list]);

  // ---- the filter's gestures ---------------------------------------------------------

  /** Searches for what the filter says, unless that is what was asked last. */
  const searchNow = useCallback((): boolean => {
    clearTimeout(typing.current);
    if (filterKey(filterRef.current) === askedKey.current) return false;
    load();
    return true;
  }, [load]);
  useEffect(() => () => clearTimeout(typing.current), []);

  /** Whether the list is read again at once. */
  const changeFilter = useCallback(
    (patch: Partial<HistoryFilterDto>, stillTyping: boolean): boolean => {
      const next = { ...filterRef.current, ...patch };
      filterRef.current = next;
      setFilter(next);
      clearTimeout(typing.current);
      if (!stillTyping) return searchNow();
      typing.current = setTimeout(searchNow, FILTER_DELAY_MS);
      return false;
    },
    [searchNow],
  );

  const openFilter = useCallback((keys?: string) => {
    if (barRef.current !== null) {
      barRef.current.focus(keys);
      return;
    }
    setTyped(keys);
    setFilterOpen(true);
  }, []);

  const closeFilter = useCallback(() => {
    enterFound.current = false;
    setFilterOpen(false);
    setRefused(undefined);
    const again = changeFilter(NO_FILTER, false);
    // The list has the keyboard from now on. Its row takes it once the rows are
    // back: focused before, it would scroll the list to where it was among the
    // commits found.
    document.querySelector<HTMLElement>('.gth-rows')?.focus({ preventScroll: true });
    const handle = listRef.current;
    if (!again && handle !== null) handle.focusIndex(handle.lead(), { silent: true });
  }, [changeFilter]);

  /** Enter goes to the first commit found, ↓ to the row the keyboard was on. */
  const enterList = useCallback(
    (key: 'Enter' | 'ArrowDown') => {
      // Something is still to be found: the keyboard follows it.
      enterFound.current = searchNow() || askedKey.current !== shownKey.current;
      const handle = listRef.current;
      if (enterFound.current || handle === null) return;
      handle.focusIndex(key === 'Enter' ? firstCommit(listNow.current) : handle.lead());
    },
    [searchNow],
  );

  const wantAuthors = useCallback(() => {
    const current = stateRef.current;
    if (current === undefined) return;
    const { subject, key } = current;
    const keep = (read: Loaded<readonly HistoryAuthorDto[]>): void => {
      if (stateRef.current?.subject === subject) setAuthors({ subject, read });
    };
    // Asked again each time: the host keeps them until the branch moves.
    setAuthors((prev) => (prev?.subject === subject && prev.read.status === 'done' ? prev : { subject, read: { status: 'loading' } }));
    rpc.request<HistoryAuthorDto[]>(HISTORY_METHODS.authors, { key }, LONG_MS).then(
      (value) => keep({ status: 'done', value }),
      () => keep({ status: 'failed' }),
    );
  }, []);

  useEffect(() => rpc.onEvent(HISTORY_METHODS.evtFilter, () => openFilter()), [openFilter]);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        openFilter();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openFilter]);

  const matcher = useMemo(() => textMatcher(shownFilter), [shownFilter]);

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
      if (filterOpen && (e.key === 'Escape' || (e.key === 'ArrowUp' && index === 0))) {
        e.preventDefault();
        if (e.key === 'Escape') closeFilter();
        else openFilter();
        return true;
      }
      // A letter typed in the list starts the filter with it, as in Branches.
      if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        openFilter(e.key);
        return true;
      }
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
    [activate, closeFilter, filterOpen, fold, openFilter, unfold],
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

  // Which files' menu offers Cherry-Pick: VS Code reads a row's menu in the very
  // click, so it is asked once the files show, and again when HEAD has moved.
  useEffect(() => {
    const current = stateRef.current;
    if (current === undefined) return;
    const { key, headSha } = current;
    const asked = askedInHead.current;
    const shas = commitsToAsk(list, current.following === undefined).filter((sha) => !asked.has(`${headSha} ${sha}`));
    if (shas.length === 0) return;
    for (const sha of shas) asked.add(`${headSha} ${sha}`);
    rpc.request<string[]>(HISTORY_METHODS.inHead, { key, shas }).then(
      (has) => setInHead((prev) => new Set([...prev, ...has.map((sha) => `${headSha} ${sha}`)])),
      () => undefined,
    );
  }, [list]);

  const rowContext = useCallback((index: number): Record<string, unknown> | undefined => {
    const row = listNow.current[index];
    const current = stateRef.current;
    if (current?.repo === undefined) return { preventDefaultContextMenuItems: true };
    if (row?.kind === 'file') {
      const own = current.following === undefined && row.incoming !== true;
      return historyFileContext(row, current.repo.root, own || inHead.has(`${current.headSha} ${row.sha}`));
    }
    if (row?.kind !== 'commit') return { preventDefaultContextMenuItems: true };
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
  }, [inHead]);

  // POST-P14fe: the reveal key, on a file. Any other row stands for none.
  const revealKey = useListRevealKey(rpc, true, () => {
    const row = listNow.current[listRef.current?.lead() ?? -1];
    const root = stateRef.current?.repo?.root;
    return row?.kind === 'file' && root !== undefined ? { repoRoot: root, relPath: row.file.path } : undefined;
  });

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
        const { chips, rest } = refChips(commit.refs ?? [], view);
        const found = foundLine(commit, matcher);
        return (
          <div
            className={`gth-line gth-commit${row.unpushed ? ' gth-unpushed' : ''}`}
            style={pad}
            title={commitTitle(commit, now, row.unpushed, isHead, found?.text)}
          >
            <Codicon name={row.expanded ? 'chevron-down' : 'chevron-right'} className="gth-twistie" />
            <Codicon
              name={row.unpushed ? 'arrow-up' : merge ? 'git-merge' : 'git-commit'}
              className={`gth-icon${isHead ? ' gth-head' : ''}`}
            />
            <span className={`gth-text${merge ? ' gth-merge' : ''}`}>
              <Marked text={commit.subject} ranges={matcher(commit.subject)} />
              {found !== undefined ? (
                <span className="gth-found-line">
                  <Marked text={found.text} ranges={found.ranges} />
                </span>
              ) : null}
            </span>
            {chips.length > 0 ? (
              <span className="gth-refs">
                {chips.map((c) => (
                  <span
                    key={`${c.type}:${c.text}`}
                    className={`gth-chip gth-chip-${c.type}${c.text.length === 0 ? ' gth-chip-bare' : ''}`}
                    title={c.title}
                  >
                    <Codicon name={c.type === 'tag' ? 'tag' : c.type === 'remote' ? 'cloud' : 'git-branch'} />
                    {c.text.length > 0 ? <span className="gth-chip-name">{c.text}</span> : null}
                  </span>
                ))}
                {rest.length > 0 ? (
                  <span className="gth-chip gth-chip-more" title={rest.join('\n')}>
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
      {filterOpen && state?.message === undefined ? (
        <FilterBar
          ref={barRef}
          filter={filter}
          {...(typed !== undefined ? { typed } : {})}
          onChange={changeFilter}
          busy={busy}
          {...(shownFilter !== undefined && refused === undefined ? { found: countText(rows.length, more) } : {})}
          {...(refused !== undefined ? { refused } : {})}
          authors={authors?.subject === state?.subject ? authors?.read : undefined}
          onWantAuthors={wantAuthors}
          onEnter={enterList}
          onClose={closeFilter}
        />
      ) : null}
      {state?.message !== undefined ? (
        state.repo === undefined ? (
          <ParentRepos
            rpc={rpc}
            otherwise={
              <div className="gth-empty" data-testid="history-message">
                {state.message}
              </div>
            }
          />
        ) : (
          <div className="gth-empty" data-testid="history-message">
            {state.message}
          </div>
        )
      ) : failed ? (
        <div className="gth-empty" data-testid="history-message">
          The history could not be read.
        </div>
      ) : (
        <div className="gth-list" ref={sizeRef} {...revealKey}>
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
              onFocusIndex={(index) => {
                const row = listNow.current[index];
                chosen.current = row === undefined ? undefined : 'parent' in row && row.parent !== undefined ? row.parent : row.id;
              }}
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

