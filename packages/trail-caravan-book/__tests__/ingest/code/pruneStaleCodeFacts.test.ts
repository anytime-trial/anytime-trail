import { BetterSqlite3CaravanDb } from '../../../src/db/connection/BetterSqlite3CaravanDb';
import { runMigrations } from '../../../src/db/migrations/runner';
import { pruneStaleCodeFacts } from '../../../src/ingest/code/pruneStaleCodeFacts';

const AT = '2026-01-01T00:00:00.000Z';

function makeDb(): BetterSqlite3CaravanDb {
  const db = BetterSqlite3CaravanDb.openInCaravan();
  db.run('PRAGMA foreign_keys = ON');
  runMigrations(db);
  for (const id of ['ent-a', 'ent-b', 'ent-c']) {
    db.run(
      `INSERT INTO caravan_entities (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
       VALUES (?, 'File', ?, ?, ?, ?, ?)`,
      [id, id, id, AT, AT, AT],
    );
  }
  return db;
}

function insertFact(
  db: BetterSqlite3CaravanDb,
  f: { id: string; sha: string | null; value: string; symbol?: string | null; repo?: string },
): void {
  db.run(
    `INSERT INTO caravan_code_facts (id, repo_name, file_path, symbol_path, fact_type, fact_value, commit_sha, recorded_at)
     VALUES (?, ?, 'src/a.ts', ?, 'calls', ?, ?, ?)`,
    [f.id, f.repo ?? 'repo', f.symbol ?? null, f.value, f.sha, AT],
  );
}

function insertEdge(db: BetterSqlite3CaravanDb, id: string, object: string, sourceRef: string): void {
  db.run(
    `INSERT INTO caravan_edges (id, subject_entity_id, predicate, object_entity_id, valid_from, recorded_at,
                                source_type, source_ref, confidence, confidence_label, modality)
     VALUES (?, 'ent-a', 'calls', ?, ?, ?, 'code', ?, 1.0, 'EXTRACTED', 'asserted')`,
    [id, object, AT, AT, sourceRef],
  );
}

const factIds = (db: BetterSqlite3CaravanDb): unknown[] =>
  (db.exec('SELECT id FROM caravan_code_facts ORDER BY id')[0]?.values ?? []).map((r) => r[0]);

const refOf = (db: BetterSqlite3CaravanDb, id: string): unknown =>
  db.exec('SELECT source_ref FROM caravan_edges WHERE id = ?', [id])[0]?.values[0]?.[0];

describe('pruneStaleCodeFacts', () => {
  it('同じ事実が最新断面にある辺は出典を張り替え、古い行を消す', () => {
    const db = makeDb();
    insertFact(db, { id: 'old-1', sha: 'old', value: 'x' });
    insertFact(db, { id: 'new-1', sha: 'new', value: 'x' });
    insertEdge(db, 'edge-1', 'ent-b', 'code_fact:old-1');

    expect(pruneStaleCodeFacts(db, 'repo', 'new')).toEqual({ facts_deleted: 1, edges_repointed: 1 });
    expect(factIds(db)).toEqual(['new-1']);
    expect(refOf(db, 'edge-1')).toBe('code_fact:new-1');
  });

  it('最新断面に無い事実でも、辺が出典にしている行は残す', () => {
    const db = makeDb();
    insertFact(db, { id: 'old-ref', sha: 'old', value: 'gone' });
    insertFact(db, { id: 'old-free', sha: 'old', value: 'gone-too' });
    // symbol_path だけが違う行は別の事実なので、張り替え先にしない
    insertFact(db, { id: 'new-1', sha: 'new', value: 'gone', symbol: 'src/a.ts#f' });
    insertEdge(db, 'edge-1', 'ent-b', 'code_fact:old-ref');
    insertEdge(db, 'edge-2', 'ent-c', 'code_fact:comment:src/a.ts#1');

    expect(pruneStaleCodeFacts(db, 'repo', 'new')).toEqual({ facts_deleted: 1, edges_repointed: 0 });
    expect(factIds(db)).toEqual(['new-1', 'old-ref']);
    expect(refOf(db, 'edge-1')).toBe('code_fact:old-ref');
    expect(refOf(db, 'edge-2')).toBe('code_fact:comment:src/a.ts#1');
  });

  it('他リポジトリの断面と、最新断面が空のときの古い断面には触れない', () => {
    const db = makeDb();
    insertFact(db, { id: 'other', sha: 'old', value: 'x', repo: 'other-repo' });
    insertFact(db, { id: 'old-1', sha: 'old', value: 'x' });

    expect(pruneStaleCodeFacts(db, 'repo', 'new')).toEqual({ facts_deleted: 0, edges_repointed: 0 });
    expect(factIds(db)).toEqual(['old-1', 'other']);
  });

  it('コミット不明の古い行も対象にする', () => {
    const db = makeDb();
    insertFact(db, { id: 'null-sha', sha: null, value: 'x' });
    insertFact(db, { id: 'new-1', sha: 'new', value: 'x' });

    expect(pruneStaleCodeFacts(db, 'repo', 'new').facts_deleted).toBe(1);
    expect(factIds(db)).toEqual(['new-1']);
  });
});
