/**
 * trustSql.ts の SQL 式が trust.ts の写像と一致することを、実 DB で確かめる（FR-22）。
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import { findingTrust, type Trust } from '../../src/retrieve/trust';
import { findingTrustSql, trustExclusionSql } from '../../src/retrieve/trustSql';

const NOW = '2026-11-30T00:00:00.000Z';
let tmpDir: string;
let handle: Awaited<ReturnType<typeof openCaravanBookDb>>;

function insertReview(id: string, trust: Trust): void {
  handle.db.run(
    `INSERT INTO caravan_reviews
       (source_path, id, source_kind, source_ref, target_kind, title, reviewed_at, recorded_at, trust)
     VALUES ('log.md', ?, 'judgment_log', ?, 'code', 't', ?, ?, ?)`,
    [id, `ref-${id}`, NOW, NOW, trust],
  );
}

function insertFinding(id: string, reviewId: string, extractedBy: string): void {
  handle.db.run(
    `INSERT INTO caravan_review_findings
       (id, review_id, finding_index, finding_text, recorded_at, extracted_by)
     VALUES (?, ?, (SELECT COUNT(*) FROM caravan_review_findings WHERE review_id = ?), 'x', ?, ?)`,
    [id, reviewId, reviewId, NOW, extractedBy],
  );
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caravan-trust-sql-'));
  handle = await openCaravanBookDb(path.join(tmpDir, 'caravan-book.db'));
  for (const t of ['primary', 'agent', 'external'] as const) insertReview(`r-${t}`, t);
  for (const t of ['primary', 'agent', 'external'] as const) {
    for (const [suffix, by] of [['p', 'parser:review_doc'], ['l', 'llm:qwen'], ['a', 'agent:review'], ['e', '']]) {
      insertFinding(`f-${t}-${suffix}`, `r-${t}`, by);
    }
  }
});

afterAll(() => {
  handle.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('findingTrustSql は findingTrust と一致する', () => {
  it('親レビューの区分 × 抽出経路の全組み合わせ', () => {
    const rows = handle.db.exec(
      `SELECT r.trust, rf.extracted_by, ${findingTrustSql('r', 'rf')}
         FROM caravan_review_findings rf JOIN caravan_reviews r ON r.id = rf.review_id`,
    )[0]?.values ?? [];
    expect(rows).toHaveLength(12);
    for (const [reviewT, by, sqlT] of rows) {
      expect([reviewT, by, sqlT]).toEqual([reviewT, by, findingTrust(reviewT as Trust, String(by))]);
    }
  });
});

describe('trustExclusionSql', () => {
  it('除外が無ければ条件を足さない', () => {
    expect(trustExclusionSql('x', undefined)).toEqual({ sql: '', params: [] });
    expect(trustExclusionSql('x', [])).toEqual({ sql: '', params: [] });
  });

  it('除外した区分の行が消える', () => {
    const { sql, params } = trustExclusionSql(findingTrustSql('r', 'rf'), ['agent', 'external', 'agent']);
    expect(params).toEqual(['agent', 'external']);
    const ids = (handle.db.exec(
      `SELECT rf.id FROM caravan_review_findings rf JOIN caravan_reviews r ON r.id = rf.review_id
        WHERE 1 = 1${sql} ORDER BY rf.id`,
      params,
    )[0]?.values ?? []).map((r) => r[0]);
    // primary の親レビュー × パーサ抽出（経路の記録なしを含む）だけが残る
    expect(ids).toEqual(['f-primary-e', 'f-primary-p']);
  });
});
