import { CREATE_INSTRUCTION_INDEXES } from '@anytime-markdown/trail-activity';
import type { CaravanDbConnection } from '../connection/types';
import { tableExists } from '../tableExists';

const LEGACY_TABLES = ['instruction_sessions', 'instructions'] as const;

/**
 * 056: 接頭辞を付ける前の名前で残った表 instructions・instruction_sessions を削除する。
 *
 * 改名（CARAVAN_FLIGHT_RECORD_RENAMES）は新名の表が無いときだけ行う。旧版の拡張が両方の名前を作った DB では、
 * 改名されずに旧名の表が残り、読み書きする機能も無い。
 *
 * **旧名にしか無い行も、新名へ移さずに表ごと消す（戻せない）。** 指示は log.md から取り込む行だけを持つと
 * 決めたため（spec 31.trail/24 §4.1）。ただし次の DB では何も消さない。
 * - 新名の表がそろっていない: 旧名の表が改名待ちの本物のデータ
 * - 新名の caravan_instructions が空で、旧名の表に行がある: 新名の空の表が先に作られ、データが旧名側にある
 * - 旧名の instructions を、ほかの表が外部キーで参照している（子の表だけが改名された DB）:
 *   消すと、foreign_keys=ON の接続では子の行が連鎖して消え、以後の追記も失敗する
 *
 * 子から順に、1 トランザクションで消す。索引名は DB 内で一意なので、旧名の表が索引を持っていた DB では
 * 新名の表に索引が無い。消した後に作り直す。途中で失敗したら ROLLBACK して throw する
 * （記帳されず、次回起動で再試行される）。再適用しても失敗しない。
 */
export function applyDestructiveDropLegacyInstructionTables(conn: CaravanDbConnection): void {
  const legacy = LEGACY_TABLES.filter((name) => tableExists(conn, name));
  if (legacy.length === 0) return;
  if (!tableExists(conn, 'caravan_instructions') || !tableExists(conn, 'caravan_instruction_sessions')) return;

  const counts = legacy.map((name) => ({ name, rows: countRows(conn, name) }));
  const summary = counts.map(({ name, rows }) => `${name}=${rows}`).join(', ');
  if (counts.some(({ rows }) => rows > 0) && countRows(conn, 'caravan_instructions') === 0) {
    log('WARN', `kept legacy tables (${summary}): caravan_instructions is empty`);
    return;
  }
  if (isLegacyInstructionsReferenced(conn)) {
    log('WARN', `kept legacy tables (${summary}): another table references instructions`);
    return;
  }

  conn.execMany('BEGIN');
  try {
    for (const name of legacy) conn.execMany(`DROP TABLE ${name}`);
    for (const sql of CREATE_INSTRUCTION_INDEXES) conn.execMany(sql);
    conn.execMany('COMMIT');
  } catch (err) {
    conn.execMany('ROLLBACK');
    throw err;
  }
  log('INFO', `dropped legacy tables (${summary})`);
}

/** migration は logger を受け取らない（runner と同じく console へ出す）。 */
function log(level: 'INFO' | 'WARN', message: string): void {
  // eslint-disable-next-line no-console
  console.log(`[${new Date().toISOString()}] [${level}] trail-caravan-book: migration 056 ${message}`);
}

function countRows(conn: CaravanDbConnection, table: string): number {
  return Number(conn.exec(`SELECT COUNT(*) FROM ${table}`)[0]?.values[0]?.[0] ?? 0);
}

/**
 * 一緒に消す instruction_sessions 以外の表が、旧名の instructions を外部キーで参照しているか。
 * SQLite の表名は大文字と小文字を区別しないので、比較も区別しない。
 */
function isLegacyInstructionsReferenced(conn: CaravanDbConnection): boolean {
  const rows = conn.exec(
    `SELECT 1 FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f
      WHERE m.type = 'table'
        AND m.name <> 'instruction_sessions' COLLATE NOCASE
        AND f."table" = 'instructions' COLLATE NOCASE`,
  );
  return (rows[0]?.values.length ?? 0) > 0;
}
