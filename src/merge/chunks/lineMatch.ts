/**
 * POST-P14dm · which lines two texts share, for the connected merge editor.
 *
 * `matchLines(a, b)` answers with the runs of lines the two keep in common, in
 * order. Everything between two runs is a change. It is a patience diff: lines
 * that occur exactly once on each side are the anchors (the longest run of them
 * that keeps its order on both sides), and the gaps between anchors are matched
 * the same way, until a gap has no such line left and an exact LCS settles
 * it. A gap too large for that (more than `LCS_CELL_CAP` cells) is left as
 * one change, which is still a true answer, only a coarser one.
 *
 * Why not an LCS alone: its table is the two lengths multiplied, so a long
 * file with a change near each end would be too large for it and come out as
 * one change from the first to the last. Anchors cut such a file into small
 * gaps first.
 *
 * Pure and deterministic.
 */

/** The largest gap the LCS takes: its table has this many cells at most (16 MB). */
export const LCS_CELL_CAP = 4_000_000;

/** `a[a .. a + len)` equals `b[b .. b + len)`. */
export interface LineMatch {
  a: number;
  b: number;
  len: number;
}

type Span = [aLo: number, aHi: number, bLo: number, bHi: number];

export function matchLines(a: readonly string[], b: readonly string[]): LineMatch[] {
  // Lines as numbers: one string comparison per line, then integers throughout.
  const ids = new Map<string, number>();
  const idOf = (line: string): number => {
    let id = ids.get(line);
    if (id === undefined) {
      id = ids.size;
      ids.set(line, id);
    }
    return id;
  };
  const ia = new Int32Array(a.length);
  const ib = new Int32Array(b.length);
  for (let i = 0; i < a.length; i++) ia[i] = idOf(a[i] as string);
  for (let i = 0; i < b.length; i++) ib[i] = idOf(b[i] as string);

  const found: LineMatch[] = [];
  // A stack, not recursion: a text of lines that pair off one by one would
  // otherwise nest as deep as it is long.
  const todo: Span[] = [[0, a.length, 0, b.length]];
  while (todo.length > 0) {
    let [aLo, aHi, bLo, bHi] = todo.pop() as Span;

    let head = 0;
    while (aLo + head < aHi && bLo + head < bHi && ia[aLo + head] === ib[bLo + head]) head++;
    if (head > 0) {
      found.push({ a: aLo, b: bLo, len: head });
      aLo += head;
      bLo += head;
    }
    let tail = 0;
    while (aHi - tail > aLo && bHi - tail > bLo && ia[aHi - 1 - tail] === ib[bHi - 1 - tail]) tail++;
    if (tail > 0) {
      found.push({ a: aHi - tail, b: bHi - tail, len: tail });
      aHi -= tail;
      bHi -= tail;
    }
    if (aLo === aHi || bLo === bHi) continue;

    const anchors = uniqueAnchors(ia, aLo, aHi, ib, bLo, bHi);
    if (anchors.length === 0) {
      matchByLcs(ia, aLo, aHi, ib, bLo, bHi, found);
      continue;
    }
    let pa = aLo;
    let pb = bLo;
    for (const [x, y] of anchors) {
      if (x > pa && y > pb) todo.push([pa, x, pb, y]);
      found.push({ a: x, b: y, len: 1 });
      pa = x + 1;
      pb = y + 1;
    }
    if (aHi > pa && bHi > pb) todo.push([pa, aHi, pb, bHi]);
  }

  found.sort((p, q) => p.a - q.a);
  const merged: LineMatch[] = [];
  for (const m of found) {
    const last = merged[merged.length - 1];
    if (last && last.a + last.len === m.a && last.b + last.len === m.b) last.len += m.len;
    else merged.push({ ...m });
  }
  return slideDown(merged, ia, ib);
}

/**
 * Lines added (or removed) between two runs can often be read one line higher
 * or lower: a function added after another is "its body and a closing brace"
 * or "a closing brace and its body". Every such block is moved as far down as
 * it goes, as `diff` and git do before their finer rules. For a merge this is
 * not cosmetic: the higher reading would put the new function right under the
 * last line of the one above, and a change to that line on the other side
 * would then be a conflict with it.
 */
function slideDown(matches: LineMatch[], ia: Int32Array, ib: Int32Array): LineMatch[] {
  const out: LineMatch[] = [];
  for (const next of matches) {
    const cur = { ...next };
    const prev = out[out.length - 1];
    if (prev) {
      const gapA = cur.a - (prev.a + prev.len);
      const gapB = cur.b - (prev.b + prev.len);
      if (gapA === 0 && gapB > 0) {
        // Added in `b`: while its first line is also the line below it, step down.
        while (cur.len > 0 && ib[prev.b + prev.len] === ib[cur.b]) {
          prev.len++;
          cur.a++;
          cur.b++;
          cur.len--;
        }
      } else if (gapB === 0 && gapA > 0) {
        while (cur.len > 0 && ia[prev.a + prev.len] === ia[cur.a]) {
          prev.len++;
          cur.a++;
          cur.b++;
          cur.len--;
        }
      }
    }
    if (cur.len > 0) out.push(cur);
  }
  return out;
}

/**
 * The lines found once in `a[aLo, aHi)` and once in `b[bLo, bHi)`, as the
 * longest run of them in the same order on both sides.
 */
function uniqueAnchors(
  ia: Int32Array,
  aLo: number,
  aHi: number,
  ib: Int32Array,
  bLo: number,
  bHi: number,
): Array<[number, number]> {
  // count: 1 = once, 2 = more than once; pos: where the one is.
  const inA = new Map<number, number>();
  const twiceA = new Set<number>();
  for (let i = aLo; i < aHi; i++) {
    const id = ia[i] as number;
    if (inA.has(id)) twiceA.add(id);
    else inA.set(id, i);
  }
  const inB = new Map<number, number>();
  const twiceB = new Set<number>();
  for (let j = bLo; j < bHi; j++) {
    const id = ib[j] as number;
    if (inB.has(id)) twiceB.add(id);
    else inB.set(id, j);
  }
  // In `a`'s order, each pair's place in `b`.
  const pairs: Array<[number, number]> = [];
  for (let i = aLo; i < aHi; i++) {
    const id = ia[i] as number;
    if (twiceA.has(id) || twiceB.has(id)) continue;
    const j = inB.get(id);
    if (j !== undefined) pairs.push([i, j]);
  }
  if (pairs.length <= 1) return pairs;

  // Longest increasing run of `b` places (patience sorting, O(n log n)).
  const tails: number[] = []; // tails[k]: index in `pairs` ending the best run of length k + 1
  const prev = new Int32Array(pairs.length).fill(-1);
  for (let k = 0; k < pairs.length; k++) {
    const y = (pairs[k] as [number, number])[1];
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((pairs[tails[mid] as number] as [number, number])[1] < y) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[k] = tails[lo - 1] as number;
    tails[lo] = k;
  }
  const run: Array<[number, number]> = [];
  let k = tails.length > 0 ? (tails[tails.length - 1] as number) : -1;
  while (k !== -1) {
    run.push(pairs[k] as [number, number]);
    k = prev[k] as number;
  }
  return run.reverse();
}

/**
 * No anchor left in this gap: the longest common subsequence decides, where
 * the gap is small enough for its table.
 *
 * Many subsequences are equally long when lines repeat (`}`, a blank line).
 * Among them this takes the one that pairs a line with its **first** twin on
 * either side, which is how `diff` and git read such a gap: a line that has
 * no twin ahead is dropped before one that has. The plain rule "drop from
 * `a` first" would pair `else {` with the second of two instead, and put a
 * change where a person sees none.
 */
function matchByLcs(
  ia: Int32Array,
  aLo: number,
  aHi: number,
  ib: Int32Array,
  bLo: number,
  bHi: number,
  out: LineMatch[],
): void {
  const n = aHi - aLo;
  const m = bHi - bLo;
  if (n * m > LCS_CELL_CAP) return;
  // dp[i][j]: the LCS length of a[aLo + i ..] and b[bLo + j ..].
  const width = m + 1;
  const dp = new Int32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    const row = i * width;
    const below = row + width;
    const x = ia[aLo + i];
    for (let j = m - 1; j >= 0; j--) {
      dp[row + j] =
        x === ib[bLo + j]
          ? (dp[below + j + 1] as number) + 1
          : Math.max(dp[below + j] as number, dp[row + j + 1] as number);
    }
  }
  // Where each line last occurs in the gap, to know whether a twin is still ahead.
  const lastInA = new Map<number, number>();
  for (let i = 0; i < n; i++) lastInA.set(ia[aLo + i] as number, i);
  const lastInB = new Map<number, number>();
  for (let j = 0; j < m; j++) lastInB.set(ib[bLo + j] as number, j);

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (ia[aLo + i] === ib[bLo + j]) {
      const last = out[out.length - 1];
      if (last && last.a + last.len === aLo + i && last.b + last.len === bLo + j) last.len++;
      else out.push({ a: aLo + i, b: bLo + j, len: 1 });
      i++;
      j++;
      continue;
    }
    const dropA = dp[(i + 1) * width + j] as number;
    const dropB = dp[i * width + j + 1] as number;
    if (dropA > dropB) i++;
    else if (dropB > dropA) j++;
    else if ((lastInB.get(ia[aLo + i] as number) ?? -1) < j) i++; // a's line has no twin ahead
    else if ((lastInA.get(ib[bLo + j] as number) ?? -1) < i) j++; // b's line has none
    else i++;
  }
}
