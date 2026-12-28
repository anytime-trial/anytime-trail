import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { applyDestructivePurgeLegacyJudgmentRecords } from '../044_purge_legacy_judgment_records';
import { runMigrations } from '../runner';
import { ids, runReleasedMigrations, seedSpecSources, tableExists } from './specSourcesFixture';

// 051・052: ドリフトイベントの表と全文索引を削除する

const REMOVED = ['caravan_drift_events', 'caravan_drift_events_fts'];

describe('migration 051・052: ドリフトイベントの削除', () => {
  let tmpDir: string;
  let db: BetterSqlite3CaravanDb;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig052-test-'));
    db = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') });
    db.run('PRAGMA foreign_keys = ON');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('行の入った DB から表と索引を消し、検出対象だった実体は残す', () => {
    runReleasedMigrations(db);
    seedSpecSources(db);
    expect(ids(db, `SELECT id FROM caravan_drift_events`)).toEqual(['d']);

    runMigrations(db, (version) => version < 58);

    expect(REMOVED.filter((t) => tableExists(db, t))).toEqual([]);
    expect(ids(db, `SELECT name FROM sqlite_master WHERE name LIKE '%drift_events%'`)).toEqual([]);
    expect(ids(db, `SELECT id FROM caravan_entities WHERE id = 'sd-drift'`)).toEqual(['sd-drift']);
    expect(ids(db, `SELECT scope FROM caravan_pipeline_state`)).toEqual(['code_incremental']);
    expect(db.exec('PRAGMA foreign_key_check')[0]?.values ?? []).toEqual([]);
  });

  it('新規 DB にも残らない', () => {
    runMigrations(db);
    expect(REMOVED.filter((t) => tableExists(db, t))).toEqual([]);
  });

  it('FTS5 の無い環境で移行した DB を、FTS5 のある環境で開いても移行が止まらない', () => {
    const execMany = db.execMany.bind(db);
    jest.spyOn(db, 'execMany').mockImplementation((sql: string) => {
      if (sql.includes('__fts5_probe')) throw new Error('no such module: fts5');
      execMany(sql);
    });
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    runMigrations(db, (version) => version < 58);
    jest.restoreAllMocks();
    expect(tableExists(db, 'caravan_drift_events')).toBe(false);
    db.close();

    // FTS5 の有無は接続ごとに覚えるので、開き直す
    db = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') });
    runMigrations(db, (version) => version < 58);

    expect(tableExists(db, 'caravan_entities_fts')).toBe(true);
    expect(REMOVED.filter((t) => tableExists(db, t))).toEqual([]);
  });

  it('未登録の 044 を後から当てても失敗しない', () => {
    runMigrations(db, (version) => version < 58);
    expect(() => applyDestructivePurgeLegacyJudgmentRecords(db)).not.toThrow();
  });
});
