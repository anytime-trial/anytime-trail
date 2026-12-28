import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BetterSqlite3CaravanDb } from '../../connection/BetterSqlite3CaravanDb';
import { applyReviewTrust, backfillReviewTrust } from '../037_review_trust';
import { runMigrations } from '../runner';

/** migration 037（caravan_reviews.trust の追加と埋め戻し）。mcp-trail 要件 FR-22、提案 K3 */
describe('migration 037: review_trust', () => {
  let tmpDir: string;
  let handle: { db: BetterSqlite3CaravanDb };
  const NOW = '2026-11-30T00:00:00.000Z';

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig037-test-'));
    handle = { db: new BetterSqlite3CaravanDb({ filePath: path.join(tmpDir, 'caravan-book.db') }) };
    // 054 がレビューの表を作り直す前の形で確かめる
    runMigrations(handle.db, (version) => version < 54);
  });

  afterEach(() => {
    handle.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  /** 037 以前の取込経路と同じく trust を書かずに入れる */
  function insertLegacyReview(id: string, sourceKind: string, reviewer: string): void {
    handle.db.run(
      `INSERT INTO caravan_entities
         (id, type, canonical_name, display_name, aliases_json, tags_json, attributes_json,
          summary, first_seen_at, last_updated_at, recorded_at)
       VALUES (?, 'Review', ?, ?, '[]', '[]', '{}', '', ?, ?, ?)`,
      [`ent-${id}`, id, id, NOW, NOW, NOW],
    );
    handle.db.run(
      `INSERT INTO caravan_reviews
         (id, source_kind, source_ref, review_entity_id, target_kind, title, reviewer, reviewed_at, recorded_at)
       VALUES (?, ?, ?, ?, 'code', 't', ?, ?, ?)`,
      [id, sourceKind, `ref-${id}`, `ent-${id}`, reviewer, NOW, NOW],
    );
  }

  function trustOf(id: string): unknown {
    return handle.db.prepare(`SELECT trust FROM caravan_reviews WHERE id = ?`).get(id)?.trust;
  }

  it('trust を書かない経路の行は external になる（fail-closed）', () => {
    insertLegacyReview('r-legacy', 'session', 'pr-review-toolkit:code-reviewer');
    expect(trustOf('r-legacy')).toBe('external');
  });

  it('列が既にあっても再適用できる（COMMIT と _migrations 記帳の間で落ちた後の再起動）', () => {
    insertLegacyReview('r-rerun', 'session', 'pr-review-toolkit:code-reviewer');
    expect(() => applyReviewTrust(handle.db)).not.toThrow();
    // 廃止した取り込みの種別は判別しない。054 が行ごと消す
    expect(trustOf('r-rerun')).toBe('external');
    expect(backfillReviewTrust(handle.db)).toBe(0);
  });

  it('区分以外の値は CHECK で拒否する', () => {
    insertLegacyReview('r-bad', 'session', '');
    expect(() => handle.db.run(`UPDATE caravan_reviews SET trust = 'trusted' WHERE id = 'r-bad'`)).toThrow();
  });
});
