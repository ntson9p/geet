/**
 * POST-P14en — the side bar's History panel (`geet.branchHistory`, below
 * Branches): one branch's story, newest first, as a list — not a graph, which
 * the Log draws. The owner's choices (2026-12-14), each the one recommended:
 *
 * - **What it shows:** the branch's commits along first parents
 *   (`historyModel.ts`), a merge's own commits folded under its row, the
 *   commits on its upstream not here yet on one folded line, `↑` on the ones
 *   not pushed, and a divider where its own commits end: `Branched from main`,
 *   whose `▾` picks another base. Nothing about the main branch's later commits.
 * - **Its name:** History.
 * - **Which branch:** the one checked out, or, while its card is open in the
 *   Branches panel, that branch, with a way back.
 * - **Folded at first,** and it never opens or closes by itself.
 * - **Which repository:** the active editor's, else the last shown, else the
 *   one the Branches panel shows; with several, the top row names it and picks
 *   another.
 *
 * **View Options** (POST-P14es), the eye in the title bar: what its rows show,
 * kept as settings (`viewSettings.ts`). VS Code gives an extension's menu items
 * no tick, so the menu is the page's own. With Merge Commits off (POST-P14et)
 * the list is a flat one, the commits a merge brought in where the merge was
 * (`flatList.ts`).
 *
 * **Filter Commits** (POST-P14eu), the funnel, or Ctrl+F in the panel: the
 * commits whose message has some words, by some authors, looked for through the
 * whole branch (`historyFilter.ts`). The filter is the page's, sent with each
 * request; a search another one replaced is given up.
 *
 * **Cost:** nothing until it is first unfolded: VS Code makes the view then.
 * While it is hidden, a change marks it stale and nothing runs; shown, a change
 * tells the page, which asks for what it shows (`HISTORY_METHODS.state`): one
 * `git log --first-parent` and two counts. Only head and ref changes count;
 * a file saved changes no history.
 */
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { Core, RepoHandle } from '../core/core';
import type { CancelToken } from '../core/git/executor';
import type { RefInfo } from '../core/model/refs';
import { canonicalKey } from '../core/repoDiscovery';
import { CancellationSource } from '../core/util/cancellation';
import { repoLabels, sortRootsByLabel } from '../core/util/repoLabels';
import { makeRevUri } from '../core/vdocs/revContentProvider';
import type { DiffEntry, DiffSessionRegistry } from '../diff/diffSession';
import { hasIdenticalSides } from '../diff/navigationStep';
import { refIn } from '../branches/panelActions';
import {
  HISTORY_METHODS,
  MENU_CLOSED_BY_BLUR_METHOD,
  type BranchPanelTargetDto,
  type CommitFileDto,
  type HistoryCommitDto,
  type HistoryOpenFileDto,
  type HistoryRowsDto,
  type HistoryRunDto,
  type HistoryStateDto,
  type HistoryViewDto,
} from '../shared/protocol';
import type { CollapseGuard } from '../ui/collapseGuard';
import { buildWebviewHtml, webviewResourceRoots, WebviewRpcHost } from '../ui/webviewHost';
import { writeSetting } from '../ui/writeSetting';
import { decodeCursor, encodeCursor, type FlatCursor, type FlatPlan } from './flatList';
import { clampWant, hiddenNames } from './historyModel';
import { readHistoryFilter } from './historyFilter';
import { FilterRefused, HistoryReader, upstreamRef, type HistoryRead, type HistoryTarget } from './historyReader';
import { HISTORY_VIEW_SECTION, historyViewWrites, readHistoryView } from './viewSettings';

/** A burst of model events (a checkout fires several) is one refresh. */
const CHANGE_DEBOUNCE_MS = 120;
/** Answers a page can still ask about: the last few. */
const TARGETS_KEPT = 8;
/** The bases users picked, per repository and branch. */
const BASES_KEY = 'geet.branchHistory.bases';
const BASES_KEPT = 200;

/** A subscription source: VS Code's `Event` or Geet's own. */
type Listen = (listener: () => void) => { dispose(): void };

export interface HistoryViewDeps {
  readonly core: Core;
  readonly context: vscode.ExtensionContext;
  /** The branch whose card is open in the Branches panel. */
  readonly card: { readonly current: BranchPanelTargetDto | undefined; readonly onDidChange: Listen };
  /** The repositories the Branches panel shows (POST-P14ce). */
  readonly reposInView: { readonly picked: readonly string[]; readonly onDidChange: Listen };
  /** POST-P14ej: undoes a fold by the click that only meant to close this page's menu. */
  readonly collapseGuard?: CollapseGuard;
}

/** What the panel shows, worked out from the snapshots alone: no git. */
export interface Shown {
  readonly repo: RepoHandle;
  /** Undefined: HEAD, detached. */
  readonly ref: RefInfo | undefined;
  readonly kind: HistoryStateDto['kind'];
  readonly label: string;
  /** Followed from the Branches panel: its card, and the branch the way back leads to. */
  readonly following?: { readonly card: string; readonly back: string };
  /** HEAD has no commit yet. */
  readonly unborn: boolean;
}

/** An answer given to the page, for its requests about it: a flat list's later pages follow its plan. */
interface Answer extends HistoryTarget {
  readonly plan?: FlatPlan;
}

/** A card as a key: the same branch in the same repositories. */
export function cardKeyOf(card: BranchPanelTargetDto): string {
  return `${card.kind}\0${card.name}\0${card.roots.map((root) => canonicalKey(root)).join('\0')}`;
}

/** What HEAD is called when no branch is checked out: IntelliJ's words, as the Branches panel says them. */
export function detachedLabel(repo: RepoHandle): string {
  const snap = repo.model.snapshot;
  const op = snap.inProgressOp;
  if (op !== undefined && op.kind.startsWith('rebase') && op.headName !== undefined) {
    return `HEAD (Rebasing ${op.headName})`;
  }
  return `HEAD (detached at ${snap.headSha?.slice(0, 7) ?? 'an unknown commit'})`;
}

/** The branch checked out in `repo`, or undefined when HEAD is detached. */
function currentRef(repo: RepoHandle): RefInfo | undefined {
  const snap = repo.model.snapshot;
  if (snap.detached || snap.headRef === undefined) return undefined;
  return snap.refs.find((r) => r.type === 'head' && r.name === snap.headRef);
}

export class HistoryViewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewType = 'geet.branchHistory';

  private view: vscode.WebviewView | undefined;
  private rpc: WebviewRpcHost | undefined;
  /** The page has asked for its first state, and so hears events. */
  private listening = false;
  /** Events for a page that is still starting. */
  private pending: string[] = [];
  /** Something moved while the panel was hidden. */
  private stale = true;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly reader = new HistoryReader();
  private readonly subs: Array<{ dispose(): void }> = [];
  private readonly watches = new Map<string, { dispose(): void }>();
  /** The repository picked in the top row; none: the active editor's. */
  private pinnedRoot: string | undefined;
  /** The repository last shown, kept while the editor is on a file in none. */
  private lastRoot: string | undefined;
  /** The card the way back left: not followed again until it closes or another opens. */
  private dismissedCard: string | undefined;
  /** The answers given lately, by key, for the page's requests about them. */
  private readonly targets = new Map<string, Answer>();
  private seq = 0;
  /** What the page asked last, and the searches running for it: another ask gives them up. */
  private asked = '';
  private readonly searches = new Set<CancellationSource>();

  constructor(private readonly deps: HistoryViewDeps) {
    const { core } = deps;
    this.rewatch();
    this.subs.push(
      core.onDidAddRepo(() => this.onRepos()),
      core.onDidRemoveRepo(() => this.onRepos()),
      deps.card.onDidChange(() => {
        const card = deps.card.current;
        if (card === undefined || cardKeyOf(card) !== this.dismissedCard) this.dismissedCard = undefined;
        this.changed();
      }),
      // A repository picked in the Repositories panel is shown unless the
      // editor's file is in another: what was shown last no longer holds.
      deps.reposInView.onDidChange(() => {
        this.lastRoot = undefined;
        this.changed();
      }),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration(HISTORY_VIEW_SECTION)) this.changed();
      }),
      vscode.window.onDidChangeActiveTextEditor(() => {
        if (this.pinnedRoot !== undefined) return;
        const shown = this.shown();
        if (shown !== undefined && shown.repo.root !== this.lastRoot) this.changed();
      }),
    );
  }

  // ---- the view --------------------------------------------------------------

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: webviewResourceRoots(this.deps.context.extensionUri),
    };
    view.webview.html = buildWebviewHtml({
      app: 'history',
      webview: view.webview,
      extensionUri: this.deps.context.extensionUri,
      title: vscode.l10n.t('History'),
    });
    const rpc = new WebviewRpcHost(view.webview, (l) => this.deps.core.output.appendLine(`[history] ${l}`));
    this.rpc = rpc;
    this.listening = false;
    this.wire(rpc);
    this.stale = false;
    this.updateDescription();
    // POST-P14ej: a click on a view's bar that only meant to close this page's menu.
    const guard = this.deps.collapseGuard;
    const forget = guard?.add(view);
    rpc.on(MENU_CLOSED_BY_BLUR_METHOD, () => {
      guard?.menuClosedByBlur(view);
    });
    view.onDidDispose(() => {
      forget?.();
      rpc.dispose();
      if (this.rpc === rpc) {
        this.rpc = undefined;
        this.listening = false;
      }
      if (this.view === view) this.view = undefined;
      this.stale = true;
    });
    view.onDidChangeVisibility(() => {
      if (!view.visible) {
        guard?.hidden(view);
        return;
      }
      rpc.rehydrate();
      if (this.stale) this.changed();
    });
  }

  /** Something the panel shows may have moved: the page is told, or, hidden, told once it shows. */
  changed(): void {
    this.updateDescription();
    if (this.view?.visible !== true || this.rpc === undefined) {
      this.stale = true;
      return;
    }
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.stale = false;
      this.rpc?.notify(HISTORY_METHODS.evtChanged);
    }, CHANGE_DEBOUNCE_MS);
  }

  /** The title bar's View Options: the page's menu, with the keyboard in it. */
  async showViewOptions(): Promise<void> {
    await this.tellFocused(HISTORY_METHODS.evtViewOptions);
  }

  /** The title bar's Filter Commits: the page's filter, with the keyboard in it. */
  async showFilter(): Promise<void> {
    await this.tellFocused(HISTORY_METHODS.evtFilter);
  }

  /** Runs a search that the page's next, different ask gives up. */
  private async search<T>(run: (token: CancelToken) => Promise<T>): Promise<T> {
    const source = new CancellationSource();
    this.searches.add(source);
    try {
      return await run(source.token);
    } finally {
      this.searches.delete(source);
      source.dispose();
    }
  }

  /** Brings the panel into view with the keyboard in it, then tells the page `method`. */
  private async tellFocused(method: string): Promise<void> {
    await vscode.commands.executeCommand(`${HistoryViewProvider.viewType}.focus`);
    if (this.listening) this.rpc?.notify(method);
    else this.pending.push(method);
  }

  private viewOptions(): HistoryViewDto {
    const config = vscode.workspace.getConfiguration(HISTORY_VIEW_SECTION);
    return readHistoryView((key) => config.get(key));
  }

  private updateDescription(): void {
    if (this.view === undefined) return;
    const shown = this.shown();
    this.view.description = shown === undefined || shown.unborn ? undefined : shown.label;
  }

  private onRepos(): void {
    this.rewatch();
    this.changed();
  }

  private rewatch(): void {
    const live = new Set(this.deps.core.repos.map((r) => r.root));
    for (const [root, sub] of [...this.watches]) {
      if (live.has(root)) continue;
      sub.dispose();
      this.watches.delete(root);
    }
    for (const repo of this.deps.core.repos) {
      if (this.watches.has(repo.root)) continue;
      this.watches.set(
        repo.root,
        repo.model.onDidChange((sections) => {
          // A file saved changes no history: only HEAD, the refs and an
          // operation's start or end (a rebase's label) do.
          if (!sections.has('head') && !sections.has('refs') && !sections.has('op')) return;
          if (sections.has('refs')) this.reader.forget(repo);
          if (this.shown()?.repo === repo) this.changed();
        }),
      );
    }
  }

  // ---- what is shown -----------------------------------------------------------

  /**
   * The repository: the one picked in the top row; else the active editor's
   * file's; else, while the editor shows something in none (a commit's diff,
   * a file elsewhere), the one shown last, so opening a diff from here keeps
   * it; else the Branches panel's (of several picked, the one shown last);
   * else the one shown last; else the first.
   */
  private chooseRepo(): RepoHandle | undefined {
    const { core } = this.deps;
    if (core.repos.length === 0) return undefined;
    if (this.pinnedRoot !== undefined) {
      const pinned = core.getRepo(this.pinnedRoot);
      if (pinned !== undefined) return pinned;
      this.pinnedRoot = undefined;
    }
    const editor = vscode.window.activeTextEditor;
    const fromEditor = editor !== undefined ? core.repoForUri(editor.document.uri) : undefined;
    if (fromEditor !== undefined) return fromEditor;
    const last = this.lastRoot !== undefined ? core.getRepo(this.lastRoot) : undefined;
    if (editor !== undefined && last !== undefined) return last;
    const picked = this.deps.reposInView.picked
      .map((root) => core.getRepo(root))
      .filter((r): r is RepoHandle => r !== undefined);
    if (picked.length > 0) return last !== undefined && picked.includes(last) ? last : picked[0];
    if (last !== undefined) return last;
    const first = sortRootsByLabel(core.repos.map((r) => r.root))[0];
    return first !== undefined ? core.getRepo(first) : undefined;
  }

  /** What the panel shows now. Public for the integration tests. */
  shown(): Shown | undefined {
    const chosen = this.chooseRepo();
    if (chosen === undefined) return undefined;
    const card = this.deps.card.current;
    if (card !== undefined && cardKeyOf(card) !== this.dismissedCard) {
      const repos = card.roots
        .map((root) => this.deps.core.getRepo(root))
        .filter((r): r is RepoHandle => r !== undefined);
      const repo = repos.find((r) => r === chosen) ?? repos[0];
      const ref = repo !== undefined ? refIn(repo, card.kind, card.name) : undefined;
      // The card of the branch checked out is that branch, nothing followed.
      if (repo !== undefined && ref !== undefined && !(ref.type === 'head' && ref.isHead)) {
        const head = currentRef(repo);
        return {
          repo,
          ref,
          kind: card.kind,
          label: ref.name,
          following: { card: cardKeyOf(card), back: head?.name ?? detachedLabel(repo) },
          unborn: false,
        };
      }
    }
    const snap = chosen.model.snapshot;
    const ref = currentRef(chosen);
    if (ref !== undefined) return { repo: chosen, ref, kind: 'local', label: ref.name, unborn: false };
    if (snap.headRef !== undefined && !snap.detached) {
      // A branch with no commit yet: for-each-ref does not list it.
      return { repo: chosen, ref: undefined, kind: 'local', label: snap.headRef, unborn: true };
    }
    return {
      repo: chosen,
      ref: undefined,
      kind: 'detached',
      label: detachedLabel(chosen),
      unborn: snap.initial || snap.headSha === undefined,
    };
  }

  private targetOf(shown: Shown, view: HistoryViewDto): HistoryTarget {
    return {
      repo: shown.repo,
      ref: shown.ref,
      pickedBase: this.pickedBase(shown.repo, shown.ref),
      hide: hiddenNames(shown.ref),
      noMerges: !view.mergeCommits,
    };
  }

  /** The answer to the page's `state`. Public for the integration tests. */
  async state(want: unknown, rawFilter?: unknown): Promise<HistoryStateDto> {
    const filter = readHistoryFilter(rawFilter);
    const { core } = this.deps;
    const now = Math.floor(Date.now() / 1000);
    const multiRepo = core.repos.length > 1;
    const shown = this.shown();
    const view = this.viewOptions();
    const empty = { now, multiRepo, view, unpushed: 0, rows: [], more: false } as const;
    if (shown === undefined) {
      return {
        ...empty,
        subject: '',
        key: '',
        label: '',
        kind: 'detached',
        message: vscode.l10n.t('No Git repository is open.'),
      };
    }
    this.lastRoot = shown.repo.root;
    const labels = repoLabels(core.repos.map((r) => r.root));
    const repo = { root: shown.repo.root, label: labels.get(shown.repo.root) ?? path.basename(shown.repo.root) };
    const subject = `${canonicalKey(shown.repo.root)}\0${shown.ref?.fullName ?? 'HEAD'}`;
    const common = {
      ...empty,
      subject,
      repo,
      label: shown.label,
      kind: shown.kind,
      ...(shown.following !== undefined ? { following: { back: shown.following.back } } : {}),
    };
    if (shown.unborn) {
      return { ...common, key: subject, message: vscode.l10n.t('No commits yet.') };
    }
    const target = this.targetOf(shown, view);
    const wanted = clampWant(want);
    const key = `${subject}\0${++this.seq}`;
    let read: HistoryRead;
    try {
      read =
        filter !== undefined
          ? await this.search((token) => this.reader.readFlat(target, wanted, filter, token))
          : target.noMerges === true
            ? await this.reader.readFlat(target, wanted)
            : await this.reader.read(target, wanted);
    } catch (err) {
      if (!(err instanceof FilterRefused)) throw err;
      return { ...common, key, flat: true, filtered: true, refused: err.message };
    }
    this.targets.set(key, { ...target, ...(read.flat !== undefined ? { plan: read.flat.plan } : {}) });
    while (this.targets.size > TARGETS_KEPT) {
      const oldest = this.targets.keys().next().value;
      if (oldest === undefined) break;
      this.targets.delete(oldest);
    }
    const snap = shown.repo.model.snapshot;
    const ref = shown.ref;
    const behind = ref?.behind ?? 0;
    const upstream = upstreamRef(target);
    return {
      ...common,
      key,
      ...(snap.headSha !== undefined ? { headSha: snap.headSha } : {}),
      // Not here yet, so not looked through: a filter leaves the line out.
      ...(filter === undefined && ref?.type === 'head' && upstream !== undefined && behind > 0
        ? { incoming: { count: behind, from: upstream.name, action: ref.isHead ? 'pull' : 'update' } }
        : {}),
      ...(read.base !== undefined
        ? { base: { name: read.base.ref.name, own: read.base.own, auto: read.base.auto } }
        : {}),
      unpushed: read.unpushed,
      rows: read.rows,
      more: read.more,
      ...(read.flat !== undefined ? { flat: true } : {}),
      ...(filter !== undefined ? { filtered: true } : {}),
      ...(read.flat?.next !== undefined ? { next: encodeCursor(read.flat.next) } : {}),
    };
  }

  // ---- the page's requests -----------------------------------------------------

  private wire(rpc: WebviewRpcHost): void {
    const targetOf = (params: unknown): Answer | undefined => {
      const key = (params as { key?: unknown } | undefined)?.key;
      return typeof key === 'string' ? this.targets.get(key) : undefined;
    };
    const shaParam = (params: unknown, name: string): string | undefined => {
      const v = (params as Record<string, unknown> | undefined)?.[name];
      return typeof v === 'string' && /^[0-9a-f]{40,64}$/u.test(v) ? v : undefined;
    };
    const none: HistoryRowsDto = { rows: [], more: false };
    const pageOf = (page: { rows: HistoryCommitDto[]; next?: FlatCursor }): HistoryRowsDto => ({
      rows: page.rows,
      more: page.next !== undefined,
      ...(page.next !== undefined ? { next: encodeCursor(page.next) } : {}),
    });

    rpc.on(HISTORY_METHODS.state, (params) => {
      if (!this.listening) {
        this.listening = true;
        for (const method of this.pending.splice(0)) rpc.notify(method);
      }
      const { want, filter } = (params ?? {}) as { want?: unknown; filter?: unknown };
      // The same ask again is a page shown again, waiting for the first's answer.
      const asked = JSON.stringify([want, filter]);
      if (asked !== this.asked) for (const source of this.searches) source.cancel();
      this.asked = asked;
      return this.state(want, filter);
    });
    rpc.on(HISTORY_METHODS.authors, async (params) => {
      const target = targetOf(params);
      return target !== undefined ? this.reader.authors(target) : [];
    });
    rpc.on(HISTORY_METHODS.setView, async (params) => {
      for (const { key, value } of historyViewWrites(params)) await writeSetting(HISTORY_VIEW_SECTION, key, value);
      return this.viewOptions();
    });
    rpc.on(HISTORY_METHODS.more, async (params) => {
      const target = targetOf(params);
      if (target?.plan !== undefined) {
        const { plan } = target;
        const at = decodeCursor((params as { next?: unknown }).next);
        if (at === undefined) return none;
        if (plan.filter === undefined) return pageOf(await this.reader.moreFlat(target, plan, at));
        return pageOf(await this.search((token) => this.reader.moreFlat(target, plan, at, token)));
      }
      const after = shaParam(params, 'after');
      return target !== undefined && after !== undefined ? this.reader.more(target, after) : none;
    });
    rpc.on(HISTORY_METHODS.merged, async (params) => {
      const target = targetOf(params);
      const raw = (params as { parents?: unknown } | undefined)?.parents;
      const parents = Array.isArray(raw)
        ? raw.filter((p): p is string => typeof p === 'string' && /^[0-9a-f]{40,64}$/u.test(p))
        : [];
      return target !== undefined && parents.length > 1 ? this.reader.merged(target, parents) : none;
    });
    rpc.on(HISTORY_METHODS.incoming, async (params) => {
      const target = targetOf(params);
      return target !== undefined ? this.reader.incoming(target) : none;
    });
    rpc.on(HISTORY_METHODS.files, async (params) => {
      const target = targetOf(params);
      const sha = shaParam(params, 'sha');
      return target !== undefined && sha !== undefined ? this.reader.files(target.repo, sha) : [];
    });
    rpc.on(HISTORY_METHODS.openFile, async (params) => {
      const p = params as Partial<HistoryOpenFileDto> | undefined;
      const target = targetOf(params);
      const sha = shaParam(params, 'sha');
      if (target === undefined || sha === undefined || typeof p?.path !== 'string' || !Array.isArray(p.files)) {
        return null;
      }
      await this.openFile(target.repo, sha, p.path, p.files, p.preserveFocus !== false);
      return null;
    });
    rpc.on(HISTORY_METHODS.run, async (params) => {
      const run = (params as { run?: HistoryRunDto } | undefined)?.run;
      if (run === undefined || typeof run !== 'object') return null;
      await this.run(run);
      return null;
    });
  }

  /** A commit's file, against the commit's parent; the diff walks on through its other files. */
  private async openFile(
    repo: RepoHandle,
    sha: string,
    filePath: string,
    files: readonly CommitFileDto[],
    preserveFocus: boolean,
  ): Promise<void> {
    const root = repo.root;
    const clean = files.filter((f): f is CommitFileDto => typeof f?.path === 'string' && typeof f.status === 'string');
    const entries: DiffEntry[] = clean.map((f) => ({
      original: makeRevUri(root, f.origPath ?? f.path, `${sha}^`),
      modified: makeRevUri(root, f.path, sha),
      title: `${path.posix.basename(f.path)} (${sha.slice(0, 7)})`,
      label: f.path,
      identical: hasIdenticalSides(f.status),
    }));
    const index = Math.max(
      0,
      clean.findIndex((f) => f.path === filePath),
    );
    const entry = entries[index];
    if (entry === undefined) return;
    const p14 = this.deps.core.debugRegistry.get('phase14') as
      | { sessions: Pick<DiffSessionRegistry, 'open'> }
      | undefined;
    if (p14 !== undefined) {
      await p14.sessions.open(entries, index, { preserveFocus });
      return;
    }
    await vscode.commands.executeCommand('vscode.diff', entry.original, entry.modified, entry.title, {
      preserveFocus,
    });
  }

  /** The page's gestures, and the title bar's. */
  async run(run: HistoryRunDto): Promise<void> {
    switch (run.type) {
      case 'back': {
        const card = this.deps.card.current;
        if (card !== undefined) this.dismissedCard = cardKeyOf(card);
        this.changed();
        return;
      }
      case 'pickRepo':
        await this.pickRepo();
        return;
      case 'pickBase':
        await this.pickBase();
        return;
      case 'incoming': {
        const shown = this.shown();
        const ref = shown?.ref;
        if (shown === undefined || ref?.type !== 'head') return;
        if (ref.isHead) await vscode.commands.executeCommand('geet.pull', shown.repo.root);
        else await vscode.commands.executeCommand('geet.branch.update', shown.repo.root, ref.name);
        return;
      }
    }
  }

  /** The title bar's Show in New Log Tab: what is shown, in a Log tab of its own. */
  async showInLog(): Promise<void> {
    const shown = this.shown();
    if (shown === undefined || shown.unborn) return;
    await vscode.commands.executeCommand('geet.branches.showInLog', shown.repo.root, shown.ref?.name ?? 'HEAD');
  }

  private async pickRepo(): Promise<void> {
    const { core } = this.deps;
    const roots = sortRootsByLabel(core.repos.map((r) => r.root));
    const labels = repoLabels(roots);
    const shown = this.shown();
    interface Item extends vscode.QuickPickItem {
      readonly root: string | undefined;
    }
    const follow: Item = {
      label: `$(file) ${vscode.l10n.t('Follow the Active Editor')}`,
      description: this.pinnedRoot === undefined ? vscode.l10n.t('current') : undefined,
      detail: vscode.l10n.t("The repository of the file you are editing"),
      root: undefined,
    };
    const items: Item[] = [
      follow,
      { label: '', kind: vscode.QuickPickItemKind.Separator, root: undefined },
      ...roots.map(
        (root): Item => ({
          label: `$(repo) ${labels.get(root) ?? path.basename(root)}`,
          description:
            this.pinnedRoot !== undefined && shown?.repo.root === root ? vscode.l10n.t('current') : undefined,
          detail: root,
          root,
        }),
      ),
    ];
    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: vscode.l10n.t('Show the history of which repository?'),
    });
    if (picked === undefined || picked.kind === vscode.QuickPickItemKind.Separator) return;
    this.pinnedRoot = picked.root;
    // A repository picked is what the panel shows, not a branch followed elsewhere.
    const card = this.deps.card.current;
    if (card !== undefined) this.dismissedCard = cardKeyOf(card);
    if (picked.root !== undefined) this.lastRoot = picked.root;
    this.changed();
  }

  private async pickBase(): Promise<void> {
    const shown = this.shown();
    if (shown === undefined || shown.unborn) return;
    const { repo, ref } = shown;
    const picked = this.pickedBase(repo, ref);
    const auto = await this.reader.baseOf({ repo, ref, pickedBase: undefined });
    interface Item extends vscode.QuickPickItem {
      readonly base: string | undefined;
    }
    const current = vscode.l10n.t('current');
    const items: Item[] = [
      {
        label: `$(sparkle) ${vscode.l10n.t('Automatic')}`,
        description: [
          auto !== undefined ? auto.ref.name : vscode.l10n.t('none: this is the main branch'),
          ...(picked === undefined ? [current] : []),
        ].join(' · '),
        detail: vscode.l10n.t('The branch it was made from, else the main branch'),
        base: undefined,
      },
    ];
    const refs = repo.model.snapshot.refs.filter((r) => r.fullName !== ref?.fullName && r.symrefTarget === undefined);
    const add = (title: string, list: readonly RefInfo[], icon: string): void => {
      if (list.length === 0) return;
      items.push({ label: title, kind: vscode.QuickPickItemKind.Separator, base: undefined });
      for (const r of list) {
        items.push({
          label: `$(${icon}) ${r.name}`,
          ...(r.fullName === picked ? { description: current } : {}),
          base: r.fullName,
        });
      }
    };
    add(vscode.l10n.t('Local'), refs.filter((r) => r.type === 'head'), 'git-branch');
    add(vscode.l10n.t('Remote'), refs.filter((r) => r.type === 'remote'), 'cloud');
    const chosen = await vscode.window.showQuickPick(items, {
      placeHolder: vscode.l10n.t("Compare '{0}' with which branch?", shown.label),
      matchOnDescription: true,
    });
    if (chosen === undefined || chosen.kind === vscode.QuickPickItemKind.Separator) return;
    await this.setPickedBase(repo, ref, chosen.base);
    this.changed();
  }

  // ---- the bases picked -----------------------------------------------------------

  private baseKey(repo: RepoHandle, ref: RefInfo | undefined): string {
    return `${canonicalKey(repo.root)}\0${ref?.fullName ?? 'HEAD'}`;
  }

  private pickedBase(repo: RepoHandle, ref: RefInfo | undefined): string | undefined {
    const all = this.deps.context.globalState.get<Record<string, unknown>>(BASES_KEY) ?? {};
    const base = all[this.baseKey(repo, ref)];
    return typeof base === 'string' ? base : undefined;
  }

  private async setPickedBase(repo: RepoHandle, ref: RefInfo | undefined, base: string | undefined): Promise<void> {
    const key = this.baseKey(repo, ref);
    const all = { ...(this.deps.context.globalState.get<Record<string, unknown>>(BASES_KEY) ?? {}) };
    delete all[key];
    if (base !== undefined) all[key] = base;
    const keys = Object.keys(all);
    for (const old of keys.slice(0, Math.max(0, keys.length - BASES_KEPT))) delete all[old];
    await this.deps.context.globalState.update(BASES_KEY, all);
  }

  dispose(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    for (const sub of this.subs) sub.dispose();
    for (const sub of this.watches.values()) sub.dispose();
    this.watches.clear();
    this.rpc?.dispose();
  }
}
