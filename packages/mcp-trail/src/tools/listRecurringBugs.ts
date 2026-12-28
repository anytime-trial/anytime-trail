import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { excludeTrustParam } from './trustParam';
import {
  DEFAULT_RECURRING_BUGS_LIMIT,
  listRecurringBugsPage,
  openCaravanBookDb,
  truncationReasons,
} from '@anytime-markdown/trail-caravan-book/query';
import type { IncompleteReason, RecurringBugGroup } from '@anytime-markdown/trail-caravan-book/query';
import { resolveCaravanDbPath } from '../dbPath';
import type { LimitedResponse } from './limitedResponse';

export const ListRecurringBugsInputSchema = z.object({
  workspacePath: workspacePathParam,
  exclude_trust: excludeTrustParam,
  package: z.string().min(1).optional().describe('Folder name under packages/. Returns the files fixed repeatedly in it. Either package or file_path is required'),
  file_path: z.string().min(1).optional().describe('Filter by file path'),
  windowDays: z.number().optional().describe('Time window in days (default 90)'),
  minCount: z.number().optional().describe('Minimum occurrence count (default 2)'),
  limit: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(`Max groups, and max bug fixes listed per group (default ${DEFAULT_RECURRING_BUGS_LIMIT}); bug_count keeps the full count`),
});

export type ListRecurringBugsInput = z.infer<typeof ListRecurringBugsInputSchema>;

/**
 * グループの数か、グループ内の bugs を limit で切ったら truncated_by_limit で、数えなかったレビュー対処は
 * review_fixes_excluded で申告する（FR-21・FR-23）。
 * 条件なしの呼び出しは例外（以前は黙って空を返し「再発なし」と区別できなかった）
 */
export async function handleListRecurringBugs(input: ListRecurringBugsInput): Promise<LimitedResponse<RecurringBugGroup>> {
  if (input.package == null && input.file_path == null) {
    throw new Error('list_recurring_bugs requires package or file_path');
  }
  const memHandle = await openCaravanBookDb(resolveCaravanDbPath({ workspacePath: input.workspacePath }));
  try {
    const page = listRecurringBugsPage({ db: memHandle.db, ...input });
    const groups = page.items;
    const returned = groups.reduce((n, g) => n + g.bugs.length, 0);
    const total = groups.reduce((n, g) => n + g.bug_count, 0);
    const incomplete: IncompleteReason[] = [
      ...(page.reviewFixesExcluded > 0
        ? [{ kind: 'review_fixes_excluded' as const, unit: 'bug_fixes', count: page.reviewFixesExcluded }]
        : []),
      ...truncationReasons('bug_groups', groups.length, page.total),
      ...truncationReasons('bug_fixes', returned, total),
    ];
    return incomplete.length > 0 ? { items: groups, incomplete } : { items: groups };
  } finally {
    memHandle.close();
  }
}
