import type { CaravanDbConnection } from '../connection/types';

/**
 * 049: コード解析（AST）の取り込みを廃止したので、その表と派生行を削除する。
 *
 * - `caravan_code_facts`（表ごと）
 * - 取り込みが張った辺: `source_type = 'code'` で source_ref が `ast_node:` か `code_fact:` のもの。
 *   `code_fact:comment:` は判断コメント（ingestDecisionComments）の辺なので残す
 * - 取り込みだけが作るノード: Function と、消した辺の端点だった Library・File。File は属性が空のものに限る
 *   （属性があるのは fromTrailGraph が作った、パッケージに属するファイル）。
 *   fromTrailGraph は既存の行の属性を埋めないので、AST が先に作った File は、コードグラフにあっても属性が空のまま
 *   消えることがある。ウォーターマークを巻き戻し（025・029 と同じ）、次の取り込みで作り直させる。
 *   **辺・バグ修正・レビュー・ドリフト・superseded_by のどこかから参照されているノードは残す**
 * - 述語 `calls`・`extends`・`defines`（使う辺が残っていなければ）
 *
 * **行が残っている DB でも消す（戻せない）。** 読む経路も同じ版で消している。
 *
 * superseded_by は自己参照の外部キーで索引が無く、1 件消すたびに全ノードを走査する（実 DB の 1.7 万件で約 8 分）。
 * 消す間だけ索引を張る。
 *
 * 消したノードは contentless FTS5 に残るので、050 で索引を作り直す（042 と同じ理由で分ける）。
 * 1 トランザクションで行い、途中で失敗したら ROLLBACK して throw する（次回起動で再試行される）。
 * 再適用しても失敗しない。
 */
export function applyDestructiveDropCodeAstIngest(conn: CaravanDbConnection): void {
  conn.execMany('BEGIN');
  try {
    conn.execMany(`
      DROP TABLE IF EXISTS temp.mig049_edges;
      DROP TABLE IF EXISTS temp.mig049_entities;

      CREATE TEMP TABLE mig049_edges (id TEXT PRIMARY KEY, subject_id TEXT, object_id TEXT);
      INSERT INTO mig049_edges
        SELECT id, subject_entity_id, object_entity_id FROM caravan_edges
         WHERE source_type = 'code'
           AND (source_ref GLOB 'ast_node:*'
                OR (source_ref GLOB 'code_fact:*' AND source_ref NOT GLOB 'code_fact:comment:*'));
      DELETE FROM caravan_edges WHERE id IN (SELECT id FROM temp.mig049_edges);

      CREATE TEMP TABLE mig049_entities (id TEXT PRIMARY KEY);
      INSERT INTO mig049_entities
        SELECT id FROM caravan_entities
         WHERE (type = 'Function'
                OR (type = 'Library' AND id IN (SELECT object_id FROM temp.mig049_edges))
                OR (type = 'File' AND attributes_json = '{}'
                    AND id IN (SELECT subject_id FROM temp.mig049_edges
                               UNION SELECT object_id FROM temp.mig049_edges)))
           AND id NOT IN (SELECT subject_entity_id FROM caravan_edges)
           AND id NOT IN (SELECT object_entity_id FROM caravan_edges WHERE object_entity_id IS NOT NULL)
           AND id NOT IN (SELECT bug_entity_id FROM caravan_bug_fixes)
           AND id NOT IN (SELECT review_entity_id FROM caravan_reviews)
           AND id NOT IN (SELECT finding_entity_id FROM caravan_review_findings)
           AND id NOT IN (SELECT subject_entity_id FROM caravan_drift_events)
           AND id NOT IN (SELECT superseded_by FROM caravan_entities WHERE superseded_by IS NOT NULL);
      DELETE FROM caravan_entity_layout WHERE entity_id IN (SELECT id FROM temp.mig049_entities);
      CREATE INDEX mig049_superseded_by ON caravan_entities(superseded_by);
      DELETE FROM caravan_entities WHERE id IN (SELECT id FROM temp.mig049_entities);
      DROP INDEX mig049_superseded_by;

      DELETE FROM caravan_relation_types
       WHERE predicate IN ('calls', 'extends', 'defines')
         AND predicate NOT IN (SELECT predicate FROM caravan_edges);

      UPDATE caravan_pipeline_state SET last_processed_at = '1970-01-01T00:00:00.000Z'
       WHERE scope = 'code_incremental';

      DROP TABLE IF EXISTS caravan_code_facts;
      DROP TABLE temp.mig049_edges;
      DROP TABLE temp.mig049_entities;
    `);
    conn.execMany('COMMIT');
  } catch (err) {
    conn.execMany('ROLLBACK');
    throw err;
  }
}
