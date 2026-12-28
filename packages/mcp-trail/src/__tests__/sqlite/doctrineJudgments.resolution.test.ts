// 論点への回答の表（caravan_doctrine_point_resolutions）は 2026-12-28 に廃止した。
// 読み手は回答を見ない。旧版が残した表に回答があっても、論点を申告した判断は申告ありのまま扱い、
// agreementRate の分母へ戻さないことを検査する。

import BetterSqlite3, { type Database } from 'better-sqlite3';
import {
  ensureDoctrineJudgmentsTable,
  getDoctrineAgreementDirect,
  listDoctrineJudgmentsBySession,
} from '../../sqlite/doctrineJudgments';
import type { ResolvedCitation } from '../../doctrine/resolveCitations';
import { insertJudgmentRow, setHumanDecision, type JudgmentRowInput } from '../helpers/judgmentFixtures';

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
    underspecifiedPoints: ['論点A', '論点B'],
    ...overrides,
  };
}

/** 旧版の取り込みが残した表に、全論点への回答を入れる。 */
function seedLegacyResolutions(db: Database, judgmentId: number): void {
  db.exec(
    `CREATE TABLE caravan_doctrine_point_resolutions (
       id INTEGER PRIMARY KEY, judgment_id INTEGER NOT NULL, point_text TEXT NOT NULL,
       answer_text TEXT NOT NULL, resolved_at TEXT NOT NULL)`,
  );
  const insert = db.prepare(
    `INSERT INTO caravan_doctrine_point_resolutions (judgment_id, point_text, answer_text, resolved_at)
     VALUES (?, ?, ?, '2026-08-15T00:00:00.000Z')`,
  );
  insert.run(judgmentId, '論点A', '回答A');
  insert.run(judgmentId, '論点B', '回答B');
}

describe('doctrine judgments: 論点への回答を読まない', () => {
  let db: Database;

  beforeEach(() => {
    db = new BetterSqlite3(':memory:');
    db.pragma('foreign_keys = ON');
    ensureDoctrineJudgmentsTable(db);
  });

  afterEach(() => {
    db.close();
  });

  it('ensureDoctrineJudgmentsTable は回答の表を作らない', () => {
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE name = 'caravan_doctrine_point_resolutions'`)
      .all();
    expect(tables).toEqual([]);
  });

  it('listDoctrineJudgmentsBySession は申告した論点だけを返し、回答を返さない', () => {
    const id = insertJudgmentRow(db, judgment());
    seedLegacyResolutions(db, id);
    const views = listDoctrineJudgmentsBySession(db, 'session-1');
    expect(views[0]?.underspecifiedPoints).toEqual(['論点A', '論点B']);
    expect(views[0]).not.toHaveProperty('pointResolutions');
  });

  it('全論点に回答があっても agreementRate の分母へ戻らない', () => {
    const id = insertJudgmentRow(db, judgment());
    seedLegacyResolutions(db, id);
    setHumanDecision(db, { sessionId: 'session-1', subject: judgment().subject }, 'approve');
    const metrics = getDoctrineAgreementDirect(db);
    expect(metrics.agreementRate).toBeNull();
    expect(metrics).not.toHaveProperty('underspecifiedResolved');
  });

  it('instructionGapRate は回答の有無によらず申告非空を数える', () => {
    const id = insertJudgmentRow(db, judgment());
    seedLegacyResolutions(db, id);
    const metrics = getDoctrineAgreementDirect(db);
    expect(metrics.instructionGapRate).toBe(1);
    expect(metrics.underspecified).toBe(1);
  });
});
