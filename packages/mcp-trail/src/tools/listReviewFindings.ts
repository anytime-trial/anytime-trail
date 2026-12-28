import { z } from 'zod';
import { workspacePathParam } from './workspaceParam';
import { excludeTrustParam } from './trustParam';
import { listReviewFindingsPage, openCaravanBookDb, noopLogger } from '@anytime-markdown/trail-caravan-book/query';
import type { ReviewFindingEntry } from '@anytime-markdown/trail-caravan-book/query';
import { resolveCaravanDbPath, resolveWorkspacePath } from '../dbPath';
import { workspaceFileExists } from '../workspaceFiles';
import { toLimitedResponse, type LimitedResponse } from './limitedResponse';

export const ListReviewFindingsInputSchema = z.object({
  workspacePath: workspacePathParam,
  exclude_trust: excludeTrustParam,
  status: z.enum(['unaddressed', 'all']).optional().describe('Which findings to return (default unaddressed)'),
  package: z.string().min(1).optional().describe(
    'Filter by package directory name under packages/ (e.g. "mcp-trail"). Findings without a path are excluded',
  ),
  severity: z.string().optional().describe('Filter by severity (info, warn, error)'),
  daysSinceMin: z.number().optional().describe('Only findings recorded at least N days ago'),
  target_file_path: z.string().optional().describe('Filter by file path'),
  category: z.string().optional().describe('Filter by category'),
  checklist_ref: z.string().optional().describe("Filter by checklist ref ('§14' etc., or 'none' = チェックリスト該当章なし)。log.md から取り込んだ指摘には記録が無く、指定すると 0 件になる"),
  handling: z
    .enum(['deferred', 'unrecorded'])
    .optional()
    .describe('Filter unaddressed findings: deferred = decided to fix later, unrecorded = no handling was recorded and the issue may already be fixed'),
  include_missing_files: z
    .boolean()
    .optional()
    .describe('Also return findings on files that do not exist in the workspace, e.g. moved to another repository (default false). Not needed with target_file_path'),
  limit: z.number().int().positive().optional().describe('Max results (default 50)'),
});

export type ListReviewFindingsInput = z.infer<typeof ListReviewFindingsInputSchema>;

export async function handleListReviewFindings(
  input: ListReviewFindingsInput,
): Promise<LimitedResponse<ReviewFindingEntry>> {
  const memHandle = await openCaravanBookDb(resolveCaravanDbPath({ workspacePath: input.workspacePath }));
  const logger = { info: noopLogger.info, error: console.error };
  try {
    const page = listReviewFindingsPage({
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
