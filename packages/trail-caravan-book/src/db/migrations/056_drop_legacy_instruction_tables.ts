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
 * - どちらかの表で、新名が空なのに旧名に行がある: 新名の空の表が先に作られ、データが旧名側にある
 * - 旧名の instructions を、ほかの表が外部キーで参照している（子の表だけが改名された DB）:
 *   消すと、foreign_keys=ON の接続では子の行が連鎖して消え、以後の追記も失敗する
 *
 * 子から順に、1 トランザクションで消す。索引名は DB 内で一意なので、旧名の表が索引を持っていた DB では
 * 新名の表に索引が無い。消した後に作り直す。途中で失敗したら ROLLBACK して throw する
 * （記帳されず、次回起動で再試行される）。再適用しても失敗しない。
 */
export function applyDestructiveDropLegacyInstructionTables(conn: CaravanDbConnection): void {
  // 条件の確認と削除の間に、並行する接続が条件を崩さないよう、確認の前に書き込みロックを取る
  conn.execMany('BEGIN IMMEDIATE');
  let outcome: Outcome | null;
  try {
    outcome = dropLegacyTables(conn);
    conn.execMany('COMMIT');
  } catch (err) {
    conn.execMany('ROLLBACK');
    throw err;
  }
  if (outcome) log(outcome.level, outcome.message);
}

interface Outcome {
  readonly level: 'INFO' | 'WARN';
  readonly message: string;
}

/** @returns ログに出す結果。旧名の表が無いか、改名待ちなら null */
function dropLegacyTables(conn: CaravanDbConnection): Outcome | null {
  const legacy = LEGACY_TABLES.filter((name) => tableExists(conn, name));
  if (legacy.length === 0) return null;
  if (!LEGACY_TABLES.every((name) => tableExists(conn, `caravan_${name}`))) return null;

  const summary = legacy.map((name) => `${name}=${countRows(conn, name)}`).join(', ');
  const unmoved = legacy.filter((name) => countRows(conn, name) > 0 && countRows(conn, `caravan_${name}`) === 0);
  if (unmoved.length > 0) {
    const empty = unmoved.map((name) => `caravan_${name}`).join(', ');
    return { level: 'WARN', message: `kept legacy tables (${summary}): ${empty} is empty` };
  }
  if (isLegacyInstructionsReferenced(conn)) {
    return { level: 'WARN', message: `kept legacy tables (${summary}): another table references instructions` };
  }

  for (const name of legacy) conn.execMany(`DROP TABLE ${name}`);
  for (const sql of CREATE_INSTRUCTION_INDEXES) conn.execMany(sql);
  return { level: 'INFO', message: `dropped legacy tables (${summary})` };
}

/** migration は logger を受け取らない（runner と同じく console へ出す）。 */
function log(level: Outcome['level'], message: string): void {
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
