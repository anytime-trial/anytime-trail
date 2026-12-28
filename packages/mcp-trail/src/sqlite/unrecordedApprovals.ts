import type { Database } from 'better-sqlite3';

/** log.md に「承認」と書かれたが、判断（caravan_doctrine_judgments）にならなかった項目 */
export interface UnrecordedApproval {
  readonly sourcePath: string;
  readonly lineNo: number;
  readonly entryAt: string;
  readonly body: string;
}

export interface UnrecordedApprovalFilter {
  readonly taskId?: string;
  readonly since?: string;
  readonly until?: string;
}

/**
 * 項目表には「承認」の原文が必ず残るため、同じタスクに主題の一致する判断が無いものを数える。
 * 同じ主題の再承認は 1 つの判断にまとまるので、件数の引き算では求められない。
 * 項目表が無ければ null（0 件と区別する）。読み取り専用。
 */
export function listUnrecordedApprovals(db: Database, filter: UnrecordedApprovalFilter = {}): UnrecordedApproval[] | null {
  if (!hasTable(db, 'caravan_judgment_log_entries')) return null;
  const where = ["e.label = '承認'"];
  const params: string[] = [];
  const add = (condition: string, value: string | undefined): void => {
    if (value === undefined) return;
    where.push(condition);
    params.push(value);
  };
  add('e.task_id = ?', filter.taskId);
  add('e.entry_at >= ?', filter.since);
  add('e.entry_at <= ?', filter.until);
  if (hasTable(db, 'caravan_doctrine_judgments')) {
    where.push(`NOT EXISTS (
      SELECT 1 FROM caravan_doctrine_judgments j
       WHERE j.instruction_id = e.task_id AND instr(e.body, j.subject || '（') = 1)`);
  }
  return db
    .prepare(
      `SELECT e.source_path AS sourcePath, e.line_no AS lineNo, e.entry_at AS entryAt, e.body AS body
         FROM caravan_judgment_log_entries e
        WHERE ${where.join(' AND ')}
        ORDER BY e.entry_at, e.source_path, e.line_no`,
    )
    .all(...params) as UnrecordedApproval[];
}

function hasTable(db: Database, name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
}
