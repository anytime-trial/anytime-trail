import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { CREATE_DOCTRINE_JUDGMENTS } from '@anytime-markdown/trail-activity';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../runner';
import { LEGACY_CREATE_DOCTRINE_POINT_RESOLUTIONS } from './legacyPointResolutions';
import { ids, tableExists } from './specSourcesFixture';

// 059: 論点への回答の表と、取り込みの失敗・警告の表を削除する

const AT = '2026-12-01T00:00:00.000Z';

describe('migration 059: 論点への回答と、取り込みの失敗の記録の削除', () => {
  let tmpDir: string;
  let db: BetterSqlite3CaravanDb;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig059-test-'));
    db = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function seedJudgment(): void {
    db.run(CREATE_DOCTRINE_JUDGMENTS);
    db.run(
      `INSERT INTO caravan_doctrine_judgments (id, session_id, subject, agent_judgment, coverage, judged_at, created_at, updated_at)
       VALUES (1, 's', 'X', 'approve', 'covered', ?, ?, ?)`,
      [AT, AT, AT],
    );
  }

  it.each(['caravan_doctrine_point_resolutions', 'doctrine_point_resolutions'])(
    '行の入った %s を消し、判断の行とほかの表は残す',
    (table) => {
      runMigrations(db, (version) => version <= 58);
      seedJudgment();
      db.execMany(LEGACY_CREATE_DOCTRINE_POINT_RESOLUTIONS.replace('caravan_doctrine_point_resolutions', table));
      db.run(`INSERT INTO ${table} (judgment_id, point_text, answer_text, resolved_at) VALUES (1, 'P', 'A', ?)`, [AT]);
      const others = `SELECT name FROM sqlite_master
                       WHERE name NOT LIKE '%point_resolutions%' AND name NOT LIKE '%failed_items%' ORDER BY name`;
      const before = ids(db, others);

      runMigrations(db, (version) => version <= 59);

      expect(tableExists(db, table)).toBe(false);
      expect(ids(db, others)).toEqual(before);
      expect(ids(db, `SELECT subject FROM caravan_doctrine_judgments`)).toEqual(['X']);
      expect(db.exec('PRAGMA foreign_key_check')[0]?.values ?? []).toEqual([]);
    },
  );

  it('行の入った caravan_failed_items を索引ごと消し、取り込みの状態は残す', () => {
    runMigrations(db, (version) => version <= 58);
    db.run(
      `INSERT INTO caravan_failed_items (scope, item_key, failed_at, reason) VALUES ('judgment_log', 'k', ?, 'invalid_body')`,
      [AT],
    );
    db.run(
      `INSERT INTO caravan_pipeline_state (scope, status, last_processed_at) VALUES ('bug_history_incremental', 'idle', ?)`,
      [AT],
    );
    const indexes = `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'caravan_failed_items'`;

    runMigrations(db, (version) => version <= 59);

    expect(tableExists(db, 'caravan_failed_items')).toBe(false);
    expect(ids(db, indexes)).toEqual([]);
    expect(ids(db, `SELECT scope FROM caravan_pipeline_state`)).toEqual(['bug_history_incremental']);
  });

  it('新規 DB には 2 表とも無く、再適用しても失敗しない', () => {
    expect(() => runMigrations(db)).not.toThrow();
    expect(() => runMigrations(db)).not.toThrow();
    expect(tableExists(db, 'caravan_doctrine_point_resolutions')).toBe(false);
    expect(tableExists(db, 'caravan_failed_items')).toBe(false);
  });
});
