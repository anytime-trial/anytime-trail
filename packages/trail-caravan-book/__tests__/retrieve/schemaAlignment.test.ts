import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import type { CaravanLogger } from '../../src/logger';
import { detectDrift } from '../../src/retrieve/detectDrift';
import { explainDrift } from '../../src/retrieve/explainDrift';
import { getBugHistory } from '../../src/retrieve/getBugHistory';
import { getReviewHistory } from '../../src/retrieve/getReviewHistory';
import { listRecurringBugs } from '../../src/retrieve/listRecurringBugs';
import { listReviewTargetHints } from '../../src/retrieve/listReviewTargetHints';
import { listUnaddressedReviewFindings } from '../../src/retrieve/listUnaddressedReviewFindings';

/**
 * retrieve のクエリが**実スキーマ（migrations）と一致している**ことを固定する。
 *
 * これらの関数は個々のクエリ失敗を握って fail-open で継続する（呼び出し側には
 * 「該当なし」と同じ空配列が返る）。そのため列名がスキーマとずれても本番で失敗として
 * 現れず、ログを読むまで気付けない。実例: 廃止した表 `caravan_code_facts` の
 * `last_seen_at`（実在しない列）を参照していて、「直近 7 日で変更されたファイル」ヒントが
 * 常に欠落していた。
 *
 * ここでは migrations を適用した空 DB に対して各関数を実行し、**logger.error が 1 件も
 * 出ないこと**を検査する。空 DB なので結果は空でよく、見ているのは SQL がスキーマに
 * 通るかどうか。
 */
describe('retrieve クエリとスキーマの整合', () => {
  let tmpDir: string;
  let handle: Awaited<ReturnType<typeof openCaravanBookDb>>;
  let errors: string[];
  let logger: CaravanLogger;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memcore-schema-'));
    handle = await openCaravanBookDb(path.join(tmpDir, 'caravan-book.db'));
  });

  afterAll(() => {
    handle.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    errors = [];
    logger = {
      info: () => {},
      warn: () => {},
      error: (msg: string) => { errors.push(msg); },
    } as unknown as CaravanLogger;
  });

  it('listReviewTargetHints の全クエリがスキーマに通る', () => {
    listReviewTargetHints({ db: handle.db, logger });
    expect(errors).toEqual([]);
  });

  it('explainDrift の全ソース取得がスキーマに通る（イベントを 1 件入れて全 gather を通す）', () => {
    // イベントが無いと早期 return して gather* に到達しない（＝素通りするテストになる）。
    const now = '2026-08-02T00:00:00.000Z';
    handle.db.run(
      `INSERT INTO caravan_entities
         (id, type, canonical_name, display_name, first_seen_at, last_updated_at, recorded_at)
       VALUES (?, 'File', ?, ?, ?, ?, ?)`,
      ['ent-file-1', 'packages/foo/src/bar.ts', 'bar.ts', now, now, now],
    );
    handle.db.run(
      `INSERT INTO caravan_drift_events
         (id, subject_entity_id, predicate, drift_type, severity, detected_at, detail_json)
       VALUES (?, ?, 'depends_on', 'spec_vs_code', 'warn', ?, '{}')`,
      ['drift:test:1', 'ent-file-1', now],
    );

    const result = explainDrift({ db: handle.db, event_id: 'drift:test:1', logger });

    expect(errors).toEqual([]);
    expect(result).not.toBeNull();
  });

  it('explainDrift の code ソースは、イベントが持つ値を返す', () => {
    const now = '2026-08-02T00:00:00.000Z';
    handle.db.run(
      `INSERT INTO caravan_drift_events
         (id, subject_entity_id, predicate, code_value, drift_type, severity, detected_at, detail_json)
       VALUES ('drift:test:2', 'ent-file-1', 'review_finding', 'code says x', 'review_vs_code', 'warn', ?, '{}')`,
      [now],
    );

    const result = explainDrift({ db: handle.db, event_id: 'drift:test:2', logger });

    expect(result?.sources).toEqual([{ source: 'code', items: [{ value: 'code says x' }] }]);
  });

  it('detectDrift / getBugHistory / listRecurringBugs がスキーマに通る', () => {
    detectDrift({ db: handle.db, logger });
    // 条件なしは例外になった（K9）。以前の条件なしの呼び出しは SQL を 1 本も実行せず、検査として空振りしていた
    listRecurringBugs({ db: handle.db, package: 'web-app', logger });
    listRecurringBugs({ db: handle.db, file_path: 'src/a.ts', logger });
    listRecurringBugs({ db: handle.db, caused_by_entity_id: 'ent-file-1', minCount: 0, logger });
    getBugHistory({ db: handle.db, logger });
    expect(errors).toEqual([]);
  });

  it('レビュー系の取得がスキーマに通る', () => {
    getReviewHistory({ db: handle.db, logger });
    listUnaddressedReviewFindings({ db: handle.db, logger });
    expect(errors).toEqual([]);
  });
});
