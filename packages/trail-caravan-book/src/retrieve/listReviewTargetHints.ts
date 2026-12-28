import type { CaravanDbConnection } from '../db/connection/types';
import type { CaravanLogger } from '../logger';
import { capSources, sourceRef, type CappedSources, type SourceRef } from './sourceRef';
import type { Page } from './page';
import { truncateDetail, type IncompleteReason } from './incomplete';
import { isTrustExcluded, type Trust } from './trust';

export type ReviewTargetHint = {
  target_ref: string;
  priority: 'high';
  reason: string;
  /**
   * 信頼区分（FR-22）。候補の根拠（修正コミット）は機械が書いた記録なので primary
   */
  trust: Trust;
} & CappedSources;

const REASON = 'regression fix in last 30 days';

// 時刻比較は strftime('%Y-%m-%dT%H:%M:%SZ', ...) で ISO 8601 の閾値を作る（列は T/Z 付きで
// 格納されるため datetime() の 'YYYY-MM-DD HH:MM:SS' とは比較できない）。閾値にミリ秒が
// 付かないため、境界の 1 秒内にあるミリ秒付きの行は文字列比較で「小さい」と判定され得る
// （'.' < 'Z'）。日単位の窓では影響が無いため、既知の不精度として許容する。
export interface ListReviewTargetHintsInput {
  db: CaravanDbConnection;
  limit?: number;
  /** 除外する信頼区分（FR-22）。省略時は何も除外しない */
  exclude_trust?: readonly Trust[];
  logger: CaravanLogger;
}

/**
 * 候補の一覧と、上限で切る前の候補数。読めなかったときは空の一覧に incomplete（section_failed）を付け、
 * total は下限として扱う
 */
export type ReviewTargetHintsPage = Page<ReviewTargetHint> & {
  readonly total_is_lower_bound?: true;
  readonly incomplete?: IncompleteReason[];
};

export function listReviewTargetHints(input: ListReviewTargetHintsInput): ReviewTargetHint[] {
  return listReviewTargetHintsPage(input).items;
}

/**
 * listReviewTargetHints に、上限で切る前の候補数（total）を添える（FR-21）。
 * 候補は直近 30 日の回帰修正が触ったファイルで、新しいものから並ぶ
 */
export function listReviewTargetHintsPage(
  input: ListReviewTargetHintsInput,
): ReviewTargetHintsPage {
  const { db, limit: requestedLimit = 20, logger } = input;
  // 負値を slice へ素通しすると「末尾 n 件を落とした全件」が返る
  const limit = Math.max(0, Math.floor(requestedLimit));
  if (isTrustExcluded('primary', input.exclude_trust)) return { items: [], total: 0 };
  // ファイルごとに、挙げる根拠のコミットを集める。Map は挿入順なので新しい順が保たれる
  const refsByFile = new Map<string, SourceRef[]>();
  // category を絞らないと通常の fix コミットまで入り、仕様（trail-caravan-book.ja.md §6.5.2
  // 「直近 30 日に regression fix が発生した file」）から外れて数百件に膨らむ。
  try {
    const rows = db.exec(
      `SELECT DISTINCT je.value, bf.commit_sha
       FROM caravan_bug_fixes bf, json_each(bf.affected_file_paths_json) je
       WHERE bf.category = 'regression'
         AND bf.committed_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-30 days')
       ORDER BY bf.committed_at DESC`,
    );
    for (const row of rows[0]?.values ?? []) {
      const file = row[0] as string;
      if (!file) continue;
      const refs = refsByFile.get(file) ?? [];
      refs.push(sourceRef('commit', row[1] as string));
      refsByFile.set(file, refs);
    }
  } catch (err) {
    // 黙って空にすると候補が「無い」と読まれるので、section_failed で申告する（FR-23）
    logger.error(`[listReviewTargetHints] regression_fixes query failed: ${String(err)}, Stack: ${err instanceof Error ? err.stack : ''}`);
    return {
      items: [],
      total: 0,
      total_is_lower_bound: true,
      incomplete: [{ kind: 'section_failed', sections: ['regression_fixes'], detail: truncateDetail(`regression_fixes: ${String(err)}`) }],
    };
  }

  const items = [...refsByFile].slice(0, limit).map(
    ([target_ref, refs]): ReviewTargetHint => ({ target_ref, priority: 'high', reason: REASON, trust: 'primary', ...capSources(refs) }),
  );
  return { items, total: refsByFile.size };
}
