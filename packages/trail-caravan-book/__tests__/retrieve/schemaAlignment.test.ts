import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import type { CaravanLogger } from '../../src/logger';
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
 * 現れず、ログを読むまで気付けない。実例: `caravan_code_facts` は `recorded_at` を持つのに
 * `last_seen_at` を参照していて、「直近 7 日で変更されたファイル」ヒントが常に欠落していた。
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

  it('getBugHistory / listRecurringBugs がスキーマに通る', () => {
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
