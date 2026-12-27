import type { CaravanDbConnection } from '../../db/connection/types';

export interface PruneStaleCodeFactsResult {
  facts_deleted: number;
  edges_repointed: number;
}

/** `caravan_edges.source_ref` が fact を指すときの接頭辞（`code_fact:<fact id>`）。 */
const REF_PREFIX = 'code_fact:';

/**
 * `repoName` の caravan_code_facts を `currentSha` の断面だけに絞る。
 *
 * fact は取込のたびにコミット単位で全量入るため、消さないと断面の数だけ膨らむ。
 * 辺は最初に作られたときの fact を出典に持ち続けるので、次の順で出典を保つ:
 * 1. 同じ事実が最新断面にある辺は、出典をそちらへ張り替える
 * 2. 最新断面に無い事実でも、辺が出典にしている行は残す
 *
 * 最新断面が 0 行なら何もしない（取込の失敗で全断面を失わないため）。
 */
export function pruneStaleCodeFacts(
  db: CaravanDbConnection,
  repoName: string,
  currentSha: string,
): PruneStaleCodeFactsResult {
  const current = db.exec(
    'SELECT 1 FROM caravan_code_facts WHERE repo_name = ? AND commit_sha = ? LIMIT 1',
    [repoName, currentSha],
  );
  if (!current[0]?.values.length) return { facts_deleted: 0, edges_repointed: 0 };

  db.run('SAVEPOINT prune_code_facts');
  try {
    db.run('DROP TABLE IF EXISTS temp.prune_fact_refs');
    db.run(
      `CREATE TEMP TABLE prune_fact_refs AS
       SELECT e.id AS edge_id, o.id AS old_id,
              (SELECT n.id FROM caravan_code_facts n
                WHERE n.repo_name = o.repo_name AND n.file_path = o.file_path
                  AND n.symbol_path IS o.symbol_path
                  AND n.fact_type = o.fact_type AND n.fact_value = o.fact_value
                  AND n.commit_sha = ?) AS new_id
         FROM caravan_edges e
         JOIN caravan_code_facts o ON o.id = substr(e.source_ref, ${REF_PREFIX.length + 1})
        WHERE e.source_ref LIKE '${REF_PREFIX}%'
          AND o.repo_name = ? AND o.commit_sha IS NOT ?`,
      [currentSha, repoName, currentSha],
    );
    db.run('CREATE INDEX temp.idx_prune_fact_refs_edge ON prune_fact_refs(edge_id)');

    db.run(
      `UPDATE caravan_edges
          SET source_ref = '${REF_PREFIX}' ||
              (SELECT r.new_id FROM temp.prune_fact_refs r WHERE r.edge_id = caravan_edges.id)
        WHERE id IN (SELECT edge_id FROM temp.prune_fact_refs WHERE new_id IS NOT NULL)`,
    );
    const edgesRepointed = db.getRowsModified();

    db.run(
      `DELETE FROM caravan_code_facts
        WHERE repo_name = ? AND commit_sha IS NOT ?
          AND id NOT IN (SELECT old_id FROM temp.prune_fact_refs WHERE new_id IS NULL)`,
      [repoName, currentSha],
    );
    const factsDeleted = db.getRowsModified();

    db.run('DROP TABLE temp.prune_fact_refs');
    db.run('RELEASE prune_code_facts');
    return { facts_deleted: factsDeleted, edges_repointed: edgesRepointed };
  } catch (err) {
    db.run('ROLLBACK TO prune_code_facts');
    db.run('RELEASE prune_code_facts');
    throw err;
  }
}
