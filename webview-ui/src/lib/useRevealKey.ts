/**
 * POST-P14bq, POST-P14fe — the reveal key (`Shift+Alt+R`, `⌥⌘R`, `Ctrl+Alt+R`)
 * in a list of files: the Commit window's tree, the Log's Changed Files, the
 * History panel. The keyboard's row is shown in the system's file manager.
 *
 * VS Code resolves the key while the list has the keyboard, which only the page
 * can say (`report`: VS Code clears its own `focusedView` once focus is inside a
 * webview), and asks for the row (`answer`), which only the page knows.
 * Windows' key is answered here instead and never passed on (`revealKey.ts`).
 */
import { useCallback, useEffect, useRef, type FocusEvent, type KeyboardEvent } from 'react';
import { REVEAL_KEY_METHODS, type RevealRowDto } from '../../../src/shared/protocol';
import { answersRevealAsk, isWindowsRevealChord, onWindows } from './revealKey';
import type { RpcClient } from './rpc';

const ON_WINDOWS = onWindows(navigator.userAgent);

export interface RevealKeyList {
  /** The list is on screen; in a tab behind another it is not. */
  readonly shown: boolean;
  /** Says that the list gained or lost the keyboard. */
  readonly report: (focused: boolean) => void;
  /** Shows the keyboard's row, or nothing when it stands for no file or folder. */
  readonly reveal: () => void;
}

export interface RevealKey {
  /** For the element around the list. */
  readonly listProps: {
    readonly onFocus: (e: FocusEvent<HTMLDivElement>) => void;
    readonly onBlur: (e: FocusEvent<HTMLDivElement>) => void;
    readonly onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
  };
  /** VS Code took the key: the row is shown if it was this list's. */
  readonly answer: () => void;
}

export function useRevealKey(list: RevealKeyList): RevealKey {
  // Read at event time: the listeners below outlive a render.
  const now = useRef(list);
  now.current = list;
  const focused = useRef(false);
  const box = useRef<HTMLDivElement | null>(null);
  /** When a key was last pressed in the list: the host's ask is that key's for a moment after. */
  const lastKeyAt = useRef(Number.NEGATIVE_INFINITY);

  const say = useCallback((next: boolean): void => {
    if (focused.current === next) return;
    focused.current = next;
    now.current.report(next);
  }, []);

  // A list that goes while it has the keyboard says nothing as it goes: another
  // tab over it, its rows replaced, the window left.
  const { shown } = list;
  useEffect(() => {
    if (!shown) say(false);
  }, [say, shown]);
  useEffect(() => {
    const away = (): void => say(false);
    const elsewhere = (e: globalThis.FocusEvent): void => {
      if (!(e.target instanceof Node) || box.current?.contains(e.target) !== true) say(false);
    };
    window.addEventListener('blur', away);
    // Captured, so that the list left says so before the one entered: they
    // share a context key when both are tabs of the Log.
    document.addEventListener('focusin', elsewhere, true);
    return () => {
      window.removeEventListener('blur', away);
      document.removeEventListener('focusin', elsewhere, true);
      say(false);
    };
  }, [say]);

  const answer = useCallback((): void => {
    // The key is bound only while the list has the keyboard. An ask that finds
    // it gone is still that key's if one was pressed in the list just now (Alt
    // may hand focus to the menu bar); otherwise nobody is looking.
    if (!now.current.shown || !answersRevealAsk(focused.current, lastKeyAt.current, performance.now())) return;
    now.current.reveal();
  }, []);

  const listProps = useRef<RevealKey['listProps']>({
    onFocus: (e) => {
      box.current = e.currentTarget;
      say(true);
    },
    onBlur: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) say(false);
    },
    onKeyDown: (e) => {
      lastKeyAt.current = performance.now();
      // Windows' Shift+Alt+R is answered here, never passed on: VS Code would
      // also open its Run menu (see revealKey.ts).
      if (!ON_WINDOWS || !isWindowsRevealChord(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (now.current.shown) now.current.reveal();
    },
  }).current;

  return { listProps, answer };
}

/**
 * The key for a list whose host answers `REVEAL_KEY_METHODS` (`wireRevealKey`),
 * the Log's and the History panel's. `row` is the keyboard's.
 */
export function useListRevealKey(
  rpc: RpcClient,
  shown: boolean,
  row: () => RevealRowDto | undefined,
): RevealKey['listProps'] {
  const send = (method: string, params: unknown): void => {
    void rpc.request(method, params).catch(() => undefined);
  };
  const { listProps, answer } = useRevealKey({
    shown,
    report: (focused) => send(REVEAL_KEY_METHODS.focus, { focused }),
    reveal: () => {
      const at = row();
      if (at !== undefined) send(REVEAL_KEY_METHODS.reveal, at);
    },
  });
  useEffect(() => rpc.onEvent(REVEAL_KEY_METHODS.evtPressed, answer), [answer, rpc]);
  return listProps;
}
