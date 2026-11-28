/**
 * ChangelistService (P3-T2): the IntelliJ changelist model. Invariants:
 * exactly one default list, exactly one active list, a tracked-dirty file
 * belongs to exactly one list; new dirty files land in the ACTIVE list;
 * untracked files live in the virtual "Unversioned Files" bucket until moved
 * into a real list. Membership + checkbox state persist in workspaceState
 * and reconcile against every status refresh. POST-P14dk: a change starts
 * ticked or not as `geet.commit.autoTick` says (`AutoTickMode`).
 *
 * vscode-free (storage injected) — unit-tested against a plain model.
 * Hunk-granularity moves are out of scope v1 (documented deviation).
 */
import type { RepositoryModel } from '../../core/model/repositoryModel';
import { isConflicted, isUntracked, type StatusEntry } from '../../core/model/statusEntry';
import { Emitter, type Disposable, type Event } from '../../core/util/events';
import { UNVERSIONED_GROUP_ID } from '../../shared/protocol';

export interface ChangelistStorage {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void> | void;
}

interface PersistedList {
  id: string;
  name: string;
  comment?: string;
  isDefault: boolean;
  isActive: boolean;
  files: string[];
  unchecked: string[];
}

export interface Changelist {
  id: string;
  name: string;
  comment?: string;
  isDefault: boolean;
  isActive: boolean;
  /** Repo-relative paths, present in the current status. */
  files: string[];
  /** Subset of files currently checked for commit. */
  checked: string[];
}

/**
 * POST-P14dk: `geet.commit.autoTick`, which changes start ticked for commit
 * when they appear. A tick the user changes is theirs from then on.
 * - `all`: every change, new files Git does not track yet too.
 * - `tracked`: changes to files Git tracks (a staged new file is one); new
 *   untracked files start unticked. IntelliJ's rule, Geet's until POST-P14dk.
 * - `none`, the default (POST-P14dl; `all` for one commit before it):
 *   nothing; each commit is ticked by hand.
 */
export type AutoTickMode = 'all' | 'tracked' | 'none';

export const DEFAULT_AUTO_TICK: AutoTickMode = 'none';

/** The setting's value as a mode; anything else is the default. */
export function autoTickModeOf(value: unknown): AutoTickMode {
  return value === 'all' || value === 'tracked' || value === 'none' ? value : DEFAULT_AUTO_TICK;
}

export const DEFAULT_LIST_ID = 'default';
/** One literal, shared with the webview — see protocol.UNVERSIONED_GROUP_ID. */
export const UNVERSIONED_ID: string = UNVERSIONED_GROUP_ID;

export class ChangelistService implements Disposable {
  private lists: PersistedList[] = [];
  /**
   * P11-T3: untracked files ticked for commit. Unversioned Files is a virtual
   * bucket with no PersistedList behind it, so its checkbox state lives here,
   * under its own storage key — widening the list shape would have broken every
   * already-persisted workspace. A new one starts ticked or not as
   * `geet.commit.autoTick` says (POST-P14dk; it was always unticked, as in
   * IntelliJ).
   */
  private unversionedChecked: string[] = [];
  /**
   * POST-P14dk: the untracked files whose tick has been decided, so a new one
   * is told from one the user unticked. Persisted beside the ticks: without
   * it, every reload would make each untracked file new again. One that stops
   * being untracked leaves it, and is new if it comes back.
   */
  private unversionedSeen: string[] = [];
  private readonly _onDidChange = new Emitter<void>();
  readonly onDidChange: Event<void> = this._onDidChange.event;
  private readonly modelSub: Disposable;

  /** `autoTick`: `geet.commit.autoTick` as it is now, read whenever a change appears. */
  constructor(
    private readonly model: RepositoryModel,
    private readonly storage: ChangelistStorage,
    private readonly storageKey: string,
    private readonly autoTick: () => AutoTickMode,
  ) {
    this.lists = this.load();
    this.unversionedChecked = this.storage.get<string[]>(this.unversionedKey) ?? [];
    const seen = this.storage.get<string[]>(this.unversionedSeenKey);
    this.unversionedSeen = seen ?? [];
    // No untracked files seen stored: the lists were last kept by a Geet
    // before POST-P14dk, whose rule ticked every tracked change (or by none).
    // Stored straight away, so this happens once.
    const fromBefore = seen === undefined;
    if (fromBefore) this.untickTrackedForNone();
    this.reconcile(false);
    if (fromBefore) this.persist();
    this.modelSub = model.onDidChange((sections) => {
      if (sections.has('status')) this.reconcile(true);
    });
  }

  /**
   * POST-P14dl: once, on the first start after an update from a Geet before
   * the setting. Its ticks on tracked changes were its rule's, made for the
   * user, so with `none` they go: the list starts all unticked, as the
   * setting says, not ticked on the changes from before and unticked on the
   * new ones. A tick on an untracked file was always the user's own (the rule
   * never made one), so it stays. With the other choices the ticks from before
   * are what they would start as anyway.
   */
  private untickTrackedForNone(): void {
    if (this.autoTick() !== 'none') return;
    const untracked = new Set(
      this.model.snapshot.statusEntries.filter((e) => isUntracked(e)).map((e) => e.path),
    );
    for (const list of this.lists) {
      for (const p of list.files) {
        if (!untracked.has(p) && !list.unchecked.includes(p)) list.unchecked.push(p);
      }
    }
  }

  private get unversionedKey(): string {
    return `${this.storageKey}.unversionedChecked`;
  }

  private get unversionedSeenKey(): string {
    return `${this.storageKey}.unversionedSeen`;
  }

  private load(): PersistedList[] {
    const raw = this.storage.get<PersistedList[]>(this.storageKey);
    if (Array.isArray(raw) && raw.length > 0) return raw.map((l) => ({ ...l }));
    return [
      {
        id: DEFAULT_LIST_ID,
        name: 'Changes',
        isDefault: true,
        isActive: true,
        files: [],
        unchecked: [],
      },
    ];
  }

  private persist(): void {
    void this.storage.update(this.storageKey, this.lists);
    void this.storage.update(this.unversionedKey, this.unversionedChecked);
    void this.storage.update(this.unversionedSeenKey, this.unversionedSeen);
  }

  /** Tracked, dirty, non-conflicted entries — the changelist universe. */
  private trackedDirtyPaths(): Set<string> {
    const paths = new Set<string>();
    for (const e of this.model.snapshot.statusEntries) {
      if (isUntracked(e) || e.kind === 'ignored' || isConflicted(e)) continue;
      paths.add(e.path);
    }
    return paths;
  }

  /** Untracked paths not adopted into a list. */
  unversioned(): string[] {
    const adopted = new Set(this.lists.flatMap((l) => l.files));
    return this.model.snapshot.statusEntries
      .filter((e) => isUntracked(e))
      .map((e) => e.path)
      .filter((p) => !adopted.has(p));
  }

  /** Untracked paths that WERE moved into lists (need add -N at commit). */
  isUntrackedPath(relPath: string): boolean {
    return this.model.snapshot.statusEntries.some((e) => isUntracked(e) && e.path === relPath);
  }

  statusEntry(relPath: string): StatusEntry | undefined {
    return this.model.snapshot.statusEntries.find((e) => e.path === relPath);
  }

  /**
   * Reconciliation (P3-T2 step 2): drop vanished files, adopt new tracked
   * dirty files into the active list. A new change, tracked or not, starts
   * ticked as `geet.commit.autoTick` says (POST-P14dk; tracked ones were
   * always ticked, untracked ones never).
   */
  reconcile(fire: boolean): void {
    const mode = this.autoTick();
    const universe = this.trackedDirtyPaths();
    const untracked = new Set(
      this.model.snapshot.statusEntries.filter((e) => isUntracked(e)).map((e) => e.path),
    );
    let changed = false;
    const seen = new Set<string>();
    for (const list of this.lists) {
      const before = list.files.length;
      // A file stays if still dirty-tracked, or still untracked (adopted).
      list.files = list.files.filter((p) => {
        if (seen.has(p)) return false; // exactly-one-list invariant
        const keep = universe.has(p) || untracked.has(p);
        if (keep) seen.add(p);
        return keep;
      });
      list.unchecked = list.unchecked.filter((p) => list.files.includes(p));
      if (list.files.length !== before) changed = true;
    }
    // Adopt new tracked-dirty files into the active list.
    const active = this.activeList();
    for (const p of universe) {
      if (!seen.has(p)) {
        active.files.push(p);
        if (mode === 'none') active.unchecked.push(p);
        seen.add(p);
        changed = true;
      }
    }
    // A ticked unversioned file that got committed, deleted or adopted into a
    // list is no longer ours to tick.
    const nowUnversioned = this.unversioned();
    const stillUnversioned = new Set(nowUnversioned);
    const keptTicks = this.unversionedChecked.filter((p) => stillUnversioned.has(p));
    if (keptTicks.length !== this.unversionedChecked.length) {
      this.unversionedChecked = keptTicks;
      changed = true;
    }
    // POST-P14dk: an untracked file not seen before starts as the setting says;
    // one already seen keeps the tick it has, the user's own.
    const known = new Set(this.unversionedSeen);
    const fresh = nowUnversioned.filter((p) => !known.has(p));
    if (mode === 'all') {
      const ticked = new Set(this.unversionedChecked);
      for (const p of fresh) if (!ticked.has(p)) this.unversionedChecked.push(p);
    }
    if (fresh.length > 0 || this.unversionedSeen.length !== nowUnversioned.length - fresh.length) {
      this.unversionedSeen = nowUnversioned;
      changed = true;
    }
    if (changed) {
      this.persist();
      if (fire) this._onDidChange.fire();
    }
  }

  private activeList(): PersistedList {
    return this.lists.find((l) => l.isActive) ?? (this.lists[0] as PersistedList);
  }

  getLists(): Changelist[] {
    return this.lists.map((l) => ({
      id: l.id,
      name: l.name,
      ...(l.comment !== undefined ? { comment: l.comment } : {}),
      isDefault: l.isDefault,
      isActive: l.isActive,
      files: [...l.files],
      checked: l.files.filter((f) => !l.unchecked.includes(f)),
    }));
  }

  getList(id: string): Changelist | undefined {
    return this.getLists().find((l) => l.id === id);
  }

  create(name: string, comment?: string, makeActive = false): Changelist {
    const id = `cl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const list: PersistedList = {
      id,
      name,
      ...(comment !== undefined ? { comment } : {}),
      isDefault: false,
      isActive: false,
      files: [],
      unchecked: [],
    };
    this.lists.push(list);
    if (makeActive) this.setActiveInternal(id);
    this.persist();
    this._onDidChange.fire();
    return this.getList(id) as Changelist;
  }

  rename(id: string, name: string, comment?: string): void {
    const list = this.lists.find((l) => l.id === id);
    if (!list) return;
    list.name = name;
    if (comment !== undefined) list.comment = comment;
    this.persist();
    this._onDidChange.fire();
  }

  /** Removes a list; its files move to `moveFilesTo` (default list if omitted). */
  remove(id: string, moveFilesTo?: string): void {
    const list = this.lists.find((l) => l.id === id);
    if (!list || list.isDefault) return;
    const target =
      this.lists.find((l) => l.id === moveFilesTo && l.id !== id) ??
      this.lists.find((l) => l.isDefault);
    if (target) {
      target.files.push(...list.files);
      target.unchecked.push(...list.unchecked);
    }
    const wasActive = list.isActive;
    this.lists = this.lists.filter((l) => l.id !== id);
    if (wasActive) this.setActiveInternal((this.lists.find((l) => l.isDefault) as PersistedList).id);
    this.persist();
    this._onDidChange.fire();
  }

  setActive(id: string): void {
    this.setActiveInternal(id);
    this.persist();
    this._onDidChange.fire();
  }

  private setActiveInternal(id: string): void {
    for (const l of this.lists) l.isActive = l.id === id;
    if (!this.lists.some((l) => l.isActive)) {
      (this.lists.find((l) => l.isDefault) as PersistedList).isActive = true;
    }
  }

  /**
   * Moves files (tracked or untracked) into a list, enforcing exactly-one-list.
   * A file keeps its tick across the move (POST-QA): one unticked in its old
   * list, or unticked in Unversioned Files, stays out of the commit. It used to
   * arrive ticked, so the next Commit took a file the user had left out. A file
   * no list knew yet starts as a new change in a list does: ticked, unless
   * `geet.commit.autoTick` is `none` (POST-P14dk).
   */
  moveFiles(relPaths: readonly string[], targetId: string): void {
    const target = this.lists.find((l) => l.id === targetId);
    if (!target) return;
    const unversioned = new Set(this.unversioned());
    const leftOut = new Set(
      relPaths.filter((p) => {
        const owner = this.lists.find((l) => l.files.includes(p));
        if (owner) return owner.unchecked.includes(p);
        if (unversioned.has(p)) return !this.unversionedChecked.includes(p);
        return this.autoTick() === 'none';
      }),
    );
    for (const list of this.lists) {
      if (list.id === targetId) continue;
      list.files = list.files.filter((p) => !relPaths.includes(p));
      list.unchecked = list.unchecked.filter((p) => !relPaths.includes(p));
    }
    for (const p of relPaths) {
      if (!target.files.includes(p)) target.files.push(p);
      if (leftOut.has(p) && !target.unchecked.includes(p)) target.unchecked.push(p);
    }
    // Adopted files answer to their list's checkbox now, not the unversioned one.
    this.unversionedChecked = this.unversionedChecked.filter((p) => !relPaths.includes(p));
    this.persist();
    this._onDidChange.fire();
  }

  /** Whether this path is currently ticked for commit, wherever it lives. */
  isChecked(relPath: string): boolean {
    if (this.unversionedChecked.includes(relPath)) {
      return this.unversioned().includes(relPath);
    }
    return this.lists.some((l) => l.files.includes(relPath) && !l.unchecked.includes(relPath));
  }

  /** Untracked paths ticked for commit, in status order. */
  unversionedCheckedPaths(): string[] {
    const ticked = new Set(this.unversionedChecked);
    return this.unversioned().filter((p) => ticked.has(p));
  }

  private applyChecked(relPaths: readonly string[], checked: boolean): boolean {
    let changed = false;
    const unversioned = new Set(this.unversioned());
    for (const p of relPaths) {
      if (unversioned.has(p)) {
        const at = this.unversionedChecked.indexOf(p);
        if (checked && at === -1) {
          this.unversionedChecked.push(p);
          changed = true;
        } else if (!checked && at !== -1) {
          this.unversionedChecked.splice(at, 1);
          changed = true;
        }
        continue;
      }
      for (const list of this.lists) {
        if (!list.files.includes(p)) continue;
        const idx = list.unchecked.indexOf(p);
        if (checked && idx !== -1) {
          list.unchecked.splice(idx, 1);
          changed = true;
        } else if (!checked && idx === -1) {
          list.unchecked.push(p);
          changed = true;
        }
      }
    }
    return changed;
  }

  setChecked(relPaths: readonly string[], checked: boolean): void {
    if (this.applyChecked(relPaths, checked)) {
      this.persist();
      this._onDidChange.fire();
    }
  }

  /**
   * POST-P14dk: `geet.commit.autoTick` changed. Every change listed now is
   * ticked as it says, as if each had just appeared, so the new choice shows at
   * once; the ticks the user had set give way to it. An untracked file moved
   * into a list counts as untracked: Git does not track it until the commit.
   */
  retick(): void {
    const mode = this.autoTick();
    const untracked = new Set(
      this.model.snapshot.statusEntries.filter((e) => isUntracked(e)).map((e) => e.path),
    );
    for (const list of this.lists) {
      list.unchecked = list.files.filter((p) => mode === 'none' || (mode === 'tracked' && untracked.has(p)));
    }
    const unversioned = this.unversioned();
    this.unversionedChecked = mode === 'all' ? unversioned : [];
    this.unversionedSeen = unversioned;
    this.persist();
    this._onDidChange.fire();
  }

  setListChecked(id: string, checked: boolean): void {
    if (id === UNVERSIONED_ID) {
      this.unversionedChecked = checked ? this.unversioned() : [];
      this.persist();
      this._onDidChange.fire();
      return;
    }
    const list = this.lists.find((l) => l.id === id);
    if (!list) return;
    list.unchecked = checked ? [] : [...list.files];
    this.persist();
    this._onDidChange.fire();
  }

  listOf(relPath: string): Changelist | undefined {
    const owner = this.lists.find((l) => l.files.includes(relPath));
    return owner ? this.getList(owner.id) : undefined;
  }

  dispose(): void {
    this.modelSub.dispose();
    this._onDidChange.dispose();
  }
}
