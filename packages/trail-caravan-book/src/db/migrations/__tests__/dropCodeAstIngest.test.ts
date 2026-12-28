import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { rebuildContentlessFtsIndexes } from '../../../maintenance/rebuildContentlessFts';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { applyDestructiveDropCodeAstIngest } from '../049_drop_code_ast_ingest';
import { runMigrations } from '../runner';
import { ftsIds, ids, tableExists } from './specSourcesFixture';

const AT = '2026-12-01T00:00:00.000Z';

function seed(db: BetterSqlite3CaravanDb): void {
  const entity = (id: string, type: string, attributes = '{}'): void => {
    db.run(
      `INSERT INTO caravan_entities (id, type, canonical_name, display_name, attributes_json, first_seen_at, last_updated_at, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, type, id, `zz${id.replaceAll('-', '')}`, attributes, AT, AT, AT],
    );
  };
  const edge = (id: string, s: string, p: string, o: string, type: string, ref: string, validTo: string | null = null): void => {
    db.run(
      `INSERT INTO caravan_edges (id, subject_entity_id, predicate, object_entity_id, valid_from, valid_to, recorded_at, source_type, source_ref)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, s, p, o, AT, validTo, AT, type, ref],
    );
  };
  entity('pkg', 'Package');
  entity('file-graph', 'File', '{"package":"p"}'); // fromTrailGraph が作ったファイル
  entity('file-lonely', 'File', '{"package":""}'); // 同上。パッケージが無く、AST の辺しか持たない
  entity('file-ast', 'File'); // AST の取り込みだけが作ったファイル
  entity('file-bug', 'File'); // バグ修正も指すファイル
  entity('file-other', 'File'); // AST の辺と無関係の孤立ファイル
  entity('fn', 'Function');
  entity('fn-drift', 'Function');
  entity('lib', 'Library');
  entity('bug', 'Bug');
  entity('decision', 'Decision');

  edge('e-pkg', 'pkg', 'relates_to', 'file-graph', 'code', 'activity_current_code_graphs#r');
  edge('e-defines', 'file-ast', 'defines', 'fn', 'code', 'ast_node:a#fn');
  edge('e-calls', 'file-graph', 'calls', 'file-ast', 'code', 'code_fact:f1');
  edge('e-extends', 'file-lonely', 'extends', 'file-ast', 'code', 'code_fact:f2');
  edge('e-import', 'file-bug', 'relates_to', 'file-graph', 'code', 'code_fact:f3');
  edge('e-import-old', 'file-graph', 'relates_to', 'file-bug', 'code', 'code_fact:f4', AT);
  edge('e-lib', 'file-graph', 'depends_on', 'lib', 'code', 'code_fact:f5');
  edge('e-comment', 'decision', 'rationale_for', 'file-graph', 'code', 'code_fact:comment:a.ts#1');
  edge('e-bug', 'bug', 'affects', 'file-bug', 'bug_history', 'commit#1');

  db.run(
    `INSERT INTO caravan_drift_events (id, subject_entity_id, predicate, drift_type, severity, detected_at)
     VALUES ('d', 'fn-drift', 'p', 'review_vs_code', 'warn', ?)`,
    [AT],
  );
  db.run(
    `INSERT INTO caravan_entity_layout (entity_id, x, y, community_id, graph_version, recorded_at)
     VALUES ('fn', 0, 0, 1, 'g', ?), ('file-graph', 1, 1, 1, 'g', ?)`,
    [AT, AT],
  );
  db.run(
    `INSERT INTO caravan_code_facts (id, repo_name, file_path, fact_type, fact_value, recorded_at)
     VALUES ('f1', 'r', 'a.ts', 'calls', 'x', ?)`,
    [AT],
  );
  rebuildContentlessFtsIndexes(db);
}

describe('migration 049・050: コード解析（AST）の取り込みが残したデータの削除', () => {
  let tmpDir: string;
  let db: BetterSqlite3CaravanDb;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig049-test-'));
    db = new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') });
    db.run('PRAGMA foreign_keys = ON');
    runMigrations(db, (version) => version <= 48);
    seed(db);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('AST 由来の表・辺・ノード・述語だけを消し、ほかの取り込みの行は残す', () => {
    runMigrations(db, (version) => version < 58);

    expect(tableExists(db, 'caravan_code_facts')).toBe(false);
    expect(ids(db, 'SELECT id FROM caravan_edges ORDER BY id')).toEqual(['e-bug', 'e-comment', 'e-pkg']);
    expect(ids(db, 'SELECT id FROM caravan_entities ORDER BY id')).toEqual([
      'bug', 'decision', 'file-bug', 'file-graph', 'file-lonely', 'file-other', 'fn-drift', 'pkg',
    ]);
    expect(ids(db, 'SELECT entity_id FROM caravan_entity_layout')).toEqual(['file-graph']);
    expect(ids(db, `SELECT predicate FROM caravan_relation_types WHERE predicate IN ('calls', 'extends', 'defines')`)).toEqual([]);
    expect(db.exec('PRAGMA foreign_key_check')[0]?.values ?? []).toEqual([]);
  });

  it('消したノードは全文索引からも外れ、残したノードは引ける', () => {
    expect(ftsIds(db, 'zzfileast')).toHaveLength(1);
    runMigrations(db, (version) => version < 58);
    expect(ftsIds(db, 'zzfileast')).toEqual([]);
    expect(ftsIds(db, 'zzfilegraph')).toHaveLength(1);
  });

  it('ほかの取り込みの辺が使っている述語は残す', () => {
    db.run(
      `INSERT INTO caravan_edges (id, subject_entity_id, predicate, object_entity_id, valid_from, recorded_at, source_type, source_ref)
       VALUES ('e-conv', 'bug', 'extends', 'pkg', ?, ?, 'conversation', 'x')`,
      [AT, AT],
    );
    runMigrations(db, (version) => version < 58);
    expect(ids(db, `SELECT predicate FROM caravan_relation_types WHERE predicate IN ('calls', 'extends', 'defines')`)).toEqual(['extends']);
  });

  it('消えたファイルを次の取り込みが作り直せるよう、コードの取り込みだけウォーターマークを巻き戻す', () => {
    db.run(
      `INSERT INTO caravan_pipeline_state (scope, status, last_processed_at)
       VALUES ('code_incremental', 'idle', ?), ('review_incremental', 'idle', ?)`,
      [AT, AT],
    );
    runMigrations(db, (version) => version < 58);
    // review_incremental の行は 054 が消す
    expect(ids(db, `SELECT scope || ' ' || last_processed_at FROM caravan_pipeline_state ORDER BY scope`)).toEqual([
      'code_incremental 1970-01-01T00:00:00.000Z',
    ]);
  });

  it('再適用しても失敗しない', () => {
    // 049 が読む caravan_drift_events は 052 が消すので、その手前まで当てる
    runMigrations(db, (version) => version < 51);
    expect(() => applyDestructiveDropCodeAstIngest(db)).not.toThrow();
  });

  it('途中で失敗したら全体を巻き戻して throw する', () => {
    db.run(`CREATE TRIGGER block BEFORE DELETE ON caravan_relation_types BEGIN SELECT RAISE(ABORT, 'boom'); END`);

    expect(() => applyDestructiveDropCodeAstIngest(db)).toThrow(/boom/);

    expect(tableExists(db, 'caravan_code_facts')).toBe(true);
    expect(ids(db, `SELECT id FROM caravan_edges WHERE id = 'e-calls'`)).toEqual(['e-calls']);
  });
});
