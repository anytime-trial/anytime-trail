import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { excludeTrustParam } from './trustParam';
import { listUnaddressedReviewFindingsPage, openCaravanBookDb, noopLogger } from '@anytime-markdown/trail-caravan-book/query';
import type { UnaddressedReviewFinding } from '@anytime-markdown/trail-caravan-book/query';
import { resolveCaravanDbPath, resolveWorkspacePath } from '../dbPath';
import { workspaceFileExists } from '../workspaceFiles';
import { toLimitedResponse, type LimitedResponse } from './limitedResponse';

export const ListUnaddressedReviewFindingsInputSchema = z.object({
  workspacePath: workspacePathParam,
  exclude_trust: excludeTrustParam,
  severity: z.string().optional().describe('Filter by severity (info, warn, error)'),
  daysSinceMin: z.number().optional().describe('Only findings recorded at least N days ago'),
  target_file_path: z.string().optional().describe('Filter by file path'),
  category: z.string().optional().describe('Filter by category'),
  checklist_ref: z.string().optional().describe("Filter by checklist ref ('§14' etc., or 'none' = チェックリスト該当章なし)。log.md から取り込んだ指摘には記録が無く、指定すると 0 件になる"),
  handling: z
    .enum(['deferred', 'unrecorded'])
    .optional()
    .describe('deferred = decided to fix later; unrecorded = no handling was recorded, so it may already be fixed'),
  include_missing_files: z
    .boolean()
    .optional()
    .describe('Also return findings on files that do not exist in the workspace, e.g. moved to another repository (default false). Not needed with target_file_path'),
  limit: z.number().int().positive().optional().describe('Max results (default 50)'),
});

export type ListUnaddressedReviewFindingsInput = z.infer<typeof ListUnaddressedReviewFindingsInputSchema>;

export async function handleListUnaddressedReviewFindings(
  input: ListUnaddressedReviewFindingsInput,
): Promise<LimitedResponse<UnaddressedReviewFinding>> {
  const memHandle = await openCaravanBookDb(resolveCaravanDbPath({ workspacePath: input.workspacePath }));
  const logger = { info: noopLogger.info, error: console.error };
  try {
    const page = listUnaddressedReviewFindingsPage({
      db: memHandle.db,
      ...input,
      ...(input.include_missing_files === true ? {} : { fileExists: workspaceFileExists(resolveWorkspacePath(input.workspacePath).path) }),
      logger,
    });
    return toLimitedResponse(
      {
        ...page,
        incomplete:
          page.missingFilesExcluded > 0
            ? [{ kind: 'missing_files_excluded', unit: 'review_findings', count: page.missingFilesExcluded }]
            : [],
      },
      'review_findings',
    );
  } finally {
    memHandle.close();
  }
}
