import * as os from 'os';
import type { CaravanDbConnection } from '../../../src/db/connection/types';
import * as path from 'path';
import * as fs from 'fs';
import { openCaravanBookDb } from '../../../src/db/connection';
import { BetterSqlite3CaravanDb } from '../../../src/db/connection/BetterSqlite3CaravanDb';
import { EXPECTED_MIGRATION_COUNTS, runMigrations } from '../../../src/db/migrations/runner';

/** 058（知識グラフの廃止）より前の DB。旧い表を使う過去の移行の検証に使う。 */
function openPre058(): { db: BetterSqlite3CaravanDb; close: () => void } {
  const db = BetterSqlite3CaravanDb.openInCaravan();
  db.run('PRAGMA foreign_keys = ON');
  runMigrations(db, (version) => version < 58);
  return { db, close: () => db.close() };
}

function makeTmpDb(): string {
  return path.join(os.tmpdir(), `memory-phase2_7_agent-${process.pid}-${Date.now()}.db`);
}

const TS = '2026-01-01T00:00:00.000Z';

function insertEntity(db: CaravanDbConnection, id: string, canonicalName: string): void {
  db.run(
    `INSERT INTO caravan_entities
       (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
     VALUES (?, 'Concept', ?, ?, ?, ?, ?)`,
    [id, canonicalName, canonicalName, TS, TS, TS],
  );
}

describe('Phase 2.7 migration (007_phase2_7_agent)', () => {
  const dbs: string[] = [];

  afterAll(() => {
    for (const p of dbs) {
      try {
        fs.unlinkSync(p);
      } catch (_) {}
    }
  });

  async function openFresh() {
    const tmpDb = makeTmpDb();
    dbs.push(tmpDb);
    return openCaravanBookDb(tmpDb);
  }

  // ── source_kind ─────────────────────────────────────────────────────────────

  test('caravan_reviews.source_kind rejects invalid value after migration', async () => {
    const { db, close } = openPre058();
    insertEntity(db, 'ent-inv-1', 'inv-concept-1');
    expect(() => {
      db.run(
        `INSERT INTO caravan_reviews
           (source_path, id, source_kind, source_ref, review_entity_id, target_kind, title, reviewed_at, recorded_at)
         VALUES ('log.md', ?, 'invalid_source', 'ref/x', ?, 'code', 'Bad', ?, ?)`,
        ['rv-inv-1', 'ent-inv-1', TS, TS],
      );
    }).toThrow();
    close();
  }, 30000);

  // ── Version and idempotency ─────────────────────────────────────────────────

  test('_migrations has version=7 (and 1–6)', async () => {
    const { db, close } = await openFresh();
    const result = db.exec('SELECT version FROM _migrations ORDER BY version');
    const versions = (result[0]?.values ?? []).map((r) => r[0] as number);
    expect(versions).toContain(1);
    expect(versions).toContain(2);
    expect(versions).toContain(3);
    expect(versions).toContain(4);
    expect(versions).toContain(5);
    expect(versions).toContain(6);
    expect(versions).toContain(7);
    close();
  }, 30000);

  test('migration is idempotent: open twice → COUNT=7', async () => {
    const tmpDb = makeTmpDb();
    dbs.push(tmpDb);

    const { save: save1, close: close1 } = await openCaravanBookDb(tmpDb);
    save1();
    close1();

    const { db: db2, close: close2 } = await openCaravanBookDb(tmpDb);
    const result = db2.exec('SELECT COUNT(*) FROM _migrations');
    const count = result[0]?.values[0][0] as number;
    expect(EXPECTED_MIGRATION_COUNTS).toContain(count); // 件数は runner から導出（FTS5 非対応環境は 1 件少ない）
    close2();
  }, 30000);

  // ── FK integrity after 12-step migration ────────────────────────────────────

  test('foreign_key_check returns zero violations after migration', async () => {
    const { db, close } = await openFresh();
    const violations = db.exec('PRAGMA foreign_key_check');
    const rows = violations[0]?.values ?? [];
    expect(rows).toHaveLength(0);
    close();
  }, 30000);
});
