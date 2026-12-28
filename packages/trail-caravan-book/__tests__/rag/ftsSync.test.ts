import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import { openCaravanBookDb } from '../../src/db/connection';
import type { CaravanDbConnection } from '../../src/db/connection/types';
import {
  aliasesJsonToText,
  upsertEntityFts,
  deleteEntityFts,
} from '../../src/rag/ftsSync';

function makeTmpDb(): string {
  return path.join(os.tmpdir(), `memory-ftssync-${process.pid}-${Date.now()}-${Math.random()}.db`);
}

describe('aliasesJsonToText (pure function)', () => {
  test('JSON 配列を半角スペース区切り文字列に変換', () => {
    expect(aliasesJsonToText('["foo","bar","baz"]')).toBe('foo bar baz');
  });

  test('空配列は空文字', () => {
    expect(aliasesJsonToText('[]')).toBe('');
  });

  test('空文字 / null / undefined は空文字', () => {
    expect(aliasesJsonToText('')).toBe('');
    expect(aliasesJsonToText(null as unknown as string)).toBe('');
    expect(aliasesJsonToText(undefined as unknown as string)).toBe('');
  });

  test('壊れた JSON は空文字 (throw しない)', () => {
    expect(aliasesJsonToText('not-json')).toBe('');
  });

  test('文字列以外の要素は除外する', () => {
    expect(aliasesJsonToText('["foo", 1, null, "bar"]')).toBe('foo bar');
  });

  test('オブジェクトや配列以外の JSON は空文字', () => {
    expect(aliasesJsonToText('{"a": 1}')).toBe('');
    expect(aliasesJsonToText('"plain string"')).toBe('');
  });
});

describe('upsertEntityFts / deleteEntityFts', () => {
  const dbs: string[] = [];
  let db: CaravanDbConnection;
  let close: () => void;

  beforeEach(async () => {
    const tmpDb = makeTmpDb();
    dbs.push(tmpDb);
    const opened = await openCaravanBookDb(tmpDb);
    db = opened.db;
    close = opened.close;
    db.run(
      `INSERT INTO caravan_entities
        (id, type, canonical_name, display_name, summary, aliases_json,
         first_seen_at, last_updated_at, recorded_at)
       VALUES
        ('e1','Function','foo_bar','fooBar','foo bar function','["foo","bar"]',
         '2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')`,
    );
  });

  afterEach(() => {
    close();
  });

  afterAll(() => {
    for (const p of dbs) {
      try {
        fs.unlinkSync(p);
      } catch (_) {
        // ignore
      }
    }
  });

  test('upsert で FTS に display_name / summary / aliases が投入される', () => {
    upsertEntityFts(db, 'e1');
    const matchFoo = db.exec(
      `SELECT count(*) FROM caravan_entities_fts WHERE caravan_entities_fts MATCH 'foo'`,
    );
    expect(matchFoo[0]?.values[0][0]).toBeGreaterThan(0);
    const matchFn = db.exec(
      `SELECT count(*) FROM caravan_entities_fts WHERE caravan_entities_fts MATCH 'function'`,
    );
    expect(matchFn[0]?.values[0][0]).toBeGreaterThan(0);
  });

  test('同じ id への upsert は冪等 (重複しない)', () => {
    upsertEntityFts(db, 'e1');
    upsertEntityFts(db, 'e1');
    const count = db.exec(`SELECT count(*) FROM caravan_entities_fts`);
    expect(count[0]?.values[0][0]).toBe(1);
  });

  test('存在しない id への upsert は何もしない', () => {
    expect(() => upsertEntityFts(db, 'nonexistent')).not.toThrow();
    const count = db.exec(`SELECT count(*) FROM caravan_entities_fts`);
    expect(count[0]?.values[0][0]).toBe(0);
  });

  test('delete で FTS から除去される', () => {
    upsertEntityFts(db, 'e1');
    deleteEntityFts(db, 'e1');
    const matchFoo = db.exec(
      `SELECT count(*) FROM caravan_entities_fts WHERE caravan_entities_fts MATCH 'foo'`,
    );
    expect(matchFoo[0]?.values[0][0]).toBe(0);
  });

  test('存在しない id への delete は throw しない', () => {
    expect(() => deleteEntityFts(db, 'nonexistent')).not.toThrow();
  });
});
