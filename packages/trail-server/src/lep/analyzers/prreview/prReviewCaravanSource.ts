import type { CaravanDbConnection } from '@anytime-markdown/trail-caravan-book';

/**
 * PR review 系 analyzer (`PrReviewImporter` / `PrReviewFindingAnalyzer`) が caravan-book.db の
 * 取り込み済みレビューを読むための補助。
 *
 * `source_ref` の構築・分解は trail-caravan-book（ingestPrReview と同一モジュール）の
 * buildPrReviewSourceRef / parsePrReviewSourceRef を re-export する。式の実体を
 * 2 か所に持つと、ずれたときに「冪等判定が常に新規・逆引きが常に 0 件」という
 * エラーの出ない壊れ方をするため、正は書き込み側 1 か所に置く。
 */
export {
  buildPrReviewSourceRef,
  parsePrReviewSourceRef,
  type ParsedPrReviewSourceRef,
} from '@anytime-markdown/trail-caravan-book';

/**
 * `PrReviewImporter` 用: caravan_reviews.source_hash を読む
 * (source_kind='pr_comment' AND source_ref=sourceRef)。無ければ null。
 */
export function readPrReviewSourceHash(caravanDb: CaravanDbConnection, sourceRef: string): string | null {
  const result = caravanDb.exec(
    `SELECT source_hash FROM caravan_reviews WHERE source_kind='pr_comment' AND source_ref=?`,
    [sourceRef],
  );
  const row = result[0]?.values?.[0];
  return row?.[0] == null ? null : String(row[0]);
}
