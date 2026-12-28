import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import type { CaravanLogger } from '../../src/logger';
import { getBugCausality } from '../../src/retrieve/getBugCausality';
import { getPlanContext } from '../../src/retrieve/getPlanContext';
import { getBugHistory } from '../../src/retrieve/getBugHistory';
import { getReviewHistory } from '../../src/retrieve/getReviewHistory';
import { listRecurringBugs } from '../../src/retrieve/listRecurringBugs';
import { listReviewTargetHints } from '../../src/retrieve/listReviewTargetHints';
import { listUnaddressedReviewFindings } from '../../src/retrieve/listUnaddressedReviewFindings';

/**
 * retrieve のクエリが**実スキーマ（migrations）と一致している**ことを固定する。
 *
 * 一部の関数は個々のクエリ失敗を握って fail-open で継続する。そのため列名がスキーマと
 * ずれても例外として現れず、ログや incomplete を読むまで気付けない。実例: 廃止した表 `caravan_code_facts` の
 * `last_seen_at`（実在しない列）を参照していて、「直近 7 日で変更されたファイル」ヒントが
 * 常に欠落していた。
 *
 * ここでは migrations（知識グラフを廃止した 058 まで）を適用した空 DB に対して各関数を実行し、
 * **例外が出ず、logger.error が 1 件も出ないこと**を検査する。空 DB なので結果は空でよく、見ているのは SQL がスキーマに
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

  it('検査対象のスキーマは知識グラフを持たない（058 適用後）', () => {
    const rows = handle.db.exec(
      `SELECT name FROM sqlite_master WHERE name IN ('caravan_entities', 'caravan_edges')`,
    );
    expect(rows[0]?.values ?? []).toEqual([]);
  });

  it('listReviewTargetHints の全クエリがスキーマに通る', () => {
    listReviewTargetHints({ db: handle.db, logger });
    expect(errors).toEqual([]);
  });

  it('getBugHistory / listRecurringBugs がスキーマに通る', () => {
    // 条件なしは例外になった（K9）。以前の条件なしの呼び出しは SQL を 1 本も実行せず、検査として空振りしていた
    listRecurringBugs({ db: handle.db, package: 'web-app', logger });
    listRecurringBugs({ db: handle.db, file_path: 'src/a.ts', logger });
    getBugHistory({ db: handle.db, logger });
    getBugHistory({ db: handle.db, package: 'web-app', category: 'logic', logger });
    getBugHistory({ db: handle.db, file_path: 'src/a.ts', package: 'web-app', logger });
    expect(errors).toEqual([]);
  });

  it('レビュー系の取得がスキーマに通る', () => {
    getReviewHistory({ db: handle.db, logger });
    getReviewHistory({ db: handle.db, target_file_path: 'src/a.ts', package: 'web-app', category: 'logic', logger });
    listUnaddressedReviewFindings({ db: handle.db, logger });
    expect(errors).toEqual([]);
  });

  it('get_bug_causality の検索がスキーマに通る', () => {
    getBugCausality(handle.db, { commit_sha: 'abc', file_path: 'src/a.ts', query: 'crash' });
  });

  it('計画文脈の取得がスキーマに通る', () => {
    // activity.db を接続していないので、共変更と、改名前のパスに付いた不具合が欠ける
    const result = getPlanContext(handle.db, { target_paths: ['src/a.ts'] });
    expect(result.incomplete?.map((r) => r.kind)).toEqual(['renames_unavailable', 'trail_db_unavailable']);
  });
});
