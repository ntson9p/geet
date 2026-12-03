/**
 * POST-P14eb — the two ends of one file's change in the log's Changed Files
 * pane: the revision the file is read from before the change and the one after
 * it, each with the path the file has there. Shared by the pane, which offers
 * an item only where its end exists, and by the host, which reads the file at
 * those revisions. Pure.
 *
 * One commit diffs against its (first) parent, as its row's diff does: an added
 * file has no "before", a deleted one no "after". Several selected commits ship
 * each file's own ends (`CommitFileDto.before` / `after`, see `zipChanges`),
 * absent where those commits added or deleted it.
 */
import type { CommitFileDto } from './protocol';

export interface ChangeRevs {
  /** The revision before the change, or undefined when the change added the file. */
  readonly before?: string;
  /** The revision after it, or undefined when the change deleted the file. */
  readonly after?: string;
  /** The file's path before the change: a renamed file's old one. */
  readonly beforePath: string;
  /** Its path after the change. */
  readonly afterPath: string;
}

/**
 * `sha` is the change set's newest commit; `aggregate` is whether the set is
 * several commits' (its `shas` present), whose files carry their own ends.
 */
export function changeRevs(file: CommitFileDto, sha: string, aggregate: boolean): ChangeRevs {
  const beforePath = file.origPath ?? file.path;
  if (aggregate) {
    return {
      ...(file.before !== undefined ? { before: file.before } : {}),
      ...(file.after !== undefined ? { after: file.after } : {}),
      beforePath,
      afterPath: file.path,
    };
  }
  const kind = file.status.charAt(0).toUpperCase();
  return {
    ...(kind !== 'A' ? { before: `${sha}^` } : {}),
    ...(kind !== 'D' ? { after: sha } : {}),
    beforePath,
    afterPath: file.path,
  };
}
