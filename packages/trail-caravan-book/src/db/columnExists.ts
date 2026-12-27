import type { CaravanDbConnection } from './connection/types';

/** テーブルに列があるか。テーブルが無いときは false。 */
export function columnExists(db: CaravanDbConnection, table: string, column: string): boolean {
  const rows = db.exec(`SELECT 1 FROM pragma_table_info(?) WHERE name = ?`, [table, column]);
  return (rows[0]?.values.length ?? 0) > 0;
}
