import { describe, expect, it } from 'vitest';
import {
  classifyReflogSubject,
  describeMove,
  lossMessage,
  lostWork,
  parseReflogLine,
  type LossFacts,
} from '../../../src/localHistory/reflogParse';

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);

describe('parseReflogLine', () => {
  it('parses a standard reflog line', () => {
    const line = `${OLD} ${NEW} Ada L <ada@example.com> 1767225600 +0700\treset: moving to HEAD~1`;
    expect(parseReflogLine(line)).toEqual({
      oldSha: OLD,
      newSha: NEW,
      subject: 'reset: moving to HEAD~1',
      time: 1767225600,
    });
  });

  // POST-P14dp: the entry's time, which tells a stash made with a reset from a reset alone.
  it('reads the time from the last two words before the tab, whatever the identity holds', () => {
    const line = `${OLD} ${NEW} Ada van der Berg <ada@example.com> 1795950366 -0300\tcheckout: moving from a to b`;
    expect(parseReflogLine(line)?.time).toBe(1795950366);
    expect(parseReflogLine(`${OLD} ${NEW}\tsubject`)?.time).toBeUndefined();
  });

  it('keeps tabs inside the subject intact', () => {
    const line = `${OLD} ${NEW} A <a@b> 1 +0000\tcommit: with\ttab`;
    expect(parseReflogLine(line)?.subject).toBe('commit: with\ttab');
  });

  it('accepts sha256-length hashes', () => {
    const o = 'c'.repeat(64);
    const n = 'd'.repeat(64);
    expect(parseReflogLine(`${o} ${n} A <a@b> 1 +0000\treset: moving to X`)?.oldSha).toBe(o);
  });

  it('rejects lines without a tab or with malformed hashes', () => {
    expect(parseReflogLine('')).toBeUndefined();
    expect(parseReflogLine('no tab here')).toBeUndefined();
    expect(parseReflogLine(`${OLD} nothex A <a@b> 1 +0000\tsubject`)).toBeUndefined();
    expect(parseReflogLine(`${OLD.slice(0, 39)} ${NEW} A <a@b> 1 +0000\ts`)).toBeUndefined();
    expect(parseReflogLine(`ONLYONEFIELD\tsubject`)).toBeUndefined();
  });
});

describe('classifyReflogSubject', () => {
  it('classifies reset moves', () => {
    expect(classifyReflogSubject('reset: moving to HEAD~1')).toBe('reset');
    expect(classifyReflogSubject('reset: moving to origin/main')).toBe('reset');
  });

  it('classifies checkout moves', () => {
    expect(classifyReflogSubject('checkout: moving from main to feature')).toBe(
      'checkout-forced',
    );
  });

  it('treats benign subjects as non-destructive', () => {
    expect(classifyReflogSubject('commit: fix bug')).toBeUndefined();
    expect(classifyReflogSubject('commit (amend): fix bug')).toBeUndefined();
    expect(classifyReflogSubject('pull: Fast-forward')).toBeUndefined();
    expect(classifyReflogSubject('rebase (finish): returning to refs/heads/main')).toBeUndefined();
    expect(classifyReflogSubject('')).toBeUndefined();
  });
});

// POST-P14dp: a move run outside Geet warns only when it lost work.
describe('lostWork', () => {
  const facts = (extra: Partial<LossFacts>): LossFacts => ({
    orphan: '',
    workKept: false,
    changedBefore: [],
    changedAfter: false,
    stashed: false,
    ...extra,
  });

  it('says nothing when the old commits are still held and no change was lost', () => {
    // An ordinary switch away from a branch ahead of the one switched to: it keeps its commits.
    expect(lostWork(facts({}))).toBeUndefined();
    // Changes carried over by a checkout.
    expect(lostWork(facts({ changedBefore: ['a.txt'], changedAfter: true }))).toBeUndefined();
    // `git stash`: its reset's changes are in the stash.
    expect(lostWork(facts({ changedBefore: ['a.txt'], stashed: true }))).toBeUndefined();
  });

  it('names the commit no ref holds any more', () => {
    expect(lostWork(facts({ orphan: `${OLD}\n` }))).toEqual({ commit: OLD });
  });

  it('says nothing of a commit undone with its work kept in the files (reset --soft or --mixed)', () => {
    expect(lostWork(facts({ orphan: OLD, workKept: true }))).toBeUndefined();
    // Its work kept, the changes before it gone: those are still said.
    expect(lostWork(facts({ orphan: OLD, workKept: true, changedBefore: ['a.txt'] }))).toEqual({ files: ['a.txt'] });
  });

  it('names the files whose changes are gone, no stash having taken them', () => {
    expect(lostWork(facts({ changedBefore: ['a.txt', 'b.txt'] }))).toEqual({ files: ['a.txt', 'b.txt'] });
  });

  it('names both when a move lost both', () => {
    expect(lostWork(facts({ orphan: OLD, changedBefore: ['a.txt'] }))).toEqual({ commit: OLD, files: ['a.txt'] });
  });
});

describe('describeMove', () => {
  it('says a reset and a switch in plain words, a commit id cut to seven', () => {
    expect(describeMove('reset: moving to HEAD~1')).toBe('a reset to HEAD~1');
    expect(describeMove(`reset: moving to ${OLD}`)).toBe('a reset to aaaaaaa');
    expect(describeMove('checkout: moving from main to feature')).toBe('switching from main to feature');
    expect(describeMove(`checkout: moving from ${OLD} to main`)).toBe('switching from aaaaaaa to main');
    expect(describeMove('something else')).toBe('"something else"');
  });
});

describe('lossMessage', () => {
  it('says what was lost, then the move that lost it', () => {
    expect(lossMessage({ commit: OLD }, 'reset: moving to HEAD~1', 'Fix login')).toBe(
      'Commit aaaaaaa "Fix login" is no longer on any branch, after a reset to HEAD~1.',
    );
    expect(lossMessage({ commit: OLD }, `checkout: moving from ${OLD} to main`)).toBe(
      'Commit aaaaaaa is no longer on any branch, after switching from aaaaaaa to main.',
    );
    expect(lossMessage({ files: ['src/a.ts'] }, 'reset: moving to HEAD')).toBe(
      'Uncommitted changes to src/a.ts are gone, after a reset to HEAD.',
    );
    expect(lossMessage({ files: ['a', 'b', 'c'] }, 'checkout: moving from main to feature')).toBe(
      'Uncommitted changes to 3 files are gone, after switching from main to feature.',
    );
    expect(lossMessage({ commit: OLD, files: ['a', 'b'] }, 'reset: moving to HEAD~1', 'Fix login')).toBe(
      'Commit aaaaaaa "Fix login" is no longer on any branch, and uncommitted changes to 2 files are gone, after a reset to HEAD~1.',
    );
  });

  it('never says the reflog’s own words, nor calls a move destructive', () => {
    const said = lossMessage({ commit: OLD }, 'checkout: moving from branches-sort to main');
    expect(said).not.toMatch(/moving from|destructive/u);
  });
});
