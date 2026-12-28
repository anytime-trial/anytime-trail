import type { CaravanDbConnection } from '../db/connection/types';
import { linkAddresses } from '../ingest/review/linkAddresses';
import { linkPrecedesBugs } from '../ingest/review/linkPrecedesBugs';
import { resolveReviewTargets } from '../ingest/review/resolveReviewTargets';
import { type CaravanLogger, noopLogger } from '../logger';
import { isTrailDbAttached } from '../retrieve/incomplete';

const ADDRESSES_WINDOW_DAYS = 30;
const PRECEDES_WINDOW_DAYS = 60;

export interface ReviewLinksResult {
  /** 失敗した段と、段の中で失敗した処理の数。0 でなければ、呼び出し側は取り込みを partial として記録する */
  readonly failures: number;
}

/**
 * log.md から取り込んだ指摘に、activity.db とバグ修正の情報を結び付ける（spec 31.trail/24 §8）。
 *
 * 1. ワークスペースと、対象のリポジトリを解決する
 * 2. コミットの決まっていない指摘を、対象のファイルを変えたコミットと照合する（解決の後。target_repo を照合に使うため）
 * 3. 指摘の後に同じ箇所で起きたバグ修正へ、`precedes` の辺を張る
 *
 * 1 段の失敗で他の段は止めない。
 */
export function runReviewLinks(input: { db: CaravanDbConnection; logger?: CaravanLogger }): ReviewLinksResult {
  const { db } = input;
  const logger = input.logger ?? noopLogger;
  if (!isTrailDbAttached(db)) {
    logger.info('[review-links] activity.db が接続されていないため、指摘とコミット・バグ修正の結び付けを行いません');
    return { failures: 0 };
  }
  const warnLogger = { warn: (msg: string): void => logger.info(msg) };
  let failures = 0;
  const step = (name: string, run: () => { readonly failures: number }): void => {
    try {
      const result = run();
      failures += result.failures;
      logger.info(`[review-links] ${name}: ${JSON.stringify(result)}`);
      if (result.failures > 0) logger.error(`[review-links] ${name}: ${result.failures} 件の処理に失敗しました`);
    } catch (err) {
      failures += 1;
      logger.error(`[review-links] ${name} failed`, err);
    }
  };
  step('resolveReviewTargets', () => resolveReviewTargets({ db, logger }));
  step('linkAddresses', () => linkAddresses({ db, windowDays: ADDRESSES_WINDOW_DAYS, logger: warnLogger }));
  step('linkPrecedesBugs', () => linkPrecedesBugs({ db, windowDays: PRECEDES_WINDOW_DAYS, logger: warnLogger }));
  return { failures };
}
