import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import type { CaravanLogger } from '../../src/logger';
import { listReviewTargetHints } from '../../src/retrieve/listReviewTargetHints';

describe('listReviewTargetHints', () => {
  let tmpDir: string;
  let handle: Awaited<ReturnType<typeof openCaravanBookDb>>;
  let errors: string[];
  let logger: CaravanLogger;

  const now = new Date();
  const iso = (daysAgo: number): string =>
    new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000).toISOString();

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memcore-hints-'));
    handle = await openCaravanBookDb(path.join(tmpDir, 'caravan-book.db'));
    errors = [];
    logger = {
      info: () => {},
      warn: () => {},
      error: (msg: string) => { errors.push(msg); },
    } as unknown as CaravanLogger;

    handle.db.run(
      `INSERT INTO caravan_entities
         (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
       VALUES ('ent-bug', 'File', 'bug/anchor.ts', 'anchor.ts', ?, ?, ?)`,
      [iso(0), iso(0), iso(0)],
    );
  });

  afterEach(() => {
    handle.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function insertRegressionFixes(count: number, category = 'regression'): void {
    for (let i = 0; i < count; i++) {
      handle.db.run(
        `INSERT INTO caravan_bug_fixes
           (id, commit_sha, bug_entity_id, package, category, subject_summary,
            affected_file_paths_json, committed_at, recorded_at)
         VALUES (?, ?, 'ent-bug', 'pkg', ?, 'fix', ?, ?, ?)`,
        [`bf-${i}`, `sha-${i}`, category, JSON.stringify([`src/hot${i}.ts`]), iso(1), iso(1)],
      );
    }
  }

  function insertReviewDrift(filePath: string): void {
    handle.db.run(
      `INSERT INTO caravan_drift_events
         (id, subject_entity_id, predicate, drift_type, severity, detected_at, detail_json)
       VALUES ('drift-1', 'ent-bug', 'review_finding', 'review_unfixed', 'warn', ?, ?)`,
      [iso(5), JSON.stringify({ target_file_path: filePath })],
    );
  }

  it('未解決の指摘のドリフト → 回帰修正の順に、limit 件まで返す', () => {
    insertRegressionFixes(30);
    insertReviewDrift('src/drift.ts');

    const result = listReviewTargetHints({ db: handle.db, limit: 20, logger });

    expect(errors).toEqual([]);
    expect(result).toHaveLength(20);
    expect(result[0]).toMatchObject({ target_ref: 'src/drift.ts', priority: 'high' });
    expect(result.slice(1).every((r) => r.reason === 'regression fix in last 30 days')).toBe(true);
  });

  it('候補が limit に満たなければその件数だけ返す', () => {
    insertRegressionFixes(3);

    const result = listReviewTargetHints({ db: handle.db, limit: 20, logger });

    expect(result).toHaveLength(3);
  });

  it.each([
    [0, 0],
    [1, 1],
    [2, 2],
  ])('limit=%i では %i 件返る', (limit, expected) => {
    insertRegressionFixes(30);

    const result = listReviewTargetHints({ db: handle.db, limit, logger });

    expect(result).toHaveLength(expected);
  });

  it('負値・非整数の limit で件数が増えない', () => {
    insertRegressionFixes(30);

    // 負値を素通しすると slice(0, -1) が「末尾 1 件を落とした全件」＝ 29 件を返す
    expect(listReviewTargetHints({ db: handle.db, limit: -1, logger })).toHaveLength(0);
    expect(listReviewTargetHints({ db: handle.db, limit: 2.7, logger })).toHaveLength(2);
  });

  it('regression 以外の bug fix は high に入らない（§6.5.2 準拠）', () => {
    insertRegressionFixes(5, 'logic');

    const result = listReviewTargetHints({ db: handle.db, limit: 20, logger });

    expect(errors).toEqual([]);
    expect(result).toEqual([]);
  });
});
