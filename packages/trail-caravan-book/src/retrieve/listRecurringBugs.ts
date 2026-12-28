import { compareCodeUnits } from '@anytime-markdown/trail-activity/compareCodeUnits';

import type { CaravanDbConnection } from '../db/connection/types';
import type { CaravanLogger } from '../logger';
import { packagePathCondition } from './packagePathSql';
import type { Page } from './page';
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

/** 同じファイルを繰り返し直した修正のまとまり */
export type RecurringBugGroup = {
  grouping: 'file_path';
  grouping_value: string;
  bug_count: number;
  bugs: BugFixSummary[];
  /** 信頼区分（FR-22）。まとまりは修正コミットだけで決まるので primary */
  trust: Trust;
} & CappedSources;

/** total は limit で切る前のまとまりの数 */
export type RecurringBugsPage = Page<RecurringBugGroup> & {
  /** レビュー指摘への対処とみなして数えなかった修正コミットの件数 */
  readonly reviewFixesExcluded: number;
};

/** まとまりの数と、まとまり内の bugs の既定の上限（FR-21） */
export const DEFAULT_RECURRING_BUGS_LIMIT = 20;

const REVIEW_FIX_SUBJECT =
  /レビュー[^、。]{0,20}指摘(?:\s*\d+\s*件)?(?:を(?:直|反映|対処|対応|修正)|の?対[処応]|に従|と|[（）]|$)|(?:独立|相互|マージ前)レビュー|SonarCloud|(?:address|appl|fix|resolv)\w* .{0,40}review (?:finding|comment|feedback)/i;

/**
 * レビュー指摘への対処か。マージ前の手直しで、利用者に届いた不具合の再発ではない。
 * 指摘を「直す」と書いた件名などに限る（レビュー指摘を扱う機能そのものの不具合は数えるため）
 */
export function isReviewFixSubject(subject: string): boolean {
  return REVIEW_FIX_SUBJECT.test(subject);
}

/** どの修正でも一緒に変わるため、package で引くときに再発の場所とみなさないファイル */
function isCompanionFile(filePath: string): boolean {
  const name = filePath.slice(filePath.lastIndexOf('/') + 1);
  return (
    /^(?:CHANGELOG|README)\b.*\.md$/i.test(name) ||
    /^package(?:-lock|\.nls(?:\.[\w-]+)?)?\.json$/.test(name) ||
    /\.(?:test|spec)\.\w+$/.test(name) ||
    filePath.includes('/__tests__/')
  );
}

interface ListRecurringBugsInput {
  db: CaravanDbConnection;
  /** `packages/` 直下のフォルダ名。配下のファイルごとにまとめる */
  package?: string;
  file_path?: string;
  windowDays?: number;
  minCount?: number;
  /** まとまりの数と、まとまり内の bugs の上限（既定 20）。bug_count は切る前の件数 */
  limit?: number;
  /** 除外する信頼区分（FR-22）。省略時は何も除外しない */
  exclude_trust?: readonly Trust[];
  /** 現在は使わない（失敗は投げる）。既存の呼び出し側との互換のため受け取る */
  logger?: CaravanLogger;
}

export function listRecurringBugs(input: ListRecurringBugsInput): RecurringBugGroup[] {
  return listRecurringBugsPage(input).items;
}

/**
 * 期間内に minCount 回以上直したファイルを、回数の多い順に返す。package か file_path のどちらかが要る
 * （両方あれば package を使う）。条件なしは例外にする — 以前は黙って空を返し、「再発なし」と区別できなかった（FR-23）。
 * SQL 例外も投げる。
 */
export function listRecurringBugsPage(input: ListRecurringBugsInput): RecurringBugsPage {
  const { package: pkg, file_path: filePath } = input;
  if (pkg == null && filePath == null) {
    throw new Error('listRecurringBugs requires package or file_path');
  }
  // まとまりを構成する修正コミットはすべて primary。primary を除外したら返す項目は無い
  if (isTrustExcluded('primary', input.exclude_trust)) return { items: [], total: 0, reviewFixesExcluded: 0 };

  const target = pkg == null ? { sql: 'je.value = ?', params: [filePath as string] } : packagePathCondition('je.value', pkg);
  const rows = input.db.exec(
    `SELECT DISTINCT b.id, b.commit_sha, b.subject_summary, b.committed_at, je.value
       FROM caravan_bug_fixes b, json_each(b.affected_file_paths_json) je
      WHERE ${target.sql}
        AND b.committed_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-' || ? || ' days')
      ORDER BY b.committed_at DESC`,
    [...target.params, input.windowDays ?? 90],
  );

  const byFile = new Map<string, BugFixSummary[]>();
  const reviewFixes = new Set<string>();
  for (const row of rows[0]?.values ?? []) {
    const file = row[4] as string;
    if (pkg != null && isCompanionFile(file)) continue;
    const bug = toBugFixSummary(row);
    if (isReviewFixSubject(bug.subject)) {
      reviewFixes.add(bug.bug_fix_id);
      continue;
    }
    const bugs = byFile.get(file);
    if (bugs) bugs.push(bug);
    else byFile.set(file, [bug]);
  }

  const minCount = input.minCount ?? 2;
  const limit = Math.max(0, Math.floor(input.limit ?? DEFAULT_RECURRING_BUGS_LIMIT));
  const groups = [...byFile]
    .filter(([, bugs]) => bugs.length >= minCount)
    .sort(
      ([fileA, a], [fileB, b]) =>
        b.length - a.length || compareCodeUnits(b[0].committed_at, a[0].committed_at) || compareCodeUnits(fileA, fileB),
    );
  return {
    items: groups.slice(0, limit).map(([file, bugs]) => ({
      grouping: 'file_path',
      grouping_value: file,
      bug_count: bugs.length,
      bugs: bugs.slice(0, limit),
      trust: 'primary',
      ...capSources(bugs.map((b) => b.source)),
    })),
    total: groups.length,
    reviewFixesExcluded: reviewFixes.size,
  };
}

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
