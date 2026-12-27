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
   * 信頼区分（FR-22）。候補の根拠（ドリフト検出・修正コミット）はどれも機械が書いた記録なので primary。
   * ドリフトの元になった指摘の区分は問わない（候補に挙げる理由は「未解決のまま残っている」という事実のほう）
   */
  trust: Trust;
} & CappedSources;

/** 候補を組み立てる途中の形。出典は同じ理由で挙がった行から集め、最後に上限で切る（FR-20） */
type HintDraft = Pick<ReviewTargetHint, 'target_ref' | 'reason'> & { refs: SourceRef[] };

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
 * 候補の一覧と、上限で切る前の候補数。incomplete は読めなかった経路（section_failed）。
 * 読めた経路だけで数えるので、incomplete があるとき total も下限でしかない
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
 * 候補はドリフト → 回帰修正の順に、それぞれ新しいものから並ぶ
 */
export function listReviewTargetHintsPage(
  input: ListReviewTargetHintsInput,
): ReviewTargetHintsPage {
  const { db, limit: requestedLimit = 20, logger } = input;
  // 負値を slice へ素通しすると「末尾 n 件を落とした全件」が返る
  const limit = Math.max(0, Math.floor(requestedLimit));
  if (isTrustExcluded('primary', input.exclude_trust)) return { items: [], total: 0 };
  const seen = new Map<string, HintDraft>();

  // 同じファイルが先に別の理由で挙がっていれば、後の理由の出典は足さない（理由と出典を対応させる）
  function add(ref: string, reason: string, source: SourceRef) {
    const existing = seen.get(ref);
    if (existing === undefined) {
      seen.set(ref, { target_ref: ref, reason, refs: [source] });
    } else if (existing.reason === reason) {
      existing.refs.push(source);
    }
  }

  // 読めなかった経路。他の経路の候補は信用できるので、全体は投げずに section_failed で申告する（FR-23）。
  // 黙って落とすと、その経路の候補が「無い」と読まれる
  const failed: { section: string; error: string }[] = [];
  function recordFailure(section: string, err: unknown): void {
    logger.error(`[listReviewTargetHints] ${section} query failed: ${String(err)}, Stack: ${err instanceof Error ? err.stack : ''}`);
    failed.push({ section, error: String(err) });
  }

  // High: files from unresolved review_unfixed / recurring_review_finding drift events
  try {
    const driftRows = db.exec(
      `SELECT id, detail_json FROM caravan_drift_events
       WHERE drift_type IN ('review_unfixed', 'recurring_review_finding')
         AND resolved_at IS NULL
       ORDER BY detected_at DESC, id`,
    );
    for (const row of driftRows[0]?.values ?? []) {
      try {
        const detail = JSON.parse(row[1] as string);
        const ref: string | undefined = detail.target_file_path ?? detail.grouping_value;
        if (ref) add(ref, 'unresolved review finding drift', sourceRef('drift', row[0] as string));
      } catch (err) {
        logger.error(`[listReviewTargetHints] malformed detail_json drift=${String(row[0])}: ${String(err)}`);
      }
    }
  } catch (err) {
    recordFailure('review_drift', err);
  }

  // High: files with regression fixes in the last 30 days
  // category を絞らないと通常の fix コミットまで high に入り、仕様（trail-caravan-book.ja.md §6.5.2
  // 「直近 30 日に regression fix が発生した file」）から外れて high が数百件に膨らむ。
  try {
    const rows = db.exec(
      `SELECT DISTINCT je.value, bf.commit_sha
       FROM caravan_bug_fixes bf, json_each(bf.affected_file_paths_json) je
       WHERE bf.category = 'regression'
         AND bf.committed_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-30 days')
       ORDER BY bf.committed_at DESC`,
    );
    for (const row of rows[0]?.values ?? []) {
      const ref = row[0] as string;
      if (ref) add(ref, 'regression fix in last 30 days', sourceRef('commit', row[1] as string));
    }
  } catch (err) {
    recordFailure('regression_fixes', err);
  }

  // Map は挿入順なので、候補を挙げた順（ドリフト → 回帰修正）が保たれる
  const items = [...seen.values()].slice(0, limit).map(
    ({ refs, ...hint }): ReviewTargetHint => ({ ...hint, priority: 'high', trust: 'primary', ...capSources(refs) }),
  );
  // 読めなかった経路の候補数は分からないので、経路が失敗したときも total は下限
  if (failed.length === 0) return { items, total: seen.size };
  return {
    items,
    total: seen.size,
    total_is_lower_bound: true,
    incomplete: [
      {
        kind: 'section_failed',
        sections: failed.map((f) => f.section),
        detail: truncateDetail(failed.map((f) => `${f.section}: ${f.error}`).join('; ')),
      },
    ],
  };
}
