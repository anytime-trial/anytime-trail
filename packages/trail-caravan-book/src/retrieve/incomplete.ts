import type { CaravanDbConnection } from '../db/connection/types';

/**
 * 応答が不完全である理由（mcp-trail 要件 FR-23）。
 *
 * 取得結果を判定の材料にするエージェントは、空や少ない結果を「該当なし」と読む。
 * 縮退して返すときは、何が欠けたかをこの型で申告する。SQL 例外のように結果そのものが
 * 信用できない失敗は、ここへ載せずに例外として投げる（空結果に畳まない）。
 */
export type IncompleteReason =
  /** activity.db が接続されておらず、それに依存するセクションを空で返した */
  | { readonly kind: 'trail_db_unavailable'; readonly sections: readonly string[]; readonly detail: string }
  /** 補助セクションの取得が失敗し、そのセクションだけを空で返した（他セクションは信用できる） */
  | { readonly kind: 'section_failed'; readonly sections: readonly string[]; readonly detail: string }
  /** 改名の記録を読めず、改名前のパスに付いた分が欠けている可能性がある（返した項目は信用できる） */
  | { readonly kind: 'renames_unavailable'; readonly sections: readonly string[]; readonly detail: string }
  /** 対象のパスがどれもワークスペースに無く、返したファイルの実在を確かめていない */
  | { readonly kind: 'existence_unchecked'; readonly sections: readonly string[]; readonly detail: string }
  /** 現存しないファイルへの記録として除いた件数 */
  | { readonly kind: 'missing_files_excluded'; readonly unit: string; readonly count: number }
  /** レビュー指摘への対処とみなして数えなかった修正コミットの件数 */
  | { readonly kind: 'review_fixes_excluded'; readonly unit: string; readonly count: number }
  /**
   * 上限（limit）で打ち切った。unit は数えた単位（bug_fixes・review_findings など）、total は切る前の件数。
   */
  | {
      readonly kind: 'truncated_by_limit';
      readonly unit: string;
      readonly returned: number;
      readonly total: number;
    };

/** detail の上限。DB の error_detail や例外文は長いことがあり、token_budget 付き応答を押し広げるため切る */
export const INCOMPLETE_DETAIL_MAX_CHARS = 200;

export function truncateDetail(text: string): string {
  return text.length > INCOMPLETE_DETAIL_MAX_CHARS ? `${text.slice(0, INCOMPLETE_DETAIL_MAX_CHARS)}…` : text;
}

/** 理由が 1 件も無ければ undefined（応答からフィールドごと省く。NFR-02 の応答量を増やさない） */
export function toIncompleteField(reasons: readonly IncompleteReason[]): IncompleteReason[] | undefined {
  return reasons.length > 0 ? [...reasons] : undefined;
}

/** activity.db（スキーマ名 trail）が ATTACH 済みか */
export function isTrailDbAttached(db: CaravanDbConnection): boolean {
  const rows = db.exec('PRAGMA database_list');
  return (rows[0]?.values ?? []).some((r) => r[1] === 'trail');
}

/** 上限で打ち切っていれば truncated_by_limit の理由を 1 件返す（FR-21・FR-23）。切っていなければ空 */
export function truncationReasons(
  unit: string,
  returned: number,
  total: number,
): IncompleteReason[] {
  return total > returned ? [{ kind: 'truncated_by_limit', unit, returned, total }] : [];
}
