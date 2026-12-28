import type { Database } from 'better-sqlite3';

import {
  CREATE_INSTRUCTION_INDEXES,
  CREATE_INSTRUCTION_SESSIONS,
  CREATE_INSTRUCTIONS,
} from '@anytime-markdown/trail-activity';

const NOW = '2026-12-21T10:00:00.000Z';

export interface InstructionRowInput {
  readonly id: string;
  readonly sessionIds: readonly string[];
  readonly summary: string;
  readonly workspacePath: string;
  readonly startedAt?: string;
  readonly closedAt?: string | null;
}

/** log.md の取り込みが作る指示（タスク）とセッションの対応を入れる。 */
export function insertInstructionRow(db: Database, input: InstructionRowInput): void {
  for (const ddl of [CREATE_INSTRUCTIONS, CREATE_INSTRUCTION_SESSIONS, ...CREATE_INSTRUCTION_INDEXES]) db.exec(ddl);
  const startedAt = input.startedAt ?? NOW;
  db.prepare(
    `INSERT INTO caravan_instructions
       (id, workspace_path, workspace_name, summary, origin_prompt, origin_session_id, started_at, closed_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?)`,
  ).run(
    input.id,
    input.workspacePath,
    input.workspacePath.split('/').filter((p) => p !== '').at(-1) ?? '',
    input.summary,
    input.sessionIds[0] ?? '',
    startedAt,
    input.closedAt ?? null,
    NOW,
    NOW,
  );
  input.sessionIds.forEach((sessionId, i) => {
    db.prepare(
      `INSERT INTO caravan_instruction_sessions (session_id, instruction_id, sequence, declared_at) VALUES (?, ?, ?, ?)`,
    ).run(sessionId, input.id, i + 1, startedAt);
  });
}
