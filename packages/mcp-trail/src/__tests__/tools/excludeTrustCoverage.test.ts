import * as fs from 'fs';
import * as path from 'path';
import { excludeTrustParam } from '../../tools/trustParam';
import { GetBugHistoryInputSchema } from '../../tools/getBugHistory';
import { GetPlanContextInputSchema } from '../../tools/getPlanContext';
import { ListReviewFindingsInputSchema } from '../../tools/listReviewFindings';

/**
 * FR-22（提案 K3）: R2 の 3 本が `exclude_trust` を受け取り、取得関数まで渡すことを固定する。
 * 除外の効き方そのものは trail-caravan-book の trustOnItems.test.ts（AC-10）が確かめる。
 * ここで塞ぐのは配線の抜け（schema にはあるが server.ts の inputSchema に載らない、handler が詰め替えで落とす）。
 */
const R2_TOOLS = {
  get_plan_context: ['getPlanContext.ts', GetPlanContextInputSchema],
  get_bug_history: ['getBugHistory.ts', GetBugHistoryInputSchema],
  list_review_findings: ['listReviewFindings.ts', ListReviewFindingsInputSchema],
} as const;

const SRC_DIR = path.join(__dirname, '..', '..');
const serverText = fs.readFileSync(path.join(SRC_DIR, 'server.ts'), 'utf-8');

/** server.ts の registerTool('<name>', ...) から次の registerTool までを切り出す */
function registrationBlock(name: string): string {
  const start = serverText.indexOf(`'${name}',`);
  if (start < 0) return '';
  const next = serverText.indexOf('server.registerTool(', start);
  return serverText.slice(start, next < 0 ? undefined : next);
}

describe('exclude_trust の配線（R2 の 3 本）', () => {
  it.each(Object.entries(R2_TOOLS))('%s: schema が区分の配列を受け、未知の区分を拒否する', (_name, [, schema]) => {
    expect(schema.shape.exclude_trust.safeParse(['agent', 'external']).success).toBe(true);
    expect(schema.shape.exclude_trust.safeParse(undefined).success).toBe(true);
    expect(schema.shape.exclude_trust.safeParse(['trusted']).success).toBe(false);
  });

  it.each(Object.keys(R2_TOOLS))('%s: server.ts の inputSchema に載っている', (name) => {
    expect(registrationBlock(name)).toContain('exclude_trust:');
  });

  it.each(Object.entries(R2_TOOLS))('%s: handler が取得関数へ渡す', (_name, [file]) => {
    const text = fs.readFileSync(path.join(SRC_DIR, 'tools', file), 'utf-8');
    expect(/\.\.\.input\b/.test(text) || text.includes('exclude_trust: input.exclude_trust')).toBe(true);
  });
});
