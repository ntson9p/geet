/**
 * POST-P14es — the History panel's View Options menu: the eye in its title bar,
 * as the Log's Presentation Settings. A tick is a setting, on in every branch
 * and repository. Pure, so the rows and what each changes are testable.
 */
import type { HistoryViewDto } from '../../../src/shared/protocol';

export type ViewOptionRow =
  | { readonly kind: 'header'; readonly id: string; readonly label: string }
  | {
      readonly kind: 'item';
      readonly id: keyof HistoryViewDto;
      readonly label: string;
      readonly checked: boolean;
      /** What unticking it does. */
      readonly title: string;
    };

export function viewOptionItems(view: HistoryViewDto): ViewOptionRow[] {
  return [
    { kind: 'header', id: 'show', label: 'Show' },
    {
      kind: 'item',
      id: 'mergeCommits',
      label: 'Merge Commits',
      checked: view.mergeCommits,
      title: 'Off: a merge has no row, and the commits it brought in take its place',
    },
    {
      kind: 'item',
      id: 'branchNames',
      label: 'Branch Names',
      checked: view.branchNames,
      title: 'Off: the branch icon alone, its names on hover',
    },
    {
      kind: 'item',
      id: 'tagNames',
      label: 'Tag Names',
      checked: view.tagNames,
      title: 'Off: the tag icon alone, its name on hover',
    },
  ];
}

/** What a click on row `id` changes; nothing for a row that is no option. */
export function viewOptionToggle(view: HistoryViewDto, id: string): Partial<HistoryViewDto> | undefined {
  return id in view ? { [id]: !view[id as keyof HistoryViewDto] } : undefined;
}
