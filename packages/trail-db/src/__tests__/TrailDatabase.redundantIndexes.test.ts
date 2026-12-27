import { REDUNDANT_INDEXES } from '@anytime-markdown/trail-activity/domain/schema';
import { createTestTrailDatabase } from './support/createTestDb';
import type { SqlJsCompatDatabase as Database } from '../internal/SqlJsCompatDatabase';

const names = (db: Database): string[] =>
  (db.exec("SELECT name FROM sqlite_master WHERE type = 'index'")[0]?.values ?? []).map((r) => String(r[0]));

const plan = (db: Database, sql: string): string =>
  (db.exec(`EXPLAIN QUERY PLAN ${sql}`)[0]?.values ?? []).map((r) => String(r[3])).join('\n');

describe('重複インデックスの撤去', () => {
  it('旧版が作った重複インデックスを初期化で落とし、作り直さない', async () => {
    const trailDb = await createTestTrailDatabase();
    const db = (trailDb as unknown as { db: Database }).db;
    db.run('CREATE INDEX idx_messages_type ON activity_messages(type)');
    db.run('CREATE INDEX idx_message_tool_calls_session_id ON activity_message_tool_calls(session_id)');
    db.run('CREATE INDEX idx_message_tool_calls_tool_name ON activity_message_tool_calls(tool_name)');
    db.run('CREATE INDEX idx_message_tool_calls_timestamp ON activity_message_tool_calls(timestamp)');

    (trailDb as unknown as { createTables(): void }).createTables();

    expect(names(db).filter((n) => (REDUNDANT_INDEXES as readonly string[]).includes(n))).toEqual([]);
  });

  it('セッションの先頭行（rowid 順）は並べ替えなしで引ける', async () => {
    const db = ((await createTestTrailDatabase()) as unknown as { db: Database }).db;
    const p = plan(db, "SELECT git_branch FROM activity_messages WHERE session_id = 'x' ORDER BY rowid LIMIT 1");
    expect(p).toContain('USING INDEX idx_messages_session (');
    expect(p).not.toContain('TEMP B-TREE');
  });

  it.each([
    ['activity_messages', 'type', 'idx_messages_type_timestamp'],
    ['activity_message_tool_calls', 'session_id', 'idx_message_tool_calls_session_turn'],
    ['activity_message_tool_calls', 'tool_name', 'idx_message_tool_calls_tool_name_file_path'],
    ['activity_message_tool_calls', 'timestamp', 'idx_message_tool_calls_timestamp_turn'],
  ])('%s.%s の絞り込みは %s で引ける', async (table, column, index) => {
    const db = ((await createTestTrailDatabase()) as unknown as { db: Database }).db;
    expect(plan(db, `SELECT * FROM ${table} WHERE ${column} = 'x'`)).toContain(`USING INDEX ${index}`);
  });
});
