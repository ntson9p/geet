import { describe, expect, it } from 'vitest';
import { Builds } from '../../../../src/core/util/builds';

// POST-P14ed: the Branches panel fills in as a window's repositories open,
// instead of waiting for the last one; once they have, the newest build wins.

describe('Builds', () => {
  it('shows the newest build started, and drops an older one finishing late', () => {
    const b = new Builds();
    const first = b.start();
    const second = b.start();
    expect(b.show(second, false)).toBe(true);
    expect(b.show(first, false)).toBe(false);
  });

  it('drops an older build even when it finishes first, once the repositories are open', () => {
    const b = new Builds();
    const first = b.start();
    const second = b.start();
    expect(b.show(first, false)).toBe(false);
    expect(b.show(second, false)).toBe(true);
  });

  it('shows an older build while the repositories are still opening, so the view is not left empty', () => {
    const b = new Builds();
    const first = b.start();
    const second = b.start();
    const third = b.start();
    expect(b.show(first, true)).toBe(true);
    expect(b.show(second, true)).toBe(true);
    expect(b.show(third, true)).toBe(true);
  });

  it('never goes back to a build older than one already shown, while opening', () => {
    const b = new Builds();
    const first = b.start();
    const second = b.start();
    b.start();
    expect(b.show(second, true)).toBe(true);
    expect(b.show(first, true)).toBe(false);
  });

  it('shows the newest build after one shown while opening, whatever the setting then', () => {
    const b = new Builds();
    const first = b.start();
    const second = b.start();
    expect(b.show(first, true)).toBe(true);
    expect(b.show(second, false)).toBe(true);
  });

  it('shows a single build, and the next one alone, as it always did', () => {
    const b = new Builds();
    expect(b.show(b.start(), false)).toBe(true);
    expect(b.show(b.start(), false)).toBe(true);
  });
});
