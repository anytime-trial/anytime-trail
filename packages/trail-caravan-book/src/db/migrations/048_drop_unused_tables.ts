import type { CaravanDbConnection } from '../connection/types';

/**
 * 048: 書き手がいなくなった表を削除する。
 *
 * - caravan_episode_entities・caravan_episodes: 会話の取り込みの廃止で書き手が消えた。
 *   caravan_bug_fixes.root_cause_episode_id も一緒に落とす。この列は caravan_episodes への外部キーで、
 *   残すと foreign_keys=ON の接続で caravan_bug_fixes への INSERT が「no such table」で失敗する
 * - caravan_review_runs: レビューの実行登録（MCP）の廃止で書き手が消えた
 * - caravan_edge_invalidations: 書き手がない。辺の失効は caravan_edges.valid_to が持つ
 *
 * **行が残っている DB でも表ごと消す（戻せない）。** 読む経路も同じ版で消しているため、残しても使われない。
 *
 * 外部キーの子から順に消す。041 が caravan_episode_entities と caravan_edge_invalidations を読むので、
 * 041 より後に当てる。1 トランザクションで行い、途中で失敗したら ROLLBACK して throw する
 * （記帳されず、次回起動で再試行される）。再適用しても失敗しない。
 */
export function applyDestructiveDropUnusedTables(conn: CaravanDbConnection): void {
  conn.execMany('BEGIN');
  try {
    if (hasColumn(conn, 'caravan_bug_fixes', 'root_cause_episode_id')) {
      conn.execMany('ALTER TABLE caravan_bug_fixes DROP COLUMN root_cause_episode_id');
    }
    conn.execMany(`
      DROP TABLE IF EXISTS caravan_episode_entities;
      DROP TABLE IF EXISTS caravan_episodes;
      DROP TABLE IF EXISTS caravan_review_runs;
      DROP TABLE IF EXISTS caravan_edge_invalidations;
    `);
    conn.execMany('COMMIT');
  } catch (err) {
    conn.execMany('ROLLBACK');
    throw err;
  }
}

function hasColumn(conn: CaravanDbConnection, table: string, column: string): boolean {
  const rows = conn.exec(`SELECT 1 FROM pragma_table_info(?) WHERE name = ?`, [table, column]);
  return (rows[0]?.values.length ?? 0) > 0;
}
