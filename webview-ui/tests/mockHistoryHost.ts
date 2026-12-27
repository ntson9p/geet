/**
 * In-page mock host for the History panel (POST-P14en): answers `history/*` as
 * `src/history/historyView.ts` would, over one branch of 150 commits:
 *
 * - `feature/login` in `web`, 2 incoming from `origin/feature/login`, the
 *   first row not pushed, its base `main` 4 rows down;
 * - row 2 (`Commit 3`) a merge that brought in `Side work` and `Side start`;
 * - row 7 (`Commit 7`) has the tag `v1.0`, row 8 the branch `old-login` and its
 *   copy on origin;
 * - every commit changed `src/login.ts` and added `docs/notes.md`; of the ones it
 *   is asked about, HEAD has those in `window.__mockHistoryInHead` (numbers);
 * - a page is 100 rows; `history/more` reads on from the row named;
 * - with `view.mergeCommits` off the list is flat: the merge's two commits are in
 *   its place, and a page goes on from `next` (`at:<row>`), the first one empty,
 *   as a run of merges that brought nothing in is.
 *
 * A filter finds commits by their subject (or, row 9, its body: `Refs TOKEN-9`)
 * and author, the merge's own two included; `a(` as a regular expression is
 * refused; the authors are Ana (you), Bo and `dependabot[bot]`.
 *
 * Opt-ins, set before the page loads:
 * - `window.__mockHistory` — fields laid over the state (`multiRepo`,
 *   `following`, `message`, …); `null` takes a field away (`incoming: null`);
 * - `window.__mockHistoryTotal` — how many commits the branch has (150);
 * - `window.__mockHistorySubjects` — another subject for a row, by its number.
 *
 * `window.__historyChange(patch, total?)` lays `patch` over the state, as the
 * host's own change would, and says so (`history/changed`). A `subject` in it
 * is another branch. `window.__historyTitle(method)` is a title-bar button's
 * word (`history/viewOptions`). Every message the page posts is in
 * `window.__postedMessages`.
 */
export const mockHistoryHostScript = `
(() => {
  const NOW = 1_800_000_000;
  const S = (n) => n.toString(16).padStart(40, '0');
  const commit = (n, subject, parents, extra) => Object.assign({
    sha: S(n), parents: parents, subject: subject, author: n % 2 === 0 ? 'Bo' : 'Ana',
    authorEmail: 'dev@example.invalid', date: NOW - n * 3600,
  }, extra || {});
  let total = window.__mockHistoryTotal || 150;
  const PAIR = [{ name: 'old-login', type: 'branch', tracked: { remote: 'origin', name: 'origin/old-login' } }];
  const rowsOf = () => Array.from({ length: total }, (_, k) => {
    const n = k + 1;
    if (k === 2) return commit(n, 'Merge branch side', [S(n + 1), S(900)]);
    return commit(n, (window.__mockHistorySubjects || {})[n] || 'Commit ' + n, n === total ? [] : [S(n + 1)], k === 6 ? { refs: [{ name: 'v1.0', type: 'tag' }] } : k === 7 ? { refs: PAIR } : undefined);
  });
  const side = () => [commit(901, 'Side work', [S(900)]), commit(900, 'Side start', [S(4)], { refs: [{ name: 'side', type: 'branch' }] })];
  const AUTHORS = [
    { name: 'Ana', emails: ['dev@example.invalid'], commits: 75, me: true },
    { name: 'Bo', emails: ['dev@example.invalid'], commits: 74 },
    { name: 'dependabot[bot]', emails: ['bot@example.invalid'], commits: 1 },
  ];
  const foundBy = (f, all) => {
    const re = f.text ? new RegExp(f.regex ? f.text : f.text.replace(/[.*+?^$()|[\\]{}\\\\]/g, '\\\\$&'), f.matchCase ? '' : 'i') : /(?:)/;
    return all.flatMap((r) => (r.parents.length > 1 ? [r, ...side()] : [r]))
      .map((r) => (f.text && r.sha === S(9) ? Object.assign({}, r, { body: 'Why it was done.\\nRefs TOKEN-9' }) : r))
      .filter((r) => (re.test(r.subject) || re.test(r.body || '')) && (f.authors.length === 0 || f.authors.some((a) => a.name === r.author)));
  };
  const flatOf = (all) => all.flatMap((r) => (r.parents.length > 1 ? side() : [r]));
  let overrides = Object.assign({}, window.__mockHistory || {});
  let seq = 0;
  const SUBJECT = '/work/web\\u0000refs/heads/feature/login';
  const stateFor = (want, filter) => {
    const all = rowsOf();
    const n = Math.max(100, want || 0);
    const base = {
      subject: SUBJECT,
      now: NOW,
      view: { mergeCommits: true, branchNames: true, tagNames: true },
      repo: { root: '/work/web', label: 'web' },
      multiRepo: false,
      label: 'feature/login',
      kind: 'local',
      headSha: S(1),
      incoming: { count: 2, from: 'origin/feature/login', action: 'pull' },
      base: { name: 'main', own: 4, auto: true },
      unpushed: 1,
    };
    const s = Object.assign(base, overrides);
    s.key = s.subject + '\\u0000' + (++seq);
    if (filter) {
      delete s.incoming;
      Object.assign(s, { flat: true, filtered: true, unpushed: 0, rows: [], more: false });
      if (filter.regex && filter.text === 'a(') s.refused = 'missing closing parenthesis';
      else {
        const found = foundBy(filter, all);
        s.rows = found.slice(0, n);
        s.more = found.length > n;
        if (s.more) s.next = 'at:' + n;
        if (s.base) s.base = Object.assign({}, s.base, { own: found.filter((r) => r.date >= NOW - 4 * 3600 || r.sha === S(900) || r.sha === S(901)).length });
      }
    } else if (s.view.mergeCommits) {
      s.rows = all.slice(0, n);
      s.more = all.length > n;
    } else {
      const flat = flatOf(all);
      s.flat = true;
      s.rows = flat.slice(0, n).map((r, k) => (k < s.unpushed ? Object.assign({ unpushed: true }, r) : r));
      s.unpushed = 0;
      if (s.base) s.base = Object.assign({}, s.base, { own: s.base.own + 1 });
      s.more = flat.length > n;
      if (s.more) s.next = 'empty:' + n;
    }
    for (const k of Object.keys(s)) if (s[k] === undefined || s[k] === null) delete s[k];
    return s;
  };
  const post = (msg) => setTimeout(() => window.postMessage(msg, '*'), 3);
  const api = {
    postMessage(msg) {
      (window.__postedMessages = window.__postedMessages || []).push(msg);
      if (!msg || msg.v !== 1 || msg.kind !== 'req') return;
      const res = (result) => post({ v: 1, id: msg.id, kind: 'res', result });
      const p = msg.params || {};
      switch (msg.method) {
        case 'history/state':
          res(stateFor(p.want, p.filter));
          break;
        case 'history/more': {
          const all = rowsOf();
          if (p.next) {
            const [kind, from] = p.next.split(':');
            const flat = flatOf(all);
            if (kind === 'empty') { res({ rows: [], more: true, next: 'at:' + from }); break; }
            const end = Number(from) + 100;
            res(Object.assign({ rows: flat.slice(Number(from), end), more: end < flat.length }, end < flat.length ? { next: 'at:' + end } : {}));
            break;
          }
          const at = all.findIndex((r) => r.sha === p.after);
          const page = at === -1 ? [] : all.slice(at + 1, at + 101);
          res({ rows: page, more: at !== -1 && at + 101 < all.length });
          break;
        }
        case 'history/authors':
          res(AUTHORS);
          break;
        case 'history/merged':
          res({ rows: side(), more: false });
          break;
        case 'history/incoming':
          res({ rows: [commit(801, 'Teammate 1', [S(800)]), commit(800, 'Teammate 2', [S(2)])], more: false });
          break;
        case 'history/files':
          res([{ status: 'M', path: 'src/login.ts' }, { status: 'A', path: 'docs/notes.md' }]);
          break;
        case 'history/inHead':
          res(p.shas.filter((sha) => (window.__mockHistoryInHead || []).some((n) => S(n) === sha)));
          break;
        case 'history/setView':
          // As the host: the setting is written, and its change is heard.
          overrides = Object.assign({}, overrides, { view: Object.assign({}, stateFor(0).view, p) });
          res(overrides.view);
          changed();
          break;
        default:
          res({ ok: true });
      }
    },
    getState() { return this._s; },
    setState(s) { this._s = s; },
  };
  const changed = () => post({ v: 1, id: 'evtchanged' + (++seq), kind: 'evt', method: 'history/changed', params: {} });
  window.acquireVsCodeApi = () => api;
  window.__historyTitle = (method) => post({ v: 1, id: 'evttitle' + (++seq), kind: 'evt', method: method, params: {} });
  window.__historyChange = (patch, nextTotal) => {
    overrides = Object.assign({}, overrides, patch || {});
    if (nextTotal !== undefined) total = nextTotal;
    changed();
  };
})();
`;
