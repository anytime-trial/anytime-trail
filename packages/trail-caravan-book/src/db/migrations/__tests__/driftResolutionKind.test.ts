import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../../migrations/runner';
import { applyDriftResolutionKind } from '../039_drift_resolution_kind';

// K8（FR-50）: ずれの解消を「是正」と「意図的な逸脱」に分けて記録する

const TS = '2026-12-01T00:00:00.000Z';

function makeDb(): BetterSqlite3CaravanDb {
  const db = BetterSqlite3CaravanDb.openInCaravan();
  db.run('PRAGMA foreign_keys = ON');
  // 表は 052 が消すので、その手前まで当てる
  runMigrations(db, (version) => version < 51);
  db.run(
    `INSERT INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
     VALUES ('e1', 'Concept', 'c', 'C', ?, ?, ?)`,
    [TS, TS, TS],
  );
  return db;
}

function insertEvent(db: BetterSqlite3CaravanDb, id: string, predicate: string): void {
  db.run(
    `INSERT INTO caravan_drift_events (id, subject_entity_id, predicate, drift_type, severity, detected_at)
     VALUES (?, 'e1', ?, 'spec_vs_code', 'warn', ?)`,
    [id, predicate, TS],
  );
}

describe('migration 039: caravan_drift_events.resolution_kind', () => {
  it('列を足して記帳する。再適用しても失敗しない', () => {
    const db = makeDb();
    try {
      const cols = db.exec(`SELECT name FROM pragma_table_info('caravan_drift_events')`)[0]?.values.map((r) => r[0]);
      expect(cols).toContain('resolution_kind');
      expect(db.exec(`SELECT 1 FROM _migrations WHERE version = 39`)[0]?.values ?? []).toHaveLength(1);
      expect(() => applyDriftResolutionKind(db)).not.toThrow();
    } finally {
      db.close();
    }
  });

  it('区分は決まった 2 値だけで、未解消の行には付けられない', () => {
    const db = makeDb();
    try {
      insertEvent(db, 'ev1', 'p1');
      expect(() => db.run(`UPDATE caravan_drift_events SET resolution_kind = 'fixed' WHERE id = 'ev1'`)).toThrow(/CHECK/);
      expect(() =>
        db.run(`UPDATE caravan_drift_events SET resolved_at = ?, resolution_kind = 'other' WHERE id = 'ev1'`, [TS]),
      ).toThrow(/CHECK/);
    } finally {
      db.close();
    }
  });
});
