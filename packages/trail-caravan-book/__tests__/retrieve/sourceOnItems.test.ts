/**
 * FR-20 / AC-09（mcp-trail 要件定義書）: R2 の全ツールの応答で、各項目に出典識別子がある。
 *
 * 形は "<種別>:<ID>"。集約した項目は構成要素の出典を sources に並べる（2026-11-29、doctrine judgment 133）。
 * 計画文脈は getPlanContext.test.ts で確かめている。
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import { getBugHistory } from '../../src/retrieve/getBugHistory';
import { listReviewFindings } from '../../src/retrieve/listReviewFindings';

const NOW = new Date().toISOString();
const FILE = 'packages/web-app/src/auth.ts';
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

let tmpDir: string;
let handle: Awaited<ReturnType<typeof openCaravanBookDb>>;

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caravan-source-'));
  handle = await openCaravanBookDb(path.join(tmpDir, 'caravan-book.db'));
  const db = handle.db;
  db.run(
    `INSERT INTO caravan_reviews
       (source_path, id, source_kind, source_ref, target_kind, title, reviewed_at, recorded_at)
     VALUES ('log.md', 'r1', 'judgment_log', 'test.md', 'code', 'test review', ?, ?)`,
    [NOW, NOW],
  );
  db.run(
    `INSERT INTO caravan_review_findings
       (id, review_id, finding_index, target_file_path, category, severity, finding_text, recorded_at)
     VALUES ('rf1', 'r1', 0, ?, 'security', 'error', 'null セッションの検証が無い', ?)`,
    [FILE, NOW],
  );
  for (const [id, sha] of [['bf1', 'sha1'], ['bf2', 'sha2']] as const) {
    db.run(
      `INSERT INTO caravan_bug_fixes
         (id, commit_sha, package, category, subject_summary,
          affected_file_paths_json, committed_at, recorded_at, workspace)
       VALUES (?, ?, 'web-app', 'regression', 'auth crash', ?, ?, ?, 'test-repo')`,
      [id, sha, JSON.stringify([FILE]), NOW, NOW],
    );
  }
});

afterAll(() => {
  handle.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('R2 の各項目に出典がある（AC-09）', () => {
  it('get_bug_history: 修正コミット', () => {
    const entries = getBugHistory({ db: handle.db, logger });
    expect(entries.map((e) => e.source).sort()).toEqual(['commit:sha1', 'commit:sha2']);
  });

  it('list_review_findings の all: 指摘の出典と親レビュー ID', () => {
    const [finding] = listReviewFindings({ db: handle.db, status: 'all' });
    expect(finding.review_id).toBe('r1');
    expect(finding.source).toBe('finding:rf1');
  });

  it('list_review_findings の既定: 指摘', () => {
    expect(listReviewFindings({ db: handle.db }).map((f) => f.source)).toEqual(['finding:rf1']);
  });

  it('get_bug_history の full: 修正コミット', () => {
    const entries = getBugHistory({ db: handle.db, commit_sha: 'sha1', detail: 'full', logger });
    expect(entries.map((entry) => entry.source)).toEqual(['commit:sha1']);
  });
});
