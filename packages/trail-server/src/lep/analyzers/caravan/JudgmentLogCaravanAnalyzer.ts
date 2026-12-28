import type { CaravanDbSession, ScopeResult } from '@anytime-markdown/trail-caravan-book';

import { CaravanAnalyzerBase } from './CaravanAnalyzerBase';

/**
 * 判断ログ（`<docsRoot>/records/tasks/<タスク ID>/log.md`）の取り込み（spec 31.trail/24 FR-JL-1）。
 *
 * レビュー指摘もここで取り込み、バグ修正と結び付けるので、bug history の**後**に走らせる。
 */
export class JudgmentLogCaravanAnalyzer extends CaravanAnalyzerBase {
  readonly id = 'JudgmentLogCaravanAnalyzer';
  readonly scopes = ['judgment_log_incremental'] as const;
  override readonly dependsOn: readonly string[] = ['BugHistoryCaravanAnalyzer'];

  protected runScope(session: CaravanDbSession): Promise<ScopeResult> {
    return session.runJudgmentLog();
  }
}
