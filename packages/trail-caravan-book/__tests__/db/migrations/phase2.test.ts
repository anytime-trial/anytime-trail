import * as os from 'os';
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
  return path.join(os.tmpdir(), `memory-phase2-${process.pid}-${Date.now()}.db`);
}

describe('Phase 2 migration', () => {
  const dbs: string[] = [];

  afterAll(() => {
    for (const p of dbs) {
      try {
        fs.unlinkSync(p);
      } catch (_) {
        // ignore
      }
    }
  });

  async function openFresh(): Promise<ReturnType<typeof openCaravanBookDb>> {
    const tmpDb = makeTmpDb();
    dbs.push(tmpDb);
    return openCaravanBookDb(tmpDb);
  }

  test('seed: rationale_for relation type exists', async () => {
    const { db, close } = openPre058();

    const result = db.exec(
      "SELECT predicate FROM caravan_relation_types WHERE predicate = 'rationale_for'"
    );
    expect(result[0]?.values?.length).toBe(1);

    close();
  }, 30000);

  test('seed: imports_module relation type exists', async () => {
    const { db, close } = openPre058();

    const result = db.exec(
      "SELECT predicate FROM caravan_relation_types WHERE predicate = 'imports_module'"
    );
    expect(result[0]?.values?.length).toBe(1);

    close();
  }, 30000);

  test('_migrations has version=2 entry', async () => {
    const { db, close } = await openFresh();

    const result = db.exec('SELECT version FROM _migrations ORDER BY version');
    const versions = (result[0]?.values ?? []).map((r) => r[0] as number);

    expect(versions).toContain(1);
    expect(versions).toContain(2);

    close();
  }, 30000);

  test('migration is idempotent (open twice, no error)', async () => {
    const tmpDb = makeTmpDb();
    dbs.push(tmpDb);

    const { db: db1, save: save1, close: close1 } = await openCaravanBookDb(tmpDb);
    save1();
    close1();

    const { db: db2, close: close2 } = await openCaravanBookDb(tmpDb);
    const result = db2.exec('SELECT COUNT(*) FROM _migrations');
    const count = result[0]?.values[0][0] as number;
    // migrations 1–7, each applied exactly once
    expect(EXPECTED_MIGRATION_COUNTS).toContain(count); // 件数は runner から導出（FTS5 非対応環境は 1 件少ない）
    close2();
  }, 30000);
});
