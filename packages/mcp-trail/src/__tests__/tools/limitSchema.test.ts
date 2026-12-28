/**
 * FR-23（mcp-trail 要件定義書）: limit=0 は該当があっても 0 行を返し、総件数も数えられないため、
 * 「空で完全な応答」に見えて打ち切りを申告できない。上限付きの R2 ツールは 1 以上の整数だけを受け付ける。
 */
import { GetBugHistoryInputSchema } from '../../tools/getBugHistory';
import { ListReviewFindingsInputSchema } from '../../tools/listReviewFindings';

const SCHEMAS = {
  get_bug_history: GetBugHistoryInputSchema,
  list_review_findings: ListReviewFindingsInputSchema,
};

describe.each(Object.entries(SCHEMAS))('%s の limit', (_name, schema) => {
  it.each([0, -1, 1.5])('%p は拒否する', (limit) => {
    expect(schema.safeParse({ limit }).success).toBe(false);
  });

  it('1 以上の整数と省略は受け付ける', () => {
    expect(schema.safeParse({ limit: 1 }).success).toBe(true);
    expect(schema.safeParse({}).success).toBe(true);
  });
});
