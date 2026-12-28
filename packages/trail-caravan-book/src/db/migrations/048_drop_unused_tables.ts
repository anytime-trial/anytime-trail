import { columnExists } from '../columnExists';
import type { CaravanDbConnection } from '../connection/types';
import { tableExists } from '../tableExists';

/**
 * 048: 書き手がいなくなった表を削除する。
 *
 * - caravan_episode_entities・caravan_episodes: 会話の取り込みの廃止で書き手が消えた。
 *   caravan_bug_fixes.root_cause_episode_id も一緒に落とす。この列は caravan_episodes への外部キーで、
 *   残すと foreign_keys=ON の接続で caravan_bug_fixes への INSERT が「no such table」で失敗する
 * - caravan_review_runs: レビューの実行登録（MCP）の廃止で書き手が消えた
 * - caravan_edge_invalidations: 書き手がない。辺の失効は caravan_edges.valid_to が持つ。
 *   無効化の記録だけがあって valid_to が空の辺は、有効な辺に戻らないよう、消す前に最初の無効化日時を valid_to へ移す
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
    if (columnExists(conn, 'caravan_bug_fixes', 'root_cause_episode_id')) {
      conn.execMany('ALTER TABLE caravan_bug_fixes DROP COLUMN root_cause_episode_id');
    }
    if (tableExists(conn, 'caravan_edge_invalidations')) {
      conn.execMany(`
        UPDATE caravan_edges
           SET valid_to = (SELECT MIN(i.invalidated_at) FROM caravan_edge_invalidations i WHERE i.edge_id = caravan_edges.id)
         WHERE valid_to IS NULL
           AND id IN (SELECT edge_id FROM caravan_edge_invalidations)`);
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
