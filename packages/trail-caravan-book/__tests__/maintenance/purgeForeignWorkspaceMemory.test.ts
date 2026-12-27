/**
 * 他ワークスペース由来の記憶の「数える」「削除する」を検査する。
 *
 * 削除は永続データの破棄なので、数える関数が書き込まないこと・判定不能な行を
 * 巻き添えにしないことを、削除そのものと同じ重みで確かめる。
 */

import { BetterSqlite3CaravanDb } from '../../src/db/connection/BetterSqlite3CaravanDb';
import {
  countForeignWorkspaceMemory,
  unsafePurgeForeignWorkspaceMemory,
} from '../../src/maintenance/purgeForeignWorkspaceMemory';
import { allWorkspacesScope, ownWorkspaceScope } from '../../src/ingest/workspaceScope';

const TS = '2026-08-01T00:00:00.000Z';
const OWN = 'anytime-markdown';
const FOREIGN = 'anytime-trade';

async function makeCaravanDb(): Promise<BetterSqlite3CaravanDb> {
  const db = BetterSqlite3CaravanDb.openInCaravan();
  db.run('PRAGMA foreign_keys = ON');
  const { runMigrations } = await import('../../src/db/migrations/runner');
  runMigrations(db);
  return db;
}

function insertEntity(
  db: BetterSqlite3CaravanDb,
  id: string,
  name: string,
  type: 'Concept' | 'Review' | 'ReviewFinding' = 'Concept',
  validUntil: string | null = null,
): void {
  db.run(
    `INSERT INTO caravan_entities
       (id, type, canonical_name, display_name, valid_until,
        first_seen_at, last_updated_at, recorded_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, type, name, name, validUntil, TS, TS, TS],
  );
}

/** Review / ReviewFinding エンティティを端点に持つエッジ（flagged / addresses 相当）。 */
function insertReviewEdge(
  db: BetterSqlite3CaravanDb,
  id: string,
  subjectId: string,
  objectId: string,
): void {
  db.run(
    `INSERT INTO caravan_edges
       (id, subject_entity_id, predicate, object_entity_id, valid_from, recorded_at,
        source_type, source_ref)
     VALUES (?, ?, 'relates_to', ?, ?, ?, 'review', ?)`,
    [id, subjectId, objectId, TS, TS, id],
  );
}

function insertSessionReview(db: BetterSqlite3CaravanDb, id: string, workspace: string): void {
  insertEntity(db, `${id}-entity`, `review-${id}`, 'Review');
  insertEntity(db, `${id}-finding-entity`, `finding-${id}`, 'ReviewFinding');
  db.run(
    `INSERT INTO caravan_reviews
       (id, source_kind, source_ref, review_entity_id, target_kind, title,
        reviewed_at, recorded_at, workspace)
     VALUES (?, 'session', ?, ?, 'code', 'title', ?, ?, ?)`,
    [id, `ref-${id}`, `${id}-entity`, TS, TS, workspace],
  );
  db.run(
    `INSERT INTO caravan_review_findings
       (id, review_id, finding_entity_id, finding_index, finding_text, recorded_at)
     VALUES (?, ?, ?, 0, 'finding', ?)`,
    [`${id}-f0`, id, `${id}-finding-entity`, TS],
  );
  insertReviewEdge(db, `${id}-edge`, `${id}-entity`, `${id}-finding-entity`);
}

async function makeFixture(): Promise<{ memDb: BetterSqlite3CaravanDb }> {
  const memDb = await makeCaravanDb();
  // 自・他どちらのワークスペースとも紐付かない共有ノード
  insertEntity(memDb, 'ent-1', 'shared-concept');

  insertSessionReview(memDb, 'rev-own', OWN);
  insertSessionReview(memDb, 'rev-foreign', FOREIGN);
  // workspace が未解決で、どのワークスペースのものか判定できないレビュー
  insertSessionReview(memDb, 'rev-unknown', '');

  // runReviewBackfill の空殻除去による意図的な soft delete（owner 行なし・valid_until あり）。
  insertEntity(memDb, 'ent-shell-review', 'shell-review', 'Review', TS);
  return { memDb };
}

function tableIds(db: BetterSqlite3CaravanDb, sql: string): string[] {
  return (db.exec(sql)[0]?.values ?? []).map((r) => r[0] as string).sort();
}

describe('countForeignWorkspaceMemory', () => {
  it('他ワークスペース由来の行だけを数え、判定不能な行は別枠にする', async () => {
    const { memDb } = await makeFixture();
    const counts = countForeignWorkspaceMemory({ db: memDb, scope: ownWorkspaceScope(OWN) });
    expect(counts).toEqual({
      reviews: 1,
      reviewFindings: 1,
      // rev-foreign の Review + ReviewFinding エンティティ（削除で孤立する分）。
      reviewEntities: 2,
      reviewEdges: 0,
      retainedReviewEntities: 0,
      unresolvedReviews: 1,
    });
    memDb.close();
  });

  it('数えるだけで 1 行も消さない', async () => {
    const { memDb } = await makeFixture();
    countForeignWorkspaceMemory({ db: memDb, scope: ownWorkspaceScope(OWN) });
    expect(tableIds(memDb, `SELECT id FROM caravan_reviews`)).toEqual(['rev-foreign', 'rev-own', 'rev-unknown']);
    memDb.close();
  });

  it('scope=all では対象 0 件（限定していないので消すものが無い）', async () => {
    const { memDb } = await makeFixture();
    const counts = countForeignWorkspaceMemory({ db: memDb, scope: allWorkspacesScope() });
    expect(counts.reviews).toBe(0);
    memDb.close();
  });
});

describe('unsafePurgeForeignWorkspaceMemory', () => {
  it('他ワークスペース由来だけを消し、自ワークスペースと判定不能は残す', async () => {
    const { memDb } = await makeFixture();
    const deleted = unsafePurgeForeignWorkspaceMemory({ db: memDb, scope: ownWorkspaceScope(OWN) });

    expect(deleted.reviews).toBe(1);
    expect(deleted.reviewFindings).toBe(1);
    expect(deleted.reviewEntities).toBe(2);
    expect(deleted.reviewEdges).toBe(1);

    expect(tableIds(memDb, `SELECT id FROM caravan_reviews`)).toEqual(['rev-own', 'rev-unknown']);
    expect(tableIds(memDb, `SELECT id FROM caravan_review_findings`)).toEqual(['rev-own-f0', 'rev-unknown-f0']);

    // File / Concept は共有ノードなので消さない（他ソースの参照を壊さないため）。
    expect(tableIds(memDb, `SELECT id FROM caravan_entities WHERE id = 'ent-1'`)).toEqual(['ent-1']);

    // 他ワークスペースのレビュー由来ノードとエッジは知識グラフから消える。
    // valid_until 付きの空殻（意図的な soft delete）は残す。
    expect(
      tableIds(memDb, `SELECT id FROM caravan_entities WHERE type IN ('Review','ReviewFinding')`),
    ).toEqual([
      'ent-shell-review',
      'rev-own-entity',
      'rev-own-finding-entity',
      'rev-unknown-entity',
      'rev-unknown-finding-entity',
    ]);
    expect(tableIds(memDb, `SELECT id FROM caravan_edges WHERE source_type = 'review'`)).toEqual([
      'rev-own-edge',
      'rev-unknown-edge',
    ]);
    memDb.close();
  });

  it('2 回目の実行は 0 件（冪等）', async () => {
    const { memDb } = await makeFixture();
    unsafePurgeForeignWorkspaceMemory({ db: memDb, scope: ownWorkspaceScope(OWN) });
    const second = unsafePurgeForeignWorkspaceMemory({ db: memDb, scope: ownWorkspaceScope(OWN) });
    expect(second.reviewEntities).toBe(0);
    expect(second.reviewEdges).toBe(0);
    expect(second.reviews).toBe(0);
    memDb.close();
  });

  it('scope=all では 1 行も消さない', async () => {
    const { memDb } = await makeFixture();
    const deleted = unsafePurgeForeignWorkspaceMemory({ db: memDb, scope: allWorkspacesScope() });
    expect(deleted.reviews).toBe(0);
    expect(tableIds(memDb, `SELECT id FROM caravan_reviews`)).toEqual(['rev-foreign', 'rev-own', 'rev-unknown']);
    memDb.close();
  });
});
