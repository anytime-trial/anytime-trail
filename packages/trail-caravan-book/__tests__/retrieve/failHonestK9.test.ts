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
import { getPlanContext } from '../../src/retrieve/getPlanContext';
import { getReviewHistory } from '../../src/retrieve/getReviewHistory';

const NOW = new Date().toISOString();
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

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

describe('getPlanContext の再発', () => {
  test('修正コミットの SQL の失敗は、空に畳まずに投げる', () => {
    expect(() =>
      getPlanContext(failingOn(db, /FROM caravan_bug_fixes/), { target_paths: ['packages/web-app'] }),
    ).toThrow(/injected failure/);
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
