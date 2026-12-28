import type { CaravanDbSession, ScopeResult } from '@anytime-markdown/trail-caravan-book';

import { CaravanAnalyzerBase } from './CaravanAnalyzerBase';

/** コードグラフ・判断コメント・コミットの理由の取り込み (code incremental)。 */
export class CodeCaravanAnalyzer extends CaravanAnalyzerBase {
  readonly id = 'CodeCaravanAnalyzer';
  readonly scopes = ['code_incremental'] as const;

  protected runScope(session: CaravanDbSession): Promise<ScopeResult> {
    return session.runCode();
  }
}
