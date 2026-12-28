import type { CaravanDbConnection } from '../../db/connection/types';

/** 導出先のうち、旧名からの改名を見送った DB で無いことがあるテーブル。 */
export const EXTERNAL_TARGET_TABLES = [
  'caravan_instructions',
  'caravan_instruction_sessions',
  'caravan_doctrine_judgments',
] as const;
export type ExternalTargetTable = (typeof EXTERNAL_TARGET_TABLES)[number];

export function existingTables(db: CaravanDbConnection): ReadonlySet<string> {
  const rows = db.exec(`SELECT name FROM sqlite_master WHERE type = 'table'`);
  return new Set((rows[0]?.values ?? []).map((r) => String(r[0])));
}

/**
 * 1 つの log.md から導出した行を消す・戻す（FR-JL-2 のファイル単位の置き換えの前半）。
 * 呼び出し側のトランザクションの中で呼ぶ。throw はそのまま上げる（ロールバックさせるため）。
 *
 * 副作用: caravan-book.db の項目表・指示・セッション・判断の行の DELETE と、
 * 指摘の行のうちこのファイルが入れた列の巻き戻し（UPDATE）。
 */
export function clearJudgmentLogDerivedRows(
  db: CaravanDbConnection,
  sourcePath: string,
  tables: ReadonlySet<string>,
): void {
  db.run(`DELETE FROM caravan_judgment_log_entries WHERE source_path = ?`, [sourcePath]);
  for (const table of ['caravan_doctrine_judgments', 'caravan_instruction_sessions', 'caravan_instructions']) {
    if (tables.has(table)) db.run(`DELETE FROM ${table} WHERE source_path = ?`, [sourcePath]);
  }
  resetReviewAddresses(db, sourcePath);
}

/**
 * このファイルが入れた指摘の対処を外す。
 *
 * 未対処へ戻すだけで、自動リンクの再計算はしない。次の review の取り込み（linkAddresses）が
 * addressed_at IS NULL の指摘として照合し直す。
 */
function resetReviewAddresses(db: CaravanDbConnection, sourcePath: string): void {
  db.run(
    `UPDATE caravan_review_findings
        SET addressed_commit_sha = NULL, addressed_at = NULL, addressed_signals_json = NULL,
            addressed_source_path = NULL, disposition = NULL
      WHERE addressed_source_path = ?`,
    [sourcePath],
  );
}
