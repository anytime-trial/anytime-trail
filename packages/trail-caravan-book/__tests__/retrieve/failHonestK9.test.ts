/**
 * K9（mcp-trail 見直し提案）: 読み取り・書き込みの失敗を空や false に畳まない。
 *
 * - 結果そのものが信用できない SQL の失敗は投げる（FR-23・FR-11）
 * - 一部だけ読めなかったときは incomplete の section_failed で申告する
 * - 書き込みのツールは記録した行の ID を返す（FR-11）
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { openCaravanBookDb } from '../../src/db/connection';
import type { CaravanDbConnection } from '../../src/db/connection/types';
import { listRecurringBugs } from '../../src/retrieve/listRecurringBugs';
import { listReviewTargetHintsPage } from '../../src/retrieve/listReviewTargetHints';
import { getReviewHistory } from '../../src/retrieve/getReviewHistory';

const NOW = new Date().toISOString();
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

/** すべての SQL が失敗する接続（DB 破損・未移行の代理） */
function brokenDb(): CaravanDbConnection {
  return {
    exec: () => {
      throw new Error('no such table: caravan_bug_fixes');
    },
    run: () => {
      throw new Error('database disk image is malformed');
    },
  } as unknown as CaravanDbConnection;
}

/** pattern に一致する SQL だけを失敗させる接続。一部の経路・取得元だけが壊れた状態を作る */
function failingOn(db: CaravanDbConnection, pattern: RegExp): CaravanDbConnection {
  const guard = (sql: string) => {
    if (pattern.test(sql)) throw new Error(`injected failure: ${pattern.source}`);
  };
  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === 'exec') {
        return (sql: string, params?: Parameters<CaravanDbConnection['exec']>[1]) => {
          guard(sql);
          return target.exec(sql, params);
        };
      }
      if (prop === 'run') {
        return (sql: string, params?: Parameters<CaravanDbConnection['run']>[1]) => {
          guard(sql);
          target.run(sql, params);
        };
      }
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

let tmpDir: string;
let handle: Awaited<ReturnType<typeof openCaravanBookDb>>;
let db: CaravanDbConnection;

function insertBugFix(i: number, pkg: string, committedAt: string): void {
  db.run(
    `INSERT INTO caravan_bug_fixes
       (id, commit_sha, package, category, subject_summary,
        affected_file_paths_json, committed_at, recorded_at, workspace)
     VALUES (?, ?, ?, 'logic', 'fix', ?, ?, ?, 'test-repo')`,
    [`bf${i}`, `sha${i}`, pkg, JSON.stringify([`packages/${pkg}/src/f${i}.ts`]), committedAt, NOW],
  );
}

let findingIndex = 0;
function insertFinding(id: string, filePath: string | null): void {
  db.run(
    `INSERT INTO caravan_review_findings
       (id, review_id, finding_index, target_file_path, category, severity, finding_text, recorded_at)
     VALUES (?, 'r1', ?, ?, 'logic', 'error', 'x', ?)`,
    [id, findingIndex++, filePath, NOW],
  );
}

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'caravan-k9-'));
  handle = await openCaravanBookDb(path.join(tmpDir, 'caravan-book.db'));
  db = handle.db;
  db.run(
    `INSERT INTO caravan_reviews
       (source_path, id, source_kind, source_ref, target_kind, title, reviewed_at, recorded_at)
     VALUES ('log.md', 'r1', 'judgment_log', 'test.md', 'code', 'test review', ?, ?)`,
    [NOW, NOW],
  );
});

afterEach(() => {
  handle.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('listRecurringBugs', () => {
  test('SQL の失敗は投げる', () => {
    expect(() => listRecurringBugs({ db: brokenDb(), package: 'web-app', logger })).toThrow(/no such table/);
  });

  test('file_path 指定の修正コミットの取得の失敗も飛ばさずに投げる', () => {
    insertBugFix(0, 'web-app', NOW);
    expect(() =>
      listRecurringBugs({
        db: failingOn(db, /FROM caravan_bug_fixes/),
        file_path: 'packages/web-app/src/f0.ts',
        minCount: 1,
        logger,
      }),
    ).toThrow(/injected failure/);
  });

  test('絞り込み条件なしは空を返さず投げる', () => {
    expect(() => listRecurringBugs({ db, logger })).toThrow(/requires package or file_path/);
  });

  test('bugs を limit で新しい順に切り、bug_count は切る前の件数を残す', () => {
    for (let i = 0; i < 5; i++) {
      insertBugFix(i, 'web-app', new Date(Date.now() - i * 60_000).toISOString());
    }

    const [group] = listRecurringBugs({ db, package: 'web-app', limit: 2, logger });

    expect(group?.bug_count).toBe(5);
    expect(group?.bugs.map((b) => b.bug_fix_id)).toEqual(['bf0', 'bf1']);
  });

  test('limit を省くと 20 件で切る', () => {
    for (let i = 0; i < 22; i++) insertBugFix(i, 'web-app', NOW);

    const [group] = listRecurringBugs({ db, package: 'web-app', logger });

    expect(group?.bugs).toHaveLength(20);
    expect(group?.bug_count).toBe(22);
  });
});

describe('listReviewTargetHintsPage', () => {
  test('読めなかったら空の一覧に畳まず section_failed で申告する', () => {
    insertBugFix(1, 'web-app', NOW);

    const page = listReviewTargetHintsPage({ db: failingOn(db, /caravan_bug_fixes/), logger });

    expect(page.items).toEqual([]);
    expect(page.incomplete).toEqual([
      expect.objectContaining({ kind: 'section_failed', sections: ['regression_fixes'] }),
    ]);
  });

  test('経路が失敗したら total は下限として扱う（読めなかった経路の候補数は分からない）', () => {
    const page = listReviewTargetHintsPage({ db: failingOn(db, /caravan_bug_fixes/), logger });
    expect(page.total_is_lower_bound).toBe(true);
  });

  test('全経路が読めたら incomplete を付けない', () => {
    expect(listReviewTargetHintsPage({ db, logger }).incomplete).toBeUndefined();
  });
});

describe('getReviewHistory の package', () => {
  test('packages/<pkg>/ で始まる指摘だけに絞る', () => {
    insertFinding('rf-web', 'packages/web-app/src/a.ts');
    insertFinding('rf-web-extra', 'packages/web-app-extra/src/b.ts');
    insertFinding('rf-none', null);

    const reviews = getReviewHistory({ db, package: 'web-app', logger });

    expect(reviews.flatMap((r) => r.findings.map((f) => f.finding_id))).toEqual(['rf-web']);
  });
});
