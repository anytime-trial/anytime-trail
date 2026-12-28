import type { CaravanDbConnection } from '../db/connection/types';
import type { CaravanLogger } from '../logger';
import { sourceRef, type SourceRef } from './sourceRef';
import { packagePathCondition } from './packagePathSql';
import type { Page } from './page';
import { PathHistory, type FileExists } from './pathHistory';
import type { Trust } from './trust';
import { findingTrustSql, toTrust, trustExclusionSql } from './trustSql';

export type ReviewFindingEntry = {
  finding_id: string;
  review_id: string;
  review_title: string | null;
  reviewer: string | null;
  reviewed_at: string | null;
  category: string;
  severity: string;
  finding_text: string;
  suggestion_text: string;
  target_file_path: string | null;
  /** 指摘が属するリポジトリ。記録に無ければ null */
  target_repo: string | null;
  /** 'deferred' = 後で対応と決めた指摘。'unrecorded' = 対処の記録が無く、直し済みのこともある */
  handling: 'fixed' | 'dismissed' | 'deferred' | 'unrecorded';
  target_symbol: string | null;
  checklist_ref: string | null;
  /** 抽出元。'' = 書式準拠のパーサ、'llm:<model>' = LLM 再抽出（精度が劣る） */
  extracted_by: string;
  recorded_at: string;
  addressed_at: string | null;
  addressed_commit_sha: string | null;
  /** 出典（FR-20）: 指摘 */
  source: SourceRef;
  /** 信頼区分（FR-22）: 親レビューと抽出経路のうち弱いほう */
  trust: Trust;
};

export interface ListReviewFindingsInput {
  db: CaravanDbConnection;
  status?: 'unaddressed' | 'all';
  package?: string;
  severity?: string;
  daysSinceMin?: number;
  target_file_path?: string;
  category?: string;
  checklist_ref?: string;
  limit?: number;
  /** 除外する信頼区分（FR-22）。省略時は何も除外しない */
  exclude_trust?: readonly Trust[];
  /** 対処の状態で絞る */
  handling?: 'deferred' | 'unrecorded';
  /**
   * ファイルの実在（ワークスペースからの相対パス）。渡すと、現存しないファイルへの指摘を除く。
   * パスの無い指摘は残す。target_file_path を指定したときは除かない
   */
  fileExists?: FileExists;
  /** 現在は使わない（失敗は投げる）。既存の呼び出し側との互換のため受け取る */
  logger?: CaravanLogger;
}

/** missingFilesExcluded は、現存しないファイルへの指摘として除いた件数。total には含めない */
export type ListReviewFindingsPage = Page<ReviewFindingEntry> & { readonly missingFilesExcluded: number };

const TRUST_EXPR = findingTrustSql('r', 'rf');
const HANDLING_EXPR = `CASE
  WHEN rf.addressed_at IS NOT NULL THEN
    CASE WHEN rf.disposition = 'dismissed' THEN 'dismissed' ELSE 'fixed' END
  WHEN rf.disposition = 'deferred' THEN 'deferred'
  ELSE 'unrecorded'
END`;

export function listReviewFindings(input: ListReviewFindingsInput): ReviewFindingEntry[] {
  return listReviewFindingsPage(input).items;
}

/** listReviewFindings に、上限で切る前の件数（total）を添える（FR-21） */
export function listReviewFindingsPage(
  input: ListReviewFindingsInput,
): ListReviewFindingsPage {
  const { db, status = 'unaddressed', limit = 50 } = input;

  const conditions: string[] = [];
  if (status === 'unaddressed' || input.handling != null) conditions.push('rf.addressed_at IS NULL');
  const params: (string | number)[] = [];

  if (input.severity != null) {
    conditions.push('rf.severity = ?');
    params.push(input.severity);
  }
  if (input.daysSinceMin != null) {
    conditions.push(`rf.recorded_at <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-' || ? || ' days')`);
    params.push(input.daysSinceMin);
  }
  if (input.target_file_path != null) {
    conditions.push('rf.target_file_path = ?');
    params.push(input.target_file_path);
  }
  if (input.package != null) {
    const pkg = packagePathCondition('rf.target_file_path', input.package);
    conditions.push(pkg.sql);
    params.push(...pkg.params);
  }
  if (input.category != null) {
    conditions.push('rf.category = ?');
    params.push(input.category);
  }
  if (input.checklist_ref != null) {
    conditions.push('rf.checklist_ref = ?');
    params.push(input.checklist_ref);
  }
  if (input.handling != null) {
    conditions.push(HANDLING_EXPR + ' = ?');
    params.push(input.handling);
  }
  const exclusion = trustExclusionSql(TRUST_EXPR, input.exclude_trust);
  if (exclusion.sql !== '') {
    conditions.push(exclusion.sql.replace(/^ AND /, ''));
    params.push(...exclusion.params);
  }

  const where = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';
  const orderBy = status === 'all'
    ? 'r.reviewed_at DESC NULLS LAST, rf.review_id ASC, rf.finding_index ASC'
    : 'rf.recorded_at ASC';
  // SQL 例外は投げる。空配列に畳むと「未対処の指摘なし」と読まれ、ゲートが素通りする（FR-23）
  const rows = db.exec(
      `SELECT rf.id, rf.review_id, rf.category, rf.severity,
              rf.finding_text, rf.suggestion_text,
              rf.target_file_path, rf.target_symbol, rf.checklist_ref,
              rf.extracted_by, rf.recorded_at, ${TRUST_EXPR},
              rf.target_repo, ${HANDLING_EXPR}, r.title, r.reviewer, r.reviewed_at,
              rf.addressed_at, rf.addressed_commit_sha
       FROM caravan_review_findings rf
       LEFT JOIN caravan_reviews r ON r.id = rf.review_id
       ${where}
       ORDER BY ${orderBy}`,
      params,
    );

  const history = input.target_file_path == null && input.fileExists ? new PathHistory([], input.fileExists) : null;
  const all = (rows[0]?.values ?? []).map((row): ReviewFindingEntry => ({
    finding_id: row[0] as string,
    review_id: row[1] as string,
    review_title: row[14] as string | null,
    reviewer: row[15] as string | null,
    reviewed_at: row[16] as string | null,
    category: row[2] as string,
    severity: row[3] as string,
    finding_text: row[4] as string,
    suggestion_text: row[5] as string,
    target_file_path: row[6] as string | null,
    target_repo: row[12] as string | null,
    handling: row[13] as ReviewFindingEntry['handling'],
    target_symbol: row[7] as string | null,
    checklist_ref: row[8] as string | null,
    extracted_by: (row[9] as string | null) ?? '',
    recorded_at: row[10] as string,
    addressed_at: row[17] as string | null,
    addressed_commit_sha: row[18] as string | null,
    source: sourceRef('finding', row[0] as string),
    trust: toTrust(row[11]),
  }));
  const present = all.filter((f) => history === null || f.target_file_path === null || history.toCurrent(f.target_file_path) !== null);
  return { items: present.slice(0, limit), total: present.length, missingFilesExcluded: all.length - present.length };
}
