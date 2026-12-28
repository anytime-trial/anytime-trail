import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { openCaravanBookDb } from '../../src/db/connection';
import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import { EXPECTED_MIGRATION_COUNTS, runMigrations } from '../../src/db/migrations/runner';

const tmpDb = path.join(os.tmpdir(), `memory-test-${process.pid}-${Date.now()}.db`);

afterAll(() => {
  try {
    fs.unlinkSync(tmpDb);
  } catch (_) {
    // ignore
  }
});

describe('migrations', () => {
  test('creates all Phase 1 tables', async () => {
    const { db, close } = await openCaravanBookDb(tmpDb);

    const tables = db.exec("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name");
    const names = (tables[0]?.values ?? []).map((r) => r[0] as string);

    expect(names).toContain('caravan_pipeline_state');
    expect(names).toContain('caravan_pipeline_runs');
    expect(names).toContain('caravan_failed_items');
    expect(names).toContain('_migrations');

    // 058 が知識グラフの 6 表と、ノードを指す 3 列を消す
    for (const table of [
      'caravan_entities',
      'caravan_edges',
      'caravan_entity_layout',
      'caravan_relation_types',
      'caravan_community_summaries',
      'caravan_entities_fts',
    ]) {
      expect(names).not.toContain(table);
    }
    for (const [table, column] of [
      ['caravan_bug_fixes', 'bug_entity_id'],
      ['caravan_reviews', 'review_entity_id'],
      ['caravan_review_findings', 'finding_entity_id'],
    ]) {
      const columns = (db.exec(`SELECT name FROM pragma_table_info('${table}')`)[0]?.values ?? []).map((r) => r[0]);
      expect(columns).toContain('id');
      expect(columns).not.toContain(column);
    }

    close();
  }, 30000);

  test('seed data: 21 relation types inserted (before 058 drops the table)', () => {
    const db = BetterSqlite3CaravanDb.openInCaravan();
    runMigrations(db, (version) => version < 58);

    const result = db.exec('SELECT COUNT(*) FROM caravan_relation_types');
    const count = result[0]?.values[0][0] as number;
    // Phase 1: 15 seeds, Phase 2 adds rationale_for + imports_module = 17, Phase 2.7 adds 4 = 21,
    // migration 025 adds defines = 22, migration 029 adds calls + extends = 24,
    // migration 049 removes those 3 = 21 total
    expect(count).toBe(21);

    db.close();
  }, 30000);

  test('migrations are idempotent (run twice)', async () => {
    const tmpDb2 = path.join(os.tmpdir(), `memory-test-idempotent-${process.pid}-${Date.now()}.db`);
    try {
      const { db: db1, save: save1, close: close1 } = await openCaravanBookDb(tmpDb2);
      save1();
      close1();

      const { db: db2, close: close2 } = await openCaravanBookDb(tmpDb2);
      const result = db2.exec('SELECT COUNT(*) FROM _migrations');
      const count = result[0]?.values[0][0] as number;
      // migrations 1–12 は無条件、13 (rag_fts) は FTS5 が無いビルドで skip。
      // sql.js 既定 WASM は FTS5 非対応 = 13、better-sqlite3 (FTS5 有効) = 14。
      expect(EXPECTED_MIGRATION_COUNTS).toContain(count);
      close2();
    } finally {
      try {
        fs.unlinkSync(tmpDb2);
      } catch (_) {
        // ignore
      }
    }
  }, 30000);
});
