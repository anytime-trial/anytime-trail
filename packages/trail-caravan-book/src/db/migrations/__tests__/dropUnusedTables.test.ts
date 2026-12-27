import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { applyDestructivePurgeLegacyJudgmentRecords } from '../044_purge_legacy_judgment_records';
import { applyDestructiveDropUnusedTables } from '../048_drop_unused_tables';
import { runMigrations } from '../runner';
import { ftsIds, ids, runReleasedMigrations, seedSpecSources, tableExists } from './specSourcesFixture';

// 047・048: 書き手のいない表（会話エピソード・レビューの実行・辺の無効化）を削除する

const AT = '2026-12-01T00:00:00.000Z';
const REMOVED = [
  'caravan_episodes',
  'caravan_episodes_fts',
  'caravan_episode_entities',
  'caravan_review_runs',
  'caravan_edge_invalidations',
  'caravan_spec_documents',
  'caravan_spec_doc_entities',
];

function insertBugFix(db: BetterSqlite3CaravanDb, id: string): void {
  db.run(
    `INSERT INTO caravan_bug_fixes
       (id, commit_sha, bug_entity_id, package, category, subject_summary, committed_at, recorded_at)
     VALUES (?, ?, 'file', 'p', 'logic', 's', ?, ?)`,
    [id, `sha-${id}`, AT, AT],
  );
}

/** 会話の取り込みが動いていた頃の行（表ごと消える） */
function seedConversation(db: BetterSqlite3CaravanDb): void {
  db.run(
    `INSERT INTO caravan_episodes
       (id, session_id, message_uuid_start, message_uuid_end, agent_runtime, model, valid_from, recorded_at, raw_excerpt)
     VALUES ('ep', 's', 'm1', 'm2', 'claude_code', 'x', ?, ?, 'text')`,
    [AT, AT],
  );
  db.run(`INSERT INTO caravan_episode_entities (episode_id, entity_id) VALUES ('ep', 'file')`);
  insertBugFix(db, 'bf-old');
  db.run(`UPDATE caravan_bug_fixes SET root_cause_episode_id = 'ep' WHERE id = 'bf-old'`);
}

describe('migration 047・048: 書き手のいない表の削除', () => {
  let tmpDir: string;
  let db: BetterSqlite3CaravanDb;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig048-test-'));
    db = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') });
    db.run('PRAGMA foreign_keys = ON');
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('新規 DB にも、2.4.2 が作った行の入った DB にも、対象の表が残らない', () => {
    runReleasedMigrations(db);
    seedSpecSources(db);
    seedConversation(db);
    expect(REMOVED.filter((t) => !tableExists(db, t))).toEqual([]);

    runMigrations(db);

    expect(REMOVED.filter((t) => tableExists(db, t))).toEqual([]);
    // 41 → 42 → 48 の順に当たり、共有ノードと他ソースの辺は残り、消したノードは検索から外れる
    expect(ids(db, `SELECT id FROM caravan_edges ORDER BY id`)).toEqual(['e-code']);
    expect(ids(db, `SELECT id FROM caravan_entities ORDER BY id`)).toEqual(['c4-shared', 'claim', 'file', 'sd-drift']);
    expect(ftsIds(db, 'zzspecdocalpha')).toEqual([]);
    expect(ftsIds(db, 'zzfilenode')).toHaveLength(1);
    expect(db.exec('PRAGMA foreign_key_check')[0]?.values ?? []).toEqual([]);

    const fresh = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'fresh.db') });
    runMigrations(fresh);
    expect(REMOVED.filter((t) => tableExists(fresh, t))).toEqual([]);
    fresh.close();
  });

  it('バグ修正の行は残し、消えた表への外部キー列を落とすので、外部キー有効のまま追記できる', () => {
    runReleasedMigrations(db);
    seedSpecSources(db);
    seedConversation(db);

    runMigrations(db);

    expect(ids(db, `SELECT name FROM pragma_table_info('caravan_bug_fixes')`)).not.toContain('root_cause_episode_id');
    insertBugFix(db, 'bf-new');
    expect(ids(db, `SELECT id FROM caravan_bug_fixes ORDER BY id`)).toEqual(['bf-new', 'bf-old']);
  });

  it('再適用しても失敗しない', () => {
    runMigrations(db);
    expect(() => applyDestructiveDropUnusedTables(db)).not.toThrow();
  });

  it('途中で失敗したら全体を巻き戻して throw する', () => {
    runReleasedMigrations(db);
    seedSpecSources(db);
    seedConversation(db);
    const execMany = db.execMany.bind(db);
    jest.spyOn(db, 'execMany').mockImplementation((sql: string) => {
      if (sql.includes('DROP TABLE IF EXISTS caravan_episodes')) throw new Error('boom');
      execMany(sql);
    });

    expect(() => applyDestructiveDropUnusedTables(db)).toThrow(/boom/);

    jest.restoreAllMocks();
    expect(ids(db, `SELECT root_cause_episode_id FROM caravan_bug_fixes`)).toEqual(['ep']);
    expect(tableExists(db, 'caravan_episodes')).toBe(true);
  });

  it('未登録の 044 を、辺の無効化の表が消えた後の DB にも当てられる', () => {
    runMigrations(db);
    expect(() => applyDestructivePurgeLegacyJudgmentRecords(db)).not.toThrow();
  });
});
