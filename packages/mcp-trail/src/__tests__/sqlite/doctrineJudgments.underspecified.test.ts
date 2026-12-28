// DCT-14「指示から一意に定まらない論点」の事前申告。
// 検査するのは (1) 申告が一覧に出ること
// (2) 列を持たない旧 DB が ALTER で「空の申告」へ確定すること の 2 点。
// 申告のラチェット（DCT-19）は log.md の導出（trail-caravan-book deriveJudgmentLog）と
// evaluate_doctrine_gate が担う。

import BetterSqlite3, { type Database } from 'better-sqlite3';
import {
  ensureDoctrineJudgmentsTable,
  listDoctrineJudgmentsBySession,
} from '../../sqlite/doctrineJudgments';
import { insertJudgmentRow, type JudgmentRowInput } from '../helpers/judgmentFixtures';
import type { ResolvedCitation } from '../../doctrine/resolveCitations';

function citation(): ResolvedCitation {
  return {
    docPath: '/docs/spec/92.doctrine/principles.ja.md',
    section: 'エラー処理',
    quote: 'ゲートは fail-closed、記録は fail-open とする。',
    resolved: true,
    reason: 'ok',
    approval: 'canon',
  };
}

function judgment(overrides: Partial<JudgmentRowInput> = {}): JudgmentRowInput {
  return {
    sessionId: 'session-1',
    subject: '何かの What 承認',
    judgment: 'approve',
    coverage: 'covered',
    citations: [citation()],
    ...overrides,
  };
}

/**
 * DCT-14 導入前の DDL を手書きで再現する。現行の CREATE 定数から列を引いて作ると、
 * 定数が変わったときにテストも一緒に変わってしまい「旧 DB からの移行」を検査しなくなる。
 */
const LEGACY_CREATE = `CREATE TABLE caravan_doctrine_judgments (
  id INTEGER PRIMARY KEY,
  session_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  agent_judgment TEXT NOT NULL,
  coverage TEXT NOT NULL,
  citations_json TEXT NOT NULL DEFAULT '[]',
  citation_count INTEGER NOT NULL DEFAULT 0,
  resolved_count INTEGER NOT NULL DEFAULT 0,
  human_decision TEXT,
  judged_at TEXT NOT NULL,
  decided_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (session_id, subject)
) STRICT`;

describe('doctrine judgments: underspecified_points (DCT-14)', () => {
  let db: Database;

  beforeEach(() => {
    db = new BetterSqlite3(':memory:');
    ensureDoctrineJudgmentsTable(db);
  });

  afterEach(() => {
    db.close();
  });

  function read(sessionId: string, subject: string): string {
    const row = db
      .prepare(
        `SELECT underspecified_points_json AS points FROM caravan_doctrine_judgments WHERE session_id = ? AND subject = ?`,
      )
      .get(sessionId, subject) as { points: string };
    return row.points;
  }

  it('申告を省略した記録は空配列として保存される（NULL にはならない）', () => {
    insertJudgmentRow(db, judgment());
    expect(read('session-1', '何かの What 承認')).toBe('[]');
  });

  it('申告した論点はそのまま保存され、一覧にも出る', () => {
    insertJudgmentRow(
      db,
      judgment({ underspecifiedPoints: ['workspace 列を持たないタブの扱い'] }),
    );
    expect(read('session-1', '何かの What 承認')).toBe(
      JSON.stringify(['workspace 列を持たないタブの扱い']),
    );
    const [view] = listDoctrineJudgmentsBySession(db, 'session-1');
    expect(view?.underspecifiedPoints).toEqual(['workspace 列を持たないタブの扱い']);
    expect(view?.parseError).toBeNull();
  });

  describe('列を持たない旧 DB からの移行', () => {
    let legacy: Database;

    beforeEach(() => {
      legacy = new BetterSqlite3(':memory:');
      legacy.exec(LEGACY_CREATE);
      legacy
        .prepare(
          `INSERT INTO caravan_doctrine_judgments (session_id, subject, agent_judgment, coverage, citations_json, citation_count, resolved_count, human_decision, judged_at, decided_at, created_at, updated_at)
           VALUES ('old-1', '旧レコード', 'approve', 'covered', '[]', 1, 1, 'modified', '2026-08-01T00:00:00.000Z', '2026-08-01T01:00:00.000Z', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z')`,
        )
        .run();
    });

    afterEach(() => {
      legacy.close();
    });

    it('ALTER で列が足され、既存行は空の申告に確定する', () => {
      ensureDoctrineJudgmentsTable(legacy);

      const columns = (
        legacy.prepare(`PRAGMA table_info(caravan_doctrine_judgments)`).all() as Array<{ name: string }>
      ).map((c) => c.name);
      expect(columns).toContain('underspecified_points_json');

      const row = legacy
        .prepare(`SELECT underspecified_points_json AS points FROM caravan_doctrine_judgments`)
        .get() as { points: string };
      expect(row.points).toBe('[]');
    });
  });
});
