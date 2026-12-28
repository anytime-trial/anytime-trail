import type { CaravanDbConnection } from '../db/connection/types';

/**
 * `PRAGMA foreign_key_check` の違反件数（参照先が実在しない行の数）。
 *
 * 外部キーの強制は接続単位の pragma で、通常の接続（`db/connection.ts`）は ON にする。
 * 違反が混入し得るのは、`foreign_keys = OFF` で表を作り直す移行の途中の失敗と、
 * pragma を張らない外部接続（`sqlite3` CLI の既定は OFF）だけである。
 * 実行は軽いので、取り込みのたびに呼んでよい。
 */
export function countForeignKeyViolations(db: CaravanDbConnection): number {
  return db.exec('PRAGMA foreign_key_check')[0]?.values?.length ?? 0;
}
