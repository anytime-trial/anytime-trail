import { parseApprovalBody } from '@anytime-markdown/trail-caravan-book/query';
import type { Database } from 'better-sqlite3';

import { tableExists } from './sqlJsUtil';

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
 * 項目表には「承認」の原文が必ず残る。取り込みと同じ解釈で読めないものと、読めても同じタスク・主題の
 * 判断が無いもの（別の log.md が先に持っている、取り込みの版が古い）を返す。
 * 同じ主題の再承認は 1 つの判断にまとまるので、件数の引き算では求められない。
 * 項目表が無ければ null（0 件と区別する）。読み取り専用。
 */
export function listUnrecordedApprovals(db: Database, filter: UnrecordedApprovalFilter = {}): UnrecordedApproval[] | null {
  if (!tableExists(db, 'caravan_judgment_log_entries')) return null;
  const where = ["label = '承認'"];
  const params: string[] = [];
  const add = (condition: string, value: string | undefined): void => {
    if (value === undefined) return;
    where.push(condition);
    params.push(value);
  };
  add('task_id = ?', filter.taskId);
  add('entry_at >= ?', filter.since);
  add('entry_at <= ?', filter.until);
  const entries = db
    .prepare(
      `SELECT task_id AS taskId, source_path AS sourcePath, line_no AS lineNo, entry_at AS entryAt, body
         FROM caravan_judgment_log_entries
        WHERE ${where.join(' AND ')}
        ORDER BY entry_at, source_path, line_no`,
    )
    .all(...params) as (UnrecordedApproval & { readonly taskId: string })[];
  const recorded = readRecordedSubjects(db);
  return entries
    .filter((e) => {
      const parsed = parseApprovalBody(e.body);
      return parsed === null || !recorded.has(subjectKey(e.taskId, parsed.subject));
    })
    .map(({ sourcePath, lineNo, entryAt, body }) => ({ sourcePath, lineNo, entryAt, body }));
}

function subjectKey(taskId: string, subject: string): string {
  return `${taskId}\0${subject}`;
}

function readRecordedSubjects(db: Database): ReadonlySet<string> {
  if (!tableExists(db, 'caravan_doctrine_judgments')) return new Set();
  const rows = db
    .prepare('SELECT instruction_id AS taskId, subject FROM caravan_doctrine_judgments WHERE instruction_id IS NOT NULL')
    .all() as { readonly taskId: string; readonly subject: string }[];
  return new Set(rows.map((r) => subjectKey(r.taskId, r.subject)));
}
