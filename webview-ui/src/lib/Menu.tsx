/**
 * Menu (P11-T1): context menus and the `>` submenus the IntelliJ branch rows
 * and tree rows need (gap analysis S3). Keyboard model per the ARIA menu
 * pattern: arrows move, Right opens a submenu, Left/Escape closes one, Escape
 * at the top level dismisses and returns focus to whatever opened the menu.
 *
 * Used where VS Code's native context menus cannot reach — inside a webview,
 * `data-vscode-context` only works for menus contributed to `webview/context`,
 * which cannot carry dynamic, per-row labels like
 * `Merge 'feature/f1-1' into 'master'`.
 *
 * A menu is drawn inside its webview and cannot leave it, so it is never
 * taller or wider than the webview: past that it scrolls, and its labels end
 * in `…` (new-way-6). A branch's menu across twenty repositories ran off the
 * foot of the sidebar, its last rows out of the pointer's reach. The arrows
 * bring the row they reach into view; a submenu whose row scrolls away closes.
 *
 * It closes as VS Code's own menus do: on a click outside it, in its webview or
 * anywhere else in VS Code, or when its webview loses focus (`useDismiss`).
 *
 * A submenu flies out beside its menu where there is room for it, and opens in
 * the menu's place where there is not, under a row that leads back
 * (POST-P14el). Pushed back over its menu, it hid the rows under the one that
 * opened it, in the sidebar all of them: a menu there is as wide as the view,
 * and the pointer could never reach them. In its menu's place it opens on a
 * click, Right or Enter; the pointer resting on its row only highlights it.
 * A fly-out opens once the pointer has rested on its row `SUBMENU_OPEN_MS`,
 * and stays `SUBMENU_CLOSE_MS` once the pointer is on another of its menu's
 * rows, so the pointer can cross them on its way to it: VS Code's own timings.
 */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { placeMenu, submenuHasRoom } from './menuPlace';
import { useDismiss } from './useDismiss';

/** How long the pointer rests on a `›` row before its submenu flies out: VS Code's. */
export const SUBMENU_OPEN_MS = 250;

/** How long a fly-out stays once the pointer is on another row of its menu: VS Code's. */
export const SUBMENU_CLOSE_MS = 750;

export type MenuItem =
  | {
      readonly kind: 'item';
      readonly id: string;
      readonly label: string;
      /** Codicon name without the `codicon-` prefix. */
      readonly icon?: string;
      /** Right-aligned shortcut hint, e.g. `Ctrl+T` or `F2`. */
      readonly accelerator?: string;
      readonly disabled?: boolean;
      readonly checked?: boolean;
      /**
       * One of a run of choices only one of which holds (View Options › Group By):
       * announced as a radio item, ticked like a checkbox.
       */
      readonly radio?: boolean;
      /** Hover text — what IntelliJ's action description says, e.g. why it is disabled. */
      readonly title?: string;
    }
  | {
      readonly kind: 'submenu';
      readonly id: string;
      readonly label: string;
      readonly icon?: string;
      readonly items: readonly MenuItem[];
      readonly disabled?: boolean;
    }
  | { readonly kind: 'separator'; readonly id: string }
  /**
   * A group's caption, IntelliJ's `Show` / `Highlight` above a run of toggles.
   * Not an item: the pointer and the arrow keys pass over it.
   */
  | { readonly kind: 'header'; readonly id: string; readonly label: string };

export interface MenuProps {
  items: readonly MenuItem[];
  /**
   * Viewport coordinates to open at. A submenu also has `flipX`, its parent's
   * left edge: with no room on the right it opens leftwards from there, as
   * VS Code's own submenus do, rather than over the row that opened it.
   */
  at: { readonly x: number; readonly y: number; readonly flipX?: number };
  onSelect: (id: string) => void;
  onClose: () => void;
  ariaLabel: string;
  /** The item the keyboard starts on, such as the choice that holds; the first enabled one otherwise. */
  activeId?: string;
  /** Internal: submenus skip the dismissal (`useDismiss`) and focus-restore handling. */
  nested?: boolean;
  /**
   * Internal (POST-P14el): a fly-out's word that it has no room beside its
   * menu (`submenuHasRoom`). It shows nothing then, and takes no focus.
   */
  onNoRoom?: () => void;
  /**
   * Internal (POST-P14el): a submenu shown in its menu's place, at least as
   * wide as the menu, under a row that leads back to `backTo`.
   */
  inPlace?: { readonly minWidth: number; readonly backTo: string };
}

/** A submenu open: beside its menu (a fly-out), or in the menu's place. */
interface OpenSubmenu {
  readonly index: number;
  /** In the menu's place, the menu hidden under it. */
  readonly inPlace: boolean;
  /**
   * Opened by a click or a key, not by the pointer resting on its row. Only
   * then, with no room beside its menu, does it open in the menu's place.
   */
  readonly pressed: boolean;
  readonly x: number;
  readonly y: number;
  readonly flipX?: number;
  readonly minWidth?: number;
}

/** The row on top of a submenu shown in its menu's place, which leads back. */
const BACK_ID = 'gt-menu:back';

function isEnabled(item: MenuItem): boolean {
  return (item.kind === 'item' || item.kind === 'submenu') && item.disabled !== true;
}

export function Menu({ items, at, onSelect, onClose, ariaLabel, activeId, nested, onNoRoom, inPlace }: MenuProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  /** The open submenu, drawn beside this menu rather than inside it. */
  const subRef = useRef<HTMLDivElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const backTo = inPlace?.backTo;
  /** In its menu's place, a submenu leads back from its top row. */
  const leadsBack = backTo !== undefined;
  const shown = useMemo<readonly MenuItem[]>(
    () =>
      backTo === undefined
        ? items
        : [{ kind: 'item', id: BACK_ID, label: ariaLabel, icon: 'chevron-left', title: `Back to ${backTo}` }, ...items],
    [items, ariaLabel, backTo],
  );
  const isBack = (index: number): boolean => leadsBack && index === 0;
  /** Where the keyboard starts: in its menu's place, on the submenu's own first item, not on the way back. */
  const firstItem = (): number => {
    const own = shown.findIndex((item, index) => isEnabled(item) && !isBack(index));
    return own >= 0 ? own : shown.findIndex(isEnabled);
  };
  const [pos, setPos] = useState(at);
  const [active, setActive] = useState<number>(() => {
    const wanted = activeId !== undefined ? shown.findIndex((i) => isEnabled(i) && i.id === activeId) : -1;
    return wanted >= 0 ? wanted : firstItem();
  });
  const [openSub, setOpenSub] = useState<OpenSubmenu | null>(null);
  /**
   * The keyboard (or the opening, on `activeId`) moved the active row: bring
   * it into view. The pointer's row is in view already, and scrolling under
   * it would close the submenu it has just opened.
   */
  const reveal = useRef(true);
  /** The rows whose submenus were found to have no room beside this menu, for these items. */
  const noRoom = useRef<{ readonly items: readonly MenuItem[]; readonly rows: Set<number> }>({
    items: shown,
    rows: new Set(),
  });
  /** A fly-out with no room beside its menu: on its way out, and taking no focus. */
  const leaving = useRef(false);
  const openTimer = useRef<{ readonly index: number; readonly id: number } | undefined>(undefined);
  const closeTimer = useRef<number | undefined>(undefined);
  const hadSub = useRef(false);

  // Focus restoration is the top-level menu's job; a submenu returns focus to
  // its parent menu simply by unmounting. Not once focus has gone elsewhere in
  // VS Code: taking it back would undo the click that closed the menu.
  useEffect(() => {
    if (nested === true) return undefined;
    restoreRef.current = document.activeElement as HTMLElement | null;
    return () => {
      if (document.hasFocus()) restoreRef.current?.focus?.();
    };
  }, [nested]);

  useLayoutEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const want = { x: at.x, y: at.y, ...(at.flipX !== undefined ? { flipX: at.flipX } : {}) };
    const size = { width: el.offsetWidth, height: el.offsetHeight };
    const view = { width: window.innerWidth, height: window.innerHeight };
    // Said before the first paint, so a fly-out without room is never seen.
    if (onNoRoom !== undefined && !submenuHasRoom(want, size, view)) {
      leaving.current = true;
      onNoRoom();
      return;
    }
    setPos(placeMenu(want, size, view));
  }, [at.x, at.y, at.flipX, shown]);

  useLayoutEffect(() => {
    if (!reveal.current) return;
    reveal.current = false;
    const host = hostRef.current;
    const row = host?.querySelector<HTMLElement>(`[data-menu-index="${active}"]`);
    if (!host || !row || host.scrollHeight <= host.clientHeight || isBack(active)) return;
    // In its menu's place, the way back stays on top, over the rows scrolled under it.
    const over = leadsBack ? (host.querySelector<HTMLElement>('.gt-menu-top')?.offsetHeight ?? 0) : 0;
    // The first row shows the menu from its top, a heading above it included.
    const top = active === firstItem() ? 0 : row.offsetTop - over;
    const bottom = row.offsetTop + row.offsetHeight;
    if (top < host.scrollTop) host.scrollTop = top;
    else if (bottom > host.scrollTop + host.clientHeight) host.scrollTop = bottom - host.clientHeight;
  }, [active, shown]);

  useEffect(() => {
    // Only while the webview has focus: taking it from an unfocused webview
    // could take it from the editor the user has just clicked.
    if (leaving.current) return;
    if (document.hasFocus()) hostRef.current?.focus();
  }, []);

  // Its submenu gone, by a key, the way back, the pointer leaving it or a
  // scroll: the keyboard is this menu's again. Once the menu is on show: in
  // its place, the submenu had it hidden.
  useLayoutEffect(() => {
    const had = hadSub.current;
    hadSub.current = openSub !== null;
    if (!had || openSub !== null || !document.hasFocus()) return;
    const focused = document.activeElement;
    if (focused === null || focused === document.body) hostRef.current?.focus();
  }, [openSub]);

  // A click elsewhere in this webview or anywhere in VS Code, or the webview
  // losing focus, closes the menu and its submenu (`useDismiss`). A press in a
  // submenu is a press in the menu: missing that, the menu closed under the
  // press, and a click never picked a submenu's item.
  useDismiss([hostRef, subRef], onClose, nested !== true);

  const cancelOpen = (): void => {
    if (openTimer.current === undefined) return;
    window.clearTimeout(openTimer.current.id);
    openTimer.current = undefined;
  };
  const cancelClose = (): void => {
    if (closeTimer.current === undefined) return;
    window.clearTimeout(closeTimer.current);
    closeTimer.current = undefined;
  };
  useEffect(
    () => () => {
      cancelOpen();
      cancelClose();
    },
    [],
  );

  const roomless = (): Set<number> => {
    if (noRoom.current.items !== shown) noRoom.current = { items: shown, rows: new Set() };
    return noRoom.current.rows;
  };

  const step = (delta: number): void => {
    if (shown.length === 0) return;
    let i = active;
    for (let n = 0; n < shown.length; n++) {
      i = (i + delta + shown.length) % shown.length;
      const item = shown[i];
      if (item && isEnabled(item)) {
        setActive(i);
        setOpenSub(null);
        return;
      }
    }
  };

  /**
   * Opens the submenu on row `index`: beside this menu, or, once found to
   * have no room there, in its place if `pressed`. The pointer resting on the
   * row of one without room only highlights it.
   */
  const openSubmenuAt = (index: number, pressed: boolean): void => {
    cancelOpen();
    cancelClose();
    const host = hostRef.current?.getBoundingClientRect();
    if (roomless().has(index)) {
      if (!pressed) return;
      setOpenSub({
        index,
        inPlace: true,
        pressed,
        x: host?.left ?? pos.x,
        y: host?.top ?? pos.y,
        minWidth: host?.width ?? 0,
      });
      return;
    }
    const row = hostRef.current?.querySelector<HTMLElement>(`[data-menu-index="${index}"]`)?.getBoundingClientRect();
    setOpenSub({
      index,
      inPlace: false,
      pressed,
      x: (host?.right ?? pos.x) - 2,
      y: row?.top ?? pos.y,
      flipX: (host?.left ?? pos.x) + 2,
    });
  };

  /** A fly-out found no room beside this menu: in its place if pressed for, gone if not. */
  const noRoomBeside = (sub: OpenSubmenu): void => {
    roomless().add(sub.index);
    if (sub.pressed) openSubmenuAt(sub.index, true);
    else setOpenSub(null);
  };

  const scheduleOpen = (index: number): void => {
    if (openTimer.current?.index === index) return;
    cancelOpen();
    const id = window.setTimeout(() => {
      openTimer.current = undefined;
      openSubmenuAt(index, false);
    }, SUBMENU_OPEN_MS);
    openTimer.current = { index, id };
  };

  const scheduleClose = (): void => {
    if (closeTimer.current !== undefined) return;
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = undefined;
      setOpenSub(null);
    }, SUBMENU_CLOSE_MS);
  };

  const activate = (index: number): void => {
    const item = shown[index];
    if (!item || !isEnabled(item)) return;
    if (isBack(index)) {
      onClose();
      return;
    }
    if (item.kind === 'submenu') {
      openSubmenuAt(index, true);
      return;
    }
    onSelect(item.id);
    onClose();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') reveal.current = true;
    switch (e.key) {
      case 'ArrowDown':
        step(1);
        break;
      case 'ArrowUp':
        step(-1);
        break;
      case 'Home':
        // In its menu's place, the submenu's own first item: the way back stays on show.
        setActive(firstItem());
        break;
      case 'End':
        for (let i = shown.length - 1; i >= 0; i--) {
          const item = shown[i];
          if (item && isEnabled(item)) {
            setActive(i);
            break;
          }
        }
        break;
      case 'ArrowRight': {
        const item = shown[active];
        if (item?.kind === 'submenu') openSubmenuAt(active, true);
        else return;
        break;
      }
      case 'ArrowLeft':
      case 'Escape':
        onClose();
        break;
      case 'Enter':
      case ' ':
        activate(active);
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const sub = openSub === null ? undefined : shown[openSub.index];

  const renderRow = (item: Extract<MenuItem, { kind: 'item' | 'submenu' }>, index: number) => {
    const isActive = index === active;
    const checkedState = item.kind === 'item' ? item.checked : undefined;
    const radio = item.kind === 'item' && item.radio === true;
    const back = isBack(index);
    return (
      <div
        key={item.id}
        role={radio ? 'menuitemradio' : checkedState === undefined ? 'menuitem' : 'menuitemcheckbox'}
        aria-checked={radio ? checkedState === true : checkedState}
        aria-disabled={item.disabled === true}
        aria-haspopup={item.kind === 'submenu' ? 'menu' : undefined}
        aria-expanded={item.kind === 'submenu' ? openSub?.index === index : undefined}
        aria-label={back ? `Back to ${backTo}` : undefined}
        data-menu-index={index}
        title={item.kind === 'item' ? item.title : undefined}
        className={`gt-menu-item${back ? ' gt-menu-back' : ''}${isActive ? ' gt-active' : ''}${item.disabled === true ? ' gt-disabled' : ''}`}
        onMouseMove={(e) => {
          // The row the pointer moved onto, not one that came under a
          // pointer standing still: the menu opened beneath it, or the
          // keyboard scrolled it. Chrome then sends a move of no distance,
          // and taking it stole the keyboard's row (new-way-6).
          if (e.movementX === 0 && e.movementY === 0) return;
          if (openSub?.index === index) {
            // Back on the row of the submenu that is open: it stays.
            cancelClose();
            if (index !== active) setActive(index);
            return;
          }
          // Another row: a fly-out goes after a while, unless the pointer
          // reaches it first, across the rows on its way.
          if (openSub !== null) scheduleClose();
          if (!isEnabled(item)) {
            cancelOpen();
            return;
          }
          if (index !== active) setActive(index);
          if (item.kind === 'submenu' && !roomless().has(index)) scheduleOpen(index);
          else cancelOpen();
        }}
        onMouseLeave={() => {
          if (openTimer.current?.index === index) cancelOpen();
        }}
        onClick={(e) => {
          // In its menu's place, a submenu opens under the pointer: the second
          // click of a double-click on its `›` row would pick what came there.
          if (leadsBack && e.detail > 1) return;
          activate(index);
        }}
      >
        <span className="gt-menu-icon" aria-hidden="true">
          {checkedState === true ? (
            <span className="codicon codicon-check" />
          ) : item.icon !== undefined ? (
            <span className={`codicon codicon-${item.icon}`} />
          ) : null}
        </span>
        <span className="gt-menu-label">{item.label}</span>
        {item.kind === 'item' && item.accelerator !== undefined ? (
          <span className="gt-menu-accel">{item.accelerator}</span>
        ) : null}
        {item.kind === 'submenu' ? (
          <span className="codicon codicon-chevron-right gt-menu-chevron" aria-hidden="true" />
        ) : null}
      </div>
    );
  };

  return (
    <>
      <div
        ref={hostRef}
        role="menu"
        aria-label={ariaLabel}
        tabIndex={-1}
        className="gt-menu"
        style={{
          left: pos.x,
          top: pos.y,
          ...(inPlace !== undefined ? { minWidth: inPlace.minWidth } : {}),
          // Under its submenu, shown in its place.
          ...(openSub?.inPlace === true ? { visibility: 'hidden' as const } : {}),
        }}
        onKeyDown={onKeyDown}
        // A submenu stands beside its row; scrolled, the row moves on without it.
        onScroll={() => {
          cancelOpen();
          setOpenSub(null);
        }}
      >
        {shown.map((item, index) => {
          if (item.kind === 'separator') {
            return <div key={item.id} role="separator" className="gt-menu-sep" />;
          }
          if (item.kind === 'header') {
            return (
              <div key={item.id} role="presentation" className="gt-menu-header">
                {item.label}
              </div>
            );
          }
          if (isBack(index)) {
            return (
              <div key={item.id} role="none" className="gt-menu-top">
                {renderRow(item, index)}
                <div role="separator" className="gt-menu-sep" />
              </div>
            );
          }
          return renderRow(item, index);
        })}
      </div>
      {openSub !== null && sub?.kind === 'submenu' ? (
        // No box of its own (each menu is fixed in place): only for `contains`,
        // and to hear the pointer reach the fly-out.
        <div
          ref={subRef}
          style={{ display: 'contents' }}
          onMouseMove={() => {
            // There: it stays, and its row stays lit.
            cancelClose();
            cancelOpen();
            if (active !== openSub.index) setActive(openSub.index);
          }}
        >
          <Menu
            key={`${openSub.index}:${openSub.inPlace ? 'in-place' : 'beside'}`}
            nested
            items={sub.items}
            at={
              openSub.inPlace
                ? { x: openSub.x, y: openSub.y }
                : { x: openSub.x, y: openSub.y, ...(openSub.flipX !== undefined ? { flipX: openSub.flipX } : {}) }
            }
            ariaLabel={sub.label}
            {...(openSub.inPlace
              ? { inPlace: { minWidth: openSub.minWidth ?? 0, backTo: ariaLabel } }
              : { onNoRoom: () => noRoomBeside(openSub) })}
            onSelect={(id) => {
              onSelect(id);
              onClose();
            }}
            onClose={() => setOpenSub(null)}
          />
        </div>
      ) : null}
    </>
  );
}
