import type { CaravanDbConnection } from '../connection/types';
import { tableExists } from '../tableExists';

/**
 * 056: 接頭辞を付ける前の名前で残った表 instructions・instruction_sessions を削除する。
 *
 * 改名（CARAVAN_FLIGHT_RECORD_RENAMES）は新名の表が無いときだけ行う。旧版の拡張が両方の名前を作った DB では、
 * 改名されずに旧名の表が残り、読み書きする機能も無い。
 *
 * **行が残っていても表ごと消す（戻せない）。** ただし次の DB では何も消さない。
 * - 新名の表がそろっていない: 旧名の表が改名待ちの本物のデータで、消すと指示の記録を失う
 * - 旧名の instructions を、ほかの表が外部キーで参照している（子の表だけが改名された DB）:
 *   消すと、foreign_keys=ON の接続では子の行が連鎖して消え、以後の追記も失敗する
 *
 * 子から順に、1 トランザクションで消す。途中で失敗したら ROLLBACK して throw する
 * （記帳されず、次回起動で再試行される）。再適用しても失敗しない。
 */
export function applyDestructiveDropLegacyInstructionTables(conn: CaravanDbConnection): void {
  const renamed = ['caravan_instructions', 'caravan_instruction_sessions'];
  if (!renamed.every((name) => tableExists(conn, name))) return;
  if (isLegacyInstructionsReferenced(conn)) return;

  conn.execMany('BEGIN');
  try {
    conn.execMany(`
      DROP TABLE IF EXISTS instruction_sessions;
      DROP TABLE IF EXISTS instructions;
    `);
    conn.execMany('COMMIT');
  } catch (err) {
    conn.execMany('ROLLBACK');
    throw err;
  }
}

/** 一緒に消す instruction_sessions 以外の表が、旧名の instructions を外部キーで参照しているか。 */
function isLegacyInstructionsReferenced(conn: CaravanDbConnection): boolean {
  const rows = conn.exec(
    `SELECT 1 FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f
      WHERE m.type = 'table' AND m.name <> 'instruction_sessions' AND f."table" = 'instructions'`,
  );
  return (rows[0]?.values.length ?? 0) > 0;
}
