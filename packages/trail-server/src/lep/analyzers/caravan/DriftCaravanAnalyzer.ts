import type { CaravanDbSession, ScopeResult } from '@anytime-markdown/trail-caravan-book';

import { CaravanAnalyzerBase } from './CaravanAnalyzerBase';

/**
 * 多源ドリフト検出 (drift detection)。純 SQL で動く。
 *
 * `caravan_edges` (code が投入) と review/bug クラスタ結果を読むため、
 * code と bug history の後に走る必要がある (dependsOn 参照)。レビューの指摘は判断ログの取り込みが
 * drift detection の後に入れるため、前回の取り込みまでの分を読む。
 */
export class DriftCaravanAnalyzer extends CaravanAnalyzerBase {
  readonly id = 'DriftCaravanAnalyzer';
  readonly scopes = ['drift_detection'] as const;
  override readonly dependsOn: readonly string[] = [
    'CodeCaravanAnalyzer',
    'BugHistoryCaravanAnalyzer',
  ];

  protected runScope(session: CaravanDbSession): Promise<ScopeResult> {
    return session.runDrift();
  }
}
