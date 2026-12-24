/**
 * POST-P14eu — the History panel's filter: one field for the words of a commit's
 * message and for its authors.
 *
 * - What is typed is looked for in the whole message; `.*` reads it as a regular
 *   expression, `Aa` minds its case.
 * - `@`, or the person's button, opens the list of authors, as `@` lists the
 *   repositories in the Branches panel's filter: what follows it narrows the list,
 *   ↑ and ↓ move in it, Enter ticks and closes, a click ticks and leaves it open.
 *   An `@` that names nobody (`@angular/core`) is a word like any other.
 * - The authors ticked stand under the field, each with its ✕, beside how many
 *   commits were found.
 * - Enter and ↓ go to the commits, Escape closes the filter.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { HistoryAuthorDto, HistoryFilterDto } from '../../../src/shared/protocol';
import { closedIfPageBlurs } from '../lib/closedByBlur';
import { mentionAt, withoutMention, type Mention } from '../lib/mention';
import { TriCheckbox } from '../lib/TriCheckbox';
import {
  AUTHOR_ROWS_MAX,
  authorRows,
  authorToggled,
  pieces,
  type AuthorRow,
  type PickedAuthor,
  type Range,
} from './filterModel';
import type { Loaded } from './model';

export interface FilterBarHandle {
  /** Takes the keyboard: with `typed`, that is typed on; without, the text is selected. */
  focus(typed?: string): void;
}

export interface FilterBarProps {
  readonly filter: HistoryFilterDto;
  /** What it opens with typed on after its text: the key that opened it. */
  readonly typed?: string;
  /** `typing`: more may follow, so the search can wait a moment. */
  readonly onChange: (patch: Partial<HistoryFilterDto>, typing: boolean) => void;
  /** A search is running. */
  readonly busy: boolean;
  /** How many commits were found; none while nothing is filtered. */
  readonly found?: string;
  /** Why git would not search for the regular expression. */
  readonly refused?: string;
  readonly authors: Loaded<readonly HistoryAuthorDto[]> | undefined;
  /** The author list opens: they are read if they are not. */
  readonly onWantAuthors: () => void;
  /** Enter, or ↓: to the commits. */
  readonly onEnter: (key: 'Enter' | 'ArrowDown') => void;
  readonly onClose: () => void;
}

const LIST_ID = 'gth-authors';
const optionId = (index: number): string => `${LIST_ID}-${index}`;

/** `text` with its matched parts marked. */
export function Marked({ text, ranges }: { text: string; ranges: readonly Range[] }) {
  if (ranges.length === 0) return <>{text}</>;
  return (
    <>
      {pieces(text, ranges).map((p, i) =>
        p.marked ? (
          <mark key={i} className="gth-match">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

function Toggle({ icon, label, on, onClick }: { icon: string; label: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      className={`gth-toggle${on ? ' gth-toggle-on' : ''}`}
      title={label}
      aria-label={label}
      aria-pressed={on}
      // The field keeps the keyboard: the typing goes on after a toggle.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      <span className={`codicon codicon-${icon}`} aria-hidden="true" />
    </button>
  );
}

export const FilterBar = forwardRef<FilterBarHandle, FilterBarProps>(function FilterBar(
  { filter, typed, onChange, busy, found, refused, authors, onWantAuthors, onEnter, onClose },
  ref,
) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  /** The field's text, an `@` being typed included; the filter's is without it. */
  const [value, setValue] = useState(filter.text);
  const [mention, setMention] = useState<Mention | undefined>(undefined);
  /** Where an `@` stands that Escape left as text. */
  const [literalAt, setLiteralAt] = useState<number | undefined>(undefined);
  const [active, setActive] = useState(0);

  const rows = useMemo<readonly AuthorRow[] | undefined>(() => {
    if (mention === undefined || mention.start === literalAt) return [];
    if (authors === undefined || authors.status === 'loading') return undefined;
    return authors.status === 'done' ? authorRows(authors.value, filter.authors, mention.query) : [];
  }, [authors, filter.authors, literalAt, mention]);
  /** The list shows: an `@` with somebody to pick, or whose names are on their way. */
  const open = rows === undefined || rows.length > 0;
  const shown = (rows ?? []).slice(0, AUTHOR_ROWS_MAX);
  const at = Math.min(active, shown.length - 1);

  const text = open && mention !== undefined ? withoutMention(value, mention).trimEnd() : value;
  const said = useRef(filter.text);
  useEffect(() => {
    if (text === said.current) return;
    said.current = text;
    onChange({ text }, true);
  }, [onChange, text]);

  /** The field reads `next`, its caret at `caret`, which is where the typing goes on. */
  const write = useCallback((next: string, caret: number) => {
    setValue(next);
    setMention(mentionAt(next, caret));
    setActive(0);
    const el = inputRef.current;
    if (el === null) return;
    el.focus();
    requestAnimationFrame(() => el.setSelectionRange(caret, caret));
  }, []);

  const typeOn = useCallback(
    (keys: string) => {
      const next = (inputRef.current?.value ?? '') + keys;
      write(next, next.length);
    },
    [write],
  );

  useImperativeHandle(
    ref,
    () => ({
      focus: (keys) => {
        if (keys !== undefined) typeOn(keys);
        else {
          inputRef.current?.focus();
          inputRef.current?.select();
        }
      },
    }),
    [typeOn],
  );

  // It opens to be typed in.
  const first = useRef(typed);
  useEffect(() => {
    if (first.current !== undefined) typeOn(first.current);
    else inputRef.current?.focus();
    first.current = undefined;
  }, [typeOn]);

  const asking = mention !== undefined && mention.start !== literalAt;
  useEffect(() => {
    if (asking) onWantAuthors();
  }, [asking, onWantAuthors]);

  // The highlighted author stays in sight as the arrows move it.
  useEffect(() => {
    listRef.current?.querySelector(`#${optionId(at)}`)?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  /** The list closes: the `@` and what followed it leave the field, which they were never part of. */
  const closeList = (): void => {
    if (mention === undefined) return;
    const next = withoutMention(value, mention).trimEnd();
    setValue(next);
    setMention(undefined);
    const el = inputRef.current;
    if (el !== null && document.activeElement === el) {
      const caret = Math.min(mention.start, next.length);
      requestAnimationFrame(() => el.setSelectionRange(caret, caret));
    }
  };

  const pick = (author: PickedAuthor): void => onChange({ authors: authorToggled(filter.authors, author) }, false);

  const read = (el: HTMLInputElement): void => {
    const next = mentionAt(el.value, el.selectionStart);
    if (next?.query !== mention?.query) setActive(0);
    if (literalAt !== undefined && el.value[literalAt] !== '@') setLiteralAt(undefined);
    setValue(el.value);
    setMention(next);
  };

  return (
    <div
      className="gth-filter"
      role="search"
      data-testid="history-filter"
      onKeyDown={(e) => {
        // From its buttons; the field answers for itself.
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className={`gth-filter-box${refused !== undefined ? ' gth-filter-refused' : ''}`}>
        <span
          className={`codicon ${busy ? 'codicon-loading gt-spin' : 'codicon-search'} gth-filter-icon`}
          aria-hidden="true"
        />
        <input
          ref={inputRef}
          className="gth-filter-input"
          type="text"
          value={value}
          placeholder="Message, or @ for authors"
          aria-label="Filter commits by message, or @ for authors"
          aria-invalid={refused !== undefined}
          spellCheck={false}
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          {...(open ? { 'aria-controls': LIST_ID } : {})}
          {...(open && at >= 0 ? { 'aria-activedescendant': optionId(at) } : {})}
          onChange={(e) => read(e.currentTarget)}
          onSelect={(e) => {
            // The caret moved without typing: what lies between the `@` and it is the query.
            const el = e.currentTarget;
            if (mention === undefined || el.value !== value) return;
            const next = mentionAt(el.value, el.selectionStart);
            if (next?.start !== mention.start) {
              if (open) closeList();
              else setMention(next);
            } else if (next.end !== mention.end) setMention(next);
          }}
          onBlur={() => {
            if (!open) return;
            // POST-P14ej: the list closed by the page losing focus, as a menu is.
            closedIfPageBlurs();
            closeList();
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (open) {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (shown.length > 0) setActive((at + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const row = shown[at];
                if (row === undefined) return;
                pick(row.author);
                closeList();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                // What was typed may be what is looked for: it stays, as words.
                if (mention!.query.trim().length === 0) closeList();
                else setLiteralAt(mention!.start);
              } else if (e.key === 'Tab') closeList();
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
              e.preventDefault();
              onEnter(e.key);
            } else if (e.key === 'Backspace' && value.length === 0 && filter.authors.length > 0) {
              e.preventDefault();
              onChange({ authors: filter.authors.slice(0, -1) }, false);
            }
          }}
        />
        <Toggle
          icon="regex"
          label="Use Regular Expression"
          on={filter.regex}
          onClick={() => onChange({ regex: !filter.regex }, false)}
        />
        <Toggle
          icon="case-sensitive"
          label="Match Case"
          on={filter.matchCase}
          onClick={() => onChange({ matchCase: !filter.matchCase }, false)}
        />
        <button
          type="button"
          className={`gth-toggle${open ? ' gth-toggle-on' : ''}`}
          title="Filter by Author (@)"
          aria-label="Filter by Author"
          aria-expanded={open}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (open) {
              closeList();
              return;
            }
            const before = value.trimEnd();
            const next = before.length > 0 ? `${before} @` : '@';
            setLiteralAt(undefined);
            write(next, next.length);
          }}
        >
          <span className="codicon codicon-person" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="gth-toggle"
          title="Close the Filter (Escape)"
          aria-label="Close the Filter"
          onClick={onClose}
        >
          <span className="codicon codicon-close" aria-hidden="true" />
        </button>
        {open ? (
          <div className="gth-authors" data-testid="history-authors">
            <div
              ref={listRef}
              id={LIST_ID}
              className="gth-authors-list"
              role="listbox"
              aria-label="Authors"
              aria-multiselectable="true"
            >
              {rows === undefined ? <div className="gth-authors-note">Loading…</div> : null}
              {shown.map((row, index) => (
                <div
                  key={row.author.name}
                  id={optionId(index)}
                  role="option"
                  aria-selected={row.ticked}
                  className={`gth-author-row${index === at ? ' gth-author-active' : ''}`}
                  title={row.author.emails.join('\n')}
                  // Down, not click: the field keeps the keyboard, so the list stays open.
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setActive(index);
                    pick(row.author);
                  }}
                  onMouseMove={() => {
                    if (index !== at) setActive(index);
                  }}
                >
                  <TriCheckbox state={row.ticked ? 'checked' : 'unchecked'} />
                  <span className="gth-author-name">
                    <Marked text={row.author.name.length > 0 ? row.author.name : row.author.emails[0]!} ranges={row.highlights} />
                  </span>
                  {row.author.me === true ? <span className="gth-author-me">you</span> : null}
                  <span className="gth-author-count">{row.author.commits}</span>
                </div>
              ))}
            </div>
            <div className="gth-authors-note gth-authors-foot">
              {rows !== undefined && rows.length > shown.length
                ? `${rows.length - shown.length} more: type to narrow`
                : 'Enter ticks and closes · Esc closes'}
            </div>
          </div>
        ) : null}
      </div>
      {filter.authors.length > 0 || found !== undefined || refused !== undefined ? (
        <div className="gth-filter-line">
          {filter.authors.map((a) => (
            <span key={a.name} className="gth-picked" title={a.emails.join('\n')}>
              <span className="gth-picked-name">{a.name.length > 0 ? a.name : a.emails[0]}</span>
              <button
                type="button"
                title={`Remove ${a.name}`}
                aria-label={`Remove ${a.name}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(a)}
              >
                <span className="codicon codicon-close" aria-hidden="true" />
              </button>
            </span>
          ))}
          <span
            className={`gth-found${refused !== undefined ? ' gth-found-refused' : ''}`}
            role="status"
            data-testid="history-found"
          >
            {refused !== undefined ? `Invalid expression: ${refused}` : (found ?? '')}
          </span>
        </div>
      ) : null}
    </div>
  );
});
