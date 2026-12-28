import type { CaravanDbConnection } from '../db/connection/types';
import { sourceRef, type SourceRef } from './sourceRef';
import { totalOf } from './page';
import { isTrustExcluded, type Trust } from './trust';

/**
 * 因果カード取得（spec memory-core §7.6・proposal 20260809 U1b）。
 *
 * ふりかえり時に「不具合がどういう原因で発生したか」を、汎用検索の点結果では
 * なく `caravan_bug_fixes` の 1 行を 1 カードで返す。
 * カード 1 件は 500 トークン以下を目標に、自由文フィールドを切り詰める。
 */

export interface GetBugCausalityInput {
  query?: string;
  commit_sha?: string;
  file_path?: string;
  limit?: number;
  /** 除外する信頼区分（FR-22）。省略時は何も除外しない */
  exclude_trust?: readonly Trust[];
}

export interface BugCausalityCard {
  /** id は caravan_bug_fixes の ID、display_name は修正コミットの件名 */
  bug: { id: string; display_name: string; package: string; category: string; committed_at: string };
  /** 修正が触ったファイル（先頭 3 件。file_path 起点の照合と再発調査の足がかり） */
  affected_files: string[];
  fix_commit: { sha: string; subject: string; why: string | null };
  introduced_commit: { sha: string; inferred: true } | null;
  recurrence: { same_file_bug_count: number; same_category_count: number };
  /** 出典（FR-20）: 修正コミット */
  source: SourceRef;
  /** 信頼区分（FR-22）: 修正コミットは一次記録 */
  trust: Trust;
}

export interface GetBugCausalityResult {
  cards: BugCausalityCard[];
  matched: boolean;
}

const WHY_MAX_CHARS = 500;
const DEFAULT_LIMIT = 3;

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** LIKE パターンへ埋め込むユーザー入力の % / _ / \ を無効化する（ESCAPE '\\' とペアで使う） */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** 入力条件から WHERE 句の条件式とバインド値を組み立てる。 */
function buildSearchConditions(input: GetBugCausalityInput): { conditions: string[]; params: (string | number)[] } {
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (input.commit_sha) {
    conditions.push(`bf.commit_sha LIKE ?`);
    params.push(`${input.commit_sha}%`);
  }
  if (input.file_path) {
    // JSON 配列への LIKE 部分一致は auth.ts が auth.tsx にも当たる。json_each で
    // 「完全一致 or ディレクトリ prefix」に限定する（getBugHistory / listRecurringBugs と同流儀）
    conditions.push(
      String.raw`EXISTS (SELECT 1 FROM json_each(bf.affected_file_paths_json) je
                WHERE je.value = ? OR je.value LIKE ? ESCAPE '\')`,
    );
    params.push(input.file_path, `${escapeLike(input.file_path)}/%`);
  }
  if (input.query) {
    // 空白区切りトークンの AND（どれも subject_summary に現れること）
    for (const token of input.query.split(/\s+/).filter((t) => t.length > 0)) {
      conditions.push(String.raw`bf.subject_summary LIKE ? ESCAPE '\'`);
      params.push(`%${escapeLike(token)}%`);
    }
  }
  return { conditions, params };
}

/**
 * 同一ファイルを触った他のバグ修正数と、カードに載せる変更ファイル（先頭 3 件）を返す。
 * json_each の完全一致で数える（LIKE 部分一致は別ファイルの再発を混入させる）。
 */
function countSameFileBugs(
  db: CaravanDbConnection,
  bugFixId: string,
  affectedJson: string,
): { sameFileBugCount: number; affectedFiles: string[] } {
  let sameFileBugCount = 0;
  let affectedFiles: string[] = [];
  try {
    const parsed: unknown = JSON.parse(affectedJson);
    const files = Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === 'string') : [];
    affectedFiles = files.slice(0, 3);
    if (files.length > 0) {
      const ph2 = files.map(() => '?').join(', ');
      const fileRows = db.exec(
        `SELECT COUNT(DISTINCT bf2.id)
           FROM caravan_bug_fixes bf2, json_each(bf2.affected_file_paths_json) je
          WHERE bf2.id != ? AND je.value IN (${ph2})`,
        [bugFixId, ...files],
      );
      sameFileBugCount = Number(fileRows[0]?.values?.[0]?.[0] ?? 0);
    }
  } catch (err) {
    // affected_file_paths_json は CHECK (json_valid) 済み。壊れていても 0 で続行するが、無言にはしない
    // eslint-disable-next-line no-console
    console.warn(
      `[${new Date().toISOString()}] [WARN] getBugCausality: broken affected_file_paths_json id=${bugFixId}: ${String(err)}`,
    );
  }
  return { sameFileBugCount, affectedFiles };
}

/** 検索結果 1 行から因果カード 1 件を組み立てる。 */
function buildCard(db: CaravanDbConnection, row: readonly unknown[]): BugCausalityCard {
  const bugFixId = row[0] as string;
  const commitSha = row[1] as string;
  const pkg = row[2] as string;
  const category = row[3] as string;
  const subject = row[4] as string;
  const bodyExcerpt = (row[5] as string | null) ?? '';
  const introducedSha = row[6] as string | null;
  const committedAt = row[7] as string;
  const affectedJson = (row[8] as string | null) ?? '[]';

  // 再発性: 同カテゴリ（package × category）と同一ファイルを触った他のバグ修正
  const catRows = db.exec(
    `SELECT COUNT(*) FROM caravan_bug_fixes WHERE package = ? AND category = ? AND id != ?`,
    [pkg, category, bugFixId],
  );
  const sameCategoryCount = Number(catRows[0]?.values?.[0]?.[0] ?? 0);
  const { sameFileBugCount, affectedFiles } = countSameFileBugs(db, bugFixId, affectedJson);

  return {
    bug: { id: bugFixId, display_name: subject, package: pkg, category, committed_at: committedAt },
    affected_files: affectedFiles,
    fix_commit: {
      sha: commitSha,
      subject,
      why: bodyExcerpt === '' ? null : truncate(bodyExcerpt, WHY_MAX_CHARS),
    },
    introduced_commit: introducedSha === null || introducedSha === '' ? null : { sha: introducedSha, inferred: true },
    recurrence: { same_file_bug_count: sameFileBugCount, same_category_count: sameCategoryCount },
    source: sourceRef('commit', commitSha),
    trust: 'primary',
  };
}

export function getBugCausality(db: CaravanDbConnection, input: GetBugCausalityInput): GetBugCausalityResult {
  const { total: _total, ...result } = getBugCausalityPage(db, input);
  return result;
}

/** getBugCausality に、上限で切る前の該当件数（total）を添える（FR-21） */
export function getBugCausalityPage(
  db: CaravanDbConnection,
  input: GetBugCausalityInput,
): GetBugCausalityResult & { readonly total: number } {
  const { conditions, params } = buildSearchConditions(input);
  // カードの本体（修正コミット）は primary。primary を除外したら返すカードは無い
  if (conditions.length === 0 || isTrustExcluded('primary', input.exclude_trust)) {
    return { cards: [], matched: false, total: 0 };
  }

  const limit = input.limit ?? DEFAULT_LIMIT;
  const rows = db.exec(
    `SELECT bf.id, bf.commit_sha, bf.package, bf.category,
            bf.subject_summary, bf.body_excerpt, bf.introduced_commit_sha,
            bf.committed_at,
            bf.affected_file_paths_json,
            COUNT(*) OVER () AS total
       FROM caravan_bug_fixes bf
      WHERE ${conditions.join(' AND ')}
      ORDER BY bf.committed_at DESC
      LIMIT ${Number(limit)}`,
    params,
  );

  const cards: BugCausalityCard[] = [];
  for (const row of rows[0]?.values ?? []) {
    cards.push(buildCard(db, row));
  }

  return { cards, matched: cards.length > 0, total: totalOf(rows) };
}
