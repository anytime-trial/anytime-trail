import type { CaravanDbConnection } from '../db/connection/types';
import type { CaravanLogger } from '../logger';
import { escapeLike } from './likeSql';
import { sourceRef, type SourceRef } from './sourceRef';
import { totalOf, type Page } from './page';
import { isTrustExcluded, type Trust } from './trust';

export type BugHistoryEntry = {
  bug_fix_id: string;
  commit_sha: string;
  package: string;
  category: string;
  subject: string;
  committed_at: string;
  affected_file_paths: string[];
  introduced_commit_sha: string | null;
  why?: string | null;
  recurrence?: {
    same_file_bug_count: number;
    same_category_count: number;
  };
  /** 出典（FR-20）: 修正コミット */
  source: SourceRef;
  /** 信頼区分（FR-22）: 修正コミットは一次記録 */
  trust: Trust;
};

const WHY_MAX_CHARS = 500;
const AFFECTED_PATHS_SQL = 'CASE WHEN json_valid(bf.affected_file_paths_json) THEN bf.affected_file_paths_json END';

export interface GetBugHistoryInput {
  db: CaravanDbConnection;
  package?: string;
  file_path?: string;
  category?: string;
  commit_sha?: string;
  query?: string;
  detail?: 'summary' | 'full';
  limit?: number;
  /** 除外する信頼区分（FR-22）。省略時は何も除外しない */
  exclude_trust?: readonly Trust[];
  logger: CaravanLogger;
}

export function getBugHistory(input: GetBugHistoryInput): BugHistoryEntry[] {
  return getBugHistoryPage(input).items;
}

/** getBugHistory に、上限で切る前の件数（total）を添える（FR-21） */
export function getBugHistoryPage(input: GetBugHistoryInput): Page<BugHistoryEntry> {
  const { db, logger } = input;
  const full = input.detail === 'full';
  const limit = input.limit ?? (full ? 3 : 20);
  // 修正コミットはすべて primary。primary を除外したら返す項目は無い
  if (isTrustExcluded('primary', input.exclude_trust)) return { items: [], total: 0 };

  const conditions: string[] = [];
  const params: (string | number)[] = [];
  if (input.package != null) {
    conditions.push('bf.package = ?');
    params.push(input.package);
  }
  if (input.category != null) {
    conditions.push('bf.category = ?');
    params.push(input.category);
  }
  if (input.file_path != null) {
    let end = input.file_path.length;
    while (end > 0 && input.file_path[end - 1] === '/') end--;
    const filePath = input.file_path.slice(0, end);
    conditions.push(String.raw`EXISTS (
      SELECT 1 FROM json_each(${AFFECTED_PATHS_SQL}) je
      WHERE je.value = ? OR je.value LIKE ? ESCAPE '\'
    )`);
    params.push(filePath, `${escapeLike(filePath)}/%`);
  }
  if (input.commit_sha != null) {
    conditions.push(String.raw`bf.commit_sha LIKE ? ESCAPE '\'`);
    params.push(`${escapeLike(input.commit_sha)}%`);
  }
  for (const token of input.query?.match(/\S+/g) ?? []) {
    conditions.push(String.raw`bf.subject_summary LIKE ? ESCAPE '\'`);
    params.push(`%${escapeLike(token)}%`);
  }

  const where = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';
  // SQL 例外は投げる。空配列に畳むと「バグ履歴なし」と読まれる（FR-23）。
  const rows = db.exec(
    `SELECT bf.id, bf.commit_sha, bf.package, bf.category,
            bf.subject_summary, bf.committed_at,
            bf.affected_file_paths_json, bf.introduced_commit_sha,
            ${full ? 'bf.body_excerpt,' : ''}
            COUNT(*) OVER () AS total
     FROM caravan_bug_fixes bf
     ${where}
     ORDER BY bf.committed_at DESC
     LIMIT ?`,
    [...params, limit],
  );

  const items = (rows[0]?.values ?? []).map((row): BugHistoryEntry => {
    const bugFixId = row[0] as string;
    const commitSha = row[1] as string;
    const entry: BugHistoryEntry = {
      bug_fix_id: bugFixId,
      commit_sha: commitSha,
      package: row[2] as string,
      category: row[3] as string,
      subject: row[4] as string,
      committed_at: row[5] as string,
      affected_file_paths: parseAffectedPaths(row[6] as string, bugFixId, logger),
      introduced_commit_sha: row[7] as string | null,
      source: sourceRef('commit', commitSha),
      trust: 'primary',
    };
    if (full) {
      const body = Array.from((row[8] as string | null) ?? '');
      const excerpt = body.slice(0, WHY_MAX_CHARS).join('');
      entry.why = excerpt === '' ? null : excerpt + (body.length > WHY_MAX_CHARS ? '…' : '');
      entry.recurrence = countRecurrence(db, entry);
    }
    return entry;
  });
  return { items, total: totalOf(rows) };
}

function parseAffectedPaths(json: string, id: string, logger: CaravanLogger): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    logger.error(`[getBugHistory] affected_file_paths_json parse failed bug_fix=${id}: ${String(err)}`);
    return [];
  }
  return Array.isArray(parsed) ? parsed.filter((path): path is string => typeof path === 'string') : [];
}

function countRecurrence(db: CaravanDbConnection, entry: BugHistoryEntry): NonNullable<BugHistoryEntry['recurrence']> {
  const categoryRows = db.exec(
    'SELECT COUNT(*) FROM caravan_bug_fixes WHERE package = ? AND category = ? AND id != ?',
    [entry.package, entry.category, entry.bug_fix_id],
  );
  const paths = entry.affected_file_paths;
  let sameFileBugCount = 0;
  if (paths.length > 0) {
    const placeholders = paths.map(() => '?').join(', ');
    const fileRows = db.exec(
      `SELECT COUNT(DISTINCT bf.id)
       FROM caravan_bug_fixes bf, json_each(${AFFECTED_PATHS_SQL}) je
       WHERE bf.id != ? AND je.value IN (${placeholders})`,
      [entry.bug_fix_id, ...paths],
    );
    sameFileBugCount = Number(fileRows[0]?.values[0]?.[0] ?? 0);
  }
  return {
    same_file_bug_count: sameFileBugCount,
    same_category_count: Number(categoryRows[0]?.values[0]?.[0] ?? 0),
  };
}
