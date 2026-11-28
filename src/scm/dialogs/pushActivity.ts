/**
 * POST-P14dj: which repositories a push is running in, so the Repositories
 * panel can say so on their rows (their push button turns into a spinner) —
 * now that a push of one repository goes straight away, with no dialog to
 * show it was taken. vscode-free.
 */
import { canonicalKey } from '../../core/repoDiscovery';
import { Emitter, type Event } from '../../core/util/events';

/** Pushes running, per repository (canonical key): one push may wait on another's queue. */
const running = new Map<string, number>();
const changed = new Emitter<void>();

/** Fires when a repository starts or stops being pushed. */
export const onDidChangePushing: Event<void> = changed.event;

export function isPushing(root: string): boolean {
  return (running.get(canonicalKey(root)) ?? 0) > 0;
}

/** Runs `push` with each of `roots` marked as being pushed, until it settles. */
export async function whilePushing<T>(roots: string | readonly string[], push: () => Promise<T>): Promise<T> {
  const keys = (typeof roots === 'string' ? [roots] : roots).map((r) => canonicalKey(r));
  if (keys.length === 0) return push();
  for (const key of keys) running.set(key, (running.get(key) ?? 0) + 1);
  changed.fire();
  try {
    return await push();
  } finally {
    for (const key of keys) {
      const left = (running.get(key) ?? 1) - 1;
      if (left > 0) running.set(key, left);
      else running.delete(key);
    }
    changed.fire();
  }
}
