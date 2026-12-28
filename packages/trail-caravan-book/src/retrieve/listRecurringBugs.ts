import type { CaravanDbConnection } from '../db/connection/types';
import type { CaravanLogger } from '../logger';
import { capSources, sourceRef, type CappedSources, type SourceRef } from './sourceRef';
import { isTrustExcluded, type Trust } from './trust';

export type BugFixSummary = {
  bug_fix_id: string;
  commit_sha: string;
  subject: string;
  committed_at: string;
  /** 出典（FR-20）: 修正コミット */
  source: SourceRef;
  /** 信頼区分（FR-22）: 修正コミットは一次記録 */
  trust: Trust;
};

export type RecurringBugGroup = {
  grouping: 'file_path' | 'package';
  grouping_value: string;
  bug_count: number;
  bugs: BugFixSummary[];
  /** 信頼区分（FR-22）。まとまりは修正コミットだけで決まるので primary */
  trust: Trust;
} & CappedSources;

function toBugFixSummary(row: readonly unknown[]): BugFixSummary {
  return {
    bug_fix_id: row[0] as string,
    commit_sha: row[1] as string,
    subject: row[2] as string,
    committed_at: row[3] as string,
    source: sourceRef('commit', row[1] as string),
    trust: 'primary',
  };
}

/** bugs の既定の上限（FR-21）。bug_count は上限で切る前の件数を持つ */
export const DEFAULT_RECURRING_BUGS_LIMIT = 20;

/**
 * グループの出典は構成する修正コミット（新しい順に最大 MAX_SOURCES 件。FR-20）。
 * bugs は新しい順に limit 件で切り、bug_count には切る前の件数を残す（再発の回数は切らない）
 */
function toGroup(
  grouping: RecurringBugGroup['grouping'],
  value: string,
  bugs: BugFixSummary[],
  limit: number,
): RecurringBugGroup {
  return {
    grouping,
    grouping_value: value,
    bug_count: bugs.length,
    bugs: bugs.slice(0, limit),
    trust: 'primary',
    ...capSources(bugs.map((b) => b.source)),
  };
}

interface GroupQuery {
  readonly db: CaravanDbConnection;
  readonly windowDays: number;
  readonly minCount: number;
  readonly limit: number;
}

// 各クエリの SQL 例外は投げる。null（該当なし）に畳むと「再発なし」と読まれる（FR-23）

function queryPackageBugs(q: GroupQuery, pkg: string): RecurringBugGroup | null {
  const rows = q.db.exec(
    `SELECT id, commit_sha, subject_summary, committed_at
     FROM caravan_bug_fixes
     WHERE package = ?
       AND committed_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-' || ? || ' days')
     ORDER BY committed_at DESC`,
    [pkg, q.windowDays],
  );
  const bugs = (rows[0]?.values ?? []).map(toBugFixSummary);
  return bugs.length >= q.minCount ? toGroup('package', pkg, bugs, q.limit) : null;
}

function queryFilePathBugs(q: GroupQuery, filePath: string): RecurringBugGroup | null {
  const rows = q.db.exec(
    `SELECT caravan_bug_fixes.id, commit_sha, subject_summary, committed_at
     FROM caravan_bug_fixes, json_each(affected_file_paths_json)
     WHERE json_each.value = ?
       AND committed_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-' || ? || ' days')
     ORDER BY committed_at DESC`,
    [filePath, q.windowDays],
  );
  const bugs = (rows[0]?.values ?? []).map(toBugFixSummary);
  return bugs.length >= q.minCount ? toGroup('file_path', filePath, bugs, q.limit) : null;
}

/**
 * 再発しているバグのまとまりを返す。package か file_path のどちらかが要る
 * （両方あれば package を使う）。条件なしは例外にする — 以前は黙って空を返し、
 * 「再発なし」と区別できなかった（FR-23）。
 */
export function listRecurringBugs(input: {
  db: CaravanDbConnection;
  package?: string;
  file_path?: string;
  windowDays?: number;
  minCount?: number;
  /** グループ内の bugs の上限（既定 20）。bug_count は切る前の件数 */
  limit?: number;
  /** 除外する信頼区分（FR-22）。省略時は何も除外しない */
  exclude_trust?: readonly Trust[];
  /** 現在は使わない（失敗は投げる）。既存の呼び出し側との互換のため受け取る */
  logger?: CaravanLogger;
}): RecurringBugGroup[] {
  const { package: pkg, file_path: filePath } = input;
  if (pkg == null && filePath == null) {
    throw new Error('listRecurringBugs requires package or file_path');
  }
  // まとまりを構成する修正コミットはすべて primary。primary を除外したら返す項目は無い
  if (isTrustExcluded('primary', input.exclude_trust)) return [];

  const q: GroupQuery = {
    db: input.db,
    windowDays: input.windowDays ?? 90,
    minCount: input.minCount ?? 2,
    limit: Math.max(0, Math.floor(input.limit ?? DEFAULT_RECURRING_BUGS_LIMIT)),
  };
  let group: RecurringBugGroup | null = null;
  if (pkg != null) group = queryPackageBugs(q, pkg);
  else if (filePath != null) group = queryFilePathBugs(q, filePath);
  return group ? [group] : [];
}
