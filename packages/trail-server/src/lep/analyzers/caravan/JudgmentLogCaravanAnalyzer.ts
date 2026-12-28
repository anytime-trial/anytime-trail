import type { CaravanDbSession, ScopeResult } from '@anytime-markdown/trail-caravan-book';

import { CaravanAnalyzerBase } from './CaravanAnalyzerBase';

/**
 * 判断ログ（`<docsRoot>/records/tasks/<タスク ID>/log.md`）の取り込み（spec 31.trail/24 FR-JL-1）。
 *
 * レビュー指摘もここで取り込み、バグ修正と結び付けるので bug history の後に、drift の解決を書くので
 * drift を開き直す drift detection の**後**に走らせる。drift detection が同じ回に開き直した drift へ、古い解決を当て直さないため
 * （取り込みは開き直しの時刻と記入の時刻を比べる）。
 */
export class JudgmentLogCaravanAnalyzer extends CaravanAnalyzerBase {
  readonly id = 'JudgmentLogCaravanAnalyzer';
  readonly scopes = ['judgment_log_incremental'] as const;
  override readonly dependsOn: readonly string[] = ['BugHistoryCaravanAnalyzer', 'DriftCaravanAnalyzer'];

  protected runScope(session: CaravanDbSession): Promise<ScopeResult> {
    return session.runJudgmentLog();
  }
}
